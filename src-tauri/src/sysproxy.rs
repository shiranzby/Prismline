use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::models::AppSettings;
use crate::storage::{atomic_write_str, read_json_or_default};
use crate::toolbox::{notify_wininet_settings_changed, parse_windows_proxy_server_loopback_http};

pub const SYSTEM_PROXY_LEASE_FILE: &str = "system-proxy-lease.json";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DialupProxySnapshot {
    pub prev_enable: u32,
    #[serde(default)]
    pub prev_server: Option<String>,
    #[serde(default)]
    pub prev_override: Option<String>,
    #[serde(default)]
    pub prev_auto_config_url: Option<String>,
}

impl DialupProxySnapshot {
    fn from_state(state: &RegistryProxyState) -> Self {
        Self {
            prev_enable: state.enable,
            prev_server: state.server.clone(),
            prev_override: state.proxy_override.clone(),
            prev_auto_config_url: state.auto_config_url.clone(),
        }
    }

    fn to_registry_state(&self) -> RegistryProxyState {
        RegistryProxyState {
            enable: self.prev_enable,
            server: self.prev_server.clone(),
            proxy_override: self.prev_override.clone(),
            auto_config_url: self.prev_auto_config_url.clone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemProxyLease {
    pub leased_port: u16,
    #[serde(default)]
    pub leased_pac_url: Option<String>,
    pub prev_enable: u32,
    #[serde(default)]
    pub prev_server: Option<String>,
    #[serde(default)]
    pub prev_override: Option<String>,
    #[serde(default)]
    pub prev_auto_config_url: Option<String>,
    #[serde(default)]
    pub dialup_snapshots: BTreeMap<String, DialupProxySnapshot>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SystemProxyTarget {
    Off,
    Manual { mixed_port: u16 },
    Pac { pac_url: String },
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RegistryProxyState {
    pub enable: u32,
    pub server: Option<String>,
    pub proxy_override: Option<String>,
    pub auto_config_url: Option<String>,
}

pub trait ProxyRegistryOps {
    fn read(&self) -> Result<RegistryProxyState, String>;
    fn write(&self, state: &RegistryProxyState) -> Result<(), String>;
    fn notify(&self);
    fn list_dialup_connections(&self) -> Vec<String> {
        Vec::new()
    }
    fn read_connection(&self, _name: &str) -> Result<RegistryProxyState, String> {
        Ok(RegistryProxyState::default())
    }
    fn write_connection(&self, _name: &str, _state: &RegistryProxyState) -> Result<(), String> {
        Ok(())
    }
}

/// Filters empty entries and WinINet pseudo-entries, then deduplicates case-insensitively while preserving order.
pub fn dedup_connection_names(lists: &[Vec<String>]) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<String> = Vec::new();
    for list in lists {
        for raw in list {
            let clean = raw.trim();
            if clean.is_empty() {
                continue;
            }
            let lower = clean.to_lowercase();
            if lower == "defaultconnectionsettings" || lower == "savedlegacysettings" {
                continue;
            }
            if seen.insert(lower) {
                out.push(clean.to_string());
            }
        }
    }
    out
}

#[cfg(target_os = "windows")]
fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(target_os = "windows")]
fn wide_buf_to_string(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end]).trim().to_string()
}

#[cfg(target_os = "windows")]
unsafe fn pwstr_to_string_and_free(p: windows::core::PWSTR) -> Option<String> {
    use windows::Win32::Foundation::{GlobalFree, HGLOBAL};
    if p.0.is_null() {
        return None;
    }
    let mut len = 0usize;
    while len < 32768 && unsafe { *p.0.add(len) } != 0 {
        len += 1;
    }
    let slice = unsafe { std::slice::from_raw_parts(p.0, len) };
    let val = String::from_utf16_lossy(slice).trim().to_string();
    let _ = unsafe { GlobalFree(Some(HGLOBAL(p.0 as *mut core::ffi::c_void))) };
    if val.is_empty() {
        None
    } else {
        Some(val)
    }
}

#[cfg(target_os = "windows")]
pub fn enumerate_active_ras_connections() -> Vec<String> {
    use windows::Win32::NetworkManagement::Rras::{
        RasEnumConnectionsW, ERROR_BUFFER_TOO_SMALL, RASCONNW,
    };
    let elem_size = std::mem::size_of::<RASCONNW>();
    let mut buf: Vec<RASCONNW> = vec![RASCONNW::default(); 16];
    buf[0].dwSize = elem_size as u32;
    let mut cb = (buf.len() * elem_size) as u32;
    let mut count: u32 = 0;

    let mut rc = unsafe { RasEnumConnectionsW(Some(buf.as_mut_ptr()), &mut cb, &mut count) };
    if rc == ERROR_BUFFER_TOO_SMALL && cb > 0 {
        let needed = (cb as usize).div_ceil(elem_size).clamp(1, 4096);
        buf = vec![RASCONNW::default(); needed];
        buf[0].dwSize = elem_size as u32;
        cb = (buf.len() * elem_size) as u32;
        count = 0;
        rc = unsafe { RasEnumConnectionsW(Some(buf.as_mut_ptr()), &mut cb, &mut count) };
    }
    if rc != 0 {
        return Vec::new();
    }
    let valid = (count as usize).min(buf.len());
    let raw: Vec<String> = buf
        .iter()
        .take(valid)
        .map(|entry| wide_buf_to_string(&entry.szEntryName))
        .collect();
    dedup_connection_names(&[raw])
}

#[cfg(not(target_os = "windows"))]
pub fn enumerate_active_ras_connections() -> Vec<String> {
    Vec::new()
}

#[cfg(target_os = "windows")]
fn enumerate_ras_phonebook_entries() -> Vec<String> {
    use windows::core::PCWSTR;
    use windows::Win32::NetworkManagement::Rras::{
        RasEnumEntriesW, ERROR_BUFFER_TOO_SMALL, RASENTRYNAMEW,
    };
    let elem_size = std::mem::size_of::<RASENTRYNAMEW>();
    let mut buf: Vec<RASENTRYNAMEW> = vec![RASENTRYNAMEW::default(); 16];
    buf[0].dwSize = elem_size as u32;
    let mut cb = (buf.len() * elem_size) as u32;
    let mut count: u32 = 0;

    let mut rc = unsafe {
        RasEnumEntriesW(
            PCWSTR::null(),
            PCWSTR::null(),
            Some(buf.as_mut_ptr()),
            &mut cb,
            &mut count,
        )
    };
    if rc == ERROR_BUFFER_TOO_SMALL && cb > 0 {
        let needed = (cb as usize).div_ceil(elem_size).clamp(1, 4096);
        buf = vec![RASENTRYNAMEW::default(); needed];
        buf[0].dwSize = elem_size as u32;
        cb = (buf.len() * elem_size) as u32;
        count = 0;
        rc = unsafe {
            RasEnumEntriesW(
                PCWSTR::null(),
                PCWSTR::null(),
                Some(buf.as_mut_ptr()),
                &mut cb,
                &mut count,
            )
        };
    }
    if rc != 0 {
        return Vec::new();
    }
    let valid = (count as usize).min(buf.len());
    let raw: Vec<String> = buf
        .iter()
        .take(valid)
        .map(|entry| wide_buf_to_string(&entry.szEntryName))
        .collect();
    dedup_connection_names(&[raw])
}

#[cfg(target_os = "windows")]
fn enumerate_wininet_connection_registry_names() -> Vec<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) =
        hkcu.open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings\Connections")
    else {
        return Vec::new();
    };
    let names: Vec<String> = key
        .enum_values()
        .filter_map(|res| res.ok().map(|(name, _)| name))
        .collect();
    dedup_connection_names(&[names])
}

#[cfg(target_os = "windows")]
fn list_all_dialup_connections_windows() -> Vec<String> {
    dedup_connection_names(&[
        enumerate_active_ras_connections(),
        enumerate_ras_phonebook_entries(),
        enumerate_wininet_connection_registry_names(),
    ])
}

#[cfg(target_os = "windows")]
fn query_wininet_per_connection(conn: Option<&str>) -> Result<RegistryProxyState, String> {
    use windows::core::PWSTR;
    use windows::Win32::Networking::WinInet::{
        InternetQueryOptionW, INTERNET_OPTION_PER_CONNECTION_OPTION,
        INTERNET_PER_CONN_AUTOCONFIG_URL, INTERNET_PER_CONN_FLAGS, INTERNET_PER_CONN_OPTIONW,
        INTERNET_PER_CONN_OPTION_LISTW, INTERNET_PER_CONN_PROXY_BYPASS,
        INTERNET_PER_CONN_PROXY_SERVER, PROXY_TYPE_AUTO_PROXY_URL, PROXY_TYPE_PROXY,
    };

    let mut conn_w = conn.map(to_wide_null);
    let mut options = [
        INTERNET_PER_CONN_OPTIONW::default(),
        INTERNET_PER_CONN_OPTIONW::default(),
        INTERNET_PER_CONN_OPTIONW::default(),
        INTERNET_PER_CONN_OPTIONW::default(),
    ];
    options[0].dwOption = INTERNET_PER_CONN_FLAGS;
    options[1].dwOption = INTERNET_PER_CONN_PROXY_SERVER;
    options[2].dwOption = INTERNET_PER_CONN_PROXY_BYPASS;
    options[3].dwOption = INTERNET_PER_CONN_AUTOCONFIG_URL;

    let mut list = INTERNET_PER_CONN_OPTION_LISTW {
        dwSize: std::mem::size_of::<INTERNET_PER_CONN_OPTION_LISTW>() as u32,
        pszConnection: match conn_w.as_mut() {
            Some(buf) => PWSTR(buf.as_mut_ptr()),
            None => PWSTR::null(),
        },
        dwOptionCount: options.len() as u32,
        dwOptionError: 0,
        pOptions: options.as_mut_ptr(),
    };
    let mut list_size = list.dwSize;

    let res = unsafe {
        InternetQueryOptionW(
            None,
            INTERNET_OPTION_PER_CONNECTION_OPTION,
            Some(&mut list as *mut _ as *mut core::ffi::c_void),
            &mut list_size,
        )
    };

    // Always consume & GlobalFree any PWSTR buffers returned by WinINet even on partial failure.
    let flags = unsafe { options[0].Value.dwValue };
    let server = unsafe { pwstr_to_string_and_free(options[1].Value.pszValue) };
    let proxy_override = unsafe { pwstr_to_string_and_free(options[2].Value.pszValue) };
    let raw_pac = unsafe { pwstr_to_string_and_free(options[3].Value.pszValue) };

    if let Err(e) = res {
        return Err(format!(
            "查询 WinINet 连接代理失败 ({}): {}",
            conn.unwrap_or("LAN"),
            e
        ));
    }

    let enable = if (flags & PROXY_TYPE_PROXY) != 0 { 1 } else { 0 };
    let auto_config_url = if (flags & PROXY_TYPE_AUTO_PROXY_URL) != 0 {
        raw_pac
    } else {
        None
    };

    Ok(RegistryProxyState {
        enable,
        server,
        proxy_override,
        auto_config_url,
    })
}

#[cfg(target_os = "windows")]
fn apply_wininet_per_connection(
    conn: Option<&str>,
    state: &RegistryProxyState,
) -> Result<(), String> {
    use windows::core::PWSTR;
    use windows::Win32::Networking::WinInet::{
        InternetSetOptionW, INTERNET_OPTION_PER_CONNECTION_OPTION,
        INTERNET_PER_CONN_AUTOCONFIG_URL, INTERNET_PER_CONN_FLAGS, INTERNET_PER_CONN_OPTIONW,
        INTERNET_PER_CONN_OPTION_LISTW, INTERNET_PER_CONN_PROXY_BYPASS,
        INTERNET_PER_CONN_PROXY_SERVER, PROXY_TYPE_AUTO_PROXY_URL, PROXY_TYPE_DIRECT,
        PROXY_TYPE_PROXY,
    };

    let server_clean = state
        .server
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let bypass_clean = state
        .proxy_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let pac_clean = state
        .auto_config_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut flags = PROXY_TYPE_DIRECT;
    if state.enable != 0 && server_clean.is_some() {
        flags |= PROXY_TYPE_PROXY;
    }
    if pac_clean.is_some() {
        flags |= PROXY_TYPE_AUTO_PROXY_URL;
    }

    let mut conn_w = conn.map(to_wide_null);
    let mut server_w = server_clean.map(to_wide_null);
    let mut bypass_w = bypass_clean.map(to_wide_null);
    let mut pac_w = pac_clean.map(to_wide_null);

    let mut options = [
        INTERNET_PER_CONN_OPTIONW::default(),
        INTERNET_PER_CONN_OPTIONW::default(),
        INTERNET_PER_CONN_OPTIONW::default(),
        INTERNET_PER_CONN_OPTIONW::default(),
    ];
    options[0].dwOption = INTERNET_PER_CONN_FLAGS;
    options[0].Value.dwValue = flags;

    options[1].dwOption = INTERNET_PER_CONN_PROXY_SERVER;
    options[1].Value.pszValue = match server_w.as_mut() {
        Some(buf) => PWSTR(buf.as_mut_ptr()),
        None => PWSTR::null(),
    };

    options[2].dwOption = INTERNET_PER_CONN_PROXY_BYPASS;
    options[2].Value.pszValue = match bypass_w.as_mut() {
        Some(buf) => PWSTR(buf.as_mut_ptr()),
        None => PWSTR::null(),
    };

    options[3].dwOption = INTERNET_PER_CONN_AUTOCONFIG_URL;
    options[3].Value.pszValue = match pac_w.as_mut() {
        Some(buf) => PWSTR(buf.as_mut_ptr()),
        None => PWSTR::null(),
    };

    let list = INTERNET_PER_CONN_OPTION_LISTW {
        dwSize: std::mem::size_of::<INTERNET_PER_CONN_OPTION_LISTW>() as u32,
        pszConnection: match conn_w.as_mut() {
            Some(buf) => PWSTR(buf.as_mut_ptr()),
            None => PWSTR::null(),
        },
        dwOptionCount: options.len() as u32,
        dwOptionError: 0,
        pOptions: options.as_mut_ptr(),
    };

    unsafe {
        InternetSetOptionW(
            None,
            INTERNET_OPTION_PER_CONNECTION_OPTION,
            Some(&list as *const _ as *const core::ffi::c_void),
            list.dwSize,
        )
    }
    .map_err(|e| {
        format!(
            "写入 WinINet 连接代理失败 ({}): {}",
            conn.unwrap_or("LAN"),
            e
        )
    })
}

/// Resets proxy settings to direct on all discovered Windows RAS/dial-up connections.
pub fn clear_all_dialup_proxies_windows() {
    #[cfg(target_os = "windows")]
    {
        let direct = RegistryProxyState::default();
        for name in list_all_dialup_connections_windows() {
            if let Err(e) = apply_wininet_per_connection(Some(&name), &direct) {
                eprintln!("[Prismline][sysproxy] 清理拨号连接代理失败 ({}): {}", name, e);
            }
        }
    }
}

#[cfg(target_os = "windows")]
struct WindowsProxyRegistryOps;

#[cfg(target_os = "windows")]
impl ProxyRegistryOps for WindowsProxyRegistryOps {
    fn read(&self) -> Result<RegistryProxyState, String> {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let key = hkcu
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
            .map_err(|e| format!("读取系统代理注册表失败: {}", e))?;
        let enable: u32 = key.get_value("ProxyEnable").unwrap_or(0);
        let server: Option<String> = key
            .get_value::<String, _>("ProxyServer")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let proxy_override: Option<String> = key
            .get_value::<String, _>("ProxyOverride")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let auto_config_url: Option<String> = key
            .get_value::<String, _>("AutoConfigURL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        Ok(RegistryProxyState {
            enable,
            server,
            proxy_override,
            auto_config_url,
        })
    }

    fn write(&self, state: &RegistryProxyState) -> Result<(), String> {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        // Best-effort sync of WinINet's DefaultConnectionSettings binary blob alongside flat keys.
        if let Err(e) = apply_wininet_per_connection(None, state) {
            eprintln!("[Prismline][sysproxy] {}", e);
        }
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu
            .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
            .map_err(|e| format!("打开系统代理注册表失败: {}", e))?;
        key.set_value("ProxyEnable", &state.enable)
            .map_err(|e| format!("写入 ProxyEnable 失败: {}", e))?;
        match state.server.as_deref() {
            Some(srv) if !srv.trim().is_empty() => key
                .set_value("ProxyServer", &srv.trim().to_string())
                .map_err(|e| format!("写入 ProxyServer 失败: {}", e))?,
            _ => match key.delete_value("ProxyServer") {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("删除 ProxyServer 失败: {}", e)),
            },
        }
        match state.proxy_override.as_deref() {
            Some(ovr) if !ovr.trim().is_empty() => key
                .set_value("ProxyOverride", &ovr.trim().to_string())
                .map_err(|e| format!("写入 ProxyOverride 失败: {}", e))?,
            _ => match key.delete_value("ProxyOverride") {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("删除 ProxyOverride 失败: {}", e)),
            },
        }
        match state.auto_config_url.as_deref() {
            Some(pac) if !pac.trim().is_empty() => key
                .set_value("AutoConfigURL", &pac.trim().to_string())
                .map_err(|e| format!("写入 AutoConfigURL 失败: {}", e))?,
            _ => match key.delete_value("AutoConfigURL") {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("删除 AutoConfigURL 失败: {}", e)),
            },
        }
        Ok(())
    }

    fn notify(&self) {
        notify_wininet_settings_changed();
    }

    fn list_dialup_connections(&self) -> Vec<String> {
        list_all_dialup_connections_windows()
    }

    fn read_connection(&self, name: &str) -> Result<RegistryProxyState, String> {
        match query_wininet_per_connection(Some(name)) {
            Ok(st) => Ok(st),
            Err(e) => {
                eprintln!("[Prismline][sysproxy] {}", e);
                Ok(RegistryProxyState::default())
            }
        }
    }

    fn write_connection(&self, name: &str, state: &RegistryProxyState) -> Result<(), String> {
        apply_wininet_per_connection(Some(name), state)
    }
}

fn lease_path(base: &Path) -> PathBuf {
    base.join(SYSTEM_PROXY_LEASE_FILE)
}

fn load_lease(base: &Path) -> Option<SystemProxyLease> {
    let p = lease_path(base);
    if !p.is_file() {
        return None;
    }
    let val: Option<SystemProxyLease> = read_json_or_default(&p);
    val.filter(|l| {
        l.leased_port >= 1024
            || l.leased_pac_url
                .as_deref()
                .is_some_and(|u| !u.trim().is_empty())
    })
}

fn save_lease(base: &Path, lease: &SystemProxyLease) -> Result<(), String> {
    let json = serde_json::to_string_pretty(lease)
        .map_err(|e| format!("序列化系统代理租约失败: {}", e))?;
    atomic_write_str(&lease_path(base), &json)
}

fn remove_lease(base: &Path) {
    let p = lease_path(base);
    if p.is_file() {
        if let Err(e) = fs::remove_file(&p) {
            eprintln!("[Prismline][sysproxy] 移除系统代理租约文件失败 {}: {}", p.display(), e);
        }
    }
}

pub fn clear_lease_locked(base: &Path) {
    if let Ok(_guard) = SYSPROXY_LOCK.lock() {
        remove_lease(base);
    }
}

pub fn with_sysproxy_lock<R>(f: impl FnOnce() -> R) -> Result<R, String> {
    let _guard = SYSPROXY_LOCK
        .lock()
        .map_err(|_| "系统代理锁不可用".to_string())?;
    Ok(f())
}

fn live_points_to_port(live: &RegistryProxyState, port: u16) -> bool {
    live.server
        .as_deref()
        .and_then(parse_windows_proxy_server_loopback_http)
        .map(|(_, p)| p == port)
        .unwrap_or(false)
}

static SYSPROXY_LOCK: Mutex<()> = Mutex::new(());

fn lease_owns_live_state(live: &RegistryProxyState, lease: &SystemProxyLease) -> bool {
    if let Some(ref pac_url) = lease.leased_pac_url {
        live.enable == 0
            && live
                .auto_config_url
                .as_deref()
                .is_some_and(|u| u.trim().eq_ignore_ascii_case(pac_url.trim()))
    } else {
        live.enable != 0
            && live_points_to_port(live, lease.leased_port)
            && live.auto_config_url.is_none()
    }
}

fn build_dialup_desired_state(
    target_port: u16,
    target_pac_url: Option<&str>,
    snap: &DialupProxySnapshot,
    live_conn: &RegistryProxyState,
    default_override: &str,
) -> RegistryProxyState {
    if let Some(pac) = target_pac_url {
        RegistryProxyState {
            enable: 0,
            server: snap.prev_server.clone(),
            proxy_override: snap.prev_override.clone(),
            auto_config_url: Some(pac.to_string()),
        }
    } else {
        let next_override = snap
            .prev_override
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| live_conn.proxy_override.clone().filter(|s| !s.trim().is_empty()))
            .or_else(|| Some(default_override.to_string()));
        RegistryProxyState {
            enable: 1,
            server: Some(format!("127.0.0.1:{}", target_port)),
            proxy_override: next_override,
            auto_config_url: None,
        }
    }
}

fn dialup_matches_target(
    live_conn: &RegistryProxyState,
    target_port: u16,
    target_pac_url: Option<&str>,
) -> bool {
    if let Some(pac) = target_pac_url {
        live_conn.enable == 0
            && live_conn
                .auto_config_url
                .as_deref()
                .is_some_and(|u| u.trim().eq_ignore_ascii_case(pac.trim()))
    } else {
        live_conn.enable != 0
            && live_points_to_port(live_conn, target_port)
            && live_conn.auto_config_url.is_none()
    }
}

fn find_dialup_snapshot_key<'a>(
    map: &'a BTreeMap<String, DialupProxySnapshot>,
    name: &str,
) -> Option<&'a str> {
    map.get_key_value(name)
        .map(|(k, _)| k.as_str())
        .or_else(|| {
            map.keys()
                .find(|k| k.eq_ignore_ascii_case(name))
                .map(String::as_str)
        })
}

/// Reconciles Windows System Proxy (`Off`, `Manual`, or `Pac`) across both LAN and
/// discovered RAS/PPPoE dial-up connections using a lease file so Prismline never
/// clobbers an external proxy and cleanly restores original settings on disable or exit.
pub fn reconcile_system_proxy_target_with_ops(
    base: &Path,
    target: SystemProxyTarget,
    ops: &dyn ProxyRegistryOps,
) -> Result<(), String> {
    let existing = load_lease(base);
    let default_override = "localhost;127.*;10.*;172.16.*;192.168.*;<local>".to_string();

    if matches!(target, SystemProxyTarget::Off) {
        let Some(lease) = existing else {
            return Ok(());
        };
        let mut any_changed = false;
        let live = ops.read()?;
        if lease_owns_live_state(&live, &lease) {
            ops.write(&RegistryProxyState {
                enable: lease.prev_enable,
                server: lease.prev_server.clone(),
                proxy_override: lease.prev_override.clone(),
                auto_config_url: lease.prev_auto_config_url.clone(),
            })?;
            any_changed = true;
        }
        for (conn_name, snap) in &lease.dialup_snapshots {
            match ops.read_connection(conn_name) {
                Ok(live_conn) => {
                    if lease_owns_live_state(&live_conn, &lease) {
                        if let Err(e) = ops.write_connection(conn_name, &snap.to_registry_state()) {
                            eprintln!(
                                "[Prismline][sysproxy] 恢复拨号连接代理失败 ({}): {}",
                                conn_name, e
                            );
                        } else {
                            any_changed = true;
                        }
                    }
                }
                Err(e) => {
                    eprintln!(
                        "[Prismline][sysproxy] 读取拨号连接代理失败 ({}): {}",
                        conn_name, e
                    );
                }
            }
        }
        if any_changed {
            ops.notify();
        }
        remove_lease(base);
        return Ok(());
    }

    let live = ops.read()?;
    let (next_port, next_pac_url, desired_reg) = match target {
        SystemProxyTarget::Manual { mixed_port } => {
            let next_override = live
                .proxy_override
                .clone()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| Some(default_override.clone()));
            (
                mixed_port,
                None,
                RegistryProxyState {
                    enable: 1,
                    server: Some(format!("127.0.0.1:{}", mixed_port)),
                    proxy_override: next_override,
                    auto_config_url: None,
                },
            )
        }
        SystemProxyTarget::Pac { pac_url } => {
            let clean = pac_url.trim().to_string();
            (
                0,
                Some(clean.clone()),
                RegistryProxyState {
                    enable: 0,
                    server: live.server.clone(),
                    proxy_override: live.proxy_override.clone(),
                    auto_config_url: Some(clean),
                },
            )
        }
        SystemProxyTarget::Off => unreachable!(),
    };

    let mut any_changed = false;
    let prev_lease_for_dialup = existing.clone();
    let mut active_lease: SystemProxyLease;

    let write_lan_with_rollback =
        |prev_lease: Option<&SystemProxyLease>, new_lease: &SystemProxyLease| -> Result<(), String> {
            save_lease(base, new_lease)?;
            if let Err(err) = ops.write(&desired_reg) {
                match prev_lease {
                    Some(prev) => {
                        if let Err(re) = save_lease(base, prev) {
                            eprintln!("[Prismline][sysproxy] 回滚系统代理租约失败: {}", re);
                        }
                    }
                    None => remove_lease(base),
                }
                return Err(err);
            }
            Ok(())
        };

    match existing {
        None => {
            let lease = SystemProxyLease {
                leased_port: next_port,
                leased_pac_url: next_pac_url.clone(),
                prev_enable: live.enable,
                prev_server: live.server.clone(),
                prev_override: live.proxy_override.clone(),
                prev_auto_config_url: live.auto_config_url.clone(),
                dialup_snapshots: BTreeMap::new(),
            };
            write_lan_with_rollback(None, &lease)?;
            active_lease = lease;
            any_changed = true;
        }
        Some(lease) => {
            let owns_live = lease_owns_live_state(&live, &lease);
            if owns_live {
                let mut updated = lease.clone();
                // Transitioning PAC -> Manual: clear AutoConfigURL and apply Manual proxy while keeping original lease snapshot.
                if next_pac_url.is_none() && lease.leased_pac_url.is_some() {
                    updated.leased_port = next_port;
                    updated.leased_pac_url = None;
                    write_lan_with_rollback(Some(&lease), &updated)?;
                    any_changed = true;
                // Transitioning Manual -> PAC (or updating PAC URL): restore original server/override while leased.
                } else if next_pac_url.is_some() {
                    let pac_changed = updated.leased_pac_url != next_pac_url;
                    updated.leased_port = 0;
                    updated.leased_pac_url = next_pac_url.clone();
                    if pac_changed {
                        let mut reg = desired_reg.clone();
                        reg.server = lease.prev_server.clone();
                        reg.proxy_override = lease.prev_override.clone();
                        save_lease(base, &updated)?;
                        if let Err(err) = ops.write(&reg) {
                            let _ = save_lease(base, &lease);
                            return Err(err);
                        }
                        any_changed = true;
                    }
                } else if updated.leased_port != next_port {
                    updated.leased_port = next_port;
                    updated.leased_pac_url = None;
                    write_lan_with_rollback(Some(&lease), &updated)?;
                    any_changed = true;
                }
                active_lease = updated;
            } else {
                // External tool superseded or cleared the proxy; snapshot live state anew.
                let fresh_lease = SystemProxyLease {
                    leased_port: next_port,
                    leased_pac_url: next_pac_url.clone(),
                    prev_enable: live.enable,
                    prev_server: live.server.clone(),
                    prev_override: live.proxy_override.clone(),
                    prev_auto_config_url: live.auto_config_url.clone(),
                    dialup_snapshots: lease.dialup_snapshots.clone(),
                };
                write_lan_with_rollback(Some(&lease), &fresh_lease)?;
                active_lease = fresh_lease;
                any_changed = true;
            }
        }
    }

    // Reconcile every discovered RAS / PPPoE / WinINet dial-up connection alongside LAN.
    let dialup_names = ops.list_dialup_connections();
    for conn_name in dialup_names {
        let live_conn = match ops.read_connection(&conn_name) {
            Ok(st) => st,
            Err(e) => {
                eprintln!(
                    "[Prismline][sysproxy] 读取拨号连接代理失败 ({}): {}",
                    conn_name, e
                );
                continue;
            }
        };

        let existing_snap = find_dialup_snapshot_key(&active_lease.dialup_snapshots, &conn_name)
            .and_then(|k| active_lease.dialup_snapshots.get(k))
            .cloned();
        if let Some(snap) = existing_snap {
            if dialup_matches_target(&live_conn, next_port, next_pac_url.as_deref()) {
                continue;
            }
            let owned_by_prev = prev_lease_for_dialup
                .as_ref()
                .is_some_and(|prev| lease_owns_live_state(&live_conn, prev));
            let reset_to_direct = live_conn.enable == 0 && live_conn.auto_config_url.is_none();
            if owned_by_prev || reset_to_direct {
                let desired_conn = build_dialup_desired_state(
                    next_port,
                    next_pac_url.as_deref(),
                    &snap,
                    &live_conn,
                    &default_override,
                );
                if let Err(e) = ops.write_connection(&conn_name, &desired_conn) {
                    eprintln!(
                        "[Prismline][sysproxy] 同步拨号连接代理失败 ({}): {}",
                        conn_name, e
                    );
                } else {
                    any_changed = true;
                }
            }
        } else {
            let snap = DialupProxySnapshot::from_state(&live_conn);
            let desired_conn = build_dialup_desired_state(
                next_port,
                next_pac_url.as_deref(),
                &snap,
                &live_conn,
                &default_override,
            );
            active_lease
                .dialup_snapshots
                .insert(conn_name.clone(), snap);
            if let Err(e) = save_lease(base, &active_lease) {
                active_lease.dialup_snapshots.remove(&conn_name);
                eprintln!(
                    "[Prismline][sysproxy] 保存拨号连接代理快照失败 ({}): {}",
                    conn_name, e
                );
                continue;
            }
            if let Err(e) = ops.write_connection(&conn_name, &desired_conn) {
                active_lease.dialup_snapshots.remove(&conn_name);
                let _ = save_lease(base, &active_lease);
                eprintln!(
                    "[Prismline][sysproxy] 写入拨号连接代理失败 ({}): {}",
                    conn_name, e
                );
            } else {
                any_changed = true;
            }
        }
    }

    if any_changed {
        ops.notify();
    }
    Ok(())
}

/// Legacy manual-proxy helper delegating to `reconcile_system_proxy_target_with_ops`.
pub fn reconcile_system_proxy_with_ops(
    base: &Path,
    want_enabled: bool,
    mixed_port: u16,
    ops: &dyn ProxyRegistryOps,
) -> Result<(), String> {
    let target = if want_enabled {
        SystemProxyTarget::Manual { mixed_port }
    } else {
        SystemProxyTarget::Off
    };
    reconcile_system_proxy_target_with_ops(base, target, ops)
}

/// Applies or restores Windows System Proxy ONLY for the live user `app_data_dir()` when
/// `PRISMLINE_DATA_DIR` / `SPARKLEX_DATA_DIR` is not set, preventing isolated dev/smoke runs from touching HKCU.
pub fn reconcile_system_proxy_if_live_app_dir(
    base: &Path,
    settings: &AppSettings,
    core_running: bool,
) -> Result<(), String> {
    if crate::storage::is_isolated_data_dir(base) || !crate::storage::is_live_app_dir(base) {
        return Ok(());
    }
    let _guard = SYSPROXY_LOCK
        .lock()
        .map_err(|_| "系统代理同步锁不可用".to_string())?;
    let target = if !core_running {
        SystemProxyTarget::Off
    } else {
        match settings.effective_system_proxy_mode() {
            "pac" => SystemProxyTarget::Pac {
                pac_url: crate::pac_server::build_pac_url(settings.pac_port),
            },
            "manual" => SystemProxyTarget::Manual {
                mixed_port: settings.mixed_port,
            },
            _ => SystemProxyTarget::Off,
        }
    };
    #[cfg(target_os = "windows")]
    {
        reconcile_system_proxy_target_with_ops(base, target, &WindowsProxyRegistryOps)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = target;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use uuid::Uuid;

    struct MockRegistry {
        state: RefCell<RegistryProxyState>,
        writes: RefCell<usize>,
        notifies: RefCell<usize>,
    }

    impl MockRegistry {
        fn new(enable: u32, server: Option<&str>, ovr: Option<&str>) -> Self {
            Self {
                state: RefCell::new(RegistryProxyState {
                    enable,
                    server: server.map(ToString::to_string),
                    proxy_override: ovr.map(ToString::to_string),
                    auto_config_url: None,
                }),
                writes: RefCell::new(0),
                notifies: RefCell::new(0),
            }
        }
    }

    impl ProxyRegistryOps for MockRegistry {
        fn read(&self) -> Result<RegistryProxyState, String> {
            Ok(self.state.borrow().clone())
        }
        fn write(&self, state: &RegistryProxyState) -> Result<(), String> {
            *self.state.borrow_mut() = state.clone();
            *self.writes.borrow_mut() += 1;
            Ok(())
        }
        fn notify(&self) {
            *self.notifies.borrow_mut() += 1;
        }
    }

    struct MultiConnMockRegistry {
        lan: RefCell<RegistryProxyState>,
        conns: RefCell<BTreeMap<String, RegistryProxyState>>,
        writes: RefCell<usize>,
        notifies: RefCell<usize>,
    }

    impl MultiConnMockRegistry {
        fn new(
            lan: RegistryProxyState,
            conns: impl IntoIterator<Item = (&'static str, RegistryProxyState)>,
        ) -> Self {
            let map = conns
                .into_iter()
                .map(|(k, v)| (k.to_string(), v))
                .collect();
            Self {
                lan: RefCell::new(lan),
                conns: RefCell::new(map),
                writes: RefCell::new(0),
                notifies: RefCell::new(0),
            }
        }
    }

    impl ProxyRegistryOps for MultiConnMockRegistry {
        fn read(&self) -> Result<RegistryProxyState, String> {
            Ok(self.lan.borrow().clone())
        }
        fn write(&self, state: &RegistryProxyState) -> Result<(), String> {
            *self.lan.borrow_mut() = state.clone();
            *self.writes.borrow_mut() += 1;
            Ok(())
        }
        fn notify(&self) {
            *self.notifies.borrow_mut() += 1;
        }
        fn list_dialup_connections(&self) -> Vec<String> {
            self.conns.borrow().keys().cloned().collect()
        }
        fn read_connection(&self, name: &str) -> Result<RegistryProxyState, String> {
            self.conns
                .borrow()
                .get(name)
                .cloned()
                .ok_or_else(|| format!("missing conn {name}"))
        }
        fn write_connection(&self, name: &str, state: &RegistryProxyState) -> Result<(), String> {
            self.conns
                .borrow_mut()
                .insert(name.to_string(), state.clone());
            *self.writes.borrow_mut() += 1;
            Ok(())
        }
    }

    #[test]
    fn dedup_connection_names_filters_pseudo_entries_and_case_dups() {
        let out = dedup_connection_names(&[
            vec![
                "DefaultConnectionSettings".into(),
                "  SrunPPPoE  ".into(),
                "".into(),
                "SavedLegacySettings".into(),
            ],
            vec![
                "srunpppoe".into(),
                "宽带连接".into(),
                "SAVEDLEGACYSETTINGS".into(),
                "defaultconnectionsettings".into(),
            ],
        ]);
        assert_eq!(out, vec!["SrunPPPoE", "宽带连接"]);
    }

    #[test]
    fn dialup_snapshot_lookup_is_case_insensitive_and_preserves_original_state() {
        struct CaseAliasRegistry {
            lan: RefCell<RegistryProxyState>,
            entry_state: RefCell<RegistryProxyState>,
            listed_name: RefCell<String>,
        }

        impl ProxyRegistryOps for CaseAliasRegistry {
            fn read(&self) -> Result<RegistryProxyState, String> {
                Ok(self.lan.borrow().clone())
            }
            fn write(&self, state: &RegistryProxyState) -> Result<(), String> {
                *self.lan.borrow_mut() = state.clone();
                Ok(())
            }
            fn notify(&self) {}
            fn list_dialup_connections(&self) -> Vec<String> {
                vec![self.listed_name.borrow().clone()]
            }
            fn read_connection(&self, name: &str) -> Result<RegistryProxyState, String> {
                assert!(name.eq_ignore_ascii_case("DialupA"));
                Ok(self.entry_state.borrow().clone())
            }
            fn write_connection(
                &self,
                name: &str,
                state: &RegistryProxyState,
            ) -> Result<(), String> {
                assert!(name.eq_ignore_ascii_case("DialupA"));
                *self.entry_state.borrow_mut() = state.clone();
                Ok(())
            }
        }

        let dir = std::env::temp_dir().join(format!("prismline-sysproxy-case-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let reg = CaseAliasRegistry {
            lan: RefCell::new(RegistryProxyState::default()),
            entry_state: RefCell::new(RegistryProxyState {
                enable: 1,
                server: Some("127.0.0.1:9999".into()),
                proxy_override: Some("*.internal.local".into()),
                auto_config_url: None,
            }),
            listed_name: RefCell::new("DialupA".into()),
        };

        // 1. Initial lease stores snapshot under "DialupA".
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Manual { mixed_port: 17890 },
            &reg,
        )
        .unwrap();
        assert_eq!(
            reg.entry_state.borrow().server.as_deref(),
            Some("127.0.0.1:17890")
        );

        // 2. Subsequent reconciliation sees lowercase alias "dialupa" and changes port.
        *reg.listed_name.borrow_mut() = "dialupa".into();
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Manual { mixed_port: 17896 },
            &reg,
        )
        .unwrap();
        let lease = load_lease(&dir).expect("lease must exist");
        assert_eq!(lease.dialup_snapshots.len(), 1);
        assert!(lease.dialup_snapshots.contains_key("DialupA"));
        assert!(!lease.dialup_snapshots.contains_key("dialupa"));
        assert_eq!(
            reg.entry_state.borrow().server.as_deref(),
            Some("127.0.0.1:17896")
        );

        // 3. Disabling restores the original pre-lease proxy state under "DialupA".
        reconcile_system_proxy_target_with_ops(&dir, SystemProxyTarget::Off, &reg).unwrap();
        assert_eq!(reg.entry_state.borrow().enable, 1);
        assert_eq!(
            reg.entry_state.borrow().server.as_deref(),
            Some("127.0.0.1:9999")
        );
        assert_eq!(
            reg.entry_state.borrow().proxy_override.as_deref(),
            Some("*.internal.local")
        );
        assert!(!lease_path(&dir).is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dialup_connections_sync_late_join_transition_and_restore_without_clobbering_takeover() {
        let dir = std::env::temp_dir().join(format!("prismline-sysproxy-ras-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let reg = MultiConnMockRegistry::new(
            RegistryProxyState {
                enable: 0,
                server: None,
                proxy_override: None,
                auto_config_url: None,
            },
            [
                (
                    "SrunPPPoE",
                    RegistryProxyState {
                        enable: 1,
                        server: Some("127.0.0.1:8888".into()),
                        proxy_override: Some("*.edu.cn".into()),
                        auto_config_url: None,
                    },
                ),
                ("宽带连接", RegistryProxyState::default()),
            ],
        );

        // 1. Enable Manual :17890 -> LAN + both dial-up connections updated.
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Manual { mixed_port: 17890 },
            &reg,
        )
        .unwrap();
        assert_eq!(reg.lan.borrow().server.as_deref(), Some("127.0.0.1:17890"));
        assert_eq!(
            reg.conns.borrow()["SrunPPPoE"].server.as_deref(),
            Some("127.0.0.1:17890")
        );
        assert_eq!(
            reg.conns.borrow()["SrunPPPoE"].proxy_override.as_deref(),
            Some("*.edu.cn")
        );
        assert_eq!(
            reg.conns.borrow()["宽带连接"].server.as_deref(),
            Some("127.0.0.1:17890")
        );
        assert_eq!(reg.conns.borrow()["宽带连接"].enable, 1);

        // 2. Late dial-up appears while already running -> automatically snapshotted & synced.
        reg.conns
            .borrow_mut()
            .insert("CampusDialup".into(), RegistryProxyState::default());
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Manual { mixed_port: 17890 },
            &reg,
        )
        .unwrap();
        assert_eq!(
            reg.conns.borrow()["CampusDialup"].server.as_deref(),
            Some("127.0.0.1:17890")
        );

        // 3. Port change updates LAN and every leased dial-up connection.
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Manual { mixed_port: 17895 },
            &reg,
        )
        .unwrap();
        assert_eq!(reg.lan.borrow().server.as_deref(), Some("127.0.0.1:17895"));
        assert_eq!(
            reg.conns.borrow()["SrunPPPoE"].server.as_deref(),
            Some("127.0.0.1:17895")
        );
        assert_eq!(
            reg.conns.borrow()["CampusDialup"].server.as_deref(),
            Some("127.0.0.1:17895")
        );

        // 4. Manual -> PAC restores each connection's own prior server/override and sets PAC URL.
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Pac {
                pac_url: "http://127.0.0.1:17899/proxy.pac".into(),
            },
            &reg,
        )
        .unwrap();
        assert_eq!(
            reg.conns.borrow()["SrunPPPoE"].auto_config_url.as_deref(),
            Some("http://127.0.0.1:17899/proxy.pac")
        );
        assert_eq!(
            reg.conns.borrow()["SrunPPPoE"].server.as_deref(),
            Some("127.0.0.1:8888")
        );
        assert_eq!(reg.conns.borrow()["宽带连接"].enable, 0);
        assert_eq!(
            reg.conns.borrow()["宽带连接"].auto_config_url.as_deref(),
            Some("http://127.0.0.1:17899/proxy.pac")
        );

        // 5. External tool takes over 宽带连接; Off must NOT clobber it, while restoring LAN/SrunPPPoE/CampusDialup.
        reg.conns.borrow_mut().insert(
            "宽带连接".into(),
            RegistryProxyState {
                enable: 1,
                server: Some("127.0.0.1:7890".into()),
                proxy_override: None,
                auto_config_url: None,
            },
        );
        reconcile_system_proxy_target_with_ops(&dir, SystemProxyTarget::Off, &reg).unwrap();
        assert_eq!(reg.lan.borrow().enable, 0);
        assert_eq!(
            reg.conns.borrow()["SrunPPPoE"].server.as_deref(),
            Some("127.0.0.1:8888")
        );
        assert_eq!(reg.conns.borrow()["SrunPPPoE"].enable, 1);
        assert!(reg.conns.borrow()["SrunPPPoE"].auto_config_url.is_none());
        assert_eq!(reg.conns.borrow()["CampusDialup"].enable, 0);
        assert!(reg.conns.borrow()["CampusDialup"].auto_config_url.is_none());
        // External takeover preserved!
        assert_eq!(
            reg.conns.borrow()["宽带连接"].server.as_deref(),
            Some("127.0.0.1:7890")
        );
        assert!(!lease_path(&dir).is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn disabled_without_lease_never_touches_external_proxy() {
        let dir = std::env::temp_dir().join(format!("sparklex-sysproxy-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let reg = MockRegistry::new(1, Some("127.0.0.1:7890"), Some("<local>"));

        reconcile_system_proxy_with_ops(&dir, false, 17890, &reg).unwrap();
        assert_eq!(*reg.writes.borrow(), 0);
        assert_eq!(*reg.notifies.borrow(), 0);
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:7890"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enable_snapshots_port_update_and_disable_restores_external_proxy() {
        let dir = std::env::temp_dir().join(format!("sparklex-sysproxy-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let reg = MockRegistry::new(1, Some("127.0.0.1:7890"), Some("*.corp.local"));

        reconcile_system_proxy_with_ops(&dir, true, 17890, &reg).unwrap();
        assert_eq!(reg.state.borrow().enable, 1);
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:17890"));
        assert!(lease_path(&dir).is_file());

        // Changing mixed_port updates ProxyServer without overwriting the original snapshot.
        reconcile_system_proxy_with_ops(&dir, true, 17895, &reg).unwrap();
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:17895"));

        // Disabling restores the original external proxy :7890 settings and deletes lease.
        reconcile_system_proxy_with_ops(&dir, false, 17895, &reg).unwrap();
        assert_eq!(reg.state.borrow().enable, 1);
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:7890"));
        assert_eq!(
            reg.state.borrow().proxy_override.as_deref(),
            Some("*.corp.local")
        );
        assert!(!lease_path(&dir).is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn external_takeover_during_lease_prevents_clobber_on_disable() {
        let dir = std::env::temp_dir().join(format!("sparklex-sysproxy-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let reg = MockRegistry::new(0, None, None);

        reconcile_system_proxy_with_ops(&dir, true, 17890, &reg).unwrap();
        // Another tool overrides the system proxy while SparkleX is running.
        *reg.state.borrow_mut() = RegistryProxyState {
            enable: 1,
            server: Some("127.0.0.1:7890".into()),
            proxy_override: None,
            auto_config_url: None,
        };
        let writes_before = *reg.writes.borrow();

        reconcile_system_proxy_with_ops(&dir, false, 17890, &reg).unwrap();
        assert_eq!(*reg.writes.borrow(), writes_before);
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:7890"));
        assert!(!lease_path(&dir).is_file());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn pac_transitions_and_external_pac_takeover_restore_cleanly() {
        let dir = std::env::temp_dir().join(format!("sparklex-sysproxy-pac-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let reg = MockRegistry::new(1, Some("127.0.0.1:7890"), Some("*.corp.local"));
        reg.state.borrow_mut().auto_config_url = Some("http://ext.example/old.pac".into());

        // Off -> PAC snapshots all 4 fields
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Pac {
                pac_url: "http://127.0.0.1:17899/proxy.pac".into(),
            },
            &reg,
        )
        .unwrap();
        assert_eq!(reg.state.borrow().enable, 0);
        assert_eq!(
            reg.state.borrow().auto_config_url.as_deref(),
            Some("http://127.0.0.1:17899/proxy.pac")
        );

        // PAC -> Manual clears AutoConfigURL and sets ProxyServer
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Manual { mixed_port: 17890 },
            &reg,
        )
        .unwrap();
        assert_eq!(reg.state.borrow().enable, 1);
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:17890"));
        assert!(reg.state.borrow().auto_config_url.is_none());

        // Manual -> PAC updates AutoConfigURL and restores original server/override while leased
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Pac {
                pac_url: "http://127.0.0.1:17999/proxy.pac".into(),
            },
            &reg,
        )
        .unwrap();
        assert_eq!(
            reg.state.borrow().auto_config_url.as_deref(),
            Some("http://127.0.0.1:17999/proxy.pac")
        );

        // PAC -> Off restores original external ProxyEnable/ProxyServer/ProxyOverride/AutoConfigURL
        reconcile_system_proxy_target_with_ops(&dir, SystemProxyTarget::Off, &reg).unwrap();
        assert_eq!(reg.state.borrow().enable, 1);
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:7890"));
        assert_eq!(
            reg.state.borrow().proxy_override.as_deref(),
            Some("*.corp.local")
        );
        assert_eq!(
            reg.state.borrow().auto_config_url.as_deref(),
            Some("http://ext.example/old.pac")
        );
        assert!(!lease_path(&dir).is_file());

        // External PAC takeover blocks restore on Off
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Pac {
                pac_url: "http://127.0.0.1:17899/proxy.pac".into(),
            },
            &reg,
        )
        .unwrap();
        reg.state.borrow_mut().auto_config_url = Some("http://other.example/new.pac".into());
        let writes_before = *reg.writes.borrow();
        reconcile_system_proxy_target_with_ops(&dir, SystemProxyTarget::Off, &reg).unwrap();
        assert_eq!(*reg.writes.borrow(), writes_before);
        assert_eq!(
            reg.state.borrow().auto_config_url.as_deref(),
            Some("http://other.example/new.pac")
        );

        // Cross-mode takeover: PAC lease -> external tool enables manual proxy on :7890 without clearing AutoConfigURL
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Pac {
                pac_url: "http://127.0.0.1:17899/proxy.pac".into(),
            },
            &reg,
        )
        .unwrap();
        reg.state.borrow_mut().enable = 1;
        reg.state.borrow_mut().server = Some("127.0.0.1:7890".into());
        let writes_before2 = *reg.writes.borrow();
        reconcile_system_proxy_target_with_ops(&dir, SystemProxyTarget::Off, &reg).unwrap();
        assert_eq!(*reg.writes.borrow(), writes_before2);
        assert_eq!(reg.state.borrow().enable, 1);
        assert_eq!(reg.state.borrow().server.as_deref(), Some("127.0.0.1:7890"));

        // Cross-mode takeover: Manual lease -> external GPO sets AutoConfigURL without clearing ProxyEnable/ProxyServer
        reconcile_system_proxy_target_with_ops(
            &dir,
            SystemProxyTarget::Manual { mixed_port: 17890 },
            &reg,
        )
        .unwrap();
        reg.state.borrow_mut().auto_config_url = Some("http://corp.example/gpo.pac".into());
        let writes_before3 = *reg.writes.borrow();
        reconcile_system_proxy_target_with_ops(&dir, SystemProxyTarget::Off, &reg).unwrap();
        assert_eq!(*reg.writes.borrow(), writes_before3);
        assert_eq!(
            reg.state.borrow().auto_config_url.as_deref(),
            Some("http://corp.example/gpo.pac")
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
