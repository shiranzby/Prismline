use std::fs;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tokio::net::TcpStream;

use crate::easytier::{
    detect_easytier_virtual_nic_dlls, discover_easytier_cli_binary,
    ensure_default_easytier_profile, normalize_config_server_url, read_easytier_version,
    EasyTierRuntimeManager,
};
use crate::models::{
    AppSettings, LinkAggregationConfig, OverlayMeshConfig, OverlayMeshSnapshot, OverlayPeerItem,
    OverlayVirtualNicStatus, ProxyPoolConfig, TailscaleInstallerInfo, TailscaleSelfInfo,
};
use crate::net_monitor::collect_physical_nic_counters;
use crate::startup::assign_child_to_kill_on_close_job;
use crate::storage::atomic_write_str;

pub const OVERLAY_MESH_FILE: &str = "overlay-mesh.json";
pub const OVERLAY_OUTBOUND_NAME: &str = "_sx_overlay_easytier";
pub const DEFAULT_OVERLAY_SOCKS5_PORT: u16 = 17902;

pub const SOCKS5_BIND_WARNING: &str =
    "注意：easytier-core --socks5 <port> 仅接受纯端口号（不支持 ip:port），默认无鉴权监听全网卡 0.0.0.0:<port>；在公共或不可信局域网请通过 Windows 防火墙仅放行本机回环或受信任来源。";

const TAILSCALE_PROCESSES: &[&str] = &["tailscaled.exe", "tailscale-ipn.exe"];
const EASYTIER_PROCESSES: &[&str] = &["easytier-core.exe", "easytier-gui.exe"];
const PING_TIMEOUT: Duration = Duration::from_secs(3);
const TAILSCALE_STATUS_TIMEOUT: Duration = Duration::from_secs(3);

pub fn build_mode_a_firewall_command(port: u16) -> String {
    let safe_port = if (1024..=65534).contains(&port) {
        port
    } else {
        DEFAULT_OVERLAY_SOCKS5_PORT
    };
    format!(
        "netsh advfirewall firewall delete rule name=\"Prismline EasyTier SOCKS5 Block Non-Loopback\"\n\
         netsh advfirewall firewall add rule name=\"Prismline EasyTier SOCKS5 Block Non-Loopback\" dir=in action=block protocol=TCP localport={0} remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255\n\
         netsh advfirewall firewall add rule name=\"Prismline EasyTier SOCKS5 Block Non-Loopback\" dir=in action=block protocol=TCP localport={0} remoteip=::,::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff\n\
         netsh advfirewall firewall add rule name=\"Prismline EasyTier SOCKS5 Block Non-Loopback\" dir=in action=block protocol=UDP localport={0} remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255\n\
         netsh advfirewall firewall add rule name=\"Prismline EasyTier SOCKS5 Block Non-Loopback\" dir=in action=block protocol=UDP localport={0} remoteip=::,::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
        safe_port
    )
}

#[cfg(target_os = "windows")]
pub fn detect_windows_network_profile() -> String {
    use windows::Win32::Networking::NetworkListManager::{
        INetworkListManager, NetworkListManager, NLM_ENUM_NETWORK_CONNECTED,
        NLM_NETWORK_CATEGORY_DOMAIN_AUTHENTICATED, NLM_NETWORK_CATEGORY_PRIVATE,
        NLM_NETWORK_CATEGORY_PUBLIC,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    unsafe {
        let init_hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let should_uninit = init_hr.is_ok();
        let result = (|| -> Option<String> {
            let mgr: INetworkListManager =
                CoCreateInstance(&NetworkListManager, None, CLSCTX_ALL).ok()?;
            let enum_nets = mgr.GetNetworks(NLM_ENUM_NETWORK_CONNECTED).ok()?;
            let mut saw_public = false;
            let mut saw_domain = false;
            let mut saw_private = false;
            let mut buf = [const { None }; 8];
            loop {
                let mut fetched = 0u32;
                let hr = enum_nets.Next(&mut buf, Some(&mut fetched));
                let count = fetched as usize;
                if count == 0 {
                    if hr.is_err() {
                        break;
                    }
                    break;
                }
                for slot in buf.iter_mut().take(count) {
                    if let Some(net) = slot.take() {
                        if let Ok(cat) = net.GetCategory() {
                            if cat == NLM_NETWORK_CATEGORY_PUBLIC {
                                saw_public = true;
                            } else if cat == NLM_NETWORK_CATEGORY_DOMAIN_AUTHENTICATED {
                                saw_domain = true;
                            } else if cat == NLM_NETWORK_CATEGORY_PRIVATE {
                                saw_private = true;
                            }
                        }
                    }
                }
                if count < buf.len() || hr.is_err() {
                    break;
                }
            }
            if saw_public {
                Some("public".to_string())
            } else if saw_domain {
                Some("domain".to_string())
            } else if saw_private {
                Some("private".to_string())
            } else {
                Some("unknown".to_string())
            }
        })();
        if should_uninit {
            CoUninitialize();
        }
        result.unwrap_or_else(|| "unknown".to_string())
    }
}

#[cfg(not(target_os = "windows"))]
pub fn detect_windows_network_profile() -> String {
    "unknown".to_string()
}

pub fn load_overlay_mesh_config(base: &Path) -> OverlayMeshConfig {
    let p = base.join(OVERLAY_MESH_FILE);
    let mut cfg = fs::read_to_string(&p)
        .ok()
        .and_then(|raw| serde_json::from_str::<OverlayMeshConfig>(&raw).ok())
        .unwrap_or_default();
    cfg.normalize();
    ensure_default_easytier_profile(&mut cfg);
    cfg
}

pub fn save_overlay_mesh_config(
    base: &Path,
    mut cfg: OverlayMeshConfig,
) -> Result<OverlayMeshConfig, String> {
    cfg.normalize();
    ensure_default_easytier_profile(&mut cfg);
    let json = serde_json::to_string_pretty(&cfg)
        .map_err(|e| format!("序列化异地组网配置失败: {}", e))?;
    atomic_write_str(&base.join(OVERLAY_MESH_FILE), &json)?;
    Ok(cfg)
}

fn has_bad_token_chars(s: &str) -> bool {
    s.chars()
        .any(|c| matches!(c, ',' | '\r' | '\n' | '\0' | ' ' | '\t') || c.is_control())
}

pub fn parse_strict_cidr(raw: &str) -> Result<(IpAddr, u8, String), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || has_bad_token_chars(trimmed) {
        return Err(format!("无效 CIDR 格式: {}", raw));
    }
    let Some((ip_str, prefix_str)) = trimmed.split_once('/') else {
        return Err(format!("CIDR 必须包含掩码长度 (/prefix): {}", trimmed));
    };
    if prefix_str.contains('/') {
        return Err(format!("CIDR 格式非法: {}", trimmed));
    }
    let ip: IpAddr = ip_str
        .parse()
        .map_err(|_| format!("CIDR IP 地址非法: {}", trimmed))?;
    let prefix: u8 = prefix_str
        .parse()
        .map_err(|_| format!("CIDR 掩码长度非法: {}", trimmed))?;
    match ip {
        IpAddr::V4(v4) => {
            if !(8..=32).contains(&prefix) {
                return Err(format!("IPv4 CIDR 掩码需在 8–32 之间: {}", trimmed));
            }
            let o = v4.octets();
            if o[0] == 0 || o[0] == 127 || o[0] >= 224 || (o[0] == 169 && o[1] == 254) {
                return Err(format!("不允许将回环/未指定/组播/链路本地段加入组网分流: {}", trimmed));
            }
            Ok((IpAddr::V4(v4), prefix, format!("{}/{}", v4, prefix)))
        }
        IpAddr::V6(v6) => {
            if !(16..=128).contains(&prefix) {
                return Err(format!("IPv6 CIDR 掩码需在 16–128 之间: {}", trimmed));
            }
            if let Some(mapped) = v6.to_ipv4_mapped() {
                let o = mapped.octets();
                if o[0] == 0 || o[0] == 127 || o[0] >= 224 || (o[0] == 169 && o[1] == 254) {
                    return Err(format!("不允许将映射回环/组播/链路本地段加入组网分流: {}", trimmed));
                }
            }
            if v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unicast_link_local()
                || v6.segments()[0] == 0
            {
                return Err(format!("不允许将回环/未指定/兼容/组播/链路本地 IPv6 段加入组网分流: {}", trimmed));
            }
            Ok((IpAddr::V6(v6), prefix, format!("{}/{}", v6, prefix)))
        }
    }
}

pub fn validate_mesh_domain(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().to_ascii_lowercase();
    if trimmed.is_empty() || has_bad_token_chars(&trimmed) {
        return Err(format!("组网域名格式非法: {}", raw));
    }
    let bare = trimmed
        .strip_prefix("+.")
        .or_else(|| trimmed.strip_prefix('.'))
        .unwrap_or(&trimmed);
    if bare.is_empty() || !bare.contains('.') || bare.starts_with('.') || bare.ends_with('.') {
        return Err(format!("组网域名需包含有效二级域名（例如 +.ts.net）: {}", raw));
    }
    for label in bare.split('.') {
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err(format!("组网域名包含非法字符: {}", raw));
        }
    }
    Ok(trimmed)
}

pub fn mesh_domain_to_suffix(raw: &str) -> Option<String> {
    let valid = validate_mesh_domain(raw).ok()?;
    let bare = valid
        .strip_prefix("+.")
        .or_else(|| valid.strip_prefix('.'))
        .unwrap_or(&valid);
    Some(bare.to_string())
}

pub fn is_tailscale_cidr(cidr: &str) -> bool {
    let Ok((ip, prefix, _)) = parse_strict_cidr(cidr) else {
        return false;
    };
    let cgnat_v4 = IpAddr::V4(Ipv4Addr::new(100, 64, 0, 0));
    let ts_v6: IpAddr = "fd7a:115c:a1e0::".parse().unwrap();
    (ip.is_ipv4() && prefix >= 10 && ip_in_cidr(ip, cgnat_v4, 10))
        || (ip.is_ipv6() && prefix >= 48 && ip_in_cidr(ip, ts_v6, 48))
}

fn validate_easytier_cli_fields(cfg: &OverlayMeshConfig) -> Result<(), String> {
    if cfg.easytier_socks5_port < 1024 || cfg.easytier_socks5_port == 65535 {
        return Err("EasyTier SOCKS5 监听端口必须位于 1024–65534 之间".to_string());
    }
    if !cfg.easytier_ipv4.trim().is_empty() {
        let raw_ip = cfg.easytier_ipv4.trim();
        let ip_part = raw_ip.split('/').next().unwrap_or(raw_ip);
        let parsed: Ipv4Addr = ip_part
            .parse()
            .map_err(|_| format!("EasyTier 虚拟 IPv4 格式非法: {}", raw_ip))?;
        let o = parsed.octets();
        if o[0] == 0 || o[0] == 127 || o[0] >= 224 || (o[0] == 169 && o[1] == 254) {
            return Err(format!("EasyTier 虚拟 IPv4 不允许使用回环/组播/链路本地地址: {}", raw_ip));
        }
        if let Some((_, pfx)) = raw_ip.split_once('/') {
            let n: u8 = pfx
                .parse()
                .map_err(|_| format!("EasyTier 虚拟 IPv4 掩码非法: {}", raw_ip))?;
            if !(8..=32).contains(&n) {
                return Err(format!("EasyTier 虚拟 IPv4 掩码需在 8–32 之间: {}", raw_ip));
            }
        }
    }
    if !cfg.easytier_network_name.is_empty()
        && (cfg.easytier_network_name.starts_with('-')
            || has_bad_token_chars(&cfg.easytier_network_name))
    {
        return Err("EasyTier 网络名不能以 '-' 开头或包含空格/逗号/控制字符".to_string());
    }
    if cfg
        .easytier_network_secret
        .chars()
        .any(|c| matches!(c, '\r' | '\n' | '\0') || c.is_control())
        || cfg.easytier_network_secret.trim().starts_with('-')
    {
        return Err("EasyTier 网络密钥包含非法字符或不能以 '-' 开头".to_string());
    }
    for peer in &cfg.easytier_peers {
        if peer.starts_with('-') || has_bad_token_chars(peer) {
            return Err(format!("EasyTier 对等节点 URL 非法: {}", peer));
        }
        let parsed = url::Url::parse(peer)
            .map_err(|_| format!("EasyTier 对等节点 URL 无法解析: {}", peer))?;
        if !matches!(parsed.scheme(), "tcp" | "udp" | "ws" | "wss" | "wg")
            || parsed.host_str().is_none()
        {
            return Err(format!(
                "EasyTier 对等节点仅支持 tcp/udp/ws/wss/wg 协议: {}",
                peer
            ));
        }
    }
    Ok(())
}

pub fn validate_overlay_mesh_config(
    cfg: &OverlayMeshConfig,
    settings: &AppSettings,
    pool_cfg: Option<&ProxyPoolConfig>,
    mux_cfg: Option<&LinkAggregationConfig>,
    extra_blocked_ports: &[u16],
) -> Result<(), String> {
    if !matches!(cfg.mode.as_str(), "external_coexist" | "single_tun_userspace") {
        return Err(format!("未知异地组网模式: {}", cfg.mode));
    }
    for cidr in cfg
        .virtual_cidrs
        .iter()
        .chain(cfg.easytier_cidrs.iter())
        .chain(cfg.tailscale_cidrs.iter())
    {
        parse_strict_cidr(cidr)?;
    }
    for dom in cfg
        .mesh_domains
        .iter()
        .chain(cfg.easytier_domains.iter())
        .chain(cfg.tailscale_domains.iter())
    {
        validate_mesh_domain(dom)?;
    }
    normalize_config_server_url(&cfg.easytier_config_server)?;
    if !cfg.tailscale_dns_server.trim().is_empty() {
        let dns_ip: IpAddr = cfg
            .tailscale_dns_server
            .trim()
            .parse()
            .map_err(|_| "Tailscale DNS 服务器必须是有效 IP 地址".to_string())?;
        if dns_ip.is_unspecified() || dns_ip.is_multicast() {
            return Err("Tailscale DNS 服务器 IP 非法".to_string());
        }
    }
    if cfg.easytier_socks5_port < 1024 || cfg.easytier_socks5_port == 65535 {
        return Err("EasyTier SOCKS5 监听端口必须位于 1024–65534 之间".to_string());
    }
    let port = cfg.easytier_socks5_port;
    if cfg.effective_easytier_coexist_enabled()
        && cfg.mode == "single_tun_userspace"
        && (port == settings.mixed_port
            || port == settings.controller_port
            || (settings.effective_system_proxy_mode() == "pac"
                && settings.pac_port >= 1024
                && port == settings.pac_port)
            || port == 7890
            || port == 7891
            || port == 7897
            || extra_blocked_ports.contains(&port)
            || pool_cfg
                .filter(|p| p.enabled)
                .is_some_and(|p| p.entries.iter().any(|e| e.enabled && e.port == port))
            || mux_cfg
                .filter(|m| m.enabled)
                .is_some_and(|m| m.listen_port == port))
    {
        return Err(format!("EasyTier SOCKS5 端口 {} 与现有代理或服务端口冲突", port));
    }
    validate_easytier_cli_fields(cfg)?;
    if cfg
        .easytier_binary_path
        .chars()
        .any(|c| matches!(c, '\r' | '\n' | '\0') || c.is_control())
    {
        return Err("EasyTier 可执行文件路径包含非法控制字符".to_string());
    }
    Ok(())
}

/// Builds exact CLI args for `easytier-core --no-tun --socks5 <port>` (port-only!) and a redacted preview string.
pub fn build_easytier_cli_args(cfg: &OverlayMeshConfig) -> Result<(Vec<String>, String), String> {
    validate_easytier_cli_fields(cfg)?;
    let port_str = cfg.easytier_socks5_port.to_string();
    let mut args = vec![
        "--no-tun".to_string(),
        "--socks5".to_string(),
        port_str.clone(),
    ];
    let mut preview = vec![
        "easytier-core".to_string(),
        "--no-tun".to_string(),
        "--socks5".to_string(),
        port_str,
    ];
    if !cfg.easytier_ipv4.trim().is_empty() {
        let v = cfg.easytier_ipv4.trim().to_string();
        args.push("-i".to_string());
        args.push(v.clone());
        preview.push("-i".to_string());
        preview.push(v);
    }
    if !cfg.easytier_network_name.trim().is_empty() {
        let n = cfg.easytier_network_name.trim().to_string();
        args.push("--network-name".to_string());
        args.push(n.clone());
        preview.push("--network-name".to_string());
        preview.push(n);
    }
    if !cfg.easytier_network_secret.trim().is_empty() {
        args.push("--network-secret".to_string());
        args.push(cfg.easytier_network_secret.trim().to_string());
        preview.push("--network-secret".to_string());
        preview.push("***".to_string());
    }
    for peer in &cfg.easytier_peers {
        let p = peer.trim();
        if !p.is_empty() {
            args.push("-p".to_string());
            args.push(p.to_string());
            preview.push("-p".to_string());
            preview.push(p.to_string());
        }
    }
    Ok((args, preview.join(" ")))
}

pub fn effective_easytier_cidrs(cfg: &OverlayMeshConfig) -> Vec<String> {
    let mut out = if !cfg.easytier_cidrs.is_empty() {
        cfg.easytier_cidrs.clone()
    } else {
        cfg.virtual_cidrs
            .iter()
            .filter(|c| !is_tailscale_cidr(c))
            .cloned()
            .collect()
    };
    for net in &cfg.easytier_networks {
        if !net.dhcp && !net.ipv4.trim().is_empty() {
            let raw = net.ipv4.trim();
            let candidate = if raw.contains('/') {
                raw.to_string()
            } else {
                format!("{}/{}", raw, net.network_length.clamp(8, 32))
            };
            if parse_strict_cidr(&candidate).is_ok()
                && !out.iter().any(|x| x.eq_ignore_ascii_case(&candidate))
            {
                out.push(candidate);
            }
        }
        for pn in &net.proxy_networks {
            if parse_strict_cidr(pn.cidr.trim()).is_ok()
                && !out.iter().any(|x| x.eq_ignore_ascii_case(pn.cidr.trim()))
            {
                out.push(pn.cidr.trim().to_string());
            }
        }
    }
    out
}

pub fn effective_tailscale_cidrs(cfg: &OverlayMeshConfig) -> Vec<String> {
    if !cfg.tailscale_cidrs.is_empty() {
        cfg.tailscale_cidrs.clone()
    } else {
        cfg.virtual_cidrs
            .iter()
            .filter(|c| is_tailscale_cidr(c))
            .cloned()
            .collect()
    }
}

pub fn effective_easytier_domains(cfg: &OverlayMeshConfig) -> Vec<String> {
    if !cfg.easytier_domains.is_empty() {
        cfg.easytier_domains.clone()
    } else {
        cfg.mesh_domains
            .iter()
            .filter(|d| {
                mesh_domain_to_suffix(d)
                    .is_some_and(|s| s == "et.net" || s.ends_with(".et.net"))
            })
            .cloned()
            .collect()
    }
}

pub fn effective_tailscale_domains(cfg: &OverlayMeshConfig) -> Vec<String> {
    if !cfg.tailscale_domains.is_empty() {
        cfg.tailscale_domains.clone()
    } else {
        cfg.mesh_domains
            .iter()
            .filter(|d| {
                !mesh_domain_to_suffix(d)
                    .is_some_and(|s| s == "et.net" || s.ends_with(".et.net"))
            })
            .cloned()
            .collect()
    }
}

pub fn preview_easytier_yaml_rules(cfg: &OverlayMeshConfig) -> Vec<String> {
    if !cfg.effective_easytier_coexist_enabled() {
        return Vec::new();
    }
    let mut rules = Vec::new();
    let is_mode_a = cfg.mode == "single_tun_userspace";
    let procs: &[&str] = if is_mode_a {
        &["easytier-core.exe"]
    } else {
        &["easytier-core.exe", "easytier-gui.exe"]
    };
    for p in procs {
        rules.push(format!("PROCESS-NAME,{},DIRECT", p));
    }
    let target = if is_mode_a {
        OVERLAY_OUTBOUND_NAME
    } else {
        "DIRECT"
    };
    for cidr in effective_easytier_cidrs(cfg) {
        if let Ok((ip, _, norm)) = parse_strict_cidr(&cidr) {
            let kind = if ip.is_ipv6() { "IP-CIDR6" } else { "IP-CIDR" };
            rules.push(format!("{},{},{},no-resolve", kind, norm, target));
        }
    }
    for dom in effective_easytier_domains(cfg) {
        if let Some(suf) = mesh_domain_to_suffix(&dom) {
            rules.push(format!("DOMAIN-SUFFIX,{},{}", suf, target));
        }
    }
    rules
}

pub fn preview_tailscale_yaml_rules(cfg: &OverlayMeshConfig) -> Vec<String> {
    if !cfg.effective_tailscale_coexist_enabled() {
        return Vec::new();
    }
    let mut rules = Vec::new();
    for p in ["tailscaled.exe", "tailscale-ipn.exe"] {
        rules.push(format!("PROCESS-NAME,{},DIRECT", p));
    }
    for cidr in effective_tailscale_cidrs(cfg) {
        if let Ok((ip, _, norm)) = parse_strict_cidr(&cidr) {
            let kind = if ip.is_ipv6() { "IP-CIDR6" } else { "IP-CIDR" };
            rules.push(format!("{},{},DIRECT,no-resolve", kind, norm));
        }
    }
    for dom in effective_tailscale_domains(cfg) {
        if let Some(suf) = mesh_domain_to_suffix(&dom) {
            rules.push(format!("DOMAIN-SUFFIX,{},DIRECT", suf));
        }
    }
    rules
}

pub fn preview_overlay_yaml_rules(cfg: &OverlayMeshConfig) -> Vec<String> {
    if !cfg.has_any_coexist_enabled() {
        return Vec::new();
    }
    let mut rules = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for line in preview_easytier_yaml_rules(cfg)
        .into_iter()
        .chain(preview_tailscale_yaml_rules(cfg))
    {
        if seen.insert(line.clone()) {
            rules.push(line);
        }
    }
    rules
}

fn ip_in_cidr(ip: IpAddr, net: IpAddr, prefix: u8) -> bool {
    match (ip, net) {
        (IpAddr::V4(a), IpAddr::V4(b)) => {
            if prefix == 0 {
                return true;
            }
            if prefix > 32 {
                return false;
            }
            let mask = u32::MAX << (32 - prefix);
            (u32::from(a) & mask) == (u32::from(b) & mask)
        }
        (IpAddr::V6(a), IpAddr::V6(b)) => {
            if prefix == 0 {
                return true;
            }
            if prefix > 128 {
                return false;
            }
            let mask = u128::MAX << (128 - prefix);
            (u128::from(a) & mask) == (u128::from(b) & mask)
        }
        _ => false,
    }
}

pub fn is_allowed_overlay_ping_ip(ip: IpAddr, cfg: &OverlayMeshConfig) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            if o[0] == 127 || o[0] == 0 || o[0] >= 224 || (o[0] == 169 && o[1] == 254) {
                return false;
            }
            if (o[0] == 100 && (64..=127).contains(&o[1]))
                || o[0] == 10
                || (o[0] == 172 && (16..=31).contains(&o[1]))
                || (o[0] == 192 && o[1] == 168)
            {
                return true;
            }
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_allowed_overlay_ping_ip(IpAddr::V4(mapped), cfg);
            }
            if v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unicast_link_local()
            {
                return false;
            }
            let seg = v6.segments();
            if seg[0] == 0xfd7a && seg[1] == 0x115c && seg[2] == 0xa1e0 {
                return true;
            }
        }
    }
    cfg.virtual_cidrs
        .iter()
        .chain(cfg.easytier_cidrs.iter())
        .chain(cfg.tailscale_cidrs.iter())
        .any(|c| {
            parse_strict_cidr(c)
                .map(|(net, pfx, _)| ip_in_cidr(ip, net, pfx))
                .unwrap_or(false)
        })
}

#[cfg(windows)]
fn win_icmp_probe_once(ip: IpAddr, timeout_ms: u32) -> Result<u64, String> {
    use std::ffi::c_void;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::NetworkManagement::IpHelper::{
        Icmp6CreateFile, IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMPV6_ECHO_REPLY_LH,
        ICMP_ECHO_REPLY, IP_OPTION_INFORMATION,
    };
    use windows::Win32::Networking::WinSock::{AF_INET6, IN6_ADDR, IN6_ADDR_0, SOCKADDR_IN6};

    struct IcmpHandleGuard(HANDLE);
    impl Drop for IcmpHandleGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = IcmpCloseHandle(self.0);
                }
            }
        }
    }

    const PAYLOAD: &[u8] = b"prismline-ping00";

    match ip {
        IpAddr::V4(v4) => {
            let handle = unsafe { IcmpCreateFile() }
                .map_err(|e| format!("初始化 ICMPv4 句柄失败: {}", e))?;
            let _guard = IcmpHandleGuard(handle);
            let dest_addr = u32::from_ne_bytes(v4.octets());
            let mut reply_buf = [0u64; 32]; // 256 bytes, 8-byte aligned
            let reply_size = std::mem::size_of_val(&reply_buf) as u32;
            let start = Instant::now();
            let ret = unsafe {
                IcmpSendEcho(
                    handle,
                    dest_addr,
                    PAYLOAD.as_ptr() as *const c_void,
                    PAYLOAD.len() as u16,
                    None,
                    reply_buf.as_mut_ptr() as *mut c_void,
                    reply_size,
                    timeout_ms,
                )
            };
            let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
            if ret == 0 {
                return Err(format!("ICMP 探测 {} 超时或不可达", v4));
            }
            let reply = unsafe { &*(reply_buf.as_ptr() as *const ICMP_ECHO_REPLY) };
            if reply.Status != 0 {
                return Err(format!(
                    "ICMP 探测 {} 失败（Status={}）",
                    v4, reply.Status
                ));
            }
            if reply.Address != dest_addr {
                return Err(format!("ICMP 响应来源不匹配（目标 {}）", v4));
            }
            let rtt = if reply.RoundTripTime > 0 {
                reply.RoundTripTime as u64
            } else {
                elapsed_ms.round().max(1.0) as u64
            };
            Ok(rtt)
        }
        IpAddr::V6(v6) => {
            #[link(name = "iphlpapi")]
            extern "system" {
                fn Icmp6SendEcho2(
                    icmphandle: HANDLE,
                    event: HANDLE,
                    apcroutine: *const c_void,
                    apccontext: *const c_void,
                    sourceaddress: *const SOCKADDR_IN6,
                    destinationaddress: *const SOCKADDR_IN6,
                    requestdata: *const c_void,
                    requestsize: u16,
                    requestoptions: *const IP_OPTION_INFORMATION,
                    replybuffer: *mut c_void,
                    replysize: u32,
                    timeout: u32,
                ) -> u32;
            }
            let handle = unsafe { Icmp6CreateFile() }
                .map_err(|e| format!("初始化 ICMPv6 句柄失败: {}", e))?;
            let _guard = IcmpHandleGuard(handle);
            let mut src = SOCKADDR_IN6::default();
            src.sin6_family = AF_INET6;
            let mut dst = SOCKADDR_IN6::default();
            dst.sin6_family = AF_INET6;
            dst.sin6_addr = IN6_ADDR {
                u: IN6_ADDR_0 { Byte: v6.octets() },
            };
            let mut reply_buf = [0u64; 32];
            let reply_size = std::mem::size_of_val(&reply_buf) as u32;
            let start = Instant::now();
            let ret = unsafe {
                Icmp6SendEcho2(
                    handle,
                    HANDLE(std::ptr::null_mut()),
                    std::ptr::null(),
                    std::ptr::null(),
                    &src,
                    &dst,
                    PAYLOAD.as_ptr() as *const c_void,
                    PAYLOAD.len() as u16,
                    std::ptr::null(),
                    reply_buf.as_mut_ptr() as *mut c_void,
                    reply_size,
                    timeout_ms,
                )
            };
            let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
            if ret == 0 {
                return Err(format!("ICMPv6 探测 {} 超时或不可达", v6));
            }
            let reply = unsafe { &*(reply_buf.as_ptr() as *const ICMPV6_ECHO_REPLY_LH) };
            if reply.Status != 0 {
                return Err(format!(
                    "ICMPv6 探测 {} 失败（Status={}）",
                    v6, reply.Status
                ));
            }
            // WinSDK IPExport.h packs _IPV6_ADDRESS_EX with pshpack1.h (sin6_addr at bytes 6..22),
            // whereas windows-0.62.2 omits #[repr(C, packed)] so reply.Address.sin6_addr shifts +2B.
            // Verify source IPv6 bytes directly from the raw packed header.
            let raw_reply = unsafe {
                std::slice::from_raw_parts(reply_buf.as_ptr() as *const u8, 36)
            };
            if raw_reply[6..22] != v6.octets() {
                return Err(format!("ICMPv6 响应来源不匹配（目标 {}）", v6));
            }
            let rtt = if reply.RoundTripTime > 0 {
                reply.RoundTripTime as u64
            } else {
                elapsed_ms.round().max(1.0) as u64
            };
            Ok(rtt)
        }
    }
}

#[cfg(windows)]
fn win_icmp_ping(ip: IpAddr) -> Result<u64, String> {
    let first = win_icmp_probe_once(ip, 1800);
    match first {
        Ok(rtt1) => {
            if rtt1 <= 80 {
                return Ok(rtt1);
            }
            let second = win_icmp_probe_once(ip, 800);
            Ok(match second {
                Ok(rtt2) => rtt1.min(rtt2),
                Err(_) => rtt1,
            })
        }
        Err(err1) => win_icmp_probe_once(ip, 1200).map_err(|err2| {
            if err2.is_empty() {
                err1
            } else {
                err2
            }
        }),
    }
}

#[cfg(not(windows))]
fn win_icmp_ping(ip: IpAddr) -> Result<u64, String> {
    Err(format!("当前平台不支持原生 ICMP 测速（目标 {}）", ip))
}

static OVERLAY_PING_SEM: std::sync::OnceLock<tokio::sync::Semaphore> = std::sync::OnceLock::new();

pub async fn ping_overlay_peer(
    host: &str,
    port: Option<u16>,
    cfg: &OverlayMeshConfig,
) -> Result<u64, String> {
    let raw_trimmed = host.trim();
    let ip_part = if let Some((addr_str, prefix_str)) = raw_trimmed.split_once('/') {
        let stripped = addr_str.trim().trim_start_matches('[').trim_end_matches(']');
        let parsed_ip: IpAddr = stripped
            .parse()
            .map_err(|_| format!("组网测速仅支持 IPv4/IPv6 字面量地址: {}", host))?;
        let max_prefix = match parsed_ip {
            IpAddr::V4(_) => 32u8,
            IpAddr::V6(_) => 128u8,
        };
        let prefix = prefix_str
            .trim()
            .parse::<u8>()
            .map_err(|_| format!("组网测速 CIDR 前缀无效: {}", host))?;
        if prefix > max_prefix {
            return Err(format!("组网测速 CIDR 前缀超出范围: {}", host));
        }
        parsed_ip
    } else {
        let stripped = raw_trimmed.trim_start_matches('[').trim_end_matches(']');
        stripped
            .parse::<IpAddr>()
            .map_err(|_| format!("组网测速仅支持 IPv4/IPv6 字面量地址: {}", host))?
    };
    if !is_allowed_overlay_ping_ip(ip_part, cfg) {
        return Err(format!(
            "安全限制：仅允许探测 CGNAT / RFC1918 / Tailscale ULA 或已配置虚拟网段内的 IP（已拒绝 {}）",
            ip_part
        ));
    }
    let sem = OVERLAY_PING_SEM.get_or_init(|| tokio::sync::Semaphore::new(6));
    let _permit = sem
        .acquire()
        .await
        .map_err(|_| "组网测速并发信号量已关闭".to_string())?;
    match port {
        None | Some(0) => tokio::task::spawn_blocking(move || win_icmp_ping(ip_part))
            .await
            .map_err(|e| format!("ICMP 探测任务异常: {}", e))?,
        Some(p) => {
            let addr = SocketAddr::new(ip_part, p);
            let start = Instant::now();
            match tokio::time::timeout(PING_TIMEOUT, TcpStream::connect(addr)).await {
                Ok(Ok(_stream)) => Ok(start.elapsed().as_millis().max(1) as u64),
                Ok(Err(e)) => Err(format!("连接 {} 失败: {}", addr, e)),
                Err(_) => Err(format!("连接 {} 超时（{}s）", addr, PING_TIMEOUT.as_secs())),
            }
        }
    }
}

fn find_in_path(exe_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(exe_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn discover_bundled_exe(rels: &[&str]) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    for rel in rels {
        let cand = dir.join(rel);
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

pub fn discover_easytier_binary(base: &Path, configured: &str) -> Option<PathBuf> {
    let cfg_trim = configured.trim();
    if !cfg_trim.is_empty() {
        let p = PathBuf::from(cfg_trim);
        return if p.is_file() { Some(p) } else { None };
    }
    let managed = base.join("bin").join("easytier-core.exe");
    if managed.is_file() {
        return Some(managed);
    }
    if let Some(p) = discover_bundled_exe(&[
        r"resources\sidecar\easytier-core.exe",
        r"resources\sidecar\easytier\easytier-core.exe",
        r"bin\easytier-core.exe",
        "easytier-core.exe",
    ]) {
        return Some(p);
    }
    if let Some(p) = find_in_path("easytier-core.exe") {
        return Some(p);
    }
    if let Some(pf) = std::env::var_os("ProgramFiles") {
        let p = PathBuf::from(pf).join("EasyTier").join("easytier-core.exe");
        if p.is_file() {
            return Some(p);
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let p = PathBuf::from(local)
            .join("Programs")
            .join("EasyTier")
            .join("easytier-core.exe");
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub fn discover_tailscale_binary() -> Option<PathBuf> {
    if query_tailscale_service_running() {
        if let Some(pf) = std::env::var_os("ProgramFiles") {
            let candidate = PathBuf::from(pf).join("Tailscale").join("tailscale.exe");
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    if let Some(p) = discover_bundled_exe(&[
        r"resources\sidecar\tailscale.exe",
        r"resources\sidecar\tailscale\tailscale.exe",
        r"bin\tailscale.exe",
        "tailscale.exe",
    ]) {
        return Some(p);
    }
    if let Some(p) = find_in_path("tailscale.exe") {
        return Some(p);
    }
    if let Some(pf) = std::env::var_os("ProgramFiles") {
        let candidate = PathBuf::from(pf).join("Tailscale").join("tailscale.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

pub fn discover_tailscaled_binary() -> Option<PathBuf> {
    if let Some(p) = discover_bundled_exe(&[
        r"resources\sidecar\tailscaled.exe",
        r"resources\sidecar\tailscale\tailscaled.exe",
        r"bin\tailscaled.exe",
        "tailscaled.exe",
    ]) {
        return Some(p);
    }
    if let Some(p) = find_in_path("tailscaled.exe") {
        return Some(p);
    }
    if let Some(pf) = std::env::var_os("ProgramFiles") {
        let candidate = PathBuf::from(pf).join("Tailscale").join("tailscaled.exe");
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn is_external_tailscaled_running() -> bool {
    let mut sys = sysinfo::System::new();
    sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    sys.processes()
        .values()
        .any(|p| p.name().to_string_lossy().eq_ignore_ascii_case("tailscaled.exe"))
}

pub fn run_tailscale_action(action: &str) -> Result<String, String> {
    let clean = action.trim().to_ascii_lowercase();
    if !matches!(clean.as_str(), "up" | "down") {
        return Err("仅支持 Tailscale up 或 down 操作".to_string());
    }
    let Some(bin) = discover_tailscale_binary() else {
        return Err("未在本机检测到 tailscale.exe".to_string());
    };
    if crate::service_ipc::has_reparse_point_in_ancestry(&bin) {
        return Err("拒绝执行包含符号链接或重解析点的 tailscale.exe".to_string());
    }
    let mut cmd = Command::new(&bin);
    cmd.arg(&clean);
    let _ = crate::mihomo::run_command_with_timeout(
        cmd,
        Duration::from_secs(10),
        &format!("tailscale {}", clean),
    )?;
    Ok(if clean == "up" {
        "Tailscale 已启动连接".to_string()
    } else {
        "Tailscale 已断开连接".to_string()
    })
}

fn read_tailscale_status(tailscale_bin: &Path) -> (Option<TailscaleSelfInfo>, Vec<OverlayPeerItem>) {
    let mut cmd = Command::new(tailscale_bin);
    cmd.args(["status", "--json"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let Ok(mut child) = cmd.spawn() else {
        return (None, Vec::new());
    };
    assign_child_to_kill_on_close_job(&child);
    let stdout_pipe = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = stdout_pipe {
            let _ = r.by_ref().take(1024 * 1024).read_to_end(&mut buf);
            let mut sink = [0u8; 4096];
            while r.read(&mut sink).unwrap_or(0) > 0 {}
        }
        buf
    });
    let deadline = Instant::now() + TAILSCALE_STATUS_TIMEOUT;
    let ok = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };
    let bytes = reader.join().unwrap_or_default();
    if !ok || bytes.is_empty() {
        return (None, Vec::new());
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return (None, Vec::new());
    };
    let magic_suffix = val
        .get("MagicDNSSuffix")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let backend_state = val
        .get("BackendState")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let version = val
        .get("Version")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let self_info = val.get("Self").map(|s| TailscaleSelfInfo {
        hostname: s
            .get("HostName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        dns_name: s
            .get("DNSName")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim_end_matches('.')
            .to_string(),
        tailscale_ips: s
            .get("TailscaleIPs")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
            .unwrap_or_default(),
        online: s.get("Online").and_then(|v| v.as_bool()).unwrap_or(false),
        magic_dns_suffix: magic_suffix,
        backend_state,
        version,
        exit_node_status: val
            .get("ExitNodeStatus")
            .and_then(|e| e.get("ID"))
            .and_then(|v| v.as_str())
            .map(String::from),
    });

    let mut out = Vec::new();
    if let Some(peers_map) = val.get("Peer").and_then(|v| v.as_object()) {
        for (id, p) in peers_map.iter().take(64) {
            let hostname = p
                .get("HostName")
                .and_then(|v| v.as_str())
                .unwrap_or("tailscale-peer")
                .to_string();
            let os = p.get("OS").and_then(|v| v.as_str()).unwrap_or("");
            let virtual_ip = p
                .get("TailscaleIPs")
                .and_then(|v| v.as_array())
                .and_then(|arr| arr.first())
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let online = p.get("Online").and_then(|v| v.as_bool()).unwrap_or(false);
            let cur_addr = p.get("CurAddr").and_then(|v| v.as_str()).unwrap_or("");
            let relay_base = if !cur_addr.is_empty() {
                "直连 P2P".to_string()
            } else {
                p.get("Relay")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(|r| format!("DERP {}", r))
                    .unwrap_or_else(|| "直连 P2P".to_string())
            };
            let relay_or_direct = if os.is_empty() {
                relay_base
            } else {
                format!("{} · {}", relay_base, os)
            };
            if !virtual_ip.is_empty() {
                out.push(OverlayPeerItem {
                    id: id.chars().take(24).collect(),
                    hostname,
                    virtual_ip,
                    provider: "tailscale".to_string(),
                    online,
                    relay_or_direct,
                    last_ping_ms: None,
                });
            }
        }
    }
    (self_info, out)
}

pub struct OverlayMeshManager {
    lifecycle_lock: tokio::sync::Mutex<()>,
    stop_gen: std::sync::atomic::AtomicU64,
    child: Mutex<Option<Child>>,
    tailscaled_child: Mutex<Option<Child>>,
    active_spec: Mutex<Option<(PathBuf, Vec<String>)>>,
    last_error: Mutex<Option<String>>,
    pub easytier_runtime: EasyTierRuntimeManager,
}

impl Default for OverlayMeshManager {
    fn default() -> Self {
        Self {
            lifecycle_lock: tokio::sync::Mutex::new(()),
            stop_gen: std::sync::atomic::AtomicU64::new(0),
            child: Mutex::new(None),
            tailscaled_child: Mutex::new(None),
            active_spec: Mutex::new(None),
            last_error: Mutex::new(None),
            easytier_runtime: EasyTierRuntimeManager::default(),
        }
    }
}

impl Drop for OverlayMeshManager {
    fn drop(&mut self) {
        self.stop_mode_a_only();
    }
}

impl OverlayMeshManager {
    fn reap_and_pid(&self) -> (bool, Option<u32>) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(ch) = guard.as_mut() {
                match ch.try_wait() {
                    Ok(None) => return (true, Some(ch.id())),
                    _ => {
                        *guard = None;
                    }
                }
            }
        }
        (false, None)
    }

    fn kill_and_wait_bounded(mut ch: Child, timeout: Duration) {
        let _ = ch.kill();
        let deadline = Instant::now() + timeout;
        loop {
            match ch.try_wait() {
                Ok(Some(_)) | Err(_) => break,
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(50));
                }
                Ok(None) => break,
            }
        }
    }

    fn stop_managed_tailscaled(&self) {
        let taken = self.tailscaled_child.lock().ok().and_then(|mut g| g.take());
        if let Some(ch) = taken {
            Self::kill_and_wait_bounded(ch, Duration::from_secs(3));
        }
    }

    fn ensure_managed_tailscaled(&self, base: &Path) -> Result<(), String> {
        if query_tailscale_service_running() {
            return Ok(());
        }
        if let Ok(mut guard) = self.tailscaled_child.lock() {
            if let Some(ch) = guard.as_mut() {
                if matches!(ch.try_wait(), Ok(None)) {
                    return Ok(());
                }
                *guard = None;
            }
        }
        if is_external_tailscaled_running() {
            return Ok(());
        }
        let Some(daemon_bin) = discover_tailscaled_binary() else {
            return Ok(());
        };
        if crate::service_ipc::has_reparse_point_in_ancestry(&daemon_bin) {
            return Err("拒绝启动包含符号链接或重解析点的 tailscaled.exe".to_string());
        }
        let state_dir = base.join("tailscale");
        fs::create_dir_all(&state_dir)
            .map_err(|e| format!("创建 Tailscale 状态目录失败: {}", e))?;
        let state_file = state_dir.join("tailscaled.state");
        let (wintun_path, _) = detect_easytier_virtual_nic_dlls(base, Some(&daemon_bin));
        let use_userspace = !crate::startup::is_process_elevated() || wintun_path.is_none();

        let mut cmd = Command::new(&daemon_bin);
        cmd.arg(format!("--state={}", state_file.display()));
        if use_userspace {
            cmd.arg("--tun=userspace-networking");
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let child = cmd
            .spawn()
            .map_err(|e| format!("启动内置 tailscaled.exe 失败: {}", e))?;
        assign_child_to_kill_on_close_job(&child);
        if let Ok(mut guard) = self.tailscaled_child.lock() {
            *guard = Some(child);
        }
        let deadline = Instant::now() + Duration::from_millis(3500);
        while Instant::now() < deadline {
            if let Ok(mut guard) = self.tailscaled_child.lock() {
                if let Some(ch) = guard.as_mut() {
                    if let Ok(Some(st)) = ch.try_wait() {
                        *guard = None;
                        return Err(format!("内置 tailscaled.exe 启动后立即退出: {:?}", st.code()));
                    }
                }
            }
            if let Some(cli) = discover_tailscale_binary() {
                let mut probe = Command::new(&cli);
                probe.args(["status", "--json"]).stdout(Stdio::null()).stderr(Stdio::null());
                if crate::mihomo::run_command_with_timeout(
                    probe,
                    Duration::from_millis(600),
                    "probe tailscaled",
                )
                .is_ok()
                {
                    return Ok(());
                }
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        Ok(())
    }

    pub fn run_tailscale_action_managed(&self, base: &Path, action: &str) -> Result<String, String> {
        let clean = action.trim().to_ascii_lowercase();
        if !matches!(clean.as_str(), "up" | "down") {
            return Err("仅支持 Tailscale up 或 down 操作".to_string());
        }
        if clean == "up" {
            let _ = self.ensure_managed_tailscaled(base)?;
        }
        let res = run_tailscale_action(&clean);
        if clean == "down" {
            self.stop_managed_tailscaled();
        }
        res
    }

    pub fn stop_mode_a_only(&self) {
        self.stop_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let taken = self.child.lock().ok().and_then(|mut g| g.take());
        if let Some(ch) = taken {
            Self::kill_and_wait_bounded(ch, Duration::from_secs(5));
        }
        self.stop_managed_tailscaled();
        if let Ok(mut spec) = self.active_spec.lock() {
            *spec = None;
        }
    }

    pub fn detach_all_for_keep_alive(&self) {
        self.stop_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if let Ok(mut guard) = self.child.lock() {
            let _ = guard.take();
        }
        if let Ok(mut guard) = self.tailscaled_child.lock() {
            let _ = guard.take();
        }
        if let Ok(mut spec) = self.active_spec.lock() {
            *spec = None;
        }
        self.easytier_runtime.detach_all_for_keep_alive();
    }

    pub fn stop(&self) {
        self.stop_mode_a_only();
        self.easytier_runtime.stop_all();
    }

    pub async fn reconcile(&self, base: &Path, cfg: &OverlayMeshConfig) -> Result<(), String> {
        let _guard = self.lifecycle_lock.lock().await;
        let should_run = cfg.effective_easytier_coexist_enabled()
            && cfg.mode == "single_tun_userspace"
            && cfg.managed_easytier_enabled;
        if !should_run {
            self.stop_mode_a_only();
            if let Ok(mut e) = self.last_error.lock() {
                *e = None;
            }
            return Ok(());
        }

        // Validate binary and CLI arguments BEFORE stopping an already-running managed child.
        let Some(bin) = discover_easytier_binary(base, &cfg.easytier_binary_path) else {
            let msg = if !cfg.easytier_binary_path.trim().is_empty() {
                format!("指定的 easytier-core.exe 不存在: {}", cfg.easytier_binary_path.trim())
            } else {
                "未找到 easytier-core.exe，请先在配置中指定路径或放置到数据目录 bin/easytier-core.exe".to_string()
            };
            if let Ok(mut e) = self.last_error.lock() {
                *e = Some(msg.clone());
            }
            return Err(msg);
        };
        if crate::service_ipc::has_reparse_point_in_ancestry(&bin) {
            let msg = format!("拒绝启动包含符号链接或重解析点的组网程序: {}", bin.display());
            if let Ok(mut e) = self.last_error.lock() {
                *e = Some(msg.clone());
            }
            return Err(msg);
        }

        let (args, _preview) = build_easytier_cli_args(cfg).map_err(|msg| {
            if let Ok(mut e) = self.last_error.lock() {
                *e = Some(msg.clone());
            }
            msg
        })?;

        let (running, _) = self.reap_and_pid();
        let spec_matches = self
            .active_spec
            .lock()
            .ok()
            .and_then(|s| s.clone())
            .is_some_and(|(cur_bin, cur_args)| cur_bin == bin && cur_args == args);
        if running && spec_matches {
            if let Ok(mut err) = self.last_error.lock() {
                *err = None;
            }
            return Ok(());
        }

        self.stop_mode_a_only();
        let expected_gen = self.stop_gen.load(std::sync::atomic::Ordering::SeqCst);

        let mut cmd = Command::new(&bin);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd.spawn().map_err(|e| {
            let msg = format!("启动托管 easytier-core 失败 ({}): {}", bin.display(), e);
            if let Ok(mut err) = self.last_error.lock() {
                *err = Some(msg.clone());
            }
            msg
        })?;
        assign_child_to_kill_on_close_job(&child);
        tokio::time::sleep(Duration::from_millis(150)).await;
        if let Ok(Some(exit_status)) = child.try_wait() {
            let msg = format!(
                "托管 easytier-core 启动后立即退出（状态码: {}）",
                exit_status
                    .code()
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "未知".to_string())
            );
            if let Ok(mut err) = self.last_error.lock() {
                *err = Some(msg.clone());
            }
            return Err(msg);
        }
        let stale = match self.child.lock() {
            Ok(mut guard) => {
                if self.stop_gen.load(std::sync::atomic::Ordering::SeqCst) != expected_gen {
                    true
                } else {
                    *guard = Some(child);
                    return {
                        if let Ok(mut spec) = self.active_spec.lock() {
                            *spec = Some((bin, args));
                        }
                        if let Ok(mut err) = self.last_error.lock() {
                            *err = None;
                        }
                        Ok(())
                    };
                }
            }
            Err(_) => true,
        };
        if stale {
            Self::kill_and_wait_bounded(child, Duration::from_secs(5));
        }
        Ok(())
    }

    pub fn snapshot(&self, base: &Path) -> OverlayMeshSnapshot {
        let cfg = load_overlay_mesh_config(base);
        let nics = collect_physical_nic_counters();
        let mut detected_easytier_nics = Vec::new();
        let mut detected_tailscale_nics = Vec::new();
        for n in &nics {
            let lower = n.alias.to_ascii_lowercase();
            let desc_lower = n.description.to_ascii_lowercase();
            if lower.starts_with("et_") || lower.contains("easytier") || desc_lower.contains("easytier") {
                detected_easytier_nics.push(n.alias.clone());
            } else if lower.contains("tailscale") || desc_lower.contains("tailscale") {
                detected_tailscale_nics.push(n.alias.clone());
            }
        }

        let mut sys = sysinfo::System::new();
        sys.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
        let mut external_easytier_running = false;
        let mut external_tailscale_running = false;
        let (managed_running, managed_pid) = self.reap_and_pid();
        let managed_et_pids = self.easytier_runtime.managed_pids();
        for (pid, proc_info) in sys.processes() {
            let pname = proc_info.name().to_string_lossy().to_ascii_lowercase();
            if EASYTIER_PROCESSES.iter().any(|k| *k == pname) {
                let raw_pid = pid.as_u32();
                if managed_pid != Some(raw_pid) && !managed_et_pids.contains(&raw_pid) {
                    external_easytier_running = true;
                }
            }
            if TAILSCALE_PROCESSES.iter().any(|k| *k == pname) {
                external_tailscale_running = true;
            }
        }

        let et_bin = discover_easytier_binary(base, &cfg.easytier_binary_path);
        let et_cli_bin = discover_easytier_cli_binary(base, &cfg.easytier_cli_path, et_bin.as_deref());
        let easytier_version = et_bin.as_deref().and_then(read_easytier_version);
        let ts_bin = discover_tailscale_binary();
        let (et_wintun_path, et_packet_present) =
            detect_easytier_virtual_nic_dlls(base, et_bin.as_deref());
        let process_elevated = crate::startup::is_process_elevated();
        let (_, prismline_service_running, _) = crate::service_client::query_scm_service_status();
        let tailscale_service_running = query_tailscale_service_running();
        let virtual_nic_status = OverlayVirtualNicStatus {
            easytier_wintun_present: et_wintun_path.is_some(),
            easytier_wintun_path: et_wintun_path.as_ref().map(|p| p.display().to_string()),
            easytier_packet_dll_present: et_packet_present,
            easytier_adapter_count: detected_easytier_nics.len(),
            easytier_driver_ready: et_wintun_path.is_some()
                && (et_packet_present || !detected_easytier_nics.is_empty()),
            tailscale_installed: ts_bin.is_some(),
            tailscale_bin_path: ts_bin.as_ref().map(|p| p.display().to_string()),
            tailscale_service_running,
            tailscale_adapter_count: detected_tailscale_nics.len(),
            tailscale_driver_ready: ts_bin.is_some()
                && (tailscale_service_running || !detected_tailscale_nics.is_empty()),
            process_elevated,
            prismline_service_running,
        };
        let (tailscale_self, tailscale_peers) = if let Some(ref ts) = ts_bin {
            if external_tailscale_running {
                read_tailscale_status(ts)
            } else {
                (None, Vec::new())
            }
        } else {
            (None, Vec::new())
        };
        let mut peers = tailscale_peers.clone();
        for nic_alias in &detected_easytier_nics {
            peers.push(OverlayPeerItem {
                id: format!("et-nic-{}", nic_alias),
                hostname: format!("EasyTier 适配器 ({})", nic_alias),
                virtual_ip: cfg
                    .easytier_ipv4
                    .split('/')
                    .next()
                    .unwrap_or("")
                    .to_string(),
                provider: "easytier".to_string(),
                online: true,
                relay_or_direct: "外部网卡共存".to_string(),
                last_ping_ms: None,
            });
        }

        let (easytier_instances, easytier_config_server_runtime) = self
            .easytier_runtime
            .collect_instance_runtimes_with_portal(
                et_cli_bin.as_deref(),
                external_easytier_running,
                Some(cfg.easytier_rpc_portal.as_str()),
            );
        let easytier_config_server_running = easytier_config_server_runtime
            .as_ref()
            .is_some_and(|r| r.running);
        let easytier_config_server_pid = easytier_config_server_runtime
            .as_ref()
            .and_then(|r| r.pid);
        let easytier_config_server_rpc_port = easytier_config_server_runtime
            .as_ref()
            .and_then(|r| r.rpc_port);

        let cli_preview = build_easytier_cli_args(&cfg)
            .map(|(_, p)| p)
            .unwrap_or_default();
        let firewall_loopback_command = build_mode_a_firewall_command(cfg.easytier_socks5_port);
        let windows_network_profile = detect_windows_network_profile();
        let last_error = self.last_error.lock().ok().and_then(|g| g.clone());
        let easytier_injected_rules_preview = preview_easytier_yaml_rules(&cfg);
        let tailscale_injected_rules_preview = preview_tailscale_yaml_rules(&cfg);
        let injected_rules_preview = preview_overlay_yaml_rules(&cfg);

        OverlayMeshSnapshot {
            injected_rules_preview,
            easytier_injected_rules_preview,
            tailscale_injected_rules_preview,
            virtual_nic_status,
            config: cfg,
            detected_easytier_nics,
            detected_tailscale_nics,
            external_easytier_running,
            external_tailscale_running,
            detected_easytier_bin: et_bin.map(|p| p.display().to_string()),
            detected_easytier_cli_bin: et_cli_bin.map(|p| p.display().to_string()),
            detected_tailscale_bin: ts_bin.map(|p| p.display().to_string()),
            easytier_version,
            managed_easytier_running: managed_running,
            managed_easytier_pid: managed_pid,
            easytier_instances,
            easytier_config_server_running,
            easytier_config_server_pid,
            easytier_config_server_rpc_port,
            easytier_config_server_runtime,
            tailscale_self,
            tailscale_peers,
            cli_preview,
            socks5_bind_warning: SOCKS5_BIND_WARNING.to_string(),
            windows_network_profile,
            firewall_loopback_command,
            peers,
            last_error,
        }
    }
}

pub fn query_tailscale_service_running() -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows::core::w;
        use windows::Win32::System::Services::{
            CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatus,
            SC_MANAGER_CONNECT, SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_STATUS,
        };
        unsafe {
            let Ok(scm) = OpenSCManagerW(None, None, SC_MANAGER_CONNECT) else {
                return false;
            };
            let svc = OpenServiceW(scm, w!("Tailscale"), SERVICE_QUERY_STATUS);
            let running = if let Ok(h) = svc {
                let mut status = SERVICE_STATUS::default();
                let ok = QueryServiceStatus(h, &mut status).is_ok()
                    && status.dwCurrentState == SERVICE_RUNNING;
                let _ = CloseServiceHandle(h);
                ok
            } else {
                false
            };
            let _ = CloseServiceHandle(scm);
            running
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

pub fn validate_tailscale_msi_filename(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains('\0')
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("Tailscale 安装包文件名非法".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let valid_arch_suffix = lower.ends_with("-amd64.msi") || lower.ends_with("-arm64.msi");
    if !lower.starts_with("tailscale-setup-") || !valid_arch_suffix {
        return Err(format!("拒绝非官方 Tailscale MSI 文件名: {}", trimmed));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return Err("Tailscale MSI 文件名包含非法字符".to_string());
    }
    Ok(trimmed.to_string())
}

fn build_tailscale_client(timeout_secs: u64, proxy_port: Option<u16>) -> Result<reqwest::Client, String> {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 4 {
            return attempt.error("重定向次数过多");
        }
        let u = attempt.url();
        if u.scheme() == "https"
            && matches!(u.host_str(), Some("pkgs.tailscale.com"))
        {
            attempt.follow()
        } else {
            attempt.error("已阻止非 Tailscale 官方 HTTPS 重定向")
        }
    });
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(policy)
        .user_agent("Prismline");
    if let Some(port) = proxy_port {
        if port < 1024 {
            return Err("代理端口无效（需位于 1024 - 65535）".to_string());
        }
        let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{}", port))
            .map_err(|e| format!("配置 Tailscale 下载代理失败: {}", e))?;
        builder = builder.proxy(proxy);
    } else {
        builder = builder.no_proxy();
    }
    builder
        .build()
        .map_err(|e| format!("创建 Tailscale HTTP 客户端失败: {}", e))
}

pub async fn check_tailscale_installer_info(
    proxy_port: Option<u16>,
) -> Result<TailscaleInstallerInfo, String> {
    let client = build_tailscale_client(12, proxy_port)?;
    let resp = client
        .get("https://pkgs.tailscale.com/stable/?mode=json")
        .send()
        .await
        .map_err(|e| format!("查询 Tailscale 官方稳定版失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Tailscale 官方源返回 HTTP {}", resp.status()));
    }
    let body = crate::mihomo::read_capped_response_bytes(
        resp,
        512 * 1024,
        "Tailscale 官方版本元数据",
    )
    .await?;
    let json: serde_json::Value =
        serde_json::from_slice(&body).map_err(|_| "解析 Tailscale 版本 JSON 失败".to_string())?;
    let version = json
        .get("Version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Tailscale 官方响应缺少 Version 字段".to_string())?
        .to_string();
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "amd64"
    };
    let raw_file = json
        .get("MSIs")
        .and_then(|m| m.get(arch))
        .and_then(|v| v.as_str())
        .ok_or_else(|| format!("Tailscale 官方响应缺少 {} MSI 下载项", arch))?;
    let file_name = validate_tailscale_msi_filename(raw_file)?;
    let download_url = format!("https://pkgs.tailscale.com/stable/{}", file_name);
    Ok(TailscaleInstallerInfo {
        version,
        file_name,
        download_url,
        arch: arch.to_string(),
    })
}

fn verify_tailscale_msi_authenticode(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let ps = crate::service_ipc::system32_exe_path(r"WindowsPowerShell\v1.0\powershell.exe");
        let mut cmd = Command::new(ps);
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "$sig = Get-AuthenticodeSignature -LiteralPath $env:PRISMLINE_VERIFY_MSI; if ($sig.Status -ne 'Valid') { Write-Output ('INVALID:' + $sig.Status); exit 2 }; Write-Output $sig.SignerCertificate.Subject",
        ])
        .env("PRISMLINE_VERIFY_MSI", path)
        .creation_flags(CREATE_NO_WINDOW);
        let out = crate::mihomo::run_command_with_timeout(
            cmd,
            Duration::from_secs(20),
            "校验 Tailscale MSI 数字签名",
        )?;
        let subj = out.trim();
        if !subj.to_ascii_lowercase().contains("tailscale") {
            return Err(format!("Tailscale MSI 签名签发者校验未通过: {}", subj));
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("仅 Windows 支持 Tailscale MSI 签名校验".to_string())
    }
}

pub async fn install_tailscale_virtual_nic(
    base: &Path,
    proxy_port: Option<u16>,
) -> Result<String, String> {
    const MAX_MSI_BYTES: u64 = 128 * 1024 * 1024;
    let info = check_tailscale_installer_info(proxy_port).await?;
    let parsed_url = url::Url::parse(&info.download_url)
        .map_err(|_| "Tailscale 下载地址非法".to_string())?;
    if parsed_url.scheme() != "https" || parsed_url.host_str() != Some("pkgs.tailscale.com") {
        return Err("安全策略仅允许从 pkgs.tailscale.com 下载 Tailscale 官方安装包".to_string());
    }

    let dl_dir = base.join("downloads").join("tailscale");
    fs::create_dir_all(&dl_dir).map_err(|e| format!("创建下载缓存目录失败: {}", e))?;
    if crate::service_ipc::has_reparse_point_in_ancestry(&dl_dir) {
        return Err("拒绝使用包含符号链接的下载目录".to_string());
    }
    let msi_path = dl_dir.join(&info.file_name);
    if msi_path.exists() {
        let _ = fs::remove_file(&msi_path);
    }

    let client = build_tailscale_client(180, proxy_port)?;
    let resp = client
        .get(parsed_url)
        .send()
        .await
        .map_err(|e| format!("下载 Tailscale 安装包失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("下载 Tailscale 安装包返回 HTTP {}", resp.status()));
    }
    if let Some(len) = resp.content_length() {
        if len > MAX_MSI_BYTES {
            return Err("Tailscale 安装包体积超出安全上限".to_string());
        }
    }
    let bytes = crate::mihomo::read_capped_response_bytes(
        resp,
        MAX_MSI_BYTES as usize,
        "Tailscale MSI 安装包",
    )
    .await?;
    fs::write(&msi_path, &bytes).map_err(|e| format!("写入 Tailscale 安装包失败: {}", e))?;

    let verify_path = msi_path.clone();
    let sig_res = tokio::task::spawn_blocking(move || verify_tailscale_msi_authenticode(&verify_path))
        .await
        .map_err(|e| format!("调用签名校验失败: {}", e))?;
    if let Err(e) = sig_res {
        let _ = fs::remove_file(&msi_path);
        return Err(e);
    }

    let install_res = if crate::startup::is_process_elevated() {
        let msi_for_run = msi_path.clone();
        tokio::task::spawn_blocking(move || {
            let msiexec = crate::service_ipc::system32_exe_path("msiexec.exe");
            let mut cmd = Command::new(msiexec);
            cmd.arg("/i")
                .arg(&msi_for_run)
                .arg("/passive")
                .arg("/norestart");
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            let status = cmd
                .status()
                .map_err(|e| format!("启动 msiexec 安装 Tailscale 失败: {}", e))?;
            if status.success() || status.code() == Some(3010) {
                Ok(format!(
                    "Tailscale {} ({}) 及虚拟网卡驱动已安装完成{}",
                    info.version,
                    info.arch,
                    if status.code() == Some(3010) { "（建议稍后重启以完全生效）" } else { "" }
                ))
            } else {
                Err(format!(
                    "Tailscale 安装程序返回错误码 {:?}",
                    status.code()
                ))
            }
        })
        .await
        .map_err(|e| format!("等待 Tailscale 安装失败: {}", e))?
    } else {
        #[cfg(target_os = "windows")]
        {
            use std::ffi::OsStr;
            use std::os::windows::ffi::OsStrExt;
            use windows::core::PCWSTR;
            use windows::Win32::UI::Shell::ShellExecuteW;
            use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

            let msiexec = crate::service_ipc::system32_exe_path("msiexec.exe");
            let args = format!("/i \"{}\" /passive /norestart", msi_path.display());
            let verb_w: Vec<u16> = OsStr::new("runas").encode_wide().chain(std::iter::once(0)).collect();
            let file_w: Vec<u16> = msiexec.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
            let args_w: Vec<u16> = OsStr::new(&args).encode_wide().chain(std::iter::once(0)).collect();
            let hinst = unsafe {
                ShellExecuteW(
                    None,
                    PCWSTR(verb_w.as_ptr()),
                    PCWSTR(file_w.as_ptr()),
                    PCWSTR(args_w.as_ptr()),
                    None,
                    SW_SHOWNORMAL,
                )
            };
            if (hinst.0 as isize) <= 32 {
                let _ = fs::remove_file(&msi_path);
                return Err("已取消提权或启动 Tailscale 安装器失败".to_string());
            }
            return Ok(format!(
                "已验证官方签名并弹出系统安装向导：Tailscale {} ({})，完成安装后请点击「刷新探测」",
                info.version, info.arch
            ));
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = fs::remove_file(&msi_path);
            Err("仅 Windows 支持通过 MSI 安装 Tailscale".to_string())
        }
    };
    let _ = fs::remove_file(&msi_path);
    install_res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_builder_uses_port_only_socks5_and_redacts_secret() {
        let cfg = OverlayMeshConfig {
            enabled: true,
            mode: "single_tun_userspace".to_string(),
            easytier_socks5_port: 17902,
            easytier_ipv4: "10.144.144.2".to_string(),
            easytier_network_name: "my-mesh".to_string(),
            easytier_network_secret: "super-secret-value".to_string(),
            easytier_peers: vec!["tcp://public.example.com:11010".to_string()],
            ..Default::default()
        };
        let (args, preview) = build_easytier_cli_args(&cfg).unwrap();
        let socks_idx = args.iter().position(|a| a == "--socks5").unwrap();
        assert_eq!(args[socks_idx + 1], "17902");
        assert!(!args[socks_idx + 1].contains(':'));
        assert!(args.contains(&"--no-tun".to_string()));
        assert!(preview.contains("--network-secret ***"));
        assert!(!preview.contains("super-secret-value"));
    }

    #[test]
    fn validators_block_rule_injection_flag_injection_and_loopback() {
        assert!(parse_strict_cidr("100.64.0.0/10").is_ok());
        assert!(parse_strict_cidr("fd7a:115c:a1e0::/48").is_ok());
        assert!(parse_strict_cidr("10.0.0.0/8,DIRECT\nMATCH,DIRECT").is_err());
        assert!(parse_strict_cidr("127.0.0.0/8").is_err());
        assert!(parse_strict_cidr("0.0.0.0/0").is_err());
        assert!(validate_mesh_domain("+.ts.net").is_ok());
        assert!(validate_mesh_domain("+.ts.net,DIRECT").is_err());

        let mut cfg = OverlayMeshConfig::default();
        cfg.easytier_network_name = "--evil-flag".to_string();
        assert!(validate_overlay_mesh_config(&cfg, &AppSettings::default(), None, None, &[]).is_err());

        cfg.easytier_network_name = "ok".to_string();
        cfg.easytier_peers = vec!["file:///C:/Windows/System32".to_string()];
        assert!(validate_overlay_mesh_config(&cfg, &AppSettings::default(), None, None, &[]).is_err());
    }

    #[test]
    fn peer_ping_guard_allows_mesh_and_blocks_loopback_and_public() {
        let cfg = OverlayMeshConfig::default();
        assert!(is_allowed_overlay_ping_ip("100.64.1.2".parse().unwrap(), &cfg));
        assert!(is_allowed_overlay_ping_ip("10.144.144.5".parse().unwrap(), &cfg));
        assert!(is_allowed_overlay_ping_ip("fd7a:115c:a1e0::1".parse().unwrap(), &cfg));
        assert!(!is_allowed_overlay_ping_ip("fe80::1".parse().unwrap(), &cfg));
        assert!(!is_allowed_overlay_ping_ip("127.0.0.1".parse().unwrap(), &cfg));
        assert!(!is_allowed_overlay_ping_ip("::1".parse().unwrap(), &cfg));
        assert!(!is_allowed_overlay_ping_ip("169.254.169.254".parse().unwrap(), &cfg));
        assert!(!is_allowed_overlay_ping_ip("8.8.8.8".parse().unwrap(), &cfg));

        assert!(is_tailscale_cidr("100.100.100.100/32"));
        assert!(is_tailscale_cidr("100.88.1.2/32"));
        assert!(!is_tailscale_cidr("100.64.0.0/8"));
        assert!(is_tailscale_cidr("fd7a:115c:a1e0::/48"));
        assert!(!is_tailscale_cidr("fd7a::/32"));
        assert!(parse_strict_cidr("fe80::1/64").is_err());
        let mut bad_cli = OverlayMeshConfig::default();
        bad_cli.easytier_network_name = "--inject".to_string();
        assert!(build_easytier_cli_args(&bad_cli).is_err());
        let mut bad_secret = OverlayMeshConfig::default();
        bad_secret.easytier_network_secret = " --evil".to_string();
        assert!(build_easytier_cli_args(&bad_secret).is_err());
    }

    #[test]
    fn firewall_command_sanitizes_port_and_network_profile_is_known_enum() {
        let cmd = build_mode_a_firewall_command(18902);
        assert!(cmd.contains("delete rule"));
        assert!(!cmd.contains(" & "));
        assert!(!cmd.contains(">nul"));
        assert!(cmd.contains("localport=18902"));
        assert!(cmd.contains("protocol=TCP"));
        assert!(cmd.contains("protocol=UDP"));
        assert!(cmd.contains("remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255"));
        assert!(cmd.contains("remoteip=::,::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"));
        assert!(build_mode_a_firewall_command(80).contains(&format!("localport={}", DEFAULT_OVERLAY_SOCKS5_PORT)));
        let profile = detect_windows_network_profile();
        assert!(matches!(profile.as_str(), "public" | "private" | "domain" | "unknown"));
    }

    #[test]
    fn provider_coexist_flags_decouple_easytier_and_tailscale_rules() {
        let et_only = OverlayMeshConfig {
            enabled: false,
            easytier_coexist_enabled: Some(true),
            tailscale_coexist_enabled: Some(false),
            mode: "external_coexist".to_string(),
            easytier_cidrs: vec!["10.144.144.0/24".to_string()],
            easytier_domains: vec!["+.et.net".to_string()],
            tailscale_cidrs: vec!["100.64.0.0/10".to_string()],
            tailscale_domains: vec!["+.ts.net".to_string()],
            ..Default::default()
        };
        let rules_et = preview_overlay_yaml_rules(&et_only);
        assert!(rules_et.iter().any(|r| r.contains("easytier-core.exe")));
        assert!(rules_et.iter().any(|r| r.contains("10.144.144.0/24")));
        assert!(!rules_et.iter().any(|r| r.contains("tailscaled.exe")));
        assert!(!rules_et.iter().any(|r| r.contains("ts.net")));

        let ts_only = OverlayMeshConfig {
            easytier_coexist_enabled: Some(false),
            tailscale_coexist_enabled: Some(true),
            ..et_only
        };
        let rules_ts = preview_overlay_yaml_rules(&ts_only);
        assert!(rules_ts.iter().any(|r| r.contains("tailscaled.exe")));
        assert!(rules_ts.iter().any(|r| r.contains("ts.net")));
        assert!(!rules_ts.iter().any(|r| r.contains("easytier-core.exe")));
        assert!(!rules_ts.iter().any(|r| r.contains("10.144.144.0/24")));
    }

    #[test]
    fn stop_mode_a_only_does_not_clear_easytier_runtime_slots() {
        let mgr = OverlayMeshManager::default();
        assert!(mgr.easytier_runtime.managed_pids().is_empty());
        mgr.stop_mode_a_only();
        assert!(mgr.easytier_runtime.managed_pids().is_empty());
        mgr.stop();
        assert!(mgr.easytier_runtime.managed_pids().is_empty());
    }

    #[test]
    fn icmp_and_tcp_ping_guard_rejects_disallowed_ips_and_strips_cidr() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let cfg = OverlayMeshConfig::default();
        let err_pub = rt.block_on(ping_overlay_peer("8.8.8.8", None, &cfg)).unwrap_err();
        assert!(err_pub.contains("安全限制"));
        let err_loop = rt.block_on(ping_overlay_peer("127.0.0.1", None, &cfg)).unwrap_err();
        assert!(err_loop.contains("安全限制"));
        let err_tcp = rt.block_on(ping_overlay_peer("8.8.8.8", Some(80), &cfg)).unwrap_err();
        assert!(err_tcp.contains("安全限制"));
        let empty_cfg = OverlayMeshConfig {
            virtual_cidrs: vec![],
            easytier_cidrs: vec![],
            tailscale_cidrs: vec![],
            ..Default::default()
        };
        let err_cidr = rt
            .block_on(ping_overlay_peer("198.18.0.1/24", None, &empty_cfg))
            .unwrap_err();
        assert!(err_cidr.contains("安全限制"));
        assert!(!err_cidr.contains("仅支持 IPv4/IPv6 字面量"));
        let err_bad_pfx = rt
            .block_on(ping_overlay_peer("10.144.144.1/99", None, &cfg))
            .unwrap_err();
        assert!(err_bad_pfx.contains("CIDR 前缀"));
        let err_alpha_pfx = rt
            .block_on(ping_overlay_peer("10.144.144.1/bad", None, &cfg))
            .unwrap_err();
        assert!(err_alpha_pfx.contains("CIDR 前缀"));
    }

    #[test]
    fn tailscale_msi_filename_validator_allows_only_official_names() {
        assert_eq!(
            validate_tailscale_msi_filename("tailscale-setup-1.82.0-amd64.msi").unwrap(),
            "tailscale-setup-1.82.0-amd64.msi"
        );
        assert!(validate_tailscale_msi_filename("tailscale-setup-1.82.0-arm64.msi").is_ok());
        assert!(validate_tailscale_msi_filename("../tailscale-setup-1.82.0-amd64.msi").is_err());
        assert!(validate_tailscale_msi_filename("evil-setup-1.0.0-amd64.msi").is_err());
        assert!(validate_tailscale_msi_filename("tailscale-setup-1.0.0.exe").is_err());
        assert!(validate_tailscale_msi_filename("tailscale-setup-1.0.0-amd64.msi;whoami").is_err());
    }
}
