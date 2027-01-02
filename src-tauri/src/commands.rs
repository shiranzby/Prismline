use chrono::Utc;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, State};
use uuid::Uuid;

use crate::apps::{
    extract_and_cache_icon_data_url, extract_app_icon_for_exe, resolve_shortcut_target,
    scan_installed_apps, scan_running_processes,
};
use crate::backup_webdav::{
    build_backup_bundle, restore_backup_bundle, webdav_download_backup_json, webdav_list_backups,
    webdav_upload_backup,
};
use crate::config_guard::{
    safe_apply_runtime_config_with_extensions, validate_with_mihomo_binary_async,
};
use crate::egress_probe::{
    probe_egress_and_ai_with_services, probe_exit_ip_rich_for_url, validate_custom_probe_url,
};
use crate::fonts::{
    delete_custom_font_entry, get_font_inventory, import_custom_font_file,
    read_custom_font_data_url,
};
use crate::mihomo::{
    close_connection, close_connections_for_process,
    fetch_connections_with_totals, fetch_memory_inuse, fetch_proxies, fetch_proxy_providers,
    fetch_rule_providers, flush_fakeip_cache, healthcheck_proxy_provider, scan_geo_assets,
    select_proxy_node, test_group_delay, test_proxy_delay, update_geo_databases,
    update_proxy_provider, update_rule_provider, validate_controller_secret, MihomoManager,
};
use crate::models::{
    AppProxyRule, AppSettings, ChainedProxyRule, CloseConnectionsResult, ConnectionItem,
    ConnectivityTargetResult, CoreReleaseCheck, CoreStatus, CustomFontMeta, DeepNetProbesReport,
    DnsHijackReport, EgressAiProbeReport, ExitIpInfo, FontInventory, GeoAssetInfo,
    InstalledAppInfo, LinkAggregationConfig, LinkAggregationSelftestResult,
    LinkAggregationSnapshot, LiveNicTelemetry, LiveTelemetrySnapshot, MatchKind,
    NicMetricsSnapshot, OverlayMeshConfig, OverlayMeshSnapshot, ProfileMeta, ProfileStore,
    ProxiesSnapshot, TailscaleInstallerInfo,
    ProxyPoolConfig, ProxyProviderView, RepairSnapshotMeta, RouteTarget, RuleProviderView, RunningProcessInfo,
    SixLayerAuditReport, SystemConnectionsSnapshot, TargetLatencyProbe, TelemetrySpeedPoint,
    TrafficBucketWindow, TrafficStatsReport, UserRuleOverride, UwpLoopbackApp, WinDivertStatus,
    BandwidthSpeedtestReport, LiveTrayMetrics, LocalBackupEntry, LogCacheSummary,
    MirrorProbeResult, RouteTraceReport, UnifiedUpdateCheckResult, WebDavBackupEntry,
};
use crate::net_probes::{
    list_uwp_loopback_exemptions, probe_dns_hijack, probe_target_latency, run_deep_net_probes,
};
use crate::probe_worker::{
    collect_transitive_dependents, collect_upstream_auto_groups, extract_probe_topology_from_yaml,
    ProbeMihomoWorker,
};
use crate::proxy_pool::{
    build_batch_pool_entries, load_proxy_pool, save_proxy_pool, validate_proxy_pool_config,
};
use crate::multipath_mux::{
    load_link_aggregation_config, save_link_aggregation_config, validate_link_aggregation_config,
    MultipathMuxManager,
};
use crate::net_monitor::PhysicalNicSample;
use crate::node_monitor::{
    build_ephemeral_hop_chain, evaluate_auto_switch_decision, load_node_monitor_config,
    probe_vps_tcp, save_node_monitor_config, validate_vps_host, MonitorSwitchLogEntry,
    NodeMonitorConfig, NodeMonitorManager, NodeMonitorSnapshot,
};
use crate::overlay_mesh::{
    load_overlay_mesh_config, ping_overlay_peer, preview_overlay_yaml_rules,
    save_overlay_mesh_config, validate_overlay_mesh_config, OverlayMeshManager,
};
use crate::rate_limiter::AppRateLimiterManager;
use crate::startup::startup_log_path;
use crate::wallpaper::{
    clear_custom_wallpaper_in_dir, import_custom_wallpaper_in_dir,
    read_custom_wallpaper_data_url_in_dir,
};
use crate::storage::{
    app_data_dir, atomic_write_str, ensure_dirs, load_app_rules, load_chains, load_custom_nodes,
    load_group_selections, load_profile_store, load_settings, load_snapshots, load_user_rules,
    runtime_config_path, safe_profile_yaml_path, save_app_rules, save_chains, save_custom_nodes,
    save_group_selections, save_profile_store, save_settings, save_user_rules, validate_safe_id,
};
use crate::toolbox::{
    check_exit_ip, execute_safe_repair, resolve_effective_toolbox_proxy_port,
    rollback_repair_snapshot, run_connectivity_matrix_with_targets, run_six_layer_audit_in_dir,
};
use crate::traffic_stats::{is_proxied_chain, TrafficStatsStore};
use crate::windivert::WinDivertEngine;
use crate::yaml_engine::{
    build_offline_proxies_snapshot, build_runtime_yaml, build_runtime_yaml_with_extensions,
    build_runtime_yaml_with_overrides, extract_group_order_from_yaml,
    extract_mux_leg_ports_from_yaml, extract_proxy_servers_from_yaml,
    inject_custom_nodes_into_yaml, inspect_clash_yaml,
    is_valid_private_lan_target, resolve_app_rule_outbounds, validate_app_rule_inputs,
    validate_chain_topology, validate_rule_token, validate_user_rule_override,
};

fn apply_custom_nodes_in_dir(
    base: &Path,
    raw: Option<&str>,
) -> Result<Option<String>, String> {
    let custom_nodes = load_custom_nodes(base);
    inject_custom_nodes_into_yaml(raw, &custom_nodes)
}

const MAX_SUBSCRIPTION_BYTES: usize = 16 * 1024 * 1024;
const TELEMETRY_HISTORY_CAP: usize = 300;
const NIC_TELEMETRY_HISTORY_CAP: usize = 300;
const MINUTE_HISTORY_CAP: usize = 60;

#[derive(Debug, Default)]
struct MinuteAccumulator {
    cur_min_epoch: Option<i64>,
    up_sum: u128,
    down_sum: u128,
    samples: u64,
    points: VecDeque<TelemetrySpeedPoint>,
}

impl MinuteAccumulator {
    fn push(&mut self, ts_ms: i64, up_bps: u64, down_bps: u64) -> Vec<TelemetrySpeedPoint> {
        let min_epoch = ts_ms.div_euclid(60_000);
        match self.cur_min_epoch {
            Some(cur) if min_epoch < cur => {}
            Some(cur) if min_epoch == cur => {
                self.up_sum = self.up_sum.saturating_add(up_bps as u128);
                self.down_sum = self.down_sum.saturating_add(down_bps as u128);
                self.samples = self.samples.saturating_add(1);
                if let Some(last) = self.points.back_mut() {
                    last.ts_ms = ts_ms;
                    last.up_bps = (self.up_sum / self.samples as u128) as u64;
                    last.down_bps = (self.down_sum / self.samples as u128) as u64;
                }
            }
            _ => {
                self.cur_min_epoch = Some(min_epoch);
                self.up_sum = up_bps as u128;
                self.down_sum = down_bps as u128;
                self.samples = 1;
                if self.points.len() >= MINUTE_HISTORY_CAP {
                    self.points.pop_front();
                }
                self.points.push_back(TelemetrySpeedPoint {
                    ts_ms,
                    up_bps,
                    down_bps,
                });
            }
        }
        self.points.iter().cloned().collect()
    }
}

#[derive(Debug, Default)]
struct NicCursorState {
    prev_rx: u64,
    prev_tx: u64,
    prev_ts_ms: i64,
    history: VecDeque<TelemetrySpeedPoint>,
    minute_acc: MinuteAccumulator,
}

#[derive(Debug, Default)]
pub struct TelemetrySpeedTracker {
    prev_up_total: u64,
    prev_down_total: u64,
    prev_ts_ms: i64,
    initialized: bool,
    history: VecDeque<TelemetrySpeedPoint>,
    minute_acc: MinuteAccumulator,
    sys_history: VecDeque<TelemetrySpeedPoint>,
    sys_minute_acc: MinuteAccumulator,
    nic_cursors: HashMap<String, NicCursorState>,
}

impl TelemetrySpeedTracker {
    fn push_point(&mut self, ts_ms: i64, up_bps: u64, down_bps: u64) -> Vec<TelemetrySpeedPoint> {
        if self.history.len() >= TELEMETRY_HISTORY_CAP {
            self.history.pop_front();
        }
        self.history.push_back(TelemetrySpeedPoint {
            ts_ms,
            up_bps,
            down_bps,
        });
        let _ = self.minute_acc.push(ts_ms, up_bps, down_bps);
        self.history.iter().cloned().collect()
    }

    pub fn minute_history(&self) -> Vec<TelemetrySpeedPoint> {
        self.minute_acc.points.iter().cloned().collect()
    }

    pub fn record_stopped(&mut self, ts_ms: i64) -> Vec<TelemetrySpeedPoint> {
        self.initialized = false;
        self.prev_up_total = 0;
        self.prev_down_total = 0;
        self.prev_ts_ms = ts_ms;
        self.push_point(ts_ms, 0, 0)
    }

    pub fn record_nic_samples(
        &mut self,
        ts_ms: i64,
        samples: &[PhysicalNicSample],
    ) -> (
        u64,
        u64,
        Vec<TelemetrySpeedPoint>,
        Vec<TelemetrySpeedPoint>,
        Vec<LiveNicTelemetry>,
    ) {
        if samples.is_empty() && !self.nic_cursors.is_empty() {
            let last_sys = self.sys_history.back().cloned();
            return (
                last_sys.as_ref().map(|p| p.up_bps).unwrap_or(0),
                last_sys.as_ref().map(|p| p.down_bps).unwrap_or(0),
                self.sys_history.iter().cloned().collect(),
                self.sys_minute_acc.points.iter().cloned().collect(),
                Vec::new(),
            );
        }
        let mut seen: HashSet<String> = HashSet::with_capacity(samples.len());
        let mut sys_up: u64 = 0;
        let mut sys_down: u64 = 0;
        let mut nics_out = Vec::with_capacity(samples.len());

        for s in samples {
            seen.insert(s.alias.clone());
            let (up_bps, down_bps, nic_hist, nic_min_hist) = match self.nic_cursors.get_mut(&s.alias) {
                None => {
                    let mut hist = VecDeque::with_capacity(8);
                    hist.push_back(TelemetrySpeedPoint {
                        ts_ms,
                        up_bps: 0,
                        down_bps: 0,
                    });
                    let mut minute_acc = MinuteAccumulator::default();
                    let min_hist = minute_acc.push(ts_ms, 0, 0);
                    self.nic_cursors.insert(
                        s.alias.clone(),
                        NicCursorState {
                            prev_rx: s.rx_bytes,
                            prev_tx: s.tx_bytes,
                            prev_ts_ms: ts_ms,
                            history: hist.clone(),
                            minute_acc,
                        },
                    );
                    (0, 0, hist.into_iter().collect(), min_hist)
                }
                Some(cur) => {
                    if ts_ms <= cur.prev_ts_ms {
                        (
                            cur.history.back().map(|p| p.up_bps).unwrap_or(0),
                            cur.history.back().map(|p| p.down_bps).unwrap_or(0),
                            cur.history.iter().cloned().collect(),
                            cur.minute_acc.points.iter().cloned().collect(),
                        )
                    } else {
                        let (up, down) = if s.rx_bytes >= cur.prev_rx && s.tx_bytes >= cur.prev_tx {
                            let dt_ms = (ts_ms - cur.prev_ts_ms).max(100) as u64;
                            (
                                s.tx_bytes
                                    .saturating_sub(cur.prev_tx)
                                    .saturating_mul(1000)
                                    / dt_ms,
                                s.rx_bytes
                                    .saturating_sub(cur.prev_rx)
                                    .saturating_mul(1000)
                                    / dt_ms,
                            )
                        } else {
                            (0, 0)
                        };
                        cur.prev_rx = s.rx_bytes;
                        cur.prev_tx = s.tx_bytes;
                        cur.prev_ts_ms = ts_ms;
                        if cur.history.len() >= NIC_TELEMETRY_HISTORY_CAP {
                            cur.history.pop_front();
                        }
                        cur.history.push_back(TelemetrySpeedPoint {
                            ts_ms,
                            up_bps: up,
                            down_bps: down,
                        });
                        let min_hist = cur.minute_acc.push(ts_ms, up, down);
                        (up, down, cur.history.iter().cloned().collect(), min_hist)
                    }
                }
            };
            if s.is_physical && s.connected {
                sys_up = sys_up.saturating_add(up_bps);
                sys_down = sys_down.saturating_add(down_bps);
            }
            nics_out.push(LiveNicTelemetry {
                if_index: s.if_index,
                alias: s.alias.clone(),
                is_physical: s.is_physical,
                connected: s.connected,
                up_bps,
                down_bps,
                rx_bytes: s.rx_bytes,
                tx_bytes: s.tx_bytes,
                ipv4: s.ipv4.map(|ip| ip.to_string()),
                ipv6: s.ipv6.map(|ip| ip.to_string()),
                link_speed_mbps: s.link_speed_mbps,
                history: nic_hist,
                minute_history: nic_min_hist,
            });
        }
        self.nic_cursors.retain(|k, _| seen.contains(k));

        if self.sys_history.len() >= TELEMETRY_HISTORY_CAP {
            self.sys_history.pop_front();
        }
        self.sys_history.push_back(TelemetrySpeedPoint {
            ts_ms,
            up_bps: sys_up,
            down_bps: sys_down,
        });
        let sys_min_hist = self.sys_minute_acc.push(ts_ms, sys_up, sys_down);
        (
            sys_up,
            sys_down,
            self.sys_history.iter().cloned().collect(),
            sys_min_hist,
            nics_out,
        )
    }

    pub fn record_sample(
        &mut self,
        ts_ms: i64,
        upload_total: u64,
        download_total: u64,
    ) -> (u64, u64, Vec<TelemetrySpeedPoint>) {
        if self.initialized && ts_ms <= self.prev_ts_ms {
            return (0, 0, self.history.iter().cloned().collect());
        }
        let (up_bps, down_bps) = if self.initialized
            && upload_total >= self.prev_up_total
            && download_total >= self.prev_down_total
        {
            let dt_ms = (ts_ms - self.prev_ts_ms).max(100) as u64;
            let up = upload_total.saturating_sub(self.prev_up_total).saturating_mul(1000) / dt_ms;
            let down = download_total
                .saturating_sub(self.prev_down_total)
                .saturating_mul(1000)
                / dt_ms;
            (up, down)
        } else {
            (0, 0)
        };
        self.prev_up_total = upload_total;
        self.prev_down_total = download_total;
        self.prev_ts_ms = ts_ms;
        self.initialized = true;
        let history = self.push_point(ts_ms, up_bps, down_bps);
        (up_bps, down_bps, history)
    }
}

pub struct AppState {
    pub mihomo: Arc<MihomoManager>,
    pub probe_worker: Arc<ProbeMihomoWorker>,
    pub rate_limiter: Arc<AppRateLimiterManager>,
    pub windivert: Arc<WinDivertEngine>,
    pub traffic_stats: Arc<TrafficStatsStore>,
    pub node_monitor: Arc<NodeMonitorManager>,
    pub multipath_mux: Arc<MultipathMuxManager>,
    pub overlay_mesh: Arc<OverlayMeshManager>,
    pub pac_server: Arc<crate::pac_server::PacServerManager>,
    pub hotkeys: Arc<crate::hotkeys::HotkeyManager>,
    pub telemetry_tracker: Mutex<TelemetrySpeedTracker>,
    pub group_sel_lock: Mutex<()>,
    pub select_proxy_lock: Arc<tokio::sync::Mutex<()>>,
    pub conn_poll_lock: Arc<tokio::sync::Mutex<()>>,
    pub tx_lock: Arc<tokio::sync::Mutex<()>>,
    pub seen_hit_connections: Mutex<HashSet<String>>,
    pub pending_deep_link: Mutex<Option<String>>,
    pub active_wv2_dir: Mutex<Option<PathBuf>>,
    pub startup_app_proxy_drift: Mutex<Option<String>>,
    pub live_tray_metrics: Arc<std::sync::RwLock<LiveTrayMetrics>>,
    pub latest_audit_report: Mutex<Option<SixLayerAuditReport>>,
}

fn is_allowed_subscription_url(url: &url::Url, blocked_ports: &[u16]) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("仅支持 http 或 https 订阅链接".to_string());
    }
    if let Some(host) = url.host_str() {
        let low = host
            .trim_matches(['[', ']'])
            .trim_end_matches('.')
            .to_ascii_lowercase();
        let ec2_metadata_v6 = std::net::Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254);
        if let Ok(ip) = low.parse::<std::net::IpAddr>() {
            match ip {
                std::net::IpAddr::V4(v4) => {
                    let o = v4.octets();
                    if v4.is_unspecified() || (o[0] == 169 && o[1] == 254) {
                        return Err("安全限制：禁止访问链路本地/未指定/元数据地址".to_string());
                    }
                    if v4.is_loopback() {
                        let port = url.port_or_known_default().unwrap_or(0);
                        if blocked_ports.contains(&port) {
                            return Err("安全限制：禁止订阅请求访问内部控制或 PAC 端口".to_string());
                        }
                    }
                }
                std::net::IpAddr::V6(v6) => {
                    let mapped = v6.to_ipv4_mapped();
                    let compat_or_zero = v6.segments()[0] == 0;
                    if v6.is_unspecified()
                        || v6.is_unicast_link_local()
                        || v6 == ec2_metadata_v6
                        || mapped.is_some_and(|m| m.is_unspecified() || (m.octets()[0] == 169 && m.octets()[1] == 254))
                        || (compat_or_zero && !v6.is_loopback())
                    {
                        return Err("安全限制：禁止访问链路本地/未指定/元数据 IPv6 地址".to_string());
                    }
                    if v6.is_loopback() || mapped.is_some_and(|m| m.is_loopback()) {
                        let port = url.port_or_known_default().unwrap_or(0);
                        if blocked_ports.contains(&port) {
                            return Err("安全限制：禁止订阅请求访问内部控制或 PAC 端口".to_string());
                        }
                    }
                }
            }
        } else if low == "localhost" {
            let port = url.port_or_known_default().unwrap_or(0);
            if blocked_ports.contains(&port) {
                return Err("安全限制：禁止订阅请求访问内部控制或 PAC 端口".to_string());
            }
        }
    }
    Ok(())
}

fn build_subscription_redirect_policy(blocked_ports: Vec<u16>) -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("订阅重定向次数过多");
        }
        match is_allowed_subscription_url(attempt.url(), &blocked_ports) {
            Ok(()) => attempt.follow(),
            Err(msg) => attempt.error(msg),
        }
    })
}

impl AppState {
    pub fn for_dir(base: &Path) -> Self {
        let _ = ensure_dirs(base);

        Self {
            mihomo: Arc::new(MihomoManager::default()),
            probe_worker: Arc::new(ProbeMihomoWorker::default()),
            rate_limiter: Arc::new(AppRateLimiterManager::default()),
            windivert: Arc::new(WinDivertEngine::default()),
            traffic_stats: Arc::new(TrafficStatsStore::load_from_dir(base)),
            node_monitor: Arc::new(NodeMonitorManager::default()),
            multipath_mux: Arc::new(MultipathMuxManager::default()),
            overlay_mesh: Arc::new(OverlayMeshManager::default()),
            pac_server: Arc::new(crate::pac_server::PacServerManager::default()),
            hotkeys: Arc::new(crate::hotkeys::HotkeyManager::default()),
            telemetry_tracker: Mutex::new(TelemetrySpeedTracker::default()),
            group_sel_lock: Mutex::new(()),
            select_proxy_lock: Arc::new(tokio::sync::Mutex::new(())),
            conn_poll_lock: Arc::new(tokio::sync::Mutex::new(())),
            tx_lock: Arc::new(tokio::sync::Mutex::new(())),
            seen_hit_connections: Mutex::new(HashSet::new()),
            pending_deep_link: Mutex::new(None),
            active_wv2_dir: Mutex::new(None),
            startup_app_proxy_drift: Mutex::new(None),
            live_tray_metrics: Arc::new(std::sync::RwLock::new(LiveTrayMetrics::default())),
            latest_audit_report: Mutex::new(None),
        }
    }
}

impl Default for AppState {
    fn default() -> Self {
        let base = app_data_dir();
        Self::for_dir(&base)
    }
}

fn norm_win_path(p: &str) -> String {
    p.trim().replace('/', "\\").to_ascii_lowercase()
}

pub fn connection_hits_app_rule(conn: &ConnectionItem, rule: &AppProxyRule) -> bool {
    if !rule.enabled {
        return false;
    }
    if conn.rule.eq_ignore_ascii_case("PROCESS-PATH") {
        let payload = norm_win_path(&conn.rule_payload);
        if payload.is_empty() {
            return false;
        }
        if let Some(ref exe) = rule.exe_path {
            if !exe.trim().is_empty() {
                return payload == norm_win_path(exe);
            }
        }
        return payload == norm_win_path(&rule.match_value);
    }
    if conn.rule.eq_ignore_ascii_case("PROCESS-NAME") {
        let payload = conn.rule_payload.trim().to_ascii_lowercase();
        if payload.is_empty() {
            return false;
        }
        let has_full_path = rule
            .exe_path
            .as_deref()
            .map(|p| p.contains('\\') || p.contains('/'))
            .unwrap_or(false);
        if rule.match_kind == MatchKind::ProcessName || !has_full_path {
            return payload == rule.match_value.trim().to_ascii_lowercase();
        }
    }
    false
}

pub async fn record_rule_hits_from_connections_in_dir(
    base: &Path,
    connections: &[ConnectionItem],
    state: &AppState,
) -> Result<usize, String> {
    let has_unseen_process_hit = {
        let seen = state
            .seen_hit_connections
            .lock()
            .map_err(|_| "命中统计状态锁异常".to_string())?;
        connections.iter().any(|c| {
            !c.id.trim().is_empty()
                && (c.rule.eq_ignore_ascii_case("PROCESS-PATH")
                    || c.rule.eq_ignore_ascii_case("PROCESS-NAME"))
                && !seen.contains(&c.id)
        })
    };
    if !has_unseen_process_hit {
        return Ok(0);
    }

    let _tx = state.tx_lock.lock().await;
    let mut rules = load_app_rules(base);
    if rules.is_empty() {
        return Ok(0);
    }

    let active_ids: HashSet<&str> = connections.iter().map(|c| c.id.as_str()).collect();
    let mut added = 0usize;
    {
        let mut seen = state
            .seen_hit_connections
            .lock()
            .map_err(|_| "命中统计状态锁异常".to_string())?;
        if seen.len() > 4096 {
            seen.retain(|id| active_ids.contains(id.as_str()));
        }
        for conn in connections {
            if conn.id.trim().is_empty()
                || (!conn.rule.eq_ignore_ascii_case("PROCESS-PATH")
                    && !conn.rule.eq_ignore_ascii_case("PROCESS-NAME"))
                || seen.contains(&conn.id)
            {
                continue;
            }
            if let Some(matched_rule) = rules.iter_mut().find(|r| connection_hits_app_rule(conn, r))
            {
                matched_rule.verified_hits = matched_rule.verified_hits.saturating_add(1);
                seen.insert(conn.id.clone());
                added += 1;
            }
        }
    }

    if added > 0 {
        save_app_rules(base, &rules)?;
    }
    Ok(added)
}

fn active_raw_yaml(base: &Path, store: &ProfileStore) -> Option<String> {
    store.active_id.as_deref().and_then(|id| {
        safe_profile_yaml_path(base, id)
            .ok()
            .and_then(|path| fs::read_to_string(path).ok())
    })
}

async fn reconcile_and_apply_full(
    base: &Path,
    raw_yaml: Option<&str>,
    settings: &AppSettings,
    chains: &[ChainedProxyRule],
    rules: &[AppProxyRule],
    user_rules: &[UserRuleOverride],
    state: &AppState,
) -> Result<crate::config_guard::ApplyResult, String> {
    reconcile_and_apply_full_inner(
        base, raw_yaml, settings, chains, rules, user_rules, state, true, true,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn reconcile_and_apply_full_inner(
    base: &Path,
    raw_yaml: Option<&str>,
    settings: &AppSettings,
    chains: &[ChainedProxyRule],
    rules: &[AppProxyRule],
    user_rules: &[UserRuleOverride],
    state: &AppState,
    reconcile_mux: bool,
    replay_selections: bool,
) -> Result<crate::config_guard::ApplyResult, String> {
    reconcile_and_apply_full_opts(
        base,
        raw_yaml,
        settings,
        chains,
        rules,
        user_rules,
        state,
        reconcile_mux,
        replay_selections,
        false,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn reconcile_and_apply_full_opts(
    base: &Path,
    raw_yaml: Option<&str>,
    settings: &AppSettings,
    chains: &[ChainedProxyRule],
    rules: &[AppProxyRule],
    user_rules: &[UserRuleOverride],
    state: &AppState,
    reconcile_mux: bool,
    replay_selections: bool,
    ensure_companions_when_stopped: bool,
) -> Result<crate::config_guard::ApplyResult, String> {
    reconcile_and_apply_full_opts_for_profile(
        base,
        raw_yaml,
        settings,
        chains,
        rules,
        user_rules,
        state,
        reconcile_mux,
        replay_selections,
        ensure_companions_when_stopped,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn reconcile_and_apply_full_opts_for_profile(
    base: &Path,
    raw_yaml: Option<&str>,
    settings: &AppSettings,
    chains: &[ChainedProxyRule],
    rules: &[AppProxyRule],
    user_rules: &[UserRuleOverride],
    state: &AppState,
    reconcile_mux: bool,
    replay_selections: bool,
    ensure_companions_when_stopped: bool,
    active_profile_id_override: Option<Option<&str>>,
) -> Result<crate::config_guard::ApplyResult, String> {
    let pool_cfg = load_proxy_pool(base);
    let mux_cfg = load_link_aggregation_config(base);
    let overlay_cfg = load_overlay_mesh_config(base);
    let core_running_before = state.mihomo.status(base, settings).running;
    let mut extra_excludes = vec![settings.mixed_port, settings.controller_port, 7890, 7891, 7897];
    if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
        extra_excludes.push(settings.pac_port);
    }
    if pool_cfg.enabled {
        for e in &pool_cfg.entries {
            if e.enabled && e.port >= 1024 {
                extra_excludes.push(e.port);
            }
        }
    }
    if mux_cfg.enabled && mux_cfg.listen_port >= 1024 {
        extra_excludes.push(mux_cfg.listen_port);
    }
    if overlay_cfg.effective_easytier_coexist_enabled()
        && overlay_cfg.mode == "single_tun_userspace"
        && overlay_cfg.easytier_socks5_port >= 1024
    {
        extra_excludes.push(overlay_cfg.easytier_socks5_port);
    }
    let store_for_ovr = load_profile_store(base);
    let active_pid_for_ovr = match active_profile_id_override {
        Some(explicit) => explicit,
        None => store_for_ovr.active_id.as_deref(),
    };
    let overridden_raw_owned = {
        let after_ovr = crate::overrides::apply_active_overrides_to_yaml(
            base,
            active_pid_for_ovr,
            raw_yaml.unwrap_or(""),
        )?
        .0;
        let base_opt = if after_ovr.trim().is_empty() {
            None
        } else {
            Some(after_ovr.as_str())
        };
        apply_custom_nodes_in_dir(base, base_opt)?
    };
    let effective_raw_yaml = overridden_raw_owned
        .as_deref()
        .filter(|s| !s.trim().is_empty());
    let outbounds = if settings.app_split_enabled {
        resolve_app_rule_outbounds(effective_raw_yaml, settings, chains, rules)
    } else {
        HashMap::new()
    };
    let rate_bindings = if core_running_before || ensure_companions_when_stopped {
        state
            .rate_limiter
            .reconcile(rules, &outbounds, &extra_excludes)
            .await?
    } else {
        state.rate_limiter.stop_all();
        HashMap::new()
    };
    let apply_res = match safe_apply_runtime_config_with_extensions(
        base,
        effective_raw_yaml,
        settings,
        chains,
        rules,
        user_rules,
        &rate_bindings,
        Some(&pool_cfg),
        Some(&mux_cfg),
        Some(&overlay_cfg),
        &state.mihomo,
    )
    .await
    {
        Ok(res) => res,
        Err(err) => {
            if state.mihomo.status(base, settings).running {
                replay_saved_group_selections(base, settings, state).await;
            }
            return Err(err);
        }
    };
    if replay_selections && state.mihomo.status(base, settings).running {
        replay_saved_group_selections(base, settings, state).await;
    }
    if reconcile_mux {
        let mut blocked_ports = HashSet::from([
            settings.mixed_port,
            settings.controller_port,
            7890u16,
            7891u16,
            7897u16,
        ]);
        if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
            blocked_ports.insert(settings.pac_port);
        }
        for p in extra_excludes {
            blocked_ports.insert(p);
        }
        for rb in rate_bindings.values() {
            blocked_ports.insert(rb.relay_port);
            if let Some(up) = rb.upstream_port {
                blocked_ports.insert(up);
            }
        }
        for &p in apply_res.mux_leg_ports.values() {
            blocked_ports.insert(p);
        }
        if mux_cfg.enabled {
            blocked_ports.insert(mux_cfg.listen_port);
        }
        let core_running = state.mihomo.status(base, settings).running;
        let live_leg_ports = if core_running {
            apply_res.mux_leg_ports.clone()
        } else {
            HashMap::new()
        };
        if let Err(err) = state
            .multipath_mux
            .reconcile(&mux_cfg, live_leg_ports, blocked_ports)
            .await
        {
            state
                .mihomo
                .push_log(format!("[Prismline] 链路聚合同步失败: {}", err));
        }
    }
    Ok(apply_res)
}

fn startup_registration_changed(a: &AppSettings, b: &AppSettings) -> bool {
    if !a.launch_at_login && !b.launch_at_login {
        return false;
    }
    a.launch_at_login != b.launch_at_login
        || a.launch_at_login_elevated != b.launch_at_login_elevated
        || a.silent_autostart != b.silent_autostart
        || a.start_minimized != b.start_minimized
}

fn sync_launch_at_login(base: &Path, settings: &AppSettings) -> Result<(), String> {
    crate::startup::apply_startup_registration(
        base,
        settings.launch_at_login,
        settings.launch_at_login_elevated,
        settings.silent_autostart,
        settings.start_minimized,
    )
}

async fn sync_launch_at_login_or_rollback(
    base: &Path,
    old_settings: &AppSettings,
    settings: &mut AppSettings,
    state: &AppState,
) -> Result<(), String> {
    if !crate::storage::is_live_app_dir(base) || !startup_registration_changed(old_settings, settings) {
        return Ok(());
    }
    let b_reg = base.to_path_buf();
    let s_reg = settings.clone();
    let reg_res = tokio::task::spawn_blocking(move || sync_launch_at_login(&b_reg, &s_reg))
        .await
        .map_err(|e| format!("同步开机自启任务异常: {}", e))
        .and_then(|r| r);
    if let Err(e) = reg_res {
        settings.launch_at_login = old_settings.launch_at_login;
        settings.launch_at_login_elevated = old_settings.launch_at_login_elevated;
        settings.silent_autostart = old_settings.silent_autostart;
        settings.start_minimized = old_settings.start_minimized;
        let _ = save_settings(base, settings);
        state
            .mihomo
            .push_log(format!("[Prismline] 更新开机自启失败，已回滚自启选项: {}", e));
        return Err(format!("更新开机自启失败: {}", e));
    }
    Ok(())
}

async fn reconcile_mux_for_apply(
    base: &Path,
    settings: &AppSettings,
    mux_cfg: &LinkAggregationConfig,
    mux_leg_ports: &HashMap<String, u16>,
    pool_cfg: &ProxyPoolConfig,
    state: &AppState,
) -> Result<(), String> {
    let mut blocked_ports = HashSet::from([
        settings.mixed_port,
        settings.controller_port,
        7890u16,
        7891u16,
        7897u16,
    ]);
    if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
        blocked_ports.insert(settings.pac_port);
    }
    for p in state.rate_limiter.all_reserved_ports() {
        blocked_ports.insert(p);
    }
    if pool_cfg.enabled {
        for e in &pool_cfg.entries {
            if e.enabled && e.port >= 1024 {
                blocked_ports.insert(e.port);
            }
        }
    }
    for &p in mux_leg_ports.values() {
        blocked_ports.insert(p);
    }
    if mux_cfg.enabled {
        blocked_ports.insert(mux_cfg.listen_port);
    }
    let overlay_cfg = load_overlay_mesh_config(base);
    if overlay_cfg.effective_easytier_coexist_enabled()
        && overlay_cfg.mode == "single_tun_userspace"
        && overlay_cfg.easytier_socks5_port >= 1024
    {
        blocked_ports.insert(overlay_cfg.easytier_socks5_port);
    }
    let core_running = state.mihomo.status(base, settings).running;
    let live_leg_ports = if core_running {
        mux_leg_ports.clone()
    } else {
        HashMap::new()
    };
    state
        .multipath_mux
        .reconcile(mux_cfg, live_leg_ports, blocked_ports)
        .await
}

async fn apply_current_state_unlocked(
    base: &Path,
    state: &AppState,
) -> Result<crate::config_guard::ApplyResult, String> {
    apply_current_state_opts_unlocked(base, state, false).await
}

async fn apply_current_state_opts_unlocked(
    base: &Path,
    state: &AppState,
    ensure_companions_when_stopped: bool,
) -> Result<crate::config_guard::ApplyResult, String> {
    let settings = load_settings(base);
    let store = load_profile_store(base);
    let chains = load_chains(base);
    let rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    let raw = active_raw_yaml(base, &store);
    let res = reconcile_and_apply_full_opts(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &rules,
        &user_rules,
        state,
        true,
        true,
        ensure_companions_when_stopped,
    )
    .await?;
    state.windivert.update_plans(res.listener_plans.clone());
    Ok(res)
}

pub(crate) fn validate_settings_input(settings: &AppSettings) -> Result<(), String> {
    if settings.mixed_port < 1024 {
        return Err("Mixed 代理端口必须在 1024 - 65535 之间".to_string());
    }
    if settings.controller_port < 1024 {
        return Err("外部控制器端口必须在 1024 - 65535 之间".to_string());
    }
    if settings.mixed_port == settings.controller_port {
        return Err("Mixed 代理端口与外部控制器端口不能相同".to_string());
    }
    validate_controller_secret(&settings.controller_secret)?;
    if !matches!(settings.proxy_mode.as_str(), "rule" | "global" | "direct") {
        return Err(format!("无效代理模式: {}", settings.proxy_mode));
    }
    if !matches!(settings.dns_enhanced_mode.as_str(), "redir-host" | "fake-ip") {
        return Err(format!("无效 DNS 映射模式: {}", settings.dns_enhanced_mode));
    }
    if settings.advanced.sidebar_width < 180 || settings.advanced.sidebar_width > 320 {
        return Err("侧边栏宽度必须在 180 - 320 px 之间".to_string());
    }
    if settings.advanced.tun_mtu < 576 {
        return Err("TUN MTU 不能小于 576".to_string());
    }
    if !matches!(
        settings.app_split_mode.trim().to_ascii_lowercase().as_str(),
        "auto" | "whitelist" | "blacklist"
    ) {
        return Err(format!("无效应用分流模式: {}", settings.app_split_mode));
    }
    let reject_reserved_default = |label: &str, name: &str| -> Result<(), String> {
        let cleaned = validate_rule_token(label, name)?;
        let upper = cleaned.to_ascii_uppercase();
        if matches!(upper.as_str(), "DIRECT" | "REJECT" | "GLOBAL") {
            return Err(format!("{} 不能使用保留出口: {}", label, cleaned));
        }
        Ok(())
    };
    if !settings.app_default_proxy_group.trim().is_empty() {
        reject_reserved_default("默认代理组", &settings.app_default_proxy_group)?;
    }
    if let Some(ref target) = settings.app_default_proxy_target {
        match target {
            RouteTarget::ProxyGroup { group } => {
                reject_reserved_default("默认代理组", group)?;
            }
            RouteTarget::ProxyNode { group, node } => {
                if !group.trim().is_empty() {
                    reject_reserved_default("默认节点所属策略组", group)?;
                }
                reject_reserved_default("默认锁定节点", node)?;
            }
            _ => {
                return Err("默认代理出口仅支持跟随策略组或锁定具体节点".to_string());
            }
        }
    }
    if settings.direct_bypass_lan_targets.len() > 32 {
        return Err("局域网旁路目标最多允许 32 条".to_string());
    }
    for target in &settings.direct_bypass_lan_targets {
        validate_rule_token("局域网旁路目标", target)?;
        if !is_valid_private_lan_target(target) {
            return Err(format!(
                "局域网旁路目标仅允许私有 IP/CIDR（如 192.168.10.0/24 或 10.0.0.1:445）: {}",
                target
            ));
        }
    }
    if !settings.delay_test_url.trim().is_empty() {
        validate_custom_probe_url(settings.delay_test_url.trim())
            .map_err(|e| format!("测速地址无效: {}", e))?;
    }
    let loader = settings.advanced.geodata_loader.trim();
    if !loader.is_empty()
        && !loader.eq_ignore_ascii_case("standard")
        && !loader.eq_ignore_ascii_case("memconservative")
    {
        return Err(format!("无效 geodata-loader 模式: {}", loader));
    }
    let mode_norm = settings.system_proxy_mode.trim().to_ascii_lowercase();
    if !matches!(mode_norm.as_str(), "" | "off" | "manual" | "pac") {
        return Err(format!("无效系统代理模式: {}", settings.system_proxy_mode));
    }
    if settings.pac_port < 1024 || settings.pac_port == 65535 {
        return Err("PAC 服务端口必须在 1024 - 65534 之间".to_string());
    }
    if settings.effective_system_proxy_mode() == "pac" {
        if settings.pac_port == settings.mixed_port || settings.pac_port == settings.controller_port
        {
            return Err("PAC 服务端口不能与 Mixed 或控制器端口相同".to_string());
        }
        if matches!(settings.pac_port, 7890 | 7891 | 7897) {
            return Err("PAC 服务端口不能占用保留端口 7890/7891/7897".to_string());
        }
    }
    if settings.pac_custom_bypass.len() > 64 {
        return Err("PAC 自定义直连规则最多允许 64 条".to_string());
    }
    for item in &settings.pac_custom_bypass {
        let trimmed = item.trim();
        if trimmed.len() > 256
            || trimmed
                .chars()
                .any(|c| c.is_control() || matches!(c, '\0' | '\u{2028}' | '\u{2029}'))
        {
            return Err("PAC 自定义直连规则包含非法字符或超过 256 字符".to_string());
        }
    }
    crate::hotkeys::validate_hotkey_config(&settings.hotkeys)?;
    for (label, raw) in [
        ("geox-url.geoip", settings.advanced.geox_geoip_url.trim()),
        ("geox-url.geosite", settings.advanced.geox_geosite_url.trim()),
        ("geox-url.mmdb", settings.advanced.geox_mmdb_url.trim()),
        ("geox-url.asn", settings.advanced.geox_asn_url.trim()),
    ] {
        if !raw.is_empty() {
            validate_custom_probe_url(raw).map_err(|e| format!("{} 无效: {}", label, e))?;
        }
    }
    Ok(())
}

fn settings_affect_runtime_yaml(old: &AppSettings, new: &AppSettings) -> bool {
    old.mixed_port != new.mixed_port
        || old.controller_port != new.controller_port
        || old.controller_secret != new.controller_secret
        || old.proxy_mode != new.proxy_mode
        || old.dns_enhanced_mode != new.dns_enhanced_mode
        || old.dns_override_protection != new.dns_override_protection
        || old.custom_nameservers != new.custom_nameservers
        || old.engine_mode != new.engine_mode
        || old.tun_enabled != new.tun_enabled
        || normalize_opt_path(old.mihomo_path.as_deref())
            != normalize_opt_path(new.mihomo_path.as_deref())
        || old.app_split_enabled != new.app_split_enabled
        || old.app_split_mode != new.app_split_mode
        || old.app_default_proxy_group != new.app_default_proxy_group
        || old.app_default_proxy_target != new.app_default_proxy_target
        || old.app_tun_integration != new.app_tun_integration
        || old.direct_bypass_lan_targets != new.direct_bypass_lan_targets
        || old.direct_bypass_exclude_gateway != new.direct_bypass_exclude_gateway
        || old.advanced.allow_lan != new.advanced.allow_lan
        || old.advanced.ipv6 != new.advanced.ipv6
        || old.advanced.log_level != new.advanced.log_level
        || old.advanced.find_process_mode != new.advanced.find_process_mode
        || old.advanced.unified_delay != new.advanced.unified_delay
        || old.advanced.tcp_concurrent != new.advanced.tcp_concurrent
        || old.advanced.sniffer_enabled != new.advanced.sniffer_enabled
        || old.advanced.tun_stack != new.advanced.tun_stack
        || old.advanced.tun_mtu != new.advanced.tun_mtu
        || old.advanced.tun_strict_route != new.advanced.tun_strict_route
        || old.advanced.geodata_mode != new.advanced.geodata_mode
        || old.advanced.geodata_loader != new.advanced.geodata_loader
        || old.advanced.geo_auto_update != new.advanced.geo_auto_update
        || old.advanced.geo_update_interval_hours != new.advanced.geo_update_interval_hours
        || old.advanced.geox_geoip_url != new.advanced.geox_geoip_url
        || old.advanced.geox_geosite_url != new.advanced.geox_geosite_url
        || old.advanced.geox_mmdb_url != new.advanced.geox_mmdb_url
        || old.advanced.geox_asn_url != new.advanced.geox_asn_url
}

fn validate_settings_ports_against_extensions(
    base: &Path,
    settings: &AppSettings,
    state: &AppState,
) -> Result<(), String> {
    let pac_check = settings.effective_system_proxy_mode() == "pac";
    if pac_check && (settings.pac_port == 7890 || settings.pac_port == 7891 || settings.pac_port == 7897) {
        return Err("PAC 服务端口不能占用保留端口 7890/7891/7897".to_string());
    }
    let pool_cfg = load_proxy_pool(base);
    if pool_cfg.enabled {
        for e in &pool_cfg.entries {
            if e.enabled
                && (e.port == settings.mixed_port
                    || e.port == settings.controller_port
                    || (pac_check && e.port == settings.pac_port))
            {
                return Err(format!(
                    "端口与已启用代理池入口「{}」(:{}) 冲突",
                    e.proxy_name, e.port
                ));
            }
        }
    }
    let mux_cfg = load_link_aggregation_config(base);
    if mux_cfg.enabled
        && (mux_cfg.listen_port == settings.mixed_port
            || mux_cfg.listen_port == settings.controller_port
            || (pac_check && mux_cfg.listen_port == settings.pac_port))
    {
        return Err(format!(
            "端口与已启用链路聚合监听端口 :{} 冲突",
            mux_cfg.listen_port
        ));
    }
    let ov_cfg = load_overlay_mesh_config(base);
    if ov_cfg.effective_easytier_coexist_enabled()
        && ov_cfg.mode == "single_tun_userspace"
        && (ov_cfg.easytier_socks5_port == settings.mixed_port
            || ov_cfg.easytier_socks5_port == settings.controller_port
            || (pac_check && ov_cfg.easytier_socks5_port == settings.pac_port))
    {
        return Err(format!(
            "端口与已启用异地组网 EasyTier SOCKS5 端口 :{} 冲突",
            ov_cfg.easytier_socks5_port
        ));
    }
    let rl_ports = state.rate_limiter.all_reserved_ports();
    if rl_ports.contains(&settings.mixed_port)
        || rl_ports.contains(&settings.controller_port)
        || (pac_check && rl_ports.contains(&settings.pac_port))
    {
        return Err("端口与当前限速中继端口冲突".to_string());
    }
    Ok(())
}

fn backup_managed_binary(base: &Path) -> Option<(PathBuf, PathBuf)> {
    let own_bin = base.join("bin").join("mihomo.exe");
    let own_bin_bak = base.join("bin").join("mihomo.exe.rollback.bak");
    if own_bin.is_file() && fs::copy(&own_bin, &own_bin_bak).is_ok() {
        Some((own_bin_bak, own_bin))
    } else {
        None
    }
}

fn restore_managed_binary(backup: Option<(PathBuf, PathBuf)>) {
    if let Some((bak, own_bin)) = backup {
        if bak.is_file() {
            if fs::rename(&bak, &own_bin).is_err() {
                let _ = fs::copy(&bak, &own_bin);
                let _ = fs::remove_file(&bak);
            }
        }
    }
}

fn discard_managed_binary_backup(backup: Option<(PathBuf, PathBuf)>) {
    if let Some((bak, _)) = backup {
        let _ = fs::remove_file(&bak);
    }
}

fn normalize_opt_path(p: Option<&str>) -> Option<String> {
    p.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SubscriptionQuota {
    pub upload_bytes: Option<u64>,
    pub download_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub expire_ts: Option<i64>,
}

pub fn parse_subscription_userinfo(raw: &str) -> SubscriptionQuota {
    let mut quota = SubscriptionQuota::default();
    for segment in raw.split([';', ',']) {
        for part in segment.split_whitespace() {
            if let Some((k, v)) = part.split_once('=') {
                let key = k.trim().to_ascii_lowercase();
                let val = v.trim();
                match key.as_str() {
                    "upload" => quota.upload_bytes = val.parse::<u64>().ok(),
                    "download" => quota.download_bytes = val.parse::<u64>().ok(),
                    "total" => quota.total_bytes = val.parse::<u64>().ok(),
                    "expire" => quota.expire_ts = val.parse::<i64>().ok(),
                    _ => {}
                }
            }
        }
    }
    quota
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SubscriptionMetaHeaders {
    pub quota: SubscriptionQuota,
    pub title: Option<String>,
    pub update_interval_hours: Option<u64>,
    pub web_page_url: Option<String>,
}

fn decode_base64_utf8(input: &str) -> Option<String> {
    let clean: String = input.trim().chars().filter(|c| !c.is_whitespace()).collect();
    if clean.is_empty() {
        return None;
    }
    let mut vals: Vec<u8> = Vec::with_capacity(clean.len());
    for ch in clean.bytes() {
        if ch == b'=' {
            break;
        }
        let v = match ch {
            b'A'..=b'Z' => ch - b'A',
            b'a'..=b'z' => ch - b'a' + 26,
            b'0'..=b'9' => ch - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        };
        vals.push(v);
    }
    if vals.is_empty() {
        return None;
    }
    let mut bytes = Vec::with_capacity((vals.len() * 3) / 4 + 1);
    let mut i = 0;
    while i < vals.len() {
        let a = vals[i];
        let b = *vals.get(i + 1)?;
        bytes.push((a << 2) | (b >> 4));
        if let Some(&c) = vals.get(i + 2) {
            bytes.push((b << 4) | (c >> 2));
            if let Some(&d) = vals.get(i + 3) {
                bytes.push((c << 6) | d);
            }
        }
        i += 4;
    }
    let text = String::from_utf8(bytes).ok()?;
    let trimmed = text.trim().to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

pub fn parse_profile_title_header(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some((prefix, rest)) = trimmed.split_once(':') {
        if prefix.trim().eq_ignore_ascii_case("base64") {
            return decode_base64_utf8(rest);
        }
    }
    Some(trimmed.to_string())
}

fn percent_decode_utf8(raw: &str) -> Option<String> {
    let src = raw.as_bytes();
    let mut out = Vec::with_capacity(src.len());
    let mut i = 0;
    while i < src.len() {
        if src[i] == b'%' && i + 2 < src.len() {
            let h1 = (src[i + 1] as char).to_digit(16);
            let h2 = (src[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a * 16 + b) & 0xff) as u8);
                i += 3;
                continue;
            }
        }
        out.push(src[i]);
        i += 1;
    }
    String::from_utf8(out).ok()
}

fn clean_subscription_filename(raw: &str) -> Option<String> {
    let unquoted = raw.trim().trim_matches('"').trim_matches('\'').trim();
    let leaf = unquoted
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(unquoted)
        .trim();
    if leaf.is_empty() {
        return None;
    }
    let lower = leaf.to_ascii_lowercase();
    let stripped = if lower.ends_with(".yaml") {
        &leaf[..leaf.len() - 5]
    } else if lower.ends_with(".yml") {
        &leaf[..leaf.len() - 4]
    } else {
        leaf
    };
    let final_name = stripped.trim();
    if final_name.is_empty() {
        None
    } else {
        Some(final_name.to_string())
    }
}

pub fn parse_content_disposition_filename(raw: &str) -> Option<String> {
    let mut fallback: Option<String> = None;
    for part in raw.split(';') {
        let trimmed = part.trim();
        let lower = trimmed.to_ascii_lowercase();
        if let Some(idx) = lower.strip_prefix("filename*=") {
            let raw_val = &trimmed[trimmed.len() - idx.len()..];
            let cleaned = raw_val.trim().trim_matches('"');
            let encoded = if let Some((_, after)) = cleaned.split_once("''") {
                after
            } else {
                cleaned
            };
            if let Some(decoded) = percent_decode_utf8(encoded) {
                if let Some(name) = clean_subscription_filename(&decoded) {
                    return Some(name);
                }
            }
        } else if let Some(idx) = lower.strip_prefix("filename=") {
            let raw_val = &trimmed[trimmed.len() - idx.len()..];
            if let Some(name) = clean_subscription_filename(raw_val) {
                fallback = Some(name);
            }
        }
    }
    fallback
}

pub fn parse_web_page_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if let Ok(u) = url::Url::parse(trimmed) {
        if matches!(u.scheme(), "http" | "https") {
            return Some(u.to_string());
        }
    }
    None
}

async fn fetch_subscription_yaml(
    raw_url: &str,
    proxy_port: Option<u16>,
    blocked_ports: &[u16],
) -> Result<(String, SubscriptionMetaHeaders), String> {
    let trimmed = raw_url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("订阅地址格式无效: {}", e))?;
    let blocked_ports = blocked_ports.to_vec();
    is_allowed_subscription_url(&parsed, &blocked_ports)?;

    let req_client = if let Some(port) = proxy_port {
        let proxy_url = format!("http://127.0.0.1:{}", port);
        let proxy = reqwest::Proxy::all(&proxy_url)
            .map_err(|e| format!("构造代理拉取客户端失败 ({}): {}", proxy_url, e))?;
        reqwest::Client::builder()
            .proxy(proxy)
            .redirect(build_subscription_redirect_policy(blocked_ports))
            .timeout(Duration::from_secs(20))
            .user_agent("clash-verge/v2.0")
            .build()
            .map_err(|e| format!("创建订阅拉取客户端失败: {}", e))?
    } else {
        reqwest::Client::builder()
            .no_proxy()
            .redirect(build_subscription_redirect_policy(blocked_ports))
            .timeout(Duration::from_secs(20))
            .user_agent("clash-verge/v2.0")
            .build()
            .map_err(|e| format!("创建订阅拉取客户端失败: {}", e))?
    };

    let mut resp = req_client
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("下载订阅失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("订阅地址返回 HTTP {}", resp.status()));
    }
    let headers = resp.headers();
    let quota = headers
        .get("subscription-userinfo")
        .and_then(|v| v.to_str().ok())
        .map(parse_subscription_userinfo)
        .unwrap_or_default();
    let title = headers
        .get("profile-title")
        .and_then(|v| v.to_str().ok())
        .and_then(parse_profile_title_header)
        .or_else(|| {
            headers
                .get("content-disposition")
                .and_then(|v| v.to_str().ok())
                .and_then(parse_content_disposition_filename)
        });
    let update_interval_hours = headers
        .get("profile-update-interval")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .filter(|&h| h > 0)
        .map(|h| h.clamp(1, 8760));
    let web_page_url = headers
        .get("profile-web-page-url")
        .and_then(|v| v.to_str().ok())
        .and_then(parse_web_page_url);

    let meta_headers = SubscriptionMetaHeaders {
        quota,
        title,
        update_interval_hours,
        web_page_url,
    };

    if let Some(len) = resp.content_length() {
        if len > MAX_SUBSCRIPTION_BYTES as u64 {
            return Err(format!(
                "订阅文件体积过大（{} 字节，上限 {} MB）",
                len,
                MAX_SUBSCRIPTION_BYTES / (1024 * 1024)
            ));
        }
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("读取订阅响应流失败: {}", e))?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_SUBSCRIPTION_BYTES {
            return Err(format!(
                "订阅内容超过 {} MB 体积上限，已中止下载",
                MAX_SUBSCRIPTION_BYTES / (1024 * 1024)
            ));
        }
        bytes.extend_from_slice(&chunk);
    }

    if bytes.is_empty() {
        return Err("订阅返回内容为空".to_string());
    }

    let text = String::from_utf8(bytes).map_err(|_| "订阅内容不是有效的 UTF-8 文本".to_string())?;
    Ok((text, meta_headers))
}

pub(crate) async fn reconcile_pac_server_in_dir(
    base: &Path,
    settings: &AppSettings,
    core_running: bool,
    state: &AppState,
) -> Result<(), String> {
    let want_pac = core_running && settings.effective_system_proxy_mode() == "pac";
    let ov_cfg = load_overlay_mesh_config(base);
    let mut ov_domains = Vec::new();
    if ov_cfg.effective_easytier_coexist_enabled() {
        ov_domains.extend(crate::overlay_mesh::effective_easytier_domains(&ov_cfg));
    }
    if ov_cfg.effective_tailscale_coexist_enabled() {
        for d in crate::overlay_mesh::effective_tailscale_domains(&ov_cfg) {
            if !ov_domains.iter().any(|x| x.eq_ignore_ascii_case(&d)) {
                ov_domains.push(d);
            }
        }
    }
    let script = crate::pac_server::generate_pac_script(
        settings.mixed_port,
        &settings.pac_custom_bypass,
        &settings.direct_bypass_lan_targets,
        &ov_domains,
    );
    let bound = state
        .pac_server
        .reconcile(want_pac, settings.pac_port, script)
        .await?;
    if want_pac && bound.is_none() {
        return Err("PAC 服务启动已被中止".to_string());
    }
    Ok(())
}

async fn reconcile_pac_and_sysproxy_in_dir(
    base: &Path,
    settings: &AppSettings,
    core_running: bool,
    state: &AppState,
) {
    let want_pac = core_running && settings.effective_system_proxy_mode() == "pac";
    if want_pac {
        let pac_ok = reconcile_pac_server_in_dir(base, settings, true, state)
            .await
            .map_err(|e| {
                crate::startup::append_startup_log(base, &format!("pac reconcile failed: {}", e));
            })
            .is_ok();
        let _ = crate::sysproxy::reconcile_system_proxy_if_live_app_dir(base, settings, pac_ok);
    } else {
        // Clear/restore AutoConfigURL BEFORE stopping the PAC HTTP listener so WinINet never sees a dead URL.
        let _ = crate::sysproxy::reconcile_system_proxy_if_live_app_dir(base, settings, core_running);
        state.pac_server.stop();
    }
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PacScriptPreview {
    pub pac_url: String,
    pub script: String,
    pub running: bool,
    pub mode: String,
}

#[tauri::command]
pub fn get_pac_script_preview_cmd(state: State<'_, AppState>) -> PacScriptPreview {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let ov_cfg = load_overlay_mesh_config(&base);
    let mut ov_domains = Vec::new();
    if ov_cfg.effective_easytier_coexist_enabled() {
        ov_domains.extend(crate::overlay_mesh::effective_easytier_domains(&ov_cfg));
    }
    if ov_cfg.effective_tailscale_coexist_enabled() {
        for d in crate::overlay_mesh::effective_tailscale_domains(&ov_cfg) {
            if !ov_domains.iter().any(|x| x.eq_ignore_ascii_case(&d)) {
                ov_domains.push(d);
            }
        }
    }
    let script = crate::pac_server::generate_pac_script(
        settings.mixed_port,
        &settings.pac_custom_bypass,
        &settings.direct_bypass_lan_targets,
        &ov_domains,
    );
    PacScriptPreview {
        pac_url: crate::pac_server::build_pac_url(settings.pac_port),
        script,
        running: state.pac_server.is_running(),
        mode: settings.effective_system_proxy_mode().to_string(),
    }
}

pub async fn save_settings_in_dir(
    base: &Path,
    settings: AppSettings,
    state: &AppState,
) -> Result<AppSettings, String> {
    validate_settings_input(&settings)?;
    let _tx = state.tx_lock.lock().await;
    save_settings_unlocked(base, settings, state).await
}

pub async fn mutate_settings_in_dir<F>(
    base: &Path,
    state: &AppState,
    mutate: F,
) -> Result<AppSettings, String>
where
    F: FnOnce(&mut AppSettings),
{
    let _tx = state.tx_lock.lock().await;
    let mut settings = load_settings(base);
    mutate(&mut settings);
    validate_settings_input(&settings)?;
    save_settings_unlocked(base, settings, state).await
}

async fn save_settings_unlocked(
    base: &Path,
    mut settings: AppSettings,
    state: &AppState,
) -> Result<AppSettings, String> {
    ensure_dirs(base)?;

    let old_settings = load_settings(base);
    let old_path = normalize_opt_path(old_settings.mihomo_path.as_deref());
    let new_path = normalize_opt_path(settings.mihomo_path.as_deref());
    let path_changed = new_path != old_path;

    if path_changed {
        if let Some(ref p) = new_path {
            if !Path::new(p).is_file() {
                return Err(format!("指定的 Mihomo 内核文件不存在: {}", p));
            }
        }
    }

    if old_settings.mixed_port != settings.mixed_port
        || old_settings.controller_port != settings.controller_port
        || old_settings.pac_port != settings.pac_port
        || old_settings.effective_system_proxy_mode() != settings.effective_system_proxy_mode()
    {
        validate_settings_ports_against_extensions(base, &settings, state)?;
    }

    settings.system_proxy_mode = settings.effective_system_proxy_mode().to_string();
    settings.normalize_engine_mode();
    settings.normalize_r114_fields();
    settings.sync_app_default_fields();
    state.mihomo.set_log_runtime_config(base.to_path_buf(), &settings);
    crate::hotkeys::normalize_hotkey_config(&mut settings.hotkeys);
    let port_changed = old_settings.mixed_port != settings.mixed_port;
    let was_running = state.mihomo.status(base, &old_settings).running;
    if !path_changed && !settings_affect_runtime_yaml(&old_settings, &settings) {
        settings.advanced.normalize();
        settings.normalize_pac_fields();
        let want_pac = was_running && settings.effective_system_proxy_mode() == "pac";
        if want_pac {
            reconcile_pac_server_in_dir(base, &settings, true, state).await?;
            if let Err(save_err) = save_settings(base, &settings) {
                let _ = reconcile_pac_server_in_dir(base, &old_settings, was_running, state).await;
                return Err(save_err);
            }
            sync_launch_at_login_or_rollback(base, &old_settings, &mut settings, state).await?;
            if let Err(e) = crate::sysproxy::reconcile_system_proxy_if_live_app_dir(base, &settings, true) {
                state.mihomo.push_log(format!("[Prismline] 同步系统代理失败: {}", e));
            }
        } else {
            save_settings(base, &settings)?;
            sync_launch_at_login_or_rollback(base, &old_settings, &mut settings, state).await?;
            reconcile_pac_and_sysproxy_in_dir(base, &settings, was_running, state).await;
        }
        return Ok(settings);
    }

    let store = load_profile_store(base);
    let chains = load_chains(base);
    let rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    let raw = active_raw_yaml(base, &store);

    let needs_core_restart = was_running
        && (old_settings.controller_port != settings.controller_port
            || old_settings.controller_secret != settings.controller_secret
            || path_changed);

    if !needs_core_restart {
        let runtime_path = runtime_config_path(base);
        let prev_runtime = fs::read_to_string(&runtime_path).ok();
        settings.advanced.normalize();
        settings.normalize_pac_fields();
        let want_pac = was_running && settings.effective_system_proxy_mode() == "pac";

        // Bind/update PAC listener BEFORE hot-reloading mihomo so bind failure never creates split-brain state.
        if want_pac {
            reconcile_pac_server_in_dir(base, &settings, true, state).await?;
        }

        // Validate candidate YAML with the target mihomo binary BEFORE touching bin/mihomo.exe
        let res = match reconcile_and_apply_full(
            base,
            raw.as_deref(),
            &settings,
            &chains,
            &rules,
            &user_rules,
            state,
        )
        .await
        {
            Ok(res) => res,
            Err(err) => {
                if want_pac {
                    let _ = reconcile_pac_server_in_dir(base, &old_settings, was_running, state).await;
                }
                return Err(err);
            }
        };

        if path_changed && new_path.is_some() {
            state.probe_worker.stop();
            let bin_backup = backup_managed_binary(base);
            if let Err(sync_err) =
                MihomoManager::sync_managed_binary(base, settings.mihomo_path.as_deref())
            {
                restore_managed_binary(bin_backup);
                if let Some(ref prev) = prev_runtime {
                    let _ = atomic_write_str(&runtime_path, prev);
                }
                if want_pac {
                    let _ = reconcile_pac_server_in_dir(base, &old_settings, was_running, state).await;
                }
                return Err(sync_err);
            }
            discard_managed_binary_backup(bin_backup);
        }

        state.windivert.update_plans(res.listener_plans);
        if let Err(save_err) = save_settings(base, &settings) {
            if want_pac {
                let _ = reconcile_pac_server_in_dir(base, &old_settings, was_running, state).await;
            }
            return Err(save_err);
        }
        if port_changed && !crate::storage::is_isolated_data_dir(base) {
            let base_sync = base.to_path_buf();
            let target_port = settings.mixed_port;
            if let Ok(sync_res) = tokio::task::spawn_blocking(move || {
                let sync_rules = load_app_rules(&base_sync);
                let mut sync_env = crate::app_proxy_sync::AppProxySyncEnv::from_system(&sync_rules);
                sync_env.skip_live_processes = true;
                sync_env.mock_processes = Some(Vec::new());
                let res = crate::app_proxy_sync::sync_managed_apps_in_dir(
                    &base_sync,
                    &sync_env,
                    target_port,
                );
                let next_drift = if res.updated_count > 0 {
                    Some(crate::app_proxy_sync::inspect_startup_drift(
                        &base_sync,
                        &sync_env,
                        target_port,
                    ))
                } else {
                    None
                };
                (res, next_drift)
            })
            .await
            {
                let (sync_res, next_drift) = sync_res;
                if sync_res.updated_count > 0 || sync_res.failed_count > 0 {
                    state.mihomo.push_log(format!(
                        "[Prismline] 端口变更自动同步应用代理: 更新 {}，跳过 {}，失败 {}",
                        sync_res.updated_count, sync_res.skipped_count, sync_res.failed_count
                    ));
                }
                if let Some(drift_val) = next_drift {
                    if let Ok(mut slot) = state.startup_app_proxy_drift.lock() {
                        *slot = drift_val;
                    }
                }
            }
        }
        sync_launch_at_login_or_rollback(base, &old_settings, &mut settings, state).await?;
        if want_pac {
            if let Err(e) = crate::sysproxy::reconcile_system_proxy_if_live_app_dir(base, &settings, true) {
                state.mihomo.push_log(format!("[Prismline] 同步系统代理失败: {}", e));
            }
        } else {
            reconcile_pac_and_sysproxy_in_dir(base, &settings, was_running, state).await;
        }
        let only_proxy_mode_changed = old_settings.proxy_mode != settings.proxy_mode
            && !settings_affect_runtime_yaml(
                &old_settings,
                &AppSettings {
                    proxy_mode: old_settings.proxy_mode.clone(),
                    ..settings.clone()
                },
            );
        if !only_proxy_mode_changed {
            state.probe_worker.clear_ippure_cache();
        }
        return Ok(settings);
    }

    // Core is running and controller port/secret or mihomo binary changed:
    // 1. Pre-validate new YAML before interrupting live traffic
    let pool_cfg = load_proxy_pool(base);
    let mux_cfg = load_link_aggregation_config(base);
    let overlay_cfg = load_overlay_mesh_config(base);
    let store_for_pre = load_profile_store(base);
    let pre_raw_owned = {
        let after_ovr = crate::overrides::apply_active_overrides_to_yaml(
            base,
            store_for_pre.active_id.as_deref(),
            raw.as_deref().unwrap_or(""),
        )?
        .0;
        let base_opt = if after_ovr.trim().is_empty() {
            None
        } else {
            Some(after_ovr.as_str())
        };
        apply_custom_nodes_in_dir(base, base_opt)?
    };
    let active_rate_bindings = state.rate_limiter.active_ports_map();
    let synthesized = build_runtime_yaml_with_extensions(
        pre_raw_owned.as_deref().filter(|s| !s.trim().is_empty()),
        &settings,
        &chains,
        &rules,
        &user_rules,
        &active_rate_bindings,
        Some(&pool_cfg),
        Some(&mux_cfg),
        Some(&overlay_cfg),
    )?;
    let candidate_path = base
        .join("work")
        .join(format!("settings-candidate-{}.yaml", Uuid::new_v4().simple()));
    atomic_write_str(&candidate_path, &synthesized.yaml_text)?;
    if let Some(bin) = MihomoManager::resolve_binary(base, settings.mihomo_path.as_deref()) {
        let val_res =
            validate_with_mihomo_binary_async(bin, base.join("work"), candidate_path.clone()).await;
        let _ = fs::remove_file(&candidate_path);
        val_res?;
    } else {
        let _ = fs::remove_file(&candidate_path);
    }

    let runtime_path = runtime_config_path(base);
    let prev_runtime = fs::read_to_string(&runtime_path).ok();

    state.mihomo.stop()?;

    let bin_backup = if path_changed {
        state.probe_worker.stop();
        let bak = backup_managed_binary(base);
        if new_path.is_some() {
            if let Err(sync_err) =
                MihomoManager::sync_managed_binary(base, settings.mihomo_path.as_deref())
            {
                restore_managed_binary(bak);
                if state.mihomo.start_async(base, &old_settings).await.is_ok() {
                    let _ = state.overlay_mesh.reconcile(base, &overlay_cfg).await;
                    replay_saved_group_selections(base, &old_settings, state).await;
                } else {
                    state.overlay_mesh.stop_mode_a_only();
                    state.multipath_mux.stop();
                    state.rate_limiter.stop_all();
                }
                reconcile_pac_and_sysproxy_in_dir(
                    base,
                    &old_settings,
                    state.mihomo.status(base, &old_settings).running,
                    state,
                )
                .await;
                return Err(sync_err);
            }
        }
        bak
    } else {
        None
    };

    let apply_res = reconcile_and_apply_full_opts(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &rules,
        &user_rules,
        state,
        true,
        true,
        true,
    )
    .await;

    let apply_res = match apply_res {
        Ok(res) => res,
        Err(err) => {
            if let Some(ref prev) = prev_runtime {
                let _ = atomic_write_str(&runtime_path, prev);
            }
            restore_managed_binary(bin_backup);
            if state.mihomo.start_async(base, &old_settings).await.is_ok() {
                let _ = state.overlay_mesh.reconcile(base, &overlay_cfg).await;
                if let Some(ref prev) = prev_runtime {
                    let prev_leg_ports = extract_mux_leg_ports_from_yaml(prev);
                    let _ = reconcile_mux_for_apply(
                        base,
                        &old_settings,
                        &mux_cfg,
                        &prev_leg_ports,
                        &pool_cfg,
                        state,
                    )
                    .await;
                } else {
                    state.overlay_mesh.stop_mode_a_only();
                    state.multipath_mux.stop();
                }
                replay_saved_group_selections(base, &old_settings, state).await;
            } else {
                state.overlay_mesh.stop_mode_a_only();
                state.multipath_mux.stop();
                state.rate_limiter.stop_all();
            }
            reconcile_pac_and_sysproxy_in_dir(
                base,
                &old_settings,
                state.mihomo.status(base, &old_settings).running,
                state,
            )
            .await;
            return Err(err);
        }
    };

    match state.mihomo.start_async(base, &settings).await {
        Ok(_) => {
            discard_managed_binary_backup(bin_backup);
            state.windivert.update_plans(apply_res.listener_plans);
            let _ = state.overlay_mesh.reconcile(base, &overlay_cfg).await;
            let _ = reconcile_mux_for_apply(
                base,
                &settings,
                &mux_cfg,
                &apply_res.mux_leg_ports,
                &pool_cfg,
                state,
            )
            .await;
            settings.advanced.normalize();
            settings.normalize_pac_fields();
            save_settings(base, &settings)?;
            if port_changed && !crate::storage::is_isolated_data_dir(base) {
                let base_sync = base.to_path_buf();
                let target_port = settings.mixed_port;
                if let Ok(sync_res) = tokio::task::spawn_blocking(move || {
                    let sync_rules = load_app_rules(&base_sync);
                    let mut sync_env =
                        crate::app_proxy_sync::AppProxySyncEnv::from_system(&sync_rules);
                    sync_env.skip_live_processes = true;
                    sync_env.mock_processes = Some(Vec::new());
                    let res = crate::app_proxy_sync::sync_managed_apps_in_dir(
                        &base_sync,
                        &sync_env,
                        target_port,
                    );
                    let next_drift = if res.updated_count > 0 {
                        Some(crate::app_proxy_sync::inspect_startup_drift(
                            &base_sync,
                            &sync_env,
                            target_port,
                        ))
                    } else {
                        None
                    };
                    (res, next_drift)
                })
                .await
                {
                    let (sync_res, next_drift) = sync_res;
                    if sync_res.updated_count > 0 || sync_res.failed_count > 0 {
                        state.mihomo.push_log(format!(
                            "[Prismline] 端口变更自动同步应用代理: 更新 {}，跳过 {}，失败 {}",
                            sync_res.updated_count, sync_res.skipped_count, sync_res.failed_count
                        ));
                    }
                    if let Some(drift_val) = next_drift {
                        if let Ok(mut slot) = state.startup_app_proxy_drift.lock() {
                            *slot = drift_val;
                        }
                    }
                }
            }
            sync_launch_at_login_or_rollback(base, &old_settings, &mut settings, state).await?;
            reconcile_pac_and_sysproxy_in_dir(base, &settings, true, state).await;
            replay_saved_group_selections(base, &settings, state).await;
            state.probe_worker.clear_ippure_cache();
            Ok(settings)
        }
        Err(start_err) => {
            if let Some(ref prev) = prev_runtime {
                let _ = atomic_write_str(&runtime_path, prev);
            }
            restore_managed_binary(bin_backup);
            if state.mihomo.start_async(base, &old_settings).await.is_ok() {
                let _ = state.overlay_mesh.reconcile(base, &overlay_cfg).await;
                if let Some(ref prev) = prev_runtime {
                    let prev_leg_ports = extract_mux_leg_ports_from_yaml(prev);
                    let _ = reconcile_mux_for_apply(
                        base,
                        &old_settings,
                        &mux_cfg,
                        &prev_leg_ports,
                        &pool_cfg,
                        state,
                    )
                    .await;
                } else {
                    state.overlay_mesh.stop_mode_a_only();
                    state.multipath_mux.stop();
                }
                replay_saved_group_selections(base, &old_settings, state).await;
            } else {
                state.overlay_mesh.stop_mode_a_only();
                state.multipath_mux.stop();
                state.rate_limiter.stop_all();
            }
            reconcile_pac_and_sysproxy_in_dir(
                base,
                &old_settings,
                state.mihomo.status(base, &old_settings).running,
                state,
            )
            .await;
            Err(format!(
                "切换控制端口/密钥或内核失败，已自动回滚原配置（{}）",
                start_err
            ))
        }
    }
}

#[tauri::command]
pub fn window_minimize_cmd(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|e| format!("最小化窗口失败: {}", e))
}

#[tauri::command]
pub fn window_toggle_maximize_cmd(window: tauri::WebviewWindow) -> Result<bool, String> {
    let currently_max = window
        .is_maximized()
        .map_err(|e| format!("读取窗口最大化状态失败: {}", e))?;
    if currently_max {
        window
            .unmaximize()
            .map_err(|e| format!("还原窗口失败: {}", e))?;
    } else {
        window
            .maximize()
            .map_err(|e| format!("最大化窗口失败: {}", e))?;
    }
    window
        .is_maximized()
        .map_err(|e| format!("读取窗口最大化状态失败: {}", e))
}

#[tauri::command]
pub fn window_is_maximized_cmd(window: tauri::WebviewWindow) -> Result<bool, String> {
    window
        .is_maximized()
        .map_err(|e| format!("读取窗口最大化状态失败: {}", e))
}

#[tauri::command]
pub fn window_start_dragging_cmd(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .start_dragging()
        .map_err(|e| format!("拖拽窗口失败: {}", e))
}

#[tauri::command]
pub fn window_close_cmd(window: tauri::WebviewWindow) -> Result<(), String> {
    let base = app_data_dir();
    let s = load_settings(&base);
    if s.close_to_tray {
        window
            .hide()
            .map_err(|e| format!("隐藏窗口到托盘失败: {}", e))?;
        return Ok(());
    }
    // Delegate to WindowEvent::CloseRequested so cleanup runs exactly once
    window.close().map_err(|e| format!("关闭窗口失败: {}", e))
}

#[tauri::command]
pub fn get_settings() -> AppSettings {
    let base = app_data_dir();
    let _ = ensure_dirs(&base);
    load_settings(&base)
}

#[tauri::command]
pub async fn save_settings_cmd(
    app: tauri::AppHandle,
    settings: AppSettings,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let base = app_data_dir();
    let prev_port = load_settings(&base).mixed_port;
    let res = save_settings_in_dir(&base, settings, &state).await;
    if let Ok(ref saved) = res {
        let latest = load_settings(&base);
        state
            .hotkeys
            .reconcile_if_live_app_dir(&base, &latest.hotkeys, &app);
        let h2 = app.clone();
        let base_cl = base.clone();
        let _ = app.run_on_main_thread(move || {
            let cur = load_settings(&base_cl);
            crate::reconcile_floating_widget_window(&h2, &cur, &base_cl);
            crate::branding::apply_branding_runtime(&h2, &cur, &base_cl);
            let m = h2
                .state::<AppState>()
                .live_tray_metrics
                .read()
                .map(|g| g.clone())
                .unwrap_or_default();
            crate::tray_status_icon::reconcile_status_tray(&h2, &cur, &m);
        });
        let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "settings-saved");
        if saved.mixed_port != prev_port {
            let _ = tauri::Emitter::emit(
                &app,
                "prismline://app-proxy-sync-updated",
                "port-changed",
            );
        }
    }
    crate::tray::refresh_tray(&app);
    res
}

#[tauri::command]
pub async fn cycle_proxy_mode_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let base = app_data_dir();
    let saved = mutate_settings_in_dir(&base, &state, |s| {
        s.proxy_mode = match s.proxy_mode.trim().to_ascii_lowercase().as_str() {
            "rule" => "global",
            "global" => "direct",
            _ => "rule",
        }
        .to_string();
    })
    .await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "proxy-mode");
    Ok(saved)
}

#[tauri::command]
pub async fn set_floating_widget_visible_cmd(
    app: tauri::AppHandle,
    visible: bool,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let base = app_data_dir();
    let saved = mutate_settings_in_dir(&base, &state, |s| {
        s.floating_widget_enabled = visible;
    })
    .await?;
    let h2 = app.clone();
    let base_cl = base.clone();
    let _ = app.run_on_main_thread(move || {
        let cur = load_settings(&base_cl);
        crate::reconcile_floating_widget_window(&h2, &cur, &base_cl);
    });
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "floating-widget");
    Ok(saved)
}

#[tauri::command]
pub async fn save_floating_widget_position_cmd(
    x: i32,
    y: i32,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if x <= -30000 || y <= -30000 {
        return Ok(());
    }
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let mut s = load_settings(&base);
    s.floating_widget_x = Some(crate::clamp_floating_widget_coord(x));
    s.floating_widget_y = Some(crate::clamp_floating_widget_coord(y));
    save_settings(&base, &s)
}

#[tauri::command]
pub fn show_main_window_cmd(app: tauri::AppHandle) {
    crate::tray::show_main_window(&app);
}

#[tauri::command]
pub async fn get_service_status_cmd() -> crate::service_client::ServiceStatusSnapshot {
    let base = app_data_dir();
    crate::service_client::get_service_status(&base).await
}

#[tauri::command]
pub async fn install_prismline_service_cmd() -> Result<crate::service_client::ServiceStatusSnapshot, String> {
    let base = app_data_dir();
    let base_for_op = base.clone();
    tokio::task::spawn_blocking(move || {
        crate::service_client::install_or_uninstall_service_if_live_app_dir(&base_for_op, true)
    })
    .await
    .map_err(|e| format!("服务安装任务异常: {}", e))??;
    Ok(crate::service_client::get_service_status(&base).await)
}

#[tauri::command]
pub async fn uninstall_prismline_service_cmd() -> Result<crate::service_client::ServiceStatusSnapshot, String> {
    let base = app_data_dir();
    let base_for_op = base.clone();
    tokio::task::spawn_blocking(move || {
        crate::service_client::install_or_uninstall_service_if_live_app_dir(&base_for_op, false)
    })
    .await
    .map_err(|e| format!("服务卸载任务异常: {}", e))??;
    Ok(crate::service_client::get_service_status(&base).await)
}

#[tauri::command]
pub fn list_overrides_cmd() -> crate::overrides::OverrideStore {
    let base = app_data_dir();
    crate::overrides::load_overrides_store(&base)
}

#[tauri::command]
pub fn get_override_content_cmd(id: String) -> Result<String, String> {
    let base = app_data_dir();
    crate::overrides::read_override_content(&base, &id)
}

#[tauri::command]
pub async fn save_override_cmd(
    item: crate::overrides::OverrideItem,
    content: String,
    state: State<'_, AppState>,
) -> Result<crate::overrides::OverrideStore, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let snap = crate::overrides::OverrideRollbackSnapshot::capture(
        &base,
        &item.id,
        &[crate::overrides::OverrideKind::Yaml, crate::overrides::OverrideKind::Js],
        None,
    );
    let store = match crate::overrides::save_override(&base, item, &content) {
        Ok(s) => s,
        Err(err) => {
            snap.restore(&base);
            return Err(err);
        }
    };
    if let Err(err) = apply_current_state_unlocked(&base, &state).await {
        snap.restore(&base);
        return Err(format!("应用配置覆写失败，已回滚：{}", err));
    }
    Ok(store)
}

#[tauri::command]
pub async fn toggle_override_enabled_cmd(
    id: String,
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<crate::overrides::OverrideStore, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let snap = crate::overrides::OverrideRollbackSnapshot::capture_index_only(&base);
    let store = crate::overrides::toggle_override_enabled(&base, &id, enabled)?;
    if let Err(err) = apply_current_state_unlocked(&base, &state).await {
        snap.restore(&base);
        return Err(format!("切换配置覆写状态失败，已回滚：{}", err));
    }
    Ok(store)
}

#[tauri::command]
pub async fn delete_override_cmd(
    id: String,
    state: State<'_, AppState>,
) -> Result<crate::overrides::OverrideStore, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let snap = crate::overrides::OverrideRollbackSnapshot::capture(
        &base,
        &id,
        &[crate::overrides::OverrideKind::Yaml, crate::overrides::OverrideKind::Js],
        None,
    );
    let store = match crate::overrides::delete_override(&base, &id) {
        Ok(s) => s,
        Err(err) => {
            snap.restore(&base);
            return Err(err);
        }
    };
    if let Err(err) = apply_current_state_unlocked(&base, &state).await {
        snap.restore(&base);
        return Err(format!("删除配置覆写后重应用失败，已回滚：{}", err));
    }
    Ok(store)
}

#[tauri::command]
pub async fn reorder_overrides_cmd(
    ordered_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<crate::overrides::OverrideStore, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let snap = crate::overrides::OverrideRollbackSnapshot::capture_index_only(&base);
    let store = crate::overrides::reorder_overrides(&base, &ordered_ids)?;
    if let Err(err) = apply_current_state_unlocked(&base, &state).await {
        snap.restore(&base);
        return Err(format!("重排配置覆写后应用失败，已回滚：{}", err));
    }
    Ok(store)
}

#[tauri::command]
pub async fn preview_overrides_diff_cmd(
    profile_id: Option<String>,
) -> Result<crate::overrides::OverrideDiffPreview, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || {
        let pstore = load_profile_store(&base);
        let pid = profile_id.or(pstore.active_id);
        let raw_yaml = match pid.as_deref() {
            Some(id) => {
                let p = safe_profile_yaml_path(&base, id)?;
                read_regular_file_utf8_capped(
                    &p,
                    MAX_SUBSCRIPTION_BYTES,
                    "订阅文件超过 16 MiB 上限",
                    "订阅文件不是有效的 UTF-8 文本",
                )?
            }
            None => String::new(),
        };
        crate::overrides::preview_effective_overrides(&base, pid.as_deref(), &raw_yaml)
    })
    .await
    .map_err(|e| format!("预览配置覆写任务异常: {}", e))?
}

#[tauri::command]
pub async fn save_override_rendered_yaml_cmd(
    override_id: String,
    profile_id: String,
    rendered_yaml: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let snap = crate::overrides::OverrideRollbackSnapshot::capture(
        &base,
        &override_id,
        &[],
        Some(&profile_id),
    );
    if let Err(err) =
        crate::overrides::save_override_rendered_yaml(&base, &override_id, &profile_id, &rendered_yaml)
    {
        snap.restore(&base);
        return Err(err);
    }
    if let Err(err) = apply_current_state_unlocked(&base, &state).await {
        snap.restore(&base);
        return Err(format!("应用 JS 覆写渲染补丁失败，已回滚：{}", err));
    }
    Ok(())
}

#[tauri::command]
pub async fn simulate_rule_match_cmd(
    host: Option<String>,
    ip: Option<String>,
    process: Option<String>,
    dst_port: Option<u16>,
    state: State<'_, AppState>,
) -> Result<crate::yaml_engine::RuleMatchResult, String> {
    let base = app_data_dir();
    let active_rate_bindings = state.rate_limiter.active_ports_map();
    tokio::task::spawn_blocking(move || {
        let settings = load_settings(&base);
        let chains = load_chains(&base);
        let rules = load_app_rules(&base);
        let user_rules = load_user_rules(&base);
        let store = load_profile_store(&base);
        let raw = active_raw_yaml(&base, &store);
        let overridden = crate::overrides::apply_active_overrides_to_yaml(
            &base,
            store.active_id.as_deref(),
            raw.as_deref().unwrap_or(""),
        )?
        .0;
        let pool_cfg = load_proxy_pool(&base);
        let mux_cfg = load_link_aggregation_config(&base);
        let overlay_cfg = load_overlay_mesh_config(&base);
        let eff_owned = apply_custom_nodes_in_dir(
            &base,
            if overridden.trim().is_empty() {
                None
            } else {
                Some(overridden.as_str())
            },
        )?;
        let eff = eff_owned.as_deref();
        let built = build_runtime_yaml_with_extensions(
            eff,
            &settings,
            &chains,
            &rules,
            &user_rules,
            &active_rate_bindings,
            Some(&pool_cfg),
            Some(&mux_cfg),
            Some(&overlay_cfg),
        )?;
        crate::yaml_engine::simulate_rule_match(
            &built.yaml_text,
            &crate::yaml_engine::RuleMatchQuery {
                host,
                ip,
                process,
                dst_port,
            },
        )
    })
    .await
    .map_err(|e| format!("规则命中模拟任务异常: {}", e))?
}

#[tauri::command]
pub async fn query_mihomo_dns_cmd(
    name: String,
    qtype: String,
    state: State<'_, AppState>,
) -> Result<crate::mihomo::DnsQueryResponse, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Err("托管 Mihomo 内核尚未运行，请先启动内核后再查询 /dns/query".to_string());
    }
    crate::mihomo::query_mihomo_dns(&state.mihomo.http_client, &settings, &name, &qtype).await
}

#[tauri::command]
pub fn get_url_scheme_status_cmd() -> crate::url_scheme::UrlSchemeStatus {
    let base = app_data_dir();
    crate::url_scheme::get_url_scheme_status(&base)
}

#[tauri::command]
pub fn set_url_scheme_enabled_cmd(enabled: bool) -> Result<crate::url_scheme::UrlSchemeStatus, String> {
    let base = app_data_dir();
    crate::url_scheme::set_url_scheme_enabled(&base, enabled)
}

#[tauri::command]
pub async fn download_and_verify_mihomo_cmd(
    download_url: String,
    asset_name: String,
    expected_sha256: Option<String>,
    checksum_url: Option<String>,
    use_proxy: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let base = app_data_dir();
    let initial_settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &initial_settings).running;
    let prefer_proxy = if use_proxy { Some(true) } else { None };

    // Stage, verify authoritative SHA256, inspect ZIP, and run PE/-v/-t smoke checks
    // BEFORE stopping the live core (keeps `use_proxy` alive and avoids downtime on failure).
    let staged = crate::mihomo::stage_and_verify_mihomo_with_settings(
        &base,
        &download_url,
        &asset_name,
        expected_sha256.as_deref(),
        checksum_url.as_deref(),
        &initial_settings,
        core_running,
        prefer_proxy,
    )
    .await?;

    let _tx = state.tx_lock.lock().await;
    let mut settings = load_settings(&base);
    let was_running = state.mihomo.status(&base, &settings).running;
    if was_running {
        stop_core_unlocked(&base, &state).await?;
    }
    if let Err(err) = crate::mihomo::swap_staged_mihomo_binary(&base, &staged.staged_exe) {
        if was_running {
            let _ = start_core_unlocked(&base, &state).await;
        }
        return Err(err);
    }
    let cleared_custom_path = settings
        .mihomo_path
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty());
    if cleared_custom_path {
        settings.mihomo_path = None;
        save_settings(&base, &settings)?;
    }
    if was_running {
        start_core_unlocked(&base, &state)
            .await
            .map_err(|e| format!("内核已更新至 {}，但重启失败: {}", staged.version_line, e))?;
    }
    if cleared_custom_path {
        Ok(format!("{}（已切换至托管路径）", staged.version_line))
    } else {
        Ok(staged.version_line.clone())
    }
}

#[tauri::command]
pub async fn check_app_release_cmd(
    use_proxy: bool,
    state: State<'_, AppState>,
) -> Result<CoreReleaseCheck, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    let prefer_proxy = if use_proxy { Some(true) } else { None };
    crate::mihomo::check_latest_app_release_with_settings(
        env!("CARGO_PKG_VERSION"),
        &settings,
        core_running,
        prefer_proxy,
    )
    .await
}

#[tauri::command]
pub fn get_font_inventory_cmd() -> FontInventory {
    let base = app_data_dir();
    let _ = ensure_dirs(&base);
    get_font_inventory(&base)
}

#[tauri::command]
pub async fn import_custom_font_cmd(
    source_path: String,
    family_hint: Option<String>,
) -> Result<CustomFontMeta, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || {
        ensure_dirs(&base)?;
        import_custom_font_file(&base, PathBuf::from(source_path).as_path(), family_hint.as_deref())
    })
    .await
    .map_err(|e| format!("导入自定义字体任务异常: {}", e))?
}

#[tauri::command]
pub async fn read_custom_font_data_url_cmd(font_id: String) -> Result<String, String> {
    let clean_id = validate_safe_id(&font_id)?.to_string();
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || read_custom_font_data_url(&base, &clean_id))
        .await
        .map_err(|e| format!("读取自定义字体任务异常: {}", e))?
}

#[tauri::command]
pub fn delete_custom_font_cmd(font_id: String) -> Result<(), String> {
    let clean_id = validate_safe_id(&font_id)?;
    let base = app_data_dir();
    delete_custom_font_entry(&base, clean_id)
}

#[tauri::command]
pub fn list_profiles_cmd() -> ProfileStore {
    let base = app_data_dir();
    let _ = ensure_dirs(&base);
    load_profile_store(&base)
}

async fn import_profile_yaml_with_quota(
    base: &Path,
    name: String,
    yaml_content: String,
    url: Option<String>,
    meta_headers: SubscriptionMetaHeaders,
    auto_update: bool,
    use_proxy: bool,
    override_interval_hours: Option<u64>,
    state: &AppState,
) -> Result<ProfileStore, String> {
    let _tx = state.tx_lock.lock().await;
    ensure_dirs(base)?;
    let summary = inspect_clash_yaml(&yaml_content)?;
    let id = Uuid::new_v4().simple().to_string();
    let yaml_path = safe_profile_yaml_path(base, &id)?;

    let mut store = load_profile_store(base);
    let will_activate = store.active_id.is_none();
    if will_activate {
        let settings = load_settings(base);
        let chains = load_chains(base);
        let rules = load_app_rules(base);
        let user_rules = load_user_rules(base);
        let res = reconcile_and_apply_full_opts_for_profile(
            base,
            Some(&yaml_content),
            &settings,
            &chains,
            &rules,
            &user_rules,
            state,
            true,
            true,
            false,
            Some(Some(id.as_str())),
        )
        .await?;
        state.windivert.update_plans(res.listener_plans);
        store.active_id = Some(id.clone());
    }

    atomic_write_str(&yaml_path, &yaml_content)?;

    let resolved_name = if !name.trim().is_empty() {
        name.trim().to_string()
    } else if let Some(ref hdr_title) = meta_headers.title {
        hdr_title.clone()
    } else if let Some(ref u) = url {
        url::Url::parse(u.trim())
            .ok()
            .and_then(|parsed| parsed.host_str().map(ToString::to_string))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "导入的订阅".to_string())
    } else {
        "导入的订阅".to_string()
    };

    let is_remote = url.is_some();
    let effective_interval = override_interval_hours
        .filter(|&h| h > 0)
        .map(|h| h.clamp(1, 8760))
        .or_else(|| meta_headers.update_interval_hours.map(|h| h.clamp(1, 8760)))
        .or_else(|| if is_remote { Some(24) } else { None });
    let meta = ProfileMeta {
        id,
        name: resolved_name,
        url,
        updated_at: Utc::now().to_rfc3339(),
        proxy_count: summary.proxy_count,
        group_count: summary.group_count,
        chained_count: summary.chained_count,
        rule_count: summary.rule_count,
        provider_count: summary.provider_count,
        upload_bytes: meta_headers.quota.upload_bytes,
        download_bytes: meta_headers.quota.download_bytes,
        total_bytes: meta_headers.quota.total_bytes,
        expire_ts: meta_headers.quota.expire_ts,
        update_interval_hours: effective_interval,
        auto_update: is_remote && auto_update,
        use_proxy: is_remote && use_proxy,
        web_page_url: meta_headers.web_page_url,
    };

    store.profiles.push(meta);
    save_profile_store(base, &store)?;
    state.probe_worker.clear_ippure_cache();
    Ok(store)
}

#[tauri::command]
pub async fn import_profile_yaml_cmd(
    app: tauri::AppHandle,
    name: String,
    yaml_content: String,
    url: Option<String>,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let base = app_data_dir();
    let store = import_profile_yaml_with_quota(
        &base,
        name,
        yaml_content,
        url,
        SubscriptionMetaHeaders::default(),
        false,
        false,
        None,
        &state,
    )
    .await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-imported");
    Ok(store)
}

#[tauri::command]
pub async fn import_profile_url_cmd(
    app: tauri::AppHandle,
    name: String,
    url: String,
    use_proxy: Option<bool>,
    auto_update: Option<bool>,
    update_interval_hours: Option<u64>,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let effective_use_proxy = use_proxy.unwrap_or(false);
    let proxy_port = if effective_use_proxy {
        Some(settings.mixed_port)
    } else {
        None
    };
    let blocked_ports = [settings.controller_port, settings.pac_port];
    let (body, headers) = fetch_subscription_yaml(&url, proxy_port, &blocked_ports).await?;
    let store = import_profile_yaml_with_quota(
        &base,
        name,
        body,
        Some(url.trim().to_string()),
        headers,
        auto_update.unwrap_or(true),
        effective_use_proxy,
        update_interval_hours,
        &state,
    )
    .await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-imported");
    Ok(store)
}

pub fn export_profile_yaml_in_dir(
    base: &Path,
    id: &str,
    dest_path: &Path,
) -> Result<String, String> {
    if !dest_path.is_absolute() {
        return Err("导出路径必须为绝对路径".to_string());
    }
    let ext = dest_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "yaml" && ext != "yml" {
        return Err("导出配置文件须为 .yaml 或 .yml 格式".to_string());
    }
    if let Ok(sym) = fs::symlink_metadata(dest_path) {
        if sym.file_type().is_symlink() || !sym.file_type().is_file() {
            return Err("安全限制：导出目标必须为普通文件（不支持目录或符号链接）".to_string());
        }
    }
    let src_path = safe_profile_yaml_path(base, id)?;
    let content = fs::read_to_string(&src_path).map_err(|e| format!("读取订阅 YAML 失败: {}", e))?;
    atomic_write_str(dest_path, &content)?;
    Ok(dest_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn export_profile_yaml_to_file_cmd(id: String, path: String) -> Result<String, String> {
    let dest = PathBuf::from(path.trim());
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || export_profile_yaml_in_dir(&base, &id, &dest))
        .await
        .map_err(|e| format!("导出订阅 YAML 任务异常: {}", e))?
}

#[tauri::command]
pub async fn get_profile_yaml_cmd(id: String) -> Result<String, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || {
        let path = safe_profile_yaml_path(&base, &id)?;
        read_regular_file_utf8_capped(
            &path,
            MAX_SUBSCRIPTION_BYTES,
            "订阅文件超过 16 MiB 安全上限",
            "订阅文件不是有效的 UTF-8 文本",
        )
    })
    .await
    .map_err(|e| format!("读取订阅 YAML 任务异常: {}", e))?
}

async fn save_profile_yaml_with_quota(
    base: &Path,
    id: String,
    yaml_content: String,
    meta_headers: Option<SubscriptionMetaHeaders>,
    updated_use_proxy: Option<bool>,
    state: &AppState,
) -> Result<ProfileStore, String> {
    let clean_id = validate_safe_id(&id)?.to_string();
    let yaml_path = safe_profile_yaml_path(base, &clean_id)?;
    let _tx = state.tx_lock.lock().await;
    let summary = inspect_clash_yaml(&yaml_content)?;

    let settings = load_settings(base);
    let chains = load_chains(base);
    let rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    let mut store = load_profile_store(base);
    if !store.profiles.iter().any(|p| p.id == clean_id) {
        return Err("订阅配置已被移除，已取消更新写入".to_string());
    }
    if store.active_id.as_deref() == Some(clean_id.as_str()) {
        let res = reconcile_and_apply_full_opts_for_profile(
            base,
            Some(&yaml_content),
            &settings,
            &chains,
            &rules,
            &user_rules,
            state,
            true,
            true,
            false,
            Some(Some(clean_id.as_str())),
        )
        .await?;
        state.windivert.update_plans(res.listener_plans);
    }

    atomic_write_str(&yaml_path, &yaml_content)?;
    if let Some(meta) = store.profiles.iter_mut().find(|p| p.id == clean_id) {
        meta.updated_at = Utc::now().to_rfc3339();
        meta.proxy_count = summary.proxy_count;
        meta.group_count = summary.group_count;
        meta.chained_count = summary.chained_count;
        meta.rule_count = summary.rule_count;
        meta.provider_count = summary.provider_count;
        if let Some(up) = updated_use_proxy {
            meta.use_proxy = up;
        }
        if let Some(hdr) = meta_headers {
            meta.upload_bytes = hdr.quota.upload_bytes;
            meta.download_bytes = hdr.quota.download_bytes;
            meta.total_bytes = hdr.quota.total_bytes;
            meta.expire_ts = hdr.quota.expire_ts;
            if meta.update_interval_hours.is_none() {
                if let Some(interval) = hdr.update_interval_hours {
                    meta.update_interval_hours = Some(interval.clamp(1, 8760));
                }
            }
            if let Some(web) = hdr.web_page_url {
                meta.web_page_url = Some(web);
            }
            if meta.name == "导入的订阅" {
                if let Some(title) = hdr.title {
                    meta.name = title;
                }
            }
        }
    }
    save_profile_store(base, &store)?;
    state.probe_worker.clear_ippure_cache();
    Ok(store)
}

#[tauri::command]
pub async fn save_profile_yaml_cmd(
    app: tauri::AppHandle,
    id: String,
    yaml_content: String,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let base = app_data_dir();
    let store = save_profile_yaml_with_quota(&base, id, yaml_content, None, None, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-updated");
    Ok(store)
}

pub async fn activate_profile_in_dir(
    base: &Path,
    id: &str,
    state: &AppState,
) -> Result<ProfileStore, String> {
    let clean_id = validate_safe_id(id)?.to_string();
    let yaml_path = safe_profile_yaml_path(base, &clean_id)?;
    let _tx = state.tx_lock.lock().await;

    let mut store = load_profile_store(base);
    let raw = fs::read_to_string(yaml_path)
        .map_err(|e| format!("读取目标订阅失败: {}", e))?;
    let settings = load_settings(base);
    let chains = load_chains(base);
    let rules = load_app_rules(base);
    let user_rules = load_user_rules(base);

    let res = reconcile_and_apply_full_opts_for_profile(
        base,
        Some(&raw),
        &settings,
        &chains,
        &rules,
        &user_rules,
        state,
        true,
        false,
        false,
        Some(Some(clean_id.as_str())),
    )
    .await?;
    state.windivert.update_plans(res.listener_plans);

    store.active_id = Some(clean_id);
    save_profile_store(base, &store)?;
    let _sel_tx = state.select_proxy_lock.lock().await;
    if let Ok(_guard) = state.group_sel_lock.lock() {
        let _ = save_group_selections(base, &HashMap::new());
    }
    drop(_sel_tx);
    state.probe_worker.clear_ippure_cache();
    Ok(store)
}

#[tauri::command]
pub async fn activate_profile_cmd(
    app: tauri::AppHandle,
    id: String,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let base = app_data_dir();
    let store = activate_profile_in_dir(&base, &id, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-activated");
    Ok(store)
}

pub async fn delete_profile_in_dir(
    base: &Path,
    id: &str,
    state: &AppState,
) -> Result<ProfileStore, String> {
    let clean_id = validate_safe_id(id)?;
    let yaml_path = safe_profile_yaml_path(base, clean_id)?;
    let _tx = state.tx_lock.lock().await;

    let mut store = load_profile_store(base);
    let was_active = store.active_id.as_deref() == Some(clean_id);
    store.profiles.retain(|p| p.id != clean_id);
    if was_active {
        store.active_id = store.profiles.first().map(|p| p.id.clone());
        let settings = load_settings(base);
        let chains = load_chains(base);
        let rules = load_app_rules(base);
        let user_rules = load_user_rules(base);
        let next_raw = active_raw_yaml(base, &store);
        let next_pid = store.active_id.as_deref();
        let res = reconcile_and_apply_full_opts_for_profile(
            base,
            next_raw.as_deref(),
            &settings,
            &chains,
            &rules,
            &user_rules,
            state,
            true,
            false,
            false,
            Some(next_pid),
        )
        .await?;
        state.windivert.update_plans(res.listener_plans);
    }

    crate::overrides::cleanup_rendered_for_profile(base, clean_id);
    if yaml_path.exists() {
        fs::remove_file(&yaml_path)
            .map_err(|e| format!("删除订阅文件失败 {}: {}", yaml_path.display(), e))?;
    }
    save_profile_store(base, &store)?;
    if was_active {
        let _sel_tx = state.select_proxy_lock.lock().await;
        if let Ok(_guard) = state.group_sel_lock.lock() {
            let _ = save_group_selections(base, &HashMap::new());
        }
    }
    state.probe_worker.clear_ippure_cache();
    Ok(store)
}

#[tauri::command]
pub async fn delete_profile_cmd(
    app: tauri::AppHandle,
    id: String,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let base = app_data_dir();
    let store = delete_profile_in_dir(&base, &id, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-deleted");
    Ok(store)
}

pub async fn update_profile_by_id_in_dir(
    base: &Path,
    id: String,
    use_proxy: Option<bool>,
    state: &AppState,
) -> Result<ProfileStore, String> {
    let clean_id = validate_safe_id(&id)?.to_string();
    let settings = load_settings(base);
    let store = load_profile_store(base);
    let meta = store
        .profiles
        .iter()
        .find(|p| p.id == clean_id)
        .ok_or_else(|| "找不到目标订阅配置".to_string())?;
    let url = meta
        .url
        .clone()
        .ok_or_else(|| "该配置没有远程订阅地址".to_string())?;
    let effective_use_proxy = use_proxy.unwrap_or(meta.use_proxy);
    let proxy_port = if effective_use_proxy {
        Some(settings.mixed_port)
    } else {
        None
    };
    let blocked_ports = [settings.controller_port, settings.pac_port];
    let (body, headers) = fetch_subscription_yaml(&url, proxy_port, &blocked_ports).await?;
    let res = save_profile_yaml_with_quota(
        base,
        clean_id,
        body,
        Some(headers),
        use_proxy,
        state,
    )
    .await?;
    state.probe_worker.clear_ippure_cache();
    Ok(res)
}

#[tauri::command]
pub async fn update_profile_url_cmd(
    app: tauri::AppHandle,
    id: String,
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let base = app_data_dir();
    let store = update_profile_by_id_in_dir(&base, id, use_proxy, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-updated");
    Ok(store)
}

pub async fn reorder_profiles_in_dir(
    base: &Path,
    ordered_ids: Vec<String>,
    state: &AppState,
) -> Result<ProfileStore, String> {
    let _tx = state.tx_lock.lock().await;
    let mut store = load_profile_store(base);
    let mut by_id: HashMap<String, ProfileMeta> = store
        .profiles
        .drain(..)
        .map(|p| (p.id.clone(), p))
        .collect();
    let mut next: Vec<ProfileMeta> = Vec::with_capacity(by_id.len());
    for id in ordered_ids {
        if let Some(meta) = by_id.remove(&id) {
            next.push(meta);
        }
    }
    // Preserve any profiles added concurrently that were not in ordered_ids
    next.extend(by_id.into_values());
    store.profiles = next;
    save_profile_store(base, &store)?;
    state.probe_worker.clear_ippure_cache();
    Ok(store)
}

#[tauri::command]
pub async fn reorder_profiles_cmd(
    app: tauri::AppHandle,
    ordered_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let base = app_data_dir();
    let store = reorder_profiles_in_dir(&base, ordered_ids, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-reordered");
    Ok(store)
}

#[tauri::command]
pub async fn update_profile_info_cmd(
    app: tauri::AppHandle,
    id: String,
    name: String,
    url: Option<String>,
    update_interval_hours: Option<u64>,
    auto_update: Option<bool>,
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let clean_id = validate_safe_id(&id)?.to_string();
    let trimmed_name = name.trim().to_string();
    if trimmed_name.is_empty() {
        return Err("订阅名称不能为空".to_string());
    }
    let clean_url = url
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(ref u) = clean_url {
        let parsed = url::Url::parse(u).map_err(|e| format!("订阅地址格式无效: {}", e))?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err("仅支持 http 或 https 订阅链接".to_string());
        }
    }
    let base = app_data_dir();
    let _tx = state.tx_lock.lock().await;
    let mut store = load_profile_store(&base);
    let meta = store
        .profiles
        .iter_mut()
        .find(|p| p.id == clean_id)
        .ok_or_else(|| "未找到目标订阅配置".to_string())?;
    meta.name = trimmed_name;
    meta.url = clean_url;
    meta.update_interval_hours = update_interval_hours.filter(|&h| h > 0).map(|h| h.clamp(1, 8760));
    if let Some(au) = auto_update {
        meta.auto_update = meta.url.is_some() && au;
    }
    if let Some(up) = use_proxy {
        meta.use_proxy = meta.url.is_some() && up;
    } else if meta.url.is_none() {
        meta.use_proxy = false;
    }
    save_profile_store(&base, &store)?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "profile-updated");
    Ok(store)
}

#[tauri::command]
pub async fn get_runtime_yaml_cmd() -> Result<String, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || {
        let path = runtime_config_path(&base);
        if crate::service_ipc::has_reparse_point_in_ancestry(&path) {
            return Err("拒绝读取包含符号链接或重解析点的运行配置".to_string());
        }
        read_regular_file_utf8_capped(
            &path,
            MAX_SUBSCRIPTION_BYTES,
            "运行配置超过 16 MiB 安全上限",
            "运行配置不是有效的 UTF-8 文本",
        )
        .map_err(|e| {
            if !path.is_file() {
                "尚未生成运行配置，请先导入订阅".to_string()
            } else {
                e
            }
        })
    })
    .await
    .map_err(|e| format!("读取运行配置任务异常: {}", e))?
}

#[tauri::command]
pub async fn get_parsed_rules_cmd() -> Result<Vec<crate::models::ParsedRuleRow>, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || {
        let rt_path = runtime_config_path(&base);
        let raw = if rt_path.is_file() {
            fs::read_to_string(&rt_path).unwrap_or_default()
        } else {
            let store = load_profile_store(&base);
            active_raw_yaml(&base, &store).unwrap_or_default()
        };
        crate::yaml_engine::parse_rules_from_yaml_text(&raw)
    })
    .await
    .map_err(|e| format!("解析运行规则失败: {}", e))
}

#[tauri::command]
pub fn list_chains_cmd() -> Vec<ChainedProxyRule> {
    let base = app_data_dir();
    load_chains(&base)
}

pub async fn save_chain_in_dir(
    base: &Path,
    mut chain: ChainedProxyRule,
    state: &AppState,
) -> Result<Vec<ChainedProxyRule>, String> {
    validate_safe_id(&chain.id)?;
    let name = validate_rule_token("链式名称", &chain.name)?;
    let landing = validate_rule_token("落地节点", &chain.landing_node)?;
    let dialer = validate_rule_token("前置跳板", &chain.dialer_proxy)?;
    if landing == dialer {
        return Err("落地节点与前置跳板不能为同一节点".to_string());
    }
    chain.name = name;
    chain.landing_node = landing;
    chain.dialer_proxy = dialer;

    let _tx = state.tx_lock.lock().await;
    ensure_dirs(base)?;
    let settings = load_settings(base);
    let store = load_profile_store(base);
    let rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    let raw = active_raw_yaml(base, &store);

    let mut list = load_chains(base);
    if let Some(pos) = list.iter().position(|c| c.id == chain.id) {
        list[pos] = chain;
    } else {
        list.push(chain);
    }
    validate_chain_topology(raw.as_deref(), &list)?;

    let res = reconcile_and_apply_full(
        base,
        raw.as_deref(),
        &settings,
        &list,
        &rules,
        &user_rules,
        state,
    )
    .await?;
    state.windivert.update_plans(res.listener_plans);
    save_chains(base, &list)?;
    state.probe_worker.clear_ippure_cache();
    Ok(list)
}

#[tauri::command]
pub async fn save_chain_cmd(
    app: tauri::AppHandle,
    chain: ChainedProxyRule,
    state: State<'_, AppState>,
) -> Result<Vec<ChainedProxyRule>, String> {
    let base = app_data_dir();
    let list = save_chain_in_dir(&base, chain, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "chain-saved");
    Ok(list)
}

pub async fn delete_chain_in_dir(
    base: &Path,
    id: &str,
    state: &AppState,
) -> Result<Vec<ChainedProxyRule>, String> {
    let clean_id = validate_safe_id(id)?;
    let _tx = state.tx_lock.lock().await;

    let settings = load_settings(base);
    let store = load_profile_store(base);
    let rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    let raw = active_raw_yaml(base, &store);

    let mut list = load_chains(base);
    list.retain(|c| c.id != clean_id);

    let res = reconcile_and_apply_full(
        base,
        raw.as_deref(),
        &settings,
        &list,
        &rules,
        &user_rules,
        state,
    )
    .await?;
    state.windivert.update_plans(res.listener_plans);
    save_chains(base, &list)?;
    state.probe_worker.clear_ippure_cache();
    Ok(list)
}

#[tauri::command]
pub async fn delete_chain_cmd(
    app: tauri::AppHandle,
    id: String,
    state: State<'_, AppState>,
) -> Result<Vec<ChainedProxyRule>, String> {
    let base = app_data_dir();
    let list = delete_chain_in_dir(&base, &id, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "chain-deleted");
    Ok(list)
}

#[tauri::command]
pub fn list_app_rules_cmd() -> Vec<AppProxyRule> {
    let base = app_data_dir();
    load_app_rules(&base)
}

async fn fetch_active_connections_best_effort(
    base: &Path,
    settings: &AppSettings,
    state: &AppState,
) -> Vec<ConnectionItem> {
    if !state.mihomo.status(base, settings).running {
        return Vec::new();
    }
    let _poll_guard = state.conn_poll_lock.lock().await;
    match poll_and_reconcile_core_connections_unlocked(base, settings, state).await {
        Ok(snap) => snap.items,
        Err(_) => Vec::new(),
    }
}

#[tauri::command]
pub async fn get_app_proxy_sync_snapshot_cmd(
    state: State<'_, AppState>,
) -> Result<crate::models::AppProxySyncSnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let active_connections = fetch_active_connections_best_effort(&base, &settings, &state).await;
    let startup_drift = state
        .startup_app_proxy_drift
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let target_port = settings.mixed_port;
    tokio::task::spawn_blocking(move || {
        let rules = load_app_rules(&base);
        let env = crate::app_proxy_sync::AppProxySyncEnv::from_system(&rules);
        crate::app_proxy_sync::build_snapshot_in_dir(
            &base,
            &env,
            target_port,
            &active_connections,
            startup_drift,
            None,
        )
    })
    .await
    .map_err(|e| format!("读取应用代理同步状态失败: {}", e))
}

#[tauri::command]
pub async fn set_app_proxy_sync_managed_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    auto_sync_on_port_change: Option<bool>,
    app_id: Option<String>,
    app_managed: Option<bool>,
    entry_id: Option<String>,
    entry_managed: Option<bool>,
) -> Result<crate::models::AppProxySyncSnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let active_connections = fetch_active_connections_best_effort(&base, &settings, &state).await;
    let startup_drift = state
        .startup_app_proxy_drift
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let target_port = settings.mixed_port;
    let snap = tokio::task::spawn_blocking(move || -> Result<crate::models::AppProxySyncSnapshot, String> {
        crate::app_proxy_sync::set_managed_in_dir(
            &base,
            auto_sync_on_port_change,
            app_id.as_deref(),
            app_managed,
            entry_id.as_deref(),
            entry_managed,
        )?;
        let rules = load_app_rules(&base);
        let env = crate::app_proxy_sync::AppProxySyncEnv::from_system(&rules);
        Ok(crate::app_proxy_sync::build_snapshot_in_dir(
            &base,
            &env,
            target_port,
            &active_connections,
            startup_drift,
            None,
        ))
    })
    .await
    .map_err(|e| format!("更新应用代理托管状态异常: {}", e))??;
    let _ = tauri::Emitter::emit(&app, "prismline://app-proxy-sync-updated", "managed-changed");
    Ok(snap)
}

#[tauri::command]
pub async fn sync_app_proxy_configs_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    app_id: Option<String>,
) -> Result<crate::models::AppProxySyncRunResult, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let active_connections = fetch_active_connections_best_effort(&base, &settings, &state).await;
    let target_port = settings.mixed_port;
    let (res, next_drift) = tokio::task::spawn_blocking(move || {
        let rules = load_app_rules(&base);
        let env = crate::app_proxy_sync::AppProxySyncEnv::from_system(&rules);
        let run = crate::app_proxy_sync::sync_apps_in_dir(
            &base,
            &env,
            target_port,
            app_id.as_deref(),
            false,
            &active_connections,
            None,
        );
        let drift = crate::app_proxy_sync::inspect_startup_drift(&base, &env, target_port);
        (run, drift)
    })
    .await
    .map_err(|e| format!("同步应用代理配置任务异常: {}", e))?;
    if let Ok(mut slot) = state.startup_app_proxy_drift.lock() {
        *slot = next_drift.clone();
    }
    if res.updated_count > 0 || res.failed_count > 0 {
        state.mihomo.push_log(format!(
            "[Prismline] 应用代理配置同步完成: 更新 {}，跳过 {}，失败 {}",
            res.updated_count, res.skipped_count, res.failed_count
        ));
    }
    let _ = tauri::Emitter::emit(&app, "prismline://app-proxy-sync-updated", "manual-sync");
    let mut final_res = res;
    final_res.snapshot.startup_drift_detected = next_drift.is_some();
    final_res.snapshot.startup_drift_summary = next_drift;
    Ok(final_res)
}

pub async fn save_app_rule_in_dir(
    base: &Path,
    mut rule: AppProxyRule,
    state: &AppState,
) -> Result<Vec<AppProxyRule>, String> {
    validate_safe_id(&rule.id)?;
    if rule.name.trim().is_empty() {
        return Err("应用规则名称不能为空".to_string());
    }
    validate_app_rule_inputs(&rule)?;

    if rule.icon_data_url.is_none() {
        if let Some(exe) = rule
            .exe_path
            .as_deref()
            .filter(|p| !p.trim().is_empty() && Path::new(p.trim()).is_file())
            .map(|p| p.to_string())
        {
            let base_owned = base.to_path_buf();
            if let Ok(icon) =
                tokio::task::spawn_blocking(move || extract_and_cache_icon_data_url(&base_owned, &exe, None))
                    .await
            {
                rule.icon_data_url = icon;
            }
        }
    }

    let _tx = state.tx_lock.lock().await;
    ensure_dirs(base)?;
    let settings = load_settings(base);
    let store = load_profile_store(base);
    let chains = load_chains(base);
    let user_rules = load_user_rules(base);
    let raw = active_raw_yaml(base, &store);

    let mut list = load_app_rules(base);
    if let Some(pos) = list.iter().position(|r| r.id == rule.id) {
        let existing = &list[pos];
        rule.verified_hits = rule.verified_hits.max(existing.verified_hits);
        if rule.icon_data_url.is_none() {
            rule.icon_data_url = existing.icon_data_url.clone();
        }
        if rule.last_exit_ip.is_none() {
            rule.last_exit_ip = existing.last_exit_ip.clone();
        }
        list[pos] = rule;
    } else {
        list.push(rule);
    }

    let res = reconcile_and_apply_full(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &list,
        &user_rules,
        state,
    )
    .await?;
    state.windivert.update_plans(res.listener_plans);
    save_app_rules(base, &list)?;
    Ok(list)
}

#[tauri::command]
pub async fn save_app_rule_cmd(
    rule: AppProxyRule,
    state: State<'_, AppState>,
) -> Result<Vec<AppProxyRule>, String> {
    let base = app_data_dir();
    save_app_rule_in_dir(&base, rule, &state).await
}

pub async fn delete_app_rule_in_dir(
    base: &Path,
    id: &str,
    state: &AppState,
) -> Result<Vec<AppProxyRule>, String> {
    let clean_id = validate_safe_id(id)?;
    let _tx = state.tx_lock.lock().await;

    let settings = load_settings(base);
    let store = load_profile_store(base);
    let chains = load_chains(base);
    let user_rules = load_user_rules(base);
    let raw = active_raw_yaml(base, &store);

    let mut list = load_app_rules(base);
    list.retain(|r| r.id != clean_id);

    let res = reconcile_and_apply_full(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &list,
        &user_rules,
        state,
    )
    .await?;
    state.windivert.update_plans(res.listener_plans);
    save_app_rules(base, &list)?;
    Ok(list)
}

#[tauri::command]
pub async fn delete_app_rule_cmd(
    id: String,
    state: State<'_, AppState>,
) -> Result<Vec<AppProxyRule>, String> {
    let base = app_data_dir();
    delete_app_rule_in_dir(&base, &id, &state).await
}

#[tauri::command]
pub fn list_user_rules_cmd() -> Vec<UserRuleOverride> {
    let base = app_data_dir();
    load_user_rules(&base)
}

async fn apply_and_save_user_rules_locked(
    base: &Path,
    rules: Vec<UserRuleOverride>,
    state: &AppState,
) -> Result<Vec<UserRuleOverride>, String> {
    for r in &rules {
        validate_safe_id(&r.id)?;
        let _ = validate_user_rule_override(r)?;
    }

    ensure_dirs(base)?;
    let settings = load_settings(base);
    let store = load_profile_store(base);
    let chains = load_chains(base);
    let app_rules = load_app_rules(base);
    let raw = active_raw_yaml(base, &store);

    let res = reconcile_and_apply_full(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &app_rules,
        &rules,
        state,
    )
    .await?;
    state.windivert.update_plans(res.listener_plans);
    save_user_rules(base, &rules)?;
    Ok(rules)
}

pub async fn save_user_rules_in_dir(
    base: &Path,
    rules: Vec<UserRuleOverride>,
    state: &AppState,
) -> Result<Vec<UserRuleOverride>, String> {
    let _tx = state.tx_lock.lock().await;
    apply_and_save_user_rules_locked(base, rules, state).await
}

#[tauri::command]
pub async fn save_user_rules_cmd(
    rules: Vec<UserRuleOverride>,
    state: State<'_, AppState>,
) -> Result<Vec<UserRuleOverride>, String> {
    let base = app_data_dir();
    save_user_rules_in_dir(&base, rules, &state).await
}

#[tauri::command]
pub async fn save_user_rule_cmd(
    rule: UserRuleOverride,
    state: State<'_, AppState>,
) -> Result<Vec<UserRuleOverride>, String> {
    let base = app_data_dir();
    let clean_id = validate_safe_id(&rule.id)?.to_string();
    let mut normalized = rule;
    normalized.id = clean_id.clone();
    let _ = validate_user_rule_override(&normalized)?;

    let _tx = state.tx_lock.lock().await;
    let mut existing = load_user_rules(&base);
    if let Some(pos) = existing.iter().position(|r| r.id == clean_id) {
        existing[pos] = normalized;
    } else {
        existing.insert(0, normalized);
    }
    apply_and_save_user_rules_locked(&base, existing, &state).await
}

#[tauri::command]
pub async fn delete_user_rule_cmd(
    id: String,
    state: State<'_, AppState>,
) -> Result<Vec<UserRuleOverride>, String> {
    let clean_id = validate_safe_id(&id)?;
    let base = app_data_dir();
    let _tx = state.tx_lock.lock().await;
    let mut existing = load_user_rules(&base);
    existing.retain(|r| r.id != clean_id);
    apply_and_save_user_rules_locked(&base, existing, &state).await
}

#[tauri::command]
pub async fn preview_app_injected_rules_cmd() -> Result<Vec<String>, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || {
        let settings = load_settings(&base);
        let store = load_profile_store(&base);
        let chains = load_chains(&base);
        let app_rules = load_app_rules(&base);
        let user_rules = load_user_rules(&base);
        let raw = active_raw_yaml(&base, &store);

        let out = build_runtime_yaml_with_overrides(
            raw.as_deref(),
            &settings,
            &chains,
            &app_rules,
            &user_rules,
        )?;
        let parsed: serde_yaml::Value = serde_yaml::from_str(&out.yaml_text)
            .map_err(|e| format!("解析预览规则失败: {}", e))?;
        let mut preview_lines = Vec::new();
        if let Some(seq) = parsed
            .as_mapping()
            .and_then(|m| m.get(&serde_yaml::Value::String("rules".into())))
            .and_then(|v| v.as_sequence())
        {
            for item in seq {
                if let Some(line) = item.as_str() {
                    let upper = line.to_ascii_uppercase();
                    if upper.starts_with("PROCESS-")
                        || upper.starts_with("AND,((PROCESS-")
                        || upper.starts_with("IP-CIDR,127.0.0.0/8,DIRECT")
                        || upper.starts_with("IP-CIDR6,::1/128,DIRECT")
                        || upper.starts_with("DOMAIN,LOCALHOST,DIRECT")
                        || (settings.app_split_enabled
                            && settings.app_split_mode.eq_ignore_ascii_case("whitelist")
                            && line == "MATCH,DIRECT")
                    {
                        preview_lines.push(line.to_string());
                    }
                }
            }
        }
        Ok(preview_lines)
    })
    .await
    .map_err(|e| format!("预览注入规则任务异常: {}", e))?
}

#[tauri::command]
pub async fn get_rule_providers_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<RuleProviderView>, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Ok(Vec::new());
    }
    fetch_rule_providers(&state.mihomo.http_client, &settings).await
}

#[tauri::command]
pub async fn update_rule_provider_cmd(
    name: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    update_rule_provider(&state.mihomo.http_client, &settings, &name).await
}

#[tauri::command]
pub async fn scan_installed_apps_cmd() -> Result<Vec<InstalledAppInfo>, String> {
    tokio::task::spawn_blocking(scan_installed_apps)
        .await
        .map_err(|e| format!("扫描已安装应用失败: {}", e))
}

#[tauri::command]
pub async fn scan_running_processes_cmd() -> Result<Vec<RunningProcessInfo>, String> {
    tokio::task::spawn_blocking(scan_running_processes)
        .await
        .map_err(|e| format!("扫描运行中进程失败: {}", e))
}

#[tauri::command]
pub async fn resolve_shortcut_cmd(path: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || resolve_shortcut_target(&path))
        .await
        .map_err(|e| format!("解析快捷方式任务异常: {}", e))?
}

#[tauri::command]
pub async fn extract_app_icon_cmd(exe_path: String) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || extract_app_icon_for_exe(&exe_path))
        .await
        .map_err(|e| format!("提取应用图标失败: {}", e))
}

#[tauri::command]
pub fn get_core_status_cmd(state: State<'_, AppState>) -> CoreStatus {
    let base = app_data_dir();
    let settings = load_settings(&base);
    state.mihomo.status(&base, &settings)
}

async fn replay_saved_group_selections(
    base: &Path,
    settings: &AppSettings,
    state: &AppState,
) {
    let _sel_tx = state.select_proxy_lock.lock().await;
    if !state.mihomo.status(base, settings).running {
        return;
    }
    let saved_selections = load_group_selections(base);
    if saved_selections.is_empty() {
        return;
    }
    for (group, node) in saved_selections {
        let _ = select_proxy_node(&state.mihomo.http_client, settings, &group, &node).await;
    }
}

async fn start_core_unlocked(base: &Path, state: &AppState) -> Result<CoreStatus, String> {
    let settings = load_settings(base);
    let was_running = state.mihomo.status(base, &settings).running;
    let apply_res = match apply_current_state_opts_unlocked(base, state, true).await {
        Ok(res) => res,
        Err(err) => {
            if !was_running {
                state.rate_limiter.stop_all();
            }
            state.mihomo.set_last_error(Some(err.clone()));
            state
                .mihomo
                .push_log(format!("[Prismline] 启动前配置合成/校验失败: {}", err));
            return Err(err);
        }
    };
    if let Err(e) = state.mihomo.start_async(base, &settings).await {
        state.overlay_mesh.stop_mode_a_only();
        state.multipath_mux.stop();
        state.rate_limiter.stop_all();
        let _ = crate::sysproxy::reconcile_system_proxy_if_live_app_dir(base, &settings, false);
        state.pac_server.stop();
        return Err(e);
    }
    let mux_cfg = load_link_aggregation_config(base);
    let pool_cfg = load_proxy_pool(base);
    let overlay_cfg = load_overlay_mesh_config(base);
    if let Err(e) = state.overlay_mesh.reconcile(base, &overlay_cfg).await {
        state.mihomo.push_log(format!("[Prismline] 启动同步异地组网失败: {}", e));
    }
    if let Err(e) = reconcile_mux_for_apply(
        base,
        &settings,
        &mux_cfg,
        &apply_res.mux_leg_ports,
        &pool_cfg,
        state,
    )
    .await
    {
        state.mihomo.push_log(format!("[Prismline] 启动同步链路聚合失败: {}", e));
    }
    reconcile_pac_and_sysproxy_in_dir(base, &settings, true, state).await;
    replay_saved_group_selections(base, &settings, state).await;
    Ok(state.mihomo.status(base, &settings))
}

pub async fn start_core_in_dir(base: &Path, state: &AppState) -> Result<CoreStatus, String> {
    let _tx = state.tx_lock.lock().await;
    start_core_unlocked(base, state).await
}

#[tauri::command]
pub async fn start_core_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<CoreStatus, String> {
    let base = app_data_dir();
    let status = start_core_in_dir(&base, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "core-started");
    Ok(status)
}

async fn stop_core_unlocked(base: &Path, state: &AppState) -> Result<CoreStatus, String> {
    let settings = load_settings(base);
    let _ = crate::sysproxy::reconcile_system_proxy_if_live_app_dir(base, &settings, false);
    state.pac_server.stop();
    state.traffic_stats.reset_cursors();
    state.overlay_mesh.stop_mode_a_only();
    state.multipath_mux.stop();
    state.rate_limiter.stop_all();
    state.mihomo.stop()?;
    Ok(state.mihomo.status(base, &settings))
}

pub async fn stop_core_in_dir(base: &Path, state: &AppState) -> Result<CoreStatus, String> {
    let _tx = state.tx_lock.lock().await;
    stop_core_unlocked(base, state).await
}

#[tauri::command]
pub async fn stop_core_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<CoreStatus, String> {
    let base = app_data_dir();
    let status = stop_core_in_dir(&base, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "core-stopped");
    Ok(status)
}

pub async fn get_proxies_snapshot_in_dir(
    base: &Path,
    state: &AppState,
) -> Result<ProxiesSnapshot, String> {
    let settings = load_settings(base);
    let status = state.mihomo.status(base, &settings);
    if !status.running {
        let store = load_profile_store(base);
        let chains = load_chains(base);
        let rules = load_app_rules(base);
        let mut snap = if let Some(raw) = active_raw_yaml(base, &store) {
            let eff = apply_custom_nodes_in_dir(base, Some(&raw))?.unwrap_or(raw);
            build_offline_proxies_snapshot(&eff, &settings, &chains, &rules)?
        } else if let Ok(rt) = fs::read_to_string(runtime_config_path(base)) {
            if !rt.trim().is_empty() {
                build_offline_proxies_snapshot(&rt, &settings, &chains, &rules)?
            } else if let Some(eff) = apply_custom_nodes_in_dir(base, None)? {
                build_offline_proxies_snapshot(&eff, &settings, &chains, &rules)?
            } else {
                return Ok(ProxiesSnapshot {
                    groups: Vec::new(),
                    nodes: HashMap::new(),
                    core_running: false,
                });
            }
        } else if let Some(eff) = apply_custom_nodes_in_dir(base, None)? {
            build_offline_proxies_snapshot(&eff, &settings, &chains, &rules)?
        } else {
            return Ok(ProxiesSnapshot {
                groups: Vec::new(),
                nodes: HashMap::new(),
                core_running: false,
            });
        };
        overlay_saved_group_selections(&mut snap, &load_group_selections(base));
        let pid = store.active_id.clone().unwrap_or_else(|| "runtime".to_string());
        for (node_name, ms) in state.probe_worker.cached_delays_for_profile(&pid) {
            if let Some(node) = snap.nodes.get_mut(&node_name) {
                node.delay = Some(ms);
            }
        }
        return Ok(snap);
    }

    let rt_yaml = fs::read_to_string(runtime_config_path(base)).ok();
    let preferred_order = rt_yaml
        .as_deref()
        .map(extract_group_order_from_yaml)
        .unwrap_or_default();
    let mut snap = fetch_proxies(&state.mihomo.http_client, &settings, &preferred_order).await?;
    // The controller can briefly return its pre-switch `now` value immediately
    // after a successful PUT. The persisted selection is the source of truth
    // for SparkleX-owned quick switches, so overlay it before publishing the
    // snapshot and avoid the dashboard jumping back to the first node.
    overlay_saved_group_selections(&mut snap, &load_group_selections(base));
    let mut server_map = rt_yaml
        .as_deref()
        .map(extract_proxy_servers_from_yaml)
        .unwrap_or_default();
    if server_map.is_empty() {
        let store = load_profile_store(base);
        if let Some(raw) = active_raw_yaml(base, &store) {
            server_map = extract_proxy_servers_from_yaml(&raw);
        }
    }
    if !server_map.is_empty() {
        for (name, detail) in snap.nodes.iter_mut() {
            if detail.all.is_empty() && detail.server.is_none() {
                if let Some(srv) = server_map.get(name) {
                    detail.server = Some(srv.clone());
                }
            }
        }
    }
    Ok(snap)
}

fn overlay_saved_group_selections(
    snap: &mut ProxiesSnapshot,
    saved: &HashMap<String, String>,
) {
    for group in &mut snap.groups {
        if !group.group_type.eq_ignore_ascii_case("Selector") {
            continue;
        }
        let Some(chosen) = saved.get(&group.name) else {
            continue;
        };
        if !group.all.iter().any(|candidate| candidate == chosen) {
            continue;
        }
        group.now = chosen.clone();
        if let Some(detail) = snap.nodes.get_mut(&group.name) {
            detail.now = Some(chosen.clone());
        }
    }
    if let Some(chosen) = saved.get("GLOBAL") {
        if let Some(detail) = snap.nodes.get_mut("GLOBAL") {
            if detail.all.iter().any(|candidate| candidate == chosen) {
                detail.now = Some(chosen.clone());
            }
        }
    }
}

#[tauri::command]
pub async fn get_proxies_snapshot_cmd(
    state: State<'_, AppState>,
) -> Result<ProxiesSnapshot, String> {
    let base = app_data_dir();
    get_proxies_snapshot_in_dir(&base, &state).await
}

pub async fn select_proxy_in_dir(
    base: &Path,
    group: &str,
    node: &str,
    state: &AppState,
) -> Result<(), String> {
    let group_trimmed = group.trim();
    let node_trimmed = node.trim();
    if group_trimmed.is_empty() || node_trimmed.is_empty() {
        return Err("策略组名称和节点名称不能为空".to_string());
    }
    let _sel_tx = state.select_proxy_lock.lock().await;
    let settings = load_settings(base);
    if state.mihomo.status(base, &settings).running {
        select_proxy_node(&state.mihomo.http_client, &settings, group_trimmed, node_trimmed)
            .await?;
    } else {
        // Validate against the active offline profile before persisting to prevent stale replays.
        let store = load_profile_store(base);
        let chains = load_chains(base);
        let rules = load_app_rules(base);
        let raw_opt = active_raw_yaml(base, &store).or_else(|| {
            fs::read_to_string(runtime_config_path(base))
                .ok()
                .filter(|s| !s.trim().is_empty())
        });
        let raw_eff = apply_custom_nodes_in_dir(base, raw_opt.as_deref())?;
        let Some(raw) = raw_eff else {
            return Err("尚未激活订阅配置，无法保存策略选择".to_string());
        };
        let snap = build_offline_proxies_snapshot(&raw, &settings, &chains, &rules)?;
        if group_trimmed == "GLOBAL" {
            let Some(global_node) = snap.nodes.get("GLOBAL") else {
                return Err("当前订阅未生成 GLOBAL 策略组".to_string());
            };
            if !global_node.all.iter().any(|n| n == node_trimmed) {
                return Err(format!("节点「{}」不在 GLOBAL 可选列表中", node_trimmed));
            }
        } else {
            let Some(g) = snap.groups.iter().find(|g| g.name == group_trimmed) else {
                return Err(format!("策略组「{}」不存在于当前订阅", group_trimmed));
            };
            if !g.group_type.eq_ignore_ascii_case("Selector") {
                return Err("自动测速或负载均衡策略组不支持手动固定节点".to_string());
            }
            if !g.all.iter().any(|n| n == node_trimmed) {
                return Err(format!("节点「{}」不在策略组「{}」中", node_trimmed, group_trimmed));
            }
        }
    }
    let _guard = state
        .group_sel_lock
        .lock()
        .map_err(|_| "策略选择状态锁不可用".to_string())?;
    let mut saved = load_group_selections(base);
    saved.insert(group_trimmed.to_string(), node_trimmed.to_string());
    save_group_selections(base, &saved)?;
    drop(_guard);

    let store = load_profile_store(base);
    let pid = store.active_id.clone().unwrap_or_else(|| "runtime".to_string());
    let yaml_opt = active_raw_yaml(base, &store).or_else(|| {
        fs::read_to_string(runtime_config_path(base))
            .ok()
            .filter(|s| !s.trim().is_empty())
    });
    if let Some(raw) = yaml_opt {
        let chains = load_chains(base);
        let effective_yaml = build_runtime_yaml(Some(&raw), &settings, &chains, &[])
            .map(|r| r.yaml_text)
            .unwrap_or(raw);
        let topo = extract_probe_topology_from_yaml(&effective_yaml);
        let dependents = collect_transitive_dependents(&topo, group_trimmed);
        state.probe_worker.invalidate_nodes(&pid, &dependents);
    } else {
        let mut only_self = HashSet::new();
        only_self.insert(group_trimmed.to_string());
        state.probe_worker.invalidate_nodes(&pid, &only_self);
    }
    Ok(())
}

async fn collect_effective_group_selections(
    base: &Path,
    settings: &AppSettings,
    state: &AppState,
) -> HashMap<String, String> {
    let mut selections = load_group_selections(base);
    if state.mihomo.status(base, settings).running {
        if let Ok(live) = fetch_proxies(&state.mihomo.http_client, settings, &[]).await {
            for g in live.groups {
                if g.group_type.eq_ignore_ascii_case("Selector") && !g.now.trim().is_empty() {
                    let is_managed = selections.contains_key(&g.name);
                    let is_non_default = g
                        .all
                        .first()
                        .map(|first| first != &g.now)
                        .unwrap_or(false);
                    if is_managed || is_non_default {
                        selections.insert(g.name, g.now);
                    }
                }
            }
            if let Some(global_node) = live.nodes.get("GLOBAL") {
                if let Some(global_now) = global_node
                    .now
                    .as_ref()
                    .filter(|n| !n.trim().is_empty())
                {
                    let is_managed = selections.contains_key("GLOBAL");
                    let is_non_default = global_node
                        .all
                        .first()
                        .map(|first| first != global_now)
                        .unwrap_or(false);
                    if is_managed || is_non_default {
                        selections.insert("GLOBAL".to_string(), global_now.clone());
                    }
                }
            }
        }
    }
    selections
}

async fn warm_primary_upstream_auto_groups(
    base: &Path,
    settings: &AppSettings,
    state: &AppState,
    roots: &[String],
    group_selections: &HashMap<String, String>,
) {
    let Ok((_, raw_yaml)) = load_effective_yaml_for_probe(base) else {
        return;
    };
    let chains = load_chains(base);
    let effective_yaml = build_runtime_yaml(Some(&raw_yaml), settings, &chains, &[])
        .map(|r| r.yaml_text)
        .unwrap_or(raw_yaml);
    let topo = extract_probe_topology_from_yaml(&effective_yaml);
    let mut expanded_roots = roots.to_vec();
    for root in roots {
        if let Some(meta) = topo.groups.get(root) {
            for member in &meta.members {
                if topo.dialer_map.contains_key(member) {
                    expanded_roots.push(member.clone());
                }
            }
        }
    }
    let auto_groups =
        collect_upstream_auto_groups(&topo, &expanded_roots, group_selections, topo.has_providers);
    if auto_groups.is_empty() {
        return;
    }
    let live_opt = fetch_proxies(&state.mihomo.http_client, settings, &[])
        .await
        .ok();
    for auto_group in auto_groups {
        let needs_warm = live_opt
            .as_ref()
            .and_then(|live| live.nodes.get(&auto_group))
            .map(|detail| {
                detail.now.as_deref().unwrap_or("").trim().is_empty()
                    || detail.delay.unwrap_or(0) <= 0
            })
            .unwrap_or(true);
        if needs_warm {
            let _ = test_group_delay(&state.mihomo.http_client, settings, &auto_group).await;
        }
    }
}

#[tauri::command]
pub async fn select_proxy_cmd(
    app: tauri::AppHandle,
    group: String,
    node: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let base = app_data_dir();
    select_proxy_in_dir(&base, &group, &node, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "proxy-selected");
    Ok(())
}

fn load_active_yaml_for_probe(base: &Path) -> Result<(String, String), String> {
    let store = load_profile_store(base);
    let pid = store.active_id.clone().unwrap_or_else(|| "runtime".to_string());
    if let Some(raw) = active_raw_yaml(base, &store) {
        return Ok((pid, raw));
    }
    if let Ok(rt) = fs::read_to_string(runtime_config_path(base)) {
        if !rt.trim().is_empty() {
            return Ok((pid, rt));
        }
    }
    Err("尚未导入或激活订阅配置，无法执行节点测速或探测".to_string())
}

fn load_effective_yaml_for_probe(base: &Path) -> Result<(String, String), String> {
    let store = load_profile_store(base);
    let (pid, raw) = load_active_yaml_for_probe(base)?;
    let (after_ovr, _, _) = crate::overrides::apply_active_overrides_to_yaml(
        base,
        store.active_id.as_deref(),
        &raw,
    )?;
    let with_custom = apply_custom_nodes_in_dir(base, Some(&after_ovr))?.unwrap_or(after_ovr);
    Ok((pid, with_custom))
}

pub async fn test_proxy_delay_in_dir(
    base: &Path,
    proxy_name: &str,
    state: &AppState,
) -> Result<i64, String> {
    let delay_epoch = state.probe_worker.delay_epoch();
    let settings = load_settings(base);
    let profile_id = load_profile_store(base)
        .active_id
        .unwrap_or_else(|| "runtime".to_string());
    let node_epoch = state.probe_worker.delay_node_epoch(&profile_id, proxy_name);
    let selections = collect_effective_group_selections(base, &settings, state).await;
    let res = if state.mihomo.status(base, &settings).running {
        warm_primary_upstream_auto_groups(
            base,
            &settings,
            state,
            &[proxy_name.to_string()],
            &selections,
        )
        .await;
        test_proxy_delay(&state.mihomo.http_client, &settings, proxy_name).await
    } else {
        let (_, raw_yaml) = load_effective_yaml_for_probe(base)?;
        let chains = load_chains(base);
        state
            .probe_worker
            .test_proxy_delay(base, &settings, &chains, &raw_yaml, proxy_name, &selections)
            .await
    };
    match &res {
        Ok(ms) => state.probe_worker.record_delay_with_node_epoch(
            delay_epoch,
            Some(node_epoch),
            &profile_id,
            proxy_name,
            *ms,
        ),
        Err(err) if err.contains("HTTP 503") || err.contains("HTTP 504") => {
            state.probe_worker.record_delay_with_node_epoch(
                delay_epoch,
                Some(node_epoch),
                &profile_id,
                proxy_name,
                0,
            );
        }
        Err(_) => {}
    }
    res
}

#[tauri::command]
pub async fn test_proxy_delay_cmd(
    proxy_name: String,
    state: State<'_, AppState>,
) -> Result<i64, String> {
    let base = app_data_dir();
    test_proxy_delay_in_dir(&base, &proxy_name, &state).await
}

pub async fn test_group_delay_in_dir(
    base: &Path,
    group_name: &str,
    state: &AppState,
) -> Result<HashMap<String, i64>, String> {
    let delay_epoch = state.probe_worker.delay_epoch();
    let settings = load_settings(base);
    let profile_id = load_profile_store(base)
        .active_id
        .unwrap_or_else(|| "runtime".to_string());
    let node_epochs = state.probe_worker.delay_node_epochs_for_profile(&profile_id);
    let selections = collect_effective_group_selections(base, &settings, state).await;
    if state.mihomo.status(base, &settings).running {
        warm_primary_upstream_auto_groups(
            base,
            &settings,
            state,
            &[group_name.to_string()],
            &selections,
        )
        .await;
        let live_members: Vec<String> = fetch_proxies(&state.mihomo.http_client, &settings, &[])
            .await
            .ok()
            .and_then(|snap| {
                if group_name == "GLOBAL" {
                    snap.nodes.get("GLOBAL").map(|n| n.all.clone())
                } else {
                    snap.groups
                        .into_iter()
                        .find(|g| g.name == group_name)
                        .map(|g| g.all)
                }
            })
            .unwrap_or_default();
        let res = test_group_delay(&state.mihomo.http_client, &settings, group_name).await?;
        state.probe_worker.record_group_delays_with_node_epochs(
            delay_epoch,
            Some(&node_epochs),
            &profile_id,
            &live_members,
            &res,
        );
        return Ok(res);
    }
    let (_, raw_yaml) = load_effective_yaml_for_probe(base)?;
    let chains = load_chains(base);
    let rules = load_app_rules(base);
    let offline_members = build_offline_proxies_snapshot(&raw_yaml, &settings, &chains, &rules)
        .ok()
        .and_then(|snap| {
            if group_name == "GLOBAL" {
                snap.nodes.get("GLOBAL").map(|n| n.all.clone())
            } else {
                snap.groups
                    .into_iter()
                    .find(|g| g.name == group_name)
                    .map(|g| g.all)
            }
        })
        .unwrap_or_default();
    let mut res = state
        .probe_worker
        .test_group_delay(base, &settings, &chains, &raw_yaml, group_name, &selections)
        .await?;
    for member in &offline_members {
        if !matches!(
            member.as_str(),
            "DIRECT" | "REJECT" | "REJECT-DROP" | "PASS" | "COMPATIBLE"
        ) {
            res.entry(member.clone()).or_insert(0);
        }
    }
    state.probe_worker.record_group_delays_with_node_epochs(
        delay_epoch,
        Some(&node_epochs),
        &profile_id,
        &offline_members,
        &res,
    );
    Ok(res)
}

#[tauri::command]
pub async fn test_group_delay_cmd(
    group_name: String,
    state: State<'_, AppState>,
) -> Result<HashMap<String, i64>, String> {
    let base = app_data_dir();
    test_group_delay_in_dir(&base, &group_name, &state).await
}

#[tauri::command]
pub fn get_cached_node_ippure_cmd(
    state: State<'_, AppState>,
) -> Result<HashMap<String, ExitIpInfo>, String> {
    let base = app_data_dir();
    let profile_id = load_profile_store(&base)
        .active_id
        .unwrap_or_else(|| "runtime".to_string());
    Ok(state.probe_worker.cached_ippure_for_profile(&profile_id))
}

#[tauri::command]
pub async fn probe_proxy_node_ippure_cmd(
    proxy_name: String,
    force_refresh: Option<bool>,
    state: State<'_, AppState>,
) -> Result<ExitIpInfo, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let (profile_id, raw_yaml) = load_effective_yaml_for_probe(&base)?;
    let chains = load_chains(&base);
    let selections = collect_effective_group_selections(&base, &settings, &state).await;
    state
        .probe_worker
        .probe_node_ippure(
            &base,
            &settings,
            &chains,
            &raw_yaml,
            &profile_id,
            &proxy_name,
            &selections,
            force_refresh.unwrap_or(false),
        )
        .await
}

#[tauri::command]
pub fn launch_proxied_terminal_cmd() -> Result<String, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let port = resolve_effective_toolbox_proxy_port(settings.mixed_port);
    let http_proxy = format!("http://127.0.0.1:{}", port);
    let socks_proxy = format!("socks5h://127.0.0.1:{}", port);
    let no_proxy = "localhost,127.0.0.1,::1,.cn";

    #[cfg(target_os = "windows")]
    {
        use base64::Engine as _;
        // Use UTF-16LE -EncodedCommand so wt.exe's semicolon arg parser and single-instance
        // IPC broker cannot drop or split the proxy environment variables.
        let ps_script = format!(
            "$env:HTTP_PROXY='{hp}'; $env:HTTPS_PROXY='{hp}'; $env:ALL_PROXY='{sp}'; $env:NO_PROXY='{np}'; \
             $env:http_proxy='{hp}'; $env:https_proxy='{hp}'; $env:all_proxy='{sp}'; $env:no_proxy='{np}'; \
             Write-Host 'Prismline 代理终端已就绪 ({hp})' -ForegroundColor Cyan",
            hp = http_proxy,
            sp = socks_proxy,
            np = no_proxy
        );
        let utf16_bytes: Vec<u8> = ps_script
            .encode_utf16()
            .flat_map(|u| u.to_le_bytes())
            .collect();
        let encoded = base64::engine::general_purpose::STANDARD.encode(utf16_bytes);

        let mut wt = std::process::Command::new("wt.exe");
        wt.args(["-w", "new", "powershell.exe", "-NoExit", "-EncodedCommand", &encoded]);
        if wt.spawn().is_ok() {
            return Ok(format!("已启动 Windows Terminal（代理 :{}）", port));
        }

        let mut ps = std::process::Command::new("powershell.exe");
        ps.args(["-NoExit", "-EncodedCommand", &encoded]);
        ps.spawn()
            .map_err(|e| format!("启动代理终端失败: {}", e))?;
        return Ok(format!("已启动 PowerShell（代理 :{}）", port));
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (http_proxy, socks_proxy, no_proxy);
        Err("仅支持 Windows 桌面环境一键开启代理终端".to_string())
    }
}

pub async fn poll_and_reconcile_core_connections_unlocked(
    base: &Path,
    settings: &AppSettings,
    state: &AppState,
) -> Result<crate::mihomo::ConnectionsSnapshotMeta, String> {
    let epoch = state.traffic_stats.current_epoch();
    let snap = fetch_connections_with_totals(&state.mihomo.http_client, settings).await?;
    let now_ms = Utc::now().timestamp_millis();
    if state
        .traffic_stats
        .reconcile_connections_no_flush(epoch, &snap.items, now_ms)
    {
        state.traffic_stats.spawn_flush_if_needed();
    }
    let _ = record_rule_hits_from_connections_in_dir(base, &snap.items, state).await;
    Ok(snap)
}

#[tauri::command]
pub async fn get_connections_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<ConnectionItem>, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Ok(Vec::new());
    }
    let _poll_guard = state.conn_poll_lock.lock().await;
    let snap = poll_and_reconcile_core_connections_unlocked(&base, &settings, &state).await?;
    Ok(snap.items)
}

#[tauri::command]
pub async fn close_connection_cmd(
    connection_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Err("Mihomo 内核未运行".to_string());
    }
    close_connection(&state.mihomo.http_client, &settings, &connection_id).await
}

#[tauri::command]
pub async fn close_process_connections_cmd(
    process_name: String,
    process_path: Option<String>,
    state: State<'_, AppState>,
) -> Result<CloseConnectionsResult, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Ok(CloseConnectionsResult {
            matched: 0,
            closed: 0,
        });
    }
    let (res, conns) = close_connections_for_process(
        &state.mihomo.http_client,
        &settings,
        &process_name,
        process_path.as_deref(),
    )
    .await?;
    let _ = record_rule_hits_from_connections_in_dir(&base, &conns, &state).await;
    Ok(res)
}

#[tauri::command]
pub fn get_core_logs_cmd(state: State<'_, AppState>) -> Vec<String> {
    state
        .mihomo
        .log_buffer
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_windivert_status_cmd(state: State<'_, AppState>) -> WinDivertStatus {
    let base = app_data_dir();
    state.windivert.status(&base)
}

#[tauri::command]
pub fn set_windivert_running_cmd(
    enable: bool,
    state: State<'_, AppState>,
) -> Result<WinDivertStatus, String> {
    let base = app_data_dir();
    state.windivert.set_running(&base, enable)
}

#[tauri::command]
pub async fn run_six_layer_audit_cmd(
    state: State<'_, AppState>,
) -> Result<SixLayerAuditReport, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let report = tokio::task::spawn_blocking(move || run_six_layer_audit_in_dir(&base, &settings))
        .await
        .map_err(|e| format!("网络基线体检任务失败: {}", e))?;
    if let Ok(mut guard) = state.latest_audit_report.lock() {
        *guard = Some(report.clone());
    }
    Ok(report)
}

#[tauri::command]
pub fn get_latest_six_layer_audit_cmd(
    state: State<'_, AppState>,
) -> Option<SixLayerAuditReport> {
    state
        .latest_audit_report
        .lock()
        .ok()
        .and_then(|g| g.clone())
}

#[tauri::command]
pub async fn set_overlay_autostart_cmd(
    target: String,
    network_id: Option<String>,
    enabled: bool,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    let _tx = state.tx_lock.lock().await;
    let mut cfg = load_overlay_mesh_config(&base);
    let mode = target.trim().to_ascii_lowercase();
    match mode.as_str() {
        "network" => {
            let id = network_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "缺少网络实例 ID".to_string())?;
            let Some(net) = cfg.easytier_networks.iter_mut().find(|n| n.id == id) else {
                return Err("未找到指定的 EasyTier 网络配置".to_string());
            };
            net.auto_start = enabled;
        }
        "config_server" => {
            cfg.easytier_config_server_enabled = enabled;
        }
        "managed_easytier" => {
            cfg.managed_easytier_enabled = enabled;
            if enabled {
                cfg.enabled = true;
                cfg.easytier_coexist_enabled = Some(true);
                cfg.mode = "single_tun_userspace".to_string();
            }
        }
        "tailscale" => {
            cfg.tailscale_auto_start = enabled;
        }
        _ => {
            return Err(format!("不支持的自启目标: {}", target));
        }
    }
    cfg.normalize();
    if mode == "managed_easytier" {
        let snap = save_overlay_mesh_config_unlocked(&base, cfg, &state).await?;
        crate::tray::refresh_tray(&app);
        let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "easytier-updated");
        return Ok(snap);
    }
    let _saved = save_overlay_mesh_config(&base, cfg)?;
    let mgr = Arc::clone(&state.overlay_mesh);
    let base_snap = base.clone();
    let snap = tokio::task::spawn_blocking(move || mgr.snapshot(&base_snap))
        .await
        .map_err(|e| format!("读取异地组网状态失败: {}", e))?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "easytier-updated");
    Ok(snap)
}

#[tauri::command]
pub async fn get_startup_privilege_snapshot_cmd(
    state: State<'_, AppState>,
) -> Result<crate::models::StartupPrivilegeSnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let overlay_cfg = load_overlay_mesh_config(&base);
    let svc_status = crate::service_client::get_service_status(&base).await;
    let latest_audit_at = state
        .latest_audit_report
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|r| r.checked_at.clone()));
    let running_ids = state.overlay_mesh.easytier_runtime.running_instance_ids();
    tokio::task::spawn_blocking(move || {
        crate::startup::build_startup_privilege_snapshot(
            &base,
            &settings,
            &overlay_cfg,
            &svc_status,
            latest_audit_at,
            &running_ids,
        )
    })
    .await
    .map_err(|e| format!("读取启动与权限状态失败: {}", e))
}

#[tauri::command]
pub async fn reconcile_startup_registration_cmd(
    state: State<'_, AppState>,
) -> Result<crate::models::StartupPrivilegeSnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let base_reg = base.clone();
    let settings_reg = settings.clone();
    tokio::task::spawn_blocking(move || sync_launch_at_login(&base_reg, &settings_reg))
        .await
        .map_err(|e| format!("同步开机自启任务异常: {}", e))??;
    get_startup_privilege_snapshot_cmd(state).await
}

#[tauri::command]
pub async fn restart_as_admin_cmd(app: tauri::AppHandle) -> Result<(), String> {
    if crate::startup::is_process_elevated() {
        return Ok(());
    }
    let res = tokio::task::spawn_blocking(crate::startup::spawn_relaunch_as_admin)
        .await
        .map_err(|e| format!("提权重启任务异常: {}", e))?;
    res?;
    let app_clone = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(180)).await;
        app_clone.exit(0);
    });
    Ok(())
}

#[tauri::command]
pub async fn apply_first_launch_privilege_setup_cmd(
    app: tauri::AppHandle,
    launch_at_login: bool,
    launch_at_login_elevated: bool,
    silent_autostart: bool,
    close_to_tray: bool,
    relaunch_as_admin: bool,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let old_settings = load_settings(&base);
    let mut next_settings = old_settings.clone();
    next_settings.launch_at_login = launch_at_login;
    next_settings.launch_at_login_elevated = launch_at_login_elevated;
    next_settings.silent_autostart = silent_autostart;
    next_settings.close_to_tray = close_to_tray;
    next_settings.advanced.privilege_prompt_dismissed = true;

    let currently_elevated = crate::startup::is_process_elevated();
    if relaunch_as_admin && !currently_elevated {
        if !crate::storage::is_live_app_dir(&base) || crate::storage::is_isolated_data_dir(&base) {
            return Err("隔离环境禁止执行管理员提权重启".to_string());
        }
        save_settings(&base, &next_settings)?;
        let launch_res = tokio::task::spawn_blocking(|| {
            crate::startup::spawn_relaunch_as_admin_with_options(true)
        })
        .await
        .map_err(|e| format!("提权重启任务异常: {}", e))
        .and_then(|r| r);
        if let Err(err) = launch_res {
            let _ = save_settings(&base, &old_settings);
            return Err(err);
        }
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(180)).await;
            app_clone.exit(0);
        });
        return Ok(next_settings);
    }

    if !currently_elevated {
        next_settings.launch_at_login_elevated = false;
    }
    save_settings(&base, &next_settings)?;
    if crate::storage::is_live_app_dir(&base) && !crate::storage::is_isolated_data_dir(&base) {
        let base_reg = base.clone();
        let settings_reg = next_settings.clone();
        let reg_res = tokio::task::spawn_blocking(move || sync_launch_at_login(&base_reg, &settings_reg))
            .await
            .map_err(|e| format!("同步开机自启任务异常: {}", e))
            .and_then(|r| r);
        if let Err(err) = reg_res {
            let _ = save_settings(&base, &old_settings);
            state.mihomo.push_log(format!("[Prismline] 首次引导同步开机自启失败，已回滚设置: {}", err));
            return Err(err);
        }
    }
    Ok(next_settings)
}

#[tauri::command]
pub async fn execute_safe_repair_cmd(action_id: String) -> Result<RepairSnapshotMeta, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || execute_safe_repair(&base, &action_id))
        .await
        .map_err(|e| format!("执行安全修复任务失败: {}", e))?
}

#[tauri::command]
pub async fn rollback_repair_snapshot_cmd(snapshot_id: String) -> Result<(), String> {
    let clean_id = validate_safe_id(&snapshot_id)?.to_string();
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || rollback_repair_snapshot(&base, &clean_id))
        .await
        .map_err(|e| format!("回滚修复快照任务异常: {}", e))?
}

#[tauri::command]
pub fn list_repair_snapshots_cmd() -> Vec<RepairSnapshotMeta> {
    let base = app_data_dir();
    load_snapshots(&base)
}

#[tauri::command]
pub async fn get_system_connections_cmd(
    state: State<'_, AppState>,
) -> Result<SystemConnectionsSnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    tokio::task::spawn_blocking(move || {
        crate::net_monitor::collect_system_connections_snapshot(&settings, core_running)
    })
    .await
    .map_err(|e| format!("采集本机网卡连接失败: {}", e))
}

#[tauri::command]
pub async fn run_connectivity_matrix_cmd(
    via_proxy: bool,
) -> Vec<ConnectivityTargetResult> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let port = if via_proxy {
        resolve_effective_toolbox_proxy_port(settings.mixed_port)
    } else {
        settings.mixed_port
    };
    run_connectivity_matrix_with_targets(
        port,
        via_proxy,
        &settings.advanced.toolbox_probe_ids,
        &settings.advanced.custom_service_probes,
    )
    .await
}

#[tauri::command]
pub fn validate_custom_probe_url_cmd(url: String) -> Result<String, String> {
    validate_custom_probe_url(&url)
}

#[tauri::command]
pub async fn check_exit_ip_cmd(via_proxy: bool) -> ExitIpInfo {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let port = if via_proxy {
        resolve_effective_toolbox_proxy_port(settings.mixed_port)
    } else {
        settings.mixed_port
    };
    check_exit_ip(port, via_proxy).await
}

fn count_tracked_apps(base: &Path, items: &[ConnectionItem]) -> usize {
    let mut unique: HashSet<String> = HashSet::new();
    for rule in load_app_rules(base) {
        let key = rule.match_value.trim().to_ascii_lowercase();
        if !key.is_empty() {
            unique.insert(key);
        }
    }
    for conn in items {
        let proc_name = conn.process.trim().to_ascii_lowercase();
        if !proc_name.is_empty() {
            unique.insert(proc_name);
        }
    }
    unique.len()
}

#[tauri::command]
pub async fn get_live_telemetry_cmd(
    state: State<'_, AppState>,
) -> Result<LiveTelemetrySnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let _poll_guard = state.conn_poll_lock.lock().await;
    let running = state.mihomo.status(&base, &settings).running;

    let sys_probe_task = tokio::task::spawn_blocking(|| {
        (
            crate::net_monitor::collect_physical_nic_counters(),
            crate::net_monitor::count_active_non_loopback_sockets(),
        )
    });

    if !running {
        let (nic_samples, sys_active_connections) = sys_probe_task.await.unwrap_or_default();
        let now_ms = Utc::now().timestamp_millis();
        state.traffic_stats.reset_cursors();
        let (history, minute_history, sys_up_bps, sys_down_bps, sys_history, sys_minute_history, nics) = state
            .telemetry_tracker
            .lock()
            .map(|mut t| {
                let h = t.record_stopped(now_ms);
                let mh = t.minute_history();
                let (su, sd, sh, smh, ns) = t.record_nic_samples(now_ms, &nic_samples);
                (h, mh, su, sd, sh, smh, ns)
            })
            .unwrap_or_default();
        return Ok(LiveTelemetrySnapshot {
            running: false,
            uptime_secs: 0,
            up_bps: 0,
            down_bps: 0,
            upload_total: 0,
            download_total: 0,
            memory_bytes: 0,
            active_connections: 0,
            proxied_connections: 0,
            direct_connections: 0,
            blocked_connections: 0,
            tracked_apps_count: count_tracked_apps(&base, &[]),
            sampled_at_ms: now_ms,
            history,
            sys_up_bps,
            sys_down_bps,
            sys_active_connections,
            sys_history,
            minute_history,
            sys_minute_history,
            nics,
        });
    }

    let (conns_res, mem_res, sys_res) = tokio::join!(
        poll_and_reconcile_core_connections_unlocked(&base, &settings, &state),
        fetch_memory_inuse(&state.mihomo.http_client, &settings),
        sys_probe_task,
    );
    let (nic_samples, sys_active_connections) = sys_res.unwrap_or_default();
    let now_ms = Utc::now().timestamp_millis();
    let memory_bytes = mem_res.unwrap_or(0);
    let uptime_secs = state.mihomo.uptime_secs();

    match conns_res {
        Ok(snap) => {
            let mut proxied_connections = 0usize;
            let mut blocked_connections = 0usize;
            let mut direct_connections = 0usize;
            for item in &snap.items {
                if is_proxied_chain(&item.chains) {
                    proxied_connections += 1;
                } else if item.chains.iter().any(|c| {
                    let u = c.trim().to_ascii_uppercase();
                    u == "REJECT" || u == "REJECT-DROP"
                }) {
                    blocked_connections += 1;
                } else {
                    direct_connections += 1;
                }
            }

            let tracked_apps_count = count_tracked_apps(&base, &snap.items);
            let (up_bps, down_bps, history, minute_history, sys_up_bps, sys_down_bps, sys_history, sys_minute_history, nics) = state
                .telemetry_tracker
                .lock()
                .map(|mut t| {
                    let (u, d, h) = t.record_sample(now_ms, snap.upload_total, snap.download_total);
                    let mh = t.minute_history();
                    let (su, sd, sh, smh, ns) = t.record_nic_samples(now_ms, &nic_samples);
                    (u, d, h, mh, su, sd, sh, smh, ns)
                })
                .unwrap_or((0, 0, Vec::new(), Vec::new(), 0, 0, Vec::new(), Vec::new(), Vec::new()));

            Ok(LiveTelemetrySnapshot {
                running: true,
                uptime_secs,
                up_bps,
                down_bps,
                upload_total: snap.upload_total,
                download_total: snap.download_total,
                memory_bytes,
                active_connections: snap.items.len(),
                proxied_connections,
                direct_connections,
                blocked_connections,
                tracked_apps_count,
                sampled_at_ms: now_ms,
                history,
                sys_up_bps,
                sys_down_bps,
                sys_active_connections,
                sys_history,
                minute_history,
                sys_minute_history,
                nics,
            })
        }
        Err(_) => {
            let (history, minute_history, sys_up_bps, sys_down_bps, sys_history, sys_minute_history, nics) = state
                .telemetry_tracker
                .lock()
                .map(|mut t| {
                    let h = t.push_point(now_ms, 0, 0);
                    let mh = t.minute_history();
                    let (su, sd, sh, smh, ns) = t.record_nic_samples(now_ms, &nic_samples);
                    (h, mh, su, sd, sh, smh, ns)
                })
                .unwrap_or_default();
            Ok(LiveTelemetrySnapshot {
                running: true,
                uptime_secs,
                up_bps: 0,
                down_bps: 0,
                upload_total: 0,
                download_total: 0,
                memory_bytes,
                active_connections: 0,
                proxied_connections: 0,
                direct_connections: 0,
                blocked_connections: 0,
                tracked_apps_count: count_tracked_apps(&base, &[]),
                sampled_at_ms: now_ms,
                history,
                sys_up_bps,
                sys_down_bps,
                sys_active_connections,
                sys_history,
                minute_history,
                sys_minute_history,
                nics,
            })
        }
    }
}

#[tauri::command]
pub async fn probe_egress_and_ai_cmd(
    via_proxy: bool,
    route_mode: Option<String>,
    state: State<'_, AppState>,
) -> Result<EgressAiProbeReport, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    Ok(probe_egress_and_ai_with_services(
        settings.mixed_port,
        core_running,
        via_proxy,
        route_mode.as_deref(),
        &settings.advanced.dashboard_probe_ids,
        &settings.advanced.custom_service_probes,
    )
    .await)
}

#[tauri::command]
pub async fn get_traffic_stats_cmd(
    windows: Vec<TrafficBucketWindow>,
    source: Option<String>,
    nic: Option<String>,
    state: State<'_, AppState>,
) -> Result<TrafficStatsReport, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if state.mihomo.status(&base, &settings).running {
        let _poll_guard = state.conn_poll_lock.lock().await;
        let _ = poll_and_reconcile_core_connections_unlocked(&base, &settings, &state).await;
    }
    let sampled_at = std::time::Instant::now();
    if let Ok(live_nics) =
        tokio::task::spawn_blocking(crate::net_monitor::collect_physical_nic_counters).await
    {
        if !live_nics.is_empty() {
            state.traffic_stats.seed_known_nics_at(&live_nics, sampled_at);
        }
    }
    let src = source.as_deref().unwrap_or("nic");
    Ok(state
        .traffic_stats
        .query_with_options(&windows, src, nic.as_deref()))
}

#[tauri::command]
pub fn clear_traffic_stats_cmd(state: State<'_, AppState>) -> Result<(), String> {
    state.traffic_stats.clear()
}

pub fn read_app_logs_in_dir(base: &Path, max_lines: usize) -> Vec<String> {
    let path = startup_log_path(base);
    let Ok(raw) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    let lines: Vec<String> = raw
        .lines()
        .map(|l| l.trim_end_matches('\r').to_string())
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.len() <= max_lines {
        lines
    } else {
        lines[lines.len() - max_lines..].to_vec()
    }
}

pub fn export_diagnostic_bundle_in_dir(base: &Path, content: &str) -> Result<String, String> {
    if content.len() > MAX_SUBSCRIPTION_BYTES {
        return Err("诊断包大小超出 16 MiB 安全限制".to_string());
    }
    let logs_dir = base.join("logs");
    if crate::service_ipc::has_reparse_point_in_ancestry(&logs_dir) {
        return Err("诊断日志目录包含符号链接或重解析点".to_string());
    }
    fs::create_dir_all(&logs_dir).map_err(|e| format!("创建诊断日志目录失败: {}", e))?;
    let stamp = Utc::now().format("%Y%m%d-%H%M%S");
    let filename = format!("prismline-diagnostic-{}.log", stamp);
    let target = logs_dir.join(&filename);
    if crate::service_ipc::has_reparse_point_in_ancestry(&target) {
        return Err("诊断日志文件路径包含符号链接或重解析点".to_string());
    }
    atomic_write_str(&target, content)?;
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn probe_dns_hijack_cmd(host: String) -> Result<DnsHijackReport, String> {
    probe_dns_hijack(&host).await
}

#[tauri::command]
pub async fn probe_target_latency_cmd(
    url: String,
    via_proxy: bool,
) -> Result<TargetLatencyProbe, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let port = if via_proxy {
        resolve_effective_toolbox_proxy_port(settings.mixed_port)
    } else {
        settings.mixed_port
    };
    probe_target_latency(&url, port, via_proxy).await
}

#[tauri::command]
pub async fn run_deep_net_probes_cmd(pmtu_host: Option<String>) -> DeepNetProbesReport {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let port = resolve_effective_toolbox_proxy_port(settings.mixed_port);
    run_deep_net_probes(port, pmtu_host.as_deref()).await
}

#[tauri::command]
pub async fn list_uwp_loopback_cmd() -> Result<Vec<UwpLoopbackApp>, String> {
    tokio::task::spawn_blocking(list_uwp_loopback_exemptions)
        .await
        .map_err(|e| format!("查询 UWP 回环豁免任务失败: {}", e))?
}

#[tauri::command]
pub async fn flush_fakeip_cache_cmd(state: State<'_, AppState>) -> Result<(), String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Err("Mihomo 内核未运行，请先启动核心后再清空 Fake-IP 缓存".to_string());
    }
    flush_fakeip_cache(&state.mihomo.http_client, &settings).await
}

#[tauri::command]
pub async fn update_geo_databases_cmd(state: State<'_, AppState>) -> Result<(), String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Err("Mihomo 内核未运行，请先启动核心后再更新 Geo 数据库".to_string());
    }
    update_geo_databases(&state.mihomo.http_client, &settings).await
}

#[tauri::command]
pub async fn get_proxy_providers_cmd(
    state: State<'_, AppState>,
) -> Result<Vec<ProxyProviderView>, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Ok(Vec::new());
    }
    fetch_proxy_providers(&state.mihomo.http_client, &settings).await
}

#[tauri::command]
pub async fn update_proxy_provider_cmd(
    name: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Err("Mihomo 内核未运行，请先启动核心后再更新代理集合".to_string());
    }
    update_proxy_provider(&state.mihomo.http_client, &settings, &name).await
}

#[tauri::command]
pub async fn healthcheck_proxy_provider_cmd(
    name: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    if !state.mihomo.status(&base, &settings).running {
        return Err("Mihomo 内核未运行，请先启动核心后再执行健康检查".to_string());
    }
    healthcheck_proxy_provider(&state.mihomo.http_client, &settings, &name).await
}

#[tauri::command]
pub fn get_geo_assets_cmd() -> Vec<GeoAssetInfo> {
    let base = app_data_dir();
    scan_geo_assets(&base)
}

#[tauri::command]
pub async fn check_mihomo_update_cmd(
    channel: String,
    use_proxy: bool,
    state: State<'_, AppState>,
) -> Result<CoreReleaseCheck, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let st = state.mihomo.status(&base, &settings);
    let prefer_proxy = if use_proxy { Some(true) } else { None };
    crate::mihomo::check_latest_mihomo_release_with_settings(
        st.version,
        &channel,
        &settings,
        st.running,
        prefer_proxy,
    )
    .await
}

#[tauri::command]
pub fn open_data_dir_cmd() -> Result<String, String> {
    let base = app_data_dir();
    ensure_dirs(&base)?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&base)
            .spawn()
            .map_err(|e| format!("打开数据目录失败: {}", e))?;
    }
    Ok(base.to_string_lossy().to_string())
}

#[tauri::command]
pub fn get_app_logs_cmd() -> Vec<String> {
    let base = app_data_dir();
    let max_lines = load_settings(&base).log_max_lines.clamp(100, 50_000);
    read_app_logs_in_dir(&base, max_lines)
}

const MAX_DEEP_LINK_LEN: usize = 4096;

pub fn unwrap_subscription_deep_link(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_DEEP_LINK_LEN || trimmed.chars().any(|c| c.is_control()) {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("prismline://")
        && !lower.starts_with("clash://")
        && !lower.starts_with("mihomo://")
        && !lower.starts_with("sparklex://")
    {
        return None;
    }
    let parsed = url::Url::parse(trimmed).ok()?;
    let target = parsed
        .query_pairs()
        .find(|(k, _)| k.eq_ignore_ascii_case("url"))
        .map(|(_, v)| v.trim().to_string())?;
    if target.is_empty() || target.len() > MAX_DEEP_LINK_LEN || target.chars().any(|c| c.is_control()) {
        return None;
    }
    let inner = url::Url::parse(&target).ok()?;
    if matches!(inner.scheme(), "http" | "https") {
        Some(inner.to_string())
    } else {
        None
    }
}

fn read_regular_file_utf8_capped(
    path: &Path,
    max_bytes: usize,
    size_err: &str,
    utf8_err: &str,
) -> Result<String, String> {
    use std::io::Read;
    if crate::service_ipc::has_reparse_point_in_ancestry(path) {
        return Err("安全限制：拒绝导入包含符号链接或重解析点的路径".to_string());
    }
    let sym_meta = fs::symlink_metadata(path).map_err(|e| format!("无法读取文件信息: {}", e))?;
    if sym_meta.file_type().is_symlink() {
        return Err("安全限制：不支持直接导入符号链接文件".to_string());
    }
    if !sym_meta.file_type().is_file() {
        return Err("所选路径不是有效文件".to_string());
    }
    let file = fs::File::open(path).map_err(|e| format!("打开文件失败: {}", e))?;
    let meta = file.metadata().map_err(|e| format!("无法读取文件句柄信息: {}", e))?;
    if !meta.is_file() {
        return Err("所选路径不是有效文件".to_string());
    }
    if meta.len() > max_bytes as u64 {
        return Err(size_err.to_string());
    }
    let mut bytes = Vec::new();
    file.take((max_bytes as u64) + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取文件失败: {}", e))?;
    if bytes.len() > max_bytes {
        return Err(size_err.to_string());
    }
    String::from_utf8(bytes).map_err(|_| utf8_err.to_string())
}

#[tauri::command]
pub fn take_pending_deep_link_cmd(
    expected: Option<String>,
    state: State<'_, AppState>,
) -> Option<String> {
    let mut guard = state.pending_deep_link.lock().ok()?;
    match expected {
        None => guard.take(),
        Some(ref exp) => {
            if guard.as_deref() == Some(exp.as_str()) {
                guard.take()
            } else {
                None
            }
        }
    }
}

#[tauri::command]
pub async fn import_local_profile_file_cmd(
    path: String,
    state: State<'_, AppState>,
) -> Result<ProfileStore, String> {
    let file_path = PathBuf::from(path.trim());
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "yaml" && ext != "yml" {
        return Err("仅支持导入 .yaml 或 .yml 配置文件".to_string());
    }
    let path_for_read = file_path.clone();
    let content = tokio::task::spawn_blocking(move || {
        read_regular_file_utf8_capped(
            &path_for_read,
            MAX_SUBSCRIPTION_BYTES,
            "本地配置文件超过 16 MiB 安全上限",
            "配置文件不是有效的 UTF-8 文本",
        )
    })
    .await
    .map_err(|e| format!("读取配置文件任务异常: {}", e))??;

    let name = file_path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "本地配置".to_string());
    let base = app_data_dir();
    import_profile_yaml_with_quota(
        &base,
        name,
        content,
        None,
        SubscriptionMetaHeaders::default(),
        false,
        false,
        None,
        &state,
    )
    .await
}

#[tauri::command]
pub fn clear_core_logs_cmd(state: State<'_, AppState>) -> Result<(), String> {
    let mut guard = state
        .mihomo
        .log_buffer
        .lock()
        .map_err(|_| "核心日志缓冲区锁定失败".to_string())?;
    guard.clear();
    Ok(())
}

#[tauri::command]
pub fn clear_app_logs_cmd() -> Result<(), String> {
    let base = app_data_dir();
    crate::startup::clear_startup_log(&base)
}

#[tauri::command]
pub async fn export_local_backup_to_file_cmd(
    path: String,
    include_webdav_password: Option<bool>,
) -> Result<String, String> {
    let file_path = PathBuf::from(path.trim());
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "json" {
        return Err("备份导出文件须为 .json 格式".to_string());
    }
    let base = app_data_dir();
    let include_pwd = include_webdav_password.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        if let Ok(sym) = fs::symlink_metadata(&file_path) {
            if sym.file_type().is_symlink() {
                return Err("安全限制：不支持向符号链接路径导出备份".to_string());
            }
        }
        let json = build_backup_bundle(&base, include_pwd)?;
        atomic_write_str(&file_path, &json)?;
        Ok::<String, String>(file_path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("写入本地备份文件异常: {}", e))?
}

#[tauri::command]
pub async fn import_local_backup_from_file_cmd(
    app: tauri::AppHandle,
    path: String,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let file_path = PathBuf::from(path.trim());
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if ext != "json" {
        return Err("仅支持导入 .json 格式备份文件".to_string());
    }
    let raw_json = tokio::task::spawn_blocking(move || {
        read_regular_file_utf8_capped(
            &file_path,
            crate::backup_webdav::MAX_BACKUP_BYTES,
            "备份文件超过 32 MiB 安全上限",
            "备份文件不是有效的 UTF-8 JSON",
        )
    })
    .await
    .map_err(|e| format!("读取备份文件任务异常: {}", e))??;
    import_local_backup_cmd(app, raw_json, state).await
}

#[tauri::command]
pub async fn export_diagnostic_bundle_cmd(content: String) -> Result<String, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || export_diagnostic_bundle_in_dir(&base, &content))
        .await
        .map_err(|e| format!("导出诊断包任务异常: {}", e))?
}

#[tauri::command]
pub async fn import_custom_wallpaper_cmd(source_path: String) -> Result<String, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || {
        import_custom_wallpaper_in_dir(&base, Path::new(source_path.trim()))
    })
    .await
    .map_err(|e| format!("导入壁纸任务异常: {}", e))?
}

#[tauri::command]
pub fn clear_custom_wallpaper_cmd() {
    let base = app_data_dir();
    clear_custom_wallpaper_in_dir(&base);
}

#[tauri::command]
pub async fn read_custom_wallpaper_data_url_cmd(file_name: String) -> Result<Option<String>, String> {
    let base = app_data_dir();
    tokio::task::spawn_blocking(move || read_custom_wallpaper_data_url_in_dir(&base, &file_name))
        .await
        .map_err(|e| format!("读取壁纸任务异常: {}", e))?
}

#[tauri::command]
pub async fn export_local_backup_cmd(include_webdav_password: Option<bool>) -> Result<String, String> {
    let base = app_data_dir();
    let inc = include_webdav_password.unwrap_or(false);
    tokio::task::spawn_blocking(move || build_backup_bundle(&base, inc))
        .await
        .map_err(|e| format!("导出备份任务异常: {}", e))?
}

async fn rollback_restored_backup(
    base: &Path,
    pre_snapshot: &str,
    old_settings: &AppSettings,
    was_running: bool,
    state: &AppState,
    orig_err: String,
) -> String {
    let mut notes: Vec<String> = Vec::new();
    let restored_disk_ok = {
        let _sel_tx = state.select_proxy_lock.lock().await;
        match state.group_sel_lock.lock() {
            Ok(_gs) => match crate::backup_webdav::restore_backup_bundle_with_policy(
                base,
                pre_snapshot,
                false,
            ) {
                Ok(_) => true,
                Err(e) => {
                    notes.push(format!("回滚磁盘配置失败: {}", e));
                    false
                }
            },
            Err(_) => {
                notes.push("策略选择状态锁不可用，未能回滚磁盘配置".to_string());
                false
            }
        }
    };
    let apply_res_opt = if restored_disk_ok {
        match apply_current_state_opts_unlocked(base, state, was_running).await {
            Ok(res) => Some(res),
            Err(e) => {
                state.overlay_mesh.stop_mode_a_only();
                state.multipath_mux.stop();
                state.rate_limiter.stop_all();
                notes.push(format!("回滚应用运行时配置失败: {}", e));
                None
            }
        }
    } else {
        state.overlay_mesh.stop_mode_a_only();
        state.multipath_mux.stop();
        state.rate_limiter.stop_all();
        None
    };
    let mut overlay_reconciled = false;
    if let Some(ref apply_res) = apply_res_opt {
        if was_running && !state.mihomo.status(base, old_settings).running {
            match state.mihomo.start_async(base, old_settings).await {
                Ok(_) => {
                    let mux_cfg = load_link_aggregation_config(base);
                    let pool_cfg = load_proxy_pool(base);
                    let ov_cfg = load_overlay_mesh_config(base);
                    let _ = state.overlay_mesh.reconcile(base, &ov_cfg).await;
                    overlay_reconciled = true;
                    let _ = reconcile_mux_for_apply(
                        base,
                        old_settings,
                        &mux_cfg,
                        &apply_res.mux_leg_ports,
                        &pool_cfg,
                        state,
                    )
                    .await;
                    replay_saved_group_selections(base, old_settings, state).await;
                }
                Err(e) => {
                    state.overlay_mesh.stop_mode_a_only();
                    state.multipath_mux.stop();
                    state.rate_limiter.stop_all();
                    notes.push(format!("恢复旧内核运行失败: {}", e));
                }
            }
        }
    }
    if restored_disk_ok {
        let nm = load_node_monitor_config(base);
        let keep_ids: HashSet<String> = nm.targets.iter().map(|t| t.id.clone()).collect();
        state.node_monitor.prune_removed_targets(&keep_ids);
    }
    let running_now = state.mihomo.status(base, old_settings).running;
    if restored_disk_ok && apply_res_opt.is_some() && !overlay_reconciled {
        if running_now {
            let ov_cfg = load_overlay_mesh_config(base);
            let _ = state.overlay_mesh.reconcile(base, &ov_cfg).await;
        } else {
            state.overlay_mesh.stop_mode_a_only();
        }
    }
    if restored_disk_ok {
        reconcile_pac_and_sysproxy_in_dir(base, old_settings, running_now, state).await;
        if crate::storage::is_live_app_dir(base) {
            if let Err(e) = sync_launch_at_login(base, old_settings) {
                state.mihomo.push_log(format!("[Prismline] 回滚开机自启失败: {}", e));
            }
        }
    }
    if notes.is_empty() {
        orig_err
    } else {
        format!("{}（{}）", orig_err, notes.join("；"))
    }
}

pub async fn restore_backup_with_rollback_in_dir(
    base: &Path,
    raw_json: &str,
    state: &AppState,
) -> Result<AppSettings, String> {
    let old_settings = load_settings(base);
    let was_running = state.mihomo.status(base, &old_settings).running;
    let pre_snapshot = build_backup_bundle(base, true)?;
    let restored = {
        let _sel_tx = state.select_proxy_lock.lock().await;
        let _gs = state
            .group_sel_lock
            .lock()
            .map_err(|_| "策略选择状态锁不可用".to_string())?;
        restore_backup_bundle(base, raw_json)?
    };
    state.probe_worker.clear_ippure_cache();
    if was_running
        && (old_settings.controller_port != restored.controller_port
            || old_settings.controller_secret != restored.controller_secret)
    {
        state.overlay_mesh.stop_mode_a_only();
        state.multipath_mux.stop();
        state.rate_limiter.stop_all();
        if let Err(e) = state.mihomo.stop() {
            return Err(
                rollback_restored_backup(base, &pre_snapshot, &old_settings, was_running, state, e)
                    .await,
            );
        }
        let apply_res = match apply_current_state_opts_unlocked(base, state, true).await {
            Ok(res) => res,
            Err(e) => {
                state.rate_limiter.stop_all();
                return Err(rollback_restored_backup(
                    base,
                    &pre_snapshot,
                    &old_settings,
                    was_running,
                    state,
                    e,
                )
                .await);
            }
        };
        if let Err(e) = state.mihomo.start_async(base, &restored).await {
            state.overlay_mesh.stop_mode_a_only();
            state.multipath_mux.stop();
            state.rate_limiter.stop_all();
            return Err(
                rollback_restored_backup(base, &pre_snapshot, &old_settings, was_running, state, e)
                    .await,
            );
        }
        let mux_cfg = load_link_aggregation_config(base);
        let pool_cfg = load_proxy_pool(base);
        let ov_cfg = load_overlay_mesh_config(base);
        let _ = state.overlay_mesh.reconcile(base, &ov_cfg).await;
        let _ = reconcile_mux_for_apply(
            base,
            &restored,
            &mux_cfg,
            &apply_res.mux_leg_ports,
            &pool_cfg,
            state,
        )
        .await;
        replay_saved_group_selections(base, &restored, state).await;
        reconcile_pac_and_sysproxy_in_dir(base, &restored, true, state).await;
    } else {
        if let Err(e) = apply_current_state_unlocked(base, state).await {
            return Err(
                rollback_restored_backup(base, &pre_snapshot, &old_settings, was_running, state, e)
                    .await,
            );
        }
        let running = state.mihomo.status(base, &restored).running;
        if running {
            let ov_cfg = load_overlay_mesh_config(base);
            let _ = state.overlay_mesh.reconcile(base, &ov_cfg).await;
        } else {
            state.overlay_mesh.stop_mode_a_only();
        }
        reconcile_pac_and_sysproxy_in_dir(base, &restored, running, state).await;
    }
    {
        let nm = load_node_monitor_config(base);
        let keep_ids: HashSet<String> = nm.targets.iter().map(|t| t.id.clone()).collect();
        state.node_monitor.prune_removed_targets(&keep_ids);
    }
    if crate::storage::is_live_app_dir(base) && startup_registration_changed(&old_settings, &restored) {
        if let Err(e) = sync_launch_at_login(base, &restored) {
            state.mihomo.push_log(format!("[Prismline] 恢复开机自启失败: {}", e));
        }
    }
    Ok(restored)
}

#[tauri::command]
pub async fn import_local_backup_cmd(
    app: tauri::AppHandle,
    raw_json: String,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    struct TrayRefreshOnDrop<'a>(&'a tauri::AppHandle);
    impl Drop for TrayRefreshOnDrop<'_> {
        fn drop(&mut self) {
            crate::tray::refresh_tray(self.0);
        }
    }
    let _refresh_guard = TrayRefreshOnDrop(&app);
    let base = app_data_dir();
    let _tx = state.tx_lock.lock().await;
    let res = restore_backup_with_rollback_in_dir(&base, &raw_json, &state).await?;
    let latest = load_settings(&base);
    state
        .hotkeys
        .reconcile_if_live_app_dir(&base, &latest.hotkeys, &app);
    let h2 = app.clone();
    let base_cl = base.clone();
    let _ = app.run_on_main_thread(move || {
        let cur = load_settings(&base_cl);
        crate::reconcile_floating_widget_window(&h2, &cur, &base_cl);
    });
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "backup-restored");
    Ok(res)
}

#[tauri::command]
pub async fn webdav_upload_backup_cmd() -> Result<String, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    webdav_upload_backup(&base, &settings.webdav, false).await
}

#[tauri::command]
pub async fn webdav_list_backups_cmd() -> Result<Vec<String>, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    webdav_list_backups(&settings.webdav, false).await
}

#[tauri::command]
pub async fn webdav_restore_backup_cmd(
    app: tauri::AppHandle,
    filename: String,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    struct TrayRefreshOnDrop<'a>(&'a tauri::AppHandle);
    impl Drop for TrayRefreshOnDrop<'_> {
        fn drop(&mut self) {
            crate::tray::refresh_tray(self.0);
        }
    }
    let _refresh_guard = TrayRefreshOnDrop(&app);
    let base = app_data_dir();
    let webdav_cfg = load_settings(&base).webdav;
    let raw_json = webdav_download_backup_json(&webdav_cfg, &filename, false).await?;
    let _tx = state.tx_lock.lock().await;
    let res = restore_backup_with_rollback_in_dir(&base, &raw_json, &state).await?;
    let latest = load_settings(&base);
    state
        .hotkeys
        .reconcile_if_live_app_dir(&base, &latest.hotkeys, &app);
    let h2 = app.clone();
    let base_cl = base.clone();
    let _ = app.run_on_main_thread(move || {
        let cur = load_settings(&base_cl);
        crate::reconcile_floating_widget_window(&h2, &cur, &base_cl);
    });
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "backup-restored");
    Ok(res)
}

#[tauri::command]
pub fn get_proxy_pool_cmd() -> ProxyPoolConfig {
    load_proxy_pool(&app_data_dir())
}

pub async fn save_proxy_pool_in_dir(
    base: &Path,
    cfg: ProxyPoolConfig,
    state: &AppState,
) -> Result<ProxyPoolConfig, String> {
    let _tx = state.tx_lock.lock().await;
    let settings = load_settings(base);
    let prev_cfg = load_proxy_pool(base);
    let mut rl_ports = state.rate_limiter.all_reserved_ports();
    if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
        rl_ports.push(settings.pac_port);
    }
    let mux_cfg = load_link_aggregation_config(base);
    if mux_cfg.enabled && mux_cfg.listen_port >= 1024 {
        rl_ports.push(mux_cfg.listen_port);
    }
    let ov_cfg = load_overlay_mesh_config(base);
    if ov_cfg.effective_easytier_coexist_enabled() && ov_cfg.mode == "single_tun_userspace" && ov_cfg.easytier_socks5_port >= 1024 {
        rl_ports.push(ov_cfg.easytier_socks5_port);
    }
    validate_proxy_pool_config(&cfg, &settings, &rl_ports)?;
    save_proxy_pool(base, &cfg)?;
    if state.mihomo.status(base, &settings).running {
        if let Err(e) = apply_current_state_unlocked(base, state).await {
            let _ = save_proxy_pool(base, &prev_cfg);
            return Err(e);
        }
    }
    Ok(cfg)
}

#[tauri::command]
pub async fn save_proxy_pool_cmd(
    cfg: ProxyPoolConfig,
    state: State<'_, AppState>,
) -> Result<ProxyPoolConfig, String> {
    let base = app_data_dir();
    save_proxy_pool_in_dir(&base, cfg, &state).await
}

pub async fn batch_assign_proxy_pool_in_dir(
    base: &Path,
    proxy_names: Vec<String>,
    start_port: u16,
    state: &AppState,
) -> Result<ProxyPoolConfig, String> {
    let _tx = state.tx_lock.lock().await;
    let settings = load_settings(base);
    let prev_cfg = load_proxy_pool(base);
    let mut cfg = prev_cfg.clone();
    cfg.start_port = start_port.max(1024);
    let mut reserved = HashSet::from([settings.mixed_port, settings.controller_port, 7890, 7891, 7897]);
    if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
        reserved.insert(settings.pac_port);
    }
    let mux_cfg = load_link_aggregation_config(base);
    if mux_cfg.enabled && mux_cfg.listen_port >= 1024 {
        reserved.insert(mux_cfg.listen_port);
    }
    let ov_cfg = load_overlay_mesh_config(base);
    if ov_cfg.effective_easytier_coexist_enabled() && ov_cfg.mode == "single_tun_userspace" && ov_cfg.easytier_socks5_port >= 1024 {
        reserved.insert(ov_cfg.easytier_socks5_port);
    }
    for p in state.rate_limiter.all_reserved_ports() {
        reserved.insert(p);
    }
    cfg.entries = build_batch_pool_entries(&cfg.entries, &proxy_names, cfg.start_port, &reserved)?;
    let mut extra_ports: Vec<u16> = state.rate_limiter.all_reserved_ports().into_iter().collect();
    if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
        extra_ports.push(settings.pac_port);
    }
    if mux_cfg.enabled && mux_cfg.listen_port >= 1024 {
        extra_ports.push(mux_cfg.listen_port);
    }
    if ov_cfg.effective_easytier_coexist_enabled() && ov_cfg.mode == "single_tun_userspace" && ov_cfg.easytier_socks5_port >= 1024 {
        extra_ports.push(ov_cfg.easytier_socks5_port);
    }
    validate_proxy_pool_config(&cfg, &settings, &extra_ports)?;
    save_proxy_pool(base, &cfg)?;
    if state.mihomo.status(base, &settings).running {
        if let Err(e) = apply_current_state_unlocked(base, state).await {
            let _ = save_proxy_pool(base, &prev_cfg);
            return Err(e);
        }
    }
    Ok(cfg)
}

#[tauri::command]
pub async fn batch_assign_proxy_pool_cmd(
    proxy_names: Vec<String>,
    start_port: u16,
    state: State<'_, AppState>,
) -> Result<ProxyPoolConfig, String> {
    let base = app_data_dir();
    batch_assign_proxy_pool_in_dir(&base, proxy_names, start_port, &state).await
}

pub async fn start_proxy_pool_engine_in_dir(
    base: &Path,
    state: &AppState,
) -> Result<CoreStatus, String> {
    let _tx = state.tx_lock.lock().await;
    let prev_settings = load_settings(base);
    let was_running = state.mihomo.status(base, &prev_settings).running;
    let prev_cfg = load_proxy_pool(base);
    let runtime_path = runtime_config_path(base);
    let prev_runtime = fs::read_to_string(&runtime_path).ok();
    let settings = prev_settings.clone();
    let mut cfg = prev_cfg.clone();
    cfg.enabled = true;
    let mut pool_extra_ports = state.rate_limiter.all_reserved_ports();
    let mux_cfg_chk = load_link_aggregation_config(base);
    if mux_cfg_chk.enabled && mux_cfg_chk.listen_port >= 1024 {
        pool_extra_ports.push(mux_cfg_chk.listen_port);
    }
    let ov_cfg_chk = load_overlay_mesh_config(base);
    if ov_cfg_chk.effective_easytier_coexist_enabled() && ov_cfg_chk.mode == "single_tun_userspace" && ov_cfg_chk.easytier_socks5_port >= 1024 {
        pool_extra_ports.push(ov_cfg_chk.easytier_socks5_port);
    }
    validate_proxy_pool_config(&cfg, &settings, &pool_extra_ports)?;
    save_proxy_pool(base, &cfg)?;
    let apply_res = match apply_current_state_opts_unlocked(base, state, true).await {
        Ok(res) => res,
        Err(e) => {
            if !was_running {
                state.rate_limiter.stop_all();
            }
            let _ = save_proxy_pool(base, &prev_cfg);
            if let Some(ref prev) = prev_runtime {
                let _ = atomic_write_str(&runtime_path, prev);
            }
            if was_running && state.mihomo.status(base, &prev_settings).running {
                replay_saved_group_selections(base, &prev_settings, state).await;
            }
            return Err(e);
        }
    };
    let status = if was_running && state.mihomo.status(base, &settings).running {
        state.mihomo.status(base, &settings)
    } else {
        match state.mihomo.start_async(base, &settings).await {
            Ok(st) => st,
            Err(e) => {
                let _ = save_proxy_pool(base, &prev_cfg);
                if let Some(ref prev) = prev_runtime {
                    let _ = atomic_write_str(&runtime_path, prev);
                }
                if was_running {
                    if state.mihomo.start_async(base, &prev_settings).await.is_ok() {
                        let _ = state.overlay_mesh.reconcile(base, &ov_cfg_chk).await;
                        if let Some(ref prev) = prev_runtime {
                            let prev_leg_ports = extract_mux_leg_ports_from_yaml(prev);
                            let _ = reconcile_mux_for_apply(
                                base,
                                &prev_settings,
                                &mux_cfg_chk,
                                &prev_leg_ports,
                                &prev_cfg,
                                state,
                            )
                            .await;
                        }
                        replay_saved_group_selections(base, &prev_settings, state).await;
                    } else {
                        state.overlay_mesh.stop_mode_a_only();
                        state.multipath_mux.stop();
                        state.rate_limiter.stop_all();
                    }
                } else {
                    state.overlay_mesh.stop_mode_a_only();
                    state.multipath_mux.stop();
                    state.rate_limiter.stop_all();
                }
                reconcile_pac_and_sysproxy_in_dir(
                    base,
                    &prev_settings,
                    state.mihomo.status(base, &prev_settings).running,
                    state,
                )
                .await;
                return Err(e);
            }
        }
    };
    let mux_cfg = load_link_aggregation_config(base);
    let _ = state.overlay_mesh.reconcile(base, &ov_cfg_chk).await;
    let _ = reconcile_mux_for_apply(
        base,
        &settings,
        &mux_cfg,
        &apply_res.mux_leg_ports,
        &cfg,
        state,
    )
    .await;
    reconcile_pac_and_sysproxy_in_dir(base, &settings, true, state).await;
    replay_saved_group_selections(base, &settings, state).await;
    Ok(status)
}

#[tauri::command]
pub async fn start_proxy_pool_engine_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<CoreStatus, String> {
    struct TrayRefreshOnDrop<'a>(&'a tauri::AppHandle);
    impl Drop for TrayRefreshOnDrop<'_> {
        fn drop(&mut self) {
            crate::tray::refresh_tray(self.0);
        }
    }
    let _refresh_guard = TrayRefreshOnDrop(&app);
    let base = app_data_dir();
    let status = start_proxy_pool_engine_in_dir(&base, &state).await?;
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "proxy-pool-start");
    Ok(status)
}

pub async fn probe_proxy_pool_in_dir(
    base: &Path,
    entry_ids: Option<Vec<String>>,
    state: &AppState,
) -> Result<ProxyPoolConfig, String> {
    let settings = load_settings(base);
    let cfg = load_proxy_pool(base);
    let core_running = state.mihomo.status(base, &settings).running && cfg.enabled;
    let filter_set: Option<HashSet<String>> =
        entry_ids.map(|ids| ids.into_iter().collect());

    let targets: Vec<_> = cfg
        .entries
        .iter()
        .filter(|e| {
            filter_set
                .as_ref()
                .map(|s| s.contains(&e.id))
                .unwrap_or(true)
        })
        .cloned()
        .collect();

    if targets.is_empty() {
        return Ok(cfg);
    }

    let sem = Arc::new(tokio::sync::Semaphore::new(6));
    let mut join_set = tokio::task::JoinSet::new();
    let protocol = cfg.protocol.clone();
    let auth_user = cfg.auth_user.clone();
    let auth_pass = cfg.auth_pass.clone();
    let (profile_id, raw_yaml) = load_effective_yaml_for_probe(base).unwrap_or_else(|_| (String::new(), String::new()));
    let chains = load_chains(base);
    let effective_selections = collect_effective_group_selections(base, &settings, state).await;

    for entry in targets {
        let permit = sem.clone().acquire_owned().await.map_err(|_| "探测并发信号量异常".to_string())?;
        let probe_worker = state.probe_worker.clone();
        let http_client = state.mihomo.http_client.clone();
        let settings_cl = settings.clone();
        let chains_cl = chains.clone();
        let raw_cl = raw_yaml.clone();
        let pid_cl = profile_id.clone();
        let selections_cl = effective_selections.clone();
        let proto_cl = protocol.clone();
        let user_cl = auth_user.clone();
        let pass_cl = auth_pass.clone();

        let base_cl = base.to_path_buf();
        join_set.spawn(async move {
            let _permit = permit;
            let (delay_ms, info) = if core_running && entry.enabled {
                let measured_delay =
                    test_proxy_delay(&http_client, &settings_cl, &entry.proxy_name)
                        .await
                        .unwrap_or(0);
                let exit_info = if proto_cl == "socks5" {
                    match crate::proxy_pool::start_ephemeral_socks5_http_bridge(
                        entry.port,
                        user_cl.trim().to_string(),
                        pass_cl.clone(),
                    )
                    .await
                    {
                        Ok((bridge_port, bridge_tx)) => {
                            let bridge_url = format!("http://127.0.0.1:{}", bridge_port);
                            let res = probe_exit_ip_rich_for_url(Some(&bridge_url), true).await;
                            let _ = bridge_tx.send(());
                            res
                        }
                        Err(e) => ExitIpInfo {
                            ip: String::new(),
                            country: None,
                            country_code: None,
                            region: None,
                            city: None,
                            asn: None,
                            org: None,
                            isp: None,
                            risk_score: None,
                            purity_score: None,
                            risk_level: None,
                            network_type: None,
                            is_native: None,
                            is_residential: None,
                            latitude: None,
                            longitude: None,
                            via_proxy: true,
                            error: Some(e),
                        },
                    }
                } else {
                    let proxy_url_res =
                        url::Url::parse(&format!("http://127.0.0.1:{}", entry.port))
                            .map_err(|_| "代理池地址无效".to_string())
                            .and_then(|mut u| {
                                if !user_cl.trim().is_empty() && !pass_cl.is_empty() {
                                    u.set_username(user_cl.trim())
                                        .map_err(|_| "代理池账号编码失败".to_string())?;
                                    u.set_password(Some(&pass_cl))
                                        .map_err(|_| "代理池密码编码失败".to_string())?;
                                }
                                Ok(u.to_string())
                            });
                    match proxy_url_res {
                        Ok(proxy_url) => probe_exit_ip_rich_for_url(Some(&proxy_url), true).await,
                        Err(e) => ExitIpInfo {
                            ip: String::new(),
                            country: None,
                            country_code: None,
                            region: None,
                            city: None,
                            asn: None,
                            org: None,
                            isp: None,
                            risk_score: None,
                            purity_score: None,
                            risk_level: None,
                            network_type: None,
                            is_native: None,
                            is_residential: None,
                            latitude: None,
                            longitude: None,
                            via_proxy: true,
                            error: Some(e),
                        },
                    }
                };
                (measured_delay, exit_info)
            } else if !raw_cl.trim().is_empty() {
                let measured_delay = probe_worker
                    .test_proxy_delay(
                        &base_cl,
                        &settings_cl,
                        &chains_cl,
                        &raw_cl,
                        &entry.proxy_name,
                        &selections_cl,
                    )
                    .await
                    .unwrap_or(0);
                let exit_info = match probe_worker
                    .probe_node_ippure(
                        &base_cl,
                        &settings_cl,
                        &chains_cl,
                        &raw_cl,
                        &pid_cl,
                        &entry.proxy_name,
                        &selections_cl,
                        true,
                    )
                    .await
                {
                    Ok(i) => i,
                    Err(e) => ExitIpInfo {
                        ip: String::new(),
                        country: None,
                        country_code: None,
                        region: None,
                        city: None,
                        asn: None,
                        org: None,
                        isp: None,
                        risk_score: None,
                        purity_score: None,
                        risk_level: None,
                        network_type: None,
                        is_native: None,
                        is_residential: None,
                        latitude: None,
                        longitude: None,
                        via_proxy: true,
                        error: Some(e),
                    },
                };
                (measured_delay, exit_info)
            } else {
                (
                    0,
                    ExitIpInfo {
                        ip: String::new(),
                        country: None,
                        country_code: None,
                        region: None,
                        city: None,
                        asn: None,
                        org: None,
                        isp: None,
                        risk_score: None,
                        purity_score: None,
                        risk_level: None,
                        network_type: None,
                        is_native: None,
                        is_residential: None,
                        latitude: None,
                        longitude: None,
                        via_proxy: true,
                        error: Some("无可用订阅配置".to_string()),
                    },
                )
            };
            (entry.id, entry.proxy_name, entry.port, delay_ms, info)
        });
    }

    let mut probe_results: Vec<(String, String, u16, i64, ExitIpInfo)> = Vec::new();
    while let Some(res) = join_set.join_next().await {
        if let Ok(item) = res {
            probe_results.push(item);
        }
    }

    let now_str = Utc::now().to_rfc3339();
    let _tx = state.tx_lock.lock().await;
    let prev_cfg = load_proxy_pool(base);
    let mut latest_cfg = prev_cfg.clone();
    let mut any_enabled_changed = false;
    for (id, probed_node, probed_port, delay_ms, info) in probe_results {
        if let Some(entry) = latest_cfg
            .entries
            .iter_mut()
            .find(|e| e.id == id && e.proxy_name == probed_node && e.port == probed_port)
        {
            entry.last_delay_ms = Some(delay_ms);
            entry.checked_at = Some(now_str.clone());
            if latest_cfg.auto_disable_high_risk {
                if let Some(risk) = info.risk_score {
                    if risk > latest_cfg.max_risk_score as u32 && entry.enabled {
                        entry.enabled = false;
                        any_enabled_changed = true;
                    }
                }
            }
            entry.last_exit_ip = Some(info);
        }
    }

    save_proxy_pool(base, &latest_cfg)?;
    let latest_settings = load_settings(base);
    if any_enabled_changed
        && state.mihomo.status(base, &latest_settings).running
        && latest_cfg.enabled
    {
        if let Err(err) = apply_current_state_unlocked(base, state).await {
            let _ = save_proxy_pool(base, &prev_cfg);
            return Err(err);
        }
    }
    Ok(latest_cfg)
}

#[tauri::command]
pub async fn probe_proxy_pool_cmd(
    entry_ids: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<ProxyPoolConfig, String> {
    let base = app_data_dir();
    probe_proxy_pool_in_dir(&base, entry_ids, &state).await
}

#[tauri::command]
pub fn get_node_monitor_snapshot_cmd(state: State<'_, AppState>) -> NodeMonitorSnapshot {
    let base = app_data_dir();
    state.node_monitor.snapshot(&base)
}

pub fn save_node_monitor_config_in_dir(
    base: &Path,
    mut config: NodeMonitorConfig,
    state: &AppState,
) -> Result<NodeMonitorSnapshot, String> {
    static NODE_MONITOR_CFG_LOCK: Mutex<()> = Mutex::new(());
    let _cfg_guard = NODE_MONITOR_CFG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // Restore stored raw URIs when the UI submits the redacted "***" sentinel.
    let prev_cfg = load_node_monitor_config(base);
    for t in &mut config.targets {
        if let Some(prev) = prev_cfg.targets.iter().find(|p| p.id == t.id) {
            if t.proxy_uri.as_deref() == Some("***") {
                t.proxy_uri = prev.proxy_uri.clone();
            }
            if t.first_hop_uri.as_deref() == Some("***") {
                t.first_hop_uri = prev.first_hop_uri.clone();
            }
        }
        if t.kind.trim().eq_ignore_ascii_case("vps") {
            let host = t
                .vps_host
                .as_deref()
                .ok_or_else(|| format!("VPS「{}」缺少主机地址", t.name))?;
            validate_vps_host(host).map_err(|e| format!("VPS「{}」地址无效：{}", t.name, e))?;
            if t.vps_port.unwrap_or(0) == 0 {
                return Err(format!("VPS「{}」端口必须为 1–65535", t.name));
            }
        } else if t.kind.trim().eq_ignore_ascii_case("proxy_uri") {
            let uri = t
                .proxy_uri
                .as_deref()
                .ok_or_else(|| format!("代理 URI 目标「{}」缺少 URI", t.name))?;
            crate::proxy_uri::parse_proxy_uri(uri)
                .map_err(|e| format!("代理 URI 目标「{}」无效：{}", t.name, e))?;
        }
        if let Some(ref furi) = t.first_hop_uri {
            if !furi.trim().is_empty() {
                crate::proxy_uri::parse_proxy_uri(furi)
                    .map_err(|e| format!("目标「{}」首跳 URI 无效：{}", t.name, e))?;
            }
        }
    }
    if !config.policy.bandwidth_test_url.trim().is_empty() {
        validate_custom_probe_url(config.policy.bandwidth_test_url.trim())
            .map_err(|e| format!("带宽测速地址无效：{}", e))?;
    }
    let saved = save_node_monitor_config(base, config)?;
    let keep_ids: HashSet<String> = saved.targets.iter().map(|t| t.id.clone()).collect();
    state.node_monitor.prune_removed_targets(&keep_ids);
    Ok(state.node_monitor.snapshot(base))
}

#[tauri::command]
pub fn save_node_monitor_config_cmd(
    config: NodeMonitorConfig,
    state: State<'_, AppState>,
) -> Result<NodeMonitorSnapshot, String> {
    let base = app_data_dir();
    save_node_monitor_config_in_dir(&base, config, &state)
}

#[tauri::command]
pub fn clear_node_monitor_logs_cmd(state: State<'_, AppState>) -> NodeMonitorSnapshot {
    let base = app_data_dir();
    state.node_monitor.clear_switch_logs();
    state.node_monitor.snapshot(&base)
}

#[tauri::command]
pub async fn get_link_aggregation_snapshot_cmd(
    state: State<'_, AppState>,
) -> Result<LinkAggregationSnapshot, String> {
    let base = app_data_dir();
    let mux = Arc::clone(&state.multipath_mux);
    tokio::task::spawn_blocking(move || mux.snapshot(&base))
        .await
        .map_err(|e| format!("读取链路聚合状态失败: {}", e))
}

async fn save_link_aggregation_config_unlocked(
    base: &Path,
    config: LinkAggregationConfig,
    state: &AppState,
) -> Result<LinkAggregationSnapshot, String> {
    let settings = load_settings(base);
    let pool_cfg = load_proxy_pool(base);
    let ov_cfg = load_overlay_mesh_config(base);
    let mut rate_ports = state.rate_limiter.all_reserved_ports();
    if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
        rate_ports.push(settings.pac_port);
    }
    if ov_cfg.effective_easytier_coexist_enabled() && ov_cfg.mode == "single_tun_userspace" && ov_cfg.easytier_socks5_port >= 1024 {
        rate_ports.push(ov_cfg.easytier_socks5_port);
    }
    let mut norm = config;
    norm.normalize();
    validate_link_aggregation_config(&norm, &settings, Some(&pool_cfg), &rate_ports)?;
    let prev_cfg = load_link_aggregation_config(base);
    let saved = save_link_aggregation_config(base, norm)?;

    let store = load_profile_store(base);
    let raw = active_raw_yaml(base, &store);
    let chains = load_chains(base);
    let app_rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    let apply_res = match reconcile_and_apply_full_inner(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &app_rules,
        &user_rules,
        state,
        false,
        true,
    )
    .await
    {
        Ok(res) => res,
        Err(err) => {
            let _ = save_link_aggregation_config(base, prev_cfg);
            return Err(err);
        }
    };
    state.windivert.update_plans(apply_res.listener_plans);

    if let Err(err) = reconcile_mux_for_apply(
        base,
        &settings,
        &saved,
        &apply_res.mux_leg_ports,
        &pool_cfg,
        state,
    )
    .await
    {
        let _ = save_link_aggregation_config(base, prev_cfg);
        if let Ok(rb_res) = reconcile_and_apply_full_inner(
            base,
            raw.as_deref(),
            &settings,
            &chains,
            &app_rules,
            &user_rules,
            state,
            true,
            true,
        )
        .await
        {
            state.windivert.update_plans(rb_res.listener_plans);
        }
        return Err(err);
    }

    let mux = Arc::clone(&state.multipath_mux);
    let base_snap = base.to_path_buf();
    tokio::task::spawn_blocking(move || mux.snapshot(&base_snap))
        .await
        .map_err(|e| format!("读取链路聚合状态失败: {}", e))
}

pub async fn save_link_aggregation_config_in_dir(
    base: &Path,
    config: LinkAggregationConfig,
    state: &AppState,
) -> Result<LinkAggregationSnapshot, String> {
    let _tx = state.tx_lock.lock().await;
    save_link_aggregation_config_unlocked(base, config, state).await
}

#[tauri::command]
pub async fn save_link_aggregation_config_cmd(
    config: LinkAggregationConfig,
    state: State<'_, AppState>,
) -> Result<LinkAggregationSnapshot, String> {
    let base = app_data_dir();
    save_link_aggregation_config_in_dir(&base, config, &state).await
}

#[tauri::command]
pub async fn set_link_aggregation_running_cmd(
    running: bool,
    state: State<'_, AppState>,
) -> Result<LinkAggregationSnapshot, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let mut cfg = load_link_aggregation_config(&base);
    cfg.enabled = running;
    save_link_aggregation_config_unlocked(&base, cfg, &state).await
}

#[tauri::command]
pub async fn run_link_aggregation_selftest_cmd(
    streams: Option<u32>,
    payload_kib: Option<u32>,
    state: State<'_, AppState>,
) -> Result<LinkAggregationSelftestResult, String> {
    let base = app_data_dir();
    let cfg = load_link_aggregation_config(&base);
    let total_streams = streams.unwrap_or(8);
    let payload = payload_kib.unwrap_or(1);
    if streams.is_none() && payload_kib.is_none() {
        state.multipath_mux.run_selftest(&cfg).await
    } else {
        state
            .multipath_mux
            .run_selftest_with_options(&cfg, total_streams, payload)
            .await
    }
}

#[tauri::command]
pub async fn reset_link_aggregation_quarantine_cmd(
    leg_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<LinkAggregationSnapshot, String> {
    let base = app_data_dir();
    let clean_id = leg_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    state.multipath_mux.reset_quarantine(clean_id);
    let mux = Arc::clone(&state.multipath_mux);
    tokio::task::spawn_blocking(move || mux.snapshot(&base))
        .await
        .map_err(|e| format!("读取链路聚合状态失败: {}", e))
}

#[tauri::command]
pub async fn get_overlay_mesh_snapshot_cmd(
    state: State<'_, AppState>,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    let mgr = Arc::clone(&state.overlay_mesh);
    tokio::task::spawn_blocking(move || mgr.snapshot(&base))
        .await
        .map_err(|e| format!("读取异地组网状态失败: {}", e))
}

async fn save_overlay_mesh_config_unlocked(
    base: &Path,
    config: OverlayMeshConfig,
    state: &AppState,
) -> Result<OverlayMeshSnapshot, String> {
    let settings = load_settings(base);
    let pool_cfg = load_proxy_pool(base);
    let mux_cfg = load_link_aggregation_config(base);
    let mut rate_ports = state.rate_limiter.all_reserved_ports();
    if settings.effective_system_proxy_mode() == "pac" && settings.pac_port >= 1024 {
        rate_ports.push(settings.pac_port);
    }
    let mut norm = config;
    norm.normalize();
    validate_overlay_mesh_config(&norm, &settings, Some(&pool_cfg), Some(&mux_cfg), &rate_ports)?;
    let prev_cfg = load_overlay_mesh_config(base);
    let saved = save_overlay_mesh_config(base, norm)?;

    let store = load_profile_store(base);
    let raw = active_raw_yaml(base, &store);
    let chains = load_chains(base);
    let app_rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    let apply_res = match reconcile_and_apply_full(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &app_rules,
        &user_rules,
        state,
    )
    .await
    {
        Ok(res) => res,
        Err(err) => {
            let _ = save_overlay_mesh_config(base, prev_cfg);
            return Err(err);
        }
    };
    state.windivert.update_plans(apply_res.listener_plans);

    if state.mihomo.status(base, &settings).running {
        if let Err(err) = state.overlay_mesh.reconcile(base, &saved).await {
            let _ = save_overlay_mesh_config(base, prev_cfg.clone());
            let _ = state.overlay_mesh.reconcile(base, &prev_cfg).await;
            if let Ok(rb_res) = reconcile_and_apply_full(
                base,
                raw.as_deref(),
                &settings,
                &chains,
                &app_rules,
                &user_rules,
                state,
            )
            .await
            {
                state.windivert.update_plans(rb_res.listener_plans);
            }
            return Err(err);
        }
        let _ = reconcile_pac_server_in_dir(base, &settings, true, state).await;
    } else {
        state.overlay_mesh.stop_mode_a_only();
    }

    let mgr = Arc::clone(&state.overlay_mesh);
    let base_snap = base.to_path_buf();
    tokio::task::spawn_blocking(move || mgr.snapshot(&base_snap))
        .await
        .map_err(|e| format!("读取异地组网状态失败: {}", e))
}

pub async fn save_overlay_mesh_config_in_dir(
    base: &Path,
    config: OverlayMeshConfig,
    state: &AppState,
) -> Result<OverlayMeshSnapshot, String> {
    let _tx = state.tx_lock.lock().await;
    save_overlay_mesh_config_unlocked(base, config, state).await
}

pub async fn mutate_overlay_mesh_config_in_dir<F>(
    base: &Path,
    state: &AppState,
    mutator: F,
) -> Result<OverlayMeshSnapshot, String>
where
    F: FnOnce(&mut OverlayMeshConfig),
{
    let _tx = state.tx_lock.lock().await;
    let mut cfg = load_overlay_mesh_config(base);
    mutator(&mut cfg);
    save_overlay_mesh_config_unlocked(base, cfg, state).await
}

#[tauri::command]
pub async fn save_overlay_mesh_config_cmd(
    config: OverlayMeshConfig,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    let res = save_overlay_mesh_config_in_dir(&base, config, &state).await?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "easytier-updated");
    Ok(res)
}

#[tauri::command]
pub async fn set_managed_easytier_running_cmd(
    running: bool,
    state: State<'_, AppState>,
) -> Result<OverlayMeshSnapshot, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let mut cfg = load_overlay_mesh_config(&base);
    cfg.managed_easytier_enabled = running;
    if running {
        cfg.enabled = true;
        cfg.easytier_coexist_enabled = Some(true);
        cfg.mode = "single_tun_userspace".to_string();
    }
    save_overlay_mesh_config_unlocked(&base, cfg, &state).await
}

#[tauri::command]
pub async fn ping_overlay_peer_cmd(host: String, port: Option<u16>) -> Result<u64, String> {
    let base = app_data_dir();
    let cfg = load_overlay_mesh_config(&base);
    ping_overlay_peer(&host, port, &cfg).await
}

#[tauri::command]
pub fn preview_overlay_yaml_rules_cmd(
    config: Option<OverlayMeshConfig>,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let base = app_data_dir();
    let mut cfg = config.unwrap_or_else(|| load_overlay_mesh_config(&base));
    cfg.normalize();
    let settings = load_settings(&base);
    let pool_cfg = load_proxy_pool(&base);
    let mux_cfg = load_link_aggregation_config(&base);
    let rate_ports = state.rate_limiter.all_reserved_ports();
    validate_overlay_mesh_config(&cfg, &settings, Some(&pool_cfg), Some(&mux_cfg), &rate_ports)?;
    Ok(preview_overlay_yaml_rules(&cfg))
}

#[tauri::command]
pub async fn start_easytier_instance_cmd(
    network_id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    let cfg = load_overlay_mesh_config(&base);
    let profile = cfg
        .easytier_networks
        .iter()
        .find(|n| n.id == network_id.trim())
        .cloned()
        .ok_or_else(|| "未找到指定的 EasyTier 网络配置".to_string())?;
    let bin = crate::overlay_mesh::discover_easytier_binary(&base, &cfg.easytier_binary_path)
        .ok_or_else(|| {
            "未检测到 easytier-core.exe，请先点击「下载内核」或在配置中指定路径".to_string()
        })?;
    if let Err(e) = state
        .overlay_mesh
        .easytier_runtime
        .start_instance(
            &base,
            &profile,
            &bin,
            &cfg.easytier_run_mode,
            &cfg.easytier_log_level,
        )
        .await
    {
        state
            .overlay_mesh
            .easytier_runtime
            .record_start_error(&profile.id, e.clone());
        return Err(e);
    }
    let mgr = Arc::clone(&state.overlay_mesh);
    let snap = tokio::task::spawn_blocking(move || mgr.snapshot(&base))
        .await
        .map_err(|e| format!("读取 EasyTier 状态失败: {}", e))?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "easytier-updated");
    Ok(snap)
}

#[tauri::command]
pub async fn stop_easytier_instance_cmd(
    network_id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    state
        .overlay_mesh
        .easytier_runtime
        .stop_instance(network_id.trim())
        .await?;
    let mgr = Arc::clone(&state.overlay_mesh);
    let snap = tokio::task::spawn_blocking(move || mgr.snapshot(&base))
        .await
        .map_err(|e| format!("读取 EasyTier 状态失败: {}", e))?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "easytier-updated");
    Ok(snap)
}

#[tauri::command]
pub async fn start_easytier_config_server_cmd(
    server_url: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    let mut cfg = load_overlay_mesh_config(&base);
    let norm_opt = crate::easytier::normalize_config_server_url(&server_url)?;
    cfg.easytier_config_server = server_url.trim().to_string();
    cfg.easytier_config_server_enabled = norm_opt.is_some();
    let saved = save_overlay_mesh_config(&base, cfg)?;
    if norm_opt.is_some() {
        let bin = crate::overlay_mesh::discover_easytier_binary(&base, &saved.easytier_binary_path)
            .ok_or_else(|| "未检测到 easytier-core.exe，请先下载内核或指定路径".to_string())?;
        let cfg_dir_buf = if saved.easytier_config_dir.trim().is_empty() {
            base.join("easytier").join("config.d")
        } else {
            std::path::PathBuf::from(saved.easytier_config_dir.trim())
        };
        let log_dir_buf = if saved.easytier_log_dir.trim().is_empty() {
            base.join("easytier").join("logs")
        } else {
            std::path::PathBuf::from(saved.easytier_log_dir.trim())
        };
        state
            .overlay_mesh
            .easytier_runtime
            .start_config_server_with_opts(
                &base,
                &saved.easytier_config_server,
                &saved.easytier_machine_id,
                &bin,
                &saved.easytier_run_mode,
                &saved.easytier_log_level,
                Some(saved.easytier_rpc_portal.as_str()),
                Some(cfg_dir_buf.as_path()),
                Some(log_dir_buf.as_path()),
            )
            .await?;
    } else {
        state
            .overlay_mesh
            .easytier_runtime
            .stop_config_server()
            .await?;
    }
    let mgr = Arc::clone(&state.overlay_mesh);
    let snap = tokio::task::spawn_blocking(move || mgr.snapshot(&base))
        .await
        .map_err(|e| format!("读取 EasyTier 状态失败: {}", e))?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "easytier-updated");
    Ok(snap)
}

#[tauri::command]
pub async fn stop_easytier_config_server_cmd(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    let mut cfg = load_overlay_mesh_config(&base);
    cfg.easytier_config_server_enabled = false;
    let _ = save_overlay_mesh_config(&base, cfg)?;
    state
        .overlay_mesh
        .easytier_runtime
        .stop_config_server()
        .await?;
    let mgr = Arc::clone(&state.overlay_mesh);
    let snap = tokio::task::spawn_blocking(move || mgr.snapshot(&base))
        .await
        .map_err(|e| format!("读取 EasyTier 状态失败: {}", e))?;
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "easytier-updated");
    Ok(snap)
}

#[tauri::command]
pub async fn get_easytier_vpn_portal_cmd(
    network_id: String,
    state: State<'_, AppState>,
) -> Result<crate::models::EasyTierVpnPortalStatus, String> {
    let base = app_data_dir();
    let cfg = load_overlay_mesh_config(&base);
    let core_bin = crate::overlay_mesh::discover_easytier_binary(&base, &cfg.easytier_binary_path);
    let cli_bin = crate::easytier::discover_easytier_cli_binary(
        &base,
        &cfg.easytier_cli_path,
        core_bin.as_deref(),
    )
    .ok_or_else(|| "未找到 easytier-cli.exe，无法查询 VPN 门户状态".to_string())?;
    let rpc_port = if network_id.trim() == "__external__" {
        let configured_port = cfg
            .easytier_rpc_portal
            .rsplit(':')
            .next()
            .and_then(|s| s.parse::<u16>().ok())
            .filter(|p| *p >= 1024);
        let mut candidates = Vec::new();
        if let Some(p) = configured_port {
            candidates.push(p);
        }
        for p in [
            crate::easytier::ALT_EASYTIER_RPC_PORT,
            crate::easytier::DEFAULT_EASYTIER_RPC_PORT,
        ] {
            if !candidates.contains(&p) {
                candidates.push(p);
            }
        }
        let mut picked = candidates[0];
        for p in candidates {
            if std::net::TcpStream::connect_timeout(
                &std::net::SocketAddr::from(([127, 0, 0, 1], p)),
                std::time::Duration::from_millis(250),
            )
            .is_ok()
            {
                picked = p;
                break;
            }
        }
        picked
    } else {
        state
            .overlay_mesh
            .easytier_runtime
            .rpc_port_for(network_id.trim())
            .ok_or_else(|| "该 EasyTier 网络实例尚未运行".to_string())?
    };
    tokio::task::spawn_blocking(move || crate::easytier::query_vpn_portal_status(&cli_bin, rpc_port))
        .await
        .map_err(|e| format!("查询 VPN 门户任务异常: {}", e))?
}

#[tauri::command]
pub fn render_easytier_toml_cmd(
    profile: crate::models::EasyTierNetworkProfile,
) -> Result<String, String> {
    crate::easytier::render_easytier_toml(&profile)
}

#[tauri::command]
pub fn parse_easytier_import_cmd(
    text: String,
    format: String,
    base_profile: Option<crate::models::EasyTierNetworkProfile>,
) -> Result<crate::models::EasyTierNetworkProfile, String> {
    if format.trim().eq_ignore_ascii_case("cli") {
        crate::easytier::parse_easytier_cli_to_profile(&text, base_profile.as_ref())
    } else {
        crate::easytier::parse_easytier_toml_to_profile(&text, base_profile.as_ref())
    }
}

#[tauri::command]
pub async fn check_easytier_release_cmd(
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<crate::models::EasyTierReleaseInfo, String> {
    let base = app_data_dir();
    let cfg = load_overlay_mesh_config(&base);
    let settings = load_settings(&base);
    let cur_ver = crate::overlay_mesh::discover_easytier_binary(&base, &cfg.easytier_binary_path)
        .as_deref()
        .and_then(crate::easytier::read_easytier_version);
    let core_running = state.mihomo.status(&base, &settings).running;
    crate::easytier::check_easytier_release_with_settings(
        cur_ver,
        &settings,
        core_running,
        use_proxy,
    )
    .await
}

#[tauri::command]
pub async fn install_easytier_release_cmd(
    download_url: String,
    asset_name: String,
    expected_sha256: Option<String>,
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    crate::easytier::install_easytier_release_with_settings(
        &base,
        &download_url,
        &asset_name,
        expected_sha256.as_deref(),
        &settings,
        core_running,
        use_proxy,
    )
    .await
}

#[tauri::command]
pub async fn list_nic_metrics_cmd() -> Result<NicMetricsSnapshot, String> {
    tokio::task::spawn_blocking(crate::net_monitor::list_nic_metrics)
        .await
        .map_err(|e| format!("读取网卡跃点失败: {}", e))
}

#[tauri::command]
pub async fn set_nic_metric_cmd(
    if_index: u32,
    family: String,
    metric: Option<u32>,
) -> Result<NicMetricsSnapshot, String> {
    let base = app_data_dir();
    crate::net_monitor::set_nic_metric_with_service_fallback(&base, if_index, &family, metric)
        .await?;
    tokio::task::spawn_blocking(crate::net_monitor::list_nic_metrics)
        .await
        .map_err(|e| format!("刷新网卡跃点失败: {}", e))
}

#[tauri::command]
pub async fn swap_nic_metrics_cmd(
    if_index_a: u32,
    if_index_b: u32,
    family: String,
) -> Result<NicMetricsSnapshot, String> {
    let base = app_data_dir();
    crate::net_monitor::swap_nic_metrics_with_service_fallback(&base, if_index_a, if_index_b, &family)
        .await?;
    tokio::task::spawn_blocking(crate::net_monitor::list_nic_metrics)
        .await
        .map_err(|e| format!("刷新网卡跃点失败: {}", e))
}

#[tauri::command]
pub async fn tailscale_action_cmd(
    action: String,
    state: State<'_, AppState>,
) -> Result<OverlayMeshSnapshot, String> {
    let base = app_data_dir();
    let mgr_act = Arc::clone(&state.overlay_mesh);
    let base_act = base.clone();
    tokio::task::spawn_blocking(move || mgr_act.run_tailscale_action_managed(&base_act, &action))
        .await
        .map_err(|e| format!("执行 Tailscale 命令失败: {}", e))??;
    let mgr = Arc::clone(&state.overlay_mesh);
    tokio::task::spawn_blocking(move || mgr.snapshot(&base))
        .await
        .map_err(|e| format!("读取 Tailscale 状态失败: {}", e))
}

#[tauri::command]
pub async fn install_easytier_virtual_nic_cmd(
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    let proxy_port = if use_proxy.unwrap_or(core_running) {
        Some(settings.mixed_port)
    } else {
        None
    };
    let cfg = crate::overlay_mesh::load_overlay_mesh_config(&base);
    let et_bin = crate::overlay_mesh::discover_easytier_binary(&base, &cfg.easytier_binary_path);
    crate::easytier::install_easytier_virtual_nic(&base, et_bin.as_deref(), proxy_port).await
}

#[tauri::command]
pub async fn check_tailscale_installer_cmd(
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<TailscaleInstallerInfo, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    let proxy_port = if use_proxy.unwrap_or(core_running) {
        Some(settings.mixed_port)
    } else {
        None
    };
    crate::overlay_mesh::check_tailscale_installer_info(proxy_port).await
}

#[tauri::command]
pub async fn install_tailscale_virtual_nic_cmd(
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    let proxy_port = if use_proxy.unwrap_or(core_running) {
        Some(settings.mixed_port)
    } else {
        None
    };
    crate::overlay_mesh::install_tailscale_virtual_nic(&base, proxy_port).await
}

async fn maybe_apply_node_monitor_auto_switch(
    base: &Path,
    state: &AppState,
    app: Option<&tauri::AppHandle>,
) -> Option<MonitorSwitchLogEntry> {
    let snap = state.node_monitor.snapshot(base);
    let group = snap.config.policy.target_group.as_deref()?.trim().to_string();
    if !snap.config.policy.auto_switch_enabled || group.is_empty() {
        return None;
    }
    let proxies_snap = get_proxies_snapshot_in_dir(base, state).await.ok();
    let (live_now, allowed_members) = if let Some(ps) = proxies_snap.as_ref() {
        if group == "GLOBAL" {
            let gnode = ps.nodes.get("GLOBAL");
            (
                gnode.and_then(|n| n.now.clone()),
                gnode.map(|n| n.all.iter().cloned().collect::<HashSet<String>>()),
            )
        } else {
            let g = ps.groups.iter().find(|g| g.name == group);
            match g {
                Some(grp) if grp.group_type.eq_ignore_ascii_case("Selector") => (
                    if grp.now.is_empty() {
                        None
                    } else {
                        Some(grp.now.clone())
                    },
                    Some(grp.all.iter().cloned().collect::<HashSet<String>>()),
                ),
                Some(_) => return None,
                None => (None, None),
            }
        }
    } else {
        (None, None)
    };
    let current_node = live_now.or_else(|| load_group_selections(base).get(&group).cloned());
    let now_ms = Utc::now().timestamp_millis();
    let dec = evaluate_auto_switch_decision(
        &snap.config,
        &snap.states,
        current_node.as_deref(),
        allowed_members.as_ref(),
        snap.last_auto_switch_ms,
        now_ms,
    )?;
    if select_proxy_in_dir(base, &dec.group, &dec.to_node, state)
        .await
        .is_ok()
    {
        if let Some(handle) = app {
            crate::tray::refresh_tray(handle);
            let _ = tauri::Emitter::emit(handle, "prismline://state-changed", "node-monitor-switched");
        }
        let entry = MonitorSwitchLogEntry {
            ts_ms: now_ms,
            group: dec.group,
            from_node: dec.from_node,
            to_node: dec.to_node,
            reason: dec.reason,
            score_from: dec.score_from,
            score_to: dec.score_to,
        };
        state.node_monitor.record_switch_log(entry.clone());
        return Some(entry);
    }
    None
}

pub async fn probe_node_monitor_target_in_dir(
    base: &Path,
    target_id: Option<String>,
    include_bandwidth: Option<bool>,
    state: &AppState,
    app: Option<&tauri::AppHandle>,
) -> Result<NodeMonitorSnapshot, String> {
    let cfg = load_node_monitor_config(base);
    let settings = load_settings(base);
    let core_running = state.mihomo.status(base, &settings).running;
    let base_chains = load_chains(base);
    let profile_id = load_profile_store(base)
        .active_id
        .unwrap_or_else(|| "runtime".to_string());
    let cached_ippure = state.probe_worker.cached_ippure_for_profile(&profile_id);
    let selections = collect_effective_group_selections(base, &settings, state).await;
    let raw_yaml_opt = load_effective_yaml_for_probe(base).ok().map(|(_, y)| y);
    let want_bw = include_bandwidth.unwrap_or(false);

    let targets: Vec<_> = cfg
        .targets
        .iter()
        .filter(|t| match target_id.as_deref() {
            Some(id) => t.id == id,
            None => t.enabled,
        })
        .cloned()
        .collect();

    for target in targets {
        let now_ms = Utc::now().timestamp_millis();
        let mut samples = Vec::new();
        let mut last_err = None;
        let mut ippure_cc = None;
        let mut ippure_risk = None;
        let mut down_mbps = None;

        if target.kind == "vps" {
            if let (Some(host), Some(port)) = (target.vps_host.as_deref(), target.vps_port) {
                let (s, e) = probe_vps_tcp(
                    host,
                    port,
                    cfg.policy.sample_count,
                    Duration::from_secs(3),
                )
                .await;
                samples = s;
                last_err = e;
            }
        } else if target.kind == "proxy_uri" || target.first_hop_uri.is_some() {
            let base_with_custom = apply_custom_nodes_in_dir(base, raw_yaml_opt.as_deref())
                .ok()
                .flatten();
            match crate::node_monitor::inject_monitor_ephemeral_proxies(
                base_with_custom.as_deref(),
                &target,
            ) {
                Ok((patched_yaml, test_name)) => {
                    for _ in 0..cfg.policy.sample_count.clamp(1, 5) {
                        match state
                            .probe_worker
                            .test_proxy_delay(
                                base,
                                &settings,
                                &base_chains,
                                &patched_yaml,
                                &test_name,
                                &selections,
                            )
                            .await
                        {
                            Ok(ms) if ms > 0 => samples.push(Some(ms as u64)),
                            Ok(_) => {
                                last_err = Some("测速返回超时".to_string());
                                samples.push(None);
                            }
                            Err(e) => {
                                last_err = Some(e);
                                samples.push(None);
                            }
                        }
                    }
                    if want_bw && samples.iter().any(|s| s.is_some()) {
                        match state
                            .probe_worker
                            .run_node_bandwidth_probe(
                                base,
                                &settings,
                                &base_chains,
                                &patched_yaml,
                                &test_name,
                                &selections,
                                &cfg.policy.bandwidth_test_url,
                                cfg.policy.bandwidth_max_bytes,
                            )
                            .await
                        {
                            Ok(mbps) => down_mbps = Some(mbps),
                            Err(bw_err) => {
                                last_err = Some(format!("带宽探测失败: {}", bw_err));
                            }
                        }
                    }
                }
                Err(e) => {
                    last_err = Some(e);
                    samples.push(None);
                }
            }
        } else if let Some(proxy_name) = target.proxy_name.as_deref() {
            let ephemeral_hop = build_ephemeral_hop_chain(&target);
            if ephemeral_hop.is_none() {
                if let Some(info) = cached_ippure.get(proxy_name) {
                    ippure_cc = info.country_code.clone();
                    ippure_risk = info.risk_score.map(|r| r.min(100) as u8);
                }
            }
            let test_name = ephemeral_hop
                .as_ref()
                .map(|c| c.name.as_str())
                .unwrap_or(proxy_name);
            let mut effective_chains = base_chains.clone();
            if let Some(ref hop) = ephemeral_hop {
                effective_chains.push(hop.clone());
            }

            if core_running && ephemeral_hop.is_none() {
                warm_primary_upstream_auto_groups(
                    base,
                    &settings,
                    state,
                    &[proxy_name.to_string()],
                    &selections,
                )
                .await;
            }

            for _ in 0..cfg.policy.sample_count.clamp(1, 5) {
                let res = if core_running && ephemeral_hop.is_none() {
                    test_proxy_delay(&state.mihomo.http_client, &settings, proxy_name).await
                } else if let Some(ref raw_yaml) = raw_yaml_opt {
                    state
                        .probe_worker
                        .test_proxy_delay(
                            base,
                            &settings,
                            &effective_chains,
                            raw_yaml,
                            test_name,
                            &selections,
                        )
                        .await
                } else {
                    Err("尚未激活订阅配置".to_string())
                };
                match res {
                    Ok(ms) if ms > 0 => samples.push(Some(ms as u64)),
                    Ok(_) => {
                        last_err = Some("测速返回超时".to_string());
                        samples.push(None);
                    }
                    Err(e) => {
                        last_err = Some(e);
                        samples.push(None);
                    }
                }
            }

            if want_bw && samples.iter().any(|s| s.is_some()) {
                if let Some(ref raw_yaml) = raw_yaml_opt {
                    match state
                        .probe_worker
                        .run_node_bandwidth_probe(
                            base,
                            &settings,
                            &effective_chains,
                            raw_yaml,
                            test_name,
                            &selections,
                            &cfg.policy.bandwidth_test_url,
                            cfg.policy.bandwidth_max_bytes,
                        )
                        .await
                    {
                        Ok(mbps) => down_mbps = Some(mbps),
                        Err(bw_err) => {
                            last_err = Some(format!("带宽探测失败: {}", bw_err));
                        }
                    }
                }
            }
        }

        // Guard against concurrent deletion during async probe
        if load_node_monitor_config(base)
            .targets
            .iter()
            .any(|t| t.id == target.id)
        {
            state.node_monitor.record_probe_result(
                &target.id,
                now_ms,
                &samples,
                down_mbps,
                last_err,
                ippure_cc,
                ippure_risk,
            );
        }
    }

    let _ = maybe_apply_node_monitor_auto_switch(base, state, app).await;
    Ok(state.node_monitor.snapshot(base))
}

#[tauri::command]
pub async fn probe_node_monitor_target_cmd(
    target_id: Option<String>,
    include_bandwidth: Option<bool>,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<NodeMonitorSnapshot, String> {
    let base = app_data_dir();
    probe_node_monitor_target_in_dir(&base, target_id, include_bandwidth, &state, Some(&app)).await
}

#[tauri::command]
pub async fn run_node_monitor_bandwidth_cmd(
    target_id: String,
    state: State<'_, AppState>,
) -> Result<NodeMonitorSnapshot, String> {
    let base = app_data_dir();
    let cfg = load_node_monitor_config(&base);
    let target = cfg
        .targets
        .iter()
        .find(|t| t.id == target_id)
        .ok_or_else(|| "未找到指定监控目标".to_string())?
        .clone();
    if target.kind == "vps" {
        return Err("自有 VPS 仅支持 TCP RTT/抖动/丢包探测；带宽测速仅针对代理节点或代理 URI（经隔离内核精确测速）".to_string());
    }
    let settings = load_settings(&base);
    let raw_yaml_opt = load_effective_yaml_for_probe(&base).ok().map(|(_, y)| y);
    let base_with_custom = match raw_yaml_opt {
        Some(y) => Some(y),
        None => apply_custom_nodes_in_dir(&base, None)?,
    };
    let mut effective_chains = load_chains(&base);
    let (raw_yaml, test_name) = if target.kind == "proxy_uri" || target.first_hop_uri.is_some() {
        crate::node_monitor::inject_monitor_ephemeral_proxies(base_with_custom.as_deref(), &target)?
    } else {
        let proxy_name = target
            .proxy_name
            .as_deref()
            .ok_or_else(|| "节点目标缺少代理名称".to_string())?;
        let base_yaml = base_with_custom
            .ok_or_else(|| "尚未激活订阅配置".to_string())?;
        let ephemeral_hop = build_ephemeral_hop_chain(&target);
        let tname = ephemeral_hop
            .as_ref()
            .map(|c| c.name.clone())
            .unwrap_or_else(|| proxy_name.to_string());
        if let Some(hop) = ephemeral_hop {
            effective_chains.push(hop);
        }
        (base_yaml, tname)
    };
    let selections = collect_effective_group_selections(&base, &settings, &state).await;
    let mbps = state
        .probe_worker
        .run_node_bandwidth_probe(
            &base,
            &settings,
            &effective_chains,
            &raw_yaml,
            &test_name,
            &selections,
            &cfg.policy.bandwidth_test_url,
            cfg.policy.bandwidth_max_bytes,
        )
        .await?;
    let now_ms = Utc::now().timestamp_millis();
    if load_node_monitor_config(&base)
        .targets
        .iter()
        .any(|t| t.id == target.id)
    {
        state
            .node_monitor
            .record_bandwidth_only(&target.id, now_ms, mbps);
    }
    Ok(state.node_monitor.snapshot(&base))
}

pub async fn evaluate_node_monitor_switch_in_dir(
    base: &Path,
    state: &AppState,
    app: Option<&tauri::AppHandle>,
) -> Option<MonitorSwitchLogEntry> {
    maybe_apply_node_monitor_auto_switch(base, state, app).await
}

#[tauri::command]
pub fn list_custom_nodes_cmd() -> Vec<crate::models::CustomProxyNodeView> {
    let base = app_data_dir();
    load_custom_nodes(&base)
        .iter()
        .map(crate::models::CustomProxyNodeView::from)
        .collect()
}

#[tauri::command]
pub fn preview_parse_proxy_uris_cmd(text: String) -> crate::proxy_uri::ProxyUriBatchResult {
    crate::proxy_uri::parse_proxy_uris_batch(&text)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomNodeImportResult {
    pub added_count: usize,
    pub skipped_count: usize,
    pub errors: Vec<crate::proxy_uri::ProxyUriBatchError>,
    pub nodes: Vec<crate::models::CustomProxyNodeView>,
}

async fn reload_core_for_custom_nodes_best_effort(
    base: &Path,
    state: &AppState,
    app: &tauri::AppHandle,
) {
    let settings = load_settings(base);
    if !state.mihomo.status(base, &settings).running {
        return;
    }
    let store = load_profile_store(base);
    let raw = active_raw_yaml(base, &store);
    let chains = load_chains(base);
    let rules = load_app_rules(base);
    let user_rules = load_user_rules(base);
    if let Ok(apply_res) = reconcile_and_apply_full_opts_for_profile(
        base,
        raw.as_deref(),
        &settings,
        &chains,
        &rules,
        &user_rules,
        state,
        false,
        true,
        false,
        Some(store.active_id.as_deref()),
    )
    .await
    {
        state.windivert.update_plans(apply_res.listener_plans);
    }
    crate::tray::refresh_tray(app);
    let _ = tauri::Emitter::emit(app, "prismline://state-changed", "custom-nodes-updated");
}

#[tauri::command]
pub async fn import_custom_node_uris_cmd(
    text: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<CustomNodeImportResult, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let batch = crate::proxy_uri::parse_proxy_uris_batch(&text);
    let mut nodes = load_custom_nodes(&base);
    let mut added_count = 0usize;
    let mut skipped_count = 0usize;
    let now_ms = Utc::now().timestamp_millis();
    let raw_lines: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(ToOwned::to_owned)
        .collect();
    let mut parsed_idx = 0usize;
    for line in &raw_lines {
        let Ok(parsed) = crate::proxy_uri::parse_proxy_uri(line) else {
            continue;
        };
        let dup = nodes.iter().any(|n| n.raw_uri == *line);
        if dup {
            skipped_count += 1;
        } else {
            let mut final_name = parsed.name.clone();
            let base_name = final_name.clone();
            let mut suffix = 2usize;
            while nodes.iter().any(|n| n.name == final_name) {
                final_name = format!("{} #{}", base_name, suffix);
                suffix += 1;
            }
            nodes.push(crate::models::CustomProxyNode {
                id: format!("cn-{}", Uuid::new_v4().simple()),
                name: final_name,
                protocol: parsed.protocol,
                server: parsed.server,
                port: parsed.port,
                raw_uri: line.clone(),
                redacted_uri: parsed.redacted_uri,
                enabled: true,
                remark: String::new(),
                created_at_ms: now_ms + parsed_idx as i64,
            });
            added_count += 1;
        }
        parsed_idx += 1;
    }
    save_custom_nodes(&base, &nodes)?;
    if added_count > 0 {
        reload_core_for_custom_nodes_best_effort(&base, &state, &app).await;
    }
    Ok(CustomNodeImportResult {
        added_count,
        skipped_count,
        errors: batch.errors,
        nodes: nodes
            .iter()
            .map(crate::models::CustomProxyNodeView::from)
            .collect(),
    })
}

#[tauri::command]
pub async fn save_custom_node_cmd(
    id: Option<String>,
    name: String,
    raw_uri: Option<String>,
    enabled: bool,
    remark: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Vec<crate::models::CustomProxyNodeView>, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let mut nodes = load_custom_nodes(&base);
    let clean_name: String = name
        .chars()
        .filter(|c| !c.is_control() && *c != ',')
        .collect::<String>()
        .trim()
        .chars()
        .take(64)
        .collect();
    if clean_name.starts_with("_sx_") || clean_name.starts_with("__SX_") {
        return Err("节点名称不能以保留前缀 _sx_ / __SX_ 开头".to_string());
    }
    let clean_remark: String = remark.trim().chars().take(120).collect();

    if let Some(target_id) = id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let slot = nodes
            .iter_mut()
            .find(|n| n.id == target_id)
            .ok_or_else(|| "未找到指定自定义节点".to_string())?;
        if let Some(new_uri) = raw_uri
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "***")
        {
            let parsed = crate::proxy_uri::parse_proxy_uri(new_uri)?;
            slot.raw_uri = new_uri.to_string();
            slot.redacted_uri = parsed.redacted_uri;
            slot.protocol = parsed.protocol;
            slot.server = parsed.server;
            slot.port = parsed.port;
        }
        if !clean_name.is_empty() {
            slot.name = clean_name;
        }
        slot.enabled = enabled;
        slot.remark = clean_remark;
    } else {
        let uri = raw_uri
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "请输入代理 URI".to_string())?;
        let parsed = crate::proxy_uri::parse_proxy_uri(uri)?;
        let final_name = if clean_name.is_empty() {
            parsed.name
        } else {
            clean_name
        };
        nodes.push(crate::models::CustomProxyNode {
            id: format!("cn-{}", Uuid::new_v4().simple()),
            name: final_name,
            protocol: parsed.protocol,
            server: parsed.server,
            port: parsed.port,
            raw_uri: uri.to_string(),
            redacted_uri: parsed.redacted_uri,
            enabled,
            remark: clean_remark,
            created_at_ms: Utc::now().timestamp_millis(),
        });
    }

    save_custom_nodes(&base, &nodes)?;
    reload_core_for_custom_nodes_best_effort(&base, &state, &app).await;
    Ok(nodes
        .iter()
        .map(crate::models::CustomProxyNodeView::from)
        .collect())
}

#[tauri::command]
pub async fn delete_custom_node_cmd(
    id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Vec<crate::models::CustomProxyNodeView>, String> {
    let _tx = state.tx_lock.lock().await;
    let base = app_data_dir();
    let mut nodes = load_custom_nodes(&base);
    let clean = id.trim();
    nodes.retain(|n| n.id != clean);
    save_custom_nodes(&base, &nodes)?;
    reload_core_for_custom_nodes_best_effort(&base, &state, &app).await;
    Ok(nodes
        .iter()
        .map(crate::models::CustomProxyNodeView::from)
        .collect())
}

#[tauri::command]
pub async fn save_custom_app_proxy_sync_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    item: crate::models::CustomAppProxyConfig,
) -> Result<crate::models::AppProxySyncSnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let active_connections = fetch_active_connections_best_effort(&base, &settings, &state).await;
    let startup_drift = state
        .startup_app_proxy_drift
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let target_port = settings.mixed_port;
    let snap = tokio::task::spawn_blocking(move || -> Result<crate::models::AppProxySyncSnapshot, String> {
        let rules = load_app_rules(&base);
        let env = crate::app_proxy_sync::AppProxySyncEnv::from_system(&rules);
        crate::app_proxy_sync::save_custom_app_in_dir(&base, &env, item)?;
        Ok(crate::app_proxy_sync::build_snapshot_in_dir(
            &base,
            &env,
            target_port,
            &active_connections,
            startup_drift,
            None,
        ))
    })
    .await
    .map_err(|e| format!("保存自定义应用同步配置异常: {}", e))??;
    let _ = tauri::Emitter::emit(&app, "prismline://app-proxy-sync-updated", "custom-saved");
    Ok(snap)
}

#[tauri::command]
pub async fn delete_custom_app_proxy_sync_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<crate::models::AppProxySyncSnapshot, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let active_connections = fetch_active_connections_best_effort(&base, &settings, &state).await;
    let startup_drift = state
        .startup_app_proxy_drift
        .lock()
        .ok()
        .and_then(|g| g.clone());
    let target_port = settings.mixed_port;
    let snap = tokio::task::spawn_blocking(move || -> Result<crate::models::AppProxySyncSnapshot, String> {
        crate::app_proxy_sync::delete_custom_app_in_dir(&base, &id)?;
        let rules = load_app_rules(&base);
        let env = crate::app_proxy_sync::AppProxySyncEnv::from_system(&rules);
        Ok(crate::app_proxy_sync::build_snapshot_in_dir(
            &base,
            &env,
            target_port,
            &active_connections,
            startup_drift,
            None,
        ))
    })
    .await
    .map_err(|e| format!("删除自定义应用同步配置异常: {}", e))??;
    let _ = tauri::Emitter::emit(&app, "prismline://app-proxy-sync-updated", "custom-deleted");
    Ok(snap)
}

#[tauri::command]
pub async fn evaluate_node_monitor_switch_cmd(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Option<MonitorSwitchLogEntry>, String> {
    let base = app_data_dir();
    Ok(evaluate_node_monitor_switch_in_dir(&base, &state, Some(&app)).await)
}

#[tauri::command]
pub async fn import_custom_app_icon_cmd(
    app: tauri::AppHandle,
    png_base64: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let base = app_data_dir();
    let saved_path = tokio::task::spawn_blocking({
        let b = base.clone();
        let data = png_base64.clone();
        move || crate::branding::save_custom_icon_from_base64(&b, &data)
    })
    .await
    .map_err(|e| format!("导入自定义图标异常: {}", e))??;
    let saved_settings = mutate_settings_in_dir(&base, &state, |s| {
        s.custom_app_icon_path = saved_path.clone();
    })
    .await?;
    let h2 = app.clone();
    let b2 = base.clone();
    let _ = app.run_on_main_thread(move || {
        crate::branding::apply_branding_runtime(&h2, &saved_settings, &b2);
    });
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "branding-icon-updated");
    Ok(crate::branding::read_custom_icon_data_url(&base).unwrap_or_default())
}

#[tauri::command]
pub async fn reset_custom_app_icon_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let base = app_data_dir();
    let b_rm = base.clone();
    let _ = tokio::task::spawn_blocking(move || crate::branding::clear_custom_icon(&b_rm)).await;
    let saved_settings = mutate_settings_in_dir(&base, &state, |s| {
        s.custom_app_icon_path.clear();
    })
    .await?;
    let h2 = app.clone();
    let b2 = base.clone();
    let _ = app.run_on_main_thread(move || {
        crate::branding::apply_branding_runtime(&h2, &saved_settings, &b2);
    });
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "branding-icon-reset");
    Ok(())
}

#[tauri::command]
pub fn get_custom_app_icon_data_url_cmd() -> Option<String> {
    let base = app_data_dir();
    crate::branding::read_custom_icon_data_url(&base)
}

#[tauri::command]
pub fn resize_floating_widget_cmd(app: tauri::AppHandle, width: f64, height: f64) -> Result<(), String> {
    if let Some(fw) = tauri::Manager::get_webview_window(&app, crate::FLOATING_WIDGET_LABEL) {
        let w = width.clamp(180.0, 560.0);
        let h = height.clamp(44.0, 420.0);
        let _ = fw.set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, h)));
    }
    Ok(())
}

#[tauri::command]
pub async fn set_floating_widget_mode_cmd(
    app: tauri::AppHandle,
    mode: String,
    state: State<'_, AppState>,
) -> Result<AppSettings, String> {
    let base = app_data_dir();
    let norm = if mode.trim().eq_ignore_ascii_case("full") {
        "full".to_string()
    } else {
        "compact".to_string()
    };
    let saved = mutate_settings_in_dir(&base, &state, |s| {
        s.floating_widget_config.mode = norm;
        s.floating_widget_enabled = true;
    })
    .await?;
    let h2 = app.clone();
    let b2 = base.clone();
    let _ = app.run_on_main_thread(move || {
        let cur = load_settings(&b2);
        crate::reconcile_floating_widget_window(&h2, &cur, &b2);
    });
    crate::tray::refresh_tray(&app);
    let _ = tauri::Emitter::emit(&app, "prismline://state-changed", "floating-widget-mode");
    Ok(saved)
}

#[tauri::command]
pub async fn reset_floating_widget_position_cmd(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let base = app_data_dir();
    let saved = mutate_settings_in_dir(&base, &state, |s| {
        s.floating_widget_x = None;
        s.floating_widget_y = None;
    })
    .await?;
    let h2 = app.clone();
    let b2 = base.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(fw) = tauri::Manager::get_webview_window(&h2, crate::FLOATING_WIDGET_LABEL) {
            let _ = fw.destroy();
        }
        crate::reconcile_floating_widget_window(&h2, &saved, &b2);
    });
    Ok(())
}

#[tauri::command]
pub fn list_log_archives_cmd(state: State<'_, AppState>) -> LogCacheSummary {
    let base = app_data_dir();
    let archives = crate::startup::list_log_archives(&base);
    let total_bytes: u64 = archives.iter().map(|a| a.size_bytes).sum();
    let memory_lines = state.mihomo.log_buffer.lock().map(|g| g.len()).unwrap_or(0);
    LogCacheSummary {
        total_bytes,
        archive_count: archives.len(),
        memory_lines,
        archives,
    }
}

#[tauri::command]
pub fn read_log_archive_cmd(file_name: String, max_lines: Option<usize>) -> Result<Vec<String>, String> {
    let base = app_data_dir();
    let cap = max_lines.unwrap_or_else(|| load_settings(&base).log_max_lines);
    crate::startup::read_log_archive_lines(&base, &file_name, cap)
}

#[tauri::command]
pub fn clear_log_cache_cmd(scope: String, state: State<'_, AppState>) -> Result<u64, String> {
    let base = app_data_dir();
    match scope.trim().to_ascii_lowercase().as_str() {
        "memory" => {
            if let Ok(mut g) = state.mihomo.log_buffer.lock() {
                g.clear();
            }
            Ok(0)
        }
        "active" => {
            if let Ok(mut g) = state.mihomo.log_buffer.lock() {
                g.clear();
            }
            crate::startup::clear_disk_logs(&base, false)
        }
        "all_disk" => {
            if let Ok(mut g) = state.mihomo.log_buffer.lock() {
                g.clear();
            }
            crate::startup::clear_disk_logs(&base, true)
        }
        _ => Err("未知清理范围，仅支持 memory / active / all_disk".to_string()),
    }
}

#[tauri::command]
pub fn list_local_backups_cmd(dir: Option<String>) -> Result<Vec<LocalBackupEntry>, String> {
    let base = app_data_dir();
    let s = load_settings(&base);
    let effective = dir.filter(|d| !d.trim().is_empty()).or_else(|| {
        let cfg = s.local_backup_dir.trim();
        if cfg.is_empty() { None } else { Some(cfg.to_string()) }
    });
    crate::backup_webdav::list_local_backups(&base, effective.as_deref())
}

#[tauri::command]
pub fn save_local_backup_to_dir_cmd(
    dir: Option<String>,
    include_webdav_password: Option<bool>,
) -> Result<LocalBackupEntry, String> {
    let base = app_data_dir();
    let s = load_settings(&base);
    let effective = dir.filter(|d| !d.trim().is_empty()).or_else(|| {
        let cfg = s.local_backup_dir.trim();
        if cfg.is_empty() { None } else { Some(cfg.to_string()) }
    });
    crate::backup_webdav::save_local_backup_to_dir(
        &base,
        effective.as_deref(),
        include_webdav_password.unwrap_or(false),
    )
}

#[tauri::command]
pub fn delete_local_backup_cmd(dir: Option<String>, file_name: String) -> Result<(), String> {
    let base = app_data_dir();
    let s = load_settings(&base);
    let effective = dir.filter(|d| !d.trim().is_empty()).or_else(|| {
        let cfg = s.local_backup_dir.trim();
        if cfg.is_empty() { None } else { Some(cfg.to_string()) }
    });
    crate::backup_webdav::delete_local_backup(&base, effective.as_deref(), &file_name)
}

#[tauri::command]
pub fn open_local_backup_dir_cmd(dir: Option<String>) -> Result<String, String> {
    let base = app_data_dir();
    let s = load_settings(&base);
    let effective = dir.filter(|d| !d.trim().is_empty()).or_else(|| {
        let cfg = s.local_backup_dir.trim();
        if cfg.is_empty() { None } else { Some(cfg.to_string()) }
    });
    let target = crate::backup_webdav::resolve_local_backup_dir(&base, effective.as_deref());
    crate::backup_webdav::validate_safe_local_backup_dir(&target)?;
    fs::create_dir_all(&target).map_err(|e| format!("创建本地备份目录失败: {}", e))?;
    if crate::service_ipc::has_reparse_point_in_ancestry(&target) {
        return Err("拒绝打开包含符号链接的备份目录".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer.exe").arg(&target).spawn();
    }
    Ok(target.display().to_string())
}

#[tauri::command]
pub async fn webdav_list_backup_entries_cmd(
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Vec<WebDavBackupEntry>, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    let proxy_port = if use_proxy.unwrap_or(false) && core_running {
        Some(settings.mixed_port)
    } else {
        None
    };
    crate::backup_webdav::webdav_list_backup_entries(&settings.webdav, false, proxy_port).await
}

#[tauri::command]
pub async fn run_route_trace_cmd(
    app: tauri::AppHandle,
    target: String,
    max_hops: Option<u8>,
    via_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<RouteTraceReport, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    let proxy_port = if via_proxy.unwrap_or(false) && core_running {
        Some(settings.mixed_port)
    } else {
        None
    };
    let h = app.clone();
    crate::route_speed::run_route_trace(&target, max_hops, proxy_port, move |hop| {
        let _ = tauri::Emitter::emit(&h, "prismline://route-trace-hop", hop);
    })
    .await
}

#[tauri::command]
pub async fn run_bandwidth_speedtest_cmd(
    app: tauri::AppHandle,
    provider: String,
    custom_download_url: Option<String>,
    custom_upload_url: Option<String>,
    via_proxy: bool,
    duration_secs: Option<u64>,
    state: State<'_, AppState>,
) -> Result<BandwidthSpeedtestReport, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_running = state.mihomo.status(&base, &settings).running;
    let proxy_port = if via_proxy && core_running {
        Some(settings.mixed_port)
    } else if via_proxy {
        return Err("内核未运行，无法经本地代理测速，请切换为直连或先启动内核".to_string());
    } else {
        None
    };
    let h = app.clone();
    crate::route_speed::run_bandwidth_speedtest(
        &provider,
        custom_download_url.as_deref(),
        custom_upload_url.as_deref(),
        proxy_port,
        duration_secs,
        move |tick| {
            let _ = tauri::Emitter::emit(&h, "prismline://speedtest-tick", tick);
        },
    )
    .await
}

#[tauri::command]
pub async fn check_all_updates_cmd(
    use_proxy: Option<bool>,
    state: State<'_, AppState>,
) -> Result<UnifiedUpdateCheckResult, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let core_status = state.mihomo.status(&base, &settings);
    let core_running = core_status.running;
    let app_fut = crate::mihomo::check_latest_app_release_with_settings(
        env!("CARGO_PKG_VERSION"),
        &settings,
        core_running,
        use_proxy,
    );
    let mihomo_fut = crate::mihomo::check_latest_mihomo_release_with_settings(
        core_status.version.clone(),
        "stable",
        &settings,
        core_running,
        use_proxy,
    );
    let overlay_cfg = crate::overlay_mesh::load_overlay_mesh_config(&base);
    let et_bin = crate::overlay_mesh::discover_easytier_binary(
        &base,
        &overlay_cfg.easytier_binary_path,
    );
    let et_cur = et_bin.as_deref().and_then(crate::easytier::read_easytier_version);
    let et_fut = crate::easytier::check_easytier_release_with_settings(
        et_cur,
        &settings,
        core_running,
        use_proxy,
    );
    let (app_res, mihomo_res, et_res) = tokio::join!(app_fut, mihomo_fut, et_fut);
    Ok(UnifiedUpdateCheckResult {
        app: app_res.as_ref().ok().cloned(),
        app_error: app_res.err(),
        mihomo: mihomo_res.as_ref().ok().cloned(),
        mihomo_error: mihomo_res.err(),
        easytier: et_res.as_ref().ok().cloned(),
        easytier_error: et_res.err(),
        checked_at_ms: Utc::now().timestamp_millis(),
    })
}

#[tauri::command]
pub async fn test_github_mirrors_cmd() -> Result<Vec<MirrorProbeResult>, String> {
    let base = app_data_dir();
    let settings = load_settings(&base);
    Ok(crate::github_mirror::probe_github_mirrors(&settings).await)
}

#[tauri::command]
pub fn get_live_tray_metrics_cmd(state: State<'_, AppState>) -> LiveTrayMetrics {
    state
        .live_tray_metrics
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mihomo::test_doubles::{build_mock_mihomo, free_loopback_port, TempDirGuard};
    use crate::models::{MatchKind, RouteTarget};
    use std::net::TcpListener;

    const TEST_PROFILE_YAML: &str = r#"
proxies:
  - name: "HK-Edge"
    type: socks5
    server: 1.2.3.4
    port: 1080
  - name: "SG-Landing"
    type: ss
    server: 5.6.7.8
    port: 443
    cipher: aes-128-gcm
    password: secret
proxy-groups:
  - name: "PROXY"
    type: select
    proxies:
      - "HK-Edge"
      - "SG-Landing"
rules:
  - MATCH,DIRECT
"#;

    #[test]
    fn parse_subscription_userinfo_parses_quota_and_ignores_invalid_fields() {
        let q = parse_subscription_userinfo(
            "upload=1048576; download=2097152; total=10737418240; expire=1798761600",
        );
        assert_eq!(q.upload_bytes, Some(1048576));
        assert_eq!(q.download_bytes, Some(2097152));
        assert_eq!(q.total_bytes, Some(10737418240));
        assert_eq!(q.expire_ts, Some(1798761600));

        let partial = parse_subscription_userinfo("UPLOAD=500; expire=bad; unknown=1");
        assert_eq!(partial.upload_bytes, Some(500));
        assert_eq!(partial.download_bytes, None);
        assert_eq!(partial.expire_ts, None);
    }

    #[test]
    fn safe_profile_path_rejects_traversal() {
        let base = PathBuf::from(r"C:\tmp\sparklex");
        assert!(safe_profile_yaml_path(&base, "../../settings").is_err());
        assert!(safe_profile_yaml_path(&base, "..\\..\\settings").is_err());
        assert!(safe_profile_yaml_path(&base, "valid_profile-1").is_ok());
    }

    #[tokio::test]
    async fn save_chain_and_rule_do_not_persist_on_validation_failure() {
        let tmp = std::env::temp_dir().join(format!("sparklex-cmd-{}", Uuid::new_v4().simple()));
        ensure_dirs(&tmp).unwrap();
        let _guard = TempDirGuard(tmp.clone());
        let state = AppState::default();

        let mock_bin = build_mock_mihomo(&tmp, "mock-cmd", "v1.19.33-mock", false);
        let mut settings = AppSettings::default();
        settings.mihomo_path = Some(mock_bin.to_string_lossy().to_string());
        save_settings(&tmp, &settings).unwrap();

        let pid = "p1".to_string();
        atomic_write_str(&safe_profile_yaml_path(&tmp, &pid).unwrap(), TEST_PROFILE_YAML).unwrap();
        save_profile_store(
            &tmp,
            &ProfileStore {
                active_id: Some(pid.clone()),
                profiles: vec![ProfileMeta {
                    id: pid,
                    name: "Test".into(),
                    url: None,
                    updated_at: Utc::now().to_rfc3339(),
                    proxy_count: 2,
                    group_count: 1,
                    chained_count: 0,
                    rule_count: 1,
                    provider_count: 0,
                    upload_bytes: None,
                    download_bytes: None,
                    total_bytes: None,
                    expire_ts: None,
                    ..Default::default()
                }],
            },
        )
        .unwrap();

        // Bad chain referencing nonexistent landing_node must fail and NOT write chains.json
        let bad_chain = ChainedProxyRule {
            id: "c_bad".into(),
            name: "BadChain".into(),
            landing_node: "MISSING-NODE".into(),
            dialer_proxy: "HK-Edge".into(),
            enabled: true,
            note: "".into(),
            ..Default::default()
        };
        assert!(save_chain_in_dir(&tmp, bad_chain, &state).await.is_err());
        assert!(load_chains(&tmp).is_empty());

        // Bad app rule with comma injection must fail and NOT write app_rules.json
        let bad_rule = AppProxyRule {
            id: "r_bad".into(),
            name: "BadRule".into(),
            enabled: true,
            match_kind: MatchKind::ProcessName,
            match_value: "bad,proc.exe".into(),
            exe_path: None,
            icon_data_url: None,
            include_children: false,
            cmdline_pattern: None,
            target: RouteTarget::Direct,
            verified_hits: 0,
            last_exit_ip: None,
            ..Default::default()
        };
        assert!(save_app_rule_in_dir(&tmp, bad_rule, &state).await.is_err());
        assert!(load_app_rules(&tmp).is_empty());

        // Bad UserRuleOverride with comma injection must fail and NOT write user_rules.json
        let bad_user_rule = UserRuleOverride {
            id: "ur_bad".into(),
            enabled: true,
            rule_type: "DOMAIN-SUFFIX".into(),
            payload: "bad.com,DIRECT".into(),
            target: "PROXY".into(),
            ..Default::default()
        };
        assert!(save_user_rules_in_dir(&tmp, vec![bad_user_rule], &state).await.is_err());
        assert!(load_user_rules(&tmp).is_empty());

        // Valid chain passes real -t validation and persists
        let ok_chain = ChainedProxyRule {
            id: "c_ok".into(),
            name: "GoodChain".into(),
            landing_node: "SG-Landing".into(),
            dialer_proxy: "HK-Edge".into(),
            enabled: true,
            note: "".into(),
            ..Default::default()
        };
        assert_eq!(save_chain_in_dir(&tmp, ok_chain, &state).await.unwrap().len(), 1);

        // Offline snapshot returns groups & nodes when core is stopped
        let snap = get_proxies_snapshot_in_dir(&tmp, &state).await.unwrap();
        assert!(!snap.core_running);
        assert_eq!(snap.groups.len(), 2);
        assert_eq!(snap.groups[0].name, "PROXY");
        assert_eq!(snap.groups[1].name, "⛓ 链式代理");
        assert!(snap.nodes.contains_key("SG-Landing"));

        // Deleting active profile clears/switches active_id and refreshes runtime-config.yaml
        let next_store = delete_profile_in_dir(&tmp, "p1", &state).await.unwrap();
        assert!(next_store.active_id.is_none());
        assert!(next_store.profiles.is_empty());
        assert!(!safe_profile_yaml_path(&tmp, "p1").unwrap().exists());
        let rt_after_delete = fs::read_to_string(runtime_config_path(&tmp)).unwrap();
        assert!(rt_after_delete.contains("MATCH,DIRECT"));

        // Rejects invalid ports, port equality, and non-ASCII controller_secret
        let mut bad_port_settings = settings.clone();
        bad_port_settings.mixed_port = 80;
        assert!(save_settings_in_dir(&tmp, bad_port_settings, &state).await.is_err());

        let mut dup_port_settings = settings.clone();
        dup_port_settings.controller_port = dup_port_settings.mixed_port;
        assert!(save_settings_in_dir(&tmp, dup_port_settings, &state).await.is_err());

        let mut bad_secret_settings = settings.clone();
        bad_secret_settings.controller_secret = "中文密钥".to_string();
        assert!(save_settings_in_dir(&tmp, bad_secret_settings, &state).await.is_err());
    }

    #[tokio::test]
    async fn stopped_core_bad_mihomo_path_does_not_overwrite_managed_binary() {
        let tmp = std::env::temp_dir().join(format!("sparklex-stopped-bin-{}", Uuid::new_v4().simple()));
        ensure_dirs(&tmp).unwrap();
        let _guard = TempDirGuard(tmp.clone());
        let state = AppState::default();

        let good_bin = build_mock_mihomo(&tmp, "mock-good", "v1.19.33-good", false);
        let bad_bin = build_mock_mihomo(&tmp, "mock-bad", "v1.19.33-bad", true);

        let mut settings = AppSettings::default();
        settings.mihomo_path = Some(good_bin.to_string_lossy().to_string());
        save_settings_in_dir(&tmp, settings.clone(), &state).await.unwrap();

        let own_bin = tmp.join("bin").join("mihomo.exe");
        let original_bytes = fs::read(&own_bin).unwrap();
        assert_eq!(original_bytes, fs::read(&good_bin).unwrap());

        // Switching to a broken binary that fails `-t` must error AND leave bin/mihomo.exe intact
        let mut next = settings.clone();
        next.mihomo_path = Some(bad_bin.to_string_lossy().to_string());
        let res = save_settings_in_dir(&tmp, next, &state).await;
        assert!(res.is_err());
        assert_eq!(fs::read(&own_bin).unwrap(), original_bytes);
        assert_eq!(load_settings(&tmp).mihomo_path, settings.mihomo_path);
    }

    #[tokio::test]
    async fn running_core_controller_change_syncs_and_rolls_back_on_port_conflict() {
        let tmp = std::env::temp_dir().join(format!("sparklex-restart-{}", Uuid::new_v4().simple()));
        ensure_dirs(&tmp).unwrap();
        let _guard = TempDirGuard(tmp.clone());
        let state = AppState::default();

        let bin_v1 = build_mock_mihomo(&tmp, "mock-v1", "v1.19.33-v1", false);
        let bin_v2 = build_mock_mihomo(&tmp, "mock-v2", "v1.19.33-v2", false);
        let port_a = free_loopback_port();
        let port_b = free_loopback_port();

        let mut s1 = AppSettings::default();
        s1.mihomo_path = Some(bin_v1.to_string_lossy().to_string());
        s1.controller_port = port_a;
        s1.controller_secret = "secret-v1".to_string();
        save_settings_in_dir(&tmp, s1.clone(), &state).await.unwrap();

        let started = state.mihomo.start_async(&tmp, &s1).await.unwrap();
        assert_eq!(started.version.as_deref(), Some("v1.19.33-v1"));

        // 1. Successful transition of controller_port + controller_secret + mihomo_path while running
        let mut s2 = s1.clone();
        s2.mihomo_path = Some(bin_v2.to_string_lossy().to_string());
        s2.controller_port = port_b;
        s2.controller_secret = "secret-v2".to_string();
        save_settings_in_dir(&tmp, s2.clone(), &state).await.unwrap();

        let st2 = state.mihomo.status(&tmp, &s2);
        assert!(st2.running);
        assert_eq!(st2.version.as_deref(), Some("v1.19.33-v2"));
        assert_eq!(fs::read(tmp.join("bin").join("mihomo.exe")).unwrap(), fs::read(&bin_v2).unwrap());

        // 2. Rollback test: occupy port_c so new core start fails, verify rollback to port_b + bin_v2
        let port_c_blocker = TcpListener::bind("127.0.0.1:0").unwrap();
        let port_c = port_c_blocker.local_addr().unwrap().port();
        let mut s3 = s2.clone();
        s3.mihomo_path = Some(bin_v1.to_string_lossy().to_string());
        s3.controller_port = port_c;
        s3.controller_secret = "secret-v3".to_string();

        let err = save_settings_in_dir(&tmp, s3, &state).await.unwrap_err();
        assert!(err.contains("已自动回滚"), "expected rollback message, got: {}", err);
        drop(port_c_blocker);

        let rolled = state.mihomo.status(&tmp, &s2);
        assert!(rolled.running, "old core must be restarted on rollback");
        assert_eq!(rolled.version.as_deref(), Some("v1.19.33-v2"));
        assert_eq!(load_settings(&tmp).controller_port, port_b);
        assert_eq!(fs::read(tmp.join("bin").join("mihomo.exe")).unwrap(), fs::read(&bin_v2).unwrap());

        let _ = state.mihomo.stop();
    }

    #[tokio::test]
    async fn record_rule_hits_tracks_unseen_process_rules_and_skips_duplicates() {
        let tmp = std::env::temp_dir().join(format!("sparklex-hits-{}", Uuid::new_v4().simple()));
        ensure_dirs(&tmp).unwrap();
        let _guard = TempDirGuard(tmp.clone());
        let state = AppState::default();

        save_app_rules(
            &tmp,
            &[
                AppProxyRule {
                    id: "rule-a".into(),
                    name: "Work Node".into(),
                    enabled: true,
                    match_kind: MatchKind::ExePath,
                    match_value: "node.exe".into(),
                    exe_path: Some(r"D:\Work\node.exe".into()),
                    icon_data_url: None,
                    include_children: true,
                    cmdline_pattern: None,
                    target: RouteTarget::Direct,
                    verified_hits: 0,
                    last_exit_ip: None,
                    ..Default::default()
                },
                AppProxyRule {
                    id: "rule-b".into(),
                    name: "Other Node".into(),
                    enabled: true,
                    match_kind: MatchKind::ExePath,
                    match_value: "node.exe".into(),
                    exe_path: Some(r"C:\Other\node.exe".into()),
                    icon_data_url: None,
                    include_children: true,
                    cmdline_pattern: None,
                    target: RouteTarget::Direct,
                    verified_hits: 3,
                    last_exit_ip: None,
                    ..Default::default()
                },
            ],
        )
        .unwrap();

        let conns = vec![
            ConnectionItem {
                id: "conn-1".into(),
                host: "api.github.com".into(),
                destination_ip: "1.1.1.1".into(),
                destination_port: "443".into(),
                network: "tcp".into(),
                process: "node.exe".into(),
                process_path: r"D:\Work\node.exe".into(),
                rule: "PROCESS-PATH".into(),
                rule_payload: r"d:/work/node.exe".into(),
                chains: vec!["DIRECT".into()],
                upload: 0,
                download: 0,
                start: "".into(),
                ..Default::default()
            },
            ConnectionItem {
                id: "conn-2".into(),
                host: "other.local".into(),
                destination_ip: "2.2.2.2".into(),
                destination_port: "443".into(),
                network: "tcp".into(),
                process: "node.exe".into(),
                process_path: r"C:\Other\node.exe".into(),
                rule: "MATCH".into(),
                rule_payload: "".into(),
                chains: vec!["DIRECT".into()],
                upload: 0,
                download: 0,
                start: "".into(),
                ..Default::default()
            },
        ];

        let added1 = record_rule_hits_from_connections_in_dir(&tmp, &conns, &state)
            .await
            .unwrap();
        assert_eq!(added1, 1);

        // Polling the same connection IDs again must NOT double-count
        let added2 = record_rule_hits_from_connections_in_dir(&tmp, &conns, &state)
            .await
            .unwrap();
        assert_eq!(added2, 0);

        let rules = load_app_rules(&tmp);
        assert_eq!(rules[0].verified_hits, 1);
        assert_eq!(rules[1].verified_hits, 3);
    }

    #[test]
    fn telemetry_speed_tracker_computes_rate_caps_at_30_and_resets_on_stop() {
        let mut tracker = TelemetrySpeedTracker::default();
        let (u0, d0, h0) = tracker.record_sample(1_000, 1000, 5000);
        assert_eq!((u0, d0, h0.len()), (0, 0, 1));

        // 2 seconds later: +4000 upload, +20000 download => 2000 B/s up, 10000 B/s down
        let (u1, d1, _) = tracker.record_sample(3_000, 5000, 25000);
        assert_eq!((u1, d1), (2000, 10000));

        for i in 2..306 {
            let _ = tracker.record_sample((i as i64 + 1) * 1_000, 5000 + i * 100, 25000 + i * 200);
        }
        let stopped = tracker.record_stopped(310_000);
        assert_eq!(stopped.len(), TELEMETRY_HISTORY_CAP);
        assert_eq!(stopped.last().unwrap().up_bps, 0);
        assert_eq!(stopped.last().unwrap().down_bps, 0);

        // First sample after stop starts clean without negative/inflated delta
        let (u_after, d_after, _) = tracker.record_sample(311_000, 200, 400);
        assert_eq!((u_after, d_after), (0, 0));

        // NIC telemetry tracks physical-only sum, excludes virtual adapters, and handles counter reset
        let s1 = vec![
            PhysicalNicSample {
                if_index: 1,
                alias: "WLAN".to_string(),
                rx_bytes: 1000,
                tx_bytes: 500,
                is_physical: true,
                connected: true,
                description: "Wi-Fi".to_string(),
                ipv4: None,
                ipv6: None,
                link_speed_mbps: None,
            },
            PhysicalNicSample {
                if_index: 2,
                alias: "et_mesh0".to_string(),
                rx_bytes: 9000,
                tx_bytes: 9000,
                is_physical: false,
                connected: true,
                description: "EasyTier".to_string(),
                ipv4: None,
                ipv6: None,
                link_speed_mbps: None,
            },
        ];
        let (su0, sd0, _, _, n0) = tracker.record_nic_samples(1_000, &s1);
        assert_eq!((su0, sd0, n0.len()), (0, 0, 2));

        let s2 = vec![
            PhysicalNicSample {
                rx_bytes: 21000,
                tx_bytes: 4500,
                ..s1[0].clone()
            },
            PhysicalNicSample {
                rx_bytes: 59000,
                tx_bytes: 29000,
                ..s1[1].clone()
            },
        ];
        let (su1, sd1, sh1, smh1, n1) = tracker.record_nic_samples(3_000, &s2);
        // Physical WLAN only: +4000 tx / 2s = 2000, +20000 rx / 2s = 10000 (virtual EasyTier excluded)
        assert_eq!((su1, sd1), (2000, 10000));
        assert_eq!(sh1.len(), 2);
        assert_eq!(smh1.len(), 1);
        assert_eq!(smh1[0].up_bps, 1000); // avg(0, 2000) within same minute
        assert_eq!(smh1[0].down_bps, 5000); // avg(0, 10000) within same minute
        assert_eq!(n1[1].down_bps, 25000);

        // Counter reset emits 0 instead of wrapping
        let s3 = vec![PhysicalNicSample {
            rx_bytes: 100,
            tx_bytes: 50,
            ..s1[0].clone()
        }];
        let (su2, sd2, _, smh2, n2) = tracker.record_nic_samples(65_000, &s3);
        assert_eq!((su2, sd2, n2.len()), (0, 0, 1));
        assert_eq!(smh2.len(), 2); // rolled into next minute bucket

        // Transient empty sample preserves cursors & sys_history without pushing bogus (0, 0)
        let (su_empty, sd_empty, sh_empty, _, n_empty) = tracker.record_nic_samples(67_000, &[]);
        assert_eq!((su_empty, sd_empty, n_empty.len()), (0, 0, 0));
        assert_eq!(sh_empty.len(), 3);
        assert!(tracker.nic_cursors.contains_key("WLAN"));
    }

    #[test]
    fn parses_profile_title_content_disposition_and_web_url_headers() {
        // UTF-8 Base64 "示例机场" = 56S65L6L5py65Zy6
        assert_eq!(
            parse_profile_title_header("base64:56S65L6L5py65Zy6").as_deref(),
            Some("示例机场")
        );
        assert_eq!(
            parse_profile_title_header("My Demo Profile").as_deref(),
            Some("My Demo Profile")
        );
        assert_eq!(
            parse_content_disposition_filename("attachment; filename*=UTF-8''%E7%A4%BA%E4%BE%8B%E6%9C%BA%E5%9C%BA.yaml")
                .as_deref(),
            Some("示例机场")
        );
        assert_eq!(
            parse_content_disposition_filename("attachment; filename=\"fallback-node.yml\"")
                .as_deref(),
            Some("fallback-node")
        );
        assert_eq!(
            parse_web_page_url("https://panel.example.com/user").as_deref(),
            Some("https://panel.example.com/user")
        );
        assert_eq!(parse_web_page_url("javascript:alert(1)"), None);
    }

    #[tokio::test]
    async fn reorder_profiles_in_dir_preserves_requested_order_and_remaining_items() {
        let dir_guard = TempDirGuard(
            std::env::temp_dir().join(format!("sparklex-reorder-{}", Uuid::new_v4())),
        );
        fs::create_dir_all(&dir_guard.0).unwrap();
        let state = AppState::default();
        let make_meta = |id: &str, name: &str| ProfileMeta {
            id: id.into(),
            name: name.into(),
            updated_at: Utc::now().to_rfc3339(),
            ..Default::default()
        };
        save_profile_store(
            &dir_guard.0,
            &ProfileStore {
                active_id: Some("a".into()),
                profiles: vec![make_meta("a", "A"), make_meta("b", "B"), make_meta("c", "C")],
            },
        )
        .unwrap();

        let reordered = reorder_profiles_in_dir(&dir_guard.0, vec!["c".into(), "a".into()], &state)
            .await
            .unwrap();
        let ids: Vec<&str> = reordered.profiles.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, vec!["c", "a", "b"]);

        // Legacy JSON missing useProxy defaults safely to false
        let legacy: ProfileMeta = serde_json::from_str(
            r#"{"id":"x","name":"X","url":"https://example.com/sub","updatedAt":"2026-01-01T00:00:00Z","proxyCount":0,"groupCount":0,"chainedCount":0,"ruleCount":0,"providerCount":0,"uploadBytes":null,"downloadBytes":null,"totalBytes":null,"expireTs":null}"#,
        )
        .unwrap();
        assert!(!legacy.use_proxy);

        assert_eq!(
            unwrap_subscription_deep_link(
                "clash://install-config?url=https%3A%2F%2Fexample.com%2Fsub.yaml&name=Demo"
            )
            .as_deref(),
            Some("https://example.com/sub.yaml")
        );
        assert_eq!(
            unwrap_subscription_deep_link(
                "mihomo://install-config?url=http%3A%2F%2F127.0.0.1%3A8080%2Fa.yml"
            )
            .as_deref(),
            Some("http://127.0.0.1:8080/a.yml")
        );
        assert!(unwrap_subscription_deep_link("clash://install-config?url=file:///etc/passwd").is_none());
        assert!(unwrap_subscription_deep_link("https://example.com/sub.yaml").is_none());
    }

    #[test]
    fn diagnostic_bundle_writes_under_logs_dir_and_rejects_oversize() {
        let dir_guard = TempDirGuard(
            std::env::temp_dir().join(format!("sparklex-diag-{}", Uuid::new_v4())),
        );
        fs::create_dir_all(&dir_guard.0).unwrap();
        crate::startup::append_startup_log(&dir_guard.0, "line-one");
        crate::startup::append_startup_log(&dir_guard.0, "line-two");
        crate::startup::append_startup_log(&dir_guard.0, "line-three");

        let tail = read_app_logs_in_dir(&dir_guard.0, 2);
        assert_eq!(tail.len(), 2);
        assert!(tail[0].contains("line-two"));
        assert!(tail[1].contains("line-three"));

        let saved = export_diagnostic_bundle_in_dir(&dir_guard.0, "sanitized-log-body").unwrap();
        assert!(saved.starts_with(&dir_guard.0.join("logs").to_string_lossy().to_string()));
        assert_eq!(fs::read_to_string(&saved).unwrap(), "sanitized-log-body");

        let oversize = "x".repeat(MAX_SUBSCRIPTION_BYTES + 1);
        assert!(export_diagnostic_bundle_in_dir(&dir_guard.0, &oversize).is_err());
    }

    #[test]
    fn export_profile_yaml_validates_extension_symlink_and_roundtrips() {
        let dir_guard = TempDirGuard(
            std::env::temp_dir().join(format!("sparklex-export-yaml-{}", Uuid::new_v4())),
        );
        fs::create_dir_all(&dir_guard.0).unwrap();
        ensure_dirs(&dir_guard.0).unwrap();
        let pid = "prof-export-1";
        let yaml_src = "proxies:\n  - name: NodeA\n    type: ss\n";
        let src_path = safe_profile_yaml_path(&dir_guard.0, pid).unwrap();
        fs::write(&src_path, yaml_src).unwrap();

        let bad_ext = dir_guard.0.join("out.txt");
        assert!(export_profile_yaml_in_dir(&dir_guard.0, pid, &bad_ext).is_err());

        let ok_path = dir_guard.0.join("exported.yaml");
        let saved = export_profile_yaml_in_dir(&dir_guard.0, pid, &ok_path).unwrap();
        assert_eq!(fs::read_to_string(&saved).unwrap(), yaml_src);

        let yml_path = dir_guard.0.join("exported.yml");
        assert!(export_profile_yaml_in_dir(&dir_guard.0, pid, &yml_path).is_ok());

        #[cfg(windows)]
        {
            let link_path = dir_guard.0.join("link.yaml");
            if std::os::windows::fs::symlink_file(&ok_path, &link_path).is_ok() {
                assert!(export_profile_yaml_in_dir(&dir_guard.0, pid, &link_path).is_err());
            }
        }
        #[cfg(unix)]
        {
            let link_path = dir_guard.0.join("link.yaml");
            std::os::unix::fs::symlink(&ok_path, &link_path).unwrap();
            assert!(export_profile_yaml_in_dir(&dir_guard.0, pid, &link_path).is_err());
        }
    }

    #[tokio::test]
    async fn group_selections_overlay_on_offline_snapshot() {
        let dir_guard = TempDirGuard(
            std::env::temp_dir().join(format!("sparklex-groupsel-{}", Uuid::new_v4())),
        );
        fs::create_dir_all(&dir_guard.0).unwrap();
        ensure_dirs(&dir_guard.0).unwrap();
        let yaml = r#"
proxies:
  - name: "Node-A"
    type: ss
    server: 1.2.3.4
    port: 443
    cipher: aes-128-gcm
    password: secret
  - name: "Node-B"
    type: ss
    server: 5.6.7.8
    port: 443
    cipher: aes-128-gcm
    password: secret
proxy-groups:
  - name: "PROXY"
    type: select
    proxies:
      - Node-A
      - Node-B
rules:
  - MATCH,PROXY
"#;
        fs::write(safe_profile_yaml_path(&dir_guard.0, "p1").unwrap(), yaml).unwrap();
        save_profile_store(
            &dir_guard.0,
            &ProfileStore {
                active_id: Some("p1".into()),
                profiles: vec![ProfileMeta {
                    id: "p1".into(),
                    name: "Test".into(),
                    updated_at: Utc::now().to_rfc3339(),
                    ..Default::default()
                }],
            },
        )
        .unwrap();
        let mut settings = AppSettings::default();
        settings.controller_port = 59997;
        save_settings(&dir_guard.0, &settings).unwrap();

        let mut selections = HashMap::new();
        selections.insert("PROXY".to_string(), "Node-B".to_string());
        save_group_selections(&dir_guard.0, &selections).unwrap();
        assert_eq!(
            load_group_selections(&dir_guard.0).get("PROXY").map(String::as_str),
            Some("Node-B")
        );

        let state = AppState::default();
        let snap = get_proxies_snapshot_in_dir(&dir_guard.0, &state).await.unwrap();
        let proxy_group = snap.groups.iter().find(|g| g.name == "PROXY").unwrap();
        assert_eq!(proxy_group.now, "Node-B");
        assert_eq!(
            snap.nodes.get("PROXY").and_then(|n| n.now.as_deref()),
            Some("Node-B")
        );
    }

    #[test]
    fn saved_group_selections_overlay_live_snapshot_without_accepting_stale_nodes() {
        let mut snap = ProxiesSnapshot {
            groups: vec![crate::models::ProxyGroupView {
                name: "PROXY".into(),
                group_type: "Selector".into(),
                now: "Node-A".into(),
                all: vec!["Node-A".into(), "Node-B".into()],
                icon: None,
                hidden: false,
            }],
            nodes: HashMap::from([
                (
                    "PROXY".into(),
                    crate::models::ProxyNodeDetail {
                        name: "PROXY".into(),
                        proxy_type: "Selector".into(),
                        now: Some("Node-A".into()),
                        all: vec!["Node-A".into(), "Node-B".into()],
                        delay: None,
                        dialer_proxy: None,
                        udp: true,
                        server: None,
                    },
                ),
                (
                    "GLOBAL".into(),
                    crate::models::ProxyNodeDetail {
                        name: "GLOBAL".into(),
                        proxy_type: "Selector".into(),
                        now: Some("PROXY".into()),
                        all: vec!["PROXY".into(), "DIRECT".into()],
                        delay: None,
                        dialer_proxy: None,
                        udp: true,
                        server: None,
                    },
                ),
            ]),
            core_running: true,
        };
        let saved = HashMap::from([
            ("PROXY".to_string(), "Node-B".to_string()),
            ("GLOBAL".to_string(), "DIRECT".to_string()),
            ("MISSING".to_string(), "Node-X".to_string()),
        ]);

        overlay_saved_group_selections(&mut snap, &saved);

        assert_eq!(snap.groups[0].now, "Node-B");
        assert_eq!(snap.nodes["PROXY"].now.as_deref(), Some("Node-B"));
        assert_eq!(snap.nodes["GLOBAL"].now.as_deref(), Some("DIRECT"));
    }

    #[test]
    fn customization_normalize_migrates_terminal_kernel_and_dedups_proxy_prefs() {
        let mut adv = crate::models::AdvancedCustomization::default();
        adv.layout_schema_version = 2;
        adv.toolbox_widgets = vec![
            "env_audit".into(),
            "terminal_kernel".into(),
            "deep_probes".into(),
        ];
        adv.proxy_group_order = vec!["PROXY".into(), "PROXY".into(), "AI".into()];
        adv.hidden_proxy_groups = vec!["Auto".into(), "Auto".into()];
        adv.hidden_proxy_nodes
            .insert("PROXY".into(), vec!["N1".into(), "N1".into(), "N2".into()]);
        adv.hidden_proxy_nodes.insert("   ".into(), vec!["X".into()]);
        adv.normalize();

        assert_eq!(adv.layout_schema_version, 6);
        assert!(adv.nav_order.iter().any(|x| x == "proxy_pool"));
        assert_eq!(
            adv.toolbox_widgets,
            vec![
                "env_audit",
                "nic_metric",
                "terminal_proxy",
                "kernel_maintenance",
                "deep_probes",
                "route_trace",
                "bandwidth_speedtest"
            ]
        );
        assert_eq!(adv.proxy_group_order, vec!["PROXY", "AI"]);
        assert_eq!(adv.hidden_proxy_groups, vec!["Auto"]);
        assert_eq!(
            adv.hidden_proxy_nodes.get("PROXY").unwrap(),
            &vec!["N1".to_string(), "N2".to_string()]
        );
        assert!(!adv.hidden_proxy_nodes.contains_key("   "));
    }

    #[tokio::test]
    async fn restore_backup_rolls_back_disk_state_on_post_restore_apply_failure() {
        let dir_guard = TempDirGuard(
            std::env::temp_dir().join(format!("sparklex-r20-rb-{}", Uuid::new_v4())),
        );
        let base = &dir_guard.0;
        fs::create_dir_all(base).unwrap();

        let mut old_settings = AppSettings::default();
        old_settings.mixed_port = 18881;
        old_settings.system_proxy_enabled = true;
        save_settings(base, &old_settings).unwrap();
        let good_yaml = "mixed-port: 18881\nproxies:\n  - { name: NodeA, type: ss, server: 1.1.1.1, port: 443, cipher: aes-128-gcm, password: secret }\nproxy-groups:\n  - { name: PROXY, type: select, proxies: [NodeA] }\nrules:\n  - MATCH,PROXY\n";
        let pid = "prof-orig".to_string();
        fs::create_dir_all(base.join("profiles")).unwrap();
        fs::write(safe_profile_yaml_path(base, &pid).unwrap(), good_yaml).unwrap();
        save_profile_store(
            base,
            &ProfileStore {
                active_id: Some(pid.clone()),
                profiles: vec![ProfileMeta {
                    id: pid,
                    name: "Orig".into(),
                    url: None,
                    updated_at: "2026-12-19T00:00:00Z".into(),
                    proxy_count: 1,
                    group_count: 1,
                    chained_count: 0,
                    rule_count: 1,
                    provider_count: 0,
                    upload_bytes: None,
                    download_bytes: None,
                    total_bytes: None,
                    expire_ts: None,
                    update_interval_hours: None,
                    auto_update: false,
                    use_proxy: false,
                    web_page_url: None,
                }],
            },
        )
        .unwrap();

        // First test pre-write failure does NOT wipe system_proxy_enabled on disk
        let mut pre_bad: serde_json::Value =
            serde_json::from_str(&build_backup_bundle(base, true).unwrap()).unwrap();
        pre_bad["chains"] = serde_json::json!([
            { "id": "c1", "name": "BadLoop", "landingNode": "NodeA", "dialerProxy": "BadLoop", "enabled": true, "note": "" }
        ]);
        let state = AppState::default();
        assert!(restore_backup_with_rollback_in_dir(base, &serde_json::to_string(&pre_bad).unwrap(), &state).await.is_err());
        assert!(load_settings(base).system_proxy_enabled);

        // Next directly exercise rollback_restored_backup with a saved pre_snapshot
        let pre_snapshot = build_backup_bundle(base, true).unwrap();
        let mut modified = old_settings.clone();
        modified.mixed_port = 18882;
        modified.system_proxy_enabled = false;
        save_settings(base, &modified).unwrap();
        let msg = rollback_restored_backup(
            base,
            &pre_snapshot,
            &old_settings,
            false,
            &state,
            "simulated post-restore error".to_string(),
        )
        .await;
        assert!(msg.contains("simulated post-restore error"));
        let after = load_settings(base);
        assert_eq!(after.mixed_port, 18881);
        assert!(after.system_proxy_enabled, "rollback must preserve old system_proxy_enabled");
        assert_eq!(load_profile_store(base).profiles[0].name, "Orig");
    }

    #[tokio::test]
    async fn offline_global_and_non_selector_guards_work() {
        let dir_guard = TempDirGuard(
            std::env::temp_dir().join(format!("sparklex-r20-sel-{}", Uuid::new_v4())),
        );
        let base = &dir_guard.0;
        fs::create_dir_all(base.join("profiles")).unwrap();
        let yaml = "mixed-port: 18883\nproxies:\n  - { name: N1, type: ss, server: 1.1.1.1, port: 443, cipher: aes-128-gcm, password: secret }\nproxy-groups:\n  - { name: PROXY, type: select, proxies: [N1, DIRECT] }\n  - { name: Auto, type: url-test, proxies: [N1] }\nrules:\n  - MATCH,PROXY\n";
        let pid = "p1".to_string();
        fs::write(safe_profile_yaml_path(base, &pid).unwrap(), yaml).unwrap();
        save_profile_store(
            base,
            &ProfileStore {
                active_id: Some(pid.clone()),
                profiles: vec![ProfileMeta {
                    id: pid,
                    name: "P1".into(),
                    url: None,
                    updated_at: "2026-12-19T00:00:00Z".into(),
                    proxy_count: 1,
                    group_count: 2,
                    chained_count: 0,
                    rule_count: 1,
                    provider_count: 0,
                    upload_bytes: None,
                    download_bytes: None,
                    total_bytes: None,
                    expire_ts: None,
                    update_interval_hours: None,
                    auto_update: false,
                    use_proxy: false,
                    web_page_url: None,
                }],
            },
        )
        .unwrap();

        let state = AppState::default();
        let err = select_proxy_in_dir(base, "Auto", "N1", &state)
            .await
            .expect_err("non-selector group should be rejected offline");
        assert!(err.contains("不支持手动固定节点"), "unexpected err: {}", err);

        select_proxy_in_dir(base, "GLOBAL", "N1", &state)
            .await
            .expect("GLOBAL should be selectable offline");
        let snap = get_proxies_snapshot_in_dir(base, &state).await.unwrap();
        assert_eq!(snap.nodes.get("GLOBAL").and_then(|n| n.now.as_deref()), Some("N1"));
    }

    #[test]
    fn glass_and_wallpaper_ranges_allow_full_0_to_100_without_old_clamp() {
        let mut adv = crate::models::AdvancedCustomization {
            wallpaper_opacity_pct: 0,
            wallpaper_blur_px: 100,
            card_opacity_pct: 0,
            card_blur_px: 100,
            shell_opacity_pct: 0,
            ..Default::default()
        };
        adv.normalize();
        assert_eq!(adv.wallpaper_opacity_pct, 0);
        assert_eq!(adv.wallpaper_blur_px, 100);
        assert_eq!(adv.card_opacity_pct, 0);
        assert_eq!(adv.card_blur_px, 100);
        assert_eq!(adv.shell_opacity_pct, 0);

        adv.wallpaper_opacity_pct = 200;
        adv.wallpaper_blur_px = 200;
        adv.card_opacity_pct = 200;
        adv.card_blur_px = 200;
        adv.shell_opacity_pct = 200;
        adv.normalize();
        assert_eq!(adv.wallpaper_opacity_pct, 100);
        assert_eq!(adv.wallpaper_blur_px, 100);
        assert_eq!(adv.card_opacity_pct, 100);
        assert_eq!(adv.card_blur_px, 100);
        assert_eq!(adv.shell_opacity_pct, 100);
    }

    #[tokio::test]
    async fn start_core_in_dir_records_last_error_when_prestart_apply_fails() {
        let dir =
            std::env::temp_dir().join(format!("sparklex-start-err-{}", Uuid::new_v4().simple()));
        ensure_dirs(&dir).unwrap();
        let _guard = crate::mihomo::test_doubles::TempDirGuard(dir.clone());

        let settings = AppSettings::default();
        save_settings(&dir, &settings).unwrap();
        let bad_rule = AppProxyRule {
            id: "bad-rule".into(),
            name: "Bad Rule".into(),
            enabled: true,
            match_kind: crate::models::MatchKind::ProcessName,
            match_value: "bad,name.exe".into(),
            exe_path: None,
            icon_data_url: None,
            include_children: false,
            cmdline_pattern: None,
            target: crate::models::RouteTarget::Direct,
            verified_hits: 0,
            last_exit_ip: None,
            kill_switch: false,
            allow_quic: true,
            bypass_tailscale: false,
            bypass_lan_direct: false,
            category: None,
            upload_limit_kbps: None,
            download_limit_kbps: None,
        };
        save_app_rules(&dir, &[bad_rule]).unwrap();

        let state = AppState::default();
        let err = start_core_in_dir(&dir, &state).await.unwrap_err();
        assert!(!err.is_empty());
        let st = state.mihomo.status(&dir, &settings);
        assert!(!st.running);
        assert_eq!(st.last_error.as_deref(), Some(err.as_str()));
    }

    #[test]
    fn dashboard_quick_group_normalizes_whitespace_and_preserves_saved_selections() {
        let mut adv = crate::models::AdvancedCustomization {
            dashboard_quick_group: "  自有VPS  ".into(),
            ..Default::default()
        };
        adv.normalize();
        assert_eq!(adv.dashboard_quick_group, "自有VPS");

        let json = serde_json::to_string(&adv).unwrap();
        let decoded: crate::models::AdvancedCustomization = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded.dashboard_quick_group, "自有VPS");
    }

    #[tokio::test]
    async fn replay_saved_group_selections_leaves_persisted_map_intact_when_stopped() {
        let dir =
            std::env::temp_dir().join(format!("sparklex-replay-{}", Uuid::new_v4().simple()));
        ensure_dirs(&dir).unwrap();
        let _guard = crate::mihomo::test_doubles::TempDirGuard(dir.clone());
        let settings = AppSettings::default();
        let saved = HashMap::from([("PROXY".to_string(), "Node-B".to_string())]);
        save_group_selections(&dir, &saved).unwrap();

        let state = AppState::default();
        replay_saved_group_selections(&dir, &settings, &state).await;
        assert_eq!(load_group_selections(&dir), saved);
    }

    #[tokio::test]
    async fn app_default_proxy_target_persists_and_rejects_reserved_builtins() {
        let dir = std::env::temp_dir().join(format!(
            "prismline-default-target-{}",
            Uuid::new_v4().simple()
        ));
        ensure_dirs(&dir).unwrap();
        let _guard = crate::mihomo::test_doubles::TempDirGuard(dir.clone());
        let state = AppState::for_dir(&dir);

        let mut bad = AppSettings::default();
        bad.app_default_proxy_target = Some(RouteTarget::ProxyNode {
            group: "PROXY".into(),
            node: "DIRECT".into(),
        });
        assert!(validate_settings_input(&bad).is_err());

        let mut bad_variant = AppSettings::default();
        bad_variant.app_default_proxy_target = Some(RouteTarget::Direct);
        assert!(validate_settings_input(&bad_variant).is_err());

        let mut good = AppSettings::default();
        good.app_default_proxy_target = Some(RouteTarget::ProxyNode {
            group: "PROXY".into(),
            node: "Node-Lock".into(),
        });
        let saved = save_settings_in_dir(&dir, good, &state).await.unwrap();
        assert_eq!(saved.app_default_proxy_group, "PROXY");
        assert_eq!(
            saved.app_default_proxy_target,
            Some(RouteTarget::ProxyNode {
                group: "PROXY".into(),
                node: "Node-Lock".into(),
            })
        );
        let reloaded = load_settings(&dir);
        assert_eq!(reloaded.app_default_proxy_target, saved.app_default_proxy_target);
        assert_eq!(reloaded.app_default_proxy_group, "PROXY");
    }

    #[tokio::test]
    async fn app_proxy_sync_three_stage_hit_requires_real_connection_evidence() {
        let dir =
            std::env::temp_dir().join(format!("prismline-3stage-{}", Uuid::new_v4().simple()));
        ensure_dirs(&dir).unwrap();
        let _guard = crate::mihomo::test_doubles::TempDirGuard(dir.clone());
        let state = AppState::for_dir(&dir);

        let user_profile = dir.join("home");
        let local_app_data = dir.join("local");
        let t3code_home = dir.join("t3home");
        fs::create_dir_all(user_profile.join(".codex")).unwrap();
        fs::create_dir_all(&local_app_data).unwrap();
        fs::create_dir_all(&t3code_home).unwrap();
        fs::write(
            user_profile.join(".codex/.env"),
            "HTTP_PROXY=http://127.0.0.1:7890\n",
        )
        .unwrap();

        save_app_rules(
            &dir,
            &[AppProxyRule {
                id: "r_codex".into(),
                name: "Codex".into(),
                enabled: true,
                match_kind: MatchKind::ProcessName,
                match_value: "codex.exe".into(),
                target: RouteTarget::FollowRules,
                verified_hits: 0,
                ..Default::default()
            }],
        )
        .unwrap();
        crate::app_proxy_sync::set_managed_in_dir(
            &dir,
            Some(true),
            Some("codex"),
            Some(true),
            None,
            None,
        )
        .unwrap();

        let env = crate::app_proxy_sync::AppProxySyncEnv {
            user_profile: Some(user_profile),
            local_app_data: Some(local_app_data),
            t3code_home: Some(t3code_home),
            extra_t3code_dirs: Vec::new(),
            skip_live_processes: true,
            mock_processes: Some(Vec::new()),
        };

        let synced = crate::app_proxy_sync::sync_apps_in_dir(
            &dir,
            &env,
            17890,
            Some("codex"),
            false,
            &[],
            None,
        );
        let before = synced
            .snapshot
            .apps
            .iter()
            .find(|a| a.app_id == "codex")
            .unwrap();
        assert!(before.rule_configured);
        assert_eq!(before.proxy_sync_state, "synced");
        assert!(!before.traffic_hit);
        assert_eq!(before.verified_hits, 0);

        let conns = vec![ConnectionItem {
            id: "real-codex-conn-1".into(),
            host: "api.openai.com".into(),
            destination_ip: "1.1.1.1".into(),
            destination_port: "443".into(),
            network: "tcp".into(),
            process: "codex.exe".into(),
            process_path: String::new(),
            rule: "PROCESS-NAME".into(),
            rule_payload: "codex.exe".into(),
            chains: vec!["PROXY".into()],
            upload: 12,
            download: 34,
            start: String::new(),
            ..Default::default()
        }];
        let added = record_rule_hits_from_connections_in_dir(&dir, &conns, &state)
            .await
            .unwrap();
        assert_eq!(added, 1);

        let after_snap =
            crate::app_proxy_sync::build_snapshot_in_dir(&dir, &env, 17890, &[], None, None);
        let after = after_snap
            .apps
            .iter()
            .find(|a| a.app_id == "codex")
            .unwrap();
        assert!(after.traffic_hit);
        assert_eq!(after.verified_hits, 1);
    }

    #[test]
    fn load_effective_yaml_for_probe_applies_overrides_and_custom_nodes() {
        let dir = std::env::temp_dir().join(format!("prismline-eff-probe-{}", Uuid::new_v4()));
        fs::create_dir_all(dir.join("profiles")).unwrap();
        let base_yaml = "proxies:\n  - name: base-node\n    type: ss\n    server: 198.51.100.10\n    port: 443\n    cipher: aes-128-gcm\n    password: pass\nproxy-groups:\n  - name: PROXY\n    type: select\n    proxies: [base-node]\n";
        let yaml_path = dir.join("profiles").join("p1.yaml");
        atomic_write_str(&yaml_path, base_yaml).unwrap();
        let store = ProfileStore {
            active_id: Some("p1".to_string()),
            profiles: vec![ProfileMeta {
                id: "p1".to_string(),
                name: "Test".to_string(),
                url: None,
                updated_at: "2026-01-01T00:00:00Z".to_string(),
                proxy_count: 1,
                group_count: 1,
                chained_count: 0,
                rule_count: 0,
                provider_count: 0,
                upload_bytes: Some(0),
                download_bytes: Some(0),
                total_bytes: Some(0),
                expire_ts: None,
                update_interval_hours: Some(0),
                auto_update: false,
                use_proxy: false,
                web_page_url: None,
            }],
        };
        save_profile_store(&dir, &store).unwrap();

        crate::overrides::save_override(
            &dir,
            crate::overrides::OverrideItem {
                id: "ov-probe".to_string(),
                name: "probe-ovr".to_string(),
                kind: crate::overrides::OverrideKind::Yaml,
                scope: crate::overrides::OverrideScope::Global,
                profile_id: None,
                enabled: true,
                order: 1,
                updated_at: String::new(),
                last_error: None,
            },
            "+proxies:\n  - name: ovr-node\n    type: ss\n    server: 198.51.100.20\n    port: 443\n    cipher: aes-128-gcm\n    password: pass\n",
        )
        .unwrap();

        let raw_uri = "ss://YWVzLTEyOC1nY206cGFzcw==@198.51.100.30:8388#custom-probe-node";
        let custom_node = crate::models::CustomProxyNode {
            id: "cn-1".to_string(),
            name: "custom-probe-node".to_string(),
            protocol: "ss".to_string(),
            server: "198.51.100.30".to_string(),
            port: 8388,
            raw_uri: raw_uri.to_string(),
            redacted_uri: "ss://***@198.51.100.30:8388#custom-probe-node".to_string(),
            enabled: true,
            remark: String::new(),
            created_at_ms: 0,
        };
        save_custom_nodes(&dir, &[custom_node]).unwrap();

        let (pid, eff) = load_effective_yaml_for_probe(&dir).unwrap();
        assert_eq!(pid, "p1");
        assert!(eff.contains("base-node"));
        assert!(eff.contains("ovr-node"), "expected override node in effective YAML: {}", eff);
        assert!(eff.contains("custom-probe-node"), "expected custom node in effective YAML: {}", eff);

        let _ = fs::remove_dir_all(&dir);
    }
}
