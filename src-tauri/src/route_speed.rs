//! Real outbound/return route tracing with Geo/ASN/carrier classification
//! and real download/upload bandwidth speedtesting with live progress ticks.

use std::net::IpAddr;
use std::process::Stdio;
use std::time::{Duration, Instant};

use chrono::Utc;
use reqwest::Client;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

use crate::models::{
    BandwidthSpeedtestReport, BandwidthSpeedtestTick, RouteTraceHop, RouteTraceReport,
};
use crate::net_probes::{is_blocked_local_hostname, is_public_unicast_ip};

const MAX_HOPS_LIMIT: u8 = 30;
const MAX_SPEEDTEST_DOWNLOAD_BYTES: usize = 80 * 1024 * 1024;
const MAX_SPEEDTEST_UPLOAD_BYTES: usize = 32 * 1024 * 1024;

pub fn validate_trace_target(raw: &str) -> Result<String, String> {
    let target = raw.trim();
    if target.is_empty() || target.len() > 253 {
        return Err("请输入有效的目标域名或公网 IP 地址".to_string());
    }
    if target.starts_with('-') {
        return Err("目标地址不能以 '-' 开头".to_string());
    }
    if let Ok(ip) = target.parse::<IpAddr>() {
        if !is_public_unicast_ip(ip) {
            return Err("仅允许追踪公网单播 IP 地址".to_string());
        }
        return Ok(ip.to_string());
    }
    if is_blocked_local_hostname(target) {
        return Err("不允许追踪本地或内网域名".to_string());
    }
    if !target
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'))
    {
        return Err("目标域名仅允许 ASCII 字母、数字、点与连字符".to_string());
    }
    Ok(target.to_string())
}

pub fn classify_carrier_route(asn: &str, org: &str, ip: &str) -> String {
    let up_asn = asn.to_ascii_uppercase();
    let up_org = org.to_ascii_uppercase();
    if up_asn.contains("AS4809") || up_org.contains("CN2") || ip.starts_with("59.43.") {
        return "电信 CN2 GIA/GT".to_string();
    }
    if up_asn.contains("AS4134") || up_org.contains("CHINANET") || up_org.contains("CHINA TELECOM") {
        return "电信 163 骨干".to_string();
    }
    if up_asn.contains("AS9929") || up_org.contains("CUII") || up_org.contains("9929") {
        return "联通 9929 精品".to_string();
    }
    if up_asn.contains("AS10099") {
        return "联通 CUG".to_string();
    }
    if up_asn.contains("AS4837") || up_org.contains("CHINA UNICOM") || up_org.contains("UNICOM") {
        return "联通 4837 骨干".to_string();
    }
    if up_asn.contains("AS58807") || up_org.contains("CMIN2") {
        return "移动 CMIN2 精品".to_string();
    }
    if up_asn.contains("AS58453") || up_org.contains("CMI") {
        return "移动 CMI 国际".to_string();
    }
    if up_asn.contains("AS9808") || up_org.contains("CHINA MOBILE") {
        return "移动 9808 骨干".to_string();
    }
    if up_asn.contains("AS13335") || up_org.contains("CLOUDFLARE") {
        return "Cloudflare".to_string();
    }
    if up_asn.contains("AS15169") || up_org.contains("GOOGLE") {
        return "Google".to_string();
    }
    if up_asn.contains("AS16509") || up_org.contains("AMAZON") || up_org.contains("AWS") {
        return "AWS".to_string();
    }
    if up_asn.contains("AS45102") || up_org.contains("ALIBABA") || up_org.contains("ALIYUN") {
        return "阿里云".to_string();
    }
    if up_asn.contains("AS132203") || up_org.contains("TENCENT") {
        return "腾讯云".to_string();
    }
    String::new()
}

/// Parses one output line of Windows `tracert -d` (English or Chinese locale).
pub fn parse_tracert_line(line: &str) -> Option<RouteTraceHop> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut parts = trimmed.split_whitespace();
    let hop_idx = parts.next()?.parse::<u8>().ok()?;
    if hop_idx == 0 || hop_idx > 64 {
        return None;
    }
    let tokens: Vec<&str> = parts.collect();
    if tokens.len() < 3 {
        return None;
    }

    let mut rtts: Vec<f64> = Vec::new();
    let mut ip: Option<String> = None;
    let mut all_timeout = true;

    for (i, tok) in tokens.iter().enumerate() {
        if *tok == "*" {
            continue;
        }
        if let Some(clean_ms) = tok.strip_suffix("ms") {
            if let Ok(v) = clean_ms.trim_start_matches('<').parse::<f64>() {
                rtts.push(v.max(0.5));
                all_timeout = false;
                continue;
            }
        }
        if tok.eq_ignore_ascii_case("ms") && i > 0 {
            if let Ok(v) = tokens[i - 1].trim_start_matches('<').parse::<f64>() {
                rtts.push(v.max(0.5));
                all_timeout = false;
                continue;
            }
        }
        if let Ok(parsed_ip) = tok.trim_matches(['[', ']']).parse::<IpAddr>() {
            ip = Some(parsed_ip.to_string());
            all_timeout = false;
        }
    }

    let avg_rtt_ms = if !rtts.is_empty() {
        Some((rtts.iter().sum::<f64>() / rtts.len() as f64 * 10.0).round() / 10.0)
    } else {
        None
    };

    Some(RouteTraceHop {
        hop: hop_idx,
        ip,
        rtts_ms: rtts,
        avg_rtt_ms,
        timeout: all_timeout,
        asn: String::new(),
        org: String::new(),
        location: String::new(),
        carrier_tag: String::new(),
    })
}

async fn lookup_ip_geo(client: &Client, ip: &str) -> (String, String, String) {
    let url = format!("https://ipwho.is/{}", ip);
    let Ok(resp) = client.get(&url).send().await else {
        return (String::new(), String::new(), String::new());
    };
    if !resp.status().is_success() {
        return (String::new(), String::new(), String::new());
    }
    let Ok(val) = resp.json::<serde_json::Value>().await else {
        return (String::new(), String::new(), String::new());
    };
    if val.get("success").and_then(|v| v.as_bool()) == Some(false) {
        return (String::new(), String::new(), String::new());
    }
    let asn = val
        .pointer("/connection/asn")
        .and_then(|v| v.as_i64())
        .map(|n| format!("AS{}", n))
        .unwrap_or_default();
    let org = val
        .pointer("/connection/org")
        .or_else(|| val.pointer("/connection/isp"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let country = val.get("country").and_then(|v| v.as_str()).unwrap_or("");
    let city = val.get("city").and_then(|v| v.as_str()).unwrap_or("");
    let loc = match (country.is_empty(), city.is_empty()) {
        (false, false) => format!("{} · {}", country, city),
        (false, true) => country.to_string(),
        (true, false) => city.to_string(),
        _ => String::new(),
    };
    (asn, org, loc)
}

pub async fn run_route_trace<F>(
    target: &str,
    max_hops: Option<u8>,
    proxy_port: Option<u16>,
    mut on_hop: F,
) -> Result<RouteTraceReport, String>
where
    F: FnMut(&RouteTraceHop),
{
    let safe_target = validate_trace_target(target)?;
    let max_h = max_hops.unwrap_or(20).clamp(4, MAX_HOPS_LIMIT);
    let started = Instant::now();

    let mut cmd = Command::new("tracert");
    cmd.args(["-d", "-w", "800", "-h", &max_h.to_string(), &safe_target])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x0800_0000);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 tracert 失败: {}", e))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取 tracert 输出流".to_string())?;

    let mut hops: Vec<RouteTraceHop> = Vec::new();
    let mut reader = BufReader::new(stdout);
    let mut raw_buf = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(30);

    loop {
        raw_buf.clear();
        let remain = deadline.saturating_duration_since(Instant::now());
        if remain.is_zero() {
            let _ = child.kill().await;
            break;
        }
        let read_res = tokio::time::timeout(remain, reader.read_until(b'\n', &mut raw_buf)).await;
        match read_res {
            Ok(Ok(0)) => break,
            Ok(Ok(_)) => {
                let text = crate::toolbox::decode_console_bytes(&raw_buf);
                if let Some(hop) = parse_tracert_line(&text) {
                    on_hop(&hop);
                    hops.push(hop);
                }
            }
            _ => {
                let _ = child.kill().await;
                break;
            }
        }
    }
    let _ = child.wait().await;

    // Enrich public hops with Geo/ASN/carrier concurrently (capped to 18s total)
    let geo_client = {
        let mut b = Client::builder()
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none());
        if let Some(port) = proxy_port {
            if let Ok(p) = reqwest::Proxy::all(format!("http://127.0.0.1:{}", port)) {
                b = b.proxy(p);
            }
        } else {
            b = b.no_proxy();
        }
        b.build().unwrap_or_else(|_| Client::new())
    };

    let mut geo_handles = Vec::new();
    for (idx, hop) in hops.iter().enumerate() {
        if let Some(ref ip_str) = hop.ip {
            if let Ok(ip) = ip_str.parse::<IpAddr>() {
                if is_public_unicast_ip(ip) {
                    let c = geo_client.clone();
                    let ip_owned = ip_str.clone();
                    geo_handles.push(tokio::spawn(async move {
                        let (asn, org, loc) = lookup_ip_geo(&c, &ip_owned).await;
                        (idx, asn, org, loc)
                    }));
                }
            }
        }
    }
    let _ = tokio::time::timeout(Duration::from_secs(18), async {
        for h in geo_handles {
            if let Ok((idx, asn, org, loc)) = h.await {
                if let Some(hop) = hops.get_mut(idx) {
                    let tag = if let Some(ref ip_s) = hop.ip {
                        classify_carrier_route(&asn, &org, ip_s)
                    } else {
                        String::new()
                    };
                    hop.asn = asn;
                    hop.org = org;
                    hop.location = loc;
                    hop.carrier_tag = tag;
                }
            }
        }
    })
    .await;

    // Build honest carrier summary & return-route hint from observed hops
    let mut carrier_tags = Vec::new();
    for h in &hops {
        if !h.carrier_tag.is_empty() && !carrier_tags.contains(&h.carrier_tag) {
            carrier_tags.push(h.carrier_tag.clone());
        }
    }
    let outbound_summary = if carrier_tags.is_empty() {
        "未识别到典型骨干网特征（可能为局域网直达或目标屏蔽 ICMP）".to_string()
    } else {
        format!("去程观测到线路：{}", carrier_tags.join(" → "))
    };
    let return_route_note = if proxy_port.is_some() {
        "注：Windows tracert 默认探测物理网卡去程 ICMP 路径；如需对比目标回程路由，请在代理出口服务器侧运行 MTR/NextTrace 回指本机公网 IP，当前已同步使用代理通道补全 Geo/ASN。".to_string()
    } else {
        "注：纯本机客户端无法直接抓包对端回程每一跳，已标注去程各跳 CN2 GIA/9929/CMIN2/4837/163/CMI 运营商线路特征，可结合三网探测目标对比参考。".to_string()
    };

    let elapsed_ms = started.elapsed().as_millis() as u64;
    Ok(RouteTraceReport {
        target: safe_target,
        hops,
        outbound_summary,
        return_route_note,
        carrier_chain: carrier_tags,
        elapsed_ms,
        checked_at_ms: Utc::now().timestamp_millis(),
    })
}

fn validate_speedtest_url(raw: &str) -> Result<String, String> {
    let parsed = url::Url::parse(raw.trim()).map_err(|_| "测速 URL 格式无效".to_string())?;
    if parsed.scheme() != "https" {
        return Err("自定义测速源必须使用 HTTPS 协议".to_string());
    }
    let host = parsed.host_str().unwrap_or("");
    if is_blocked_local_hostname(host) {
        return Err("测速源不能指向本机或内网地址".to_string());
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        if !is_public_unicast_ip(ip) {
            return Err("测速源不能指向私有 IP 地址".to_string());
        }
    }
    Ok(parsed.to_string())
}

pub async fn run_bandwidth_speedtest<F>(
    provider: &str,
    custom_down_url: Option<&str>,
    custom_up_url: Option<&str>,
    proxy_port: Option<u16>,
    duration_secs: Option<u64>,
    mut on_tick: F,
) -> Result<BandwidthSpeedtestReport, String>
where
    F: FnMut(&BandwidthSpeedtestTick),
{
    let (down_url, up_url, provider_label) = match provider.trim().to_ascii_lowercase().as_str() {
        "cloudflare_large" => (
            "https://speed.cloudflare.com/__down?bytes=50000000".to_string(),
            Some("https://speed.cloudflare.com/__up".to_string()),
            "Cloudflare 大文件 (50MB)".to_string(),
        ),
        "custom" => {
            let d = validate_speedtest_url(
                custom_down_url.ok_or_else(|| "请填写自定义下载测速 URL".to_string())?,
            )?;
            let u = match custom_up_url.map(str::trim).filter(|s| !s.is_empty()) {
                Some(raw) => Some(validate_speedtest_url(raw)?),
                None => None,
            };
            (d, u, "自定义源".to_string())
        }
        _ => (
            "https://speed.cloudflare.com/__down?bytes=25000000".to_string(),
            Some("https://speed.cloudflare.com/__up".to_string()),
            "Cloudflare (25MB)".to_string(),
        ),
    };

    let dur = duration_secs.unwrap_or(6).clamp(3, 15);
    let mut builder = Client::builder()
        .timeout(Duration::from_secs(dur + 8))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Prismline-Speedtest/1.0");
    if let Some(port) = proxy_port {
        let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{}", port))
            .map_err(|e| format!("配置测速代理失败: {}", e))?;
        builder = builder.proxy(proxy);
    } else {
        builder = builder.no_proxy();
    }
    let client = builder
        .build()
        .map_err(|e| format!("创建测速客户端失败: {}", e))?;

    let mut ticks: Vec<BandwidthSpeedtestTick> = Vec::new();
    let started_all = Instant::now();

    // Stage 1: Idle latency & jitter (5 tiny HEAD/GET probes)
    let ping_url = if down_url.contains("speed.cloudflare.com") {
        "https://speed.cloudflare.com/__down?bytes=0".to_string()
    } else {
        down_url.clone()
    };
    let mut rtts = Vec::new();
    for _ in 0..5 {
        let t0 = Instant::now();
        if let Ok(resp) = client.get(&ping_url).send().await {
            if resp.status().is_success() {
                rtts.push(t0.elapsed().as_secs_f64() * 1000.0);
            }
        }
    }
    let latency_ms = if !rtts.is_empty() {
        Some((rtts.iter().sum::<f64>() / rtts.len() as f64 * 10.0).round() / 10.0)
    } else {
        None
    };
    let jitter_ms = if rtts.len() >= 2 {
        let mut diff_sum = 0.0;
        for w in rtts.windows(2) {
            diff_sum += (w[1] - w[0]).abs();
        }
        Some((diff_sum / (rtts.len() - 1) as f64 * 10.0).round() / 10.0)
    } else {
        None
    };

    // Stage 2: Streaming Download
    let mut download_bytes: u64 = 0;
    let mut peak_download_mbps = 0.0f64;
    let dl_start = Instant::now();
    let mut last_tick_at = dl_start;
    let mut last_tick_bytes: u64 = 0;
    if let Ok(mut resp) = client.get(&down_url).send().await {
        if resp.status().is_success() {
            let max_dl = Duration::from_secs(dur);
            while let Ok(Some(chunk)) = resp.chunk().await {
                download_bytes = download_bytes.saturating_add(chunk.len() as u64);
                let elapsed_since_tick = last_tick_at.elapsed();
                if elapsed_since_tick >= Duration::from_millis(250) {
                    let delta_b = download_bytes.saturating_sub(last_tick_bytes);
                    let inst_mbps = (delta_b as f64 * 8.0) / elapsed_since_tick.as_secs_f64() / 1_000_000.0;
                    if inst_mbps > peak_download_mbps {
                        peak_download_mbps = inst_mbps;
                    }
                    let tick = BandwidthSpeedtestTick {
                        phase: "download".to_string(),
                        elapsed_ms: started_all.elapsed().as_millis() as u64,
                        download_mbps: (inst_mbps * 100.0).round() / 100.0,
                        upload_mbps: 0.0,
                        bytes_transferred: download_bytes,
                    };
                    on_tick(&tick);
                    ticks.push(tick);
                    last_tick_at = Instant::now();
                    last_tick_bytes = download_bytes;
                }
                if dl_start.elapsed() >= max_dl || download_bytes >= MAX_SPEEDTEST_DOWNLOAD_BYTES as u64 {
                    break;
                }
            }
        }
    }
    let dl_secs = dl_start.elapsed().as_secs_f64().max(0.05);
    let download_mbps = ((download_bytes as f64 * 8.0) / dl_secs / 1_000_000.0 * 100.0).round() / 100.0;
    peak_download_mbps = (peak_download_mbps.max(download_mbps) * 100.0).round() / 100.0;

    // Stage 3: Chunked Upload
    let mut upload_bytes: u64 = 0;
    let mut peak_upload_mbps = 0.0f64;
    let ul_start = Instant::now();
    if let Some(ref target_up) = up_url {
        let max_ul = Duration::from_secs(dur.min(5));
        let payload = vec![0x5Au8; 512 * 1024];
        while ul_start.elapsed() < max_ul && upload_bytes < MAX_SPEEDTEST_UPLOAD_BYTES as u64 {
            let chunk_t0 = Instant::now();
            match client
                .post(target_up)
                .header("Content-Type", "application/octet-stream")
                .body(payload.clone())
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    let chunk_secs = chunk_t0.elapsed().as_secs_f64().max(0.02);
                    upload_bytes = upload_bytes.saturating_add(payload.len() as u64);
                    let inst_mbps = (payload.len() as f64 * 8.0) / chunk_secs / 1_000_000.0;
                    if inst_mbps > peak_upload_mbps {
                        peak_upload_mbps = inst_mbps;
                    }
                    let tick = BandwidthSpeedtestTick {
                        phase: "upload".to_string(),
                        elapsed_ms: started_all.elapsed().as_millis() as u64,
                        download_mbps: 0.0,
                        upload_mbps: (inst_mbps * 100.0).round() / 100.0,
                        bytes_transferred: upload_bytes,
                    };
                    on_tick(&tick);
                    ticks.push(tick);
                }
                _ => break,
            }
        }
    }
    let ul_secs = ul_start.elapsed().as_secs_f64().max(0.05);
    let upload_mbps = ((upload_bytes as f64 * 8.0) / ul_secs / 1_000_000.0 * 100.0).round() / 100.0;
    peak_upload_mbps = (peak_upload_mbps.max(upload_mbps) * 100.0).round() / 100.0;

    Ok(BandwidthSpeedtestReport {
        provider: provider_label,
        route_label: if let Some(port) = proxy_port {
            format!("代理 :{}", port)
        } else {
            "本机直连".to_string()
        },
        download_mbps,
        peak_download_mbps,
        upload_mbps,
        peak_upload_mbps,
        latency_ms,
        jitter_ms,
        download_bytes,
        upload_bytes,
        ticks,
        checked_at_ms: Utc::now().timestamp_millis(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_targets_and_parses_tracert_lines() {
        assert!(validate_trace_target("-h").is_err());
        assert!(validate_trace_target("127.0.0.1").is_err());
        assert!(validate_trace_target("localhost").is_err());
        assert_eq!(validate_trace_target("1.1.1.1").unwrap(), "1.1.1.1");
        assert_eq!(validate_trace_target("github.com").unwrap(), "github.com");

        let hop = parse_tracert_line("  4    18 ms    19 ms    20 ms  59.43.18.1").unwrap();
        assert_eq!(hop.hop, 4);
        assert_eq!(hop.ip.as_deref(), Some("59.43.18.1"));
        assert_eq!(hop.avg_rtt_ms, Some(19.0));
        assert!(!hop.timeout);

        let timeout_hop = parse_tracert_line("  5     *        *        *     请求超时。").unwrap();
        assert_eq!(timeout_hop.hop, 5);
        assert!(timeout_hop.timeout);

        assert_eq!(classify_carrier_route("AS4809", "ChinaNet", "59.43.18.1"), "电信 CN2 GIA/GT");
        assert_eq!(classify_carrier_route("AS9929", "Unicom", "218.105.1.1"), "联通 9929 精品");
        assert_eq!(classify_carrier_route("AS58807", "CMIN2", "223.120.1.1"), "移动 CMIN2 精品");
    }
}
