use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

use tauri::{
    image::Image,
    menu::{CheckMenuItem, IconMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Wry,
};

use crate::commands::{
    activate_profile_in_dir, mutate_overlay_mesh_config_in_dir, mutate_settings_in_dir,
    save_link_aggregation_config_in_dir, save_proxy_pool_in_dir, select_proxy_in_dir,
    start_core_in_dir, stop_core_in_dir, test_group_delay_in_dir, update_profile_by_id_in_dir,
    AppState,
};
use crate::easytier::EASYTIER_CONFIG_SERVER_ID;
use crate::mihomo::{close_all_connections, fetch_proxies};
use crate::models::EngineMode;
use crate::multipath_mux::load_link_aggregation_config;
use crate::overlay_mesh::{discover_easytier_binary, load_overlay_mesh_config};
use crate::proxy_pool::load_proxy_pool;
use crate::startup::append_startup_log;
use crate::storage::{
    app_data_dir, load_app_rules, load_chains, load_group_selections, load_profile_store,
    load_settings, safe_profile_yaml_path,
};
use crate::sysproxy;
use crate::yaml_engine::{
    build_offline_proxies_snapshot, extract_group_order_from_yaml, is_info_only_proxy_group_view,
};

static TRAY_REFRESH_SEQ: AtomicU64 = AtomicU64::new(0);
static TRAY_SNAP_LOCK: Mutex<()> = Mutex::new(());
static QUIT_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

#[derive(Clone)]
enum TrayActionTarget {
    Profile(String),
    Node { group: String, node: String },
    TestGroup(String),
    ToggleEasyTierNetwork(String),
    MuxScheduler(String),
}

pub struct TrayMenuState {
    tray_id: String,
    applied_seq: AtomicU64,
    action_targets: Mutex<HashMap<String, TrayActionTarget>>,
}

pub const MAIN_TRAY_ID: &str = "prismline-main-tray";
const MAX_TRAY_PROFILES: usize = 16;
const MAX_TRAY_GROUPS: usize = 12;
const MAX_TRAY_NODES: usize = 24;

#[derive(Debug, Clone, PartialEq, Eq)]
struct TrayProxyGroup {
    name: String,
    now: String,
    now_delay: Option<i64>,
    nodes: Vec<(String, Option<i64>)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct TrayEasyTierNetwork {
    id: String,
    label: String,
    running: bool,
    auto_start: bool,
}

struct TraySnapshot {
    brand_name: String,
    core_running: bool,
    lightweight_active: bool,
    status_label: String,
    toggle_label: String,
    tooltip: String,
    sysproxy_mode: String,
    tun_checked: bool,
    engine_mode: String,
    floating_widget_checked: bool,
    floating_mode: String,
    tray_config: crate::models::TrayCustomization,
    mode: String,
    profiles: Vec<(String, String, bool)>,
    has_updatable_active_profile: bool,
    proxy_groups: Vec<TrayProxyGroup>,
    easytier_networks: Vec<TrayEasyTierNetwork>,
    et_config_server_configured: bool,
    et_config_server_running: bool,
    et_coexist_enabled: bool,
    tailscale_auto_start: bool,
    mux_enabled: bool,
    mux_running: bool,
    mux_scheduler: String,
    mux_listen_port: u16,
    mux_active_legs: usize,
    mux_total_legs: usize,
    pool_enabled: bool,
    pool_active_count: usize,
    pool_total_count: usize,
    pool_start_port: u16,
    is_isolated_env: bool,
}

struct LiveSnapContext {
    snap: crate::models::ProxiesSnapshot,
    active_id: Option<String>,
    controller_port: u16,
    controller_secret: String,
}

fn escape_menu_mnemonic(label: &str) -> String {
    label.replace('&', "&&")
}

fn format_tray_delay_suffix(delay: Option<i64>) -> String {
    match delay {
        Some(d) if d > 0 => format!(" · {} ms", d),
        Some(0) => " · 超时".to_string(),
        _ => String::new(),
    }
}

fn build_env_command(shell: &str, port: u16) -> String {
    match shell {
        "cmd" => format!(
            "set HTTP_PROXY=http://127.0.0.1:{0} && set HTTPS_PROXY=http://127.0.0.1:{0} && set ALL_PROXY=socks5://127.0.0.1:{0}",
            port
        ),
        "bash" => format!(
            "export http_proxy=http://127.0.0.1:{0} https_proxy=http://127.0.0.1:{0} all_proxy=socks5://127.0.0.1:{0}",
            port
        ),
        _ => format!(
            "$env:HTTP_PROXY=\"http://127.0.0.1:{0}\"; $env:HTTPS_PROXY=\"http://127.0.0.1:{0}\"; $env:ALL_PROXY=\"socks5://127.0.0.1:{0}\"",
            port
        ),
    }
}

fn engine_mode_to_str(mode: &EngineMode) -> &'static str {
    match mode {
        EngineMode::WinDivert => "winDivert",
        EngineMode::OnDemandTun => "onDemandTun",
        EngineMode::RuleInject => "ruleInject",
    }
}

fn mux_scheduler_label(sched: &str) -> &'static str {
    match sched {
        "weighted_rr" => "加权轮询 (Weighted RR)",
        "least_load" => "最小负载 (Least Load)",
        "latency_first" => "低延迟优先 (Latency)",
        _ => "自适应均衡 (Adaptive)",
    }
}

fn resolve_node_delay(
    nodes: &HashMap<String, crate::models::ProxyNodeDetail>,
    target: &str,
) -> Option<i64> {
    let mut cur = target;
    let mut visited = HashSet::new();
    for _ in 0..5 {
        if !visited.insert(cur) {
            break;
        }
        let detail = nodes.get(cur)?;
        if let Some(d) = detail.delay {
            return Some(d);
        }
        if let Some(ref next) = detail.now {
            if !next.is_empty() && next != cur {
                cur = next.as_str();
                continue;
            }
        }
        break;
    }
    None
}

fn summarize_easytier_running(nets: &[TrayEasyTierNetwork], cfg_srv_running: bool) -> (usize, usize) {
    let total = nets.len() + usize::from(cfg_srv_running);
    let running = nets.iter().filter(|n| n.running).count() + usize::from(cfg_srv_running);
    (running, total)
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        crate::LIGHTWEIGHT_MODE_ACTIVE.store(false, Ordering::Release);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_always_on_top(true);
        let _ = w.set_always_on_top(false);
        let _ = w.set_focus();
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Err(err) = crate::recreate_main_window(&handle) {
            append_startup_log(
                &app_data_dir(),
                &format!("recreate_main_window failed: {}", err),
            );
        }
        refresh_tray(&handle);
    });
}

fn notify_tray_error(app: &AppHandle, action: &str, err: &str, focus_window: bool) {
    let base = app_data_dir();
    append_startup_log(&base, &format!("tray action '{}' failed: {}", action, err));
    let _ = app.emit("prismline://tray-error", err.to_string());
    if focus_window {
        show_main_window(app);
    }
}

#[cfg(target_os = "windows")]
fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    use std::ffi::c_void;
    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;
    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd_new_owner: isize) -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(u_format: u32, h_mem: isize) -> isize;
        fn CloseClipboard() -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> isize;
        fn GlobalLock(h_mem: isize) -> *mut c_void;
        fn GlobalUnlock(h_mem: isize) -> i32;
        fn GlobalFree(h_mem: isize) -> isize;
    }

    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes_len = wide
        .len()
        .checked_mul(2)
        .ok_or_else(|| "剪贴板文本过长".to_string())?;
    unsafe {
        if OpenClipboard(0) == 0 {
            return Err("无法打开系统剪贴板".to_string());
        }
        let res = (|| -> Result<(), String> {
            if EmptyClipboard() == 0 {
                return Err("清空剪贴板失败".to_string());
            }
            let hmem = GlobalAlloc(GMEM_MOVEABLE, bytes_len);
            if hmem == 0 {
                return Err("分配剪贴板内存失败".to_string());
            }
            let ptr = GlobalLock(hmem);
            if ptr.is_null() {
                let _ = GlobalFree(hmem);
                return Err("锁定剪贴板内存失败".to_string());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, ptr as *mut u8, bytes_len);
            let _ = GlobalUnlock(hmem);
            if SetClipboardData(CF_UNICODETEXT, hmem) == 0 {
                let _ = GlobalFree(hmem);
                return Err("写入剪贴板失败".to_string());
            }
            Ok(())
        })();
        let _ = CloseClipboard();
        res
    }
}

#[cfg(not(target_os = "windows"))]
fn copy_text_to_clipboard(_text: &str) -> Result<(), String> {
    Err("仅支持 Windows 剪贴板写入".to_string())
}

fn open_tray_subdir(kind: &str) -> Result<(), String> {
    let base = app_data_dir();
    let target = match kind {
        "work" => base.join("work"),
        "bin" => base.join("bin"),
        "logs" => base.join("logs"),
        _ => base.clone(),
    };
    std::fs::create_dir_all(&target).map_err(|e| format!("创建目录失败: {}", e))?;
    if crate::service_ipc::has_reparse_point_in_ancestry(&target) {
        return Err("拒绝打开包含符号链接或重解析点的目录".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer.exe")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("打开目录失败: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = target;
    }
    Ok(())
}

fn pick_dedup_nodes_with_now(
    all: &[String],
    now: &str,
    nodes_map: &HashMap<String, crate::models::ProxyNodeDetail>,
) -> Vec<(String, Option<i64>)> {
    let mut seen = HashSet::new();
    let mut uniq: Vec<String> = Vec::new();
    for n in all {
        if seen.insert(n.clone()) {
            uniq.push(n.clone());
        }
    }
    let mut picked: Vec<String> = uniq.iter().take(MAX_TRAY_NODES).cloned().collect();
    if !now.is_empty() && !picked.iter().any(|x| x == now) && uniq.iter().any(|x| x == now) {
        if picked.len() == MAX_TRAY_NODES {
            picked.pop();
        }
        picked.push(now.to_string());
    }
    picked
        .into_iter()
        .map(|name| {
            let delay = resolve_node_delay(nodes_map, &name);
            (name, delay)
        })
        .collect()
}

fn select_proxy_groups_from_snapshot(
    snap: &crate::models::ProxiesSnapshot,
    mode: &str,
    preferred_order: &[String],
    dashboard_quick_group: &str,
    hidden_groups: &[String],
    saved: &HashMap<String, String>,
) -> Vec<TrayProxyGroup> {
    if mode == "direct" {
        return Vec::new();
    }

    let hidden_set: HashSet<&str> = hidden_groups.iter().map(|s| s.trim()).collect();
    let mut out: Vec<TrayProxyGroup> = Vec::new();
    let mut added: HashSet<String> = HashSet::new();

    let push_global = |out: &mut Vec<TrayProxyGroup>, added: &mut HashSet<String>| {
        if added.contains("GLOBAL") {
            return;
        }
        if let Some(g) = snap.nodes.get("GLOBAL") {
            let now = saved
                .get("GLOBAL")
                .filter(|c| g.all.iter().any(|x| x == *c))
                .cloned()
                .or_else(|| g.now.clone())
                .unwrap_or_else(|| "DIRECT".to_string());
            let now_delay = resolve_node_delay(&snap.nodes, &now);
            let nodes = pick_dedup_nodes_with_now(&g.all, &now, &snap.nodes);
            out.push(TrayProxyGroup {
                name: "GLOBAL".to_string(),
                now,
                now_delay,
                nodes,
            });
            added.insert("GLOBAL".to_string());
        }
    };

    if mode == "global" {
        push_global(&mut out, &mut added);
    }

    let selectors: Vec<&crate::models::ProxyGroupView> = snap
        .groups
        .iter()
        .filter(|g| {
            !g.hidden
                && g.group_type.eq_ignore_ascii_case("Selector")
                && !g.name.eq_ignore_ascii_case("GLOBAL")
                && !hidden_set.contains(g.name.trim())
                && !is_info_only_proxy_group_view(g, &snap.nodes)
        })
        .collect();

    let mut ordered: Vec<&crate::models::ProxyGroupView> = Vec::new();
    let mut seen_sel: HashSet<&str> = HashSet::new();

    let quick_trimmed = dashboard_quick_group.trim();
    if !quick_trimmed.is_empty() {
        if let Some(g) = selectors.iter().copied().find(|g| g.name == quick_trimmed) {
            if seen_sel.insert(g.name.as_str()) {
                ordered.push(g);
            }
        }
    }
    for name in preferred_order {
        if let Some(g) = selectors.iter().copied().find(|g| g.name == *name) {
            if seen_sel.insert(g.name.as_str()) {
                ordered.push(g);
            }
        }
    }
    for g in &selectors {
        if seen_sel.insert(g.name.as_str()) {
            ordered.push(g);
        }
    }

    for g in ordered {
        if out.len() >= MAX_TRAY_GROUPS {
            break;
        }
        let now = saved
            .get(&g.name)
            .filter(|c| g.all.iter().any(|x| x == *c))
            .cloned()
            .unwrap_or_else(|| g.now.clone());
        let now_delay = resolve_node_delay(&snap.nodes, &now);
        let nodes = pick_dedup_nodes_with_now(&g.all, &now, &snap.nodes);
        added.insert(g.name.clone());
        out.push(TrayProxyGroup {
            name: g.name.clone(),
            now,
            now_delay,
            nodes,
        });
    }

    if mode != "global" && out.len() < MAX_TRAY_GROUPS {
        push_global(&mut out, &mut added);
    }

    out
}

fn collect_tray_snapshot_sync(
    app: &AppHandle,
    live_ctx: Option<LiveSnapContext>,
) -> TraySnapshot {
    let base = app_data_dir();
    let settings = load_settings(&base);
    let running = app
        .try_state::<AppState>()
        .map(|s| s.mihomo.status(&base, &settings).running)
        .unwrap_or(false);
    let mode = settings.proxy_mode.trim().to_ascii_lowercase();
    let store = load_profile_store(&base);
    let mut profiles: Vec<(String, String, bool)> = store
        .profiles
        .iter()
        .take(MAX_TRAY_PROFILES)
        .map(|p| {
            let active = store.active_id.as_deref() == Some(p.id.as_str());
            (p.id.clone(), p.name.clone(), active)
        })
        .collect();
    if let Some(active_id) = store.active_id.as_deref() {
        if !profiles.iter().any(|(id, _, _)| id == active_id) {
            if let Some(p) = store.profiles.iter().find(|p| p.id == active_id) {
                if profiles.len() == MAX_TRAY_PROFILES {
                    profiles.pop();
                }
                profiles.push((p.id.clone(), p.name.clone(), true));
            }
        }
    }
    let has_updatable_active_profile = store.active_id.as_deref().is_some_and(|aid| {
        store
            .profiles
            .iter()
            .find(|p| p.id == aid)
            .and_then(|p| p.url.as_deref())
            .is_some_and(|u| !u.trim().is_empty())
    });

    let valid_live = live_ctx.filter(|ctx| {
        running
            && store.active_id == ctx.active_id
            && settings.controller_port == ctx.controller_port
            && settings.controller_secret == ctx.controller_secret
    });

    let proxy_groups = if mode == "direct" {
        Vec::new()
    } else if let Some(ref ctx) = valid_live {
        let empty = HashMap::new();
        select_proxy_groups_from_snapshot(
            &ctx.snap,
            &mode,
            &settings.advanced.proxy_group_order,
            &settings.advanced.dashboard_quick_group,
            &settings.advanced.hidden_proxy_groups,
            &empty,
        )
    } else {
        let saved = load_group_selections(&base);
        store
            .active_id
            .as_deref()
            .and_then(|aid| safe_profile_yaml_path(&base, aid).ok())
            .and_then(|path| std::fs::read_to_string(path).ok())
            .and_then(|raw| {
                let chains = load_chains(&base);
                let rules = load_app_rules(&base);
                build_offline_proxies_snapshot(&raw, &settings, &chains, &rules).ok()
            })
            .map(|snap| {
                select_proxy_groups_from_snapshot(
                    &snap,
                    &mode,
                    &settings.advanced.proxy_group_order,
                    &settings.advanced.dashboard_quick_group,
                    &settings.advanced.hidden_proxy_groups,
                    &saved,
                )
            })
            .unwrap_or_default()
    };

    let overlay_cfg = load_overlay_mesh_config(&base);
    let et_running_ids: HashSet<String> = app
        .try_state::<AppState>()
        .map(|s| {
            s.overlay_mesh
                .easytier_runtime
                .running_instance_ids()
                .into_iter()
                .collect()
        })
        .unwrap_or_default();
    let easytier_networks: Vec<TrayEasyTierNetwork> = overlay_cfg
        .easytier_networks
        .iter()
        .map(|n| {
            let label = if !n.instance_name.trim().is_empty() {
                n.instance_name.trim().to_string()
            } else if !n.network_name.trim().is_empty() {
                n.network_name.trim().to_string()
            } else {
                n.id.clone()
            };
            TrayEasyTierNetwork {
                id: n.id.clone(),
                label,
                running: et_running_ids.contains(&n.id),
                auto_start: n.auto_start,
            }
        })
        .collect();
    let et_config_server_configured = !overlay_cfg.easytier_config_server.trim().is_empty();
    let et_config_server_running = et_running_ids.contains(EASYTIER_CONFIG_SERVER_ID);
    let et_coexist_enabled = overlay_cfg.effective_easytier_coexist_enabled();

    let mux_cfg = load_link_aggregation_config(&base);
    let (mux_running, mux_active_port, mux_active_legs) = app
        .try_state::<AppState>()
        .map(|s| s.multipath_mux.runtime_summary())
        .unwrap_or((false, None, 0));
    let mux_total_legs = mux_cfg.legs.len();

    let pool_cfg = load_proxy_pool(&base);
    let pool_total_count = pool_cfg.entries.len();
    let pool_active_count = pool_cfg.entries.iter().filter(|e| e.enabled).count();

    let brand = settings.effective_brand_name();
    let live_metrics = app
        .try_state::<AppState>()
        .and_then(|s| s.live_tray_metrics.read().ok().map(|g| g.clone()))
        .unwrap_or_default();
    let mut tt_parts: Vec<String> = Vec::new();
    for field in &settings.tray_config.tooltip_fields {
        match field.as_str() {
            "status" => tt_parts.push(if running {
                format!("{} · 运行中 (:{})", brand, settings.mixed_port)
            } else {
                format!("{} · 已停止", brand)
            }),
            "speed" => tt_parts.push(format!(
                "↑ {}/s  ↓ {}/s",
                crate::tray_status_icon::format_compact_rate(live_metrics.up_bps),
                crate::tray_status_icon::format_compact_rate(live_metrics.down_bps)
            )),
            "node" if !live_metrics.active_node.is_empty() => tt_parts.push(format!(
                "节点: {}",
                crate::flag_raster::strip_regional_indicator_emojis(&live_metrics.active_node)
            )),
            "delay" => {
                if let Some(d) = live_metrics.active_delay_ms {
                    tt_parts.push(if d > 0 {
                        format!("延迟: {}ms", d)
                    } else {
                        "延迟: 超时".to_string()
                    });
                }
            }
            "connections" => tt_parts.push(format!("连接: {}", live_metrics.active_connections)),
            "mesh" if live_metrics.mesh_peers_online > 0 => {
                tt_parts.push(format!("组网在线: {}", live_metrics.mesh_peers_online))
            }
            _ => {}
        }
    }
    let tooltip = if tt_parts.is_empty() {
        format!("{} · {}", brand, if running { "运行中" } else { "已停止" })
    } else {
        tt_parts.join("\n")
    };

    TraySnapshot {
        brand_name: brand,
        core_running: running,
        lightweight_active: crate::LIGHTWEIGHT_MODE_ACTIVE.load(Ordering::Acquire),
        status_label: if running {
            format!("内核运行中 · Mixed :{}", settings.mixed_port)
        } else {
            "内核已停止 · 待命".to_string()
        },
        toggle_label: if running {
            "停止 Mihomo 内核".to_string()
        } else {
            "启动 Mihomo 内核".to_string()
        },
        tooltip,
        sysproxy_mode: settings.effective_system_proxy_mode().to_string(),
        tun_checked: settings.tun_enabled,
        engine_mode: engine_mode_to_str(&settings.engine_mode).to_string(),
        floating_widget_checked: settings.floating_widget_enabled,
        floating_mode: settings.floating_widget_config.mode.clone(),
        tray_config: settings.tray_config.clone(),
        mode,
        profiles,
        has_updatable_active_profile,
        proxy_groups,
        easytier_networks,
        et_config_server_configured,
        et_config_server_running,
        et_coexist_enabled,
        tailscale_auto_start: overlay_cfg.tailscale_auto_start,
        mux_enabled: mux_cfg.enabled,
        mux_running,
        mux_scheduler: mux_cfg.scheduler,
        mux_listen_port: mux_active_port.unwrap_or(mux_cfg.listen_port),
        mux_active_legs,
        mux_total_legs,
        pool_enabled: pool_cfg.enabled,
        pool_active_count,
        pool_total_count,
        pool_start_port: pool_cfg.start_port,
        is_isolated_env: crate::storage::is_isolated_data_dir(&base),
    }
}

fn build_group_submenu<M: tauri::Manager<Wry>>(
    manager: &M,
    grp: &TrayProxyGroup,
    g_idx: usize,
    gen_seq: u64,
    targets: &mut HashMap<String, TrayActionTarget>,
) -> tauri::Result<Submenu<Wry>> {
    let g_codes = crate::flag_raster::extract_country_codes(&grp.name);
    let g_clean = crate::flag_raster::strip_regional_indicator_emojis(&grp.name);
    let g_icon = if g_codes.is_empty() {
        None
    } else {
        Some(Image::new_owned(
            crate::flag_raster::render_flag_rgba_16x16(&g_codes, false),
            16,
            16,
        ))
    };
    let g_title = format!(
        "{}{}",
        escape_menu_mnemonic(&g_clean),
        format_tray_delay_suffix(grp.now_delay)
    );
    let sub = Submenu::with_id_and_icon(
        manager,
        format!("submenu_grp_g{}_{}", gen_seq, g_idx),
        g_title,
        true,
        g_icon,
    )?;

    let retest_id = format!("tray_g{}_tg_{}", gen_seq, g_idx);
    targets.insert(retest_id.clone(), TrayActionTarget::TestGroup(grp.name.clone()));
    let retest_item = MenuItem::with_id(manager, retest_id, "重新测试延迟", true, None::<&str>)?;
    sub.append(&retest_item)?;
    sub.append(&PredefinedMenuItem::separator(manager)?)?;

    if grp.nodes.is_empty() {
        let empty = MenuItem::with_id(
            manager,
            format!("nodes_empty_g{}_{}", gen_seq, g_idx),
            "暂无可切换节点",
            false,
            None::<&str>,
        )?;
        sub.append(&empty)?;
    } else {
        for (n_idx, (node_name, node_delay)) in grp.nodes.iter().enumerate() {
            let item_id = format!("tray_g{}_g{}_n{}", gen_seq, g_idx, n_idx);
            targets.insert(
                item_id.clone(),
                TrayActionTarget::Node {
                    group: grp.name.clone(),
                    node: node_name.clone(),
                },
            );
            let is_selected = node_name == &grp.now;
            let codes = crate::flag_raster::extract_country_codes(node_name);
            let clean_name = crate::flag_raster::strip_regional_indicator_emojis(node_name);
            let delay_txt = format_tray_delay_suffix(*node_delay);
            let display = if is_selected {
                format!("● {}{}", escape_menu_mnemonic(&clean_name), delay_txt)
            } else {
                format!("{}{}", escape_menu_mnemonic(&clean_name), delay_txt)
            };
            let icon = Some(Image::new_owned(
                crate::flag_raster::render_flag_rgba_16x16(&codes, is_selected),
                16,
                16,
            ));
            let item = IconMenuItem::with_id(manager, item_id, display, true, icon, None::<&str>)?;
            sub.append(&item)?;
        }
    }
    Ok(sub)
}

fn build_tray_menu<M: tauri::Manager<Wry>>(
    manager: &M,
    snap: &TraySnapshot,
    gen_seq: u64,
) -> tauri::Result<(Menu<Wry>, HashMap<String, TrayActionTarget>)> {
    let mut targets = HashMap::new();
    let tc = &snap.tray_config;

    let show_label = if snap.lightweight_active {
        "恢复主窗口（轻量模式）"
    } else {
        "显示窗口"
    };
    let show_item = MenuItem::with_id(manager, "show", show_label, true, None::<&str>)?;

    let floating_submenu = {
        let sub = Submenu::with_id(manager, "submenu_floating", "悬浮流量状态窗", true)?;
        let toggle_fw = CheckMenuItem::with_id(
            manager,
            "toggle_floating_widget",
            "显示悬浮窗",
            true,
            snap.floating_widget_checked,
            None::<&str>,
        )?;
        let fw_compact = CheckMenuItem::with_id(
            manager,
            "floating_mode_compact",
            "简洁模式",
            true,
            snap.floating_mode != "full",
            None::<&str>,
        )?;
        let fw_full = CheckMenuItem::with_id(
            manager,
            "floating_mode_full",
            "完整模式",
            true,
            snap.floating_mode == "full",
            None::<&str>,
        )?;
        let fw_reset =
            MenuItem::with_id(manager, "floating_reset_pos", "重置悬浮窗位置", true, None::<&str>)?;
        sub.append(&toggle_fw)?;
        sub.append(&PredefinedMenuItem::separator(manager)?)?;
        sub.append(&fw_compact)?;
        sub.append(&fw_full)?;
        sub.append(&PredefinedMenuItem::separator(manager)?)?;
        sub.append(&fw_reset)?;
        sub
    };

    let status_item = MenuItem::with_id(manager, "status", &snap.status_label, false, None::<&str>)?;
    let core_submenu = {
        let sub = Submenu::with_id(manager, "submenu_core", "内核控制", true)?;
        let toggle_core_item =
            MenuItem::with_id(manager, "toggle_core", &snap.toggle_label, true, None::<&str>)?;
        let restart_core_item =
            MenuItem::with_id(manager, "restart_core", "重启 Mihomo 内核", snap.core_running, None::<&str>)?;
        let close_conns_item = MenuItem::with_id(
            manager,
            "close_all_conns",
            "关闭全部活跃连接",
            snap.core_running,
            None::<&str>,
        )?;
        sub.append(&toggle_core_item)?;
        sub.append(&restart_core_item)?;
        sub.append(&PredefinedMenuItem::separator(manager)?)?;
        sub.append(&close_conns_item)?;
        sub
    };

    let sysproxy_submenu = {
        let label = match snap.sysproxy_mode.as_str() {
            "pac" => "系统代理：PAC 自动",
            "manual" => "系统代理：手动",
            _ => "系统代理：关闭",
        };
        let sub = Submenu::with_id(manager, "submenu_sysproxy", label, true)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "sysproxy_off",
            "关闭系统代理",
            true,
            snap.sysproxy_mode == "off",
            None::<&str>,
        )?)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "sysproxy_manual",
            "手动系统代理",
            true,
            snap.sysproxy_mode == "manual",
            None::<&str>,
        )?)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "sysproxy_pac",
            "PAC 自动代理",
            true,
            snap.sysproxy_mode == "pac",
            None::<&str>,
        )?)?;
        sub
    };
    let tun_item = CheckMenuItem::with_id(
        manager,
        "toggle_tun",
        "虚拟网卡 (TUN)",
        true,
        snap.tun_checked,
        None::<&str>,
    )?;
    let engine_submenu = {
        let eng_name = match snap.engine_mode.as_str() {
            "winDivert" => "WinDivert 旁路",
            "onDemandTun" => "按需 TUN",
            _ => "RuleInject",
        };
        let sub = Submenu::with_id(
            manager,
            "submenu_engine",
            format!("分流引擎 ({})", eng_name),
            true,
        )?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "engine_rule_inject",
            "RuleInject 规则注入",
            true,
            snap.engine_mode == "ruleInject",
            None::<&str>,
        )?)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "engine_on_demand_tun",
            "按需 TUN (OnDemandTun)",
            true,
            snap.engine_mode == "onDemandTun",
            None::<&str>,
        )?)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "engine_windivert",
            "WinDivert 进程劫持",
            true,
            snap.engine_mode == "winDivert",
            None::<&str>,
        )?)?;
        sub
    };
    let mode_submenu = {
        let mode_label = match snap.mode.as_str() {
            "global" => "全局",
            "direct" => "直连",
            _ => "规则",
        };
        let sub = Submenu::with_id(
            manager,
            "submenu_mode",
            format!("出站模式 ({})", mode_label),
            true,
        )?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "mode_rule",
            "规则模式 (Rule)",
            true,
            snap.mode == "rule",
            None::<&str>,
        )?)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "mode_global",
            "全局模式 (Global)",
            true,
            snap.mode == "global",
            None::<&str>,
        )?)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "mode_direct",
            "直连模式 (Direct)",
            true,
            snap.mode == "direct",
            None::<&str>,
        )?)?;
        sub
    };

    let profile_submenu = {
        let sub = Submenu::with_id(manager, "submenu_profiles", "订阅配置", true)?;
        if snap.profiles.is_empty() {
            sub.append(&MenuItem::with_id(
                manager,
                "profiles_empty",
                "暂无订阅配置",
                false,
                None::<&str>,
            )?)?;
        } else {
            for (idx, (id, name, active)) in snap.profiles.iter().enumerate() {
                let item_id = format!("tray_g{}_p_{}", gen_seq, idx);
                targets.insert(item_id.clone(), TrayActionTarget::Profile(id.clone()));
                sub.append(&CheckMenuItem::with_id(
                    manager,
                    item_id,
                    escape_menu_mnemonic(name),
                    true,
                    *active,
                    None::<&str>,
                )?)?;
            }
        }
        sub.append(&PredefinedMenuItem::separator(manager)?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "update_active_profile",
            "更新当前订阅",
            snap.has_updatable_active_profile,
            None::<&str>,
        )?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "tray_open_profiles",
            "打开订阅页面",
            true,
            None::<&str>,
        )?)?;
        sub
    };

    let overlay_submenu = {
        let (et_run_cnt, et_total_cnt) =
            summarize_easytier_running(&snap.easytier_networks, snap.et_config_server_running);
        let title = if et_run_cnt > 0 {
            format!("异地组网 · {}/{} 运行中", et_run_cnt, et_total_cnt)
        } else if !snap.easytier_networks.is_empty() || snap.et_config_server_configured {
            "异地组网 · 未运行".to_string()
        } else {
            "异地组网".to_string()
        };
        let sub = Submenu::with_id(manager, "submenu_overlay_mesh", title, true)?;
        if snap.easytier_networks.is_empty() && !snap.et_config_server_configured {
            sub.append(&MenuItem::with_id(
                manager,
                "et_empty",
                "尚未配置 EasyTier 网络",
                false,
                None::<&str>,
            )?)?;
        } else {
            for (idx, net) in snap.easytier_networks.iter().enumerate() {
                let item_id = format!("tray_g{}_et_{}", gen_seq, idx);
                targets.insert(
                    item_id.clone(),
                    TrayActionTarget::ToggleEasyTierNetwork(net.id.clone()),
                );
                let state_txt = if net.running { "运行中" } else { "已停止" };
                sub.append(&CheckMenuItem::with_id(
                    manager,
                    item_id,
                    format!("{} · {}", escape_menu_mnemonic(&net.label), state_txt),
                    true,
                    net.running,
                    None::<&str>,
                )?)?;
            }
            if snap.et_config_server_configured {
                let state_txt = if snap.et_config_server_running {
                    "运行中"
                } else {
                    "已停止"
                };
                sub.append(&CheckMenuItem::with_id(
                    manager,
                    "tray_et_cfg_srv_toggle",
                    format!("配置服务器模式 · {}", state_txt),
                    true,
                    snap.et_config_server_running,
                    None::<&str>,
                )?)?;
            }
        }
        sub.append(&PredefinedMenuItem::separator(manager)?)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "tray_et_coexist",
            "EasyTier 规则共存直连",
            true,
            snap.et_coexist_enabled,
            None::<&str>,
        )?)?;
        if snap.tailscale_auto_start {
            sub.append(&MenuItem::with_id(
                manager,
                "tray_tailscale_hint",
                "Tailscale · 随启动启用",
                false,
                None::<&str>,
            )?)?;
        }
        sub.append(&MenuItem::with_id(
            manager,
            "tray_open_overlay",
            "打开异地组网面板",
            true,
            None::<&str>,
        )?)?;
        sub
    };

    let mux_submenu = {
        let title = if snap.mux_running {
            format!(
                "链路聚合 · 运行中 ({}/{})",
                snap.mux_active_legs, snap.mux_total_legs
            )
        } else if snap.mux_enabled {
            format!("链路聚合 · 待命 (:{})", snap.mux_listen_port)
        } else {
            "链路聚合 · 已关闭".to_string()
        };
        let sub = Submenu::with_id(manager, "submenu_link_agg", title, true)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "tray_mux_toggle",
            "启用多路径链路聚合",
            true,
            snap.mux_enabled,
            None::<&str>,
        )?)?;
        sub.append(&PredefinedMenuItem::separator(manager)?)?;
        for (s_idx, sched_key) in ["adaptive_balanced", "weighted_rr", "least_load", "latency_first"]
            .iter()
            .enumerate()
        {
            let item_id = format!("tray_g{}_ms_{}", gen_seq, s_idx);
            targets.insert(
                item_id.clone(),
                TrayActionTarget::MuxScheduler((*sched_key).to_string()),
            );
            sub.append(&CheckMenuItem::with_id(
                manager,
                item_id,
                mux_scheduler_label(sched_key),
                true,
                snap.mux_scheduler == *sched_key,
                None::<&str>,
            )?)?;
        }
        sub.append(&PredefinedMenuItem::separator(manager)?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "tray_open_link_agg",
            "打开链路聚合面板",
            true,
            None::<&str>,
        )?)?;
        sub
    };

    let pool_submenu = {
        let title = if snap.pool_enabled {
            format!(
                "多端口代理池 · {} 端口 (:{}+)",
                snap.pool_active_count, snap.pool_start_port
            )
        } else if snap.pool_total_count > 0 {
            format!("多端口代理池 · 已关闭 ({})", snap.pool_total_count)
        } else {
            "多端口代理池 · 已关闭".to_string()
        };
        let sub = Submenu::with_id(manager, "submenu_proxy_pool", title, true)?;
        sub.append(&CheckMenuItem::with_id(
            manager,
            "tray_pool_toggle",
            "启用多端口代理池",
            true,
            snap.pool_enabled,
            None::<&str>,
        )?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "tray_open_proxy_pool",
            "打开代理池面板",
            true,
            None::<&str>,
        )?)?;
        sub
    };

    let open_dir_submenu = {
        let sub = Submenu::with_id(manager, "submenu_open_dir", "打开目录", true)?;
        sub.append(&MenuItem::with_id(
            manager,
            "open_dir_data",
            "应用数据目录",
            true,
            None::<&str>,
        )?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "open_dir_work",
            "工作目录 (work)",
            true,
            None::<&str>,
        )?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "open_dir_bin",
            "内核目录 (bin)",
            true,
            None::<&str>,
        )?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "open_dir_logs",
            "日志目录 (logs)",
            true,
            None::<&str>,
        )?)?;
        sub
    };

    let copy_env_submenu = {
        let sub = Submenu::with_id(manager, "submenu_copy_env", "复制环境变量", true)?;
        sub.append(&MenuItem::with_id(
            manager,
            "copy_env_ps",
            "PowerShell ($env:HTTP_PROXY)",
            true,
            None::<&str>,
        )?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "copy_env_cmd",
            "CMD (set HTTP_PROXY)",
            true,
            None::<&str>,
        )?)?;
        sub.append(&MenuItem::with_id(
            manager,
            "copy_env_bash",
            "Bash / Git Bash (export http_proxy)",
            true,
            None::<&str>,
        )?)?;
        sub
    };

    let lightweight_item = MenuItem::with_id(
        manager,
        "lightweight_mode",
        "轻量模式（释放窗口内存）",
        !snap.lightweight_active,
        None::<&str>,
    )?;
    let keep_core_quit_item =
        MenuItem::with_id(manager, "quit_keep_core", "保留内核退出", true, None::<&str>)?;
    let restart_app_item = MenuItem::with_id(
        manager,
        "restart_app",
        "重启应用",
        !snap.is_isolated_env,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(
        manager,
        "quit",
        format!("退出 {}", escape_menu_mnemonic(&snap.brand_name)),
        true,
        None::<&str>,
    )?;

    // Assemble menu cleanly
    let menu = Menu::new(manager)?;
    menu.append(&show_item)?;
    if tc.show_floating_item {
        menu.append(&floating_submenu)?;
    }
    menu.append(&PredefinedMenuItem::separator(manager)?)?;
    menu.append(&status_item)?;
    menu.append(&core_submenu)?;
    menu.append(&PredefinedMenuItem::separator(manager)?)?;
    menu.append(&sysproxy_submenu)?;
    menu.append(&tun_item)?;
    menu.append(&engine_submenu)?;
    if tc.show_mode_items {
        menu.append(&mode_submenu)?;
    }

    if tc.show_group_submenu {
        menu.append(&PredefinedMenuItem::separator(manager)?)?;
        if snap.mode == "direct" {
            menu.append(&MenuItem::with_id(
                manager,
                "nodes_direct_hint",
                "策略组（直连模式已绕过）",
                false,
                None::<&str>,
            )?)?;
        } else if snap.proxy_groups.is_empty() {
            menu.append(&MenuItem::with_id(
                manager,
                "nodes_empty_root",
                "策略组与节点（暂无可用组）",
                false,
                None::<&str>,
            )?)?;
        } else if tc.proxy_groups_mode == "nested" {
            let parent = Submenu::with_id(manager, "submenu_all_groups", "策略组与节点", true)?;
            for (g_idx, grp) in snap.proxy_groups.iter().enumerate() {
                let g_sub = build_group_submenu(manager, grp, g_idx, gen_seq, &mut targets)?;
                parent.append(&g_sub)?;
            }
            menu.append(&parent)?;
        } else {
            for (g_idx, grp) in snap.proxy_groups.iter().enumerate() {
                let g_sub = build_group_submenu(manager, grp, g_idx, gen_seq, &mut targets)?;
                menu.append(&g_sub)?;
            }
        }
    }

    if tc.show_profile_submenu {
        menu.append(&PredefinedMenuItem::separator(manager)?)?;
        menu.append(&profile_submenu)?;
    }

    if tc.show_overlay_item || tc.show_link_agg_item || tc.show_proxy_pool_item {
        menu.append(&PredefinedMenuItem::separator(manager)?)?;
        if tc.show_overlay_item {
            menu.append(&overlay_submenu)?;
        }
        if tc.show_link_agg_item {
            menu.append(&mux_submenu)?;
        }
        if tc.show_proxy_pool_item {
            menu.append(&pool_submenu)?;
        }
    }

    if tc.show_open_dir_item {
        menu.append(&PredefinedMenuItem::separator(manager)?)?;
        menu.append(&open_dir_submenu)?;
        menu.append(&copy_env_submenu)?;
    }

    menu.append(&PredefinedMenuItem::separator(manager)?)?;
    menu.append(&lightweight_item)?;
    menu.append(&keep_core_quit_item)?;
    menu.append(&restart_app_item)?;
    menu.append(&quit_item)?;
    Ok((menu, targets))
}

pub fn refresh_tray(app: &AppHandle) {
    if app.try_state::<TrayMenuState>().is_none() {
        return;
    }
    let seq = TRAY_REFRESH_SEQ.fetch_add(1, Ordering::AcqRel) + 1;
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let handle_pre = handle.clone();
        let pre = tauri::async_runtime::spawn_blocking(move || {
            let base = app_data_dir();
            let settings = load_settings(&base);
            let store = load_profile_store(&base);
            let running = handle_pre
                .try_state::<AppState>()
                .map(|s| s.mihomo.status(&base, &settings).running)
                .unwrap_or(false);
            (base, settings, store.active_id, running)
        })
        .await;
        let Ok((base_for_fetch, settings, pre_active_id, pre_running)) = pre else {
            return;
        };
        if seq < TRAY_REFRESH_SEQ.load(Ordering::Acquire) {
            return;
        }

        let live_ctx = if pre_running {
            let client = handle
                .try_state::<AppState>()
                .map(|s| s.mihomo.http_client.clone());
            if let Some(http_client) = client {
                let preferred_order = if !settings.advanced.proxy_group_order.is_empty() {
                    settings.advanced.proxy_group_order.clone()
                } else {
                    let rt_path = crate::storage::runtime_config_path(&base_for_fetch);
                    tokio::task::spawn_blocking(move || {
                        std::fs::read_to_string(rt_path)
                            .ok()
                            .as_deref()
                            .map(extract_group_order_from_yaml)
                            .unwrap_or_default()
                    })
                    .await
                    .unwrap_or_default()
                };
                fetch_proxies(&http_client, &settings, &preferred_order)
                    .await
                    .ok()
                    .map(|snap| LiveSnapContext {
                        snap,
                        active_id: pre_active_id,
                        controller_port: settings.controller_port,
                        controller_secret: settings.controller_secret.clone(),
                    })
            } else {
                None
            }
        } else {
            None
        };
        if seq < TRAY_REFRESH_SEQ.load(Ordering::Acquire) {
            return;
        }

        let handle_for_snap = handle.clone();
        let res = tauri::async_runtime::spawn_blocking(move || {
            let _guard = TRAY_SNAP_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            if seq < TRAY_REFRESH_SEQ.load(Ordering::Acquire) {
                return None;
            }
            Some(collect_tray_snapshot_sync(&handle_for_snap, live_ctx))
        })
        .await;
        let Ok(Some(snap)) = res else {
            return;
        };
        let app_for_ui = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let Some(tray_state) = app_for_ui.try_state::<TrayMenuState>() else {
                return;
            };
            let prev_seq = tray_state.applied_seq.load(Ordering::Acquire);
            if seq <= prev_seq {
                return;
            }
            tray_state.applied_seq.store(seq, Ordering::Release);
            if let Some(tray) = app_for_ui.tray_by_id(&tray_state.tray_id) {
                match build_tray_menu(&app_for_ui, &snap, seq) {
                    Ok((menu, targets)) => match tray.set_menu(Some(menu)) {
                        Ok(()) => {
                            if let Ok(mut guard) = tray_state.action_targets.lock() {
                                *guard = targets;
                            }
                        }
                        Err(e) => {
                            append_startup_log(
                                &app_data_dir(),
                                &format!("tray set_menu failed: {}", e),
                            );
                        }
                    },
                    Err(e) => {
                        append_startup_log(
                            &app_data_dir(),
                            &format!("build_tray_menu failed: {}", e),
                        );
                    }
                }
                let _ = tray.set_tooltip(Some(&snap.tooltip));
            }
        });
    });
}

fn spawn_tray_settings_mutation<F>(app: AppHandle, reason: &'static str, mutate: F)
where
    F: FnOnce(&mut crate::models::AppSettings) + Send + 'static,
{
    tauri::async_runtime::spawn(async move {
        let base = app_data_dir();
        let state = app.state::<AppState>();
        if let Err(err) = mutate_settings_in_dir(&base, &state, mutate).await {
            notify_tray_error(&app, reason, &err, true);
        }
        refresh_tray(&app);
        let _ = app.emit("prismline://state-changed", reason);
    });
}

fn perform_graceful_exit(app: &AppHandle, keep_core: bool) {
    if QUIT_IN_PROGRESS.swap(true, Ordering::AcqRel) {
        return;
    }
    crate::KEEP_CORE_ON_EXIT.store(keep_core, Ordering::Release);
    crate::LIGHTWEIGHT_MODE_ACTIVE.store(false, Ordering::Release);
    app.state::<AppState>().hotkeys.stop();
    if let Some(fw) = app.get_webview_window(crate::FLOATING_WIDGET_LABEL) {
        let _ = fw.destroy();
    }
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let base = app_data_dir();
        let s = load_settings(&base);
        let state = handle.state::<AppState>();
        state.pac_server.stop();
        let _ = state.traffic_stats.flush_if_dirty();
        state
            .overlay_mesh
            .easytier_runtime
            .flush_history_if_due(&base, true);
        state.multipath_mux.stop();
        state.rate_limiter.stop_all();
        state.probe_worker.stop();
        if keep_core {
            let disarmed = crate::startup::disarm_kill_on_close_job();
            append_startup_log(
                &base,
                &format!(
                    "tray keep-core exit: disarm_kill_on_close_job={}",
                    disarmed
                ),
            );
            state.overlay_mesh.detach_all_for_keep_alive();
            state.mihomo.detach_for_keep_alive();
        } else {
            let _ = sysproxy::reconcile_system_proxy_if_live_app_dir(&base, &s, false);
            state.overlay_mesh.stop();
            let _ = state.mihomo.stop();
        }
        handle.exit(0);
    });
}

pub fn setup_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let snap = collect_tray_snapshot_sync(app.handle(), None);
    let (menu, targets) = build_tray_menu(app, &snap, 0)?;

    app.manage(TrayMenuState {
        tray_id: MAIN_TRAY_ID.to_string(),
        applied_seq: AtomicU64::new(0),
        action_targets: Mutex::new(targets),
    });

    let tray_icon = app
        .default_window_icon()
        .cloned()
        .unwrap_or_else(|| tauri::include_image!("icons/icon.png"));

    let _tray = TrayIconBuilder::with_id(MAIN_TRAY_ID)
        .icon(tray_icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip(&snap.tooltip)
        .on_menu_event(|app, event| {
            let id = event.id.as_ref();
            let resolved_target = app
                .try_state::<TrayMenuState>()
                .and_then(|st| st.action_targets.lock().ok().and_then(|m| m.get(id).cloned()));

            if let Some(target) = resolved_target {
                let handle = app.clone();
                match target {
                    TrayActionTarget::Profile(profile_id) => {
                        tauri::async_runtime::spawn(async move {
                            let base = app_data_dir();
                            let state = handle.state::<AppState>();
                            if let Err(err) =
                                activate_profile_in_dir(&base, &profile_id, &state).await
                            {
                                notify_tray_error(&handle, "switch-profile", &err, true);
                            }
                            refresh_tray(&handle);
                            let _ = handle.emit("prismline://state-changed", "tray-profile");
                        });
                    }
                    TrayActionTarget::Node { group, node } => {
                        tauri::async_runtime::spawn(async move {
                            let base = app_data_dir();
                            let state = handle.state::<AppState>();
                            if let Err(err) =
                                select_proxy_in_dir(&base, &group, &node, &state).await
                            {
                                notify_tray_error(&handle, "switch-node", &err, true);
                            }
                            refresh_tray(&handle);
                            let _ = handle.emit("prismline://state-changed", "tray-node");
                        });
                    }
                    TrayActionTarget::TestGroup(group) => {
                        tauri::async_runtime::spawn(async move {
                            let base = app_data_dir();
                            let state = handle.state::<AppState>();
                            if let Err(err) = test_group_delay_in_dir(&base, &group, &state).await {
                                notify_tray_error(&handle, "test-group-delay", &err, false);
                            }
                            refresh_tray(&handle);
                            let _ = handle.emit("prismline://state-changed", "tray-delay");
                        });
                    }
                    TrayActionTarget::ToggleEasyTierNetwork(net_id) => {
                        tauri::async_runtime::spawn(async move {
                            let base = app_data_dir();
                            let cfg = load_overlay_mesh_config(&base);
                            let state = handle.state::<AppState>();
                            let res = if state
                                .overlay_mesh
                                .easytier_runtime
                                .is_instance_running(&net_id)
                            {
                                state
                                    .overlay_mesh
                                    .easytier_runtime
                                    .stop_instance(&net_id)
                                    .await
                            } else if let Some(profile) =
                                cfg.easytier_networks.iter().find(|n| n.id == net_id).cloned()
                            {
                                if let Some(bin) =
                                    discover_easytier_binary(&base, &cfg.easytier_binary_path)
                                {
                                    state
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
                                        .map(|_| ())
                                } else {
                                    Err("未检测到 easytier-core.exe，请先在异地组网页面下载内核".to_string())
                                }
                            } else {
                                Err("找不到目标 EasyTier 网络配置".to_string())
                            };
                            if let Err(err) = res {
                                notify_tray_error(&handle, "tray-easytier-net", &err, true);
                            }
                            refresh_tray(&handle);
                            let _ = handle.emit("prismline://state-changed", "tray-easytier");
                        });
                    }
                    TrayActionTarget::MuxScheduler(sched) => {
                        tauri::async_runtime::spawn(async move {
                            let base = app_data_dir();
                            let state = handle.state::<AppState>();
                            let mut cfg = load_link_aggregation_config(&base);
                            cfg.scheduler = sched;
                            if let Err(err) =
                                save_link_aggregation_config_in_dir(&base, cfg, &state).await
                            {
                                notify_tray_error(&handle, "tray-mux-scheduler", &err, false);
                            }
                            refresh_tray(&handle);
                            let _ = handle.emit("prismline://state-changed", "tray-link-agg");
                        });
                    }
                }
                return;
            }

            match id {
                "show" => show_main_window(app),
                "toggle_core" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let s = load_settings(&base);
                        let state = handle.state::<AppState>();
                        let running = state.mihomo.status(&base, &s).running;
                        let res = if running {
                            stop_core_in_dir(&base, &state).await
                        } else {
                            start_core_in_dir(&base, &state).await
                        };
                        if let Err(err) = res {
                            notify_tray_error(&handle, "toggle_core", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-core");
                    });
                }
                "restart_core" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        let _ = stop_core_in_dir(&base, &state).await;
                        if let Err(err) = start_core_in_dir(&base, &state).await {
                            notify_tray_error(&handle, "restart_core", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-core-restart");
                    });
                }
                "close_all_conns" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let s = load_settings(&base);
                        let state = handle.state::<AppState>();
                        if let Err(err) = close_all_connections(&state.mihomo.http_client, &s).await
                        {
                            notify_tray_error(&handle, "close_all_conns", &err, false);
                        }
                        let _ = handle.emit("prismline://state-changed", "tray-connections-cleared");
                    });
                }
                "sysproxy_off" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-sysproxy", |s| {
                        s.system_proxy_enabled = false;
                        s.system_proxy_mode = "off".to_string();
                    });
                }
                "sysproxy_manual" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-sysproxy", |s| {
                        s.system_proxy_enabled = true;
                        s.system_proxy_mode = "manual".to_string();
                    });
                }
                "sysproxy_pac" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-sysproxy", |s| {
                        s.system_proxy_enabled = true;
                        s.system_proxy_mode = "pac".to_string();
                    });
                }
                "toggle_tun" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-tun", |s| {
                        s.tun_enabled = !s.tun_enabled;
                    });
                }
                "engine_rule_inject" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-engine", |s| {
                        s.engine_mode = EngineMode::RuleInject;
                    });
                }
                "engine_on_demand_tun" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-engine", |s| {
                        s.engine_mode = EngineMode::OnDemandTun;
                    });
                }
                "engine_windivert" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-engine", |s| {
                        s.engine_mode = EngineMode::WinDivert;
                    });
                }
                "mode_rule" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-mode", |s| {
                        s.proxy_mode = "rule".to_string();
                    });
                }
                "mode_global" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-mode", |s| {
                        s.proxy_mode = "global".to_string();
                    });
                }
                "mode_direct" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-mode", |s| {
                        s.proxy_mode = "direct".to_string();
                    });
                }
                "update_active_profile" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let store = load_profile_store(&base);
                        let Some(active_id) = store.active_id else {
                            return;
                        };
                        let state = handle.state::<AppState>();
                        if let Err(err) =
                            update_profile_by_id_in_dir(&base, active_id, None, &state).await
                        {
                            notify_tray_error(&handle, "update_active_profile", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-profile-updated");
                    });
                }
                "tray_open_profiles" => {
                    show_main_window(app);
                    let _ = app.emit("prismline://navigate", "profiles");
                }
                "tray_et_cfg_srv_toggle" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let cfg = load_overlay_mesh_config(&base);
                        let state = handle.state::<AppState>();
                        let res = if state
                            .overlay_mesh
                            .easytier_runtime
                            .is_instance_running(EASYTIER_CONFIG_SERVER_ID)
                        {
                            state
                                .overlay_mesh
                                .easytier_runtime
                                .stop_config_server()
                                .await
                        } else if let Some(bin) =
                            discover_easytier_binary(&base, &cfg.easytier_binary_path)
                        {
                            let cfg_dir = if cfg.easytier_config_dir.trim().is_empty() {
                                base.join("easytier").join("config.d")
                            } else {
                                std::path::PathBuf::from(cfg.easytier_config_dir.trim())
                            };
                            let log_dir = if cfg.easytier_log_dir.trim().is_empty() {
                                base.join("easytier").join("logs")
                            } else {
                                std::path::PathBuf::from(cfg.easytier_log_dir.trim())
                            };
                            state
                                .overlay_mesh
                                .easytier_runtime
                                .start_config_server_with_opts(
                                    &base,
                                    &cfg.easytier_config_server,
                                    &cfg.easytier_machine_id,
                                    &bin,
                                    &cfg.easytier_run_mode,
                                    &cfg.easytier_log_level,
                                    Some(cfg.easytier_rpc_portal.as_str()),
                                    Some(cfg_dir.as_path()),
                                    Some(log_dir.as_path()),
                                )
                                .await
                                .map(|_| ())
                        } else {
                            Err("未检测到 easytier-core.exe，请先在异地组网页面下载内核".to_string())
                        };
                        if let Err(err) = res {
                            notify_tray_error(&handle, "tray_et_cfg_srv_toggle", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-easytier");
                    });
                }
                "tray_et_coexist" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        if let Err(err) = mutate_overlay_mesh_config_in_dir(&base, &state, |cfg| {
                            let next_on = !cfg.effective_easytier_coexist_enabled();
                            cfg.easytier_coexist_enabled = Some(next_on);
                            if next_on {
                                cfg.enabled = true;
                            }
                        })
                        .await
                        {
                            notify_tray_error(&handle, "tray_et_coexist", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-easytier");
                    });
                }
                "tray_open_overlay" => {
                    show_main_window(app);
                    let _ = app.emit("prismline://navigate", "overlay_mesh");
                }
                "tray_mux_toggle" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        let mut cfg = load_link_aggregation_config(&base);
                        cfg.enabled = !cfg.enabled;
                        if let Err(err) =
                            save_link_aggregation_config_in_dir(&base, cfg, &state).await
                        {
                            notify_tray_error(&handle, "tray_mux_toggle", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-link-agg");
                    });
                }
                "tray_open_link_agg" => {
                    show_main_window(app);
                    let _ = app.emit("prismline://navigate", "link_aggregation");
                }
                "tray_pool_toggle" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        let mut cfg = load_proxy_pool(&base);
                        cfg.enabled = !cfg.enabled;
                        if let Err(err) = save_proxy_pool_in_dir(&base, cfg, &state).await {
                            notify_tray_error(&handle, "tray_pool_toggle", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-proxy-pool");
                    });
                }
                "tray_open_proxy_pool" => {
                    show_main_window(app);
                    let _ = app.emit("prismline://navigate", "proxy_pool");
                }
                "open_dir_data" | "open_dir_work" | "open_dir_bin" | "open_dir_logs" => {
                    let kind = id.trim_start_matches("open_dir_");
                    if let Err(err) = open_tray_subdir(kind) {
                        notify_tray_error(app, id, &err, false);
                    }
                }
                "copy_env_ps" | "copy_env_cmd" | "copy_env_bash" => {
                    let shell = id.trim_start_matches("copy_env_");
                    let s = load_settings(&app_data_dir());
                    let cmd = build_env_command(shell, s.mixed_port);
                    if let Err(err) = copy_text_to_clipboard(&cmd) {
                        notify_tray_error(app, id, &err, false);
                    }
                }
                "toggle_floating_widget" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        match mutate_settings_in_dir(&base, &state, |s| {
                            s.floating_widget_enabled = !s.floating_widget_enabled;
                        })
                        .await
                        {
                            Ok(saved) => {
                                let h2 = handle.clone();
                                let base_cl = base.clone();
                                let _ = handle.run_on_main_thread(move || {
                                    crate::reconcile_floating_widget_window(&h2, &saved, &base_cl);
                                });
                            }
                            Err(err) => {
                                notify_tray_error(&handle, "tray-floating-widget", &err, false);
                            }
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-floating-widget");
                    });
                }
                "floating_mode_compact" | "floating_mode_full" => {
                    let target_mode = if id == "floating_mode_full" {
                        "full"
                    } else {
                        "compact"
                    }
                    .to_string();
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        let mode_cl = target_mode.clone();
                        match mutate_settings_in_dir(&base, &state, move |s| {
                            s.floating_widget_config.mode = mode_cl;
                            s.floating_widget_enabled = true;
                        })
                        .await
                        {
                            Ok(saved) => {
                                let h2 = handle.clone();
                                let base_cl = base.clone();
                                let _ = handle.run_on_main_thread(move || {
                                    crate::reconcile_floating_widget_window(&h2, &saved, &base_cl);
                                });
                            }
                            Err(err) => {
                                notify_tray_error(&handle, "tray-floating-mode", &err, false);
                            }
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-floating-mode");
                    });
                }
                "floating_reset_pos" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        match mutate_settings_in_dir(&base, &state, |s| {
                            s.floating_widget_x = None;
                            s.floating_widget_y = None;
                        })
                        .await
                        {
                            Ok(saved) => {
                                let h2 = handle.clone();
                                let base_cl = base.clone();
                                let _ = handle.run_on_main_thread(move || {
                                    if let Some(fw) =
                                        h2.get_webview_window(crate::FLOATING_WIDGET_LABEL)
                                    {
                                        let _ = fw.destroy();
                                    }
                                    crate::reconcile_floating_widget_window(&h2, &saved, &base_cl);
                                });
                            }
                            Err(err) => {
                                notify_tray_error(&handle, "tray-floating-reset", &err, false);
                            }
                        }
                        let _ = handle.emit("prismline://state-changed", "tray-floating-reset");
                    });
                }
                "lightweight_mode" => {
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        crate::enter_lightweight_mode(&handle);
                    });
                }
                "quit_keep_core" => {
                    perform_graceful_exit(app, true);
                }
                "restart_app" => {
                    let base = app_data_dir();
                    if crate::storage::is_isolated_data_dir(&base) {
                        notify_tray_error(app, "restart_app", "隔离环境不支持原地重启应用", false);
                        return;
                    }
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let res = tokio::task::spawn_blocking(crate::startup::spawn_relaunch_normal)
                            .await
                            .map_err(|e| format!("重启任务异常: {}", e))
                            .and_then(|r| r);
                        if let Err(err) = res {
                            notify_tray_error(&handle, "restart_app", &err, true);
                            return;
                        }
                        perform_graceful_exit(&handle, false);
                    });
                }
                "quit" => {
                    perform_graceful_exit(app, false);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                let s = load_settings(&app_data_dir());
                match s.tray_config.left_click_action.as_str() {
                    "toggle_floating" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let base = app_data_dir();
                            let state = handle.state::<AppState>();
                            match mutate_settings_in_dir(&base, &state, |st| {
                                st.floating_widget_enabled = !st.floating_widget_enabled;
                            })
                            .await
                            {
                                Ok(saved) => {
                                    let h2 = handle.clone();
                                    let base_cl = base.clone();
                                    let _ = handle.run_on_main_thread(move || {
                                        crate::reconcile_floating_widget_window(
                                            &h2, &saved, &base_cl,
                                        );
                                    });
                                }
                                Err(err) => {
                                    notify_tray_error(&handle, "tray-floating-widget", &err, false);
                                }
                            }
                            refresh_tray(&handle);
                            let _ =
                                handle.emit("prismline://state-changed", "tray-floating-widget");
                        });
                    }
                    "cycle_sysproxy" => {
                        spawn_tray_settings_mutation(app.clone(), "tray-sysproxy", |st| {
                            let next = !st.system_proxy_enabled;
                            st.system_proxy_enabled = next;
                            st.system_proxy_mode = if next { "manual" } else { "off" }.to_string();
                        });
                    }
                    "cycle_mode" => {
                        spawn_tray_settings_mutation(app.clone(), "tray-mode", |st| {
                            st.proxy_mode = match st.proxy_mode.as_str() {
                                "rule" => "global",
                                "global" => "direct",
                                _ => "rule",
                            }
                            .to_string();
                        });
                    }
                    _ => show_main_window(app),
                }
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ProxiesSnapshot, ProxyGroupView, ProxyNodeDetail, TrayCustomization};

    fn make_node(name: &str, delay: Option<i64>, now: Option<&str>) -> ProxyNodeDetail {
        ProxyNodeDetail {
            name: name.to_string(),
            proxy_type: "Hysteria2".to_string(),
            now: now.map(|s| s.to_string()),
            all: Vec::new(),
            delay,
            dialer_proxy: None,
            server: None,
            udp: true,
        }
    }

    #[test]
    fn tray_groups_filter_hidden_keep_selected_and_resolve_delays() {
        assert_eq!(escape_menu_mnemonic("A & B"), "A && B");
        let mut nodes_list: Vec<String> = (0..28).map(|i| format!("Node-{i}")).collect();
        nodes_list.push("Node-0".to_string()); // duplicate
        let mut nodes = HashMap::new();
        nodes.insert("Node-0".to_string(), make_node("Node-0", Some(78), None));
        nodes.insert("Node-26".to_string(), make_node("Node-26", Some(124), None));
        nodes.insert("Auto".to_string(), make_node("Auto", None, Some("Node-0")));
        nodes.insert("GLOBAL".to_string(), ProxyNodeDetail {
            name: "GLOBAL".to_string(),
            proxy_type: "Selector".to_string(),
            now: Some("PROXY".to_string()),
            all: vec!["PROXY".to_string(), "DIRECT".to_string()],
            delay: None,
            dialer_proxy: None,
            server: None,
            udp: true,
        });
        let mut saved = HashMap::new();
        saved.insert("PROXY".to_string(), "Node-26".to_string());

        let snap = ProxiesSnapshot {
            groups: vec![
                ProxyGroupView {
                    name: "HiddenGrp".to_string(),
                    group_type: "Selector".to_string(),
                    now: "Node-0".to_string(),
                    all: vec!["Node-0".to_string()],
                    icon: None,
                    hidden: true,
                },
                ProxyGroupView {
                    name: "PROXY".to_string(),
                    group_type: "Selector".to_string(),
                    now: "Auto".to_string(),
                    all: nodes_list,
                    icon: None,
                    hidden: false,
                },
                ProxyGroupView {
                    name: "AI".to_string(),
                    group_type: "Selector".to_string(),
                    now: "Node-0".to_string(),
                    all: vec!["Node-0".to_string()],
                    icon: None,
                    hidden: false,
                },
            ],
            nodes,
            core_running: true,
        };

        let groups = select_proxy_groups_from_snapshot(
            &snap,
            "rule",
            &["AI".to_string()],
            "",
            &[],
            &saved,
        );
        assert_eq!(groups.len(), 3); // AI, PROXY, GLOBAL
        assert_eq!(groups[0].name, "AI");
        assert_eq!(groups[0].now_delay, Some(78));
        assert_eq!(groups[1].name, "PROXY");
        assert_eq!(groups[1].now, "Node-26");
        assert_eq!(groups[1].now_delay, Some(124));
        assert_eq!(groups[1].nodes.len(), MAX_TRAY_NODES);
        assert!(groups[1].nodes.iter().any(|(n, _)| n == "Node-26"));
        assert_eq!(groups[2].name, "GLOBAL");

        let direct_groups = select_proxy_groups_from_snapshot(&snap, "direct", &[], "", &[], &saved);
        assert!(direct_groups.is_empty());

        let live_groups =
            select_proxy_groups_from_snapshot(&snap, "rule", &[], "", &[], &HashMap::new());
        let live_proxy = live_groups.iter().find(|g| g.name == "PROXY").unwrap();
        assert_eq!(live_proxy.now, "Auto");
        assert_eq!(live_proxy.now_delay, Some(78));
    }

    #[test]
    fn tray_helpers_format_delay_env_and_easytier_counts() {
        assert_eq!(format_tray_delay_suffix(Some(78)), " · 78 ms");
        assert_eq!(format_tray_delay_suffix(Some(0)), " · 超时");
        assert_eq!(format_tray_delay_suffix(None), "");

        assert!(build_env_command("ps", 17890).contains("$env:HTTP_PROXY=\"http://127.0.0.1:17890\""));
        assert!(build_env_command("cmd", 17890).contains("set HTTP_PROXY=http://127.0.0.1:17890"));
        assert!(build_env_command("bash", 17890).contains("export http_proxy=http://127.0.0.1:17890"));

        let nets = vec![
            TrayEasyTierNetwork {
                id: "n1".into(),
                label: "Office".into(),
                running: true,
                auto_start: true,
            },
            TrayEasyTierNetwork {
                id: "n2".into(),
                label: "Lab".into(),
                running: false,
                auto_start: false,
            },
        ];
        assert_eq!(summarize_easytier_running(&nets, false), (1, 2));
        assert_eq!(summarize_easytier_running(&nets, true), (2, 3));

        let mut tc = TrayCustomization::default();
        assert_eq!(tc.proxy_groups_mode, "inline");
        assert!(tc.show_link_agg_item && tc.show_proxy_pool_item && tc.show_open_dir_item);
        tc.proxy_groups_mode = "NESTED".to_string();
        tc.normalize();
        assert_eq!(tc.proxy_groups_mode, "nested");
        tc.proxy_groups_mode = "bogus".to_string();
        tc.normalize();
        assert_eq!(tc.proxy_groups_mode, "inline");
    }
}
