use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD, URL_SAFE, URL_SAFE_NO_PAD};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use url::Url;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedProxyUri {
    pub name: String,
    pub protocol: String,
    pub server: String,
    pub port: u16,
    pub redacted_uri: String,
    pub mihomo_proxy: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyUriBatchError {
    pub line: usize,
    pub redacted_input: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyUriBatchResult {
    pub parsed: Vec<ParsedProxyUri>,
    pub errors: Vec<ProxyUriBatchError>,
}

fn decode_b64_flexible(input: &str) -> Result<Vec<u8>, String> {
    let trimmed = input.trim();
    URL_SAFE_NO_PAD
        .decode(trimmed)
        .or_else(|_| URL_SAFE.decode(trimmed))
        .or_else(|_| STANDARD_NO_PAD.decode(trimmed))
        .or_else(|_| STANDARD.decode(trimmed))
        .map_err(|_| "Base64 解码失败".to_string())
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| input.to_string())
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn parse_query_map(url: &Url) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for (k, v) in url.query_pairs() {
        map.insert(k.to_ascii_lowercase(), v.into_owned());
    }
    map
}

fn bool_param(q: &HashMap<String, String>, keys: &[&str]) -> bool {
    for k in keys {
        if let Some(v) = q.get(*k) {
            let low = v.trim().to_ascii_lowercase();
            return matches!(low.as_str(), "1" | "true" | "yes" | "on");
        }
    }
    false
}

fn sanitize_proxy_name(raw: &str, fallback_proto: &str, server: &str, port: u16) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && *c != ',')
        .collect::<String>()
        .trim()
        .chars()
        .take(64)
        .collect();
    if cleaned.is_empty() || cleaned.starts_with("_sx_") || cleaned.starts_with("__SX_") {
        format!("{}-{}:{}", fallback_proto.to_ascii_uppercase(), server, port)
    } else {
        cleaned
    }
}

pub fn validate_proxy_server_host(host: &str) -> Result<String, String> {
    let clean = host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .trim_end_matches('.')
        .to_string();
    if clean.is_empty() || clean.len() > 253 {
        return Err("代理服务器主机名无效".to_string());
    }
    if clean.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("代理服务器主机名包含非法字符".to_string());
    }
    let low = clean.to_ascii_lowercase();
    if low == "localhost" || low.ends_with(".localhost") || low == "0.0.0.0" || low == "::" {
        return Err("出于安全策略禁止将本机回环地址作为远程代理节点".to_string());
    }
    if let Ok(ip) = clean.parse::<std::net::IpAddr>() {
        match ip {
            std::net::IpAddr::V4(v4) => {
                if v4.is_loopback() || v4.is_unspecified() || v4.is_link_local() {
                    return Err("出于安全策略禁止回环或链路本地 IPv4 地址".to_string());
                }
            }
            std::net::IpAddr::V6(v6) => {
                if let Some(mapped_v4) = v6.to_ipv4_mapped() {
                    if mapped_v4.is_loopback()
                        || mapped_v4.is_unspecified()
                        || mapped_v4.is_link_local()
                    {
                        return Err("出于安全策略禁止映射回环或链路本地 IPv4 地址".to_string());
                    }
                }
                if v6.is_loopback() || v6.is_unspecified() || v6.is_unicast_link_local() {
                    return Err("出于安全策略禁止回环或链路本地 IPv6 地址".to_string());
                }
            }
        }
    }
    Ok(clean)
}

pub fn redact_proxy_uri(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let low = trimmed.to_ascii_lowercase();
    if low.starts_with("vmess://") {
        let frag = trimmed.split('#').nth(1).map(|s| format!("#{}", s)).unwrap_or_default();
        return format!("vmess://***{}", frag);
    }
    if low.starts_with("ss://") {
        let (body, frag) = match trimmed.split_once('#') {
            Some((a, b)) => (a, format!("#{}", b)),
            None => (trimmed, String::new()),
        };
        if let Some((_, hostport)) = body.rsplit_once('@') {
            let hp = hostport.split('?').next().unwrap_or(hostport);
            return format!("ss://***@{}{}", hp, frag);
        }
        return format!("ss://***{}", frag);
    }
    let Ok(mut url) = Url::parse(trimmed) else {
        let scheme = trimmed.split("://").next().unwrap_or("uri");
        return format!("{}://***", scheme);
    };
    if !url.username().is_empty() {
        let _ = url.set_username("***");
    }
    if url.password().is_some() {
        let _ = url.set_password(Some("***"));
    }
    let sensitive_keys = [
        "password", "pass", "pwd", "token", "auth", "uuid", "key", "secret", "obfs-password",
    ];
    let pairs: Vec<(String, String)> = url
        .query_pairs()
        .map(|(k, v)| {
            if sensitive_keys.contains(&k.to_ascii_lowercase().as_str()) {
                (k.into_owned(), "***".to_string())
            } else {
                (k.into_owned(), v.into_owned())
            }
        })
        .collect();
    if !pairs.is_empty() {
        let mut ser = url::form_urlencoded::Serializer::new(String::new());
        for (k, v) in pairs {
            ser.append_pair(&k, &v);
        }
        url.set_query(Some(&ser.finish()));
    }
    url.to_string()
}

pub fn parse_proxy_uri(raw: &str) -> Result<ParsedProxyUri, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("代理 URI 不能为空".to_string());
    }
    if trimmed.len() > 2048 {
        return Err("代理 URI 过长（上限 2048 字符）".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("代理 URI 包含非法控制字符".to_string());
    }

    let scheme_end = trimmed
        .find("://")
        .ok_or_else(|| "缺少协议头（如 hysteria2://、socks5://、vless://）".to_string())?;
    let scheme = trimmed[..scheme_end].to_ascii_lowercase();

    if scheme == "vmess" {
        return parse_vmess_uri(trimmed);
    }

    if scheme == "ss" {
        return parse_ss_uri(trimmed);
    }

    let url = Url::parse(trimmed).map_err(|_| "代理 URI 格式无效".to_string())?;
    let host_raw = url.host_str().ok_or_else(|| "缺少服务器主机名".to_string())?;
    let server = validate_proxy_server_host(host_raw)?;
    let port = url.port().ok_or_else(|| "缺少有效端口号（1–65535）".to_string())?;
    if port == 0 {
        return Err("端口号必须在 1–65535 之间".to_string());
    }
    let q = parse_query_map(&url);
    let frag = url.fragment().map(percent_decode).unwrap_or_default();
    let redacted_uri = redact_proxy_uri(trimmed);

    match scheme.as_str() {
        "hysteria2" | "hy2" => {
            let password = if let Some(p) = url.password() {
                let u = percent_decode(url.username());
                format!("{}:{}", u, percent_decode(p))
            } else {
                percent_decode(url.username())
            };
            if password.is_empty() {
                return Err("Hysteria2 URI 缺少认证密码".to_string());
            }
            let name = sanitize_proxy_name(&frag, "hy2", &server, port);
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("type".into(), json!("hysteria2"));
            obj.insert("server".into(), json!(server));
            obj.insert("port".into(), json!(port));
            obj.insert("password".into(), json!(password));
            obj.insert("udp".into(), json!(true));
            if let Some(sni) = q.get("sni").filter(|s| !s.is_empty()) {
                obj.insert("sni".into(), json!(sni));
            }
            if let Some(obfs) = q.get("obfs").filter(|s| !s.is_empty()) {
                obj.insert("obfs".into(), json!(obfs));
            }
            if let Some(obfs_pw) = q.get("obfs-password").filter(|s| !s.is_empty()) {
                obj.insert("obfs-password".into(), json!(obfs_pw));
            }
            if bool_param(&q, &["insecure", "skip-cert-verify"]) {
                obj.insert("skip-cert-verify".into(), json!(true));
            }
            if let Some(alpn) = q.get("alpn").filter(|s| !s.is_empty()) {
                let list: Vec<String> = alpn
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                if !list.is_empty() {
                    obj.insert("alpn".into(), json!(list));
                }
            }
            if let Some(ports) = q.get("mport").filter(|s| !s.is_empty()) {
                obj.insert("ports".into(), json!(ports));
            }
            Ok(ParsedProxyUri {
                name,
                protocol: "hysteria2".to_string(),
                server,
                port,
                redacted_uri,
                mihomo_proxy: Value::Object(obj),
            })
        }
        "socks5" | "socks5h" => {
            let name = sanitize_proxy_name(&frag, "socks5", &server, port);
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("type".into(), json!("socks5"));
            obj.insert("server".into(), json!(server));
            obj.insert("port".into(), json!(port));
            obj.insert("udp".into(), json!(true));
            if !url.username().is_empty() {
                obj.insert("username".into(), json!(percent_decode(url.username())));
            }
            if let Some(pw) = url.password() {
                obj.insert("password".into(), json!(percent_decode(pw)));
            }
            if bool_param(&q, &["tls"]) {
                obj.insert("tls".into(), json!(true));
            }
            if bool_param(&q, &["skip-cert-verify", "insecure"]) {
                obj.insert("skip-cert-verify".into(), json!(true));
            }
            Ok(ParsedProxyUri {
                name,
                protocol: "socks5".to_string(),
                server,
                port,
                redacted_uri,
                mihomo_proxy: Value::Object(obj),
            })
        }
        "http" | "https" => {
            let name = sanitize_proxy_name(&frag, &scheme, &server, port);
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("type".into(), json!("http"));
            obj.insert("server".into(), json!(server));
            obj.insert("port".into(), json!(port));
            if !url.username().is_empty() {
                obj.insert("username".into(), json!(percent_decode(url.username())));
            }
            if let Some(pw) = url.password() {
                obj.insert("password".into(), json!(percent_decode(pw)));
            }
            if scheme == "https" || bool_param(&q, &["tls"]) {
                obj.insert("tls".into(), json!(true));
            }
            if bool_param(&q, &["skip-cert-verify", "insecure"]) {
                obj.insert("skip-cert-verify".into(), json!(true));
            }
            if let Some(sni) = q.get("sni").filter(|s| !s.is_empty()) {
                obj.insert("sni".into(), json!(sni));
            }
            Ok(ParsedProxyUri {
                name,
                protocol: "http".to_string(),
                server,
                port,
                redacted_uri,
                mihomo_proxy: Value::Object(obj),
            })
        }
        "trojan" => {
            let password = percent_decode(url.username());
            if password.is_empty() {
                return Err("Trojan URI 缺少密码".to_string());
            }
            let name = sanitize_proxy_name(&frag, "trojan", &server, port);
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("type".into(), json!("trojan"));
            obj.insert("server".into(), json!(server));
            obj.insert("port".into(), json!(port));
            obj.insert("password".into(), json!(password));
            obj.insert("udp".into(), json!(true));
            if let Some(sni) = q.get("sni").or_else(|| q.get("peer")).filter(|s| !s.is_empty()) {
                obj.insert("sni".into(), json!(sni));
            }
            if bool_param(&q, &["allowinsecure", "insecure", "skip-cert-verify"]) {
                obj.insert("skip-cert-verify".into(), json!(true));
            }
            if let Some(net) = q.get("type").filter(|s| !s.is_empty() && *s != "tcp") {
                obj.insert("network".into(), json!(net));
                if net == "ws" {
                    let mut ws = Map::new();
                    if let Some(p) = q.get("path") {
                        ws.insert("path".into(), json!(p));
                    }
                    if let Some(h) = q.get("host") {
                        ws.insert("headers".into(), json!({ "Host": h }));
                    }
                    obj.insert("ws-opts".into(), Value::Object(ws));
                } else if net == "grpc" {
                    if let Some(sn) = q.get("servicename") {
                        obj.insert("grpc-opts".into(), json!({ "grpc-service-name": sn }));
                    }
                }
            }
            Ok(ParsedProxyUri {
                name,
                protocol: "trojan".to_string(),
                server,
                port,
                redacted_uri,
                mihomo_proxy: Value::Object(obj),
            })
        }
        "vless" => {
            let uuid = percent_decode(url.username());
            if uuid.is_empty() {
                return Err("VLESS URI 缺少 UUID".to_string());
            }
            let name = sanitize_proxy_name(&frag, "vless", &server, port);
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("type".into(), json!("vless"));
            obj.insert("server".into(), json!(server));
            obj.insert("port".into(), json!(port));
            obj.insert("uuid".into(), json!(uuid));
            obj.insert("udp".into(), json!(true));
            let security = q.get("security").map(|s| s.to_ascii_lowercase()).unwrap_or_default();
            if security == "tls" || security == "reality" {
                obj.insert("tls".into(), json!(true));
            }
            if let Some(sni) = q.get("sni").filter(|s| !s.is_empty()) {
                obj.insert("servername".into(), json!(sni));
            }
            if let Some(fp) = q.get("fp").filter(|s| !s.is_empty()) {
                obj.insert("client-fingerprint".into(), json!(fp));
            }
            if let Some(flow) = q.get("flow").filter(|s| !s.is_empty()) {
                obj.insert("flow".into(), json!(flow));
            }
            if bool_param(&q, &["allowinsecure", "insecure", "skip-cert-verify"]) {
                obj.insert("skip-cert-verify".into(), json!(true));
            }
            if security == "reality" {
                let mut ro = Map::new();
                if let Some(pbk) = q.get("pbk").filter(|s| !s.is_empty()) {
                    ro.insert("public-key".into(), json!(pbk));
                }
                if let Some(sid) = q.get("sid").filter(|s| !s.is_empty()) {
                    ro.insert("short-id".into(), json!(sid));
                }
                if !ro.is_empty() {
                    obj.insert("reality-opts".into(), Value::Object(ro));
                }
            }
            if let Some(net) = q.get("type").filter(|s| !s.is_empty() && *s != "tcp") {
                obj.insert("network".into(), json!(net));
                if net == "ws" {
                    let mut ws = Map::new();
                    if let Some(p) = q.get("path") {
                        ws.insert("path".into(), json!(p));
                    }
                    if let Some(h) = q.get("host") {
                        ws.insert("headers".into(), json!({ "Host": h }));
                    }
                    obj.insert("ws-opts".into(), Value::Object(ws));
                } else if net == "grpc" {
                    if let Some(sn) = q.get("servicename") {
                        obj.insert("grpc-opts".into(), json!({ "grpc-service-name": sn }));
                    }
                }
            }
            Ok(ParsedProxyUri {
                name,
                protocol: "vless".to_string(),
                server,
                port,
                redacted_uri,
                mihomo_proxy: Value::Object(obj),
            })
        }
        "tuic" => {
            let uuid = percent_decode(url.username());
            let password = url.password().map(percent_decode).unwrap_or_default();
            if uuid.is_empty() {
                return Err("TUIC URI 缺少 UUID".to_string());
            }
            let name = sanitize_proxy_name(&frag, "tuic", &server, port);
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("type".into(), json!("tuic"));
            obj.insert("server".into(), json!(server));
            obj.insert("port".into(), json!(port));
            obj.insert("uuid".into(), json!(uuid));
            if !password.is_empty() {
                obj.insert("password".into(), json!(password));
            }
            obj.insert("udp".into(), json!(true));
            if let Some(sni) = q.get("sni").filter(|s| !s.is_empty()) {
                obj.insert("sni".into(), json!(sni));
            }
            if let Some(cc) = q.get("congestion_control").filter(|s| !s.is_empty()) {
                obj.insert("congestion-controller".into(), json!(cc));
            }
            if let Some(alpn) = q.get("alpn").filter(|s| !s.is_empty()) {
                let list: Vec<String> = alpn
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
                if !list.is_empty() {
                    obj.insert("alpn".into(), json!(list));
                }
            }
            if bool_param(&q, &["allow_insecure", "insecure", "skip-cert-verify"]) {
                obj.insert("skip-cert-verify".into(), json!(true));
            }
            Ok(ParsedProxyUri {
                name,
                protocol: "tuic".to_string(),
                server,
                port,
                redacted_uri,
                mihomo_proxy: Value::Object(obj),
            })
        }
        "anytls" => {
            let password = percent_decode(url.username());
            if password.is_empty() {
                return Err("AnyTLS URI 缺少密码".to_string());
            }
            let name = sanitize_proxy_name(&frag, "anytls", &server, port);
            let mut obj = Map::new();
            obj.insert("name".into(), json!(name));
            obj.insert("type".into(), json!("anytls"));
            obj.insert("server".into(), json!(server));
            obj.insert("port".into(), json!(port));
            obj.insert("password".into(), json!(password));
            obj.insert("udp".into(), json!(true));
            if let Some(sni) = q.get("sni").filter(|s| !s.is_empty()) {
                obj.insert("sni".into(), json!(sni));
            }
            if bool_param(&q, &["insecure", "skip-cert-verify"]) {
                obj.insert("skip-cert-verify".into(), json!(true));
            }
            Ok(ParsedProxyUri {
                name,
                protocol: "anytls".to_string(),
                server,
                port,
                redacted_uri,
                mihomo_proxy: Value::Object(obj),
            })
        }
        other => Err(format!("暂不支持的代理协议: {}", other)),
    }
}

fn parse_ss_uri(trimmed: &str) -> Result<ParsedProxyUri, String> {
    let body = trimmed
        .strip_prefix("ss://")
        .or_else(|| trimmed.strip_prefix("SS://"))
        .ok_or_else(|| "Shadowsocks URI 前缀无效".to_string())?;
    let (without_frag, frag_raw) = match body.split_once('#') {
        Some((a, b)) => (a, b),
        None => (body, ""),
    };
    let frag = percent_decode(frag_raw);
    let without_query = without_frag.split('?').next().unwrap_or(without_frag);

    let (method, password, server_raw, port) = if let Some((userinfo, hostport)) = without_query.rsplit_once('@') {
        let decoded = if userinfo.contains(':') {
            percent_decode(userinfo)
        } else {
            String::from_utf8(decode_b64_flexible(userinfo)?)
                .map_err(|_| "Shadowsocks 凭据编码无效".to_string())?
        };
        let (m, pw) = decoded
            .split_once(':')
            .ok_or_else(|| "Shadowsocks 凭据缺少加密方法或密码".to_string())?;
        let dummy = Url::parse(&format!("http://{}", hostport))
            .map_err(|_| "Shadowsocks 服务器地址无效".to_string())?;
        let h = dummy.host_str().ok_or_else(|| "缺少服务器主机名".to_string())?.to_string();
        let p = dummy.port().ok_or_else(|| "缺少端口".to_string())?;
        (m.to_string(), pw.to_string(), h, p)
    } else {
        let decoded = String::from_utf8(decode_b64_flexible(without_query)?)
            .map_err(|_| "Shadowsocks Base64 内容无效".to_string())?;
        let (creds, hostport) = decoded
            .rsplit_once('@')
            .ok_or_else(|| "Shadowsocks URI 缺少 @ 分隔符".to_string())?;
        let (m, pw) = creds
            .split_once(':')
            .ok_or_else(|| "Shadowsocks 凭据无效".to_string())?;
        let dummy = Url::parse(&format!("http://{}", hostport))
            .map_err(|_| "Shadowsocks 服务器地址无效".to_string())?;
        let h = dummy.host_str().ok_or_else(|| "缺少服务器主机名".to_string())?.to_string();
        let p = dummy.port().ok_or_else(|| "缺少端口".to_string())?;
        (m.to_string(), pw.to_string(), h, p)
    };

    if port == 0 {
        return Err("Shadowsocks 端口无效".to_string());
    }
    let server = validate_proxy_server_host(&server_raw)?;
    let name = sanitize_proxy_name(&frag, "ss", &server, port);
    let obj = json!({
        "name": name,
        "type": "ss",
        "server": server,
        "port": port,
        "cipher": method,
        "password": password,
        "udp": true
    });
    let redacted_uri = format!(
        "ss://***@{}:{}{}",
        server,
        port,
        if frag.is_empty() { String::new() } else { format!("#{}", frag) }
    );
    Ok(ParsedProxyUri {
        name,
        protocol: "ss".to_string(),
        server,
        port,
        redacted_uri,
        mihomo_proxy: obj,
    })
}

fn parse_vmess_uri(trimmed: &str) -> Result<ParsedProxyUri, String> {
    let body = trimmed
        .strip_prefix("vmess://")
        .or_else(|| trimmed.strip_prefix("VMESS://"))
        .ok_or_else(|| "VMess URI 前缀无效".to_string())?;
    let body = body.split('#').next().unwrap_or(body);
    let bytes = decode_b64_flexible(body)?;
    let v: Value =
        serde_json::from_slice(&bytes).map_err(|_| "VMess JSON 解析失败".to_string())?;
    let server_raw = v.get("add").and_then(|x| x.as_str()).unwrap_or("");
    let server = validate_proxy_server_host(server_raw)?;
    let port = match v.get("port") {
        Some(Value::Number(n)) => n.as_u64().and_then(|u| u16::try_from(u).ok()).unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<u16>().unwrap_or(0),
        _ => 0,
    };
    if port == 0 {
        return Err("VMess 端口无效".to_string());
    }
    let uuid = v.get("id").and_then(|x| x.as_str()).unwrap_or("").trim();
    if uuid.is_empty() {
        return Err("VMess 缺少 UUID".to_string());
    }
    let aid = match v.get("aid") {
        Some(Value::Number(n)) => n.as_u64().unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<u64>().unwrap_or(0),
        _ => 0,
    };
    let ps = v.get("ps").and_then(|x| x.as_str()).unwrap_or("");
    let name = sanitize_proxy_name(ps, "vmess", &server, port);
    let mut obj = Map::new();
    obj.insert("name".into(), json!(name));
    obj.insert("type".into(), json!("vmess"));
    obj.insert("server".into(), json!(server));
    obj.insert("port".into(), json!(port));
    obj.insert("uuid".into(), json!(uuid));
    obj.insert("alterId".into(), json!(aid));
    obj.insert("cipher".into(), json!(v.get("scy").and_then(|x| x.as_str()).unwrap_or("auto")));
    obj.insert("udp".into(), json!(true));
    if v.get("tls").and_then(|x| x.as_str()).is_some_and(|s| s.eq_ignore_ascii_case("tls")) {
        obj.insert("tls".into(), json!(true));
    }
    if let Some(sni) = v.get("sni").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
        obj.insert("servername".into(), json!(sni));
    }
    if let Some(net) = v.get("net").and_then(|x| x.as_str()).filter(|s| !s.is_empty() && *s != "tcp") {
        obj.insert("network".into(), json!(net));
        if net == "ws" {
            let mut ws = Map::new();
            if let Some(p) = v.get("path").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                ws.insert("path".into(), json!(p));
            }
            if let Some(h) = v.get("host").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) {
                ws.insert("headers".into(), json!({ "Host": h }));
            }
            obj.insert("ws-opts".into(), Value::Object(ws));
        }
    }
    Ok(ParsedProxyUri {
        name: name.clone(),
        protocol: "vmess".to_string(),
        server,
        port,
        redacted_uri: format!("vmess://***#{}", name),
        mihomo_proxy: Value::Object(obj),
    })
}

pub fn parse_proxy_uris_batch(text: &str) -> ProxyUriBatchResult {
    let mut parsed = Vec::new();
    let mut errors = Vec::new();
    for (idx, line) in text.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        match parse_proxy_uri(trimmed) {
            Ok(item) => parsed.push(item),
            Err(err) => errors.push(ProxyUriBatchError {
                line: idx + 1,
                redacted_input: redact_proxy_uri(trimmed),
                error: err,
            }),
        }
    }
    ProxyUriBatchResult { parsed, errors }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hysteria2_and_redacts_password() {
        let uri = "hysteria2://demo-pass@proxy.example.invalid:443?sni=sni.example.invalid&insecure=1#SG-Demo";
        let out = parse_proxy_uri(uri).expect("hy2 should parse");
        assert_eq!(out.name, "SG-Demo");
        assert_eq!(out.protocol, "hysteria2");
        assert_eq!(out.server, "proxy.example.invalid");
        assert_eq!(out.port, 443);
        assert!(!out.redacted_uri.contains("demo-pass"));
        assert_eq!(out.mihomo_proxy["skip-cert-verify"], json!(true));
    }

    #[test]
    fn parses_socks5_with_auth_and_rejects_loopback() {
        let ok = parse_proxy_uri("socks5://demo-user:demo-pass@203.0.113.10:1080#Res-US").unwrap();
        assert_eq!(ok.protocol, "socks5");
        assert_eq!(ok.mihomo_proxy["username"], json!("demo-user"));
        assert!(!ok.redacted_uri.contains("demo-pass"));

        assert!(parse_proxy_uri("socks5://demo-user:demo-pass@127.0.0.1:1080#Bad").is_err());
        assert!(parse_proxy_uri("http://localhost:8080#Bad").is_err());
    }

    #[test]
    fn parses_vless_reality_and_trojan_and_batch() {
        let batch = parse_proxy_uris_batch(
            "# comment line\n\
             vless://00000000-0000-4000-8000-000000000001@vless.example.invalid:443?security=reality&sni=example.invalid&pbk=demokey&sid=abcd&fp=chrome#VLESS-Node\n\
             trojan://demo-pass@tr.example.invalid:443?sni=tr.example.invalid#Trojan-Node\n\
             invalid://bad",
        );
        assert_eq!(batch.parsed.len(), 2);
        assert_eq!(batch.errors.len(), 1);
        assert!(!batch.parsed[0].redacted_uri.contains("00000000-0000"));
        assert_eq!(batch.parsed[0].mihomo_proxy["reality-opts"]["public-key"], json!("demokey"));
    }

    #[test]
    fn parses_ss_and_vmess_and_sanitizes_internal_prefix() {
        let ss = parse_proxy_uri("ss://YWVzLTI1Ni1nY206ZGVtby1wYXNz@203.0.113.20:8388#_sx_bad").unwrap();
        assert_eq!(ss.protocol, "ss");
        assert!(!ss.name.starts_with("_sx_"));

        let vmess_json = r#"{"v":"2","ps":"Demo-VMess","add":"203.0.113.30","port":"443","id":"00000000-0000-4000-8000-000000000002","aid":"0","net":"ws","path":"/ws","tls":"tls"}"#;
        let vmess_uri = format!("vmess://{}", STANDARD.encode(vmess_json.as_bytes()));
        let vm = parse_proxy_uri(&vmess_uri).unwrap();
        assert_eq!(vm.name, "Demo-VMess");
        assert_eq!(vm.protocol, "vmess");
        assert!(!vm.redacted_uri.contains("00000000-0000"));
    }
}
