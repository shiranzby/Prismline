use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::Utc;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::mihomo::{
    build_github_client, compare_semver_newer, is_allowed_github_release_url,
    parse_github_release_download_url, read_capped_response_bytes, run_command_with_timeout,
};
use crate::models::{
    EasyTierAclChain, EasyTierAclRule, EasyTierInstanceRuntime,
    EasyTierNetworkProfile, EasyTierNodeDetail, EasyTierPeerRow, EasyTierPortForwardRule,
    EasyTierProxyNetwork, EasyTierReleaseInfo, EasyTierVpnPortalClient,
    EasyTierVpnPortalClientInfo, EasyTierVpnPortalStatus, OverlayMeshConfig,
};
use crate::service_client::query_scm_service_status;
use crate::service_ipc::{
    has_reparse_point_in_ancestry, load_token_file, reject_hardlinks,
    send_pipe_request_with_expected_pid, service_program_data_dir, ServiceRequest,
    DEFAULT_PIPE_NAME, SERVICE_TOKEN_FILE,
};
use crate::startup::assign_child_to_kill_on_close_job;
use crate::storage::atomic_write_str;

pub const EASYTIER_CONFIG_SERVER_ID: &str = "__config_server__";
pub const DEFAULT_EASYTIER_CONFIG_SERVER_HOST: &str = "udp://config-server.easytier.cn:22020";
pub const DEFAULT_EASYTIER_RPC_PORT: u16 = 15888;
const MAX_EVENT_LINES: usize = 500;
const CLI_QUERY_TIMEOUT: Duration = Duration::from_millis(2500);
const MAX_EASYTIER_ZIP_BYTES: u64 = 128 * 1024 * 1024;
const MAX_EASYTIER_UNCOMPRESSED_BYTES: u64 = 192 * 1024 * 1024;
const ALLOWED_ARCHIVE_FILES: &[&str] = &[
    "easytier-core.exe",
    "easytier-cli.exe",
    "wintun.dll",
    "Packet.dll",
];

fn toml_quote(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 2);
    out.push('"');
    for ch in raw.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn toml_str_array(items: &[String]) -> String {
    let quoted: Vec<String> = items
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(toml_quote)
        .collect();
    format!("[{}]", quoted.join(", "))
}

fn is_escaped_quote_bytes(bytes: &[u8], idx: usize) -> bool {
    let mut bs = 0usize;
    let mut j = idx;
    while j > 0 && bytes[j - 1] == b'\\' {
        bs += 1;
        j -= 1;
    }
    bs % 2 == 1
}

fn sanitize_instance_id(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("EasyTier 实例 ID 长度必须为 1–64 字符".to_string());
    }
    if trimmed.eq_ignore_ascii_case(EASYTIER_CONFIG_SERVER_ID)
        || trimmed.eq_ignore_ascii_case("__external__")
    {
        return Err(format!("EasyTier 实例 ID 为内部保留名称: {}", trimmed));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("EasyTier 实例 ID 仅允许字母、数字、'-' 与 '_'".to_string());
    }
    Ok(trimmed.to_string())
}

fn has_bad_cli_chars(raw: &str) -> bool {
    raw.chars()
        .any(|c| matches!(c, '\r' | '\n' | '\0') || c.is_control())
}

pub fn normalize_config_server_url(raw: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.starts_with('-') || has_bad_cli_chars(trimmed) || trimmed.contains(' ') {
        return Err("配置服务器地址不能以 '-' 开头或包含空格/控制字符".to_string());
    }
    if !trimmed.contains("://") {
        if !trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        {
            return Err("仅填写用户名时，只允许字母、数字、'-'、'_' 与 '.'".to_string());
        }
        return Ok(Some(format!(
            "{}/{}",
            DEFAULT_EASYTIER_CONFIG_SERVER_HOST, trimmed
        )));
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| "配置服务器 URL 格式无效".to_string())?;
    if !matches!(parsed.scheme(), "udp" | "tcp" | "ws" | "wss") || parsed.host_str().is_none() {
        return Err("配置服务器仅支持 udp / tcp / ws / wss 协议".to_string());
    }
    Ok(Some(trimmed.to_string()))
}

pub fn ensure_default_easytier_profile(cfg: &mut OverlayMeshConfig) {
    if cfg.easytier_machine_id.trim().is_empty() {
        cfg.easytier_machine_id = Uuid::new_v4().to_string();
    }
    if !cfg.easytier_networks.is_empty() {
        if !cfg
            .easytier_networks
            .iter()
            .any(|n| n.id == cfg.easytier_active_network_id)
        {
            cfg.easytier_active_network_id = cfg.easytier_networks[0].id.clone();
        }
        return;
    }
    let mut prof = EasyTierNetworkProfile::default();
    prof.id = "default-mesh".to_string();
    if !cfg.easytier_network_name.trim().is_empty() {
        prof.network_name = cfg.easytier_network_name.trim().to_string();
        prof.instance_name = prof.network_name.clone();
    }
    if !cfg.easytier_network_secret.trim().is_empty() {
        prof.network_secret = cfg.easytier_network_secret.trim().to_string();
    }
    if !cfg.easytier_ipv4.trim().is_empty() {
        let raw = cfg.easytier_ipv4.trim();
        if let Some((ip, pfx)) = raw.split_once('/') {
            prof.ipv4 = ip.trim().to_string();
            if let Ok(n) = pfx.trim().parse::<u8>() {
                prof.network_length = n.clamp(8, 32);
            }
        } else {
            prof.ipv4 = raw.to_string();
        }
        prof.dhcp = false;
    }
    if !cfg.easytier_peers.is_empty() {
        prof.peers = cfg.easytier_peers.clone();
    }
    cfg.easytier_active_network_id = prof.id.clone();
    cfg.easytier_networks.push(prof);
}

fn validate_ipv4_or_cidr(raw: &str, label: &str) -> Result<(), String> {
    let t = raw.trim();
    if t.is_empty() {
        return Ok(());
    }
    let (ip_part, pfx_opt) = t.split_once('/').map(|(a, b)| (a, Some(b))).unwrap_or((t, None));
    ip_part
        .parse::<std::net::Ipv4Addr>()
        .map_err(|_| format!("{} IPv4 格式无效: {}", label, t))?;
    if let Some(p) = pfx_opt {
        let n: u8 = p
            .parse()
            .map_err(|_| format!("{} 掩码长度无效: {}", label, t))?;
        if !(8..=32).contains(&n) {
            return Err(format!("{} 掩码需位于 8–32 之间: {}", label, t));
        }
    }
    Ok(())
}

pub fn render_easytier_toml(profile: &EasyTierNetworkProfile) -> Result<String, String> {
    if let Some(ref raw) = profile.raw_toml_override {
        if !raw.trim().is_empty() {
            if raw.contains('\0') {
                return Err("自定义 TOML 包含非法空字节".to_string());
            }
            return Ok(raw.clone());
        }
    }

    let mut norm = profile.clone();
    norm.normalize();
    if !norm.dhcp && !norm.ipv4.is_empty() {
        validate_ipv4_or_cidr(&norm.ipv4, "虚拟 IPv4")?;
    }

    let mut lines: Vec<String> = Vec::new();
    lines.push(format!("instance_name = {}", toml_quote(&norm.instance_name)));
    lines.push(format!("instance_id = {}", toml_quote(&norm.id)));
    if !norm.hostname.is_empty() {
        lines.push(format!("hostname = {}", toml_quote(&norm.hostname)));
    }
    if norm.dhcp {
        lines.push("dhcp = true".to_string());
    } else if !norm.ipv4.is_empty() {
        let ip_clean = norm.ipv4.split('/').next().unwrap_or(&norm.ipv4).trim();
        lines.push(format!(
            "ipv4 = {}",
            toml_quote(&format!("{}/{}", ip_clean, norm.network_length))
        ));
        lines.push("dhcp = false".to_string());
    }
    if !norm.ipv6.is_empty() {
        lines.push(format!("ipv6 = {}", toml_quote(&norm.ipv6)));
    }
    if !norm.listeners.is_empty() {
        lines.push(format!("listeners = {}", toml_str_array(&norm.listeners)));
    }
    if !norm.mapped_listeners.is_empty() {
        lines.push(format!(
            "mapped_listeners = {}",
            toml_str_array(&norm.mapped_listeners)
        ));
    }
    if !norm.exit_nodes.is_empty() {
        lines.push(format!("exit_nodes = {}", toml_str_array(&norm.exit_nodes)));
    }
    if !norm.routes.is_empty() {
        lines.push(format!("routes = {}", toml_str_array(&norm.routes)));
    }
    if !norm.socks5_proxy.is_empty() {
        lines.push(format!("socks5_proxy = {}", toml_quote(&norm.socks5_proxy)));
    }
    let rpc_port = if norm.rpc_portal_port >= 1024 {
        norm.rpc_portal_port
    } else {
        DEFAULT_EASYTIER_RPC_PORT
    };
    lines.push(format!(
        "rpc_portal = {}",
        toml_quote(&format!("127.0.0.1:{}", rpc_port))
    ));
    if !norm.tcp_whitelist.is_empty() {
        lines.push(format!(
            "tcp_whitelist = {}",
            toml_str_array(&norm.tcp_whitelist)
        ));
    }
    if !norm.udp_whitelist.is_empty() {
        lines.push(format!(
            "udp_whitelist = {}",
            toml_str_array(&norm.udp_whitelist)
        ));
    }
    if !norm.stun_servers.is_empty() {
        lines.push(format!(
            "stun_servers = {}",
            toml_str_array(&norm.stun_servers)
        ));
    }

    lines.push(String::new());
    lines.push("[network_identity]".to_string());
    lines.push(format!("network_name = {}", toml_quote(&norm.network_name)));
    if !norm.network_secret.is_empty() {
        lines.push(format!(
            "network_secret = {}",
            toml_quote(&norm.network_secret)
        ));
    }

    for peer in &norm.peers {
        lines.push(String::new());
        lines.push("[[peer]]".to_string());
        lines.push(format!("uri = {}", toml_quote(peer)));
    }

    for pn in &norm.proxy_networks {
        if pn.cidr.trim().is_empty() {
            continue;
        }
        lines.push(String::new());
        lines.push("[[proxy_network]]".to_string());
        lines.push(format!("cidr = {}", toml_quote(pn.cidr.trim())));
        if let Some(ref mapped) = pn.mapped_cidr {
            if !mapped.trim().is_empty() {
                lines.push(format!("mapped_cidr = {}", toml_quote(mapped.trim())));
            }
        }
        if !pn.allow.is_empty() {
            lines.push(format!("allow = {}", toml_str_array(&pn.allow)));
        }
    }

    for pf in &norm.port_forwards {
        if pf.bind_addr.is_empty() || pf.dst_addr.is_empty() {
            continue;
        }
        lines.push(String::new());
        lines.push("[[port_forward]]".to_string());
        lines.push(format!("proto = {}", toml_quote(&pf.proto)));
        lines.push(format!("bind_addr = {}", toml_quote(&pf.bind_addr)));
        lines.push(format!("dst_addr = {}", toml_quote(&pf.dst_addr)));
        if !pf.comment.is_empty() {
            lines.push(format!("comment = {}", toml_quote(&pf.comment)));
        }
    }

    if norm.vpn_portal.enabled {
        lines.push(String::new());
        lines.push("[vpn_portal_config]".to_string());
        lines.push("enabled = true".to_string());
        lines.push(format!(
            "wireguard_listen = {}",
            toml_quote(if norm.vpn_portal.wireguard_listen.is_empty() {
                "0.0.0.0:22022"
            } else {
                &norm.vpn_portal.wireguard_listen
            })
        ));
        if !norm.vpn_portal.wireguard_private_key.is_empty() {
            lines.push(format!(
                "wireguard_private_key = {}",
                toml_quote(&norm.vpn_portal.wireguard_private_key)
            ));
        }
        for c in &norm.vpn_portal.clients {
            if c.name.trim().is_empty() || c.virtual_ip.trim().is_empty() {
                continue;
            }
            lines.push(String::new());
            lines.push("[[vpn_portal_config.clients]]".to_string());
            lines.push(format!("name = {}", toml_quote(c.name.trim())));
            lines.push(format!("virtual_ip = {}", toml_quote(c.virtual_ip.trim())));
            if !c.groups.is_empty() {
                lines.push(format!("groups = {}", toml_str_array(&c.groups)));
            }
        }
    }

    let f = &norm.flags;
    lines.push(String::new());
    lines.push("[flags]".to_string());
    lines.push(format!(
        "default_protocol = {}",
        toml_quote(&f.default_protocol)
    ));
    if !f.dev_name.trim().is_empty() {
        lines.push(format!("dev_name = {}", toml_quote(f.dev_name.trim())));
    }
    lines.push(format!("mtu = {}", f.mtu));
    lines.push(format!("enable_encryption = {}", f.enable_encryption));
    lines.push(format!(
        "encryption_algorithm = {}",
        toml_quote(&f.encryption_algorithm)
    ));
    lines.push(format!("enable_ipv6 = {}", f.enable_ipv6));
    lines.push(format!("latency_first = {}", f.latency_first));
    lines.push(format!("enable_exit_node = {}", f.enable_exit_node));
    lines.push(format!("no_tun = {}", f.no_tun));
    lines.push(format!("use_smoltcp = {}", f.use_smoltcp));
    lines.push(format!(
        "relay_network_whitelist = {}",
        toml_quote(&f.relay_network_whitelist)
    ));
    lines.push(format!("disable_p2p = {}", f.disable_p2p));
    lines.push(format!("p2p_only = {}", f.p2p_only));
    lines.push(format!("relay_all_peer_rpc = {}", f.relay_all_peer_rpc));
    lines.push(format!(
        "disable_udp_hole_punching = {}",
        f.disable_udp_hole_punching
    ));
    lines.push(format!(
        "disable_tcp_hole_punching = {}",
        f.disable_tcp_hole_punching
    ));
    lines.push(format!(
        "disable_sym_hole_punching = {}",
        f.disable_sym_hole_punching
    ));
    lines.push(format!("multi_thread = {}", f.multi_thread));
    lines.push(format!("multi_thread_count = {}", f.multi_thread_count));
    lines.push(format!(
        "data_compress_algo = {}",
        toml_quote(&f.data_compress_algo)
    ));
    lines.push(format!("bind_device = {}", f.bind_device));
    lines.push(format!("enable_kcp_proxy = {}", f.enable_kcp_proxy));
    lines.push(format!("disable_kcp_input = {}", f.disable_kcp_input));
    lines.push(format!("disable_relay_kcp = {}", f.disable_relay_kcp));
    lines.push(format!("enable_quic_proxy = {}", f.enable_quic_proxy));
    lines.push(format!("disable_quic_input = {}", f.disable_quic_input));
    lines.push(format!("disable_relay_quic = {}", f.disable_relay_quic));
    lines.push(format!(
        "proxy_forward_by_system = {}",
        f.proxy_forward_by_system
    ));
    lines.push(format!("accept_dns = {}", f.accept_dns));
    lines.push(format!("private_mode = {}", f.private_mode));
    lines.push(format!("disable_upnp = {}", f.disable_upnp));
    lines.push(format!("disable_relay_data = {}", f.disable_relay_data));
    lines.push(format!(
        "enable_udp_broadcast_relay = {}",
        f.enable_udp_broadcast_relay
    ));
    lines.push(format!("enable_udp_fec = {}", f.enable_udp_fec));
    if f.instance_recv_bps_limit > 0 {
        lines.push(format!(
            "instance_recv_bps_limit = {}",
            f.instance_recv_bps_limit
        ));
    }

    if norm.acl.enabled
        && (!norm.acl.group_declares.is_empty()
            || !norm.acl.group_members.is_empty()
            || !norm.acl.chains.is_empty())
    {
        lines.push(String::new());
        lines.push("[acl.acl_v1]".to_string());
        if !norm.acl.group_declares.is_empty() || !norm.acl.group_members.is_empty() {
            lines.push("[acl.acl_v1.group]".to_string());
            if !norm.acl.group_declares.is_empty() {
                lines.push(format!(
                    "declares = {}",
                    toml_str_array(&norm.acl.group_declares)
                ));
            }
            if !norm.acl.group_members.is_empty() {
                lines.push(format!(
                    "members = {}",
                    toml_str_array(&norm.acl.group_members)
                ));
            }
        }
        for ch in &norm.acl.chains {
            let ctype = match ch.chain_type.as_str() {
                "outbound" => 2,
                "forward" => 3,
                _ => 1,
            };
            lines.push(String::new());
            lines.push("[[acl.acl_v1.chains]]".to_string());
            lines.push(format!("name = {}", toml_quote(&ch.name)));
            lines.push(format!("chain_type = {}", ctype));
            lines.push(format!("enabled = {}", ch.enabled));
            lines.push(format!(
                "default_action = {}",
                if ch.default_allow { 1 } else { 2 }
            ));
            for rule in &ch.rules {
                let proto = match rule.protocol.trim().to_ascii_lowercase().as_str() {
                    "tcp" => 1,
                    "udp" => 2,
                    "icmp" => 3,
                    _ => 0,
                };
                lines.push(String::new());
                lines.push("[[acl.acl_v1.chains.rules]]".to_string());
                if !rule.name.is_empty() {
                    lines.push(format!("name = {}", toml_quote(&rule.name)));
                }
                if !rule.description.is_empty() {
                    lines.push(format!("description = {}", toml_quote(&rule.description)));
                }
                lines.push(format!("priority = {}", rule.priority));
                lines.push(format!("action = {}", if rule.allow { 1 } else { 2 }));
                lines.push(format!("protocol = {}", proto));
                lines.push(format!("stateful = {}", rule.stateful));
                if !rule.ports.is_empty() {
                    lines.push(format!("ports = {}", toml_str_array(&rule.ports)));
                }
                if !rule.source_ips.is_empty() {
                    lines.push(format!(
                        "source_ips = {}",
                        toml_str_array(&rule.source_ips)
                    ));
                }
                if !rule.destination_ips.is_empty() {
                    lines.push(format!(
                        "destination_ips = {}",
                        toml_str_array(&rule.destination_ips)
                    ));
                }
                if !rule.source_groups.is_empty() {
                    lines.push(format!(
                        "source_groups = {}",
                        toml_str_array(&rule.source_groups)
                    ));
                }
                if !rule.destination_groups.is_empty() {
                    lines.push(format!(
                        "destination_groups = {}",
                        toml_str_array(&rule.destination_groups)
                    ));
                }
            }
        }
    }

    lines.push(String::new());
    Ok(lines.join("\n"))
}

fn strip_toml_comment(line: &str) -> &str {
    let mut in_single = false;
    let mut in_double = false;
    let bytes = line.as_bytes();
    for i in 0..bytes.len() {
        match bytes[i] {
            b'\'' if !in_double => in_single = !in_single,
            b'"' if !in_single && !is_escaped_quote_bytes(bytes, i) => in_double = !in_double,
            b'#' if !in_single && !in_double => return &line[..i],
            _ => {}
        }
    }
    line
}

fn unquote_toml_str(raw: &str) -> String {
    let t = raw.trim();
    if let Some(inner) = t.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        let mut out = String::with_capacity(inner.len());
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some('"') => out.push('"'),
                    Some('\\') => out.push('\\'),
                    Some(x) => out.push(x),
                    None => break,
                }
            } else {
                out.push(c);
            }
        }
        out
    } else if let Some(inner) = t.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        inner.to_string()
    } else {
        t.to_string()
    }
}

fn parse_toml_string_array(raw: &str) -> Vec<String> {
    let t = raw.trim();
    let Some(inner) = t.strip_prefix('[').and_then(|s| s.strip_suffix(']')) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut bs_run = 0usize;
    for ch in inner.chars() {
        match ch {
            '\'' if !in_double => {
                in_single = !in_single;
                cur.push(ch);
            }
            '"' if !in_single && bs_run % 2 == 0 => {
                in_double = !in_double;
                cur.push(ch);
            }
            ',' if !in_single && !in_double => {
                let s = unquote_toml_str(&cur);
                if !s.trim().is_empty() {
                    out.push(s.trim().to_string());
                }
                cur.clear();
            }
            _ => cur.push(ch),
        }
        bs_run = if ch == '\\' { bs_run + 1 } else { 0 };
    }
    let tail = unquote_toml_str(&cur);
    if !tail.trim().is_empty() {
        out.push(tail.trim().to_string());
    }
    out
}

pub fn parse_easytier_toml_to_profile(
    toml_text: &str,
    base: Option<&EasyTierNetworkProfile>,
) -> Result<EasyTierNetworkProfile, String> {
    if toml_text.trim().is_empty() {
        return Err("TOML 配置内容为空".to_string());
    }
    if toml_text.contains('\0') {
        return Err("TOML 包含非法空字节".to_string());
    }
    let mut prof = base.cloned().unwrap_or_default();
    prof.peers.clear();
    prof.proxy_networks.clear();
    prof.port_forwards.clear();
    prof.vpn_portal.clients.clear();
    prof.acl.chains.clear();

    // Join multi-line arrays `[...]` simply before parsing.
    let mut merged_lines: Vec<String> = Vec::new();
    let mut acc = String::new();
    let mut bracket_depth: i32 = 0;
    for raw_line in toml_text.lines() {
        let clean = strip_toml_comment(raw_line).trim();
        if clean.is_empty() {
            continue;
        }
        if bracket_depth > 0 {
            acc.push(' ');
            acc.push_str(clean);
        } else {
            acc = clean.to_string();
        }
        let mut in_s = false;
        let mut in_d = false;
        let mut bs_run = 0usize;
        for ch in clean.chars() {
            match ch {
                '\'' if !in_d => in_s = !in_s,
                '"' if !in_s && bs_run % 2 == 0 => in_d = !in_d,
                '[' if !in_s && !in_d => bracket_depth += 1,
                ']' if !in_s && !in_d => bracket_depth -= 1,
                _ => {}
            }
            bs_run = if ch == '\\' { bs_run + 1 } else { 0 };
        }
        if bracket_depth <= 0 {
            bracket_depth = 0;
            merged_lines.push(std::mem::take(&mut acc));
        }
    }
    if !acc.is_empty() {
        merged_lines.push(acc);
    }

    let mut section = String::new();
    for line in merged_lines {
        if line.starts_with("[[") && line.ends_with("]]") {
            section = line[2..line.len() - 2].trim().to_string();
            match section.as_str() {
                "peer" => {}
                "proxy_network" => prof.proxy_networks.push(EasyTierProxyNetwork {
                    cidr: String::new(),
                    mapped_cidr: None,
                    allow: Vec::new(),
                }),
                "port_forward" => prof.port_forwards.push(EasyTierPortForwardRule {
                    proto: "tcp".to_string(),
                    bind_addr: String::new(),
                    dst_addr: String::new(),
                    comment: String::new(),
                }),
                "vpn_portal_config.clients" => prof.vpn_portal.clients.push(EasyTierVpnPortalClient {
                    name: String::new(),
                    virtual_ip: String::new(),
                    groups: Vec::new(),
                }),
                "acl.acl_v1.chains" => {
                    prof.acl.enabled = true;
                    prof.acl.chains.push(EasyTierAclChain {
                        name: String::new(),
                        chain_type: "inbound".to_string(),
                        enabled: true,
                        default_allow: true,
                        rules: Vec::new(),
                    });
                }
                "acl.acl_v1.chains.rules" => {
                    if let Some(ch) = prof.acl.chains.last_mut() {
                        ch.rules.push(EasyTierAclRule {
                            name: String::new(),
                            description: String::new(),
                            priority: 0,
                            allow: true,
                            protocol: "any".to_string(),
                            ports: Vec::new(),
                            source_ips: Vec::new(),
                            destination_ips: Vec::new(),
                            source_groups: Vec::new(),
                            destination_groups: Vec::new(),
                            stateful: true,
                        });
                    }
                }
                _ => {}
            }
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].trim().to_string();
            if section == "vpn_portal_config" {
                prof.vpn_portal.enabled = true;
            } else if section.starts_with("acl.acl_v1") {
                prof.acl.enabled = true;
            }
            continue;
        }
        let Some((k_raw, v_raw)) = line.split_once('=') else {
            continue;
        };
        let key = k_raw.trim();
        let val = v_raw.trim();
        let sv = unquote_toml_str(val);
        let bv = val.eq_ignore_ascii_case("true");

        match section.as_str() {
            "" => match key {
                "instance_name" => prof.instance_name = sv,
                "instance_id" => {
                    if !sv.is_empty() {
                        prof.id = sv;
                    }
                }
                "hostname" => prof.hostname = sv,
                "dhcp" => prof.dhcp = bv,
                "ipv4" => {
                    if let Some((ip, pfx)) = sv.split_once('/') {
                        prof.ipv4 = ip.trim().to_string();
                        if let Ok(n) = pfx.trim().parse::<u8>() {
                            prof.network_length = n.clamp(8, 32);
                        }
                    } else {
                        prof.ipv4 = sv;
                    }
                    prof.dhcp = false;
                }
                "ipv6" => prof.ipv6 = sv,
                "listeners" => prof.listeners = parse_toml_string_array(val),
                "mapped_listeners" => prof.mapped_listeners = parse_toml_string_array(val),
                "exit_nodes" => prof.exit_nodes = parse_toml_string_array(val),
                "routes" => prof.routes = parse_toml_string_array(val),
                "socks5_proxy" => prof.socks5_proxy = sv,
                "tcp_whitelist" => prof.tcp_whitelist = parse_toml_string_array(val),
                "udp_whitelist" => prof.udp_whitelist = parse_toml_string_array(val),
                "stun_servers" => prof.stun_servers = parse_toml_string_array(val),
                "rpc_portal" => {
                    if let Some((_, p)) = sv.rsplit_once(':') {
                        if let Ok(port) = p.parse::<u16>() {
                            prof.rpc_portal_port = port;
                        }
                    }
                }
                _ => {}
            },
            "network_identity" => match key {
                "network_name" => prof.network_name = sv,
                "network_secret" => prof.network_secret = sv,
                _ => {}
            },
            "peer" => {
                if key == "uri" && !sv.is_empty() {
                    prof.peers.push(sv);
                }
            }
            "proxy_network" => {
                if let Some(pn) = prof.proxy_networks.last_mut() {
                    match key {
                        "cidr" => pn.cidr = sv,
                        "mapped_cidr" => pn.mapped_cidr = Some(sv).filter(|s| !s.is_empty()),
                        "allow" => pn.allow = parse_toml_string_array(val),
                        _ => {}
                    }
                }
            }
            "port_forward" => {
                if let Some(pf) = prof.port_forwards.last_mut() {
                    match key {
                        "proto" | "protocol" => pf.proto = sv,
                        "bind_addr" => pf.bind_addr = sv,
                        "dst_addr" | "to_addr" => pf.dst_addr = sv,
                        "comment" => pf.comment = sv,
                        _ => {}
                    }
                }
            }
            "vpn_portal_config" => match key {
                "enabled" => prof.vpn_portal.enabled = bv,
                "wireguard_listen" => prof.vpn_portal.wireguard_listen = sv,
                "wireguard_private_key" => prof.vpn_portal.wireguard_private_key = sv,
                _ => {}
            },
            "vpn_portal_config.clients" => {
                if let Some(c) = prof.vpn_portal.clients.last_mut() {
                    match key {
                        "name" => c.name = sv,
                        "virtual_ip" => c.virtual_ip = sv,
                        "groups" => c.groups = parse_toml_string_array(val),
                        _ => {}
                    }
                }
            }
            "acl.acl_v1.group" => match key {
                "declares" => prof.acl.group_declares = parse_toml_string_array(val),
                "members" => prof.acl.group_members = parse_toml_string_array(val),
                _ => {}
            },
            "acl.acl_v1.chains" => {
                if let Some(ch) = prof.acl.chains.last_mut() {
                    match key {
                        "name" => ch.name = sv,
                        "chain_type" => {
                            ch.chain_type = match val {
                                "2" => "outbound".to_string(),
                                "3" => "forward".to_string(),
                                _ => "inbound".to_string(),
                            };
                        }
                        "enabled" => ch.enabled = bv,
                        "default_action" => ch.default_allow = val != "2",
                        _ => {}
                    }
                }
            }
            "acl.acl_v1.chains.rules" => {
                if let Some(rule) = prof.acl.chains.last_mut().and_then(|c| c.rules.last_mut()) {
                    match key {
                        "name" => rule.name = sv,
                        "description" => rule.description = sv,
                        "priority" => rule.priority = val.parse::<i32>().unwrap_or(0),
                        "action" => rule.allow = val != "2",
                        "protocol" => {
                            rule.protocol = match val {
                                "1" => "tcp".to_string(),
                                "2" => "udp".to_string(),
                                "3" => "icmp".to_string(),
                                _ => "any".to_string(),
                            };
                        }
                        "stateful" => rule.stateful = bv,
                        "ports" => rule.ports = parse_toml_string_array(val),
                        "source_ips" => rule.source_ips = parse_toml_string_array(val),
                        "destination_ips" => rule.destination_ips = parse_toml_string_array(val),
                        "source_groups" => rule.source_groups = parse_toml_string_array(val),
                        "destination_groups" => {
                            rule.destination_groups = parse_toml_string_array(val)
                        }
                        _ => {}
                    }
                }
            }
            "flags" => match key {
                "default_protocol" => prof.flags.default_protocol = sv,
                "dev_name" => prof.flags.dev_name = sv,
                "mtu" => {
                    if let Ok(n) = val.parse::<u32>() {
                        prof.flags.mtu = n;
                    }
                }
                "enable_encryption" => prof.flags.enable_encryption = bv,
                "encryption_algorithm" => prof.flags.encryption_algorithm = sv,
                "enable_ipv6" => prof.flags.enable_ipv6 = bv,
                "latency_first" => prof.flags.latency_first = bv,
                "enable_exit_node" => prof.flags.enable_exit_node = bv,
                "no_tun" => prof.flags.no_tun = bv,
                "use_smoltcp" => prof.flags.use_smoltcp = bv,
                "relay_network_whitelist" => prof.flags.relay_network_whitelist = sv,
                "disable_p2p" => prof.flags.disable_p2p = bv,
                "p2p_only" => prof.flags.p2p_only = bv,
                "relay_all_peer_rpc" => prof.flags.relay_all_peer_rpc = bv,
                "disable_udp_hole_punching" => prof.flags.disable_udp_hole_punching = bv,
                "disable_tcp_hole_punching" => prof.flags.disable_tcp_hole_punching = bv,
                "disable_sym_hole_punching" => prof.flags.disable_sym_hole_punching = bv,
                "multi_thread" => prof.flags.multi_thread = bv,
                "multi_thread_count" => {
                    if let Ok(n) = val.parse::<u32>() {
                        prof.flags.multi_thread_count = n;
                    }
                }
                "data_compress_algo" => prof.flags.data_compress_algo = sv,
                "bind_device" => prof.flags.bind_device = bv,
                "enable_kcp_proxy" => prof.flags.enable_kcp_proxy = bv,
                "disable_kcp_input" => prof.flags.disable_kcp_input = bv,
                "disable_relay_kcp" => prof.flags.disable_relay_kcp = bv,
                "enable_quic_proxy" => prof.flags.enable_quic_proxy = bv,
                "disable_quic_input" => prof.flags.disable_quic_input = bv,
                "disable_relay_quic" => prof.flags.disable_relay_quic = bv,
                "proxy_forward_by_system" => prof.flags.proxy_forward_by_system = bv,
                "accept_dns" => prof.flags.accept_dns = bv,
                "private_mode" => prof.flags.private_mode = bv,
                "disable_upnp" => prof.flags.disable_upnp = bv,
                "disable_relay_data" => prof.flags.disable_relay_data = bv,
                "enable_udp_broadcast_relay" => prof.flags.enable_udp_broadcast_relay = bv,
                "enable_udp_fec" => prof.flags.enable_udp_fec = bv,
                "instance_recv_bps_limit" => {
                    if let Ok(n) = val.parse::<u64>() {
                        prof.flags.instance_recv_bps_limit = n;
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }

    prof.raw_toml_override = None;
    prof.normalize();
    Ok(prof)
}

pub fn parse_easytier_cli_to_profile(
    cli_text: &str,
    base: Option<&EasyTierNetworkProfile>,
) -> Result<EasyTierNetworkProfile, String> {
    let mut prof = base.cloned().unwrap_or_default();
    let tokens: Vec<String> = cli_text
        .split_whitespace()
        .map(|s| s.trim_matches(|c| c == '"' || c == '\'').to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if tokens.is_empty() {
        return Err("命令行文本为空".to_string());
    }
    let mut i = 0;
    let mut saw_peers = false;
    let mut saw_listeners = false;
    while i < tokens.len() {
        let tok = tokens[i].as_str();
        let next = |idx: usize| -> Option<String> { tokens.get(idx + 1).cloned() };
        match tok {
            "-i" | "--ipv4" => {
                if let Some(v) = next(i) {
                    if let Some((ip, pfx)) = v.split_once('/') {
                        prof.ipv4 = ip.to_string();
                        prof.network_length = pfx.parse::<u8>().unwrap_or(24).clamp(8, 32);
                    } else {
                        prof.ipv4 = v;
                    }
                    prof.dhcp = false;
                    i += 1;
                }
            }
            "-d" | "--dhcp" => prof.dhcp = true,
            "--network-name" => {
                if let Some(v) = next(i) {
                    prof.network_name = v.clone();
                    prof.instance_name = v;
                    i += 1;
                }
            }
            "--network-secret" => {
                if let Some(v) = next(i) {
                    prof.network_secret = v;
                    i += 1;
                }
            }
            "--hostname" => {
                if let Some(v) = next(i) {
                    prof.hostname = v;
                    i += 1;
                }
            }
            "-p" | "--peers" => {
                if let Some(v) = next(i) {
                    if !saw_peers {
                        prof.peers.clear();
                        saw_peers = true;
                    }
                    prof.peers.push(v);
                    i += 1;
                }
            }
            "-l" | "--listeners" => {
                if let Some(v) = next(i) {
                    if !saw_listeners {
                        prof.listeners.clear();
                        saw_listeners = true;
                    }
                    prof.listeners.push(v);
                    i += 1;
                }
            }
            "-n" | "--proxy-networks" => {
                if let Some(v) = next(i) {
                    prof.proxy_networks.push(EasyTierProxyNetwork {
                        cidr: v,
                        mapped_cidr: None,
                        allow: Vec::new(),
                    });
                    i += 1;
                }
            }
            "--default-protocol" => {
                if let Some(v) = next(i) {
                    prof.flags.default_protocol = v;
                    i += 1;
                }
            }
            "--dev-name" => {
                if let Some(v) = next(i) {
                    prof.flags.dev_name = v;
                    i += 1;
                }
            }
            "--mtu" => {
                if let Some(v) = next(i) {
                    if let Ok(n) = v.parse::<u32>() {
                        prof.flags.mtu = n;
                    }
                    i += 1;
                }
            }
            "--relay-network-whitelist" => {
                if let Some(v) = next(i) {
                    prof.flags.relay_network_whitelist = v;
                    i += 1;
                }
            }
            "--multi-thread-count" => {
                if let Some(v) = next(i) {
                    if let Ok(n) = v.parse::<u32>() {
                        prof.flags.multi_thread_count = n;
                    }
                    i += 1;
                }
            }
            "--socks5" => {
                if let Some(v) = next(i) {
                    prof.socks5_proxy = if v.contains("://") {
                        v
                    } else {
                        format!("socks5://127.0.0.1:{}", v)
                    };
                    i += 1;
                }
            }
            "--port-forward" => {
                if let Some(v) = next(i) {
                    // Format: proto://bind_addr/dst_addr
                    if let Some((proto, rest)) = v.split_once("://") {
                        if let Some((bind_addr, dst_addr)) = rest.split_once('/') {
                            prof.port_forwards.push(EasyTierPortForwardRule {
                                proto: proto.to_string(),
                                bind_addr: bind_addr.to_string(),
                                dst_addr: dst_addr.to_string(),
                                comment: String::new(),
                            });
                        }
                    }
                    i += 1;
                }
            }
            "--no-tun" => prof.flags.no_tun = true,
            "--latency-first" => prof.flags.latency_first = true,
            "--disable-p2p" => prof.flags.disable_p2p = true,
            "--p2p-only" => prof.flags.p2p_only = true,
            "--disable-encryption" => prof.flags.enable_encryption = false,
            "--disable-ipv6" => prof.flags.enable_ipv6 = false,
            "--enable-exit-node" => prof.flags.enable_exit_node = true,
            "--enable-kcp-proxy" => prof.flags.enable_kcp_proxy = true,
            "--enable-quic-proxy" => prof.flags.enable_quic_proxy = true,
            "--private-mode" => prof.flags.private_mode = true,
            "--accept-dns" => prof.flags.accept_dns = true,
            "--use-smoltcp" => prof.flags.use_smoltcp = true,
            _ => {}
        }
        i += 1;
    }
    prof.raw_toml_override = None;
    prof.normalize();
    Ok(prof)
}

pub fn discover_easytier_cli_binary(
    base: &Path,
    configured_cli: &str,
    core_bin: Option<&Path>,
) -> Option<PathBuf> {
    let trimmed = configured_cli.trim();
    if !trimmed.is_empty() {
        let p = PathBuf::from(trimmed);
        return p.is_file().then_some(p);
    }
    if let Some(core) = core_bin {
        if let Some(dir) = core.parent() {
            let sibling = dir.join("easytier-cli.exe");
            if sibling.is_file() {
                return Some(sibling);
            }
        }
    }
    let managed = base.join("bin").join("easytier-cli.exe");
    if managed.is_file() {
        return Some(managed);
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let cand = dir.join("easytier-cli.exe");
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    if let Some(pf) = std::env::var_os("ProgramFiles") {
        let cand = PathBuf::from(pf).join("EasyTier").join("easytier-cli.exe");
        if cand.is_file() {
            return Some(cand);
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let cand = PathBuf::from(local)
            .join("Programs")
            .join("EasyTier")
            .join("easytier-cli.exe");
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

pub fn read_easytier_version(core_bin: &Path) -> Option<String> {
    if has_reparse_point_in_ancestry(core_bin) || !core_bin.is_file() {
        return None;
    }
    let mut cmd = Command::new(core_bin);
    cmd.arg("--version");
    let out = run_command_with_timeout(cmd, Duration::from_secs(3), "easytier-core --version").ok()?;
    out.lines()
        .next()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            s.strip_prefix("easytier-core")
                .unwrap_or(s)
                .trim()
                .to_string()
        })
}

fn parse_size_text_to_bytes(raw: &str) -> u64 {
    let t = raw.trim();
    if t.is_empty() || t == "-" {
        return 0;
    }
    let split = t
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(t.len());
    let Ok(num) = t[..split].trim().parse::<f64>() else {
        return 0;
    };
    let unit = t[split..].trim().to_ascii_lowercase();
    let mult = match unit.as_str() {
        "k" | "kb" => 1_000.0,
        "kib" => 1024.0,
        "m" | "mb" => 1_000_000.0,
        "mib" => 1024.0 * 1024.0,
        "g" | "gb" => 1_000_000_000.0,
        "gib" => 1024.0 * 1024.0 * 1024.0,
        "t" | "tb" => 1_000_000_000_000.0,
        "tib" => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        _ => 1.0,
    };
    (num * mult).max(0.0) as u64
}

pub fn parse_easytier_cli_peers_json(raw_json: &str) -> Vec<EasyTierPeerRow> {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw_json) else {
        return Vec::new();
    };
    let arr = if let Some(a) = val.as_array() {
        a
    } else {
        return Vec::new();
    };
    let mut rows = Vec::with_capacity(arr.len());
    for item in arr.iter().take(256) {
        let s = |k: &str| {
            item.get(k)
                .and_then(|v| match v {
                    serde_json::Value::String(x) => Some(x.clone()),
                    serde_json::Value::Number(n) => Some(n.to_string()),
                    _ => None,
                })
                .unwrap_or_default()
        };
        let rx_text = s("rx_bytes");
        let tx_text = s("tx_bytes");
        let rx_bytes = item
            .get("rx_bytes")
            .and_then(|v| v.as_u64())
            .unwrap_or_else(|| parse_size_text_to_bytes(&rx_text));
        let tx_bytes = item
            .get("tx_bytes")
            .and_then(|v| v.as_u64())
            .unwrap_or_else(|| parse_size_text_to_bytes(&tx_text));
        rows.push(EasyTierPeerRow {
            cidr: s("cidr"),
            ipv4: s("ipv4"),
            hostname: s("hostname"),
            cost: s("cost"),
            tunnel_proto: s("tunnel_proto"),
            lat_ms: s("lat_ms"),
            rx_bytes_text: rx_text,
            tx_bytes_text: tx_text,
            rx_bytes,
            tx_bytes,
            loss_rate: s("loss_rate"),
            nat_type: s("nat_type"),
            version: s("version"),
            peer_id: s("id"),
        });
    }
    rows
}

fn unwrap_cli_instance_result(raw_json: &str) -> Option<serde_json::Value> {
    let val = serde_json::from_str::<serde_json::Value>(raw_json).ok()?;
    if let Some(arr) = val.as_array() {
        let first = arr.first()?;
        return first
            .get("result")
            .cloned()
            .or_else(|| first.get("value").cloned())
            .or_else(|| Some(first.clone()));
    }
    Some(val)
}

pub fn parse_easytier_cli_node_json(raw_json: &str) -> Option<EasyTierNodeDetail> {
    let obj = unwrap_cli_instance_result(raw_json)?;
    let s = |k: &str| {
        obj.get(k)
            .and_then(|v| match v {
                serde_json::Value::String(x) => Some(x.clone()),
                serde_json::Value::Number(n) => Some(n.to_string()),
                _ => None,
            })
            .unwrap_or_default()
    };
    let str_vec = |val: Option<&serde_json::Value>| -> Vec<String> {
        val.and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default()
    };
    let stun = obj.get("stun_info");
    let ip_list = obj.get("ip_list");
    let mut public_ipv4 = String::new();
    let mut public_ipv6 = String::new();
    if let Some(pub_ips) = stun
        .and_then(|st| st.get("public_ip"))
        .and_then(|v| v.as_array())
    {
        for p in pub_ips {
            if let Some(ip_str) = p.as_str() {
                if ip_str.contains(':') && public_ipv6.is_empty() {
                    public_ipv6 = ip_str.to_string();
                } else if !ip_str.contains(':') && public_ipv4.is_empty() {
                    public_ipv4 = ip_str.to_string();
                }
            }
        }
    }
    Some(EasyTierNodeDetail {
        peer_id: s("peer_id"),
        dev_name: s("dev_name"),
        virtual_ipv4: s("ipv4_addr"),
        virtual_ipv6: s("ipv6_addr"),
        hostname: s("hostname"),
        version: s("version"),
        public_ipv4,
        public_ipv6,
        local_ipv4s: str_vec(ip_list.and_then(|x| x.get("interface_ipv4s"))),
        local_ipv6s: str_vec(ip_list.and_then(|x| x.get("interface_ipv6s"))),
        udp_nat_type: stun
            .and_then(|x| x.get("udp_nat_type"))
            .map(|v| v.to_string().trim_matches('"').to_string())
            .unwrap_or_default(),
        tcp_nat_type: stun
            .and_then(|x| x.get("tcp_nat_type"))
            .map(|v| v.to_string().trim_matches('"').to_string())
            .unwrap_or_default(),
        listeners: str_vec(obj.get("listeners")),
        proxy_cidrs: str_vec(obj.get("proxy_cidrs")),
    })
}

pub fn parse_easytier_cli_vpn_portal_json(raw_json: &str) -> Option<EasyTierVpnPortalStatus> {
    let obj = unwrap_cli_instance_result(raw_json)?;
    let vpn_type = obj
        .get("vpn_type")
        .and_then(|v| v.as_str())
        .unwrap_or("wireguard")
        .to_string();
    let listener = obj
        .get("listener")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let clients = obj
        .get("clients")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|c| EasyTierVpnPortalClientInfo {
                    name: c.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    virtual_ip: c
                        .get("virtual_ip")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    state: c
                        .get("state")
                        .map(|v| v.to_string().trim_matches('"').to_string())
                        .unwrap_or_default(),
                    endpoint: c
                        .get("endpoint")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    tunnel_ip: c
                        .get("tunnel_ip")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    groups: c
                        .get("groups")
                        .and_then(|v| v.as_array())
                        .map(|g| {
                            g.iter()
                                .filter_map(|x| x.as_str().map(String::from))
                                .collect()
                        })
                        .unwrap_or_default(),
                    client_config: c
                        .get("client_config")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    error: c.get("error").and_then(|v| v.as_str()).map(String::from),
                })
                .collect()
        })
        .unwrap_or_default();
    Some(EasyTierVpnPortalStatus {
        vpn_type,
        listener,
        clients,
    })
}

fn run_easytier_cli_json(cli_bin: &Path, rpc_port: u16, subcmd: &[&str]) -> Option<String> {
    if has_reparse_point_in_ancestry(cli_bin) || !cli_bin.is_file() || rpc_port < 1024 {
        return None;
    }
    let mut cmd = Command::new(cli_bin);
    cmd.arg("-p")
        .arg(format!("127.0.0.1:{}", rpc_port))
        .arg("-o")
        .arg("json");
    for a in subcmd {
        cmd.arg(a);
    }
    run_command_with_timeout(cmd, CLI_QUERY_TIMEOUT, "easytier-cli").ok()
}

pub fn query_vpn_portal_status(cli_bin: &Path, rpc_port: u16) -> Result<EasyTierVpnPortalStatus, String> {
    let raw = run_easytier_cli_json(cli_bin, rpc_port, &["vpn-portal"])
        .ok_or_else(|| "无法读取 VPN 门户状态（请确认实例已启用 VPN 门户且 RPC 端口可达）".to_string())?;
    parse_easytier_cli_vpn_portal_json(&raw)
        .ok_or_else(|| "解析 VPN 门户 JSON 响应失败".to_string())
}

struct InstanceSlot {
    child: Option<Child>,
    via_service: bool,
    service_pid: Option<u32>,
    rpc_port: u16,
    run_mode: String,
    events: Arc<Mutex<VecDeque<String>>>,
    last_error: Option<String>,
    last_tx: u64,
    last_rx: u64,
    last_sample_ms: i64,
    up_bps: u64,
    down_bps: u64,
}

impl InstanceSlot {
    fn reap_alive(&mut self) -> (bool, Option<u32>) {
        if self.via_service {
            return (true, self.service_pid);
        }
        if let Some(ref mut ch) = self.child {
            match ch.try_wait() {
                Ok(None) => return (true, Some(ch.id())),
                Ok(Some(st)) => {
                    self.last_error = Some(format!(
                        "进程已退出（状态码: {}）",
                        st.code()
                            .map(|c| c.to_string())
                            .unwrap_or_else(|| "未知".to_string())
                    ));
                    self.child = None;
                }
                Err(_) => {
                    self.child = None;
                }
            }
        }
        (false, None)
    }
}

fn push_event_ring(ring: &Arc<Mutex<VecDeque<String>>>, line: String) {
    let cleaned = line.trim_end_matches(['\r', '\n']).to_string();
    if cleaned.is_empty() {
        return;
    }
    if let Ok(mut q) = ring.lock() {
        let stamp = Utc::now().format("%H:%M:%S");
        q.push_back(format!("[{}] {}", stamp, cleaned));
        while q.len() > MAX_EVENT_LINES {
            q.pop_front();
        }
    }
}

fn spawn_event_reader<R: Read + Send + 'static>(reader: R, ring: Arc<Mutex<VecDeque<String>>>) {
    std::thread::spawn(move || {
        let mut br = BufReader::new(reader);
        let mut raw = Vec::with_capacity(256);
        loop {
            raw.clear();
            match br.read_until(b'\n', &mut raw) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&raw).into_owned();
                    push_event_ring(&ring, text);
                }
            }
        }
    });
}

fn kill_child_bounded(mut ch: Child, timeout: Duration) {
    let _ = ch.kill();
    let deadline = Instant::now() + timeout;
    loop {
        match ch.try_wait() {
            Ok(Some(_)) | Err(_) => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(40)),
            Ok(None) => break,
        }
    }
}

fn stage_easytier_for_service(
    core_bin: &Path,
    instance_id: &str,
    toml_text: Option<&str>,
) -> Result<(PathBuf, Option<PathBuf>), String> {
    let svc_root = service_program_data_dir().join("easytier");
    let cfg_dir = svc_root.join("configs");
    fs::create_dir_all(&cfg_dir).map_err(|e| format!("无法访问服务暂存目录（需要管理员权限）: {}", e))?;
    if has_reparse_point_in_ancestry(&svc_root) || has_reparse_point_in_ancestry(&cfg_dir) {
        return Err("拒绝使用包含符号链接的服务暂存目录".to_string());
    }
    if has_reparse_point_in_ancestry(core_bin) {
        return Err("拒绝暂存包含符号链接的 easytier-core.exe".to_string());
    }
    reject_hardlinks(core_bin)?;
    let staged_core = svc_root.join("easytier-core.exe");
    if staged_core.exists() {
        reject_hardlinks(&staged_core)?;
    }
    fs::copy(core_bin, &staged_core)
        .map_err(|e| format!("暂存 easytier-core.exe 到服务目录失败: {}", e))?;
    if let Some(parent) = core_bin.parent() {
        for dll in ["wintun.dll", "Packet.dll"] {
            let src = parent.join(dll);
            if src.is_file() && !has_reparse_point_in_ancestry(&src) {
                reject_hardlinks(&src)?;
                let dst = svc_root.join(dll);
                if dst.exists() {
                    reject_hardlinks(&dst)?;
                }
                fs::copy(&src, &dst)
                    .map_err(|e| format!("暂存 {} 到服务目录失败: {}", dll, e))?;
            }
        }
    }
    let staged_cfg = if let Some(txt) = toml_text {
        let p = cfg_dir.join(format!("{}.toml", instance_id));
        atomic_write_str(&p, txt)?;
        Some(p)
    } else {
        None
    };
    Ok((staged_core, staged_cfg))
}

#[derive(Default)]
pub struct EasyTierRuntimeManager {
    slots: Mutex<HashMap<String, InstanceSlot>>,
    external_rate: Mutex<(u64, u64, i64, u64, u64)>,
}

impl Drop for EasyTierRuntimeManager {
    fn drop(&mut self) {
        self.stop_all();
    }
}

impl EasyTierRuntimeManager {
    pub fn pick_free_rpc_port(&self, preferred: u16) -> u16 {
        let used: std::collections::HashSet<u16> = self
            .slots
            .lock()
            .map(|m| m.values().map(|s| s.rpc_port).collect())
            .unwrap_or_default();
        if preferred >= 1024 && preferred < 65535 && !used.contains(&preferred) {
            return preferred;
        }
        for p in DEFAULT_EASYTIER_RPC_PORT..=15999 {
            if !used.contains(&p) && std::net::TcpListener::bind(("127.0.0.1", p)).is_ok() {
                return p;
            }
        }
        DEFAULT_EASYTIER_RPC_PORT
    }

    pub async fn start_instance(
        &self,
        base: &Path,
        profile: &EasyTierNetworkProfile,
        core_bin: &Path,
        run_mode: &str,
        log_level: &str,
    ) -> Result<u16, String> {
        let inst_id = sanitize_instance_id(&profile.id)?;
        if has_reparse_point_in_ancestry(core_bin) || !core_bin.is_file() {
            return Err(format!("无效的 easytier-core.exe 路径: {}", core_bin.display()));
        }
        let rpc_port = self.pick_free_rpc_port(profile.rpc_portal_port);
        let mut effective_profile = profile.clone();
        effective_profile.rpc_portal_port = rpc_port;
        let toml_text = render_easytier_toml(&effective_profile)?;
        let safe_level = match log_level.trim().to_ascii_lowercase().as_str() {
            "off" | "error" | "warn" | "debug" | "trace" => log_level.trim().to_ascii_lowercase(),
            _ => "info".to_string(),
        };

        // Ensure existing slot for same id is stopped first.
        let _ = self.stop_instance(&inst_id).await;

        if run_mode.eq_ignore_ascii_case("service") {
            if crate::storage::is_isolated_data_dir(base) || !crate::storage::is_live_app_dir(base) {
                return Err("隔离数据目录禁止通过宿主机系统服务启动 EasyTier".to_string());
            }
            let (_, running, scm_pid) = query_scm_service_status();
            let expected_pid = scm_pid.filter(|_| running).ok_or_else(|| {
                "服务模式需要先安装并启动 PrismlineService（请以管理员权限安装服务或切换为普通模式）"
                    .to_string()
            })?;
            let token_path = service_program_data_dir().join(SERVICE_TOKEN_FILE);
            let token = load_token_file(&token_path).map_err(|_| {
                "服务模式需要管理员权限读取服务令牌（请确认 PrismlineService 已运行）".to_string()
            })?;
            let (staged_core, staged_cfg) =
                stage_easytier_for_service(core_bin, &inst_id, Some(&toml_text))?;
            let resp = send_pipe_request_with_expected_pid(
                DEFAULT_PIPE_NAME,
                &token,
                ServiceRequest::StartEasytier {
                    instance_id: inst_id.clone(),
                    bin_path: staged_core.to_string_lossy().into_owned(),
                    config_path: staged_cfg.map(|p| p.to_string_lossy().into_owned()),
                    rpc_port,
                    config_server: None,
                    machine_id: None,
                    log_level: safe_level,
                },
                Some(expected_pid),
            )
            .await?;
            if !resp.ok {
                return Err(resp.error.unwrap_or_else(|| "服务模式启动 EasyTier 失败".to_string()));
            }
            let events = Arc::new(Mutex::new(VecDeque::new()));
            push_event_ring(&events, format!("已通过 PrismlineService 启动实例 {} (RPC :{})", inst_id, rpc_port));
            if let Ok(mut map) = self.slots.lock() {
                map.insert(
                    inst_id,
                    InstanceSlot {
                        child: None,
                        via_service: true,
                        service_pid: resp.pid,
                        rpc_port,
                        run_mode: "service".to_string(),
                        events,
                        last_error: None,
                        last_tx: 0,
                        last_rx: 0,
                        last_sample_ms: 0,
                        up_bps: 0,
                        down_bps: 0,
                    },
                );
            }
            return Ok(rpc_port);
        }

        let cfg_dir = base.join("easytier");
        fs::create_dir_all(&cfg_dir).map_err(|e| format!("创建 EasyTier 配置目录失败: {}", e))?;
        let cfg_path = cfg_dir.join(format!("{}.toml", inst_id));
        atomic_write_str(&cfg_path, &toml_text)?;

        let mut cmd = Command::new(core_bin);
        cmd.arg("-c")
            .arg(&cfg_path)
            .arg("--rpc-portal")
            .arg(format!("127.0.0.1:{}", rpc_port))
            .arg("--console-log-level")
            .arg(&safe_level)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("启动 easytier-core 失败: {}", e))?;
        assign_child_to_kill_on_close_job(&child);
        let events = Arc::new(Mutex::new(VecDeque::new()));
        if let Some(out) = child.stdout.take() {
            spawn_event_reader(out, Arc::clone(&events));
        }
        if let Some(err) = child.stderr.take() {
            spawn_event_reader(err, Arc::clone(&events));
        }
        tokio::time::sleep(Duration::from_millis(180)).await;
        if let Ok(Some(st)) = child.try_wait() {
            let tail = events
                .lock()
                .ok()
                .and_then(|q| q.back().cloned())
                .unwrap_or_default();
            return Err(format!(
                "easytier-core 启动后立即退出（状态码 {:?}）{}",
                st.code(),
                if tail.is_empty() {
                    String::new()
                } else {
                    format!(": {}", tail)
                }
            ));
        }
        push_event_ring(&events, format!("已启动实例 {} (RPC 127.0.0.1:{})", inst_id, rpc_port));
        if let Ok(mut map) = self.slots.lock() {
            map.insert(
                inst_id,
                InstanceSlot {
                    child: Some(child),
                    via_service: false,
                    service_pid: None,
                    rpc_port,
                    run_mode: "normal".to_string(),
                    events,
                    last_error: None,
                    last_tx: 0,
                    last_rx: 0,
                    last_sample_ms: 0,
                    up_bps: 0,
                    down_bps: 0,
                },
            );
        }
        Ok(rpc_port)
    }

    pub async fn start_config_server(
        &self,
        base: &Path,
        raw_server: &str,
        machine_id: &str,
        core_bin: &Path,
        run_mode: &str,
        log_level: &str,
    ) -> Result<u16, String> {
        let Some(norm_url) = normalize_config_server_url(raw_server)? else {
            self.stop_config_server().await?;
            return Ok(0);
        };
        if has_reparse_point_in_ancestry(core_bin) || !core_bin.is_file() {
            return Err(format!("无效的 easytier-core.exe 路径: {}", core_bin.display()));
        }
        let clean_mid = machine_id.trim();
        if clean_mid.is_empty() || clean_mid.starts_with('-') || has_bad_cli_chars(clean_mid) {
            return Err("Machine ID 格式无效".to_string());
        }
        let safe_level = match log_level.trim().to_ascii_lowercase().as_str() {
            "off" | "error" | "warn" | "debug" | "trace" => log_level.trim().to_ascii_lowercase(),
            _ => "info".to_string(),
        };
        let _ = self.stop_config_server().await;
        let rpc_port = self.pick_free_rpc_port(15890);

        if run_mode.eq_ignore_ascii_case("service") {
            if crate::storage::is_isolated_data_dir(base) || !crate::storage::is_live_app_dir(base) {
                return Err("隔离数据目录禁止通过宿主机系统服务启动配置服务器".to_string());
            }
            let (_, running, scm_pid) = query_scm_service_status();
            let expected_pid = scm_pid
                .filter(|_| running)
                .ok_or_else(|| "服务模式需要先安装并启动 PrismlineService".to_string())?;
            let token_path = service_program_data_dir().join(SERVICE_TOKEN_FILE);
            let token = load_token_file(&token_path)
                .map_err(|_| "服务模式需要管理员权限读取服务令牌".to_string())?;
            let (staged_core, _) =
                stage_easytier_for_service(core_bin, EASYTIER_CONFIG_SERVER_ID, None)?;
            let resp = send_pipe_request_with_expected_pid(
                DEFAULT_PIPE_NAME,
                &token,
                ServiceRequest::StartEasytier {
                    instance_id: EASYTIER_CONFIG_SERVER_ID.to_string(),
                    bin_path: staged_core.to_string_lossy().into_owned(),
                    config_path: None,
                    rpc_port,
                    config_server: Some(norm_url.clone()),
                    machine_id: Some(clean_mid.to_string()),
                    log_level: safe_level,
                },
                Some(expected_pid),
            )
            .await?;
            if !resp.ok {
                return Err(resp.error.unwrap_or_else(|| "服务模式启动配置服务器连接失败".to_string()));
            }
            let events = Arc::new(Mutex::new(VecDeque::new()));
            push_event_ring(&events, format!("已通过服务模式连接配置服务器 {}", norm_url));
            if let Ok(mut map) = self.slots.lock() {
                map.insert(
                    EASYTIER_CONFIG_SERVER_ID.to_string(),
                    InstanceSlot {
                        child: None,
                        via_service: true,
                        service_pid: resp.pid,
                        rpc_port,
                        run_mode: "service".to_string(),
                        events,
                        last_error: None,
                        last_tx: 0,
                        last_rx: 0,
                        last_sample_ms: 0,
                        up_bps: 0,
                        down_bps: 0,
                    },
                );
            }
            return Ok(rpc_port);
        }

        let mut cmd = Command::new(core_bin);
        cmd.arg("--config-server")
            .arg(&norm_url)
            .arg("--machine-id")
            .arg(clean_mid)
            .arg("--rpc-portal")
            .arg(format!("127.0.0.1:{}", rpc_port))
            .arg("--console-log-level")
            .arg(&safe_level)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("启动配置服务器连接失败: {}", e))?;
        assign_child_to_kill_on_close_job(&child);
        let events = Arc::new(Mutex::new(VecDeque::new()));
        if let Some(out) = child.stdout.take() {
            spawn_event_reader(out, Arc::clone(&events));
        }
        if let Some(err) = child.stderr.take() {
            spawn_event_reader(err, Arc::clone(&events));
        }
        tokio::time::sleep(Duration::from_millis(180)).await;
        if let Ok(Some(st)) = child.try_wait() {
            return Err(format!("配置服务器连接启动后退出（状态码 {:?}）", st.code()));
        }
        push_event_ring(&events, format!("已连接配置服务器 {}", norm_url));
        if let Ok(mut map) = self.slots.lock() {
            map.insert(
                EASYTIER_CONFIG_SERVER_ID.to_string(),
                InstanceSlot {
                    child: Some(child),
                    via_service: false,
                    service_pid: None,
                    rpc_port,
                    run_mode: "normal".to_string(),
                    events,
                    last_error: None,
                    last_tx: 0,
                    last_rx: 0,
                    last_sample_ms: 0,
                    up_bps: 0,
                    down_bps: 0,
                },
            );
        }
        Ok(rpc_port)
    }

    pub async fn stop_instance(&self, instance_id: &str) -> Result<(), String> {
        let taken = self
            .slots
            .lock()
            .ok()
            .and_then(|mut m| m.remove(instance_id));
        let Some(mut slot) = taken else {
            return Ok(());
        };
        if slot.via_service {
            let (_, running, scm_pid) = query_scm_service_status();
            if let Some(expected_pid) = scm_pid.filter(|_| running) {
                let token_path = service_program_data_dir().join(SERVICE_TOKEN_FILE);
                if let Ok(token) = load_token_file(&token_path) {
                    let _ = send_pipe_request_with_expected_pid(
                        DEFAULT_PIPE_NAME,
                        &token,
                        ServiceRequest::StopEasytier {
                            instance_id: instance_id.to_string(),
                        },
                        Some(expected_pid),
                    )
                    .await;
                }
            }
        } else if let Some(ch) = slot.child.take() {
            kill_child_bounded(ch, Duration::from_secs(4));
        }
        Ok(())
    }

    pub async fn stop_config_server(&self) -> Result<(), String> {
        self.stop_instance(EASYTIER_CONFIG_SERVER_ID).await
    }

    pub fn stop_all(&self) {
        let items: Vec<InstanceSlot> = self
            .slots
            .lock()
            .ok()
            .map(|mut m| m.drain().map(|(_, v)| v).collect())
            .unwrap_or_default();
        for mut slot in items {
            if let Some(ch) = slot.child.take() {
                kill_child_bounded(ch, Duration::from_secs(4));
            }
        }
    }

    pub fn collect_instance_runtimes(
        &self,
        cli_bin: Option<&Path>,
        external_running: bool,
    ) -> (Vec<EasyTierInstanceRuntime>, Option<EasyTierInstanceRuntime>) {
        let now_ms = Utc::now().timestamp_millis();
        let mut runtimes = Vec::new();
        let mut cfg_srv_rt = None;
        let mut used_default_rpc = false;

        struct SlotSnap {
            id: String,
            running: bool,
            pid: Option<u32>,
            rpc_port: u16,
            run_mode: String,
            up_bps: u64,
            down_bps: u64,
            last_tx: u64,
            last_rx: u64,
            last_sample_ms: i64,
            events: Vec<String>,
            last_error: Option<String>,
        }

        let snapshots: Vec<SlotSnap> = if let Ok(mut map) = self.slots.lock() {
            map.iter_mut()
                .map(|(id, slot)| {
                    let (running, pid) = slot.reap_alive();
                    if slot.rpc_port == DEFAULT_EASYTIER_RPC_PORT {
                        used_default_rpc = true;
                    }
                    let events = slot
                        .events
                        .lock()
                        .ok()
                        .map(|q| q.iter().cloned().collect())
                        .unwrap_or_default();
                    SlotSnap {
                        id: id.clone(),
                        running,
                        pid,
                        rpc_port: slot.rpc_port,
                        run_mode: slot.run_mode.clone(),
                        up_bps: slot.up_bps,
                        down_bps: slot.down_bps,
                        last_tx: slot.last_tx,
                        last_rx: slot.last_rx,
                        last_sample_ms: slot.last_sample_ms,
                        events,
                        last_error: slot.last_error.clone(),
                    }
                })
                .collect()
        } else {
            Vec::new()
        };

        for snap in snapshots {
            let mut peers = Vec::new();
            let mut node_detail = None;
            let mut tx_total = snap.last_tx;
            let mut rx_total = snap.last_rx;
            let mut up_bps = snap.up_bps;
            let mut down_bps = snap.down_bps;
            if snap.running {
                if let Some(cli) = cli_bin {
                    if let Some(raw_peers) = run_easytier_cli_json(cli, snap.rpc_port, &["peer"]) {
                        peers = parse_easytier_cli_peers_json(&raw_peers);
                        tx_total = peers.iter().map(|p| p.tx_bytes).sum();
                        rx_total = peers.iter().map(|p| p.rx_bytes).sum();
                        if snap.last_sample_ms > 0 && now_ms > snap.last_sample_ms {
                            let dt_ms = (now_ms - snap.last_sample_ms).max(200) as u64;
                            up_bps = tx_total
                                .saturating_sub(snap.last_tx)
                                .saturating_mul(1000)
                                / dt_ms;
                            down_bps = rx_total
                                .saturating_sub(snap.last_rx)
                                .saturating_mul(1000)
                                / dt_ms;
                        }
                        if let Ok(mut map) = self.slots.lock() {
                            if let Some(slot) = map.get_mut(&snap.id) {
                                if slot.rpc_port == snap.rpc_port {
                                    slot.up_bps = up_bps;
                                    slot.down_bps = down_bps;
                                    slot.last_tx = tx_total;
                                    slot.last_rx = rx_total;
                                    slot.last_sample_ms = now_ms;
                                }
                            }
                        }
                    }
                    if let Some(raw_node) =
                        run_easytier_cli_json(cli, snap.rpc_port, &["node", "info"])
                    {
                        node_detail = parse_easytier_cli_node_json(&raw_node);
                    }
                }
            }
            let rt = EasyTierInstanceRuntime {
                network_id: snap.id.clone(),
                running: snap.running,
                run_mode: snap.run_mode,
                pid: snap.pid,
                rpc_port: Some(snap.rpc_port),
                up_bps,
                down_bps,
                tx_total_bytes: tx_total,
                rx_total_bytes: rx_total,
                node_detail,
                peers,
                events: snap.events,
                last_error: snap.last_error,
            };
            if snap.id == EASYTIER_CONFIG_SERVER_ID {
                cfg_srv_rt = Some(rt);
            } else {
                runtimes.push(rt);
            }
        }

        // Read-only probe for external easytier-gui / easytier-core on default RPC 15888.
        if external_running && !used_default_rpc {
            if let Some(cli) = cli_bin {
                if let Some(raw_peers) =
                    run_easytier_cli_json(cli, DEFAULT_EASYTIER_RPC_PORT, &["peer"])
                {
                    let peers = parse_easytier_cli_peers_json(&raw_peers);
                    let tx_total: u64 = peers.iter().map(|p| p.tx_bytes).sum();
                    let rx_total: u64 = peers.iter().map(|p| p.rx_bytes).sum();
                    let (mut up_bps, mut down_bps) = (0u64, 0u64);
                    if let Ok(mut g) = self.external_rate.lock() {
                        if g.2 > 0 && now_ms > g.2 {
                            let dt_ms = (now_ms - g.2).max(200) as u64;
                            up_bps = tx_total.saturating_sub(g.0).saturating_mul(1000) / dt_ms;
                            down_bps = rx_total.saturating_sub(g.1).saturating_mul(1000) / dt_ms;
                        }
                        *g = (tx_total, rx_total, now_ms, up_bps, down_bps);
                    }
                    let node_detail =
                        run_easytier_cli_json(cli, DEFAULT_EASYTIER_RPC_PORT, &["node", "info"])
                            .and_then(|s| parse_easytier_cli_node_json(&s));
                    runtimes.push(EasyTierInstanceRuntime {
                        network_id: "__external__".to_string(),
                        running: true,
                        run_mode: "external".to_string(),
                        pid: None,
                        rpc_port: Some(DEFAULT_EASYTIER_RPC_PORT),
                        up_bps,
                        down_bps,
                        tx_total_bytes: tx_total,
                        rx_total_bytes: rx_total,
                        node_detail,
                        peers,
                        events: vec!["已只读连接到外部 EasyTier RPC (127.0.0.1:15888)".to_string()],
                        last_error: None,
                    });
                }
            }
        }

        (runtimes, cfg_srv_rt)
    }

    pub fn rpc_port_for(&self, instance_id: &str) -> Option<u16> {
        self.slots
            .lock()
            .ok()
            .and_then(|m| m.get(instance_id).map(|s| s.rpc_port))
    }
}

pub fn select_easytier_windows_asset(assets: &[serde_json::Value]) -> Option<(String, String, Option<String>)> {
    let want_arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x86_64"
    };
    for a in assets {
        let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let lower = name.to_ascii_lowercase();
        if lower.starts_with(&format!("easytier-windows-{}-", want_arch)) && lower.ends_with(".zip")
        {
            let url = a
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if is_allowed_github_release_url(url) {
                let sha = a
                    .get("digest")
                    .and_then(|v| v.as_str())
                    .and_then(|d| d.strip_prefix("sha256:"))
                    .map(|s| s.to_ascii_lowercase());
                return Some((name.to_string(), url.to_string(), sha));
            }
        }
    }
    None
}

pub async fn check_easytier_release(
    current_version: Option<String>,
    proxy_port: Option<u16>,
) -> Result<EasyTierReleaseInfo, String> {
    let client = build_github_client(10, proxy_port)?;
    let resp = client
        .get("https://api.github.com/repos/EasyTier/EasyTier/releases/latest")
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "检查 EasyTier 最新版本失败".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("GitHub Releases API 返回 HTTP {}", resp.status()));
    }
    let body = read_capped_response_bytes(resp, 2 * 1024 * 1024, "EasyTier Release 响应体").await?;
    let json: serde_json::Value =
        serde_json::from_slice(&body).map_err(|_| "解析 EasyTier Release JSON 失败".to_string())?;
    let latest_version = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Release 响应缺少 tag_name".to_string())?
        .to_string();
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .filter(|s| is_allowed_github_release_url(s))
        .unwrap_or("https://github.com/EasyTier/EasyTier/releases")
        .to_string();
    let assets = json
        .get("assets")
        .and_then(|v| v.as_array())
        .map(|a| a.as_slice())
        .unwrap_or(&[]);
    let selected = select_easytier_windows_asset(assets);
    Ok(EasyTierReleaseInfo {
        has_update: compare_semver_newer(current_version.as_deref(), &latest_version),
        current_version,
        latest_version,
        asset_name: selected.as_ref().map(|x| x.0.clone()),
        download_url: selected.as_ref().map(|x| x.1.clone()),
        asset_sha256: selected.and_then(|x| x.2),
        release_url,
    })
}

fn inspect_easytier_zip_entries(zip_path: &Path) -> Result<Vec<(String, String)>, String> {
    const EOCD_SIG: u32 = 0x0605_4b50;
    const CD_SIG: u32 = 0x0201_4b50;
    let mut f = fs::File::open(zip_path).map_err(|e| format!("打开 EasyTier 压缩包失败: {}", e))?;
    let file_len = f.metadata().map_err(|e| format!("读取压缩包信息失败: {}", e))?.len();
    if file_len < 22 {
        return Err("ZIP 文件过短或已损坏".to_string());
    }
    let tail_len = file_len.min(65_557);
    f.seek(SeekFrom::Start(file_len - tail_len))
        .map_err(|e| format!("定位 ZIP 尾部失败: {}", e))?;
    let mut tail = vec![0u8; tail_len as usize];
    f.read_exact(&mut tail).map_err(|e| format!("读取 ZIP 尾部失败: {}", e))?;
    let mut eocd_in_tail = None;
    for i in (0..=tail.len() - 22).rev() {
        let sig = u32::from_le_bytes([tail[i], tail[i + 1], tail[i + 2], tail[i + 3]]);
        if sig == EOCD_SIG {
            let comment_len = u16::from_le_bytes([tail[i + 20], tail[i + 21]]) as usize;
            if i.saturating_add(22).saturating_add(comment_len) == tail.len() {
                eocd_in_tail = Some(i);
                break;
            }
        }
    }
    let Some(ei) = eocd_in_tail else {
        return Err("ZIP 缺少有效的 EOCD 标记".to_string());
    };
    let eocd_abs = (file_len - tail_len) + ei as u64;
    let disk_number = u16::from_le_bytes([tail[ei + 4], tail[ei + 5]]);
    let cd_disk = u16::from_le_bytes([tail[ei + 6], tail[ei + 7]]);
    let entries_on_disk = u16::from_le_bytes([tail[ei + 8], tail[ei + 9]]) as usize;
    let total_entries = u16::from_le_bytes([tail[ei + 10], tail[ei + 11]]) as usize;
    if disk_number != 0 || cd_disk != 0 || entries_on_disk != total_entries {
        return Err("拒绝分卷 ZIP 压缩包".to_string());
    }
    let cd_size = u32::from_le_bytes([tail[ei + 12], tail[ei + 13], tail[ei + 14], tail[ei + 15]]) as u64;
    let cd_offset = u32::from_le_bytes([tail[ei + 16], tail[ei + 17], tail[ei + 18], tail[ei + 19]]) as u64;
    if cd_size == 0xFFFF_FFFF || cd_offset == 0xFFFF_FFFF {
        return Err("拒绝 ZIP64 压缩包".to_string());
    }
    if cd_size > 16 * 1024 * 1024 || cd_offset.checked_add(cd_size).is_none_or(|e| e > eocd_abs) {
        return Err("ZIP 中央目录越界".to_string());
    }
    f.seek(SeekFrom::Start(cd_offset))
        .map_err(|e| format!("定位 ZIP 中央目录失败: {}", e))?;
    let mut cd = vec![0u8; cd_size as usize];
    f.read_exact(&mut cd).map_err(|e| format!("读取 ZIP 中央目录失败: {}", e))?;

    let mut pos = 0usize;
    let mut parsed_entries = 0usize;
    let mut total_uncompressed = 0u64;
    let mut selected = Vec::new();
    let mut seen_leaves = std::collections::HashSet::new();
    while pos + 46 <= cd.len() {
        let sig = u32::from_le_bytes([cd[pos], cd[pos + 1], cd[pos + 2], cd[pos + 3]]);
        if sig != CD_SIG {
            return Err("ZIP 中央目录记录签名非法".to_string());
        }
        let uncomp = u32::from_le_bytes([cd[pos + 24], cd[pos + 25], cd[pos + 26], cd[pos + 27]]) as u64;
        if uncomp == 0xFFFF_FFFF {
            return Err("拒绝含 ZIP64 条目的压缩包".to_string());
        }
        total_uncompressed = total_uncompressed
            .checked_add(uncomp)
            .ok_or_else(|| "ZIP 解压体积溢出".to_string())?;
        if total_uncompressed > MAX_EASYTIER_UNCOMPRESSED_BYTES {
            return Err("ZIP 解压总体积超出安全上限".to_string());
        }
        let name_len = u16::from_le_bytes([cd[pos + 28], cd[pos + 29]]) as usize;
        let extra_len = u16::from_le_bytes([cd[pos + 30], cd[pos + 31]]) as usize;
        let comment_len = u16::from_le_bytes([cd[pos + 32], cd[pos + 33]]) as usize;
        let ext_attrs = u32::from_le_bytes([cd[pos + 38], cd[pos + 39], cd[pos + 40], cd[pos + 41]]);
        if ((ext_attrs >> 16) & 0o170000) == 0o120000 {
            return Err("拒绝包含符号链接的 ZIP 条目".to_string());
        }
        let name_start = pos + 46;
        let name_end = name_start.saturating_add(name_len);
        if name_end > cd.len() {
            return Err("ZIP 条目名称越界".to_string());
        }
        let name = std::str::from_utf8(&cd[name_start..name_end])
            .map_err(|_| "ZIP 文件名非 UTF-8".to_string())?;
        if name.contains("..")
            || name.contains('\\')
            || name.contains(':')
            || name.contains('\0')
            || name.contains('*')
            || name.contains('?')
            || name.contains('[')
            || name.contains(']')
            || name.starts_with('/')
            || name.starts_with('-')
        {
            return Err(format!("ZIP 条目存在非法路径或通配符: {}", name));
        }
        if !name.ends_with('/') {
            let leaf = name.rsplit('/').next().unwrap_or(name);
            if let Some(allowed) = ALLOWED_ARCHIVE_FILES
                .iter()
                .find(|a| a.eq_ignore_ascii_case(leaf))
            {
                if seen_leaves.insert((*allowed).to_ascii_lowercase()) {
                    selected.push((name.to_string(), (*allowed).to_string()));
                }
            }
        }
        parsed_entries += 1;
        pos = name_end.saturating_add(extra_len).saturating_add(comment_len);
    }
    if pos != cd.len() || parsed_entries != total_entries {
        return Err("ZIP 中央目录长度或条目数校验失败".to_string());
    }
    if !selected.iter().any(|(_, leaf)| leaf == "easytier-core.exe") {
        return Err("压缩包中未找到 easytier-core.exe".to_string());
    }
    Ok(selected)
}

pub async fn install_easytier_release(
    base: &Path,
    download_url: &str,
    asset_name: &str,
    expected_sha256: Option<&str>,
    proxy_port: Option<u16>,
) -> Result<String, String> {
    let (tag, url_file) = parse_github_release_download_url(download_url, "EasyTier/EasyTier")?;
    if url_file != asset_name || !asset_name.to_ascii_lowercase().ends_with(".zip") {
        return Err("EasyTier 下载地址与目标文件名不匹配".to_string());
    }
    let client = build_github_client(120, proxy_port)?;
    let authoritative_sha256 = {
        let api_url = format!(
            "https://api.github.com/repos/EasyTier/EasyTier/releases/tags/{}",
            url::form_urlencoded::byte_serialize(tag.as_bytes()).collect::<String>()
        );
        let mut found = None;
        if let Ok(meta_resp) = client
            .get(&api_url)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            if meta_resp.status().is_success() {
                if let Ok(meta_bytes) =
                    read_capped_response_bytes(meta_resp, 2 * 1024 * 1024, "EasyTier Release 元数据")
                        .await
                {
                    if let Ok(meta_json) = serde_json::from_slice::<serde_json::Value>(&meta_bytes) {
                        if let Some(assets) = meta_json.get("assets").and_then(|v| v.as_array()) {
                            found = assets.iter().find_map(|a| {
                                if a.get("name").and_then(|v| v.as_str()) != Some(asset_name) {
                                    return None;
                                }
                                a.get("digest")
                                    .and_then(|v| v.as_str())
                                    .and_then(|d| d.strip_prefix("sha256:"))
                                    .map(|h| h.trim().to_ascii_lowercase())
                                    .filter(|h| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()))
                            });
                        }
                    }
                }
            }
        }
        found
    };
    let caller_sha = expected_sha256
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    if let (Some(auth), Some(caller)) = (authoritative_sha256.as_ref(), caller_sha.as_ref()) {
        if auth != caller {
            return Err("传入的 SHA256 与 GitHub Release 官方摘要不一致，已拒绝安装".to_string());
        }
    }
    let want_sha256 = authoritative_sha256.or(caller_sha).ok_or_else(|| {
        "未能获取官方 SHA-256 校验摘要，为确保安全已拒绝自动安装（请稍后重试或手动放入可信发行包）"
            .to_string()
    })?;
    if want_sha256.len() != 64 || !want_sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("SHA-256 校验摘要格式无效，已拒绝安装".to_string());
    }
    let mut resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|_| "下载 EasyTier 官方发行包失败".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("下载 EasyTier 返回 HTTP {}", resp.status()));
    }
    let bin_dir = base.join("bin");
    fs::create_dir_all(&bin_dir).map_err(|e| format!("创建 bin 目录失败: {}", e))?;
    if has_reparse_point_in_ancestry(&bin_dir) {
        return Err("拒绝写入包含符号链接或重解析点的 bin 目录".to_string());
    }
    let stage_dir = bin_dir.join(format!(".easytier-stage-{}", Uuid::new_v4().simple()));
    fs::create_dir_all(&stage_dir).map_err(|e| format!("创建暂存目录失败: {}", e))?;
    if has_reparse_point_in_ancestry(&stage_dir) {
        return Err("拒绝使用包含符号链接的暂存目录".to_string());
    }
    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    let _cleanup = Cleanup(stage_dir.clone());

    let dl_path = stage_dir.join(asset_name);
    let mut out = fs::File::create(&dl_path).map_err(|e| format!("创建临时包失败: {}", e))?;
    let mut hasher = Sha256::new();
    let mut written = 0u64;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|_| "下载 EasyTier 数据流中断".to_string())?
    {
        written = written.saturating_add(chunk.len() as u64);
        if written > MAX_EASYTIER_ZIP_BYTES {
            return Err("EasyTier 压缩包超出 128 MiB 上限".to_string());
        }
        hasher.update(&chunk);
        out.write_all(&chunk)
            .map_err(|e| format!("写入临时包失败: {}", e))?;
    }
    out.flush().map_err(|e| format!("刷新临时包失败: {}", e))?;
    drop(out);

    let got: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect();
    if got != want_sha256 {
        return Err(format!(
            "EasyTier SHA256 校验失败（期望 {}，实际 {}）",
            want_sha256, got
        ));
    }

    let entries = inspect_easytier_zip_entries(&dl_path)?;
    let tar_bin = crate::service_ipc::system32_exe_path("tar.exe");
    let mut cmd = Command::new(tar_bin);
    cmd.arg("-xf").arg(&dl_path).arg("-C").arg(&stage_dir).arg("--");
    for (entry, _) in &entries {
        cmd.arg(entry);
    }
    let _ = run_command_with_timeout(cmd, Duration::from_secs(30), "解压 EasyTier 发行包")?;

    // Verify PE headers and hardlink/reparse safety before installing.
    let mut core_ver = None;
    for (entry, leaf) in &entries {
        let src = stage_dir.join(entry);
        if has_reparse_point_in_ancestry(&src) {
            return Err(format!("{} 包含非法重解析点", leaf));
        }
        reject_hardlinks(&src)?;
        let mut hdr = [0u8; 2];
        let mut f = fs::File::open(&src).map_err(|e| format!("打开解压文件失败 ({}): {}", leaf, e))?;
        f.read_exact(&mut hdr)
            .map_err(|_| format!("{} 缺少有效 PE 头", leaf))?;
        if hdr != [b'M', b'Z'] {
            return Err(format!("{} 不是有效的 Windows PE 文件", leaf));
        }
        if leaf == "easytier-core.exe" {
            core_ver = read_easytier_version(&src);
            if core_ver.is_none() {
                return Err("easytier-core.exe --version 冒烟校验失败".to_string());
            }
        }
    }

    for (entry, leaf) in entries {
        let src = stage_dir.join(entry);
        let dst = bin_dir.join(&leaf);
        if dst.exists() {
            if has_reparse_point_in_ancestry(&dst) {
                return Err(format!("拒绝覆盖包含重解析点的目标文件 {}", leaf));
            }
            reject_hardlinks(&dst)?;
        }
        let prev = bin_dir.join(format!("{}.prev", leaf));
        let had_prev = dst.is_file();
        if had_prev {
            let _ = fs::remove_file(&prev);
            fs::rename(&dst, &prev)
                .map_err(|e| format!("备份旧 {} 失败（请先停止运行中的 EasyTier 实例）: {}", leaf, e))?;
        }
        if let Err(e) = fs::rename(&src, &dst) {
            if had_prev {
                let _ = fs::rename(&prev, &dst);
            }
            return Err(format!("替换 {} 失败，已回滚: {}", leaf, e));
        }
    }

    Ok(core_ver.unwrap_or_else(|| "installed".to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::EasyTierAclConfig;

    #[test]
    fn toml_roundtrip_preserves_identity_peers_port_forward_vpn_portal_acl_and_flags() {
        let mut prof = EasyTierNetworkProfile::default();
        prof.id = "mesh-test-01".to_string();
        prof.instance_name = "office-mesh".to_string();
        prof.hostname = "workstation".to_string();
        prof.dhcp = false;
        prof.ipv4 = "10.144.144.2".to_string();
        prof.network_length = 24;
        prof.network_name = "demo-net".to_string();
        prof.network_secret = "demo-secret".to_string();
        prof.peers = vec!["tcp://public.example.com:11010".to_string()];
        prof.proxy_networks.push(EasyTierProxyNetwork {
            cidr: "192.168.10.0/24".to_string(),
            mapped_cidr: Some("10.200.10.0/24".to_string()),
            allow: vec!["tcp".to_string(), "udp".to_string()],
        });
        prof.port_forwards.push(EasyTierPortForwardRule {
            proto: "tcp".to_string(),
            bind_addr: "127.0.0.1:8080".to_string(),
            dst_addr: "10.144.144.50:80".to_string(),
            comment: "web".to_string(),
        });
        prof.vpn_portal.enabled = true;
        prof.vpn_portal.wireguard_listen = "0.0.0.0:22022".to_string();
        prof.vpn_portal.clients.push(EasyTierVpnPortalClient {
            name: "phone".to_string(),
            virtual_ip: "10.144.144.100/32".to_string(),
            groups: vec!["user".to_string()],
        });
        prof.acl = EasyTierAclConfig {
            enabled: true,
            group_declares: vec!["admin".to_string()],
            group_members: vec!["user".to_string()],
            chains: vec![EasyTierAclChain {
                name: "Inbound".to_string(),
                chain_type: "inbound".to_string(),
                enabled: true,
                default_allow: false,
                rules: vec![EasyTierAclRule {
                    name: "allow-http".to_string(),
                    description: "Allow HTTP".to_string(),
                    priority: 10,
                    allow: true,
                    protocol: "tcp".to_string(),
                    ports: vec!["80".to_string()],
                    source_ips: vec!["10.144.144.0/24".to_string()],
                    destination_ips: Vec::new(),
                    source_groups: vec!["user".to_string()],
                    destination_groups: vec!["admin".to_string()],
                    stateful: true,
                }],
            }],
        };
        prof.flags.latency_first = true;
        prof.flags.enable_kcp_proxy = true;
        prof.flags.data_compress_algo = "Zstd".to_string();

        let toml = render_easytier_toml(&prof).unwrap();
        assert!(toml.contains("[network_identity]"));
        assert!(toml.contains("[[peer]]"));
        assert!(toml.contains("[[proxy_network]]"));
        assert!(toml.contains("[[port_forward]]"));
        assert!(toml.contains("[vpn_portal_config]"));
        assert!(toml.contains("[acl.acl_v1]"));
        assert!(toml.contains("enable_kcp_proxy = true"));

        let parsed = parse_easytier_toml_to_profile(&toml, None).unwrap();
        assert_eq!(parsed.network_name, "demo-net");
        assert_eq!(parsed.ipv4, "10.144.144.2");
        assert!(!parsed.dhcp);
        assert_eq!(parsed.peers, vec!["tcp://public.example.com:11010"]);
        assert_eq!(parsed.proxy_networks.len(), 1);
        assert_eq!(parsed.port_forwards.len(), 1);
        assert!(parsed.vpn_portal.enabled);
        assert_eq!(parsed.vpn_portal.clients.len(), 1);
        assert!(parsed.acl.enabled);
        assert_eq!(parsed.acl.chains.len(), 1);
        assert_eq!(parsed.acl.chains[0].rules.len(), 1);
        assert!(parsed.flags.latency_first);
        assert!(parsed.flags.enable_kcp_proxy);
        assert_eq!(parsed.flags.data_compress_algo, "Zstd");
    }

    #[test]
    fn config_server_url_normalizes_username_and_blocks_injection() {
        assert_eq!(normalize_config_server_url("").unwrap(), None);
        assert_eq!(
            normalize_config_server_url("admin").unwrap(),
            Some("udp://config-server.easytier.cn:22020/admin".to_string())
        );
        assert_eq!(
            normalize_config_server_url("udp://203.0.113.10:11010/demo").unwrap(),
            Some("udp://203.0.113.10:11010/demo".to_string())
        );
        assert!(normalize_config_server_url("--evil").is_err());
        assert!(normalize_config_server_url("http://203.0.113.10/demo").is_err());
        assert!(normalize_config_server_url("admin;whoami").is_err());
    }

    #[test]
    fn cli_importer_and_json_parsers_work() {
        let cli = "easytier-core -i 10.144.144.5/24 --network-name demo --network-secret s3cr3t -p tcp://203.0.113.1:11010 --enable-kcp-proxy --latency-first --port-forward tcp://127.0.0.1:9000/10.144.144.2:9000";
        let prof = parse_easytier_cli_to_profile(cli, None).unwrap();
        assert_eq!(prof.ipv4, "10.144.144.5");
        assert_eq!(prof.network_name, "demo");
        assert_eq!(prof.peers, vec!["tcp://203.0.113.1:11010"]);
        assert!(prof.flags.enable_kcp_proxy);
        assert!(prof.flags.latency_first);
        assert_eq!(prof.port_forwards.len(), 1);

        let peers_json = r#"[{"cidr":"10.144.144.2/24","ipv4":"10.144.144.2","hostname":"node-a","cost":"Local","lat_ms":"-","loss_rate":"-","rx_bytes":"-","tx_bytes":"-","tunnel_proto":"-","nat_type":"PortRestricted","id":"100","version":"2.6.4"},{"cidr":"10.144.144.1/24","ipv4":"10.144.144.1","hostname":"peer-b","cost":"p2p","lat_ms":"24.00","loss_rate":"0.0%","rx_bytes":"360.3 KiB","tx_bytes":"10.3 MiB","tunnel_proto":"tcp,udp","nat_type":"NoPat","id":"200","version":"2.6.4"}]"#;
        let rows = parse_easytier_cli_peers_json(peers_json);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].cost, "p2p");
        assert!(rows[1].tx_bytes > 10_000_000);
        assert_eq!(rows[1].tunnel_proto, "tcp,udp");
    }

    #[test]
    fn escaped_backslash_quotes_reserved_ids_and_raw_toml_clear() {
        let toml = "[network_identity]\nnetwork_name = \"demo\\\\\"\nnetwork_secret = \"sec\\\\\" # trailing comment\n";
        let prof = parse_easytier_toml_to_profile(toml, None).unwrap();
        assert_eq!(prof.network_name, "demo\\");
        assert_eq!(prof.network_secret, "sec\\");
        assert!(prof.raw_toml_override.is_none());

        assert!(sanitize_instance_id("__config_server__").is_err());
        assert!(sanitize_instance_id("__external__").is_err());

        let mut p = EasyTierNetworkProfile::default();
        p.id = "__config_server__".to_string();
        p.normalize();
        assert_ne!(p.id, "__config_server__");
    }
}
