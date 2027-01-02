pub mod app_proxy_sync;
pub mod apps;
pub mod backup_webdav;
pub mod branding;
pub mod commands;
pub mod config_guard;
pub mod easytier;
pub mod egress_probe;
pub mod flag_raster;
pub mod fonts;
pub mod github_mirror;
pub mod hotkeys;
pub mod mihomo;
pub mod models;
pub mod multipath_mux;
pub mod net_monitor;
pub mod net_probes;
pub mod node_monitor;
pub mod overlay_mesh;
pub mod overrides;
pub mod pac_server;
pub mod probe_worker;
pub mod proxy_pool;
pub mod proxy_uri;
pub mod rate_limiter;
pub mod route_speed;
pub mod service_client;
pub mod service_host;
pub mod service_ipc;
pub mod socks5_udp;
pub mod startup;
pub mod storage;
pub mod sysproxy;
pub mod toolbox;
pub mod traffic_stats;
pub mod tray;
pub mod tray_status_icon;
pub mod url_scheme;
pub mod wallpaper;
pub mod windivert;
pub mod yaml_engine;

use commands::AppState;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewWindowBuilder};

pub static KEEP_CORE_ON_EXIT: AtomicBool = AtomicBool::new(false);
pub static LIGHTWEIGHT_MODE_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn recreate_main_window(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_always_on_top(true);
        let _ = w.set_always_on_top(false);
        let _ = w.set_focus();
        LIGHTWEIGHT_MODE_ACTIVE.store(false, Ordering::Release);
        return Ok(());
    }
    let base_dir = storage::app_data_dir();
    let win_cfg = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or_else(|| "missing main window config in tauri.conf.json".to_string())?;
    let wv2_dir = app
        .try_state::<AppState>()
        .and_then(|st| st.active_wv2_dir.lock().ok().and_then(|g| g.clone()))
        .unwrap_or_else(|| {
            let elevated = startup::is_process_elevated();
            let env_wv2 = std::env::var("WEBVIEW2_USER_DATA_FOLDER").ok();
            startup::resolve_webview2_data_dir(&base_dir, elevated, env_wv2.as_deref())
        });
    let _ = std::fs::create_dir_all(&wv2_dir);
    let win = WebviewWindowBuilder::from_config(app, &win_cfg)
        .map_err(|e| format!("初始化主窗口配置失败: {}", e))?
        .visible(true)
        .data_directory(wv2_dir)
        .build()
        .map_err(|e| format!("重建主窗口失败: {}", e))?;
    LIGHTWEIGHT_MODE_ACTIVE.store(false, Ordering::Release);
    let s = storage::load_settings(&base_dir);
    branding::apply_branding_runtime(app, &s, &base_dir);
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

pub fn enter_lightweight_mode(app: &AppHandle) {
    LIGHTWEIGHT_MODE_ACTIVE.store(true, Ordering::Release);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.destroy();
    }
    tray::refresh_tray(app);
}

fn create_main_window(
    app: &AppHandle,
    base_dir: &Path,
    primary_wv2_dir: &Path,
    allow_recovery_fallback: bool,
    startup_args: &startup::StartupArgs,
) -> Result<(), Box<dyn std::error::Error>> {
    let win_cfg = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or("missing main window config in tauri.conf.json")?;

    let _ = std::fs::create_dir_all(primary_wv2_dir);

    let init_settings = storage::load_settings(base_dir);
    let hide_on_launch = startup::should_hide_main_window_on_launch(
        init_settings.start_minimized,
        init_settings.silent_autostart,
        startup_args,
    );
    match WebviewWindowBuilder::from_config(app, &win_cfg)?
        .visible(!hide_on_launch)
        .data_directory(primary_wv2_dir.to_path_buf())
        .build()
    {
        Ok(_) => {
            if let Ok(mut guard) = app.state::<AppState>().active_wv2_dir.lock() {
                *guard = Some(primary_wv2_dir.to_path_buf());
            }
            startup::append_startup_log(
                base_dir,
                &format!(
                    "main window created successfully (visible={} autostart={} silent={})",
                    !hide_on_launch, startup_args.autostart, startup_args.silent
                ),
            );
            Ok(())
        }
        Err(first_err) => {
            startup::append_startup_log(
                base_dir,
                &format!(
                    "primary WebView2 creation failed ({}): {}",
                    primary_wv2_dir.display(),
                    first_err
                ),
            );
            if let Some(partial) = app.get_webview_window("main") {
                let _ = partial.destroy();
            }
            if !allow_recovery_fallback {
                return Err(Box::new(first_err));
            }
            let recovery_dir = startup::recovery_webview2_data_dir(base_dir, std::process::id());
            let _ = std::fs::create_dir_all(&recovery_dir);
            startup::append_startup_log(
                base_dir,
                &format!(
                    "retrying main window creation with recovery dir={}",
                    recovery_dir.display()
                ),
            );
            WebviewWindowBuilder::from_config(app, &win_cfg)?
                .visible(!hide_on_launch)
                .data_directory(recovery_dir.clone())
                .build()?;
            if let Ok(mut guard) = app.state::<AppState>().active_wv2_dir.lock() {
                *guard = Some(recovery_dir);
            }
            startup::append_startup_log(
                base_dir,
                "main window created successfully (recovery dir)",
            );
            Ok(())
        }
    }
}

pub const FLOATING_WIDGET_LABEL: &str = "floating-widget";

pub fn clamp_floating_widget_coord(v: i32) -> i32 {
    v.clamp(-16000, 16000)
}

fn is_point_on_any_monitor(app: &AppHandle, x: i32, y: i32) -> bool {
    let Ok(monitors) = app.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    monitors.iter().any(|m| {
        let pos = m.position();
        let size = m.size();
        let right = pos.x.saturating_add(size.width as i32);
        let bottom = pos.y.saturating_add(size.height as i32);
        x >= pos.x && x < right.saturating_sub(40) && y >= pos.y && y < bottom.saturating_sub(24)
    })
}

pub fn floating_widget_size_for(settings: &models::AppSettings) -> (f64, f64) {
    let scale = settings.floating_widget_config.scale.clamp(0.75, 1.5);
    let (bw, bh) = if settings.floating_widget_config.mode.eq_ignore_ascii_case("full") {
        let count = settings.floating_widget_config.full_fields.len();
        (316.0, (124.0 + count.min(8) as f64 * 22.0).clamp(160.0, 320.0))
    } else {
        let count = settings.floating_widget_config.compact_fields.len();
        (232.0, (54.0 + count.saturating_sub(2) as f64 * 22.0).clamp(54.0, 128.0))
    };
    ((bw * scale).round(), (bh * scale).round())
}

pub fn reconcile_floating_widget_window(
    app: &AppHandle,
    settings: &models::AppSettings,
    base_dir: &Path,
) {
    if !settings.floating_widget_enabled {
        if let Some(w) = app.get_webview_window(FLOATING_WIDGET_LABEL) {
            let _ = w.destroy();
        }
        return;
    }
    let (fw_w, fw_h) = floating_widget_size_for(settings);
    let brand = settings.effective_brand_name();
    if let Some(w) = app.get_webview_window(FLOATING_WIDGET_LABEL) {
        let _ = w.set_title(&format!("{} 悬浮窗", brand));
        let _ = w.set_size(tauri::Size::Logical(tauri::LogicalSize::new(fw_w, fw_h)));
        let _ = w.show();
        return;
    }
    let wv2_dir = app
        .state::<AppState>()
        .active_wv2_dir
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| {
            let elevated = startup::is_process_elevated();
            let env_wv2 = std::env::var("WEBVIEW2_USER_DATA_FOLDER").ok();
            startup::resolve_webview2_data_dir(base_dir, elevated, env_wv2.as_deref())
        });
    let _ = std::fs::create_dir_all(&wv2_dir);
    let builder = WebviewWindowBuilder::new(
        app,
        FLOATING_WIDGET_LABEL,
        tauri::WebviewUrl::App("index.html?window=floating-widget".into()),
    )
    .title(format!("{} 悬浮窗", brand))
    .inner_size(fw_w, fw_h)
    .resizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(true)
    .data_directory(wv2_dir);
    match builder.build() {
        Ok(win) => {
            let saved_pos = match (settings.floating_widget_x, settings.floating_widget_y) {
                (Some(x), Some(y)) if x > -30000 && y > -30000 => {
                    let cx = clamp_floating_widget_coord(x);
                    let cy = clamp_floating_widget_coord(y);
                    if is_point_on_any_monitor(app, cx, cy) {
                        Some((cx, cy))
                    } else {
                        None
                    }
                }
                _ => None,
            };
            if let Some((px, py)) = saved_pos {
                let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
                    px, py,
                )));
            }
        }
        Err(err) => {
            startup::append_startup_log(
                base_dir,
                &format!("floating widget creation failed: {}", err),
            );
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let base_dir = storage::app_data_dir();
    startup::install_panic_hook(base_dir.clone());
    if startup::is_process_low_integrity() {
        let exe_path = std::env::current_exe().ok();
        let low_base = startup::low_integrity_log_base();
        let log_file = low_base.as_deref().map(startup::startup_log_path);
        if let Some(ref lb) = low_base {
            startup::append_startup_log(
                lb,
                &format!(
                    "BLOCKED low-integrity launch pid={} exe={}",
                    std::process::id(),
                    exe_path
                        .as_deref()
                        .map(|p| p.display().to_string())
                        .unwrap_or_else(|| "<unknown>".to_string())
                ),
            );
        }
        let msg =
            startup::format_low_integrity_message(exe_path.as_deref(), log_file.as_deref());
        startup::show_fatal_error_dialog("Prismline 受限权限拦截", &msg);
        std::process::exit(1);
    }
    let is_isolated_data_dir = storage::is_isolated_data_dir(&base_dir);
    if !is_isolated_data_dir && !storage::is_portable_mode() {
        match storage::migrate_legacy_data_dir_if_needed(&base_dir) {
            Ok(true) => startup::append_startup_log(
                &base_dir,
                "migrated configuration non-destructively from legacy SparkleX data dir",
            ),
            Ok(false) => {}
            Err(e) => startup::append_startup_log(
                &base_dir,
                &format!("legacy SparkleX data dir migration skipped/failed: {}", e),
            ),
        }
    }
    let _isolated_instance_lock = if is_isolated_data_dir {
        match storage::acquire_instance_lock(&base_dir) {
            Ok(Some(file)) => Some(file),
            Ok(None) => {
                startup::append_startup_log(
                    &base_dir,
                    &format!(
                        "exiting pid={}: another instance already holds isolated data dir lock",
                        std::process::id()
                    ),
                );
                return;
            }
            Err(e) => {
                startup::append_startup_log(&base_dir, &format!("instance lock error: {}", e));
                return;
            }
        }
    } else {
        None
    };

    let raw_args: Vec<String> = std::env::args().collect();
    let startup_args = startup::parse_startup_args(&raw_args);
    if let Some(wait_pid) = startup_args.relaunch_wait_pid {
        startup::wait_for_pid_exit(wait_pid, std::time::Duration::from_secs(15));
    }

    if !is_isolated_data_dir && storage::is_live_app_dir(&base_dir) {
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(parent) = exe_path.parent() {
                let low_parent = parent.to_string_lossy().to_ascii_lowercase();
                if low_parent.contains(r"\appdata\local\programs\") {
                    let _ = startup::clear_explicit_file_integrity_ceiling(parent);
                }
            }
            let _ = startup::clear_explicit_file_integrity_ceiling(&exe_path);
        }
    }

    let elevated = startup::is_process_elevated();
    let env_wv2 = std::env::var("WEBVIEW2_USER_DATA_FOLDER").ok();
    let primary_wv2_dir =
        startup::resolve_webview2_data_dir(&base_dir, elevated, env_wv2.as_deref());
    let allow_recovery_fallback = env_wv2.as_deref().map(str::trim).unwrap_or("").is_empty();
    startup::append_startup_log(
        &base_dir,
        &format!(
            "starting pid={} elevated={} autostart={} silent={} reconcile_startup={} wv2_dir={}",
            std::process::id(),
            elevated,
            startup_args.autostart,
            startup_args.silent,
            startup_args.reconcile_startup,
            primary_wv2_dir.display()
        ),
    );
    if !is_isolated_data_dir
        && storage::is_live_app_dir(&base_dir)
        && startup_args.reconcile_startup
        && elevated
    {
        let init_s = storage::load_settings(&base_dir);
        match startup::apply_startup_registration(
            &base_dir,
            init_s.launch_at_login,
            init_s.launch_at_login_elevated,
            init_s.silent_autostart,
            init_s.start_minimized,
        ) {
            Ok(()) => startup::append_startup_log(
                &base_dir,
                "reconcile-startup succeeded after elevated relaunch",
            ),
            Err(err) => {
                startup::append_startup_log(
                    &base_dir,
                    &format!("reconcile-startup failed after elevated relaunch: {}", err),
                );
                let mut rollback = init_s.clone();
                rollback.launch_at_login_elevated = false;
                let has_any_reg = startup::query_hkcu_run_entry().0
                    || startup::query_scheduled_task_autorun().0;
                if !has_any_reg {
                    rollback.launch_at_login = false;
                }
                if let Err(save_err) = storage::save_settings(&base_dir, &rollback) {
                    startup::append_startup_log(
                        &base_dir,
                        &format!("failed to roll back startup settings: {}", save_err),
                    );
                }
            }
        }
    }

    let app_state = AppState::default();
    if let Some(link) = std::env::args()
        .skip(1)
        .find_map(|arg| commands::unwrap_subscription_deep_link(&arg))
    {
        if let Ok(mut guard) = app_state.pending_deep_link.lock() {
            *guard = Some(link);
        }
    }
    let mihomo_for_exit = app_state.mihomo.clone();
    let probe_for_exit = app_state.probe_worker.clone();
    let rate_for_exit = app_state.rate_limiter.clone();
    let traffic_for_exit = app_state.traffic_stats.clone();
    let mux_for_exit = app_state.multipath_mux.clone();
    let overlay_for_exit = app_state.overlay_mesh.clone();
    let pac_for_exit = app_state.pac_server.clone();
    let hotkeys_for_exit = app_state.hotkeys.clone();
    let base_for_setup = base_dir.clone();
    let base_for_exit = base_dir.clone();
    let primary_wv2_for_setup = primary_wv2_dir.clone();
    let startup_args_for_setup = startup_args.clone();
    let is_primary_instance = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let is_primary_for_setup = is_primary_instance.clone();
    let is_primary_for_exit = is_primary_instance.clone();

    let mut builder = tauri::Builder::default();
    if !is_isolated_data_dir {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            tray::show_main_window(app);
            if let Some(link) = args
                .iter()
                .skip(1)
                .find_map(|arg| commands::unwrap_subscription_deep_link(arg))
            {
                if let Some(st) = app.try_state::<AppState>() {
                    if let Ok(mut guard) = st.pending_deep_link.lock() {
                        *guard = Some(link.clone());
                    }
                }
                let _ = app.emit("prismline://deep-link-import", link);
            }
        }));
    }
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(move |app| {
            is_primary_for_setup.store(true, std::sync::atomic::Ordering::Release);
            startup::cleanup_stale_recovery_dirs(&base_for_setup, std::process::id());
            // Clean up only orphan Prismline-managed <base>/bin/mihomo.exe and easytier-core.exe and stale system proxy leases from a prior crash.
            startup::reap_orphan_managed_mihomo_in_dir(&base_for_setup);
            if !storage::is_isolated_data_dir(&base_for_setup) {
                startup::reap_orphan_managed_easytier_in_dir(&base_for_setup);
            }
            let _ = sysproxy::reconcile_system_proxy_if_live_app_dir(
                &base_for_setup,
                &storage::load_settings(&base_for_setup),
                false,
            );

            tray::setup_tray(app)?;

            create_main_window(
                app.handle(),
                &base_for_setup,
                &primary_wv2_for_setup,
                allow_recovery_fallback,
                &startup_args_for_setup,
            )?;

            {
                let init_s = storage::load_settings(&base_for_setup);
                app.state::<AppState>()
                    .mihomo
                    .set_log_runtime_config(base_for_setup.clone(), &init_s);
                app.state::<AppState>().hotkeys.reconcile_if_live_app_dir(
                    &base_for_setup,
                    &init_s.hotkeys,
                    app.handle(),
                );
                reconcile_floating_widget_window(app.handle(), &init_s, &base_for_setup);
                branding::apply_branding_runtime(app.handle(), &init_s, &base_for_setup);
                let init_metrics = models::LiveTrayMetrics::default();
                tray_status_icon::reconcile_status_tray(app.handle(), &init_s, &init_metrics);
            }

            // Lightweight background subscription auto-update scheduler (every 10 minutes after 30s warm-up)
            let app_handle_for_sub = app.handle().clone();
            let base_for_sub = base_for_setup.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                loop {
                    let store = storage::load_profile_store(&base_for_sub);
                    let now = chrono::Utc::now();
                    let mut updated_any = false;
                    for p in store.profiles {
                        if !p.auto_update || p.url.is_none() {
                            continue;
                        }
                        let interval_hours = p.update_interval_hours.unwrap_or(24).clamp(1, 8760);
                        let interval_secs = interval_hours.saturating_mul(3600) as i64;
                        let due = chrono::DateTime::parse_from_rfc3339(&p.updated_at)
                            .map(|dt| (now - dt.with_timezone(&chrono::Utc)).num_seconds() >= interval_secs)
                            .unwrap_or(false);
                        if due {
                            let state = app_handle_for_sub.state::<AppState>();
                            if commands::update_profile_by_id_in_dir(
                                &base_for_sub,
                                p.id,
                                None,
                                &state,
                            )
                            .await
                            .is_ok()
                            {
                                updated_any = true;
                            }
                        }
                    }
                    if updated_any {
                        tray::refresh_tray(&app_handle_for_sub);
                        let _ = app_handle_for_sub.emit("prismline://state-changed", "profile-auto-updated");
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(600)).await;
                }
            });

            // Lightweight 2-second PC physical NIC traffic counter sampler (non-blocking flush)
            let traffic_for_nic = app.state::<AppState>().traffic_stats.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let sampled_at = std::time::Instant::now();
                    let samples = tokio::task::spawn_blocking(net_monitor::collect_physical_nic_counters)
                        .await
                        .unwrap_or_default();
                    let now_ms = chrono::Utc::now().timestamp_millis();
                    if traffic_for_nic.ingest_nic_samples_no_flush_at(&samples, now_ms, sampled_at)
                    {
                        traffic_for_nic.spawn_flush_if_needed();
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                }
            });

            // Lightweight 3-second background proxy /connections traffic, rule-hit, and crash monitor
            let app_handle_for_conn = app.handle().clone();
            let base_for_conn = base_for_setup.clone();
            tauri::async_runtime::spawn(async move {
                let mut was_running = false;
                let mut last_active_ras: Vec<String> = Vec::new();
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    let state = app_handle_for_conn.state::<AppState>();
                    // Scope tx_lock strictly to status check & crash cleanup; drop before polling /connections
                    // so record_rule_hits_from_connections_in_dir can lock tx_lock without self-deadlocking.
                    let (settings, running) = {
                        let Ok(_tx) = state.tx_lock.try_lock() else {
                            continue;
                        };
                        let settings = storage::load_settings(&base_for_conn);
                        let running = state.mihomo.status(&base_for_conn, &settings).running;
                        if was_running && !running {
                            state.traffic_stats.reset_cursors();
                            state.overlay_mesh.stop_mode_a_only();
                            state.multipath_mux.stop();
                            state.rate_limiter.stop_all();
                            let _ = sysproxy::reconcile_system_proxy_if_live_app_dir(
                                &base_for_conn,
                                &settings,
                                false,
                            );
                            state.pac_server.stop();
                            tray::refresh_tray(&app_handle_for_conn);
                            let _ = app_handle_for_conn
                                .emit("prismline://state-changed", "core-stopped");
                        } else if !was_running && running {
                            tray::refresh_tray(&app_handle_for_conn);
                            let _ = app_handle_for_conn
                                .emit("prismline://state-changed", "core-started");
                        }
                        was_running = running;
                        (settings, running)
                    };
                    if running && settings.effective_system_proxy_mode() != "off" {
                        let active_ras_raw =
                            tokio::task::spawn_blocking(sysproxy::enumerate_active_ras_connections)
                                .await
                                .unwrap_or_default();
                        let mut active_ras_norm: Vec<String> = active_ras_raw
                            .iter()
                            .map(|s| s.to_lowercase())
                            .collect();
                        active_ras_norm.sort();
                        active_ras_norm.dedup();
                        let added_names: Vec<String> = active_ras_raw
                            .iter()
                            .filter(|name| !last_active_ras.contains(&name.to_lowercase()))
                            .cloned()
                            .collect();
                        if !added_names.is_empty() {
                            if let Ok(_tx) = state.tx_lock.try_lock() {
                                let latest_settings = storage::load_settings(&base_for_conn);
                                let still_running =
                                    state.mihomo.status(&base_for_conn, &latest_settings).running;
                                if still_running
                                    && latest_settings.effective_system_proxy_mode() != "off"
                                {
                                    let base_sync = base_for_conn.clone();
                                    let settings_sync = latest_settings.clone();
                                    let sync_res = tokio::task::spawn_blocking(move || {
                                        sysproxy::reconcile_system_proxy_if_live_app_dir(
                                            &base_sync,
                                            &settings_sync,
                                            true,
                                        )
                                    })
                                    .await;
                                    match sync_res {
                                        Ok(Ok(())) => {
                                            state.mihomo.push_log(format!(
                                                "[Prismline] 检测到新拨号连接（{}），已自动同步系统代理",
                                                added_names.join("、")
                                            ));
                                        }
                                        Ok(Err(e)) => {
                                            state.mihomo.push_log(format!(
                                                "[Prismline] 自动同步拨号连接系统代理失败: {}",
                                                e
                                            ));
                                        }
                                        Err(e) => {
                                            state.mihomo.push_log(format!(
                                                "[Prismline] 自动同步拨号连接任务异常: {}",
                                                e
                                            ));
                                        }
                                    }
                                    last_active_ras = active_ras_norm;
                                } else {
                                    last_active_ras.clear();
                                }
                            }
                        } else {
                            last_active_ras = active_ras_norm;
                        }
                    } else if !last_active_ras.is_empty() {
                        last_active_ras.clear();
                    }
                    if running {
                        if let Ok(_guard) = state.conn_poll_lock.try_lock() {
                            let _ = commands::poll_and_reconcile_core_connections_unlocked(
                                &base_for_conn,
                                &settings,
                                &state,
                            )
                            .await;
                        }
                    }
                    // Refresh live tray metrics (speed / connections / node / delay / mesh) even when main window is hidden
                    {
                        let now_ms = chrono::Utc::now().timestamp_millis();
                        let (mut up_bps, mut down_bps, mut conn_count) = (0u64, 0u64, 0usize);
                        let (mut active_group, mut active_node, mut active_delay) =
                            (String::new(), String::new(), None);
                        if running {
                            if let Ok(meta) =
                                mihomo::fetch_connections_with_totals(
                                    &state.mihomo.http_client,
                                    &settings,
                                )
                                .await
                            {
                                conn_count = meta.items.len();
                                if let Ok(mut tr) = state.telemetry_tracker.lock() {
                                    let (u, d, _) =
                                        tr.record_sample(now_ms, meta.upload_total, meta.download_total);
                                    up_bps = u;
                                    down_bps = d;
                                }
                            }
                            if let Ok(ps) = mihomo::fetch_proxies(
                                &state.mihomo.http_client,
                                &settings,
                                &settings.advanced.proxy_group_order,
                            )
                            .await
                            {
                                let target_grp = if settings.proxy_mode == "global" {
                                    "GLOBAL".to_string()
                                } else if !settings.advanced.dashboard_quick_group.is_empty() {
                                    settings.advanced.dashboard_quick_group.clone()
                                } else {
                                    ps.groups
                                        .iter()
                                        .find(|g| g.group_type.eq_ignore_ascii_case("Selector") && !g.hidden)
                                        .map(|g| g.name.clone())
                                        .unwrap_or_default()
                                };
                                if let Some(grp) = ps.groups.iter().find(|g| g.name == target_grp) {
                                    active_group = grp.name.clone();
                                    active_node = grp.now.clone();
                                    active_delay = ps.nodes.get(&grp.now).and_then(|n| n.delay);
                                }
                            }
                        }
                        let mesh_online = state.overlay_mesh.easytier_runtime.total_cached_peer_count();
                        let metrics = models::LiveTrayMetrics {
                            core_running: running,
                            proxy_mode: settings.proxy_mode.clone(),
                            up_bps,
                            down_bps,
                            active_connections: conn_count,
                            active_group,
                            active_node,
                            active_delay_ms: active_delay,
                            mesh_peers_online: mesh_online,
                            updated_at_ms: now_ms,
                        };
                        if let Ok(mut g) = state.live_tray_metrics.write() {
                            *g = metrics.clone();
                        }
                        if settings.tray_config.status_tray_enabled {
                            let h_st = app_handle_for_conn.clone();
                            let s_cl = settings.clone();
                            let _ = app_handle_for_conn.run_on_main_thread(move || {
                                tray_status_icon::reconcile_status_tray(&h_st, &s_cl, &metrics);
                            });
                        }
                    }
                }
            });

            // The managed core is always started with the desktop app. This is
            // independent from the user's System Proxy and TUN switches, which
            // remain opt-in and are reconciled separately after the core starts.
            let mut initial_settings = storage::load_settings(&base_for_setup);
            if !initial_settings.auto_start_core {
                initial_settings.auto_start_core = true;
                let _ = storage::save_settings(&base_for_setup, &initial_settings);
            }
            // Read-only startup drift check: never modifies user configs or kills running processes.
            {
                let base_for_drift = base_for_setup.clone();
                let drift_port = initial_settings.mixed_port;
                let app_handle_drift = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Ok(drift_msg) = tokio::task::spawn_blocking(move || {
                        let rules = storage::load_app_rules(&base_for_drift);
                        let env = app_proxy_sync::AppProxySyncEnv::from_system(&rules);
                        let msg = app_proxy_sync::inspect_startup_drift(&base_for_drift, &env, drift_port);
                        if let Some(ref m) = msg {
                            startup::append_startup_log(&base_for_drift, m);
                        }
                        msg
                    })
                    .await
                    {
                        if let Ok(mut slot) = app_handle_drift
                            .state::<AppState>()
                            .startup_app_proxy_drift
                            .lock()
                        {
                            *slot = drift_msg;
                        }
                        let _ = app_handle_drift
                            .emit("prismline://app-proxy-sync-updated", "startup-drift");
                    }
                });
            }
            let app_handle_core = app.handle().clone();
            let base_for_core = base_for_setup.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                let store = storage::load_profile_store(&base_for_core);
                let has_config = store.active_id.is_some()
                    || storage::runtime_config_path(&base_for_core).is_file();
                if !has_config {
                    startup::append_startup_log(
                        &base_for_core,
                        "auto-start-core skipped: no active profile or runtime-config",
                    );
                    return;
                }
                let state = app_handle_core.state::<AppState>();
                let s = storage::load_settings(&base_for_core);
                if !state.mihomo.status(&base_for_core, &s).running {
                    match commands::start_core_in_dir(&base_for_core, &state).await {
                        Ok(st) => {
                            startup::append_startup_log(
                                &base_for_core,
                                &format!(
                                    "auto-start-core succeeded pid={:?} mixed={} ctrl={}",
                                    st.pid, st.mixed_port, st.controller_port
                                ),
                            );
                        }
                        Err(err) => {
                            startup::append_startup_log(
                                &base_for_core,
                                &format!("auto-start-core failed: {}", err),
                            );
                        }
                    }
                    tray::refresh_tray(&app_handle_core);
                    let _ = app_handle_core
                        .emit("prismline://state-changed", "auto-start-core");
                }
            });

            // Default Windows network baseline audit on app launch / silent autostart.
            if initial_settings.auto_run_baseline_audit && !storage::is_isolated_data_dir(&base_for_setup) {
                let app_handle_audit = app.handle().clone();
                let base_for_audit = base_for_setup.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
                    let s = storage::load_settings(&base_for_audit);
                    if !s.auto_run_baseline_audit {
                        return;
                    }
                    let b_run = base_for_audit.clone();
                    match tokio::task::spawn_blocking(move || toolbox::run_six_layer_audit_in_dir(&b_run, &s)).await {
                        Ok(report) => {
                            if !storage::load_settings(&base_for_audit).auto_run_baseline_audit {
                                return;
                            }
                            startup::append_startup_log(
                                &base_for_audit,
                                &format!(
                                    "auto-baseline-audit done overall={} checks={} ports={}",
                                    report.overall,
                                    report.items.len(),
                                    report.active_ports.len()
                                ),
                            );
                            let mut stored = false;
                            if let Ok(mut guard) = app_handle_audit.state::<AppState>().latest_audit_report.lock() {
                                let should_replace = guard
                                    .as_ref()
                                    .is_none_or(|cur| report.checked_at >= cur.checked_at);
                                if should_replace {
                                    *guard = Some(report.clone());
                                    stored = true;
                                }
                            }
                            if stored {
                                let _ = app_handle_audit.emit("prismline://audit-updated", &report);
                            }
                        }
                        Err(e) => {
                            startup::append_startup_log(
                                &base_for_audit,
                                &format!("auto-baseline-audit failed: {}", e),
                            );
                        }
                    }
                });
            }

            // Silently auto-start configured EasyTier instances, config-server, Mode A, and Tailscale with 3-round backoff retry.
            let app_handle_et = app.handle().clone();
            let base_for_et = base_for_setup.clone();
            tauri::async_runtime::spawn(async move {
                if storage::is_isolated_data_dir(&base_for_et) {
                    return;
                }
                let backoff_ms = [800u64, 2500u64, 5000u64];
                let mut started_any_ever = false;
                let mut cfg_srv_done = false;
                let mut mode_a_done = false;
                let mut tailscale_done = false;
                let mut done_net_ids = std::collections::HashSet::<String>::new();

                for (round, delay) in backoff_ms.iter().enumerate() {
                    tokio::time::sleep(std::time::Duration::from_millis(*delay)).await;
                    let cfg = overlay_mesh::load_overlay_mesh_config(&base_for_et);
                    let state = app_handle_et.state::<AppState>();
                    let mut round_started = false;
                    let mut any_pending = false;

                    if let Some(bin) =
                        overlay_mesh::discover_easytier_binary(&base_for_et, &cfg.easytier_binary_path)
                    {
                        if cfg.easytier_config_server_enabled
                            && !cfg.easytier_config_server.trim().is_empty()
                        {
                            if !cfg_srv_done
                                && !state
                                    .overlay_mesh
                                    .easytier_runtime
                                    .is_instance_running(easytier::EASYTIER_CONFIG_SERVER_ID)
                            {
                                let cfg_dir = if cfg.easytier_config_dir.trim().is_empty() {
                                    base_for_et.join("easytier").join("config.d")
                                } else {
                                    std::path::PathBuf::from(cfg.easytier_config_dir.trim())
                                };
                                let log_dir = if cfg.easytier_log_dir.trim().is_empty() {
                                    base_for_et.join("easytier").join("logs")
                                } else {
                                    std::path::PathBuf::from(cfg.easytier_log_dir.trim())
                                };
                                match state
                                    .overlay_mesh
                                    .easytier_runtime
                                    .start_config_server_with_opts(
                                        &base_for_et,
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
                                {
                                    Ok(port) => {
                                        cfg_srv_done = true;
                                        round_started = true;
                                        startup::append_startup_log(
                                            &base_for_et,
                                            &format!(
                                                "auto-start-easytier started round={} id=__config_server__ port={}",
                                                round + 1,
                                                port
                                            ),
                                        );
                                    }
                                    Err(e) => {
                                        any_pending = true;
                                        state
                                            .overlay_mesh
                                            .easytier_runtime
                                            .record_start_error(easytier::EASYTIER_CONFIG_SERVER_ID, e.clone());
                                        startup::append_startup_log(
                                            &base_for_et,
                                            &format!(
                                                "auto-start-easytier failed round={} id=__config_server__ err={}",
                                                round + 1,
                                                e
                                            ),
                                        );
                                    }
                                }
                            } else {
                                cfg_srv_done = true;
                            }
                        } else {
                            for net in &cfg.easytier_networks {
                                if !net.auto_start || net.network_name.trim().is_empty() {
                                    continue;
                                }
                                if done_net_ids.contains(&net.id)
                                    || state.overlay_mesh.easytier_runtime.is_instance_running(&net.id)
                                {
                                    done_net_ids.insert(net.id.clone());
                                    continue;
                                }
                                match state
                                    .overlay_mesh
                                    .easytier_runtime
                                    .start_instance(
                                        &base_for_et,
                                        net,
                                        &bin,
                                        &cfg.easytier_run_mode,
                                        &cfg.easytier_log_level,
                                    )
                                    .await
                                {
                                    Ok(port) => {
                                        done_net_ids.insert(net.id.clone());
                                        round_started = true;
                                        startup::append_startup_log(
                                            &base_for_et,
                                            &format!(
                                                "auto-start-easytier started round={} id={} port={}",
                                                round + 1,
                                                net.id,
                                                port
                                            ),
                                        );
                                    }
                                    Err(e) => {
                                        any_pending = true;
                                        let latest_cfg = overlay_mesh::load_overlay_mesh_config(&base_for_et);
                                        if latest_cfg.easytier_networks.iter().any(|n| n.id == net.id) {
                                            state
                                                .overlay_mesh
                                                .easytier_runtime
                                                .record_start_error(&net.id, e.clone());
                                        }
                                        startup::append_startup_log(
                                            &base_for_et,
                                            &format!(
                                                "auto-start-easytier failed round={} id={} err={}",
                                                round + 1,
                                                net.id,
                                                e
                                            ),
                                        );
                                    }
                                }
                            }
                        }

                        if cfg.managed_easytier_enabled
                            && cfg.effective_easytier_coexist_enabled()
                            && cfg.mode == "single_tun_userspace"
                            && !mode_a_done
                        {
                            let s = storage::load_settings(&base_for_et);
                            if state.mihomo.status(&base_for_et, &s).running {
                                if let Ok(_tx) = state.tx_lock.try_lock() {
                                    match state.overlay_mesh.reconcile(&base_for_et, &cfg).await {
                                        Ok(()) => {
                                            mode_a_done = true;
                                            round_started = true;
                                        }
                                        Err(e) => {
                                            any_pending = true;
                                            startup::append_startup_log(
                                                &base_for_et,
                                                &format!(
                                                    "auto-start-easytier failed round={} id=__mode_a__ err={}",
                                                    round + 1,
                                                    e
                                                ),
                                            );
                                        }
                                    }
                                } else {
                                    any_pending = true;
                                }
                            } else {
                                any_pending = true;
                            }
                        }
                    }

                    if cfg.tailscale_auto_start && !tailscale_done {
                        let mgr_for_ts = std::sync::Arc::clone(&state.overlay_mesh);
                        let base_for_ts = base_for_et.clone();
                        match tokio::task::spawn_blocking(move || mgr_for_ts.run_tailscale_action_managed(&base_for_ts, "up")).await {
                            Ok(Ok(_)) => {
                                tailscale_done = true;
                                round_started = true;
                                startup::append_startup_log(
                                    &base_for_et,
                                    &format!("auto-start-tailscale succeeded round={}", round + 1),
                                );
                            }
                            Ok(Err(e)) => {
                                any_pending = true;
                                startup::append_startup_log(
                                    &base_for_et,
                                    &format!("auto-start-tailscale failed round={} err={}", round + 1, e),
                                );
                            }
                            Err(e) => {
                                any_pending = true;
                                startup::append_startup_log(
                                    &base_for_et,
                                    &format!("auto-start-tailscale task panic round={}: {}", round + 1, e),
                                );
                            }
                        }
                    }

                    if round_started {
                        started_any_ever = true;
                        tray::refresh_tray(&app_handle_et);
                        let _ = app_handle_et
                            .emit("prismline://state-changed", "auto-start-easytier");
                    }
                    if !any_pending {
                        break;
                    }
                }
                if !started_any_ever {
                    let _ = app_handle_et
                        .emit("prismline://state-changed", "auto-start-easytier-settled");
                }
            });

            // Lightweight background EasyTier throughput sampler so 1m/1h/24h charts stay populated across pages.
            let app_handle_et_hist = app.handle().clone();
            let base_for_et_hist = base_for_setup.clone();
            tauri::async_runtime::spawn(async move {
                let state = app_handle_et_hist.state::<AppState>();
                state.overlay_mesh.easytier_runtime.ensure_history_loaded(&base_for_et_hist);
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                    if !state.overlay_mesh.easytier_runtime.has_any_running() {
                        continue;
                    }
                    let cfg = overlay_mesh::load_overlay_mesh_config(&base_for_et_hist);
                    let et_bin = overlay_mesh::discover_easytier_binary(
                        &base_for_et_hist,
                        &cfg.easytier_binary_path,
                    );
                    let et_cli = easytier::discover_easytier_cli_binary(
                        &base_for_et_hist,
                        &cfg.easytier_cli_path,
                        et_bin.as_deref(),
                    );
                    if let Some(cli) = et_cli {
                        let mgr = state.overlay_mesh.clone();
                        let b = base_for_et_hist.clone();
                        let portal = cfg.easytier_rpc_portal.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            let _ = mgr.easytier_runtime.collect_instance_runtimes_with_portal(
                                Some(&cli),
                                false,
                                Some(portal.as_str()),
                            );
                            mgr.easytier_runtime.flush_history_if_due(&b, false);
                        })
                        .await;
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == FLOATING_WIDGET_LABEL {
                    let app = window.app_handle().clone();
                    let _ = window.hide();
                    api.prevent_close();
                    tauri::async_runtime::spawn(async move {
                        let base = storage::app_data_dir();
                        let state = app.state::<AppState>();
                        let _ = commands::mutate_settings_in_dir(&base, &state, |s| {
                            s.floating_widget_enabled = false;
                        })
                        .await;
                        tray::refresh_tray(&app);
                        let _ = app.emit("prismline://state-changed", "floating-widget-closed");
                    });
                    return;
                }
                let s = storage::load_settings(&storage::app_data_dir());
                if s.close_to_tray {
                    let _ = window.hide();
                    api.prevent_close();
                } else {
                    if let Some(fw) = window.app_handle().get_webview_window(FLOATING_WIDGET_LABEL) {
                        let _ = fw.destroy();
                    }
                    let base = storage::app_data_dir();
                    let state = window.app_handle().state::<AppState>();
                    // Stop hotkeys BEFORE clearing system proxy so queued WM_HOTKEY cannot mutate during teardown.
                    state.hotkeys.stop();
                    let _ = sysproxy::reconcile_system_proxy_if_live_app_dir(&base, &s, false);
                    state.pac_server.stop();
                    let _ = state.traffic_stats.flush_if_dirty();
                    state.overlay_mesh.stop();
                    state.multipath_mux.stop();
                    state.rate_limiter.stop_all();
                    state.probe_worker.stop();
                    let _ = state.mihomo.stop();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::window_minimize_cmd,
            commands::window_toggle_maximize_cmd,
            commands::window_is_maximized_cmd,
            commands::window_start_dragging_cmd,
            commands::window_close_cmd,
            commands::get_settings,
            commands::save_settings_cmd,
            commands::get_font_inventory_cmd,
            commands::import_custom_font_cmd,
            commands::read_custom_font_data_url_cmd,
            commands::delete_custom_font_cmd,
            commands::list_profiles_cmd,
            commands::import_profile_yaml_cmd,
            commands::import_profile_url_cmd,
            commands::get_profile_yaml_cmd,
            commands::save_profile_yaml_cmd,
            commands::activate_profile_cmd,
            commands::delete_profile_cmd,
            commands::update_profile_url_cmd,
            commands::get_runtime_yaml_cmd,
            commands::get_parsed_rules_cmd,
            commands::list_chains_cmd,
            commands::save_chain_cmd,
            commands::delete_chain_cmd,
            commands::list_app_rules_cmd,
            commands::save_app_rule_cmd,
            commands::delete_app_rule_cmd,
            commands::get_app_proxy_sync_snapshot_cmd,
            commands::set_app_proxy_sync_managed_cmd,
            commands::sync_app_proxy_configs_cmd,
            commands::scan_installed_apps_cmd,
            commands::scan_running_processes_cmd,
            commands::resolve_shortcut_cmd,
            commands::extract_app_icon_cmd,
            commands::get_core_status_cmd,
            commands::start_core_cmd,
            commands::stop_core_cmd,
            commands::get_proxies_snapshot_cmd,
            commands::select_proxy_cmd,
            commands::test_proxy_delay_cmd,
            commands::test_group_delay_cmd,
            commands::probe_proxy_node_ippure_cmd,
            commands::get_cached_node_ippure_cmd,
            commands::launch_proxied_terminal_cmd,
            commands::get_connections_cmd,
            commands::get_system_connections_cmd,
            commands::close_connection_cmd,
            commands::close_process_connections_cmd,
            commands::get_core_logs_cmd,
            commands::get_windivert_status_cmd,
            commands::set_windivert_running_cmd,
            commands::run_six_layer_audit_cmd,
            commands::get_latest_six_layer_audit_cmd,
            commands::set_overlay_autostart_cmd,
            commands::get_startup_privilege_snapshot_cmd,
            commands::reconcile_startup_registration_cmd,
            commands::restart_as_admin_cmd,
            commands::apply_first_launch_privilege_setup_cmd,
            commands::execute_safe_repair_cmd,
            commands::rollback_repair_snapshot_cmd,
            commands::list_repair_snapshots_cmd,
            commands::run_connectivity_matrix_cmd,
            commands::validate_custom_probe_url_cmd,
            commands::check_exit_ip_cmd,
            commands::get_live_telemetry_cmd,
            commands::probe_egress_and_ai_cmd,
            commands::get_traffic_stats_cmd,
            commands::clear_traffic_stats_cmd,
            commands::reorder_profiles_cmd,
            commands::update_profile_info_cmd,
            commands::list_user_rules_cmd,
            commands::save_user_rules_cmd,
            commands::save_user_rule_cmd,
            commands::delete_user_rule_cmd,
            commands::preview_app_injected_rules_cmd,
            commands::get_rule_providers_cmd,
            commands::update_rule_provider_cmd,
            commands::get_proxy_providers_cmd,
            commands::update_proxy_provider_cmd,
            commands::healthcheck_proxy_provider_cmd,
            commands::get_geo_assets_cmd,
            commands::check_mihomo_update_cmd,
            commands::probe_dns_hijack_cmd,
            commands::probe_target_latency_cmd,
            commands::run_deep_net_probes_cmd,
            commands::list_uwp_loopback_cmd,
            commands::list_nic_metrics_cmd,
            commands::set_nic_metric_cmd,
            commands::swap_nic_metrics_cmd,
            commands::flush_fakeip_cache_cmd,
            commands::update_geo_databases_cmd,
            commands::open_data_dir_cmd,
            commands::get_app_logs_cmd,
            commands::clear_core_logs_cmd,
            commands::clear_app_logs_cmd,
            commands::take_pending_deep_link_cmd,
            commands::import_local_profile_file_cmd,
            commands::export_profile_yaml_to_file_cmd,
            commands::export_local_backup_to_file_cmd,
            commands::import_local_backup_from_file_cmd,
            commands::export_diagnostic_bundle_cmd,
            commands::import_custom_wallpaper_cmd,
            commands::clear_custom_wallpaper_cmd,
            commands::read_custom_wallpaper_data_url_cmd,
            commands::export_local_backup_cmd,
            commands::import_local_backup_cmd,
            commands::webdav_upload_backup_cmd,
            commands::webdav_list_backups_cmd,
            commands::webdav_restore_backup_cmd,
            commands::get_proxy_pool_cmd,
            commands::save_proxy_pool_cmd,
            commands::batch_assign_proxy_pool_cmd,
            commands::start_proxy_pool_engine_cmd,
            commands::probe_proxy_pool_cmd,
            commands::get_node_monitor_snapshot_cmd,
            commands::save_node_monitor_config_cmd,
            commands::probe_node_monitor_target_cmd,
            commands::run_node_monitor_bandwidth_cmd,
            commands::clear_node_monitor_logs_cmd,
            commands::evaluate_node_monitor_switch_cmd,
            commands::get_link_aggregation_snapshot_cmd,
            commands::save_link_aggregation_config_cmd,
            commands::set_link_aggregation_running_cmd,
            commands::run_link_aggregation_selftest_cmd,
            commands::reset_link_aggregation_quarantine_cmd,
            commands::get_overlay_mesh_snapshot_cmd,
            commands::save_overlay_mesh_config_cmd,
            commands::set_managed_easytier_running_cmd,
            commands::ping_overlay_peer_cmd,
            commands::preview_overlay_yaml_rules_cmd,
            commands::start_easytier_instance_cmd,
            commands::stop_easytier_instance_cmd,
            commands::start_easytier_config_server_cmd,
            commands::stop_easytier_config_server_cmd,
            commands::get_easytier_vpn_portal_cmd,
            commands::render_easytier_toml_cmd,
            commands::parse_easytier_import_cmd,
            commands::check_easytier_release_cmd,
            commands::install_easytier_release_cmd,
            commands::install_easytier_virtual_nic_cmd,
            commands::check_tailscale_installer_cmd,
            commands::install_tailscale_virtual_nic_cmd,
            commands::tailscale_action_cmd,
            commands::get_pac_script_preview_cmd,
            commands::set_floating_widget_visible_cmd,
            commands::save_floating_widget_position_cmd,
            commands::show_main_window_cmd,
            commands::cycle_proxy_mode_cmd,
            commands::get_service_status_cmd,
            commands::install_prismline_service_cmd,
            commands::uninstall_prismline_service_cmd,
            commands::list_overrides_cmd,
            commands::get_override_content_cmd,
            commands::save_override_cmd,
            commands::toggle_override_enabled_cmd,
            commands::delete_override_cmd,
            commands::reorder_overrides_cmd,
            commands::preview_overrides_diff_cmd,
            commands::save_override_rendered_yaml_cmd,
            commands::simulate_rule_match_cmd,
            commands::query_mihomo_dns_cmd,
            commands::get_url_scheme_status_cmd,
            commands::set_url_scheme_enabled_cmd,
            commands::download_and_verify_mihomo_cmd,
            commands::check_app_release_cmd,
            commands::list_custom_nodes_cmd,
            commands::preview_parse_proxy_uris_cmd,
            commands::import_custom_node_uris_cmd,
            commands::save_custom_node_cmd,
            commands::delete_custom_node_cmd,
            commands::save_custom_app_proxy_sync_cmd,
            commands::delete_custom_app_proxy_sync_cmd,
            commands::import_custom_app_icon_cmd,
            commands::reset_custom_app_icon_cmd,
            commands::get_custom_app_icon_data_url_cmd,
            commands::resize_floating_widget_cmd,
            commands::set_floating_widget_mode_cmd,
            commands::reset_floating_widget_position_cmd,
            commands::list_log_archives_cmd,
            commands::read_log_archive_cmd,
            commands::clear_log_cache_cmd,
            commands::list_local_backups_cmd,
            commands::save_local_backup_to_dir_cmd,
            commands::delete_local_backup_cmd,
            commands::open_local_backup_dir_cmd,
            commands::webdav_list_backup_entries_cmd,
            commands::run_route_trace_cmd,
            commands::run_bandwidth_speedtest_cmd,
            commands::check_all_updates_cmd,
            commands::test_github_mirrors_cmd,
            commands::get_live_tray_metrics_cmd,
        ]);

    match builder.build(tauri::generate_context!()) {
        Ok(app) => app.run(move |app_handle, event| {
            match event {
                tauri::RunEvent::ExitRequested { api, code, .. } => {
                    if code.is_none() && LIGHTWEIGHT_MODE_ACTIVE.load(Ordering::Acquire) {
                        api.prevent_exit();
                    }
                }
                tauri::RunEvent::Exit => {
                    if is_primary_for_exit.load(Ordering::Acquire) {
                        if let Some(fw) = app_handle.get_webview_window(FLOATING_WIDGET_LABEL) {
                            let _ = fw.destroy();
                        }
                        let keep_core = KEEP_CORE_ON_EXIT.load(Ordering::Acquire);
                        let s = storage::load_settings(&base_for_exit);
                        hotkeys_for_exit.stop();
                        pac_for_exit.stop();
                        let _ = traffic_for_exit.flush_if_dirty();
                        overlay_for_exit
                            .easytier_runtime
                            .flush_history_if_due(&base_for_exit, true);
                        mux_for_exit.stop();
                        rate_for_exit.stop_all();
                        probe_for_exit.stop();
                        if keep_core {
                            let disarmed = startup::disarm_kill_on_close_job();
                            startup::append_startup_log(
                                &base_for_exit,
                                &format!(
                                    "keep-core exit: disarm_kill_on_close_job={} (detaching mihomo and easytier)",
                                    disarmed
                                ),
                            );
                            overlay_for_exit.detach_all_for_keep_alive();
                            mihomo_for_exit.detach_for_keep_alive();
                        } else {
                            let _ = sysproxy::reconcile_system_proxy_if_live_app_dir(
                                &base_for_exit,
                                &s,
                                false,
                            );
                            overlay_for_exit.stop();
                            let _ = mihomo_for_exit.stop();
                        }
                    }
                }
                _ => {}
            }
        }),
        Err(err) => {
            startup::append_startup_log(&base_dir, &format!("FATAL builder.build failed: {}", err));
            let log_file = startup::startup_log_path(&base_dir);
            let dialog_body = format!(
                "Prismline 无法启动：\n\n{}\n\n诊断日志已写入：\n{}",
                err,
                log_file.display()
            );
            startup::show_fatal_error_dialog("Prismline 启动失败", &dialog_body);
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod floating_widget_tests {
    use super::clamp_floating_widget_coord;

    #[test]
    fn clamp_floating_widget_coord_bounds_extreme_values() {
        assert_eq!(clamp_floating_widget_coord(-99999), -16000);
        assert_eq!(clamp_floating_widget_coord(99999), 16000);
        assert_eq!(clamp_floating_widget_coord(120), 120);
    }
}
