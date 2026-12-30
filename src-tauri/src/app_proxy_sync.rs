use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

use crate::models::{
    AppProxyRule, AppProxySyncAppView, AppProxySyncConfig, AppProxySyncEntryView,
    AppProxySyncProcessStatus, AppProxySyncRunResult, AppProxySyncSnapshot, ConnectionItem,
};
use crate::service_ipc::{has_reparse_point_in_ancestry, reject_hardlinks};
use crate::storage::{atomic_write_str, ensure_dirs, load_app_rules};

const CONFIG_FILE_NAME: &str = "app-proxy-sync.json";
const HISTORY_FILE_NAME: &str = "app-proxy-sync-history.json";

const APP_FAMILIES: &[(&str, &str)] = &[
    ("antigravity", "Antigravity"),
    ("t3code", "T3 Code"),
    ("codex", "Codex"),
    ("opencode", "OpenCode"),
    ("gemini", "Gemini"),
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncHistory {
    #[serde(default)]
    last_backup_paths: HashMap<String, String>,
    #[serde(default)]
    last_errors: HashMap<String, String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EntryFormat {
    JsonToolkit,
    JsonPowertools,
    JsonMagpieAgy,
    JsonMagpieSettings,
    JsonOpencodeService,
    JsonField,
    IniProxy,
    Ps1Env,
    DotEnv,
    CmdEnv,
    VbsEnv,
}

impl EntryFormat {
    fn as_str(self) -> &'static str {
        match self {
            Self::JsonToolkit
            | Self::JsonPowertools
            | Self::JsonMagpieAgy
            | Self::JsonMagpieSettings
            | Self::JsonOpencodeService => "json",
            Self::JsonField => "json_field",
            Self::IniProxy => "ini_proxy",
            Self::Ps1Env => "ps1_env",
            Self::DotEnv => "env",
            Self::CmdEnv => "cmd",
            Self::VbsEnv => "vbs",
        }
    }

    fn from_custom_str(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "json_field" | "json" => Self::JsonField,
            "ini_proxy" | "ini" | "gitconfig" | "npmrc" => Self::IniProxy,
            "ps1_env" | "ps1" | "powershell" => Self::Ps1Env,
            "cmd" | "bat" => Self::CmdEnv,
            "vbs" => Self::VbsEnv,
            _ => Self::DotEnv,
        }
    }
}

#[derive(Debug, Clone)]
struct DiscoveredEntry {
    id: String,
    app_id: String,
    label: String,
    path: PathBuf,
    display_path: String,
    format: EntryFormat,
    json_key_path: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ObservedProcess {
    pub pid: u32,
    pub exe_name: String,
    pub cmdline: String,
    pub loopback_tcp_ports: Vec<u16>,
}

#[derive(Debug, Clone, Default)]
pub struct AppProxySyncEnv {
    pub user_profile: Option<PathBuf>,
    pub local_app_data: Option<PathBuf>,
    pub t3code_home: Option<PathBuf>,
    pub extra_t3code_dirs: Vec<PathBuf>,
    pub skip_live_processes: bool,
    pub mock_processes: Option<Vec<ObservedProcess>>,
}

impl AppProxySyncEnv {
    pub fn from_system(app_rules: &[AppProxyRule]) -> Self {
        let user_profile = std::env::var_os("USERPROFILE")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME")
                    .filter(|v| !v.is_empty())
                    .map(PathBuf::from)
            });
        let local_app_data = std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);
        let t3code_home = std::env::var_os("T3CODE_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);

        let mut extra_t3code_dirs: Vec<PathBuf> = Vec::new();
        let mut seen_dirs: HashSet<String> = HashSet::new();
        if let Some(ref home) = t3code_home {
            seen_dirs.insert(norm_path_key(home));
        }
        if let Some(ref local) = local_app_data {
            let default_prog = local.join("Programs").join("T3 Code");
            if default_prog.is_dir() && seen_dirs.insert(norm_path_key(&default_prog)) {
                extra_t3code_dirs.push(default_prog);
            }
        }
        for rule in app_rules {
            if let Some(ref exe) = rule.exe_path {
                let p = Path::new(exe.trim());
                let file_low = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if matches!(file_low.as_str(), "t3 code.exe" | "t3code.exe" | "t3.exe") {
                    if let Some(parent) = p.parent() {
                        if parent.is_dir() && seen_dirs.insert(norm_path_key(parent)) {
                            extra_t3code_dirs.push(parent.to_path_buf());
                        }
                    }
                }
            }
        }

        Self {
            user_profile,
            local_app_data,
            t3code_home,
            extra_t3code_dirs,
            skip_live_processes: false,
            mock_processes: None,
        }
    }
}

fn norm_path_key(p: &Path) -> String {
    p.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn load_config(base: &Path) -> AppProxySyncConfig {
    let path = base.join(CONFIG_FILE_NAME);
    fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<AppProxySyncConfig>(&raw).ok())
        .unwrap_or_default()
}

fn save_config(base: &Path, cfg: &AppProxySyncConfig) -> Result<(), String> {
    ensure_dirs(base)?;
    let path = base.join(CONFIG_FILE_NAME);
    let text = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("序列化应用代理同步配置失败: {}", e))?;
    atomic_write_str(&path, &text)
}

fn load_history(base: &Path) -> SyncHistory {
    let path = base.join(HISTORY_FILE_NAME);
    fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<SyncHistory>(&raw).ok())
        .unwrap_or_default()
}

fn save_history(base: &Path, history: &SyncHistory) -> Result<(), String> {
    ensure_dirs(base)?;
    let path = base.join(HISTORY_FILE_NAME);
    let text = serde_json::to_string_pretty(history)
        .map_err(|e| format!("序列化应用代理同步记录失败: {}", e))?;
    atomic_write_str(&path, &text)
}

fn is_ignored_script_name(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    low.contains(".prismline-bak-")
        || low.contains(".bak")
        || low.ends_with(".tmp")
        || low.ends_with(".log")
        || low.starts_with('.')
}

fn short_hash_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    format!(
        "{:02x}{:02x}{:02x}{:02x}",
        digest[0], digest[1], digest[2], digest[3]
    )
}

fn format_display_path(path: &Path, env: &AppProxySyncEnv) -> String {
    let raw = path.to_string_lossy().replace('/', "\\");
    let raw_low = raw.to_ascii_lowercase();
    for (token, root_opt) in [
        ("%T3CODE_HOME%", env.t3code_home.as_ref()),
        ("%LOCALAPPDATA%", env.local_app_data.as_ref()),
        ("%USERPROFILE%", env.user_profile.as_ref()),
    ] {
        if let Some(root) = root_opt {
            let root_str = root
                .to_string_lossy()
                .replace('/', "\\")
                .trim_end_matches('\\')
                .to_string();
            if !root_str.is_empty() {
                let prefix_low = format!("{}\\", root_str.to_ascii_lowercase());
                if raw_low.starts_with(&prefix_low) {
                    return format!("{}\\{}", token, &raw[root_str.len() + 1..]);
                }
            }
        }
    }
    raw
}

fn text_has_proxy_directive_cmd(text: &str) -> bool {
    for line in text.lines() {
        let trimmed = line.trim();
        let low = trimmed.to_ascii_lowercase();
        if trimmed.is_empty() || low.starts_with("::") || low.starts_with("rem ") || low == "rem" {
            continue;
        }
        if low.contains("http_proxy=")
            || low.contains("https_proxy=")
            || low.contains("all_proxy=")
            || low.contains("--proxy-server=")
        {
            return true;
        }
    }
    false
}

fn discover_entries(env: &AppProxySyncEnv) -> Vec<DiscoveredEntry> {
    let mut entries = Vec::new();
    let mut seen_paths: HashSet<String> = HashSet::new();

    let mut push_entry = |id: String,
                          app_id: &str,
                          label: String,
                          path: PathBuf,
                          format: EntryFormat| {
        let key = norm_path_key(&path);
        if seen_paths.insert(key) {
            let display_path = format_display_path(&path, env);
            entries.push(DiscoveredEntry {
                id,
                app_id: app_id.to_string(),
                label,
                path,
                display_path,
                format,
                json_key_path: None,
            });
        }
    };

    // 1. Antigravity family
    if let Some(ref up) = env.user_profile {
        push_entry(
            "antigravity-powertools".to_string(),
            "antigravity",
            "AGY Powertools settings.json".to_string(),
            up.join(".gemini")
                .join("antigravity")
                .join("plugin_data")
                .join("agy-powertools")
                .join("settings.json"),
            EntryFormat::JsonPowertools,
        );
    }
    if let Some(ref local) = env.local_app_data {
        push_entry(
            "antigravity-magpie-agy".to_string(),
            "antigravity",
            "magpie-agy-cli config.json".to_string(),
            local.join("magpie-agy-cli").join("config.json"),
            EntryFormat::JsonMagpieAgy,
        );
    }
    if let Some(ref up) = env.user_profile {
        push_entry(
            "antigravity-magpie-global".to_string(),
            "antigravity",
            "Magpie proxyCustom".to_string(),
            up.join(".config").join("magpie").join("settings.json"),
            EntryFormat::JsonMagpieSettings,
        );
        push_entry(
            "antigravity-start-cmd".to_string(),
            "antigravity",
            "start-antigravity.cmd".to_string(),
            up.join("start-antigravity.cmd"),
            EntryFormat::CmdEnv,
        );
        push_entry(
            "antigravity-start-vbs".to_string(),
            "antigravity",
            "start-antigravity.vbs".to_string(),
            up.join("start-antigravity.vbs"),
            EntryFormat::VbsEnv,
        );
    }

    // 2. T3 Code family
    if let Some(ref local) = env.local_app_data {
        push_entry(
            "t3code-toolkit-json".to_string(),
            "t3code",
            "Toolkit t3code-proxy.json".to_string(),
            local.join("AntigravityToolkit").join("t3code-proxy.json"),
            EntryFormat::JsonToolkit,
        );
    }
    let mut t3_dirs: Vec<PathBuf> = Vec::new();
    if let Some(ref th) = env.t3code_home {
        t3_dirs.push(th.clone());
    }
    for d in &env.extra_t3code_dirs {
        t3_dirs.push(d.clone());
    }
    for (dir_idx, t3_dir) in t3_dirs.iter().enumerate() {
        let suffix = if dir_idx == 0 {
            String::new()
        } else {
            format!("-{}", short_hash_hex(&norm_path_key(t3_dir)))
        };
        if dir_idx == 0 || t3_dir.join("T3Code-proxy-launch.cmd").is_file() {
            push_entry(
                format!("t3code-launch-cmd{}", suffix),
                "t3code",
                "T3Code-proxy-launch.cmd".to_string(),
                t3_dir.join("T3Code-proxy-launch.cmd"),
                EntryFormat::CmdEnv,
            );
        }
        if dir_idx == 0 || t3_dir.join("bin").join("t3.cmd").is_file() {
            push_entry(
                format!("t3code-bin-cmd{}", suffix),
                "t3code",
                "bin\\t3.cmd".to_string(),
                t3_dir.join("bin").join("t3.cmd"),
                EntryFormat::CmdEnv,
            );
        }
        if t3_dir.is_dir() && !has_reparse_point_in_ancestry(t3_dir) {
            if let Ok(read_dir) = fs::read_dir(t3_dir) {
                let mut extra_cmds: Vec<(String, PathBuf)> = read_dir
                    .flatten()
                    .filter_map(|item| {
                        let p = item.path();
                        let name = item.file_name().to_string_lossy().to_string();
                        if !p.is_file()
                            || has_reparse_point_in_ancestry(&p)
                            || is_ignored_script_name(&name)
                            || !name.to_ascii_lowercase().ends_with(".cmd")
                            || name.eq_ignore_ascii_case("T3Code-proxy-launch.cmd")
                        {
                            return None;
                        }
                        Some((name, p))
                    })
                    .collect();
                extra_cmds.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));
                for (name, p) in extra_cmds {
                    let should_include = fs::read(&p)
                        .ok()
                        .and_then(|bytes| decode_preserving_encoding(&bytes).ok())
                        .is_some_and(|(text, _)| text_has_proxy_directive_cmd(&text));
                    if should_include {
                        push_entry(
                            format!("t3code-cmd-{}", short_hash_hex(&norm_path_key(&p))),
                            "t3code",
                            name,
                            p,
                            EntryFormat::CmdEnv,
                        );
                    }
                }
            }
        }
    }

    // 3. Codex family
    if let Some(ref up) = env.user_profile {
        push_entry(
            "codex-env".to_string(),
            "codex",
            ".codex\\.env".to_string(),
            up.join(".codex").join(".env"),
            EntryFormat::DotEnv,
        );
    }

    // 4. OpenCode family
    if let Some(ref up) = env.user_profile {
        push_entry(
            "opencode-service".to_string(),
            "opencode",
            "OpenCode service.json".to_string(),
            up.join(".config").join("opencode").join("service.json"),
            EntryFormat::JsonOpencodeService,
        );
    }

    // 5. Gemini family
    if let Some(ref local) = env.local_app_data {
        push_entry(
            "gemini-toolkit-json".to_string(),
            "gemini",
            "Toolkit gemini-proxy.json".to_string(),
            local.join("AntigravityToolkit").join("gemini-proxy.json"),
            EntryFormat::JsonToolkit,
        );
    }

    entries
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FileEncoding {
    Utf8Bom,
    Utf8,
    #[cfg(target_os = "windows")]
    Acp,
}

fn decode_preserving_encoding(bytes: &[u8]) -> Result<(String, FileEncoding), String> {
    if bytes.contains(&0) {
        return Err("文件包含二进制 NUL 字节，已拒绝修改".to_string());
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let rest = std::str::from_utf8(&bytes[3..])
            .map_err(|_| "UTF-8 BOM 文件编码损坏".to_string())?;
        return Ok((rest.to_string(), FileEncoding::Utf8Bom));
    }
    if let Ok(utf8) = std::str::from_utf8(bytes) {
        return Ok((utf8.to_string(), FileEncoding::Utf8));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(text) = decode_windows_acp(bytes) {
            let roundtrip = encode_windows_acp(&text);
            if roundtrip.as_deref() == Some(bytes) {
                return Ok((text, FileEncoding::Acp));
            }
        }
    }
    Err("不支持的文件字符编码，已拒绝修改以避免乱码".to_string())
}

fn encode_preserving_encoding(text: &str, enc: FileEncoding) -> Result<Vec<u8>, String> {
    match enc {
        FileEncoding::Utf8Bom => {
            let mut out = Vec::with_capacity(3 + text.len());
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(text.as_bytes());
            Ok(out)
        }
        FileEncoding::Utf8 => Ok(text.as_bytes().to_vec()),
        #[cfg(target_os = "windows")]
        FileEncoding::Acp => {
            encode_windows_acp(text).ok_or_else(|| "无法无损写回 ANSI/GBK 编码".to_string())
        }
    }
}

#[cfg(target_os = "windows")]
fn decode_windows_acp(bytes: &[u8]) -> Option<String> {
    use windows::Win32::Globalization::{MultiByteToWideChar, CP_ACP, MB_ERR_INVALID_CHARS};
    if bytes.is_empty() {
        return Some(String::new());
    }
    unsafe {
        let needed = MultiByteToWideChar(CP_ACP, MB_ERR_INVALID_CHARS, bytes, None);
        if needed <= 0 {
            return None;
        }
        let mut wide = vec![0u16; needed as usize];
        let written = MultiByteToWideChar(CP_ACP, MB_ERR_INVALID_CHARS, bytes, Some(&mut wide));
        if written <= 0 {
            return None;
        }
        wide.truncate(written as usize);
        String::from_utf16(&wide).ok()
    }
}

#[cfg(target_os = "windows")]
fn encode_windows_acp(text: &str) -> Option<Vec<u8>> {
    use windows::core::BOOL;
    use windows::Win32::Globalization::{WideCharToMultiByte, CP_ACP, WC_NO_BEST_FIT_CHARS};
    if text.is_empty() {
        return Some(Vec::new());
    }
    let wide: Vec<u16> = text.encode_utf16().collect();
    unsafe {
        let mut used_default = BOOL(0);
        let needed = WideCharToMultiByte(
            CP_ACP,
            WC_NO_BEST_FIT_CHARS,
            &wide,
            None,
            None,
            Some(&mut used_default),
        );
        if needed <= 0 || used_default.as_bool() {
            return None;
        }
        let mut out = vec![0u8; needed as usize];
        let mut used_default2 = BOOL(0);
        let written = WideCharToMultiByte(
            CP_ACP,
            WC_NO_BEST_FIT_CHARS,
            &wide,
            Some(&mut out),
            None,
            Some(&mut used_default2),
        );
        if written <= 0 || used_default2.as_bool() {
            return None;
        }
        out.truncate(written as usize);
        Some(out)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum UrlCheck {
    Loopback {
        port: u16,
        /// Byte range of port digits relative to the input slice.
        port_span: (usize, usize),
    },
    CustomExternal,
    NotAProxyUrl,
}

fn is_loopback_host(host: &str) -> bool {
    let h = host.trim().to_ascii_lowercase();
    h == "127.0.0.1" || h == "localhost" || h == "[::1]"
}

/// Checks whether a proxy URL targets loopback without userinfo and returns the exact
/// byte span of its decimal port digits.
fn parse_loopback_proxy_url(raw: &str) -> UrlCheck {
    let trimmed_start = raw.len() - raw.trim_start().len();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return UrlCheck::NotAProxyUrl;
    }

    let (authority_offset, has_scheme) = if let Some(idx) = trimmed.find("://") {
        let scheme = trimmed[..idx].to_ascii_lowercase();
        if !matches!(
            scheme.as_str(),
            "http" | "https" | "socks5" | "socks5h" | "socks4" | "socks4a"
        ) {
            return UrlCheck::CustomExternal;
        }
        (idx + 3, true)
    } else {
        (0, false)
    };

    let after_scheme = &trimmed[authority_offset..];
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    if authority.is_empty() {
        return UrlCheck::NotAProxyUrl;
    }
    if authority.contains('@') {
        return UrlCheck::CustomExternal;
    }

    let (host, colon_idx) = if authority.starts_with('[') {
        let Some(close_bracket) = authority.find(']') else {
            return UrlCheck::NotAProxyUrl;
        };
        let host = &authority[..=close_bracket];
        let rest = &authority[close_bracket + 1..];
        if rest.is_empty() {
            return if is_loopback_host(host) {
                UrlCheck::NotAProxyUrl
            } else {
                UrlCheck::CustomExternal
            };
        }
        if !rest.starts_with(':') {
            return UrlCheck::NotAProxyUrl;
        }
        (host, close_bracket + 1)
    } else {
        let Some(cidx) = authority.rfind(':') else {
            return if has_scheme {
                if is_loopback_host(authority) {
                    UrlCheck::NotAProxyUrl
                } else {
                    UrlCheck::CustomExternal
                }
            } else {
                UrlCheck::NotAProxyUrl
            };
        };
        (&authority[..cidx], cidx)
    };

    let port_str = &authority[colon_idx + 1..];
    if port_str.is_empty() || !port_str.bytes().all(|b| b.is_ascii_digit()) {
        return UrlCheck::NotAProxyUrl;
    }
    let Ok(port) = port_str.parse::<u16>() else {
        return UrlCheck::NotAProxyUrl;
    };
    if port == 0 {
        return UrlCheck::NotAProxyUrl;
    }

    if !is_loopback_host(host) {
        return UrlCheck::CustomExternal;
    }

    let port_start = trimmed_start + authority_offset + colon_idx + 1;
    let port_end = port_start + port_str.len();
    UrlCheck::Loopback {
        port,
        port_span: (port_start, port_end),
    }
}

#[derive(Debug, Clone)]
struct SpanEdit {
    start: usize,
    end: usize,
    replacement: String,
}

fn apply_span_edits(original: &str, mut edits: Vec<SpanEdit>) -> Result<String, String> {
    edits.sort_by(|a, b| b.start.cmp(&a.start));
    let mut prev_start = original.len() + 1;
    for e in &edits {
        if e.start > e.end || e.end > original.len() || e.end > prev_start {
            return Err("局部替换偏移异常，已取消写入".to_string());
        }
        prev_start = e.start;
    }
    let mut out = original.to_string();
    for e in edits {
        out.replace_range(e.start..e.end, &e.replacement);
    }
    Ok(out)
}

#[derive(Debug, Clone)]
struct JsonValueSpan {
    /// Raw byte span of the JSON value token (including quotes for strings).
    start: usize,
    end: usize,
    /// Object children keyed by decoded property name.
    fields: HashMap<String, JsonValueSpan>,
}

struct JsonScanner<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonScanner<'a> {
    fn new(src: &'a str) -> Self {
        Self {
            src,
            bytes: src.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len()
            && matches!(self.bytes[self.pos], b' ' | b'\t' | b'\r' | b'\n')
        {
            self.pos += 1;
        }
    }

    fn parse_string_raw(&mut self) -> Result<(usize, usize, String), String> {
        let start = self.pos;
        if self.bytes.get(self.pos) != Some(&b'"') {
            return Err("JSON 语法错误：预期引号".to_string());
        }
        self.pos += 1;
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b'\\' => {
                    self.pos += 2;
                }
                b'"' => {
                    self.pos += 1;
                    let end = self.pos;
                    let decoded: String = serde_json::from_str(&self.src[start..end])
                        .map_err(|_| "JSON 字符串转义无效".to_string())?;
                    return Ok((start, end, decoded));
                }
                _ => self.pos += 1,
            }
        }
        Err("JSON 字符串未闭合".to_string())
    }

    fn parse_value(&mut self) -> Result<JsonValueSpan, String> {
        self.skip_ws();
        let start = self.pos;
        let Some(&b) = self.bytes.get(self.pos) else {
            return Err("JSON 意外结束".to_string());
        };
        match b {
            b'{' => {
                self.pos += 1;
                let mut fields = HashMap::new();
                self.skip_ws();
                if self.bytes.get(self.pos) == Some(&b'}') {
                    self.pos += 1;
                    return Ok(JsonValueSpan {
                        start,
                        end: self.pos,
                        fields,
                    });
                }
                loop {
                    self.skip_ws();
                    let (_, _, key) = self.parse_string_raw()?;
                    self.skip_ws();
                    if self.bytes.get(self.pos) != Some(&b':') {
                        return Err("JSON 对象缺少冒号".to_string());
                    }
                    self.pos += 1;
                    let val = self.parse_value()?;
                    if fields.insert(key, val).is_some() {
                        return Err("JSON 存在重复键，已拒绝自动修改".to_string());
                    }
                    self.skip_ws();
                    match self.bytes.get(self.pos) {
                        Some(&b',') => self.pos += 1,
                        Some(&b'}') => {
                            self.pos += 1;
                            return Ok(JsonValueSpan {
                                start,
                                end: self.pos,
                                fields,
                            });
                        }
                        _ => return Err("JSON 对象分隔符错误".to_string()),
                    }
                }
            }
            b'[' => {
                self.pos += 1;
                self.skip_ws();
                if self.bytes.get(self.pos) == Some(&b']') {
                    self.pos += 1;
                    return Ok(JsonValueSpan {
                        start,
                        end: self.pos,
                        fields: HashMap::new(),
                    });
                }
                loop {
                    let _ = self.parse_value()?;
                    self.skip_ws();
                    match self.bytes.get(self.pos) {
                        Some(&b',') => self.pos += 1,
                        Some(&b']') => {
                            self.pos += 1;
                            return Ok(JsonValueSpan {
                                start,
                                end: self.pos,
                                fields: HashMap::new(),
                            });
                        }
                        _ => return Err("JSON 数组分隔符错误".to_string()),
                    }
                }
            }
            b'"' => {
                let (s, e, _) = self.parse_string_raw()?;
                Ok(JsonValueSpan {
                    start: s,
                    end: e,
                    fields: HashMap::new(),
                })
            }
            _ => {
                while self.pos < self.bytes.len()
                    && !matches!(
                        self.bytes[self.pos],
                        b',' | b'}' | b']' | b' ' | b'\t' | b'\r' | b'\n'
                    )
                {
                    self.pos += 1;
                }
                let end = self.pos;
                if end == start {
                    return Err("JSON 值无效".to_string());
                }
                Ok(JsonValueSpan {
                    start,
                    end,
                    fields: HashMap::new(),
                })
            }
        }
    }
}

fn scan_json_root(src: &str) -> Result<JsonValueSpan, String> {
    // Also validate using serde_json so malformed tokens are rejected cleanly.
    let parsed: serde_json::Value =
        serde_json::from_str(src).map_err(|_| "JSON 解析失败".to_string())?;
    if !parsed.is_object() {
        return Err("JSON 根节点必须是对象".to_string());
    }
    let mut scanner = JsonScanner::new(src);
    let root = scanner.parse_value()?;
    scanner.skip_ws();
    if scanner.pos != src.len() {
        return Err("JSON 尾部存在多余内容".to_string());
    }
    Ok(root)
}

#[derive(Debug, Clone)]
struct InspectOutcome {
    /// `synced` | `drifted` | `custom_external` | `missing` | `parse_error`
    raw_state: &'static str,
    detected_port: Option<u16>,
    edits: Vec<SpanEdit>,
    error: Option<String>,
}

fn push_json_url_field_check(
    src: &str,
    field: &JsonValueSpan,
    target_port: u16,
    ports: &mut Vec<u16>,
    edits: &mut Vec<SpanEdit>,
    saw_external: &mut bool,
) -> Result<(), String> {
    let raw_token = &src[field.start..field.end];
    if raw_token == "null" {
        return Ok(());
    }
    let decoded: String =
        serde_json::from_str(raw_token).map_err(|_| "代理 URL 字段不是字符串".to_string())?;
    // If string contains backslash/unicode escapes around authority, avoid corrupting escaped raw slice.
    if raw_token.len() < 2 {
        return Err("代理 URL 字段格式无效".to_string());
    }
    let inner = &raw_token[1..raw_token.len() - 1];
    if inner.contains('\\') {
        // Only reject patching if the decoded value is actually a proxy URL needing change.
        match parse_loopback_proxy_url(&decoded) {
            UrlCheck::Loopback { port, .. } => {
                ports.push(port);
                if port != target_port {
                    return Err("代理 URL 含转义字符，已拒绝自动改写".to_string());
                }
                return Ok(());
            }
            UrlCheck::CustomExternal => {
                *saw_external = true;
                return Ok(());
            }
            UrlCheck::NotAProxyUrl => return Ok(()),
        }
    }
    match parse_loopback_proxy_url(inner) {
        UrlCheck::Loopback { port, port_span } => {
            ports.push(port);
            if port != target_port {
                let abs_start = field.start + 1 + port_span.0;
                let abs_end = field.start + 1 + port_span.1;
                edits.push(SpanEdit {
                    start: abs_start,
                    end: abs_end,
                    replacement: target_port.to_string(),
                });
            }
        }
        UrlCheck::CustomExternal => {
            *saw_external = true;
        }
        UrlCheck::NotAProxyUrl => {}
    }
    Ok(())
}

fn finalize_inspect_outcome(
    ports: Vec<u16>,
    edits: Vec<SpanEdit>,
    saw_external: bool,
    target_port: u16,
) -> InspectOutcome {
    if saw_external {
        return InspectOutcome {
            raw_state: "custom_external",
            detected_port: None,
            edits: Vec::new(),
            error: None,
        };
    }
    if ports.is_empty() {
        return InspectOutcome {
            raw_state: "missing",
            detected_port: None,
            edits: Vec::new(),
            error: None,
        };
    }
    let drifted_port = ports.iter().copied().find(|&p| p != target_port);
    if let Some(p) = drifted_port {
        InspectOutcome {
            raw_state: "drifted",
            detected_port: Some(p),
            edits,
            error: None,
        }
    } else {
        InspectOutcome {
            raw_state: "synced",
            detected_port: Some(target_port),
            edits: Vec::new(),
            error: None,
        }
    }
}

fn inspect_json_content(format: EntryFormat, src: &str, target_port: u16) -> InspectOutcome {
    let root = match scan_json_root(src) {
        Ok(r) => r,
        Err(e) => {
            return InspectOutcome {
                raw_state: "parse_error",
                detected_port: None,
                edits: Vec::new(),
                error: Some(e),
            }
        }
    };

    let mut ports = Vec::new();
    let mut edits = Vec::new();
    let mut saw_external = false;

    match format {
        EntryFormat::JsonToolkit => {
            if let Some(url_field) = root.fields.get("proxyUrl") {
                if let Err(e) = push_json_url_field_check(
                    src,
                    url_field,
                    target_port,
                    &mut ports,
                    &mut edits,
                    &mut saw_external,
                ) {
                    return InspectOutcome {
                        raw_state: "parse_error",
                        detected_port: None,
                        edits: Vec::new(),
                        error: Some(e),
                    };
                }
            }
            if !saw_external {
                if let Some(port_field) = root.fields.get("port") {
                    let raw = src[port_field.start..port_field.end].trim();
                    match raw.parse::<u16>() {
                        Ok(0) if ports.is_empty() => {}
                        Ok(p) if p > 0 => {
                            ports.push(p);
                            if p != target_port {
                                edits.push(SpanEdit {
                                    start: port_field.start,
                                    end: port_field.end,
                                    replacement: target_port.to_string(),
                                });
                            }
                        }
                        _ => {
                            return InspectOutcome {
                                raw_state: "parse_error",
                                detected_port: None,
                                edits: Vec::new(),
                                error: Some("port 字段不是有效端口号".to_string()),
                            }
                        }
                    }
                }
            }
        }
        EntryFormat::JsonPowertools => {
            if let Some(url_field) = root.fields.get("proxyUrl") {
                if let Err(e) = push_json_url_field_check(
                    src,
                    url_field,
                    target_port,
                    &mut ports,
                    &mut edits,
                    &mut saw_external,
                ) {
                    return InspectOutcome {
                        raw_state: "parse_error",
                        detected_port: None,
                        edits: Vec::new(),
                        error: Some(e),
                    };
                }
            }
        }
        EntryFormat::JsonMagpieAgy => {
            if let Some(proxy_obj) = root.fields.get("proxy") {
                if !proxy_obj.fields.is_empty() {
                    let host_ok = match proxy_obj.fields.get("host") {
                        Some(hf) => {
                            match serde_json::from_str::<String>(&src[hf.start..hf.end]) {
                                Ok(h) => {
                                    let low = h.trim().to_ascii_lowercase();
                                    low == "127.0.0.1"
                                        || low == "localhost"
                                        || low == "::1"
                                        || low == "[::1]"
                                }
                                Err(_) => {
                                    return InspectOutcome {
                                        raw_state: "parse_error",
                                        detected_port: None,
                                        edits: Vec::new(),
                                        error: Some("proxy.host 字段无效".to_string()),
                                    }
                                }
                            }
                        }
                        None => false,
                    };
                    if !host_ok {
                        saw_external = true;
                    } else if let Some(pf) = proxy_obj.fields.get("port") {
                        let raw = src[pf.start..pf.end].trim();
                        match raw.parse::<u16>() {
                            Ok(p) if p > 0 => {
                                ports.push(p);
                                if p != target_port {
                                    edits.push(SpanEdit {
                                        start: pf.start,
                                        end: pf.end,
                                        replacement: target_port.to_string(),
                                    });
                                }
                            }
                            _ => {
                                return InspectOutcome {
                                    raw_state: "parse_error",
                                    detected_port: None,
                                    edits: Vec::new(),
                                    error: Some("proxy.port 字段不是有效端口号".to_string()),
                                }
                            }
                        }
                    }
                }
            }
        }
        EntryFormat::JsonMagpieSettings => {
            if let Some(url_field) = root.fields.get("proxyCustom") {
                if let Err(e) = push_json_url_field_check(
                    src,
                    url_field,
                    target_port,
                    &mut ports,
                    &mut edits,
                    &mut saw_external,
                ) {
                    return InspectOutcome {
                        raw_state: "parse_error",
                        detected_port: None,
                        edits: Vec::new(),
                        error: Some(e),
                    };
                }
            }
        }
        EntryFormat::JsonOpencodeService => {
            // Strictly inspect only `env` proxy keys; never read or expose `password` or other keys.
            if let Some(env_obj) = root.fields.get("env") {
                let mut keys: Vec<&String> = env_obj
                    .fields
                    .keys()
                    .filter(|k| {
                        matches!(
                            k.to_ascii_uppercase().as_str(),
                            "HTTP_PROXY" | "HTTPS_PROXY" | "ALL_PROXY"
                        )
                    })
                    .collect();
                keys.sort();
                for k in keys {
                    if let Some(field) = env_obj.fields.get(k) {
                        if let Err(e) = push_json_url_field_check(
                            src,
                            field,
                            target_port,
                            &mut ports,
                            &mut edits,
                            &mut saw_external,
                        ) {
                            return InspectOutcome {
                                raw_state: "parse_error",
                                detected_port: None,
                                edits: Vec::new(),
                                error: Some(e),
                            };
                        }
                    }
                }
            }
        }
        _ => {}
    }

    finalize_inspect_outcome(ports, edits, saw_external, target_port)
}

fn is_proxy_env_key(key: &str) -> bool {
    matches!(
        key.trim().to_ascii_uppercase().as_str(),
        "HTTP_PROXY" | "HTTPS_PROXY" | "ALL_PROXY"
    )
}

fn line_slices(src: &str) -> Vec<(usize, &str)> {
    let mut out = Vec::new();
    let mut offset = 0usize;
    for chunk in src.split_inclusive('\n') {
        let trimmed = chunk.strip_suffix('\n').unwrap_or(chunk);
        let trimmed = trimmed.strip_suffix('\r').unwrap_or(trimmed);
        out.push((offset, trimmed));
        offset += chunk.len();
    }
    if !src.is_empty() && !src.ends_with('\n') && offset < src.len() {
        out.push((offset, &src[offset..]));
    }
    out
}

fn unquote_slice(raw: &str) -> (usize, &str) {
    let lead = raw.len() - raw.trim_start().len();
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        (lead + 1, &trimmed[1..trimmed.len() - 1])
    } else {
        (lead, trimmed)
    }
}

fn record_url_slice(
    line_offset: usize,
    val_offset: usize,
    val_slice: &str,
    target_port: u16,
    ports: &mut Vec<u16>,
    edits: &mut Vec<SpanEdit>,
    saw_external: &mut bool,
) {
    match parse_loopback_proxy_url(val_slice) {
        UrlCheck::Loopback { port, port_span } => {
            ports.push(port);
            if port != target_port {
                edits.push(SpanEdit {
                    start: line_offset + val_offset + port_span.0,
                    end: line_offset + val_offset + port_span.1,
                    replacement: target_port.to_string(),
                });
            }
        }
        UrlCheck::CustomExternal => {
            *saw_external = true;
        }
        UrlCheck::NotAProxyUrl => {}
    }
}

fn inspect_dotenv_content(src: &str, target_port: u16) -> InspectOutcome {
    let mut ports = Vec::new();
    let mut edits = Vec::new();
    let mut saw_external = false;

    for (line_offset, line) in line_slices(src) {
        let trimmed = line.trim_start();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let body_start = line.len() - trimmed.len();
        let body = if let Some(rest) = trimmed.strip_prefix("export ") {
            rest
        } else {
            trimmed
        };
        let export_delta = trimmed.len() - body.len();
        let Some(eq_idx) = body.find('=') else {
            continue;
        };
        let key = &body[..eq_idx];
        if !is_proxy_env_key(key) {
            continue;
        }
        let rhs_raw = &body[eq_idx + 1..];
        let (quote_delta, val_slice) = unquote_slice(rhs_raw);
        let val_offset = body_start + export_delta + eq_idx + 1 + quote_delta;
        record_url_slice(
            line_offset,
            val_offset,
            val_slice,
            target_port,
            &mut ports,
            &mut edits,
            &mut saw_external,
        );
    }

    finalize_inspect_outcome(ports, edits, saw_external, target_port)
}

fn inspect_cmd_content(src: &str, target_port: u16) -> InspectOutcome {
    let mut ports = Vec::new();
    let mut edits = Vec::new();
    let mut saw_external = false;

    for (line_offset, line) in line_slices(src) {
        let trimmed = line.trim_start();
        let leading_ws = line.len() - trimmed.len();
        let (cmd_slice, body_start) = if let Some(rest) = trimmed.strip_prefix('@') {
            let after_at = rest.trim_start();
            let at_ws = rest.len() - after_at.len();
            (after_at, leading_ws + 1 + at_ws)
        } else {
            (trimmed, leading_ws)
        };
        let low = cmd_slice.to_ascii_lowercase();
        if cmd_slice.is_empty() || low.starts_with("::") || low.starts_with("rem ") || low == "rem" {
            continue;
        }

        // Form 1: set "HTTP_PROXY=http://127.0.0.1:17890" or @set HTTP_PROXY=http://127.0.0.1:17890
        if low.starts_with("set ") || low.starts_with("set\t") {
            let after_set = &cmd_slice[3..];
            let ws_len = after_set.len() - after_set.trim_start().len();
            let rest = &after_set[ws_len..];
            let rest_offset = body_start + 3 + ws_len;
            if let Some(quoted) = rest.strip_prefix('"') {
                if let Some(close_q) = quoted.find('"') {
                    let inner = &quoted[..close_q];
                    if let Some(eq_idx) = inner.find('=') {
                        if is_proxy_env_key(&inner[..eq_idx]) {
                            let val_slice = &inner[eq_idx + 1..];
                            let val_offset = rest_offset + 1 + eq_idx + 1;
                            record_url_slice(
                                line_offset,
                                val_offset,
                                val_slice,
                                target_port,
                                &mut ports,
                                &mut edits,
                                &mut saw_external,
                            );
                        }
                    }
                }
            } else if let Some(eq_idx) = rest.find('=') {
                if is_proxy_env_key(&rest[..eq_idx]) {
                    let rhs = &rest[eq_idx + 1..];
                    let end_tok = rhs
                        .find(|c: char| c.is_whitespace() || matches!(c, '&' | '|'))
                        .unwrap_or(rhs.len());
                    let val_raw = &rhs[..end_tok];
                    let (q_delta, val_slice) = unquote_slice(val_raw);
                    let val_offset = rest_offset + eq_idx + 1 + q_delta;
                    record_url_slice(
                        line_offset,
                        val_offset,
                        val_slice,
                        target_port,
                        &mut ports,
                        &mut edits,
                        &mut saw_external,
                    );
                }
            }
        }

        // Form 2: --proxy-server=http://127.0.0.1:17890 (can appear anywhere on a command line)
        let mut search_from = 0usize;
        let line_low = line.to_ascii_lowercase();
        while let Some(rel) = line_low[search_from..].find("--proxy-server=") {
            let abs = search_from + rel;
            let val_start = abs + "--proxy-server=".len();
            let tail = &line[val_start..];
            let (q_delta, val_slice, advance) = if let Some(quoted) = tail.strip_prefix('"') {
                let end_q = quoted.find('"').unwrap_or(quoted.len());
                (1usize, &quoted[..end_q], end_q + 2)
            } else {
                let end_tok = tail
                    .find(|c: char| c.is_whitespace() || matches!(c, '"' | '&' | '|'))
                    .unwrap_or(tail.len());
                (0usize, &tail[..end_tok], end_tok)
            };
            record_url_slice(
                line_offset,
                val_start + q_delta,
                val_slice,
                target_port,
                &mut ports,
                &mut edits,
                &mut saw_external,
            );
            search_from = val_start + advance.max(1);
            if search_from >= line.len() {
                break;
            }
        }
    }

    finalize_inspect_outcome(ports, edits, saw_external, target_port)
}

fn inspect_vbs_content(src: &str, target_port: u16) -> InspectOutcome {
    let mut ports = Vec::new();
    let mut edits = Vec::new();
    let mut saw_external = false;

    for (line_offset, line) in line_slices(src) {
        let trimmed = line.trim_start();
        if trimmed.is_empty() || trimmed.starts_with('\'') {
            continue;
        }
        let body_start = line.len() - trimmed.len();
        let low = trimmed.to_ascii_lowercase();
        let Some(env_rel) = low.find("env(") else {
            continue;
        };
        // Avoid matching comments after `'`
        if trimmed[..env_rel].contains('\'') {
            continue;
        }
        let after_env = &trimmed[env_rel + 4..];
        let Some(close_p) = after_env.find(')') else {
            continue;
        };
        let key_raw = after_env[..close_p].trim();
        let key_unquoted = key_raw.trim_matches('"');
        if !is_proxy_env_key(key_unquoted) {
            continue;
        }
        let after_paren = &after_env[close_p + 1..];
        let Some(eq_rel) = after_paren.find('=') else {
            continue;
        };
        let rhs = &after_paren[eq_rel + 1..];
        let rhs_ws = rhs.len() - rhs.trim_start().len();
        let rhs_trimmed = &rhs[rhs_ws..];
        if let Some(quoted) = rhs_trimmed.strip_prefix('"') {
            if let Some(end_q) = quoted.find('"') {
                let val_slice = &quoted[..end_q];
                let val_offset =
                    body_start + env_rel + 4 + close_p + 1 + eq_rel + 1 + rhs_ws + 1;
                record_url_slice(
                    line_offset,
                    val_offset,
                    val_slice,
                    target_port,
                    &mut ports,
                    &mut edits,
                    &mut saw_external,
                );
            }
        }
    }

    finalize_inspect_outcome(ports, edits, saw_external, target_port)
}

fn inspect_json_field_content(src: &str, key_path: Option<&str>, target_port: u16) -> InspectOutcome {
    let raw_key = key_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("proxy");
    let needle = format!("\"{}\"", raw_key);
    let mut ports = Vec::new();
    let mut edits = Vec::new();
    let mut saw_external = false;
    let mut line_offset = 0usize;
    let mut in_block_comment = false;
    for chunk in src.split_inclusive('\n') {
        let line = chunk.trim_end_matches(&['\r', '\n'][..]);
        let trimmed = line.trim_start();
        let skip_line = if in_block_comment {
            if let Some(end_idx) = line.find("*/") {
                in_block_comment = false;
                line[end_idx + 2..].trim().is_empty()
            } else {
                true
            }
        } else if trimmed.starts_with("/*") {
            if let Some(end_idx) = trimmed[2..].find("*/") {
                trimmed[2 + end_idx + 2..].trim().is_empty()
            } else {
                in_block_comment = true;
                true
            }
        } else {
            trimmed.starts_with("//")
        };
        if !skip_line {
            if let Some(key_pos) = line.find(needle.as_str()) {
                let after_key = &line[key_pos + needle.len()..];
                if let Some(colon_rel) = after_key.find(':') {
                    let after_colon = &after_key[colon_rel + 1..];
                    let ws_len = after_colon.len() - after_colon.trim_start().len();
                    let val_area = &after_colon[ws_len..];
                    if let Some(quoted) = val_area.strip_prefix('"') {
                        if let Some(end_q) = quoted.find('"') {
                            let val_slice = &quoted[..end_q];
                            let val_offset =
                                key_pos + needle.len() + colon_rel + 1 + ws_len + 1;
                            record_url_slice(
                                line_offset,
                                val_offset,
                                val_slice,
                                target_port,
                                &mut ports,
                                &mut edits,
                                &mut saw_external,
                            );
                        }
                    }
                }
            }
        }
        line_offset += chunk.len();
    }
    finalize_inspect_outcome(ports, edits, saw_external, target_port)
}

fn check_braces_balanced_jsonc(src: &str) -> bool {
    let mut depth = 0i32;
    let mut in_str = false;
    let mut escaped = false;
    let mut chars = src.chars().peekable();
    while let Some(c) = chars.next() {
        if in_str {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_str = false;
            }
            continue;
        }
        if c == '/' && chars.peek() == Some(&'/') {
            for nc in chars.by_ref() {
                if nc == '\n' {
                    break;
                }
            }
            continue;
        }
        if c == '/' && chars.peek() == Some(&'*') {
            let _ = chars.next();
            let mut prev = '\0';
            for nc in chars.by_ref() {
                if prev == '*' && nc == '/' {
                    break;
                }
                prev = nc;
            }
            continue;
        }
        if c == '"' {
            in_str = true;
        } else if c == '{' || c == '[' {
            depth += 1;
        } else if c == '}' || c == ']' {
            depth -= 1;
            if depth < 0 {
                return false;
            }
        }
    }
    !in_str && depth == 0
}

pub fn resolve_custom_app_path(raw: &str, env: &AppProxySyncEnv) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("配置文件路径不能为空".to_string());
    }
    if trimmed.contains('\0') || trimmed.chars().any(|c| c.is_control()) {
        return Err("配置文件路径包含非法控制字符".to_string());
    }
    let mut expanded = trimmed.to_string();
    let appdata = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| env.user_profile.as_ref().map(|p| p.join("AppData").join("Roaming")));
    for (token, val) in [
        ("%USERPROFILE%", env.user_profile.as_ref()),
        ("%LOCALAPPDATA%", env.local_app_data.as_ref()),
        ("%APPDATA%", appdata.as_ref()),
        ("%T3CODE_HOME%", env.t3code_home.as_ref()),
    ] {
        if let Some(root) = val {
            let root_str = root.to_string_lossy().into_owned();
            let mut lower = expanded.to_ascii_lowercase();
            let tok_low = token.to_ascii_lowercase();
            while let Some(idx) = lower.find(&tok_low) {
                expanded.replace_range(idx..idx + token.len(), &root_str);
                lower = expanded.to_ascii_lowercase();
            }
        }
    }
    let normalized = expanded.replace('/', "\\");
    if normalized.starts_with(r"\\") {
        return Err("安全策略禁止配置 UNC 网络共享路径".to_string());
    }
    if normalized.split('\\').any(|seg| seg == "..") {
        return Err("安全策略禁止路径包含 '..' 穿越片段".to_string());
    }
    let low = normalized.to_ascii_lowercase();
    let mut blocked_prefixes = vec![
        "c:\\windows\\".to_string(),
        "c:\\program files\\".to_string(),
        "c:\\program files (x86)\\".to_string(),
        "c:\\programdata\\".to_string(),
    ];
    for var_name in ["SystemRoot", "WINDIR", "ProgramData", "ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(v) = std::env::var_os(var_name) {
            let mut s = v.to_string_lossy().replace('/', "\\").to_ascii_lowercase();
            if !s.ends_with('\\') {
                s.push('\\');
            }
            blocked_prefixes.push(s);
        }
    }
    for blocked in &blocked_prefixes {
        if low == blocked.trim_end_matches('\\') || low.starts_with(blocked.as_str()) {
            return Err("安全策略禁止修改系统敏感目录下的文件".to_string());
        }
    }
    let pb = PathBuf::from(&normalized);
    if !pb.is_absolute() {
        return Err("自定义配置文件路径必须为绝对路径或 %USERPROFILE% / %APPDATA% / %LOCALAPPDATA% 开头".to_string());
    }
    if pb.exists() && has_reparse_point_in_ancestry(&pb) {
        return Err("检测到符号链接或重解析点，已拒绝".to_string());
    }
    Ok(pb)
}

fn discover_entries_with_custom(
    env: &AppProxySyncEnv,
    custom_apps: &[crate::models::CustomAppProxyConfig],
) -> Vec<DiscoveredEntry> {
    let mut entries = discover_entries(env);
    for ca in custom_apps.iter().filter(|c| c.enabled) {
        if let Ok(path) = resolve_custom_app_path(&ca.path, env) {
            let display_path = format_display_path(&path, env);
            entries.push(DiscoveredEntry {
                id: format!("custom-{}", ca.id),
                app_id: ca.app_id.clone(),
                label: ca.label.clone(),
                path,
                display_path,
                format: EntryFormat::from_custom_str(&ca.format),
                json_key_path: ca.json_key_path.clone(),
            });
        }
    }
    entries
}

fn inspect_ini_proxy_content(src: &str, target_port: u16) -> InspectOutcome {
    let mut ports = Vec::new();
    let mut edits = Vec::new();
    let mut saw_external = false;
    let mut line_offset = 0usize;
    for chunk in src.split_inclusive('\n') {
        let line = chunk.trim_end_matches(&['\r', '\n'][..]);
        let trimmed = line.trim_start();
        if !trimmed.starts_with('#') && !trimmed.starts_with(';') {
            if let Some(eq_rel) = line.find('=') {
                let key = line[..eq_rel].trim().to_ascii_lowercase();
                if matches!(
                    key.as_str(),
                    "proxy" | "https-proxy" | "http-proxy" | "all-proxy" | "socks-proxy"
                ) {
                    let rhs = &line[eq_rel + 1..];
                    let ws_len = rhs.len() - rhs.trim_start().len();
                    let val_trimmed = rhs[ws_len..].trim_end();
                    let (inner_slice, inner_offset) = if val_trimmed.len() >= 2
                        && ((val_trimmed.starts_with('"') && val_trimmed.ends_with('"'))
                            || (val_trimmed.starts_with('\'') && val_trimmed.ends_with('\'')))
                    {
                        (
                            &val_trimmed[1..val_trimmed.len() - 1],
                            eq_rel + 1 + ws_len + 1,
                        )
                    } else {
                        (val_trimmed, eq_rel + 1 + ws_len)
                    };
                    record_url_slice(
                        line_offset,
                        inner_offset,
                        inner_slice,
                        target_port,
                        &mut ports,
                        &mut edits,
                        &mut saw_external,
                    );
                }
            }
        }
        line_offset += chunk.len();
    }
    finalize_inspect_outcome(ports, edits, saw_external, target_port)
}

fn inspect_ps1_env_content(src: &str, target_port: u16) -> InspectOutcome {
    let mut ports = Vec::new();
    let mut edits = Vec::new();
    let mut saw_external = false;
    let mut line_offset = 0usize;
    for chunk in src.split_inclusive('\n') {
        let line = chunk.trim_end_matches(&['\r', '\n'][..]);
        let trimmed = line.trim_start();
        if !trimmed.starts_with('#') {
            let low = line.to_ascii_lowercase();
            for env_key in ["$env:http_proxy", "$env:https_proxy", "$env:all_proxy"] {
                if let Some(pos) = low.find(env_key) {
                    let after_key = &line[pos + env_key.len()..];
                    let next_ch = after_key.chars().next();
                    if !matches!(next_ch, Some(' ') | Some('\t') | Some('=')) {
                        continue;
                    }
                    if let Some(eq_rel) = after_key.find('=') {
                        let rhs = &after_key[eq_rel + 1..];
                        let ws_len = rhs.len() - rhs.trim_start().len();
                        let val_area = &rhs[ws_len..];
                        let quote_ch = val_area.chars().next().filter(|c| *c == '"' || *c == '\'');
                        if let Some(q) = quote_ch {
                            let inner = &val_area[1..];
                            if let Some(end_q) = inner.find(q) {
                                let val_offset =
                                    pos + env_key.len() + eq_rel + 1 + ws_len + 1;
                                record_url_slice(
                                    line_offset,
                                    val_offset,
                                    &inner[..end_q],
                                    target_port,
                                    &mut ports,
                                    &mut edits,
                                    &mut saw_external,
                                );
                            }
                        }
                    }
                }
            }
        }
        line_offset += chunk.len();
    }
    finalize_inspect_outcome(ports, edits, saw_external, target_port)
}

fn inspect_content_with_key(
    format: EntryFormat,
    json_key_path: Option<&str>,
    src: &str,
    target_port: u16,
) -> InspectOutcome {
    match format {
        EntryFormat::JsonToolkit
        | EntryFormat::JsonPowertools
        | EntryFormat::JsonMagpieAgy
        | EntryFormat::JsonMagpieSettings
        | EntryFormat::JsonOpencodeService => inspect_json_content(format, src, target_port),
        EntryFormat::JsonField => inspect_json_field_content(src, json_key_path, target_port),
        EntryFormat::IniProxy => inspect_ini_proxy_content(src, target_port),
        EntryFormat::Ps1Env => inspect_ps1_env_content(src, target_port),
        EntryFormat::DotEnv => inspect_dotenv_content(src, target_port),
        EntryFormat::CmdEnv => inspect_cmd_content(src, target_port),
        EntryFormat::VbsEnv => inspect_vbs_content(src, target_port),
    }
}

fn create_backup_file(path: &Path, orig_bytes: &[u8]) -> Result<PathBuf, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "无法确定备份目录".to_string())?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "无法确定备份文件名".to_string())?;
    let stamp = Local::now().format("%Y%m%d-%H%M%S-%3f").to_string();
    for attempt in 0..16 {
        let bak_name = if attempt == 0 {
            format!("{}.prismline-bak-{}", file_name, stamp)
        } else {
            format!("{}.prismline-bak-{}-{}", file_name, stamp, attempt)
        };
        let bak_path = parent.join(bak_name);
        match OpenOptions::new().write(true).create_new(true).open(&bak_path) {
            Ok(mut f) => {
                if let Err(e) = f.write_all(orig_bytes).and_then(|_| f.sync_all()) {
                    drop(f);
                    let _ = fs::remove_file(&bak_path);
                    return Err(format!("写入备份文件失败: {}", e));
                }
                return Ok(bak_path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("创建备份文件失败: {}", e)),
        }
    }
    Err("创建备份文件失败：时间戳碰撞次数过多".to_string())
}

fn atomic_write_bytes_regular(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "无法确定目标目录".to_string())?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("config");
    let tmp = parent.join(format!(".{}.prismline-tmp-{}", file_name, Uuid::new_v4().simple()));
    {
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|e| format!("创建临时文件失败: {}", e))?;
        if let Err(e) = f.write_all(bytes).and_then(|_| f.sync_all()) {
            drop(f);
            let _ = fs::remove_file(&tmp);
            return Err(format!("写入临时文件失败: {}", e));
        }
    }
    let mut last_err = None;
    for attempt in 0..4 {
        match fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                let retryable = matches!(
                    e.kind(),
                    std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::WouldBlock
                );
                last_err = Some(e);
                if retryable && attempt < 3 {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                    continue;
                }
                break;
            }
        }
    }
    let _ = fs::remove_file(&tmp);
    Err(format!(
        "原子替换配置文件失败: {}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "未知错误".to_string())
    ))
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PatchOutcome {
    Unchanged,
    Updated { backup_path: PathBuf },
}

fn patch_single_entry_with_verifier<F>(
    entry: &DiscoveredEntry,
    target_port: u16,
    verify_hook: F,
) -> Result<PatchOutcome, String>
where
    F: FnOnce(&Path, &str) -> Result<(), String>,
{
    if has_reparse_point_in_ancestry(&entry.path) {
        return Err("目标路径包含符号链接或重解析点，已拒绝修改".to_string());
    }
    reject_hardlinks(&entry.path)?;

    let orig_bytes = fs::read(&entry.path).map_err(|_| "读取配置文件失败".to_string())?;
    let (decoded, enc) = decode_preserving_encoding(&orig_bytes)?;
    let orig_strict_json = entry.format == EntryFormat::JsonField
        && serde_json::from_str::<serde_json::Value>(&decoded).is_ok();
    let outcome = inspect_content_with_key(
        entry.format,
        entry.json_key_path.as_deref(),
        &decoded,
        target_port,
    );
    match outcome.raw_state {
        "synced" => return Ok(PatchOutcome::Unchanged),
        "custom_external" | "missing" => return Ok(PatchOutcome::Unchanged),
        "parse_error" => {
            return Err(outcome
                .error
                .unwrap_or_else(|| "配置文件解析失败".to_string()));
        }
        "drifted" => {}
        _ => return Ok(PatchOutcome::Unchanged),
    }
    if outcome.edits.is_empty() {
        return Ok(PatchOutcome::Unchanged);
    }

    let patched_text = apply_span_edits(&decoded, outcome.edits)?;
    let pre_check = inspect_content_with_key(
        entry.format,
        entry.json_key_path.as_deref(),
        &patched_text,
        target_port,
    );
    if pre_check.raw_state != "synced" || pre_check.detected_port != Some(target_port) {
        return Err("内存预校验未通过，未写入磁盘".to_string());
    }
    if entry.format == EntryFormat::JsonField {
        if orig_strict_json {
            if serde_json::from_str::<serde_json::Value>(&patched_text).is_err() {
                return Err("补丁后 JSON 结构校验失败，未写入磁盘".to_string());
            }
        } else if !check_braces_balanced_jsonc(&patched_text) {
            return Err("补丁后 JSONC 括号不平衡，未写入磁盘".to_string());
        }
    }
    let new_bytes = encode_preserving_encoding(&patched_text, enc)?;
    if new_bytes == orig_bytes {
        return Ok(PatchOutcome::Unchanged);
    }

    let backup_path = create_backup_file(&entry.path, &orig_bytes)?;
    if let Err(write_err) = atomic_write_bytes_regular(&entry.path, &new_bytes) {
        return Err(format!("{}（原文件未损坏，备份: {}）", write_err, backup_path.file_name().and_then(|n| n.to_str()).unwrap_or("")));
    }

    let verify_res = (|| -> Result<(), String> {
        let rb_bytes = fs::read(&entry.path).map_err(|_| "写后回读失败".to_string())?;
        if rb_bytes != new_bytes {
            return Err("写后字节校验不一致".to_string());
        }
        let (rb_text, _) = decode_preserving_encoding(&rb_bytes)?;
        let post = inspect_content_with_key(
            entry.format,
            entry.json_key_path.as_deref(),
            &rb_text,
            target_port,
        );
        if post.raw_state != "synced" || post.detected_port != Some(target_port) {
            return Err("写后解析校验未达到目标端口".to_string());
        }
        verify_hook(&entry.path, &rb_text)?;
        Ok(())
    })();

    if let Err(verify_err) = verify_res {
        let rb_status = match atomic_write_bytes_regular(&entry.path, &orig_bytes) {
            Ok(()) => "已自动回滚原文件",
            Err(_) => "自动回滚失败，请使用备份文件恢复",
        };
        return Err(format!("{}，{}", verify_err, rb_status));
    }

    Ok(PatchOutcome::Updated { backup_path })
}

fn rule_matches_app(rule: &AppProxyRule, app_id: &str) -> bool {
    if !rule.enabled {
        return false;
    }
    let exe_name = rule
        .exe_path
        .as_deref()
        .and_then(|p| p.rsplit(['\\', '/']).next())
        .unwrap_or(&rule.match_value)
        .trim()
        .to_ascii_lowercase();
    let mv = rule.match_value.trim().to_ascii_lowercase();
    let nm = rule.name.trim().to_ascii_lowercase();
    let matchers: &[&str] = match app_id {
        "antigravity" => &["antigravity.exe", "agy.exe"],
        "t3code" => &["t3 code.exe", "t3code.exe", "t3.exe"],
        "codex" => &["codex.exe"],
        "opencode" => &["opencode.exe"],
        "gemini" => &["gemini.exe"],
        _ => &[],
    };
    matchers.iter().any(|m| exe_name == *m || mv == *m)
        || match app_id {
            "antigravity" => exe_name.starts_with("antigravity") || nm == "antigravity" || nm == "agy",
            "t3code" => exe_name.starts_with("t3 code") || exe_name.starts_with("t3code"),
            "codex" => exe_name.starts_with("codex"),
            "opencode" => exe_name.starts_with("opencode"),
            "gemini" => exe_name.starts_with("gemini"),
            _ => false,
        }
}

fn process_matches_app(exe_name: &str, cmdline: &str, app_id: &str) -> bool {
    let exe = exe_name.trim().to_ascii_lowercase();
    let cmd = cmdline.to_ascii_lowercase();
    match app_id {
        "antigravity" => {
            matches!(exe.as_str(), "antigravity.exe" | "agy.exe" | "agy")
                || exe.starts_with("antigravity")
        }
        "t3code" => {
            matches!(exe.as_str(), "t3 code.exe" | "t3code.exe" | "t3.exe")
                || exe.starts_with("t3code")
                || ((exe == "node.exe" || exe == "electron.exe") && cmd.contains("t3code"))
        }
        "codex" => matches!(exe.as_str(), "codex.exe" | "codex") || exe.starts_with("codex"),
        "opencode" => {
            matches!(exe.as_str(), "opencode.exe" | "opencode") || exe.starts_with("opencode")
        }
        "gemini" => {
            matches!(exe.as_str(), "gemini.exe" | "gemini")
                || (exe == "node.exe" && cmd.contains("gemini-cli"))
        }
        _ => false,
    }
}

fn extract_cmdline_proxy_ports(cmdline: &str) -> Vec<u16> {
    let mut ports = Vec::new();
    let low = cmdline.to_ascii_lowercase();
    let mut from = 0usize;
    while let Some(rel) = low[from..].find("--proxy-server=") {
        let abs = from + rel + "--proxy-server=".len();
        let tail = &cmdline[abs..];
        let val = if let Some(q) = tail.strip_prefix('"') {
            &q[..q.find('"').unwrap_or(q.len())]
        } else {
            &tail[..tail
                .find(|c: char| c.is_whitespace() || c == '"')
                .unwrap_or(tail.len())]
        };
        if let UrlCheck::Loopback { port, .. } = parse_loopback_proxy_url(val) {
            if !ports.contains(&port) {
                ports.push(port);
            }
        }
        from = abs + 1;
        if from >= cmdline.len() {
            break;
        }
    }
    ports
}

fn collect_observed_processes(env: &AppProxySyncEnv) -> Vec<ObservedProcess> {
    if let Some(ref mocked) = env.mock_processes {
        return mocked.clone();
    }
    if env.skip_live_processes {
        return Vec::new();
    }
    #[cfg(target_os = "windows")]
    {
        use sysinfo::{ProcessRefreshKind, RefreshKind, System, UpdateKind};
        let tcp_ports = crate::net_monitor::collect_process_loopback_tcp_ports();
        let mut sys = System::new_with_specifics(
            RefreshKind::new().with_processes(
                ProcessRefreshKind::new().with_cmd(UpdateKind::Always),
            ),
        );
        sys.refresh_processes_specifics(
            sysinfo::ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::new().with_cmd(UpdateKind::Always),
        );
        let mut out = Vec::new();
        for (pid, proc_info) in sys.processes() {
            let pid_u32 = pid.as_u32();
            let exe_name = proc_info.name().to_string_lossy().to_string();
            let cmdline = proc_info
                .cmd()
                .iter()
                .map(|c| c.to_string_lossy())
                .collect::<Vec<_>>()
                .join(" ");
            let loopback_tcp_ports = tcp_ports.get(&pid_u32).cloned().unwrap_or_default();
            out.push(ObservedProcess {
                pid: pid_u32,
                exe_name,
                cmdline,
                loopback_tcp_ports,
            });
        }
        out
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

fn evaluate_process_status(
    app_id: &str,
    target_port: u16,
    known_config_ports: &HashSet<u16>,
    processes: &[ObservedProcess],
) -> AppProxySyncProcessStatus {
    let mut pids = Vec::new();
    let mut stale_ports = Vec::new();
    let mut saw_target = false;

    for proc_info in processes {
        if !process_matches_app(&proc_info.exe_name, &proc_info.cmdline, app_id) {
            continue;
        }
        pids.push(proc_info.pid);
        for cp in extract_cmdline_proxy_ports(&proc_info.cmdline) {
            if cp == target_port {
                saw_target = true;
            } else if !stale_ports.contains(&cp) {
                stale_ports.push(cp);
            }
        }
        for &tp in &proc_info.loopback_tcp_ports {
            if tp == target_port {
                saw_target = true;
            } else if known_config_ports.contains(&tp) && !stale_ports.contains(&tp) {
                stale_ports.push(tp);
            }
        }
    }

    pids.sort_unstable();
    pids.dedup();
    stale_ports.sort_unstable();

    if pids.is_empty() {
        return AppProxySyncProcessStatus {
            state: "not_running".to_string(),
            pids,
            stale_ports,
            detail: "进程未运行".to_string(),
        };
    }
    if !stale_ports.is_empty() {
        let port_list = stale_ports
            .iter()
            .map(|p| p.to_string())
            .collect::<Vec<_>>()
            .join(", ");
        return AppProxySyncProcessStatus {
            state: "needs_restart".to_string(),
            pids,
            stale_ports,
            detail: format!("检测到旧代理端口 ({})，需手动重启该应用", port_list),
        };
    }
    if saw_target {
        return AppProxySyncProcessStatus {
            state: "active_on_target".to_string(),
            pids,
            stale_ports,
            detail: format!("已连接当前端口 :{}", target_port),
        };
    }
    AppProxySyncProcessStatus {
        state: "unconfirmed".to_string(),
        pids,
        stale_ports,
        detail: "进程运行中，尚未观测到当前代理端口连接".to_string(),
    }
}

fn summarize_app_sync_state(app_managed: bool, entries: &[AppProxySyncEntryView]) -> String {
    let existing: Vec<&AppProxySyncEntryView> = entries.iter().filter(|e| e.exists).collect();
    if existing.is_empty() {
        return "missing".to_string();
    }
    if existing.iter().any(|e| e.state == "parse_error") {
        return "error".to_string();
    }
    if existing.iter().any(|e| e.state == "drifted") {
        return "drifted".to_string();
    }
    if !app_managed && existing.iter().any(|e| e.state != "custom_external") {
        return "unmanaged".to_string();
    }
    if existing.iter().any(|e| e.state == "custom_external")
        && !existing.iter().any(|e| e.state == "synced")
    {
        return "custom_external".to_string();
    }
    if existing.iter().any(|e| e.state == "synced") {
        return "synced".to_string();
    }
    if existing.iter().any(|e| e.state == "unmanaged") {
        return "unmanaged".to_string();
    }
    "missing".to_string()
}

pub fn build_snapshot_in_dir(
    base: &Path,
    env: &AppProxySyncEnv,
    target_port: u16,
    active_connections: &[ConnectionItem],
    startup_drift_summary: Option<String>,
    last_error: Option<String>,
) -> AppProxySyncSnapshot {
    let cfg = load_config(base);
    let history = load_history(base);
    let app_rules = load_app_rules(base);
    let discovered = discover_entries_with_custom(env, &cfg.custom_apps);
    let processes = collect_observed_processes(env);
    let disabled_set: HashSet<&str> = cfg.disabled_entry_ids.iter().map(String::as_str).collect();

    let mut families: Vec<(String, String, bool, Option<String>, Vec<String>)> = APP_FAMILIES
        .iter()
        .map(|&(id, label)| (id.to_string(), label.to_string(), false, None, Vec::new()))
        .collect();
    for ca in &cfg.custom_apps {
        if !families.iter().any(|f| f.0 == ca.app_id) {
            families.push((
                ca.app_id.clone(),
                ca.label.clone(),
                true,
                Some(ca.id.clone()),
                ca.process_names.clone(),
            ));
        }
    }

    let mut apps = Vec::new();
    for (app_id, app_label, is_custom, custom_entry_id, custom_procs) in &families {
        let app_id = app_id.as_str();
        let app_label = app_label.as_str();
        let app_managed = cfg.managed_apps.get(app_id).copied().unwrap_or(false);
        let mut entry_views = Vec::new();
        let mut known_ports: HashSet<u16> = HashSet::new();
        known_ports.insert(target_port);

        for entry in discovered.iter().filter(|e| e.app_id == app_id) {
            let entry_managed = app_managed && !disabled_set.contains(entry.id.as_str());
            let last_backup_path = history
                .last_backup_paths
                .get(&entry.id)
                .map(|p| format_display_path(Path::new(p), env));
            let last_err = history.last_errors.get(&entry.id).cloned();

            if !entry.path.is_file() {
                entry_views.push(AppProxySyncEntryView {
                    id: entry.id.clone(),
                    app_id: entry.app_id.clone(),
                    label: entry.label.clone(),
                    display_path: entry.display_path.clone(),
                    format: entry.format.as_str().to_string(),
                    exists: false,
                    managed: entry_managed,
                    state: "missing".to_string(),
                    detected_port: None,
                    target_port,
                    last_backup_path,
                    last_error: last_err,
                });
                continue;
            }

            if has_reparse_point_in_ancestry(&entry.path) {
                entry_views.push(AppProxySyncEntryView {
                    id: entry.id.clone(),
                    app_id: entry.app_id.clone(),
                    label: entry.label.clone(),
                    display_path: entry.display_path.clone(),
                    format: entry.format.as_str().to_string(),
                    exists: true,
                    managed: entry_managed,
                    state: "parse_error".to_string(),
                    detected_port: None,
                    target_port,
                    last_backup_path,
                    last_error: Some("检测到符号链接或重解析点，已跳过".to_string()),
                });
                continue;
            }

            let inspected = match fs::read(&entry.path)
                .map_err(|_| "读取配置文件失败".to_string())
                .and_then(|bytes| decode_preserving_encoding(&bytes))
            {
                Ok((text, _)) => inspect_content_with_key(
                    entry.format,
                    entry.json_key_path.as_deref(),
                    &text,
                    target_port,
                ),
                Err(err) => InspectOutcome {
                    raw_state: "parse_error",
                    detected_port: None,
                    edits: Vec::new(),
                    error: Some(err),
                },
            };

            if let Some(p) = inspected.detected_port {
                known_ports.insert(p);
            }

            let final_state = match inspected.raw_state {
                "synced" if !entry_managed => "unmanaged".to_string(),
                "drifted" if app_managed && !entry_managed => "unmanaged".to_string(),
                other => other.to_string(),
            };

            entry_views.push(AppProxySyncEntryView {
                id: entry.id.clone(),
                app_id: entry.app_id.clone(),
                label: entry.label.clone(),
                display_path: entry.display_path.clone(),
                format: entry.format.as_str().to_string(),
                exists: true,
                managed: entry_managed,
                state: final_state,
                detected_port: inspected.detected_port,
                target_port,
                last_backup_path,
                last_error: inspected.error.or(last_err),
            });
        }

        let matched_rules: Vec<&AppProxyRule> = app_rules
            .iter()
            .filter(|r| {
                rule_matches_app(r, app_id)
                    || (!custom_procs.is_empty() && {
                        let mv = r.match_value.trim().to_ascii_lowercase();
                        custom_procs.iter().any(|p| p.trim().eq_ignore_ascii_case(&mv))
                    })
            })
            .collect();
        let matched_rule_ids: Vec<String> = matched_rules.iter().map(|r| r.id.clone()).collect();
        let rule_configured = !matched_rules.is_empty();
        let verified_hits: u64 = matched_rules
            .iter()
            .map(|r| r.verified_hits)
            .fold(0u64, |acc, v| acc.saturating_add(v));
        let active_conn_count = if matched_rules.is_empty() || active_connections.is_empty() {
            0
        } else {
            active_connections
                .iter()
                .filter(|c| {
                    matched_rules
                        .iter()
                        .any(|r| crate::commands::connection_hits_app_rule(c, r))
                })
                .count()
        };
        let traffic_hit = verified_hits > 0 || active_conn_count > 0;
        let proxy_sync_state = summarize_app_sync_state(app_managed, &entry_views);
        let process_status = if *is_custom && !custom_procs.is_empty() {
            let matched: Vec<ObservedProcess> = processes
                .iter()
                .filter(|p| {
                    let exe = p.exe_name.trim().to_ascii_lowercase();
                    custom_procs.iter().any(|cp| exe == cp.trim().to_ascii_lowercase())
                })
                .cloned()
                .collect();
            let pids: Vec<u32> = matched.iter().map(|p| p.pid).collect();
            if pids.is_empty() {
                AppProxySyncProcessStatus {
                    state: "not_running".to_string(),
                    pids,
                    stale_ports: Vec::new(),
                    detail: "进程未运行".to_string(),
                }
            } else {
                AppProxySyncProcessStatus {
                    state: "unconfirmed".to_string(),
                    pids,
                    stale_ports: Vec::new(),
                    detail: "自定义应用运行中".to_string(),
                }
            }
        } else {
            evaluate_process_status(app_id, target_port, &known_ports, &processes)
        };

        apps.push(AppProxySyncAppView {
            app_id: app_id.to_string(),
            app_label: app_label.to_string(),
            managed: app_managed,
            rule_configured,
            matched_rule_ids,
            proxy_sync_state,
            traffic_hit,
            verified_hits,
            active_connections: active_conn_count,
            process_status,
            entries: entry_views,
            is_custom: *is_custom,
            custom_entry_id: custom_entry_id.clone(),
        });
    }

    let startup_drift_detected = startup_drift_summary.is_some();
    AppProxySyncSnapshot {
        effective_port: target_port,
        auto_sync_on_port_change: cfg.auto_sync_on_port_change,
        startup_drift_detected,
        startup_drift_summary,
        apps,
        last_error,
    }
}

/// Strictly read-only startup drift check. Never modifies any file or process.
pub fn inspect_startup_drift(
    base: &Path,
    env: &AppProxySyncEnv,
    target_port: u16,
) -> Option<String> {
    let mut env_ro = env.clone();
    env_ro.skip_live_processes = true;
    env_ro.mock_processes = Some(Vec::new());
    let snap = build_snapshot_in_dir(base, &env_ro, target_port, &[], None, None);
    let mut drifted_labels: Vec<String> = Vec::new();
    for app in &snap.apps {
        let has_drift = app
            .entries
            .iter()
            .any(|e| e.exists && e.state == "drifted");
        if has_drift {
            drifted_labels.push(app.app_label.clone());
        }
    }
    if drifted_labels.is_empty() {
        None
    } else {
        Some(format!(
            "启动检测：{} 的代理配置端口与当前内核端口 :{} 不一致",
            drifted_labels.join("、"),
            target_port
        ))
    }
}

pub fn set_managed_in_dir(
    base: &Path,
    auto_sync_on_port_change: Option<bool>,
    app_id: Option<&str>,
    app_managed: Option<bool>,
    entry_id: Option<&str>,
    entry_managed: Option<bool>,
) -> Result<AppProxySyncConfig, String> {
    let mut cfg = load_config(base);
    if let Some(auto) = auto_sync_on_port_change {
        cfg.auto_sync_on_port_change = auto;
    }
    if let (Some(aid), Some(val)) = (app_id, app_managed) {
        let is_known_builtin = APP_FAMILIES.iter().any(|(id, _)| *id == aid);
        let is_known_custom = cfg.custom_apps.iter().any(|c| c.app_id == aid);
        if !is_known_builtin && !is_known_custom {
            return Err(format!("未知应用标识: {}", aid));
        }
        cfg.managed_apps.insert(aid.to_string(), val);
    }
    if let (Some(eid), Some(val)) = (entry_id, entry_managed) {
        let clean = eid.trim();
        if clean.is_empty() {
            return Err("配置项 ID 不能为空".to_string());
        }
        cfg.disabled_entry_ids.retain(|id| id != clean);
        if !val {
            cfg.disabled_entry_ids.push(clean.to_string());
        }
    }
    save_config(base, &cfg)?;
    Ok(cfg)
}

pub fn sync_apps_in_dir(
    base: &Path,
    env: &AppProxySyncEnv,
    target_port: u16,
    app_id_filter: Option<&str>,
    respect_auto_sync_toggle: bool,
    active_connections: &[ConnectionItem],
    startup_drift_summary: Option<String>,
) -> AppProxySyncRunResult {
    let mut cfg = load_config(base);
    let mut history = load_history(base);

    if respect_auto_sync_toggle && !cfg.auto_sync_on_port_change {
        let snapshot = build_snapshot_in_dir(
            base,
            env,
            target_port,
            active_connections,
            startup_drift_summary,
            None,
        );
        return AppProxySyncRunResult {
            snapshot,
            updated_count: 0,
            skipped_count: 0,
            failed_count: 0,
            messages: vec!["已关闭端口变更自动同步，跳过应用配置写入".to_string()],
        };
    }

    let discovered = discover_entries_with_custom(env, &cfg.custom_apps);
    let disabled_set: HashSet<String> = cfg.disabled_entry_ids.iter().cloned().collect();
    let mut updated_count = 0usize;
    let mut skipped_count = 0usize;
    let mut failed_count = 0usize;
    let mut messages = Vec::new();
    let now_ms = chrono::Utc::now().timestamp_millis();

    for entry in &discovered {
        if let Some(filter) = app_id_filter {
            if entry.app_id != filter {
                continue;
            }
        }
        let is_app_managed = cfg
            .managed_apps
            .get(&entry.app_id)
            .copied()
            .unwrap_or(false);
        if !is_app_managed || disabled_set.contains(&entry.id) || !entry.path.is_file() {
            skipped_count += 1;
            continue;
        }
        match patch_single_entry_with_verifier(entry, target_port, |_, _| Ok(())) {
            Ok(PatchOutcome::Unchanged) => {
                history.last_errors.remove(&entry.id);
                skipped_count += 1;
            }
            Ok(PatchOutcome::Updated { backup_path }) => {
                updated_count += 1;
                history
                    .last_backup_paths
                    .insert(entry.id.clone(), backup_path.to_string_lossy().to_string());
                history.last_errors.remove(&entry.id);
                cfg.last_synced_at_ms.insert(entry.id.clone(), now_ms);
                messages.push(format!(
                    "已同步 {} -> :{}",
                    entry.label, target_port
                ));
            }
            Err(err) => {
                failed_count += 1;
                history.last_errors.insert(entry.id.clone(), err.clone());
                messages.push(format!("同步 {} 失败: {}", entry.label, err));
            }
        }
    }

    let save_err = save_config(base, &cfg)
        .err()
        .or_else(|| save_history(base, &history).err());

    let snapshot = build_snapshot_in_dir(
        base,
        env,
        target_port,
        active_connections,
        startup_drift_summary,
        save_err.clone(),
    );
    if let Some(e) = save_err {
        messages.push(e);
    }

    AppProxySyncRunResult {
        snapshot,
        updated_count,
        skipped_count,
        failed_count,
        messages,
    }
}

pub fn save_custom_app_in_dir(
    base: &Path,
    env: &AppProxySyncEnv,
    mut item: crate::models::CustomAppProxyConfig,
) -> Result<AppProxySyncConfig, String> {
    item.label = item.label.trim().chars().take(64).collect();
    if item.label.is_empty() {
        return Err("请填写应用名称".to_string());
    }
    let resolved = resolve_custom_app_path(&item.path, env)?;
    item.path = resolved.to_string_lossy().into_owned();
    item.format = match item.format.trim().to_ascii_lowercase().as_str() {
        "json_field" | "json" => "json_field".to_string(),
        "ini_proxy" | "ini" | "gitconfig" | "npmrc" => "ini_proxy".to_string(),
        "ps1_env" | "ps1" | "powershell" => "ps1_env".to_string(),
        "cmd" | "bat" => "cmd".to_string(),
        "vbs" => "vbs".to_string(),
        _ => "env".to_string(),
    };
    item.json_key_path = item
        .json_key_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(128).collect());
    item.process_names = item
        .process_names
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(16)
        .collect();
    let mut cfg = load_config(base);
    let clean_id = item.id.trim().to_string();
    let is_new = clean_id.is_empty() || !cfg.custom_apps.iter().any(|c| c.id == clean_id);
    if is_new {
        let new_id = if clean_id.is_empty() {
            Uuid::new_v4().simple().to_string()
        } else {
            clean_id
        };
        item.id = new_id.clone();
        item.app_id = format!("custom-{}", new_id);
        cfg.managed_apps.entry(item.app_id.clone()).or_insert(true);
        cfg.custom_apps.push(item);
    } else if let Some(slot) = cfg.custom_apps.iter_mut().find(|c| c.id == clean_id) {
        item.id = slot.id.clone();
        item.app_id = slot.app_id.clone();
        *slot = item;
    }
    save_config(base, &cfg)?;
    Ok(cfg)
}

pub fn delete_custom_app_in_dir(base: &Path, id: &str) -> Result<AppProxySyncConfig, String> {
    let clean = id.trim();
    let mut cfg = load_config(base);
    if let Some(pos) = cfg.custom_apps.iter().position(|c| c.id == clean) {
        let removed = cfg.custom_apps.remove(pos);
        cfg.managed_apps.remove(&removed.app_id);
        let entry_id = format!("custom-{}", removed.id);
        cfg.disabled_entry_ids.retain(|e| e != &entry_id);
    }
    save_config(base, &cfg)?;
    Ok(cfg)
}

pub fn sync_managed_apps_in_dir(
    base: &Path,
    env: &AppProxySyncEnv,
    target_port: u16,
) -> AppProxySyncRunResult {
    sync_apps_in_dir(base, env, target_port, None, true, &[], None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{MatchKind, RouteTarget};

    struct TempTestDir(PathBuf);
    impl Drop for TempTestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn make_isolated_fixture() -> (TempTestDir, PathBuf, AppProxySyncEnv) {
        let root = std::env::temp_dir().join(format!("prismline-sync-{}", Uuid::new_v4().simple()));
        let data_dir = root.join("prismline-data");
        let user_profile = root.join("home");
        let local_app_data = root.join("local");
        let t3code_home = root.join("t3home");
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(&user_profile).unwrap();
        fs::create_dir_all(&local_app_data).unwrap();
        fs::create_dir_all(&t3code_home).unwrap();
        let env = AppProxySyncEnv {
            user_profile: Some(user_profile),
            local_app_data: Some(local_app_data),
            t3code_home: Some(t3code_home),
            extra_t3code_dirs: Vec::new(),
            skip_live_processes: true,
            mock_processes: Some(Vec::new()),
        };
        (TempTestDir(root), data_dir, env)
    }

    fn count_backups(dir: &Path) -> usize {
        if !dir.is_dir() {
            return 0;
        }
        fs::read_dir(dir)
            .unwrap()
            .flatten()
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .contains(".prismline-bak-")
            })
            .count()
    }

    #[test]
    fn surgical_sync_preserves_formatting_bom_eol_cjk_secrets_and_is_idempotent() {
        let (_tmp, data_dir, env) = make_isolated_fixture();
        let up = env.user_profile.as_ref().unwrap();
        let local = env.local_app_data.as_ref().unwrap();
        let t3 = env.t3code_home.as_ref().unwrap();

        // 1. Powertools JSON (CRLF, custom order, non-ASCII, unrelated keys)
        let pt_path = up
            .join(".gemini/antigravity/plugin_data/agy-powertools/settings.json");
        fs::create_dir_all(pt_path.parent().unwrap()).unwrap();
        let pt_orig = "{\r\n  \"note\": \"中文保留\",\r\n  \"proxyEnabled\": true,\r\n  \"proxyUrl\": \"http://127.0.0.1:7890\",\r\n  \"proxyBypass\": \"localhost;127.*\",\r\n  \"webdavSecret\": \"TOP_SECRET_VALUE\"\r\n}\r\n";
        fs::write(&pt_path, pt_orig.as_bytes()).unwrap();

        // 2. magpie-agy-cli config.json
        let ma_path = local.join("magpie-agy-cli/config.json");
        fs::create_dir_all(ma_path.parent().unwrap()).unwrap();
        let ma_orig = "{\n  \"proxy\": { \"type\": \"http\", \"port\": 7890, \"host\": \"127.0.0.1\" },\n  \"keep\": true\n}\n";
        fs::write(&ma_path, ma_orig.as_bytes()).unwrap();

        // 3. Magpie global settings.json
        let mg_path = up.join(".config/magpie/settings.json");
        fs::create_dir_all(mg_path.parent().unwrap()).unwrap();
        let mg_orig = "{\n  \"proxyCustom\": \"http://localhost:7890/\",\n  \"proxyNames\": { \"a\": \"香港\" }\n}\n";
        fs::write(&mg_path, mg_orig.as_bytes()).unwrap();

        // 4. Toolkit t3code-proxy.json & gemini-proxy.json
        let tk_t3 = local.join("AntigravityToolkit/t3code-proxy.json");
        fs::create_dir_all(tk_t3.parent().unwrap()).unwrap();
        fs::write(
            &tk_t3,
            "{\r\n  \"proxyUrl\": \"http://127.0.0.1:7890\",\r\n  \"port\": 7890\r\n}",
        )
        .unwrap();
        let tk_gm = local.join("AntigravityToolkit/gemini-proxy.json");
        fs::write(
            &tk_gm,
            "{\n  \"proxyUrl\": \"socks5://[::1]:7890\",\n  \"port\": 7890\n}\n",
        )
        .unwrap();

        // 5. Codex .env (UTF-8 BOM + CRLF + comment)
        let codex_env = up.join(".codex/.env");
        fs::create_dir_all(codex_env.parent().unwrap()).unwrap();
        let mut codex_bytes = vec![0xEF, 0xBB, 0xBF];
        codex_bytes.extend_from_slice(
            b"# comment\r\nHTTP_PROXY=http://127.0.0.1:7890\r\nHTTPS_PROXY=\"http://127.0.0.1:7890\"\r\nNO_PROXY=localhost\r\n",
        );
        fs::write(&codex_env, &codex_bytes).unwrap();

        // 6. OpenCode service.json with password secret
        let oc_path = up.join(".config/opencode/service.json");
        fs::create_dir_all(oc_path.parent().unwrap()).unwrap();
        let oc_orig = "{\n  \"password\": \"ULTRA_SECRET_TOKEN_999\",\n  \"env\": {\n    \"HTTP_PROXY\": \"http://127.0.0.1:7890\",\n    \"KEEP_KEY\": \"abc\"\n  }\n}\n";
        fs::write(&oc_path, oc_orig.as_bytes()).unwrap();

        // 7. Antigravity start cmd (UTF-8 BOM) & vbs
        let ag_cmd = up.join("start-antigravity.cmd");
        let mut cmd_bytes = vec![0xEF, 0xBB, 0xBF];
        cmd_bytes.extend_from_slice(
            "@echo off\r\nrem 启动脚本\r\nset \"HTTP_PROXY=http://127.0.0.1:7890\"\r\nset \"HTTPS_PROXY=http://127.0.0.1:7890\"\r\nstart \"\" agy.exe --proxy-server=http://127.0.0.1:7890\r\n"
                .as_bytes(),
        );
        fs::write(&ag_cmd, &cmd_bytes).unwrap();

        let ag_vbs = up.join("start-antigravity.vbs");
        let vbs_orig = "Set env = sh.Environment(\"PROCESS\")\r\nenv(\"HTTP_PROXY\") = \"http://127.0.0.1:7890\"\r\nenv(\"NO_PROXY\") = \"localhost\"\r\n";
        fs::write(&ag_vbs, vbs_orig.as_bytes()).unwrap();

        // 8. T3 Code localized cmd + historic backup & log that MUST be ignored
        let t3_local_cmd = t3.join("启动桌面端(代理).cmd");
        let t3_local_orig = "@echo off\r\nset \"HTTP_PROXY=http://127.0.0.1:7890\"\r\n";
        fs::write(&t3_local_cmd, t3_local_orig.as_bytes()).unwrap();
        let t3_bak = t3.join("old.cmd.bak");
        fs::write(&t3_bak, t3_local_orig.as_bytes()).unwrap();
        let t3_log = t3.join("proxy.log");
        fs::write(&t3_log, t3_local_orig.as_bytes()).unwrap();

        // Opt-in all 5 apps explicitly.
        for (aid, _) in APP_FAMILIES {
            set_managed_in_dir(&data_dir, Some(true), Some(aid), Some(true), None, None).unwrap();
        }

        // Startup drift is strictly read-only.
        let drift = inspect_startup_drift(&data_dir, &env, 17890);
        assert!(drift.is_some());
        assert_eq!(count_backups(t3), 0);

        // First sync updates every managed file.
        let res1 = sync_apps_in_dir(&data_dir, &env, 17890, None, false, &[], None);
        assert_eq!(res1.failed_count, 0, "{:?}", res1.messages);
        assert_eq!(res1.updated_count, 10);

        // Assert exact preservation of unrelated keys, BOM, CRLF, CJK, key order, and secrets.
        let pt_after = fs::read_to_string(&pt_path).unwrap();
        assert_eq!(pt_after, pt_orig.replace("7890", "17890"));
        assert_eq!(
            fs::read_to_string(&ma_path).unwrap(),
            ma_orig.replace("7890", "17890")
        );
        assert_eq!(
            fs::read_to_string(&mg_path).unwrap(),
            mg_orig.replace("7890", "17890")
        );
        assert_eq!(
            fs::read_to_string(&tk_t3).unwrap(),
            "{\r\n  \"proxyUrl\": \"http://127.0.0.1:17890\",\r\n  \"port\": 17890\r\n}"
        );
        assert_eq!(
            fs::read_to_string(&tk_gm).unwrap(),
            "{\n  \"proxyUrl\": \"socks5://[::1]:17890\",\n  \"port\": 17890\n}\n"
        );
        let codex_after = fs::read(&codex_env).unwrap();
        assert!(codex_after.starts_with(&[0xEF, 0xBB, 0xBF]));
        assert!(String::from_utf8(codex_after[3..].to_vec())
            .unwrap()
            .contains("HTTPS_PROXY=\"http://127.0.0.1:17890\"\r\nNO_PROXY=localhost\r\n"));
        assert_eq!(
            fs::read_to_string(&oc_path).unwrap(),
            oc_orig.replace("7890", "17890")
        );
        let ag_cmd_after = fs::read(&ag_cmd).unwrap();
        assert!(ag_cmd_after.starts_with(&[0xEF, 0xBB, 0xBF]));
        assert!(String::from_utf8(ag_cmd_after[3..].to_vec())
            .unwrap()
            .contains("--proxy-server=http://127.0.0.1:17890\r\n"));
        assert_eq!(
            fs::read_to_string(&ag_vbs).unwrap(),
            vbs_orig.replace("7890", "17890")
        );
        assert_eq!(
            fs::read_to_string(&t3_local_cmd).unwrap(),
            t3_local_orig.replace("7890", "17890")
        );

        // Historic backups and logs remain untouched.
        assert_eq!(fs::read_to_string(&t3_bak).unwrap(), t3_local_orig);
        assert_eq!(fs::read_to_string(&t3_log).unwrap(), t3_local_orig);

        // Snapshot JSON must NEVER leak any secret value.
        let snap_json = serde_json::to_string(&res1.snapshot).unwrap();
        assert!(!snap_json.contains("ULTRA_SECRET_TOKEN_999"));
        assert!(!snap_json.contains("TOP_SECRET_VALUE"));

        // Second sync is 100% idempotent: 0 writes, 0 new backups.
        let backups_before = count_backups(t3);
        let res2 = sync_apps_in_dir(&data_dir, &env, 17890, None, false, &[], None);
        assert_eq!(res2.updated_count, 0);
        assert_eq!(res2.failed_count, 0);
        assert_eq!(count_backups(t3), backups_before);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn gbk_cmd_roundtrip_preserves_ansi_encoding() {
        let (_tmp, data_dir, env) = make_isolated_fixture();
        let t3 = env.t3code_home.as_ref().unwrap();
        let gbk_text = "@echo off\r\nrem 中文测试脚本\r\nset \"HTTP_PROXY=http://127.0.0.1:7890\"\r\n";
        let Some(orig_gbk) = encode_windows_acp(gbk_text) else {
            // Skip only on non-CJK system codepages where test string cannot be encoded in CP_ACP.
            return;
        };
        let path = t3.join("bin/t3.cmd");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, &orig_gbk).unwrap();
        set_managed_in_dir(&data_dir, Some(true), Some("t3code"), Some(true), None, None).unwrap();

        let res = sync_apps_in_dir(&data_dir, &env, 17890, Some("t3code"), false, &[], None);
        assert_eq!(res.updated_count, 1);
        assert_eq!(res.failed_count, 0);
        let expected_gbk = encode_windows_acp(&gbk_text.replace("7890", "17890")).unwrap();
        assert_eq!(fs::read(&path).unwrap(), expected_gbk);
    }

    #[test]
    fn unmanaged_excluded_and_custom_external_entries_are_never_modified() {
        let (_tmp, data_dir, env) = make_isolated_fixture();
        let up = env.user_profile.as_ref().unwrap();
        let local = env.local_app_data.as_ref().unwrap();

        // Unmanaged app (default opt-in = false)
        let codex_env = up.join(".codex/.env");
        fs::create_dir_all(codex_env.parent().unwrap()).unwrap();
        let codex_orig = "HTTP_PROXY=http://127.0.0.1:7890\n";
        fs::write(&codex_env, codex_orig).unwrap();

        // Managed app with custom external corporate proxy
        let gm_path = local.join("AntigravityToolkit/gemini-proxy.json");
        fs::create_dir_all(gm_path.parent().unwrap()).unwrap();
        let gm_orig = "{\"proxyUrl\":\"http://proxy.corp.example:8080\",\"port\":8080}";
        fs::write(&gm_path, gm_orig).unwrap();

        // Managed app with one excluded entry
        let t3_json = local.join("AntigravityToolkit/t3code-proxy.json");
        fs::write(&t3_json, "{\"proxyUrl\":\"http://127.0.0.1:7890\",\"port\":7890}").unwrap();

        set_managed_in_dir(&data_dir, Some(true), Some("gemini"), Some(true), None, None).unwrap();
        set_managed_in_dir(
            &data_dir,
            Some(true),
            Some("t3code"),
            Some(true),
            Some("t3code-toolkit-json"),
            Some(false),
        )
        .unwrap();

        let res = sync_apps_in_dir(&data_dir, &env, 17890, None, false, &[], None);
        assert_eq!(res.updated_count, 0);
        assert_eq!(fs::read_to_string(&codex_env).unwrap(), codex_orig);
        assert_eq!(fs::read_to_string(&gm_path).unwrap(), gm_orig);
        assert_eq!(
            fs::read_to_string(&t3_json).unwrap(),
            "{\"proxyUrl\":\"http://127.0.0.1:7890\",\"port\":7890}"
        );

        let gm_view = res.snapshot.apps.iter().find(|a| a.app_id == "gemini").unwrap();
        assert_eq!(gm_view.proxy_sync_state, "custom_external");
        let codex_view = res.snapshot.apps.iter().find(|a| a.app_id == "codex").unwrap();
        assert!(!codex_view.managed);
        assert_eq!(codex_view.proxy_sync_state, "drifted");
        let t3_view = res.snapshot.apps.iter().find(|a| a.app_id == "t3code").unwrap();
        assert!(t3_view.managed);
        assert_eq!(t3_view.proxy_sync_state, "unmanaged");
        let t3_entry = t3_view
            .entries
            .iter()
            .find(|e| e.id == "t3code-toolkit-json")
            .unwrap();
        assert_eq!(t3_entry.state, "unmanaged");
        assert_eq!(t3_entry.detected_port, Some(7890));
    }

    #[test]
    fn post_write_verification_failure_rolls_back_exact_original_bytes() {
        let (_tmp, _data_dir, env) = make_isolated_fixture();
        let path = env
            .local_app_data
            .as_ref()
            .unwrap()
            .join("AntigravityToolkit/gemini-proxy.json");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let orig = b"{\"proxyUrl\":\"http://127.0.0.1:7890\",\"port\":7890}\n";
        fs::write(&path, orig).unwrap();

        let entry = DiscoveredEntry {
            id: "gemini-toolkit-json".to_string(),
            app_id: "gemini".to_string(),
            label: "gemini-proxy.json".to_string(),
            path: path.clone(),
            display_path: "%LOCALAPPDATA%\\AntigravityToolkit\\gemini-proxy.json".to_string(),
            format: EntryFormat::JsonToolkit,
            json_key_path: None,
        };

        let res = patch_single_entry_with_verifier(&entry, 17890, |_, _| {
            Err("模拟写后校验失败".to_string())
        });
        assert!(res.is_err());
        assert!(res.unwrap_err().contains("已自动回滚原文件"));
        assert_eq!(fs::read(&path).unwrap(), orig);
    }

    #[test]
    fn process_status_and_three_stage_separation_are_strictly_honest() {
        let (_tmp, data_dir, mut env) = make_isolated_fixture();
        let local = env.local_app_data.as_ref().unwrap();
        let gm_path = local.join("AntigravityToolkit/gemini-proxy.json");
        fs::create_dir_all(gm_path.parent().unwrap()).unwrap();
        fs::write(&gm_path, "{\"proxyUrl\":\"http://127.0.0.1:7890\",\"port\":7890}").unwrap();

        // Save rule for gemini with 0 verified hits.
        let rules = vec![AppProxyRule {
            id: "r_gemini".to_string(),
            name: "Gemini".to_string(),
            enabled: true,
            match_kind: MatchKind::ProcessName,
            match_value: "gemini.exe".to_string(),
            target: RouteTarget::FollowRules,
            verified_hits: 0,
            ..Default::default()
        }];
        crate::storage::save_app_rules(&data_dir, &rules).unwrap();
        set_managed_in_dir(&data_dir, Some(true), Some("gemini"), Some(true), None, None).unwrap();

        env.mock_processes = Some(vec![
            ObservedProcess {
                pid: 4242,
                exe_name: "gemini.exe".to_string(),
                cmdline: "gemini.exe --proxy-server=http://127.0.0.1:7890".to_string(),
                loopback_tcp_ports: vec![7890],
            },
            ObservedProcess {
                pid: 5151,
                exe_name: "codex.exe".to_string(),
                cmdline: "codex.exe".to_string(),
                loopback_tcp_ports: vec![54321],
            },
        ]);

        let synced = sync_apps_in_dir(&data_dir, &env, 17890, Some("gemini"), false, &[], None);
        let gm = synced.snapshot.apps.iter().find(|a| a.app_id == "gemini").unwrap();
        assert!(gm.rule_configured);
        assert_eq!(gm.proxy_sync_state, "synced");
        // Syncing config MUST NEVER mark traffic_hit true!
        assert!(!gm.traffic_hit);
        assert_eq!(gm.process_status.state, "needs_restart");
        assert_eq!(gm.process_status.stale_ports, vec![7890]);

        let codex = synced.snapshot.apps.iter().find(|a| a.app_id == "codex").unwrap();
        // Unrelated loopback port 54321 must be reported as unconfirmed, not stale.
        assert_eq!(codex.process_status.state, "unconfirmed");

        // Now pass real Mihomo connection evidence.
        let real_conn = vec![ConnectionItem {
            id: "conn-1".to_string(),
            host: "example.com".to_string(),
            destination_ip: String::new(),
            destination_port: "443".to_string(),
            network: "tcp".to_string(),
            conn_type: "HTTP".to_string(),
            process: "gemini.exe".to_string(),
            process_path: String::new(),
            chains: vec!["PROXY".to_string()],
            rule: "PROCESS-NAME".to_string(),
            rule_payload: "gemini.exe".to_string(),
            upload: 100,
            download: 200,
            start: String::new(),
            ..Default::default()
        }];
        let with_hit = build_snapshot_in_dir(&data_dir, &env, 17890, &real_conn, None, None);
        let gm_hit = with_hit.apps.iter().find(|a| a.app_id == "gemini").unwrap();
        assert!(gm_hit.traffic_hit);
        assert_eq!(gm_hit.active_connections, 1);
    }

    #[test]
    fn custom_formats_and_path_safety_guards_work() {
        let (_tmp, data_dir, env) = make_isolated_fixture();
        // VS Code JSONC flat dotted key with comment
        let vsc_jsonc = "{\n  // comment line\n  \"http.proxy\": \"http://127.0.0.1:7890\"\n}\n";
        let vsc_res = inspect_json_field_content(vsc_jsonc, Some("http.proxy"), 17890);
        assert_eq!(vsc_res.raw_state, "drifted");
        assert_eq!(vsc_res.detected_port, Some(7890));
        assert!(check_braces_balanced_jsonc(&apply_span_edits(vsc_jsonc, vsc_res.edits).unwrap()));

        // .gitconfig / .npmrc INI proxy
        let git_ini = "[http]\n\tproxy = http://127.0.0.1:7890\n";
        let ini_res = inspect_ini_proxy_content(git_ini, 17890);
        assert_eq!(ini_res.raw_state, "drifted");
        let patched_ini = apply_span_edits(git_ini, ini_res.edits).unwrap();
        assert!(patched_ini.contains("127.0.0.1:17890"));

        // PowerShell env script (multi-line to verify non-zero line_offset)
        let ps1 = "# proxy config\n$env:HTTPS_PROXY = \"http://127.0.0.1:7890\"\n";
        let ps1_res = inspect_ps1_env_content(ps1, 17890);
        assert_eq!(ps1_res.raw_state, "drifted");
        assert!(apply_span_edits(ps1, ps1_res.edits)
            .unwrap()
            .contains("127.0.0.1:17890"));

        // Path traversal & sensitive system paths must be rejected
        assert!(resolve_custom_app_path(r"C:\Windows\System32\drivers\etc\hosts", &env).is_err());
        assert!(resolve_custom_app_path(r"%USERPROFILE%\..\Windows\foo.json", &env).is_err());
        assert!(resolve_custom_app_path(r"\\server\share\settings.json", &env).is_err());

        // Save and delete custom app cleanly
        let saved = save_custom_app_in_dir(
            &data_dir,
            &env,
            crate::models::CustomAppProxyConfig {
                id: String::new(),
                app_id: String::new(),
                label: "DemoGit".to_string(),
                path: r"%USERPROFILE%\.gitconfig".to_string(),
                format: "ini_proxy".to_string(),
                json_key_path: None,
                process_names: vec!["git.exe".to_string()],
                enabled: true,
            },
        )
        .unwrap();
        assert_eq!(saved.custom_apps.len(), 1);
        let cid = saved.custom_apps[0].id.clone();
        let after_del = delete_custom_app_in_dir(&data_dir, &cid).unwrap();
        assert!(after_del.custom_apps.is_empty());
    }
}
