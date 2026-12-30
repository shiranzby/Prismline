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
    select_proxy_in_dir, start_core_in_dir, stop_core_in_dir, AppState,
};
use crate::easytier::EASYTIER_CONFIG_SERVER_ID;
use crate::mihomo::fetch_proxies;
use crate::overlay_mesh::{discover_easytier_binary, load_overlay_mesh_config};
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

enum TrayActionTarget {
    Profile(String),
    Node { group: String, node: String },
}

pub struct TrayMenuState {
    tray_id: String,
    applied_seq: AtomicU64,
    action_targets: Mutex<HashMap<String, TrayActionTarget>>,
}

pub const MAIN_TRAY_ID: &str = "prismline-main-tray";
const MAX_TRAY_PROFILES: usize = 12;
const MAX_TRAY_NODES: usize = 16;

struct TraySnapshot {
    brand_name: String,
    status_label: String,
    toggle_label: String,
    tooltip: String,
    sysproxy_mode: String,
    tun_checked: bool,
    floating_widget_checked: bool,
    floating_mode: String,
    tray_config: crate::models::TrayCustomization,
    mode: String,
    profiles: Vec<(String, String, bool)>,
    primary_group: Option<(String, String, Vec<String>)>,
    et_active_id: String,
    et_active_name: String,
    et_running: bool,
    et_auto_start: bool,
    et_coexist_enabled: bool,
    et_config_server_mode: bool,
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

pub fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_always_on_top(true);
        let _ = w.set_always_on_top(false);
        let _ = w.set_focus();
    }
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

fn select_primary_group_from_snapshot(
    snap: &crate::models::ProxiesSnapshot,
    mode: &str,
    preferred_order: &[String],
    dashboard_quick_group: &str,
    hidden_groups: &[String],
    saved: &HashMap<String, String>,
) -> Option<(String, String, Vec<String>)> {
    let pick_dedup_with_now = |all: &[String], now: &str| -> Vec<String> {
        let mut seen = HashSet::new();
        let mut uniq: Vec<String> = Vec::new();
        for n in all {
            if seen.insert(n.clone()) {
                uniq.push(n.clone());
            }
        }
        let mut out: Vec<String> = uniq.iter().take(MAX_TRAY_NODES).cloned().collect();
        if !now.is_empty() && !out.iter().any(|x| x == now) && uniq.iter().any(|x| x == now) {
            if out.len() == MAX_TRAY_NODES {
                out.pop();
            }
            out.push(now.to_string());
        }
        out
    };

    if mode == "global" {
        let g = snap.nodes.get("GLOBAL")?;
        let now = saved
            .get("GLOBAL")
            .filter(|c| g.all.iter().any(|x| x == *c))
            .cloned()
            .or_else(|| g.now.clone())
            .unwrap_or_else(|| "DIRECT".to_string());
        return Some(("GLOBAL".to_string(), now.clone(), pick_dedup_with_now(&g.all, &now)));
    }

    let hidden_set: HashSet<&str> = hidden_groups.iter().map(|s| s.trim()).collect();
    let selectors: Vec<&crate::models::ProxyGroupView> = snap
        .groups
        .iter()
        .filter(|g| {
            !g.hidden
                && g.group_type.eq_ignore_ascii_case("Selector")
                && !hidden_set.contains(g.name.trim())
                && !is_info_only_proxy_group_view(g, &snap.nodes)
        })
        .collect();
    let quick_trimmed = dashboard_quick_group.trim();
    let chosen = (!quick_trimmed.is_empty())
        .then(|| selectors.iter().copied().find(|g| g.name == quick_trimmed))
        .flatten()
        .or_else(|| {
            preferred_order
                .iter()
                .find_map(|name| selectors.iter().copied().find(|g| g.name == *name))
        })
        .or_else(|| selectors.first().copied())?;
    let now = saved
        .get(&chosen.name)
        .filter(|c| chosen.all.iter().any(|x| x == *c))
        .cloned()
        .unwrap_or_else(|| chosen.now.clone());
    Some((chosen.name.clone(), now.clone(), pick_dedup_with_now(&chosen.all, &now)))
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

    let valid_live = live_ctx.filter(|ctx| {
        running
            && store.active_id == ctx.active_id
            && settings.controller_port == ctx.controller_port
            && settings.controller_secret == ctx.controller_secret
    });

    let primary_group = if mode == "direct" {
        None
    } else if let Some(ref ctx) = valid_live {
        // Never overlay stale group_selections.json onto a live Mihomo snapshot.
        let empty = HashMap::new();
        select_primary_group_from_snapshot(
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
            .and_then(|snap| {
                select_primary_group_from_snapshot(
                    &snap,
                    &mode,
                    &settings.advanced.proxy_group_order,
                    &settings.advanced.dashboard_quick_group,
                    &settings.advanced.hidden_proxy_groups,
                    &saved,
                )
            })
    };

    let overlay_cfg = load_overlay_mesh_config(&base);
    let et_config_server_mode = overlay_cfg.easytier_config_server_enabled
        && !overlay_cfg.easytier_config_server.trim().is_empty();
    let et_active_prof = overlay_cfg
        .easytier_networks
        .iter()
        .find(|n| n.id == overlay_cfg.easytier_active_network_id)
        .or_else(|| overlay_cfg.easytier_networks.first());
    let et_active_id = et_active_prof
        .map(|n| n.id.clone())
        .unwrap_or_default();
    let et_active_name = if et_config_server_mode {
        "配置服务器".to_string()
    } else {
        et_active_prof
            .map(|n| {
                if !n.instance_name.trim().is_empty() {
                    n.instance_name.trim().to_string()
                } else if !n.network_name.trim().is_empty() {
                    n.network_name.trim().to_string()
                } else {
                    n.id.clone()
                }
            })
            .unwrap_or_else(|| "EasyTier".to_string())
    };
    let et_running = app
        .try_state::<AppState>()
        .map(|s| {
            if et_config_server_mode {
                s.overlay_mesh
                    .easytier_runtime
                    .is_instance_running(EASYTIER_CONFIG_SERVER_ID)
            } else if !et_active_id.is_empty() {
                s.overlay_mesh
                    .easytier_runtime
                    .is_instance_running(&et_active_id)
            } else {
                false
            }
        })
        .unwrap_or(false);
    let et_auto_start = if et_config_server_mode {
        overlay_cfg.easytier_config_server_enabled
    } else {
        et_active_prof.map(|n| n.auto_start).unwrap_or(false)
    };
    let et_coexist_enabled = overlay_cfg.effective_easytier_coexist_enabled();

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
                    tt_parts.push(if d > 0 { format!("延迟: {}ms", d) } else { "延迟: 超时".to_string() });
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
        floating_widget_checked: settings.floating_widget_enabled,
        floating_mode: settings.floating_widget_config.mode.clone(),
        tray_config: settings.tray_config.clone(),
        mode,
        profiles,
        primary_group,
        et_active_id,
        et_active_name,
        et_running,
        et_auto_start,
        et_coexist_enabled,
        et_config_server_mode,
    }
}

fn build_tray_menu<M: tauri::Manager<Wry>>(
    manager: &M,
    snap: &TraySnapshot,
    gen_seq: u64,
) -> tauri::Result<(Menu<Wry>, HashMap<String, TrayActionTarget>)> {
    let mut targets = HashMap::new();
    let status_item = MenuItem::with_id(manager, "status", &snap.status_label, false, None::<&str>)?;
    let toggle_core_item =
        MenuItem::with_id(manager, "toggle_core", &snap.toggle_label, true, None::<&str>)?;
    let sysproxy_submenu = {
        let label = match snap.sysproxy_mode.as_str() {
            "pac" => "系统代理：PAC 自动",
            "manual" => "系统代理：手动代理",
            _ => "系统代理：关闭",
        };
        let sub = Submenu::with_id(manager, "submenu_sysproxy", label, true)?;
        let sp_off = CheckMenuItem::with_id(
            manager,
            "sysproxy_off",
            "关闭系统代理",
            true,
            snap.sysproxy_mode == "off",
            None::<&str>,
        )?;
        let sp_manual = CheckMenuItem::with_id(
            manager,
            "sysproxy_manual",
            "手动系统代理",
            true,
            snap.sysproxy_mode == "manual",
            None::<&str>,
        )?;
        let sp_pac = CheckMenuItem::with_id(
            manager,
            "sysproxy_pac",
            "PAC 自动代理",
            true,
            snap.sysproxy_mode == "pac",
            None::<&str>,
        )?;
        sub.append(&sp_off)?;
        sub.append(&sp_manual)?;
        sub.append(&sp_pac)?;
        sub
    };
    let tun_item = CheckMenuItem::with_id(
        manager,
        "toggle_tun",
        "TUN 虚拟网卡",
        true,
        snap.tun_checked,
        None::<&str>,
    )?;
    let overlay_submenu = {
        let safe_name = escape_menu_mnemonic(&snap.et_active_name);
        let title = if snap.et_running {
            format!("异地组网 · 运行中 ({})", safe_name)
        } else {
            "异地组网 · 已停止".to_string()
        };
        let sub = Submenu::with_id(manager, "submenu_overlay_mesh", title, true)?;
        let toggle_label = if snap.et_running {
            format!("停止 EasyTier ({})", safe_name)
        } else {
            format!("启动 EasyTier ({})", safe_name)
        };
        let can_toggle = snap.et_config_server_mode || !snap.et_active_id.is_empty();
        let et_toggle =
            MenuItem::with_id(manager, "tray_et_toggle_run", toggle_label, can_toggle, None::<&str>)?;
        let et_auto = CheckMenuItem::with_id(
            manager,
            "tray_et_autostart",
            format!("随软件自动启动 ({})", safe_name),
            can_toggle,
            snap.et_auto_start,
            None::<&str>,
        )?;
        let et_coexist = CheckMenuItem::with_id(
            manager,
            "tray_et_coexist",
            "EasyTier 规则共存直连",
            true,
            snap.et_coexist_enabled,
            None::<&str>,
        )?;
        let et_sep = PredefinedMenuItem::separator(manager)?;
        let et_open =
            MenuItem::with_id(manager, "tray_open_overlay", "打开异地组网面板", true, None::<&str>)?;
        sub.append(&et_toggle)?;
        sub.append(&et_auto)?;
        sub.append(&et_coexist)?;
        sub.append(&et_sep)?;
        sub.append(&et_open)?;
        sub
    };
    let mode_rule_item = CheckMenuItem::with_id(
        manager,
        "mode_rule",
        "规则模式 (Rule)",
        true,
        snap.mode == "rule",
        None::<&str>,
    )?;
    let mode_global_item = CheckMenuItem::with_id(
        manager,
        "mode_global",
        "全局模式 (Global)",
        true,
        snap.mode == "global",
        None::<&str>,
    )?;
    let mode_direct_item = CheckMenuItem::with_id(
        manager,
        "mode_direct",
        "直连模式 (Direct)",
        true,
        snap.mode == "direct",
        None::<&str>,
    )?;

    let profile_submenu = {
        let sub = Submenu::with_id(manager, "submenu_profiles", "切换订阅配置", true)?;
        if snap.profiles.is_empty() {
            let empty =
                MenuItem::with_id(manager, "profiles_empty", "暂无订阅配置", false, None::<&str>)?;
            sub.append(&empty)?;
        } else {
            for (idx, (id, name, active)) in snap.profiles.iter().enumerate() {
                let item_id = format!("tray_g{}_p_{}", gen_seq, idx);
                targets.insert(item_id.clone(), TrayActionTarget::Profile(id.clone()));
                let item = CheckMenuItem::with_id(
                    manager,
                    item_id,
                    escape_menu_mnemonic(name),
                    true,
                    *active,
                    None::<&str>,
                )?;
                sub.append(&item)?;
            }
        }
        sub
    };

    let group_submenu = {
        let (title, group_icon) = match &snap.primary_group {
            Some((gname, _, _)) => {
                let codes = crate::flag_raster::extract_country_codes(gname);
                let clean = crate::flag_raster::strip_regional_indicator_emojis(gname);
                let icon = if codes.is_empty() {
                    None
                } else {
                    Some(Image::new_owned(
                        crate::flag_raster::render_flag_rgba_16x16(&codes, false),
                        16,
                        16,
                    ))
                };
                (format!("主策略组 · {}", escape_menu_mnemonic(&clean)), icon)
            }
            None => (
                if snap.mode == "direct" {
                    "主策略组（直连模式已绕过）".to_string()
                } else {
                    "主策略组节点".to_string()
                },
                None,
            ),
        };
        let sub = Submenu::with_id_and_icon(manager, "submenu_nodes", title, true, group_icon)?;
        match &snap.primary_group {
            Some((gname, now, nodes)) if !nodes.is_empty() => {
                for (idx, node) in nodes.iter().enumerate() {
                    let item_id = format!("tray_g{}_n_{}", gen_seq, idx);
                    targets.insert(
                        item_id.clone(),
                        TrayActionTarget::Node {
                            group: gname.clone(),
                            node: node.clone(),
                        },
                    );
                    let is_selected = node == now;
                    let codes = crate::flag_raster::extract_country_codes(node);
                    let clean_name = crate::flag_raster::strip_regional_indicator_emojis(node);
                    let display = if is_selected {
                        format!("● {}", escape_menu_mnemonic(&clean_name))
                    } else {
                        escape_menu_mnemonic(&clean_name)
                    };
                    let icon = Some(Image::new_owned(
                        crate::flag_raster::render_flag_rgba_16x16(&codes, is_selected),
                        16,
                        16,
                    ));
                    let item =
                        IconMenuItem::with_id(manager, item_id, display, true, icon, None::<&str>)?;
                    sub.append(&item)?;
                }
            }
            _ => {
                let empty_label = if snap.mode == "direct" {
                    "直连模式下策略组不生效"
                } else {
                    "暂无可切换节点"
                };
                let empty =
                    MenuItem::with_id(manager, "nodes_empty", empty_label, false, None::<&str>)?;
                sub.append(&empty)?;
            }
        }
        sub
    };

    let copy_env_item =
        MenuItem::with_id(manager, "copy_env", "复制终端代理命令", true, None::<&str>)?;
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
    let show_item = MenuItem::with_id(manager, "show", "打开主面板", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(
        manager,
        "quit",
        format!("退出 {}", escape_menu_mnemonic(&snap.brand_name)),
        true,
        None::<&str>,
    )?;

    let tc = &snap.tray_config;
    let menu = Menu::new(manager)?;
    menu.append(&status_item)?;
    menu.append(&toggle_core_item)?;
    menu.append(&PredefinedMenuItem::separator(manager)?)?;
    menu.append(&sysproxy_submenu)?;
    menu.append(&tun_item)?;
    if tc.show_overlay_item {
        menu.append(&overlay_submenu)?;
    }
    if tc.show_mode_items {
        menu.append(&PredefinedMenuItem::separator(manager)?)?;
        menu.append(&mode_rule_item)?;
        menu.append(&mode_global_item)?;
        menu.append(&mode_direct_item)?;
    }
    if tc.show_profile_submenu || tc.show_group_submenu {
        menu.append(&PredefinedMenuItem::separator(manager)?)?;
        if tc.show_profile_submenu {
            menu.append(&profile_submenu)?;
        }
        if tc.show_group_submenu {
            menu.append(&group_submenu)?;
        }
    }
    menu.append(&PredefinedMenuItem::separator(manager)?)?;
    menu.append(&copy_env_item)?;
    if tc.show_floating_item {
        menu.append(&floating_submenu)?;
    }
    menu.append(&show_item)?;
    menu.append(&quit_item)?;
    Ok((menu, targets))
}

/// Allocates `seq` synchronously before spawning async work, keeps all filesystem/status
/// calls inside `spawn_blocking`, validates any live snapshot before use, and only swaps
/// `action_targets` after `tray.set_menu(Some(menu))` succeeds on the main thread.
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
                .and_then(|st| {
                    st.action_targets.lock().ok().and_then(|m| {
                        m.get(id).map(|t| match t {
                            TrayActionTarget::Profile(p) => (true, String::new(), p.clone()),
                            TrayActionTarget::Node { group, node } => {
                                (false, group.clone(), node.clone())
                            }
                        })
                    })
                });
            if let Some((is_profile, group, val)) = resolved_target {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let base = app_data_dir();
                    let state = handle.state::<AppState>();
                    let res = if is_profile {
                        activate_profile_in_dir(&base, &val, &state).await.map(|_| ())
                    } else {
                        select_proxy_in_dir(&base, &group, &val, &state).await
                    };
                    if let Err(err) = res {
                        notify_tray_error(
                            &handle,
                            if is_profile { "switch-profile" } else { "switch-node" },
                            &err,
                            true,
                        );
                    }
                    refresh_tray(&handle);
                    let _ = handle.emit(
                        "prismline://state-changed",
                        if is_profile { "tray-profile" } else { "tray-node" },
                    );
                });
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
                "toggle_sysproxy" => {
                    spawn_tray_settings_mutation(app.clone(), "tray-sysproxy", |s| {
                        let next_on = !s.system_proxy_enabled;
                        s.system_proxy_enabled = next_on;
                        s.system_proxy_mode = if next_on { "manual" } else { "off" }.to_string();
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
                "tray_et_toggle_run" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let cfg = load_overlay_mesh_config(&base);
                        let state = handle.state::<AppState>();
                        let use_srv = cfg.easytier_config_server_enabled
                            && !cfg.easytier_config_server.trim().is_empty();
                        let res: Result<(), String> = if use_srv {
                            if state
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
                            }
                        } else if let Some(profile) = cfg
                            .easytier_networks
                            .iter()
                            .find(|n| n.id == cfg.easytier_active_network_id)
                            .or_else(|| cfg.easytier_networks.first())
                            .cloned()
                        {
                            if state
                                .overlay_mesh
                                .easytier_runtime
                                .is_instance_running(&profile.id)
                            {
                                state
                                    .overlay_mesh
                                    .easytier_runtime
                                    .stop_instance(&profile.id)
                                    .await
                            } else if let Some(bin) =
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
                            Err("暂无可启动的 EasyTier 网络配置".to_string())
                        };
                        if let Err(err) = res {
                            notify_tray_error(&handle, "tray_et_toggle_run", &err, true);
                        }
                        refresh_tray(&handle);
                        let _ = handle.emit("prismline://state-changed", "tray-easytier");
                    });
                }
                "tray_et_autostart" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let base = app_data_dir();
                        let state = handle.state::<AppState>();
                        if let Err(err) = mutate_overlay_mesh_config_in_dir(&base, &state, |cfg| {
                            if cfg.easytier_config_server_enabled
                                && !cfg.easytier_config_server.trim().is_empty()
                            {
                                cfg.easytier_config_server_enabled = false;
                            } else if !cfg.easytier_networks.is_empty() {
                                let idx = cfg
                                    .easytier_networks
                                    .iter()
                                    .position(|n| n.id == cfg.easytier_active_network_id)
                                    .unwrap_or(0);
                                cfg.easytier_networks[idx].auto_start =
                                    !cfg.easytier_networks[idx].auto_start;
                            }
                        })
                        .await
                        {
                            notify_tray_error(&handle, "tray_et_autostart", &err, true);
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
                "copy_env" => {
                    let base = app_data_dir();
                    let s = load_settings(&base);
                    let cmd = format!(
                        "$env:HTTP_PROXY=\"http://127.0.0.1:{0}\"; $env:HTTPS_PROXY=\"http://127.0.0.1:{0}\"",
                        s.mixed_port
                    );
                    if let Err(err) = copy_text_to_clipboard(&cmd) {
                        notify_tray_error(app, "copy_env", &err, false);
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
                    let target_mode = if id == "floating_mode_full" { "full" } else { "compact" }.to_string();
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
                                    if let Some(fw) = h2.get_webview_window(crate::FLOATING_WIDGET_LABEL) {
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
                "quit" => {
                    if QUIT_IN_PROGRESS.swap(true, Ordering::AcqRel) {
                        return;
                    }
                    app.state::<AppState>().hotkeys.stop();
                    if let Some(fw) = app.get_webview_window(crate::FLOATING_WIDGET_LABEL) {
                        let _ = fw.destroy();
                    }
                    let handle = app.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let base = app_data_dir();
                        let s = load_settings(&base);
                        let state = handle.state::<AppState>();
                        let _ = sysproxy::reconcile_system_proxy_if_live_app_dir(&base, &s, false);
                        state.pac_server.stop();
                        let _ = state.traffic_stats.flush_if_dirty();
                        state.overlay_mesh.stop();
                        state.multipath_mux.stop();
                        state.rate_limiter.stop_all();
                        state.probe_worker.stop();
                        let _ = state.mihomo.stop();
                        handle.exit(0);
                    });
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
    use crate::models::{ProxiesSnapshot, ProxyGroupView};

    #[test]
    fn tray_primary_group_keeps_selected_node_past_limit_and_escapes_mnemonic() {
        assert_eq!(escape_menu_mnemonic("A & B"), "A && B");
        let mut nodes_list: Vec<String> = (0..22).map(|i| format!("Node-{i}")).collect();
        nodes_list.push("Node-0".to_string()); // duplicate
        let mut saved = HashMap::new();
        saved.insert("PROXY".to_string(), "Node-20".to_string());
        let snap = ProxiesSnapshot {
            groups: vec![ProxyGroupView {
                name: "PROXY".to_string(),
                group_type: "Selector".to_string(),
                now: "Node-0".to_string(),
                all: nodes_list,
                icon: None,
                hidden: false,
            }],
            nodes: HashMap::new(),
            core_running: false,
        };
        let (gname, now, picked) =
            select_primary_group_from_snapshot(&snap, "rule", &[], "", &[], &saved).unwrap();
        assert_eq!(gname, "PROXY");
        assert_eq!(now, "Node-20");
        assert_eq!(picked.len(), MAX_TRAY_NODES);
        assert!(picked.iter().any(|n| n == "Node-20"));

        // Live snapshots pass an empty saved map so live Mihomo `now` wins untouched
        let (_, live_now, _) =
            select_primary_group_from_snapshot(&snap, "rule", &[], "", &[], &HashMap::new()).unwrap();
        assert_eq!(live_now, "Node-0");
    }
}
