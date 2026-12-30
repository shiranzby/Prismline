use chrono::Utc;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::panic::PanicHookInfo;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MAX_STARTUP_LOG_BYTES: u64 = 256 * 1024;
static STARTUP_LOG_LOCK: Mutex<()> = Mutex::new(());

fn rotate_archive_file(logs_dir: &Path, active_path: &Path, prefix: &str, max_files: usize) {
    let ts = Utc::now().format("%Y%m%d-%H%M%S").to_string();
    let mut target = logs_dir.join(format!("{}-{}.log", prefix, ts));
    let mut seq = 1u32;
    while target.exists() && seq < 100 {
        target = logs_dir.join(format!("{}-{}-{}.log", prefix, ts, seq));
        seq += 1;
    }
    let _ = fs::rename(active_path, &target);

    // Prune oldest archives matching `<prefix>-*.log` beyond `max_files`
    let keep = max_files.clamp(1, 50);
    if let Ok(entries) = fs::read_dir(logs_dir) {
        let mut archives: Vec<(std::time::SystemTime, PathBuf)> = entries
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_str()?.to_string();
                if name.starts_with(&format!("{}-", prefix)) && name.ends_with(".log") {
                    let meta = e.metadata().ok()?;
                    if meta.is_file() {
                        let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                        return Some((mtime, e.path()));
                    }
                }
                None
            })
            .collect();
        if archives.len() > keep {
            archives.sort_by_key(|(t, _)| *t);
            let remove_count = archives.len() - keep;
            for (_, p) in archives.into_iter().take(remove_count) {
                let _ = fs::remove_file(p);
            }
        }
    }
}

/// Rotates any log file under `<base>/logs/` when it exceeds `max_bytes` or `force` is true.
pub fn rotate_log_if_needed(
    base: &Path,
    active_file_name: &str,
    prefix: &str,
    max_bytes: u64,
    max_files: usize,
) -> bool {
    let logs_dir = base.join("logs");
    let path = logs_dir.join(active_file_name);
    let oversized = fs::metadata(&path)
        .map(|m| m.len() >= max_bytes.max(64 * 1024))
        .unwrap_or(false);
    if oversized {
        rotate_archive_file(&logs_dir, &path, prefix, max_files);
        return true;
    }
    false
}

/// Immediately rotates `<base>/logs/<active_file_name>` to a timestamped archive.
pub fn force_rotate_log(
    base: &Path,
    active_file_name: &str,
    prefix: &str,
    max_files: usize,
) {
    let logs_dir = base.join("logs");
    let path = logs_dir.join(active_file_name);
    if path.is_file() {
        rotate_archive_file(&logs_dir, &path, prefix, max_files);
    }
}

/// Lists rotated `.log` archive files inside `<base>/logs/` (safe filenames only).
pub fn list_log_archives(base: &Path) -> Vec<crate::models::LogArchiveEntry> {
    let logs_dir = base.join("logs");
    if !logs_dir.is_dir() || crate::service_ipc::has_reparse_point_in_ancestry(&logs_dir) {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(&logs_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".log") || name.contains("..") || name.contains('/') || name.contains('\\') {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(entry.path()) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_file() {
            continue;
        }
        let source = if name.starts_with("mihomo") {
            "core"
        } else if name.starts_with("startup") {
            "app"
        } else if name.starts_with("prismline-diagnostic") {
            "diagnostic"
        } else {
            "other"
        }
        .to_string();
        let modified_at = meta
            .modified()
            .ok()
            .map(|t| chrono::DateTime::<Utc>::from(t).to_rfc3339())
            .unwrap_or_default();
        out.push(crate::models::LogArchiveEntry {
            file_name: name,
            source,
            size_bytes: meta.len(),
            modified_at,
        });
    }
    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at).then_with(|| b.file_name.cmp(&a.file_name)));
    out
}

pub fn read_log_archive_lines(base: &Path, file_name: &str, max_lines: usize) -> Result<Vec<String>, String> {
    let clean = file_name.trim();
    if clean.is_empty()
        || !clean.ends_with(".log")
        || clean.contains("..")
        || clean.contains('/')
        || clean.contains('\\')
        || clean.contains(':')
    {
        return Err("无效的日志归档文件名".to_string());
    }
    let logs_dir = base.join("logs");
    if crate::service_ipc::has_reparse_point_in_ancestry(&logs_dir) {
        return Err("拒绝读取包含符号链接的日志目录".to_string());
    }
    let path = logs_dir.join(clean);
    if path.parent() != Some(logs_dir.as_path()) || crate::service_ipc::has_reparse_point_in_ancestry(&path) {
        return Err("拒绝读取符号链接或越界日志文件".to_string());
    }
    let meta = fs::symlink_metadata(&path).map_err(|_| "指定日志文件不存在".to_string())?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err("拒绝读取符号链接日志文件".to_string());
    }
    const MAX_READ_BYTES: u64 = 4 * 1024 * 1024;
    use std::io::{Read, Seek, SeekFrom};
    let mut file = fs::File::open(&path).map_err(|e| format!("打开日志文件失败: {}", e))?;
    let file_len = meta.len();
    let mut skipped_partial = false;
    if file_len > MAX_READ_BYTES {
        file.seek(SeekFrom::End(-(MAX_READ_BYTES as i64)))
            .map_err(|e| format!("定位日志尾部失败: {}", e))?;
        skipped_partial = true;
    }
    let mut buf = Vec::with_capacity(file_len.min(MAX_READ_BYTES) as usize);
    file.take(MAX_READ_BYTES)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取日志文件失败: {}", e))?;
    let text = String::from_utf8_lossy(&buf);
    let mut all: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    if skipped_partial && !all.is_empty() {
        all.remove(0);
    }
    let cap = max_lines.clamp(50, 50_000);
    if all.len() > cap {
        Ok(all[all.len() - cap..].to_vec())
    } else {
        Ok(all)
    }
}

pub fn clear_disk_logs(base: &Path, include_archives: bool) -> Result<u64, String> {
    let _guard = STARTUP_LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let logs_dir = base.join("logs");
    if !logs_dir.is_dir() {
        return Ok(0);
    }
    if crate::service_ipc::has_reparse_point_in_ancestry(&logs_dir) {
        return Err("拒绝清理包含符号链接的日志目录".to_string());
    }
    let mut cleared = 0u64;
    for active in ["startup.log", "mihomo.log"] {
        let p = logs_dir.join(active);
        if let Ok(m) = fs::symlink_metadata(&p) {
            if !m.file_type().is_symlink() && m.is_file() {
                cleared = cleared.saturating_add(m.len());
                if let Ok(f) = OpenOptions::new().write(true).truncate(true).open(&p) {
                    let _ = f.sync_all();
                }
            }
        }
    }
    if include_archives {
        if let Ok(entries) = fs::read_dir(&logs_dir) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if name.ends_with(".log") && name != "startup.log" && name != "mihomo.log" {
                    if let Ok(m) = fs::symlink_metadata(e.path()) {
                        if !m.file_type().is_symlink() && m.is_file() {
                            cleared = cleared.saturating_add(m.len());
                            let _ = fs::remove_file(e.path());
                        }
                    }
                }
            }
        }
    }
    Ok(cleared)
}

/// Returns the current Windows process integrity RID (for example `0x1000` Low,
/// `0x2000` Medium, `0x3000` High), or `None` on non-Windows targets or API failure.
pub fn process_integrity_rid() -> Option<u32> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        use std::mem::size_of;
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        use windows::Win32::Security::{
            GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation,
            TokenIntegrityLevel, TOKEN_MANDATORY_LABEL, TOKEN_QUERY,
        };
        use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

        unsafe {
            let mut token = HANDLE::default();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
                return None;
            }
            let mut len = 0u32;
            let _ = GetTokenInformation(token, TokenIntegrityLevel, None, 0, &mut len);
            if (len as usize) < size_of::<TOKEN_MANDATORY_LABEL>() {
                let _ = CloseHandle(token);
                return None;
            }
            let mut buf = vec![0u8; len as usize];
            let ok = GetTokenInformation(
                token,
                TokenIntegrityLevel,
                Some(buf.as_mut_ptr().cast::<c_void>()),
                len,
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(token);
            if !ok {
                return None;
            }
            let tml = &*(buf.as_ptr().cast::<TOKEN_MANDATORY_LABEL>());
            let sid = tml.Label.Sid;
            if sid.0.is_null() {
                return None;
            }
            let count_ptr = GetSidSubAuthorityCount(sid);
            if count_ptr.is_null() {
                return None;
            }
            let count = *count_ptr;
            if count == 0 {
                return None;
            }
            let rid_ptr = GetSidSubAuthority(sid, (count - 1) as u32);
            if rid_ptr.is_null() {
                return None;
            }
            Some(*rid_ptr)
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Returns `true` when an integrity RID is below Medium (`0x2000`).
pub fn is_low_integrity_rid(rid: u32) -> bool {
    rid < 0x2000
}

/// Returns `true` when the current process was downgraded below Medium Integrity.
pub fn is_process_low_integrity() -> bool {
    process_integrity_rid()
        .map(is_low_integrity_rid)
        .unwrap_or(false)
}

/// Returns a Low-Integrity-writable diagnostic directory under `%USERPROFILE%\AppData\LocalLow\Prismline`.
pub fn low_integrity_log_base() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE")?;
    let trimmed = home.to_string_lossy().trim().to_string();
    if trimmed.is_empty() {
        return None;
    }
    Some(
        PathBuf::from(trimmed)
            .join("AppData")
            .join("LocalLow")
            .join("Prismline"),
    )
}

/// Formats an actionable Chinese dialog explaining why a Low-Integrity launch cannot initialize
/// `%LOCALAPPDATA%` / WebView2 and how to repair its file integrity label.
pub fn format_low_integrity_message(exe_path: Option<&Path>, log_path: Option<&Path>) -> String {
    let exe_str = exe_path
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| "prismline.exe".to_string());
    let mut msg = format!(
        "Prismline 当前在「低完整性 (Low Integrity)」受限权限下启动，无法读写 %LOCALAPPDATA%\\Prismline 或启动 WebView2 界面。\n\n\
        常见原因：程序所在目录继承了 Windows `Low Mandatory Level` 标记，导致双击时被系统自动降权。\n\n\
        修复方式（任选其一）：\n\
        1. 若由源码构建，请改用 `pnpm build:desktop` 重新打包安装。\n\
        2. 请勿添加显式 `/setintegritylevel medium` 标签（会限制管理员提权完整性）；可清除程序目录与 \"{}\" 上残留的显式 Mandatory Label（通过 `icacls \"{}\" /inheritance:e` 或使用新版安装器修复）。\n\
        3. 或将程序复制到普通本地目录（如桌面或 D:\\Apps\\Prismline）后运行。",
        exe_str, exe_str
    );
    if let Some(lp) = log_path {
        msg.push_str(&format!("\n\n诊断日志已写入：\n{}", lp.display()));
    }
    msg
}

/// Removes any explicit Mandatory Label (e.g. legacy `Medium` or sandbox `Low`) on `path`
/// and restores default inheritance so normal launches stay Medium while elevated launches
/// retain High (`0x3000`) integrity instead of being capped at Medium.
pub fn clear_explicit_file_integrity_ceiling(path: &Path) -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::ERROR_SUCCESS;
        use windows::Win32::Security::Authorization::{SetNamedSecurityInfoW, SE_FILE_OBJECT};
        use windows::Win32::Security::{ACL, LABEL_SECURITY_INFORMATION};

        if !path.exists() || crate::service_ipc::has_reparse_point_in_ancestry(path) {
            return false;
        }
        // Pass an empty ACL with LABEL_SECURITY_INFORMATION (0x10) only — combining
        // UNPROTECTED_SACL_SECURITY_INFORMATION requires SeSecurityPrivilege (Error 1314).
        let empty_acl = ACL {
            AclRevision: 2,
            Sbz1: 0,
            AclSize: std::mem::size_of::<ACL>() as u16,
            AceCount: 0,
            Sbz2: 0,
        };
        let path_w = to_wide_nul(&path.to_string_lossy());
        let rc = unsafe {
            SetNamedSecurityInfoW(
                PCWSTR(path_w.as_ptr()),
                SE_FILE_OBJECT,
                LABEL_SECURITY_INFORMATION,
                None,
                None,
                None,
                Some(&empty_acl),
            )
        };
        rc == ERROR_SUCCESS
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        false
    }
}

/// Returns `true` when the current Windows process holds a genuinely elevated High (`>= 0x3000`)
/// administrator token. Fails safe to `false` if token inspection fails or if an explicit file
/// Mandatory Label capped the token back down to Medium (`0x2000`).
pub fn is_process_elevated() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        use std::mem::size_of;
        use windows::Win32::Foundation::{CloseHandle, HANDLE};
        use windows::Win32::Security::{
            GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
        };
        use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

        unsafe {
            let mut token = HANDLE::default();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
                return false;
            }
            let mut elevation = TOKEN_ELEVATION::default();
            let mut ret_len = 0u32;
            let ok = GetTokenInformation(
                token,
                TokenElevation,
                Some((&mut elevation as *mut TOKEN_ELEVATION).cast::<c_void>()),
                size_of::<TOKEN_ELEVATION>() as u32,
                &mut ret_len,
            )
            .is_ok();
            let _ = CloseHandle(token);
            ok && elevation.TokenIsElevated != 0
                && process_integrity_rid().map(|r| r >= 0x3000).unwrap_or(true)
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// Resolves the WebView2 `userDataFolder`, separating standard (Medium Integrity) and
/// elevated (High Integrity) sessions to prevent `HRESULT 0x800700AA` profile lock errors.
pub fn resolve_webview2_data_dir(
    base: &Path,
    elevated: bool,
    env_override: Option<&str>,
) -> PathBuf {
    if let Some(raw) = env_override {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    base.join("webview2")
        .join(if elevated { "elevated" } else { "standard" })
}

/// Returns an isolated per-PID fallback directory for automatic WebView2 recovery.
pub fn recovery_webview2_data_dir(base: &Path, pid: u32) -> PathBuf {
    base.join("webview2").join(format!("recovery-{}", pid))
}

/// Removes stale `recovery-<pid>` folders while preserving the current process's folder
/// and ignoring any in-use directories.
pub fn cleanup_stale_recovery_dirs(base: &Path, current_pid: u32) {
    let wv2_root = base.join("webview2");
    let Ok(entries) = fs::read_dir(&wv2_root) else {
        return;
    };
    let active_name = format!("recovery-{}", current_pid);
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        if name.starts_with("recovery-") && name != active_name {
            let _ = fs::remove_dir_all(&path);
        }
    }
}

/// Returns the path to SparkleX's persistent startup diagnostic log.
pub fn startup_log_path(base: &Path) -> PathBuf {
    base.join("logs").join("startup.log")
}

/// Appends a timestamped diagnostic line to `startup.log`, truncating first if the log
/// exceeds 256 KiB and ignoring I/O errors so logging itself never panics.
pub fn append_startup_log(base: &Path, message: &str) {
    let _guard = STARTUP_LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = startup_log_path(base);
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let needs_rotate = fs::metadata(&path)
        .map(|m| m.len() > MAX_STARTUP_LOG_BYTES)
        .unwrap_or(false);
    if needs_rotate {
        if let Some(parent) = path.parent() {
            rotate_archive_file(parent, &path, "startup", 5);
        }
    }

    let mut opts = OpenOptions::new();
    opts.create(true).write(true).append(true);

    if let Ok(mut file) = opts.open(&path) {
        let line = format!("[{}] {}\n", Utc::now().to_rfc3339(), message);
        let _ = file.write_all(line.as_bytes());
        let _ = file.flush();
    }
}

/// Truncates `startup.log` in place under `STARTUP_LOG_LOCK` to avoid Windows rename
/// sharing violations with concurrent `append_startup_log` calls.
pub fn clear_startup_log(base: &Path) -> Result<(), String> {
    let _guard = STARTUP_LOG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let path = startup_log_path(base);
    if !path.exists() {
        return Ok(());
    }
    let mut file = OpenOptions::new()
        .write(true)
        .truncate(true)
        .open(&path)
        .map_err(|e| format!("清空应用日志失败: {}", e))?;
    file.flush().map_err(|e| format!("刷新应用日志失败: {}", e))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn to_wide_nul(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Displays a native modal error box for fatal startup failures when GUI subsystems hide stderr.
pub fn show_fatal_error_dialog(title: &str, message: &str) {
    if std::env::var("SPARKLEX_NO_DIALOG").as_deref() == Ok("1") {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

        let title_w = to_wide_nul(title);
        let msg_w = to_wide_nul(message);
        unsafe {
            let _ = MessageBoxW(
                None,
                PCWSTR(msg_w.as_ptr()),
                PCWSTR(title_w.as_ptr()),
                MB_OK | MB_ICONERROR,
            );
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        eprintln!("[{}] {}", title, message);
    }
}

fn format_panic_message(info: &PanicHookInfo<'_>) -> String {
    let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = info.payload().downcast_ref::<String>() {
        s.clone()
    } else {
        "未知 panic 载荷".to_string()
    };

    if let Some(loc) = info.location() {
        format!(
            "panic at {}:{}:{}: {}",
            loc.file(),
            loc.line(),
            loc.column(),
            payload
        )
    } else {
        format!("panic: {}", payload)
    }
}

#[cfg(target_os = "windows")]
static KILL_ON_CLOSE_JOB_HANDLE: std::sync::OnceLock<isize> = std::sync::OnceLock::new();

#[cfg(target_os = "windows")]
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
#[cfg(target_os = "windows")]
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

#[cfg(target_os = "windows")]
#[repr(C)]
#[derive(Default)]
struct JobObjectBasicLimitInformation {
    per_process_user_time_limit: i64,
    per_job_user_time_limit: i64,
    limit_flags: u32,
    minimum_working_set_size: usize,
    maximum_working_set_size: usize,
    active_process_limit: u32,
    affinity: usize,
    priority_class: u32,
    scheduling_class: u32,
}

#[cfg(target_os = "windows")]
#[repr(C)]
#[derive(Default)]
struct JobIoCounters {
    read_operation_count: u64,
    write_operation_count: u64,
    other_operation_count: u64,
    read_transfer_count: u64,
    write_transfer_count: u64,
    other_transfer_count: u64,
}

#[cfg(target_os = "windows")]
#[repr(C)]
#[derive(Default)]
struct JobObjectExtendedLimitInformation {
    basic_limit_information: JobObjectBasicLimitInformation,
    io_info: JobIoCounters,
    process_memory_limit: usize,
    job_memory_limit: usize,
    peak_process_memory_used: usize,
    peak_job_memory_used: usize,
}

/// Clears `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` on the shared child Job Object so
/// exiting the GUI intentionally keeps detached core/mesh processes alive.
pub fn disarm_kill_on_close_job() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        #[link(name = "kernel32")]
        extern "system" {
            fn SetInformationJobObject(
                h_job: isize,
                job_object_information_class: u32,
                lp_job_object_information: *const c_void,
                cb_job_object_information_length: u32,
            ) -> i32;
        }
        let Some(&job) = KILL_ON_CLOSE_JOB_HANDLE.get() else {
            return true;
        };
        if job == 0 {
            return true;
        }
        let info = JobObjectExtendedLimitInformation::default();
        let ok = unsafe {
            SetInformationJobObject(
                job,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                (&info as *const JobObjectExtendedLimitInformation).cast::<c_void>(),
                std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
            )
        };
        ok != 0
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

/// Assigns a spawned child process (such as `mihomo.exe`) to a singleton Win32 Job Object
/// configured with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, guaranteeing zero orphan processes
/// even if SparkleX crashes or is terminated from Task Manager.
pub fn assign_child_to_kill_on_close_job(child: &std::process::Child) {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        use std::os::windows::io::AsRawHandle;

        #[link(name = "kernel32")]
        extern "system" {
            fn CreateJobObjectW(lp_job_attributes: *const c_void, lp_name: *const u16) -> isize;
            fn SetInformationJobObject(
                h_job: isize,
                job_object_information_class: u32,
                lp_job_object_information: *const c_void,
                cb_job_object_information_length: u32,
            ) -> i32;
            fn AssignProcessToJobObject(h_job: isize, h_process: isize) -> i32;
            fn CloseHandle(h_object: isize) -> i32;
        }

        let job = *KILL_ON_CLOSE_JOB_HANDLE.get_or_init(|| unsafe {
            let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if h == 0 {
                return 0;
            }
            let mut info = JobObjectExtendedLimitInformation::default();
            info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                h,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                (&info as *const JobObjectExtendedLimitInformation).cast::<c_void>(),
                std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
            );
            if ok == 0 {
                let _ = CloseHandle(h);
                return 0;
            }
            h
        });
        if job != 0 {
            let proc_handle = child.as_raw_handle() as isize;
            unsafe {
                let _ = AssignProcessToJobObject(job, proc_handle);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = child;
    }
}

/// Terminates ONLY orphan `mihomo.exe` processes whose executable path strictly matches
/// `<base>/bin/mihomo.exe`. Never touches external `mihomo.exe` binaries.
pub fn reap_orphan_managed_mihomo_in_dir(base: &Path) {
    reap_orphan_managed_binary_in_dir(base, "mihomo.exe");
}

/// Terminates ONLY orphan `easytier-core.exe` processes whose executable path strictly matches
/// `<base>/bin/easytier-core.exe`. Never touches external `easytier-core.exe` binaries.
pub fn reap_orphan_managed_easytier_in_dir(base: &Path) {
    reap_orphan_managed_binary_in_dir(base, "easytier-core.exe");
}

fn reap_orphan_managed_binary_in_dir(base: &Path, binary_name: &str) {
    let target = base.join("bin").join(binary_name);
    if crate::service_ipc::has_reparse_point_in_ancestry(&target) {
        return;
    }
    let Ok(target_canon) = fs::canonicalize(&target) else {
        return;
    };
    let target_norm = target_canon.to_string_lossy().to_ascii_lowercase();

    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
    let self_pid = Pid::from_u32(std::process::id());
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::new().with_exe(UpdateKind::Always),
    );
    let mut killed_pids = Vec::new();
    for (pid, proc_info) in sys.processes() {
        if *pid == self_pid || proc_info.parent() == Some(self_pid) {
            continue;
        }
        let Some(exe) = proc_info.exe() else {
            continue;
        };
        let Ok(exe_canon) = fs::canonicalize(exe) else {
            continue;
        };
        if exe_canon.to_string_lossy().to_ascii_lowercase() == target_norm {
            if proc_info.kill() {
                killed_pids.push(*pid);
            }
        }
    }
    if !killed_pids.is_empty() {
        for _ in 0..10 {
            sys.refresh_processes_specifics(
                ProcessesToUpdate::Some(&killed_pids),
                true,
                ProcessRefreshKind::new(),
            );
            if killed_pids.iter().all(|pid| sys.process(*pid).is_none()) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}

pub const AUTORUN_TASK_NAME: &str = "PrismlineAutorun";
pub const AUTORUN_RUN_VALUE_NAME: &str = "Prismline";

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StartupArgs {
    pub autostart: bool,
    pub silent: bool,
    pub relaunch_wait_pid: Option<u32>,
    pub reconcile_startup: bool,
}

pub fn parse_startup_args(args: &[String]) -> StartupArgs {
    let mut out = StartupArgs::default();
    let mut i = 0;
    while i < args.len() {
        match args[i].trim().to_ascii_lowercase().as_str() {
            "--autostart" => out.autostart = true,
            "--silent" | "--minimized" => out.silent = true,
            "--reconcile-startup" => out.reconcile_startup = true,
            "--relaunch-wait-pid" => {
                if let Some(next) = args.get(i + 1) {
                    if let Ok(pid) = next.trim().parse::<u32>() {
                        if pid > 0 {
                            out.relaunch_wait_pid = Some(pid);
                        }
                    }
                    i += 1;
                }
            }
            other => {
                if let Some(rest) = other.strip_prefix("--relaunch-wait-pid=") {
                    if let Ok(pid) = rest.trim().parse::<u32>() {
                        if pid > 0 {
                            out.relaunch_wait_pid = Some(pid);
                        }
                    }
                }
            }
        }
        i += 1;
    }
    out
}

pub fn wait_for_pid_exit(pid: u32, max_wait: std::time::Duration) {
    if pid == 0 || pid == std::process::id() {
        return;
    }
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
        use windows::Win32::System::Threading::{
            OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
        };
        unsafe {
            if let Ok(handle) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                let ms = max_wait.as_millis().min(u32::MAX as u128) as u32;
                let _ = WaitForSingleObject(handle, ms) == WAIT_OBJECT_0;
                let _ = CloseHandle(handle);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = max_wait;
    }
}

pub fn should_hide_main_window_on_launch(
    start_minimized: bool,
    silent_autostart: bool,
    args: &StartupArgs,
) -> bool {
    start_minimized || args.silent || (args.autostart && silent_autostart)
}

pub fn build_autostart_args(silent_autostart: bool, start_minimized: bool) -> String {
    if silent_autostart || start_minimized {
        "--autostart --silent".to_string()
    } else {
        "--autostart".to_string()
    }
}

pub fn integrity_label_from_rid(rid: Option<u32>) -> String {
    match rid {
        Some(r) if r < 0x1000 => format!("极低完整性 (0x{:X})", r),
        Some(r) if r < 0x2000 => format!("低完整性 Low (0x{:X})", r),
        Some(r) if r < 0x3000 => format!("标准权限 Medium (0x{:X})", r),
        Some(r) if r < 0x4000 => format!("管理员高权限 High (0x{:X})", r),
        Some(r) => format!("系统权限 System (0x{:X})", r),
        None => "未知".to_string(),
    }
}

pub fn escape_xml_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c => out.push(c),
        }
    }
    out
}

pub fn build_autorun_task_xml(
    exe_path: &str,
    args: &str,
    user_id: &str,
) -> Result<String, String> {
    let exe = exe_path.trim();
    if exe.is_empty() || exe.chars().any(|c| c.is_control()) {
        return Err("无效的自启动可执行文件路径".to_string());
    }
    let clean_args = args.trim();
    if clean_args.chars().any(|c| c.is_control()) {
        return Err("无效的自启动参数".to_string());
    }
    let clean_user = user_id.trim();
    if clean_user.chars().any(|c| c.is_control()) {
        return Err("无效的当前用户标识".to_string());
    }
    let work_dir = Path::new(exe)
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let user_tag = if clean_user.is_empty() {
        String::new()
    } else {
        format!("\r\n      <UserId>{}</UserId>", escape_xml_text(clean_user))
    };
    let args_tag = if clean_args.is_empty() {
        String::new()
    } else {
        format!("\r\n      <Arguments>{}</Arguments>", escape_xml_text(clean_args))
    };
    let wd_tag = if work_dir.is_empty() {
        String::new()
    } else {
        format!(
            "\r\n      <WorkingDirectory>{}</WorkingDirectory>",
            escape_xml_text(&work_dir)
        )
    };
    Ok(format!(
        "<?xml version=\"1.0\" encoding=\"UTF-16\"?>\r\n\
<Task version=\"1.2\" xmlns=\"http://schemas.microsoft.com/windows/2004/02/mit/task\">\r\n  \
<RegistrationInfo>\r\n    <Description>Prismline elevated autostart task</Description>\r\n  </RegistrationInfo>\r\n  \
<Triggers>\r\n    <LogonTrigger>\r\n      <Enabled>true</Enabled>{user_tag}\r\n    </LogonTrigger>\r\n  </Triggers>\r\n  \
<Principals>\r\n    <Principal id=\"Author\">{user_tag}\r\n      <LogonType>InteractiveToken</LogonType>\r\n      <RunLevel>HighestAvailable</RunLevel>\r\n    </Principal>\r\n  </Principals>\r\n  \
<Settings>\r\n    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>\r\n    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>\r\n    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>\r\n    <AllowHardTerminate>true</AllowHardTerminate>\r\n    <StartWhenAvailable>true</StartWhenAvailable>\r\n    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>\r\n    <AllowStartOnDemand>true</AllowStartOnDemand>\r\n    <Enabled>true</Enabled>\r\n    <Hidden>false</Hidden>\r\n    <RunOnlyIfIdle>false</RunOnlyIfIdle>\r\n    <WakeToRun>false</WakeToRun>\r\n    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>\r\n    <Priority>7</Priority>\r\n  </Settings>\r\n  \
<Actions Context=\"Author\">\r\n    <Exec>\r\n      <Command>{cmd}</Command>{args_tag}{wd_tag}\r\n    </Exec>\r\n  </Actions>\r\n</Task>\r\n",
        user_tag = user_tag,
        cmd = escape_xml_text(exe),
        args_tag = args_tag,
        wd_tag = wd_tag,
    ))
}

pub fn encode_utf16_le_with_bom(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(2 + s.len() * 2);
    out.extend_from_slice(&[0xFF, 0xFE]);
    for unit in s.encode_utf16() {
        out.extend_from_slice(&unit.to_le_bytes());
    }
    out
}

pub fn decode_utf16_or_utf8(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) && bytes.len() >= 2 {
        let mut units = Vec::with_capacity((bytes.len() - 2) / 2);
        for chunk in bytes[2..].chunks_exact(2) {
            units.push(u16::from_le_bytes([chunk[0], chunk[1]]));
        }
        String::from_utf16_lossy(&units)
    } else if bytes.starts_with(&[0xFE, 0xFF]) && bytes.len() >= 2 {
        let mut units = Vec::with_capacity((bytes.len() - 2) / 2);
        for chunk in bytes[2..].chunks_exact(2) {
            units.push(u16::from_be_bytes([chunk[0], chunk[1]]));
        }
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

pub fn extract_task_exec_command_from_xml(xml: &str) -> Option<String> {
    let unescape = |raw: &str| -> String {
        raw.replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&amp;", "&")
    };
    let find_tag = |src: &str, tag: &str| -> Option<String> {
        let open = format!("<{}", tag);
        let close = format!("</{}>", tag);
        let mut cursor = 0;
        while let Some(pos) = src[cursor..].find(&open) {
            let start_tag = cursor + pos;
            let after_open = start_tag + open.len();
            let next_ch = src[after_open..].chars().next()?;
            if next_ch != '>' && !next_ch.is_whitespace() {
                cursor = after_open;
                continue;
            }
            let gt = src[after_open..].find('>')? + after_open;
            let body_start = gt + 1;
            let end_pos = src[body_start..].find(&close)? + body_start;
            return Some(unescape(src[body_start..end_pos].trim()));
        }
        None
    };
    // Scope strictly to <Exec> block if present (avoid matching <ExecutionTimeLimit>)
    let mut exec_scope = xml;
    let mut search_from = 0usize;
    while let Some(rel) = xml[search_from..].find("<Exec") {
        let pos = search_from + rel;
        let after = pos + 5;
        if let Some(ch) = xml[after..].chars().next() {
            if ch == '>' || ch.is_whitespace() {
                if let Some(gt_rel) = xml[after..].find('>') {
                    let body_start = after + gt_rel + 1;
                    if let Some(end_rel) = xml[body_start..].find("</Exec>") {
                        exec_scope = &xml[body_start..body_start + end_rel];
                        break;
                    }
                }
            }
        }
        search_from = after;
    }
    let scope = exec_scope;
    let cmd = find_tag(scope, "Command")?;
    if cmd.is_empty() {
        return None;
    }
    let args = find_tag(scope, "Arguments").unwrap_or_default();
    if args.is_empty() {
        Some(format!("\"{}\"", cmd))
    } else {
        Some(format!("\"{}\" {}", cmd, args))
    }
}

#[cfg(target_os = "windows")]
fn system32_schtasks_path() -> PathBuf {
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join("schtasks.exe")
}

#[cfg(target_os = "windows")]
fn current_windows_user_id() -> String {
    let user = std::env::var("USERNAME").unwrap_or_default().trim().to_string();
    let domain = std::env::var("USERDOMAIN").unwrap_or_default().trim().to_string();
    if user.is_empty() {
        String::new()
    } else if !domain.is_empty() && !domain.eq_ignore_ascii_case(&user) {
        format!("{}\\{}", domain, user)
    } else {
        user
    }
}

pub fn query_hkcu_run_entry() -> (bool, Option<String>) {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(key) = hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run") {
            if let Ok(val) = key.get_value::<String, _>(AUTORUN_RUN_VALUE_NAME) {
                let trimmed = val.trim().to_string();
                if !trimmed.is_empty() {
                    return (true, Some(trimmed));
                }
            }
        }
        (false, None)
    }
    #[cfg(not(target_os = "windows"))]
    {
        (false, None)
    }
}

pub fn query_scheduled_task_autorun() -> (bool, Option<String>) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let schtasks = system32_schtasks_path();
        if !schtasks.is_file() {
            return (false, None);
        }
        let Ok(out) = Command::new(&schtasks)
            .args(["/Query", "/TN", AUTORUN_TASK_NAME, "/XML"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            return (false, None);
        };
        if !out.status.success() {
            let stderr = crate::toolbox::decode_console_bytes(&out.stderr).to_ascii_lowercase();
            if stderr.contains("access is denied") || stderr.contains("拒绝访问") {
                return (true, None);
            }
            return (false, None);
        }
        let xml = decode_utf16_or_utf8(&out.stdout);
        let cmd = extract_task_exec_command_from_xml(&xml);
        (true, cmd)
    }
    #[cfg(not(target_os = "windows"))]
    {
        (false, None)
    }
}

#[cfg(target_os = "windows")]
fn quote_win32_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| matches!(c, ' ' | '\t' | '"')) {
        return arg.to_string();
    }
    let mut out = String::with_capacity(arg.len() + 2);
    out.push('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                out.extend(std::iter::repeat('\\').take(backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                out.extend(std::iter::repeat('\\').take(backslashes));
                backslashes = 0;
                out.push(ch);
            }
        }
    }
    out.extend(std::iter::repeat('\\').take(backslashes * 2));
    out.push('"');
    out
}

#[cfg(target_os = "windows")]
fn run_schtasks_args(args: &[&str], require_elevation: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let schtasks = system32_schtasks_path();
    if !schtasks.is_file() {
        return Err("未找到系统工具 schtasks.exe".to_string());
    }
    if !require_elevation || is_process_elevated() {
        let out = Command::new(&schtasks)
            .args(args)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("启动 schtasks.exe 失败: {}", e))?;
        if out.status.success() {
            return Ok(());
        }
        let stderr = crate::toolbox::decode_console_bytes(&out.stderr);
        let stdout = crate::toolbox::decode_console_bytes(&out.stdout);
        let detail = if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            stdout.trim().to_string()
        };
        return Err(format!(
            "计划任务操作失败（退出码 {:?}）{}",
            out.status.code(),
            if detail.is_empty() {
                String::new()
            } else {
                format!(": {}", detail)
            }
        ));
    }

    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

    let params = args
        .iter()
        .map(|a| quote_win32_arg(a))
        .collect::<Vec<_>>()
        .join(" ");
    let verb_w = to_wide_nul("runas");
    let file_w = to_wide_nul(&schtasks.to_string_lossy());
    let params_w = to_wide_nul(&params);
    let mut sei = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb_w.as_ptr()),
        lpFile: PCWSTR(file_w.as_ptr()),
        lpParameters: PCWSTR(params_w.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    unsafe {
        ShellExecuteExW(&mut sei)
            .map_err(|_| "用户取消了 UAC 授权或无法提权配置计划任务".to_string())?;
        if sei.hProcess.is_invalid() {
            return Err("无法获取 schtasks.exe 进程句柄".to_string());
        }
        let wait = WaitForSingleObject(sei.hProcess, 15_000);
        let mut exit_code = 1u32;
        let got_code = wait == WAIT_OBJECT_0 && GetExitCodeProcess(sei.hProcess, &mut exit_code).is_ok();
        let _ = CloseHandle(sei.hProcess);
        if wait != WAIT_OBJECT_0 {
            return Err("等待计划任务配置超时".to_string());
        }
        if !got_code || exit_code != 0 {
            return Err(format!("提权配置计划任务失败（退出码 {}）", exit_code));
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn delete_hkcu_run_entry() -> Result<(), String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (run_key, _) = hkcu
        .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .map_err(|e| format!("打开开机自启注册表失败: {}", e))?;
    if let Err(e) = run_key.delete_value(AUTORUN_RUN_VALUE_NAME) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(format!("删除开机自启项失败: {}", e));
        }
    }
    Ok(())
}

pub fn apply_startup_registration(
    base: &Path,
    launch_at_login: bool,
    elevated_task: bool,
    silent_autostart: bool,
    start_minimized: bool,
) -> Result<(), String> {
    if crate::storage::is_isolated_data_dir(base) || !crate::storage::is_live_app_dir(base) {
        return Err("隔离环境禁止修改开机自启或计划任务".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let (task_exists, _) = query_scheduled_task_autorun();
        if !launch_at_login {
            // Delete the elevated scheduled task before removing HKCU Run so a cancelled
            // UAC prompt does not leave the startup registration half-removed.
            if task_exists {
                run_schtasks_args(&["/Delete", "/TN", AUTORUN_TASK_NAME, "/F"], true)?;
            }
            delete_hkcu_run_entry()?;
            return Ok(());
        }

        let exe = std::env::current_exe()
            .map_err(|e| format!("获取当前程序路径失败: {}", e))?;
        if crate::service_ipc::has_reparse_point_in_ancestry(&exe) {
            return Err("拒绝将包含符号链接或重解析点的程序写入开机自启".to_string());
        }
        let clean_exe = crate::url_scheme::validate_handler_exe_path(&exe)?;
        let args = build_autostart_args(silent_autostart, start_minimized);

        if elevated_task {
            let user_id = current_windows_user_id();
            let xml = build_autorun_task_xml(&clean_exe, &args, &user_id)?;
            let work_dir = base.join("work");
            fs::create_dir_all(&work_dir)
                .map_err(|e| format!("创建临时计划任务目录失败: {}", e))?;
            if crate::service_ipc::has_reparse_point_in_ancestry(&work_dir) {
                return Err("拒绝在包含符号链接的工作目录生成计划任务 XML".to_string());
            }
            let xml_path = work_dir.join(format!("autorun-{}.xml", uuid::Uuid::new_v4().simple()));
            let xml_bytes = encode_utf16_le_with_bom(&xml);
            {
                let mut f = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&xml_path)
                    .map_err(|e| format!("创建临时计划任务 XML 失败: {}", e))?;
                f.write_all(&xml_bytes)
                    .map_err(|e| format!("写入计划任务 XML 失败: {}", e))?;
                let _ = f.sync_all();
            }
            let xml_str = xml_path.to_string_lossy().into_owned();
            let res = run_schtasks_args(
                &["/Create", "/TN", AUTORUN_TASK_NAME, "/XML", &xml_str, "/F"],
                true,
            );
            let timed_out = res.as_ref().is_err_and(|m| m.contains("超时"));
            if !timed_out {
                let _ = fs::remove_file(&xml_path);
            }
            res?;
            delete_hkcu_run_entry()?;
            return Ok(());
        }

        if task_exists {
            run_schtasks_args(&["/Delete", "/TN", AUTORUN_TASK_NAME, "/F"], true)?;
        }
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (run_key, _) = hkcu
            .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
            .map_err(|e| format!("打开开机自启注册表失败: {}", e))?;
        let val = format!("\"{}\" {}", clean_exe, args);
        run_key
            .set_value(AUTORUN_RUN_VALUE_NAME, &val)
            .map_err(|e| format!("写入开机自启项失败: {}", e))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (launch_at_login, elevated_task, silent_autostart, start_minimized);
        Ok(())
    }
}

pub fn check_registration_in_sync(
    settings: &crate::models::AppSettings,
    hkcu_registered: bool,
    hkcu_cmd: Option<&str>,
    task_registered: bool,
    task_cmd: Option<&str>,
    expected_args: &str,
) -> bool {
    if !settings.launch_at_login {
        return !hkcu_registered && !task_registered;
    }
    let has_expected_args = |cmd: Option<&str>| -> bool {
        let Some(c) = cmd else {
            return false;
        };
        let low = c.to_ascii_lowercase();
        let need_silent = expected_args.contains("--silent");
        low.contains("--autostart") && (!need_silent || low.contains("--silent"))
    };
    if settings.launch_at_login_elevated {
        task_registered && !hkcu_registered && has_expected_args(task_cmd)
    } else {
        hkcu_registered && !task_registered && has_expected_args(hkcu_cmd)
    }
}

pub fn build_startup_privilege_snapshot(
    base: &Path,
    settings: &crate::models::AppSettings,
    overlay_cfg: &crate::models::OverlayMeshConfig,
    svc_status: &crate::service_client::ServiceStatusSnapshot,
    latest_audit_at: Option<String>,
    overlay_running_ids: &[String],
) -> crate::models::StartupPrivilegeSnapshot {
    let elevated = is_process_elevated();
    let rid = process_integrity_rid();
    let exe_path = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    let (hkcu_registered, hkcu_cmd) = query_hkcu_run_entry();
    let (task_registered, task_cmd) = query_scheduled_task_autorun();
    let expected_args = build_autostart_args(settings.silent_autostart, settings.start_minimized);
    let in_sync = check_registration_in_sync(
        settings,
        hkcu_registered,
        hkcu_cmd.as_deref(),
        task_registered,
        task_cmd.as_deref(),
        &expected_args,
    );
    let overlay_networks = overlay_cfg
        .easytier_networks
        .iter()
        .map(|n| crate::models::OverlayAutostartNetworkItem {
            id: n.id.clone(),
            label: if n.instance_name.trim().is_empty() {
                n.network_name.clone()
            } else {
                n.instance_name.clone()
            },
            auto_start: n.auto_start,
            running: overlay_running_ids.iter().any(|r| r == &n.id),
            no_tun: n.flags.no_tun,
        })
        .collect();
    let _ = base;
    crate::models::StartupPrivilegeSnapshot {
        is_elevated: elevated,
        integrity_rid: rid,
        integrity_label: integrity_label_from_rid(rid),
        current_pid: std::process::id(),
        exe_path,
        service_installed: svc_status.installed,
        service_running: svc_status.running,
        service_pipe_reachable: svc_status.pipe_reachable,
        launch_at_login: settings.launch_at_login,
        launch_at_login_elevated: settings.launch_at_login_elevated,
        silent_autostart: settings.silent_autostart,
        start_minimized: settings.start_minimized,
        close_to_tray: settings.close_to_tray,
        auto_start_core: settings.auto_start_core,
        auto_run_baseline_audit: settings.auto_run_baseline_audit,
        hkcu_run_registered: hkcu_registered,
        hkcu_run_command: hkcu_cmd,
        scheduled_task_registered: task_registered,
        scheduled_task_command: task_cmd,
        registration_in_sync: in_sync,
        expected_args,
        latest_audit_at,
        overlay_config_server_enabled: overlay_cfg.easytier_config_server_enabled,
        overlay_managed_easytier_enabled: overlay_cfg.managed_easytier_enabled,
        overlay_tailscale_auto_start: overlay_cfg.tailscale_auto_start,
        overlay_networks,
    }
}

pub fn spawn_relaunch_as_admin() -> Result<(), String> {
    spawn_relaunch_as_admin_with_options(false)
}

/// Relaunches the current executable at the same privilege level via ShellExecuteExW (`open`),
/// passing `--relaunch-wait-pid <pid>` so the new instance starts cleanly after exit.
pub fn spawn_relaunch_normal() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{ShellExecuteExW, SHELLEXECUTEINFOW};
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let exe = std::env::current_exe()
            .map_err(|e| format!("获取当前程序路径失败: {}", e))?;
        if crate::service_ipc::has_reparse_point_in_ancestry(&exe) {
            return Err("拒绝重启包含符号链接或重解析点的程序路径".to_string());
        }
        let clean_exe = crate::url_scheme::validate_handler_exe_path(&exe)?;
        if let Some(parent) = exe.parent() {
            let low_parent = parent.to_string_lossy().to_ascii_lowercase();
            if low_parent.contains(r"\appdata\local\programs\") {
                let _ = clear_explicit_file_integrity_ceiling(parent);
            }
        }
        let _ = clear_explicit_file_integrity_ceiling(&exe);
        let params = format!("--relaunch-wait-pid {}", std::process::id());
        let verb_w = to_wide_nul("open");
        let file_w = to_wide_nul(&clean_exe);
        let params_w = to_wide_nul(&params);
        let mut sei = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: 0,
            lpVerb: PCWSTR(verb_w.as_ptr()),
            lpFile: PCWSTR(file_w.as_ptr()),
            lpParameters: PCWSTR(params_w.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        unsafe {
            ShellExecuteExW(&mut sei)
                .map_err(|e| format!("启动新实例失败: {}", e))?;
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("仅 Windows 支持重启当前应用".to_string())
    }
}

pub fn spawn_relaunch_as_admin_with_options(reconcile_startup: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::{ShellExecuteExW, SHELLEXECUTEINFOW};
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let exe = std::env::current_exe()
            .map_err(|e| format!("获取当前程序路径失败: {}", e))?;
        if crate::service_ipc::has_reparse_point_in_ancestry(&exe) {
            return Err("拒绝提权重启包含符号链接或重解析点的程序路径".to_string());
        }
        let clean_exe = crate::url_scheme::validate_handler_exe_path(&exe)?;
        // Heal any legacy explicit Mandatory Label ceiling before relaunching elevated.
        if let Some(parent) = exe.parent() {
            let low_parent = parent.to_string_lossy().to_ascii_lowercase();
            if low_parent.contains(r"\appdata\local\programs\") {
                let _ = clear_explicit_file_integrity_ceiling(parent);
            }
        }
        let _ = clear_explicit_file_integrity_ceiling(&exe);
        let params = if reconcile_startup {
            format!("--relaunch-wait-pid {} --reconcile-startup", std::process::id())
        } else {
            format!("--relaunch-wait-pid {}", std::process::id())
        };
        let verb_w = to_wide_nul("runas");
        let file_w = to_wide_nul(&clean_exe);
        let params_w = to_wide_nul(&params);
        let mut sei = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: 0,
            lpVerb: PCWSTR(verb_w.as_ptr()),
            lpFile: PCWSTR(file_w.as_ptr()),
            lpParameters: PCWSTR(params_w.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        unsafe {
            ShellExecuteExW(&mut sei)
                .map_err(|_| "已取消 UAC 授权或无法以管理员身份重启".to_string())?;
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("仅 Windows 支持管理员提权重启".to_string())
    }
}

/// Installs a global panic hook that records panics into `startup.log` and alerts the user
/// instead of letting `windows_subsystem = "windows"` exit silently.
pub fn install_panic_hook(base: PathBuf) {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let details = format_panic_message(info);
        append_startup_log(&base, &format!("FATAL {}", details));
        let log_file = startup_log_path(&base);
        let dialog_body = format!(
            "SparkleX 启动或运行过程中遇到异常并退出：\n\n{}\n\n诊断日志已写入：\n{}",
            details,
            log_file.display()
        );
        show_fatal_error_dialog("SparkleX 启动或运行异常", &dialog_body);
        prev(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn standard_and_elevated_use_separate_webview2_directories() {
        let base = PathBuf::from(r"C:\Users\Test\AppData\Local\SparkleX");
        let std_dir = resolve_webview2_data_dir(&base, false, None);
        let ele_dir = resolve_webview2_data_dir(&base, true, None);
        assert_ne!(std_dir, ele_dir);
        assert_eq!(std_dir, base.join("webview2").join("standard"));
        assert_eq!(ele_dir, base.join("webview2").join("elevated"));
    }

    #[test]
    fn env_override_takes_precedence_for_webview2_directory() {
        let base = PathBuf::from(r"C:\Users\Test\AppData\Local\SparkleX");
        let custom = resolve_webview2_data_dir(&base, false, Some("  D:\\Custom\\WV2  "));
        assert_eq!(custom, PathBuf::from("D:\\Custom\\WV2"));

        let blank_override = resolve_webview2_data_dir(&base, true, Some("   "));
        assert_eq!(blank_override, base.join("webview2").join("elevated"));
    }

    #[test]
    fn startup_log_creates_directory_and_appends_entries() {
        let tmp =
            std::env::temp_dir().join(format!("sparklex-startup-log-{}", Uuid::new_v4().simple()));
        append_startup_log(&tmp, "first line");
        append_startup_log(&tmp, "second line");

        let log_file = startup_log_path(&tmp);
        assert!(log_file.is_file());
        let text = fs::read_to_string(&log_file).unwrap();
        assert!(text.contains("first line"));
        assert!(text.contains("second line"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn cleanup_stale_recovery_dirs_removes_old_and_keeps_active() {
        let tmp =
            std::env::temp_dir().join(format!("sparklex-recovery-{}", Uuid::new_v4().simple()));
        let wv2_root = tmp.join("webview2");
        let stale_a = wv2_root.join("recovery-1001");
        let stale_b = wv2_root.join("recovery-2002");
        let active = recovery_webview2_data_dir(&tmp, 3003);
        let normal = resolve_webview2_data_dir(&tmp, false, None);

        for dir in [&stale_a, &stale_b, &active, &normal] {
            fs::create_dir_all(dir).unwrap();
        }
        fs::write(stale_a.join("marker.txt"), "old").unwrap();

        cleanup_stale_recovery_dirs(&tmp, 3003);

        assert!(!stale_a.exists());
        assert!(!stale_b.exists());
        assert!(active.is_dir());
        assert!(normal.is_dir());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn low_integrity_rid_classification() {
        assert!(is_low_integrity_rid(0x0000));
        assert!(is_low_integrity_rid(0x1000));
        assert!(!is_low_integrity_rid(0x2000));
        assert!(!is_low_integrity_rid(0x3000));
        assert!(!is_low_integrity_rid(0x4000));
    }

    #[test]
    fn format_low_integrity_message_avoids_medium_label_cap() {
        let exe = PathBuf::from(r"F:\Test\prismline.exe");
        let log = PathBuf::from(r"C:\Users\Test\AppData\LocalLow\Prismline\logs\startup.log");
        let msg = format_low_integrity_message(Some(&exe), Some(&log));
        assert!(msg.contains("Low Integrity"));
        assert!(msg.contains("Mandatory Label"));
        assert!(msg.contains(r"F:\Test\prismline.exe"));
        assert!(msg.contains(r"C:\Users\Test\AppData\LocalLow\Prismline\logs\startup.log"));
    }

    #[test]
    fn disarm_kill_on_close_job_is_safe_and_idempotent() {
        assert!(disarm_kill_on_close_job());
        assert!(disarm_kill_on_close_job());
    }

    #[test]
    fn parse_startup_args_and_hide_policy() {
        let a = parse_startup_args(&[
            "Prismline.exe".into(),
            "--autostart".into(),
            "--relaunch-wait-pid".into(),
            "4321".into(),
        ]);
        assert!(a.autostart);
        assert!(!a.silent);
        assert_eq!(a.relaunch_wait_pid, Some(4321));
        assert!(should_hide_main_window_on_launch(false, true, &a));
        assert!(!should_hide_main_window_on_launch(false, false, &a));

        let b = parse_startup_args(&["Prismline.exe".into(), "--silent".into(), "--relaunch-wait-pid=99".into(), "--reconcile-startup".into()]);
        assert!(b.silent);
        assert!(b.reconcile_startup);
        assert_eq!(b.relaunch_wait_pid, Some(99));
        assert!(should_hide_main_window_on_launch(false, false, &b));
        assert!(!a.reconcile_startup);
    }

    #[test]
    fn advanced_customization_defaults_privilege_prompt_not_dismissed() {
        let adv = crate::models::AdvancedCustomization::default();
        assert!(!adv.privilege_prompt_dismissed);
    }

    #[test]
    fn autorun_task_xml_escapes_and_roundtrips_exec_command() {
        assert_eq!(escape_xml_text("A&B<C>\"D\"'E'"), "A&amp;B&lt;C&gt;&quot;D&quot;&apos;E&apos;");
        assert!(build_autorun_task_xml("C:\\Bad\nPath\\Prismline.exe", "--autostart", "PC\\User").is_err());
        let xml = build_autorun_task_xml(
            r"C:\Apps\A & B\Prismline.exe",
            "--autostart --silent",
            r"MYPC\User&1",
        )
        .unwrap();
        assert!(xml.contains("<RunLevel>HighestAvailable</RunLevel>"));
        assert!(xml.contains("<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>"));
        assert!(xml.contains("<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>"));
        assert!(xml.contains("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>"));
        assert!(xml.contains("A &amp; B"));
        let bytes = encode_utf16_le_with_bom(&xml);
        assert!(bytes.starts_with(&[0xFF, 0xFE]));
        let decoded = decode_utf16_or_utf8(&bytes);
        assert_eq!(
            extract_task_exec_command_from_xml(&decoded).as_deref(),
            Some(r#""C:\Apps\A & B\Prismline.exe" --autostart --silent"#)
        );
    }

    #[test]
    fn registration_sync_detects_duplicates_and_missing_args() {
        let mut s = crate::models::AppSettings::default();
        s.launch_at_login = true;
        s.launch_at_login_elevated = true;
        s.silent_autostart = true;
        assert!(check_registration_in_sync(
            &s,
            false,
            None,
            true,
            Some(r#""C:\Prismline.exe" --autostart --silent"#),
            "--autostart --silent"
        ));
        assert!(!check_registration_in_sync(
            &s,
            true,
            Some(r#""C:\Prismline.exe" --autostart --silent"#),
            true,
            Some(r#""C:\Prismline.exe" --autostart --silent"#),
            "--autostart --silent"
        ));
        assert!(!check_registration_in_sync(
            &s,
            false,
            None,
            true,
            Some(r#""C:\Prismline.exe""#),
            "--autostart --silent"
        ));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn clear_explicit_file_integrity_ceiling_removes_medium_label() {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let tmp_dir = std::env::temp_dir().join(format!("prismline-sacl-{}", Uuid::new_v4()));
        let _ = fs::create_dir_all(&tmp_dir);
        let tmp_file = tmp_dir.join("probe.bin");
        fs::write(&tmp_file, b"ok").unwrap();

        let _ = Command::new("icacls")
            .args([tmp_file.to_string_lossy().as_ref(), "/setintegritylevel", "medium"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .unwrap();
        let before = Command::new("icacls")
            .arg(&tmp_file)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .unwrap();
        assert!(crate::toolbox::decode_console_bytes(&before.stdout).contains("Mandatory Label"));

        let cleared = clear_explicit_file_integrity_ceiling(&tmp_file);
        assert!(cleared, "SetNamedSecurityInfoW should succeed on owned temp file");

        let after = Command::new("icacls")
            .arg(&tmp_file)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .unwrap();
        assert!(
            !crate::toolbox::decode_console_bytes(&after.stdout).contains("Mandatory Label"),
            "explicit Mandatory Label should be removed, got: {}",
            crate::toolbox::decode_console_bytes(&after.stdout)
        );
        let _ = fs::remove_dir_all(&tmp_dir);
    }
}
