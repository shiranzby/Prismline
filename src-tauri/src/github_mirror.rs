//! Unified GitHub release mirror accelerator and fallback engine.
//! Origin URLs remain strictly validated against official GitHub hosts, while transport
//! layer attempts proxy / HTTPS mirror prefixes / direct fallback based on user policy.

use std::time::{Duration, Instant};

use reqwest::Client;
use url::Url;

use crate::models::{AppSettings, MirrorProbeResult};

pub fn default_github_mirror_prefixes() -> Vec<String> {
    vec![
        "https://ghfast.top/".to_string(),
        "https://gh-proxy.com/".to_string(),
        "https://mirror.ghproxy.com/".to_string(),
        "https://ghproxy.net/".to_string(),
    ]
}

fn is_blocked_mirror_host(host: &str) -> bool {
    let h = host
        .trim_matches(['[', ']'])
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if h.is_empty()
        || h == "localhost"
        || h.ends_with(".local")
        || h.ends_with(".lan")
        || h.ends_with(".internal")
    {
        return true;
    }
    if let Ok(ip) = h.parse::<std::net::IpAddr>() {
        return !crate::net_probes::is_public_unicast_ip(ip);
    }
    false
}

pub fn normalize_mirror_prefix(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("镜像前缀不能为空".to_string());
    }
    let with_slash = if trimmed.ends_with('/') {
        trimmed.to_string()
    } else {
        format!("{}/", trimmed)
    };
    let parsed = Url::parse(&with_slash).map_err(|_| "镜像前缀 URL 格式无效".to_string())?;
    if parsed.scheme() != "https" {
        return Err("镜像前缀必须使用 HTTPS 协议".to_string());
    }
    let host = parsed.host_str().unwrap_or("");
    if is_blocked_mirror_host(host) {
        return Err("不允许使用本地或内网地址作为镜像源".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("镜像前缀不允许包含账密".to_string());
    }
    Ok(parsed.to_string())
}

pub fn is_official_github_url(url: &str) -> bool {
    let Ok(u) = Url::parse(url) else {
        return false;
    };
    if u.scheme() != "https" {
        return false;
    }
    matches!(
        u.host_str().map(|h| h.to_ascii_lowercase()).as_deref(),
        Some("github.com")
            | Some("api.github.com")
            | Some("objects.githubusercontent.com")
            | Some("release-assets.githubusercontent.com")
            | Some("raw.githubusercontent.com")
    )
}

#[derive(Debug, Clone)]
pub struct DownloadAttempt {
    pub label: String,
    pub url: String,
    pub proxy_port: Option<u16>,
    pub allowed_mirror_host: Option<String>,
}

/// Builds an ordered list of fetch attempts according to `github_mirror_mode`.
/// Note: GitHub API (`api.github.com`) is usually NOT rewritten by path-prefix mirrors,
/// so mirror prefixes apply only to `github.com` release download URLs.
pub fn build_candidate_attempts(
    origin_url: &str,
    settings: &AppSettings,
    core_running: bool,
    prefer_proxy: Option<bool>,
) -> Vec<DownloadAttempt> {
    let can_proxy = prefer_proxy.unwrap_or(core_running) && core_running && settings.mixed_port >= 1024;
    let proxy_opt = if can_proxy {
        Some(settings.mixed_port)
    } else {
        None
    };
    let is_download_url = origin_url.starts_with("https://github.com/");
    let mut mirror_list = Vec::new();
    if is_download_url {
        let custom = settings.github_mirror_custom.trim();
        if !custom.is_empty() {
            if let Ok(norm) = normalize_mirror_prefix(custom) {
                mirror_list.push(norm);
            }
        }
        for p in &settings.github_mirror_prefixes {
            if let Ok(norm) = normalize_mirror_prefix(p) {
                if !mirror_list.contains(&norm) {
                    mirror_list.push(norm);
                }
            }
        }
    }

    let direct_attempt = DownloadAttempt {
        label: "直连官方源".to_string(),
        url: origin_url.to_string(),
        proxy_port: None,
        allowed_mirror_host: None,
    };
    let proxy_attempt = proxy_opt.map(|port| DownloadAttempt {
        label: format!("本地代理 :{}", port),
        url: origin_url.to_string(),
        proxy_port: Some(port),
        allowed_mirror_host: None,
    });
    let mirror_attempts: Vec<DownloadAttempt> = mirror_list
        .into_iter()
        .map(|prefix| {
            let host = Url::parse(&prefix)
                .ok()
                .and_then(|u| u.host_str().map(|s| s.to_ascii_lowercase()));
            let rewritten = format!("{}{}", prefix, origin_url);
            DownloadAttempt {
                label: format!("镜像 {}", host.clone().unwrap_or_default()),
                url: rewritten,
                proxy_port: None,
                allowed_mirror_host: host,
            }
        })
        .collect();

    let mut out = Vec::new();
    match settings.github_mirror_mode.trim().to_ascii_lowercase().as_str() {
        "proxy_only" => {
            if let Some(pa) = proxy_attempt {
                out.push(pa);
            } else {
                out.push(direct_attempt);
            }
        }
        "direct" => {
            out.push(direct_attempt);
        }
        "mirror_first" => {
            out.extend(mirror_attempts);
            if let Some(pa) = proxy_attempt {
                out.push(pa);
            }
            out.push(direct_attempt);
        }
        _ => {
            // "auto": proxy (if running) -> mirrors -> direct
            if let Some(pa) = proxy_attempt {
                out.push(pa);
            }
            out.extend(mirror_attempts);
            out.push(direct_attempt);
        }
    }
    out
}

pub fn build_mirror_client(
    timeout_secs: u64,
    proxy_port: Option<u16>,
    allowed_mirror_host: Option<String>,
) -> Result<Client, String> {
    let policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("重定向次数过多");
        }
        let target = attempt.url();
        if target.scheme() != "https" {
            return attempt.error("已阻止非 HTTPS 重定向");
        }
        if is_official_github_url(target.as_str()) {
            return attempt.follow();
        }
        if let Some(ref allowed) = allowed_mirror_host {
            if target
                .host_str()
                .map(|h| h.eq_ignore_ascii_case(allowed))
                .unwrap_or(false)
            {
                return attempt.follow();
            }
        }
        attempt.error("已阻止未授权的重定向目标")
    });
    let mut b = Client::builder()
        .timeout(Duration::from_secs(timeout_secs))
        .redirect(policy)
        .user_agent("Prismline");
    if let Some(port) = proxy_port {
        let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{}", port))
            .map_err(|e| format!("配置镜像代理失败: {}", e))?;
        b = b.proxy(proxy);
    } else {
        b = b.no_proxy();
    }
    b.build().map_err(|e| format!("创建下载客户端失败: {}", e))
}

pub async fn fetch_capped_with_attempts(
    attempts: &[DownloadAttempt],
    max_bytes: usize,
    timeout_secs: u64,
    accept: Option<&str>,
    label: &str,
) -> Result<(Vec<u8>, String), String> {
    let mut last_err = String::new();
    for att in attempts {
        let client = match build_mirror_client(timeout_secs, att.proxy_port, att.allowed_mirror_host.clone()) {
            Ok(c) => c,
            Err(e) => {
                last_err = e;
                continue;
            }
        };
        let mut req = client.get(&att.url);
        if let Some(acc) = accept {
            req = req.header("Accept", acc);
        }
        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                last_err = format!("{} 失败: {}", att.label, if e.is_timeout() { "超时" } else { "连接失败" });
                continue;
            }
        };
        if !resp.status().is_success() {
            last_err = format!("{} 返回 HTTP {}", att.label, resp.status().as_u16());
            continue;
        }
        if resp.content_length().is_some_and(|l| l > max_bytes as u64) {
            last_err = format!("{} 响应体超出安全上限", label);
            continue;
        }
        let mut buf = Vec::new();
        let mut resp = resp;
        let mut read_err = false;
        while let Ok(Some(chunk)) = resp.chunk().await {
            if buf.len().saturating_add(chunk.len()) > max_bytes {
                read_err = true;
                last_err = format!("{} 响应体超出安全上限", label);
                break;
            }
            buf.extend_from_slice(&chunk);
        }
        if !read_err && !buf.is_empty() {
            return Ok((buf, att.label.clone()));
        }
    }
    Err(if last_err.is_empty() {
        format!("下载{}失败：所有通道均不可用", label)
    } else {
        format!("下载{}失败：{}", label, last_err)
    })
}

/// Probes configured GitHub mirror prefixes + optional custom mirror using HEAD against a tiny public asset URL.
pub async fn probe_github_mirrors(settings: &AppSettings) -> Vec<MirrorProbeResult> {
    let mut prefixes = Vec::new();
    let custom = settings.github_mirror_custom.trim();
    if !custom.is_empty() {
        prefixes.push(custom.to_string());
    }
    for p in &settings.github_mirror_prefixes {
        if !prefixes.contains(p) {
            prefixes.push(p.clone());
        }
    }
    if prefixes.is_empty() {
        prefixes = default_github_mirror_prefixes();
    }

    let mut handles = Vec::new();
    for raw in prefixes {
        handles.push(tokio::spawn(async move {
            let norm = match normalize_mirror_prefix(&raw) {
                Ok(n) => n,
                Err(e) => {
                    return MirrorProbeResult {
                        prefix: raw,
                        reachable: false,
                        latency_ms: None,
                        status_code: None,
                        error: Some(e),
                    };
                }
            };
            let host = Url::parse(&norm)
                .ok()
                .and_then(|u| u.host_str().map(|s| s.to_ascii_lowercase()));
            let test_url = format!(
                "{}https://github.com/MetaCubeX/mihomo/releases/latest",
                norm
            );
            let client = match build_mirror_client(6, None, host) {
                Ok(c) => c,
                Err(e) => {
                    return MirrorProbeResult {
                        prefix: norm,
                        reachable: false,
                        latency_ms: None,
                        status_code: None,
                        error: Some(e),
                    };
                }
            };
            let started = Instant::now();
            match client.head(&test_url).send().await {
                Ok(resp) => {
                    let ms = started.elapsed().as_millis() as i64;
                    let code = resp.status().as_u16();
                    let ok = resp.status().is_success() || resp.status().is_redirection();
                    MirrorProbeResult {
                        prefix: norm,
                        reachable: ok,
                        latency_ms: Some(ms),
                        status_code: Some(code),
                        error: if ok { None } else { Some(format!("HTTP {}", code)) },
                    }
                }
                Err(e) => MirrorProbeResult {
                    prefix: norm,
                    reachable: false,
                    latency_ms: None,
                    status_code: None,
                    error: Some(if e.is_timeout() {
                        "请求超时".to_string()
                    } else {
                        "无法连接".to_string()
                    }),
                },
            }
        }));
    }

    let mut results = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(r) = h.await {
            results.push(r);
        }
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirror_validation_blocks_http_and_loopback() {
        assert!(normalize_mirror_prefix("http://ghfast.top/").is_err());
        assert!(normalize_mirror_prefix("https://127.0.0.1/").is_err());
        assert!(normalize_mirror_prefix("https://localhost/").is_err());
        assert_eq!(
            normalize_mirror_prefix("https://ghfast.top").unwrap(),
            "https://ghfast.top/"
        );
    }

    #[test]
    fn auto_and_mirror_first_build_expected_order() {
        let mut s = AppSettings::default();
        s.mixed_port = 17890;
        s.github_mirror_mode = "mirror_first".to_string();
        let atts = build_candidate_attempts(
            "https://github.com/MetaCubeX/mihomo/releases/download/v1/x.zip",
            &s,
            true,
            None,
        );
        assert!(atts[0].label.starts_with("镜像 "));
        assert_eq!(atts.last().unwrap().label, "直连官方源");
    }
}
