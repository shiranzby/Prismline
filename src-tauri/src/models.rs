use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum UiMode {
    Simple,
    Advanced,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum EngineMode {
    RuleInject,
    WinDivert,
    OnDemandTun,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FontPreference {
    Auto,
    BuiltinHarmony,
    SystemPingFang,
    CustomImported,
    SystemYaHei,
    SystemCustom,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FontSettings {
    pub preference: FontPreference,
    pub custom_font_id: Option<String>,
    #[serde(default)]
    pub system_font_family: Option<String>,
    pub font_size: u16,
    pub font_weight: u16,
    pub clear_type_sharp: bool,
}

impl Default for FontSettings {
    fn default() -> Self {
        Self {
            preference: FontPreference::Auto,
            custom_font_id: None,
            system_font_family: None,
            font_size: 14,
            font_weight: 400,
            clear_type_sharp: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfig {
    pub url: String,
    pub username: String,
    pub password: String,
    pub backup_path: String,
}

impl Default for WebDavConfig {
    fn default() -> Self {
        Self {
            url: "https://dav.jianguoyun.com/dav/".to_string(),
            username: String::new(),
            password: String::new(),
            backup_path: "Prismline".to_string(),
        }
    }
}

fn default_accent_color() -> String {
    "#006FEE".to_string()
}

fn default_sidebar_style() -> String {
    "solid".to_string()
}

fn default_sidebar_width() -> u16 {
    228
}

fn default_geodata_loader() -> String {
    "standard".to_string()
}

fn default_geo_update_interval_hours() -> u16 {
    24
}

fn default_nav_order() -> Vec<String> {
    vec![
        "dashboard",
        "proxies",
        "node_monitor",
        "chains",
        "proxy_pool",
        "link_aggregation",
        "overlay_mesh",
        "apps",
        "profiles",
        "connections",
        "traffic",
        "rules",
        "resources",
        "toolbox",
        "logs",
        "settings",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_dashboard_widgets() -> Vec<String> {
    vec![
        "route_entry",
        "core_guard",
        "live_status",
        "egress_ai",
        "proxy_quick_switch",
        "quick_metrics",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

pub fn default_dashboard_subfields() -> Vec<String> {
    vec![
        "route_mode",
        "route_group_node",
        "route_profile",
        "route_mixed_port",
        "guard_engine",
        "guard_ipv6",
        "guard_dns",
        "egress_ip_geo",
        "egress_risk_tags",
        "egress_purity_map",
        "egress_ai_badges",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

pub fn default_profile_card_fields() -> Vec<String> {
    // By user request (#5), `url` and `counts` are hidden by default.
    vec![
        "name",
        "updateBtn",
        "deleteBtn",
        "moreMenu",
        "trafficText",
        "updatedAt",
        "progressBar",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

pub fn default_traffic_widgets() -> Vec<String> {
    vec!["summary_cards", "trend_chart", "breakdown_table"]
        .into_iter()
        .map(String::from)
        .collect()
}

pub fn default_toolbox_widgets() -> Vec<String> {
    vec![
        "env_audit",
        "nic_metric",
        "exit_matrix",
        "dns_latency",
        "deep_probes",
        "terminal_proxy",
        "kernel_maintenance",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_layout_schema_version() -> u8 {
    7
}

fn default_log_max_lines() -> usize {
    1000
}

fn default_log_rotate_max_files() -> usize {
    5
}

fn default_log_rotate_max_mb() -> u32 {
    5
}

fn default_github_mirror_mode() -> String {
    "auto".to_string()
}

fn default_github_mirror_prefixes() -> Vec<String> {
    crate::github_mirror::default_github_mirror_prefixes()
}

fn default_floating_mode() -> String {
    "compact".to_string()
}

fn default_floating_compact_fields() -> Vec<String> {
    vec![
        "speed".to_string(),
        "mode".to_string(),
        "sysproxy".to_string(),
    ]
}

fn default_floating_full_fields() -> Vec<String> {
    vec![
        "speed",
        "traffic",
        "mode",
        "group_node",
        "delay",
        "connections",
        "mesh",
        "graph",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_floating_bg_opacity() -> u8 {
    88
}

fn default_floating_blur_px() -> u8 {
    14
}

fn default_floating_border_radius() -> u8 {
    14
}

fn default_floating_theme_mode() -> String {
    "auto".to_string()
}

fn default_floating_scale() -> f64 {
    1.0
}

fn default_tray_left_click_action() -> String {
    "show_window".to_string()
}

fn default_tray_tooltip_fields() -> Vec<String> {
    vec!["status", "speed", "node", "delay", "connections"]
        .into_iter()
        .map(String::from)
        .collect()
}

fn default_status_tray_mode() -> String {
    "speed".to_string()
}

fn default_status_tray_refresh_ms() -> u64 {
    1500
}

fn default_tray_proxy_groups_mode() -> String {
    "inline".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModuleToggleItem {
    pub id: String,
    #[serde(default = "default_true")]
    pub visible: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub span: Option<u8>,
}

pub fn default_sidebar_status_fields() -> Vec<ModuleToggleItem> {
    let entries = [
        ("sys_proxy", true),
        ("dns_mode", true),
        ("active_group", false),
        ("active_node", true),
        ("active_delay", false),
        ("mesh_status", false),
        ("live_speed", true),
        ("session_traffic", false),
        ("connections", false),
    ];
    entries
        .iter()
        .map(|(id, visible)| ModuleToggleItem {
            id: (*id).to_string(),
            visible: *visible,
            span: None,
        })
        .collect()
}

pub fn default_traffic_table_columns() -> Vec<ModuleToggleItem> {
    vec![
        "download",
        "upload",
        "total",
        "connections",
        "avg_speed",
        "share_ratio",
        "meta",
    ]
    .into_iter()
    .map(|id| ModuleToggleItem {
        id: id.to_string(),
        visible: true,
        span: None,
    })
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FloatingWidgetConfig {
    #[serde(default = "default_floating_mode")]
    pub mode: String,
    #[serde(default = "default_floating_compact_fields")]
    pub compact_fields: Vec<String>,
    #[serde(default = "default_floating_full_fields")]
    pub full_fields: Vec<String>,
    #[serde(default = "default_floating_bg_opacity")]
    pub bg_opacity: u8,
    #[serde(default = "default_floating_blur_px")]
    pub blur_px: u8,
    #[serde(default = "default_floating_border_radius")]
    pub border_radius: u8,
    #[serde(default = "default_floating_theme_mode")]
    pub theme_mode: String,
    #[serde(default = "default_floating_scale")]
    pub scale: f64,
    #[serde(default = "default_true")]
    pub show_graph: bool,
    #[serde(default)]
    pub locked: bool,
}

impl Default for FloatingWidgetConfig {
    fn default() -> Self {
        Self {
            mode: default_floating_mode(),
            compact_fields: default_floating_compact_fields(),
            full_fields: default_floating_full_fields(),
            bg_opacity: default_floating_bg_opacity(),
            blur_px: default_floating_blur_px(),
            border_radius: default_floating_border_radius(),
            theme_mode: default_floating_theme_mode(),
            scale: default_floating_scale(),
            show_graph: true,
            locked: false,
        }
    }
}

impl Eq for FloatingWidgetConfig {}

impl FloatingWidgetConfig {
    pub fn normalize(&mut self) {
        self.mode = if self.mode.trim().eq_ignore_ascii_case("full") {
            "full".to_string()
        } else {
            "compact".to_string()
        };
        let allowed = [
            "speed",
            "traffic",
            "mode",
            "sysproxy",
            "group_node",
            "delay",
            "connections",
            "mesh",
            "graph",
        ];
        self.compact_fields.retain(|f| allowed.contains(&f.as_str()));
        self.full_fields.retain(|f| allowed.contains(&f.as_str()));
        if self.compact_fields.is_empty() {
            self.compact_fields = default_floating_compact_fields();
        }
        if self.full_fields.is_empty() {
            self.full_fields = default_floating_full_fields();
        }
        self.bg_opacity = self.bg_opacity.min(100);
        self.blur_px = self.blur_px.min(40);
        self.border_radius = self.border_radius.min(32);
        self.theme_mode = match self.theme_mode.trim().to_ascii_lowercase().as_str() {
            "light" => "light".to_string(),
            "dark" => "dark".to_string(),
            _ => "auto".to_string(),
        };
        if !self.scale.is_finite() {
            self.scale = 1.0;
        }
        self.scale = self.scale.clamp(0.75, 1.5);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct TrayCustomization {
    #[serde(default = "default_tray_left_click_action")]
    pub left_click_action: String,
    #[serde(default = "default_true")]
    pub show_mode_items: bool,
    #[serde(default = "default_true")]
    pub show_profile_submenu: bool,
    #[serde(default = "default_true")]
    pub show_group_submenu: bool,
    #[serde(default = "default_true")]
    pub show_overlay_item: bool,
    #[serde(default = "default_true")]
    pub show_floating_item: bool,
    #[serde(default = "default_true")]
    pub show_link_agg_item: bool,
    #[serde(default = "default_true")]
    pub show_proxy_pool_item: bool,
    #[serde(default = "default_true")]
    pub show_open_dir_item: bool,
    #[serde(default = "default_tray_proxy_groups_mode")]
    pub proxy_groups_mode: String,
    #[serde(default = "default_tray_tooltip_fields")]
    pub tooltip_fields: Vec<String>,
    #[serde(default)]
    pub status_tray_enabled: bool,
    #[serde(default = "default_status_tray_mode")]
    pub status_tray_mode: String,
    #[serde(default = "default_status_tray_refresh_ms")]
    pub status_tray_refresh_ms: u64,
}

impl Default for TrayCustomization {
    fn default() -> Self {
        Self {
            left_click_action: default_tray_left_click_action(),
            show_mode_items: true,
            show_profile_submenu: true,
            show_group_submenu: true,
            show_overlay_item: true,
            show_floating_item: true,
            show_link_agg_item: true,
            show_proxy_pool_item: true,
            show_open_dir_item: true,
            proxy_groups_mode: default_tray_proxy_groups_mode(),
            tooltip_fields: default_tray_tooltip_fields(),
            status_tray_enabled: false,
            status_tray_mode: default_status_tray_mode(),
            status_tray_refresh_ms: default_status_tray_refresh_ms(),
        }
    }
}

impl TrayCustomization {
    pub fn normalize(&mut self) {
        self.left_click_action = match self.left_click_action.trim().to_ascii_lowercase().as_str() {
            "toggle_floating" => "toggle_floating".to_string(),
            "cycle_sysproxy" => "cycle_sysproxy".to_string(),
            "cycle_mode" => "cycle_mode".to_string(),
            _ => "show_window".to_string(),
        };
        let allowed_tt = ["status", "speed", "node", "delay", "connections", "mesh"];
        self.tooltip_fields.retain(|f| allowed_tt.contains(&f.as_str()));
        if self.tooltip_fields.is_empty() {
            self.tooltip_fields = default_tray_tooltip_fields();
        }
        self.status_tray_mode = match self.status_tray_mode.trim().to_ascii_lowercase().as_str() {
            "delay" => "delay".to_string(),
            "connections" => "connections".to_string(),
            "speed_delay" => "speed_delay".to_string(),
            _ => "speed".to_string(),
        };
        self.status_tray_refresh_ms = self.status_tray_refresh_ms.clamp(1000, 10000);
        self.proxy_groups_mode = match self.proxy_groups_mode.trim().to_ascii_lowercase().as_str() {
            "nested" => "nested".to_string(),
            _ => "inline".to_string(),
        };
    }
}

pub fn default_log_visible_fields() -> Vec<String> {
    vec![
        "time",
        "source",
        "level",
        "protocol",
        "src",
        "arrow",
        "dst",
        "rule",
        "group",
        "node",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_wallpaper_mode() -> String {
    "none".to_string()
}

fn default_wallpaper_preset() -> String {
    "aurora".to_string()
}

fn default_wallpaper_opacity() -> u8 {
    18
}

fn default_wallpaper_blur() -> u8 {
    12
}

fn default_card_opacity() -> u8 {
    100
}

fn default_card_blur() -> u8 {
    0
}

fn default_shell_opacity() -> u8 {
    92
}

fn default_scale_pct() -> u16 {
    100
}

fn default_page_title_font_size_px() -> u16 {
    16
}

fn default_card_title_font_size_px() -> u16 {
    15
}

fn default_sidebar_font_size_px() -> u16 {
    13
}

fn default_row_font_size_px() -> u16 {
    13
}

fn default_badge_font_size_px() -> u16 {
    11
}

fn default_telemetry_interval_ms() -> u64 {
    1000
}

fn default_proxy_sort_mode() -> String {
    "default".to_string()
}

fn default_proxy_card_density() -> String {
    "standard".to_string()
}

pub const PROXY_NODE_ABOVE_PURITY_IDS: [&str; 8] = [
    "title",
    "delay",
    "protocol",
    "risk",
    "location",
    "ip",
    "asn",
    "tags",
];

fn default_proxy_card_left() -> Vec<String> {
    vec!["title", "protocol", "location", "ip", "asn"]
        .into_iter()
        .map(String::from)
        .collect()
}

fn default_proxy_card_right() -> Vec<String> {
    vec!["delay", "risk", "tags"]
        .into_iter()
        .map(String::from)
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeCardLayout {
    #[serde(default)]
    pub left: Vec<String>,
    #[serde(default)]
    pub right: Vec<String>,
    #[serde(default)]
    pub hidden: Vec<String>,
    #[serde(default = "default_true")]
    pub show_purity: bool,
}

impl Default for ProxyNodeCardLayout {
    fn default() -> Self {
        Self {
            left: default_proxy_card_left(),
            right: default_proxy_card_right(),
            hidden: Vec::new(),
            show_purity: true,
        }
    }
}

impl ProxyNodeCardLayout {
    pub fn from_legacy_fields(fields: &[String]) -> Self {
        let legacy_set: std::collections::HashSet<&str> =
            fields.iter().map(|s| s.as_str()).collect();
        let legacy_above = ["protocol", "delay", "ip", "asn", "risk", "tags"];
        let hidden: Vec<String> = legacy_above
            .iter()
            .filter(|id| !legacy_set.contains(**id))
            .map(|id| (*id).to_string())
            .collect();
        let left: Vec<String> = default_proxy_card_left()
            .into_iter()
            .filter(|id| !hidden.contains(id))
            .collect();
        let right: Vec<String> = default_proxy_card_right()
            .into_iter()
            .filter(|id| !hidden.contains(id))
            .collect();
        let mut out = Self {
            left,
            right,
            hidden,
            show_purity: legacy_set.contains("purity"),
        };
        out.normalize();
        out
    }

    pub fn normalize(&mut self) {
        let mut seen = std::collections::HashSet::with_capacity(PROXY_NODE_ABOVE_PURITY_IDS.len());
        let filter_col = |col: &mut Vec<String>, seen: &mut std::collections::HashSet<String>| {
            col.retain(|id| {
                PROXY_NODE_ABOVE_PURITY_IDS.contains(&id.as_str()) && seen.insert(id.clone())
            });
        };
        filter_col(&mut self.left, &mut seen);
        filter_col(&mut self.right, &mut seen);
        filter_col(&mut self.hidden, &mut seen);
        for id in default_proxy_card_left() {
            if seen.insert(id.clone()) {
                self.left.push(id);
            }
        }
        for id in default_proxy_card_right() {
            if seen.insert(id.clone()) {
                self.right.push(id);
            }
        }
    }
}

pub fn default_proxy_node_fields() -> Vec<String> {
    vec![
        "protocol",
        "delay",
        "ip",
        "asn",
        "risk",
        "tags",
        "purity",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_delay_test_timeout_ms() -> u32 {
    5000
}

fn default_delay_test_concurrency() -> u8 {
    8
}

fn default_connection_header_metrics() -> Vec<String> {
    vec![
        "relay", "nat", "jobs", "proxied", "blocked", "active", "speed", "total",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_connection_visible_fields() -> Vec<String> {
    vec![
        "icon",
        "source",
        "destination",
        "interface",
        "protocol",
        "chain",
        "speed",
        "traffic",
        "duration",
        "dns",
        "sni",
        "process",
        "rule",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_connection_layout() -> String {
    "card".to_string()
}

fn default_log_level() -> String {
    "info".to_string()
}

fn default_find_process_mode() -> String {
    "always".to_string()
}

fn default_tun_stack() -> String {
    "mixed".to_string()
}

fn default_tun_mtu() -> u16 {
    1500
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomServiceProbe {
    pub id: String,
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
}

pub fn default_dashboard_probe_ids() -> Vec<String> {
    vec!["chatgpt", "claude", "gemini"]
        .into_iter()
        .map(String::from)
        .collect()
}

pub fn default_toolbox_probe_ids() -> Vec<String> {
    vec![
        "baidu",
        "google",
        "gemini",
        "claude",
        "cursor",
        "github",
        "chatgpt",
        "cloudflare",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

fn default_app_split_mode() -> String {
    "auto".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdvancedCustomization {
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default = "default_sidebar_style")]
    pub sidebar_style: String,
    #[serde(default = "default_sidebar_width")]
    pub sidebar_width: u16,
    #[serde(default = "default_nav_order")]
    pub nav_order: Vec<String>,
    #[serde(default)]
    pub hidden_nav_items: Vec<String>,
    #[serde(default = "default_true")]
    pub show_sidebar_status_card: bool,
    #[serde(default = "default_dashboard_widgets")]
    pub dashboard_widgets: Vec<String>,
    #[serde(default = "default_dashboard_subfields")]
    pub dashboard_subfields: Vec<String>,
    #[serde(default)]
    pub dashboard_quick_group: String,
    #[serde(default = "default_profile_card_fields")]
    pub profile_card_fields: Vec<String>,
    #[serde(default = "default_traffic_widgets")]
    pub traffic_widgets: Vec<String>,
    #[serde(default = "default_toolbox_widgets")]
    pub toolbox_widgets: Vec<String>,
    #[serde(default)]
    pub layout_schema_version: u8,
    #[serde(default = "default_telemetry_interval_ms")]
    pub telemetry_interval_ms: u64,
    #[serde(default)]
    pub proxy_columns: u8,
    #[serde(default = "default_proxy_sort_mode")]
    pub proxy_sort_mode: String,
    #[serde(default = "default_proxy_card_density")]
    pub proxy_card_density: String,
    #[serde(default = "default_proxy_node_fields")]
    pub proxy_node_fields: Vec<String>,
    #[serde(default)]
    pub proxy_node_layout: Option<ProxyNodeCardLayout>,
    #[serde(default = "default_true")]
    pub auto_probe_on_hover: bool,
    #[serde(default)]
    pub auto_close_connections_on_switch: bool,
    #[serde(default = "default_delay_test_timeout_ms")]
    pub delay_test_timeout_ms: u32,
    #[serde(default = "default_delay_test_concurrency")]
    pub delay_test_concurrency: u8,
    #[serde(default = "default_connection_header_metrics")]
    pub connection_header_metrics: Vec<String>,
    #[serde(default = "default_connection_visible_fields")]
    pub connection_visible_fields: Vec<String>,
    #[serde(default = "default_connection_layout")]
    pub connection_layout: String,
    #[serde(default = "default_log_visible_fields")]
    pub log_visible_fields: Vec<String>,
    #[serde(default)]
    pub allow_lan: bool,
    #[serde(default)]
    pub ipv6: bool,
    #[serde(default = "default_log_level")]
    pub log_level: String,
    #[serde(default = "default_find_process_mode")]
    pub find_process_mode: String,
    #[serde(default = "default_true")]
    pub unified_delay: bool,
    #[serde(default = "default_true")]
    pub tcp_concurrent: bool,
    #[serde(default = "default_true")]
    pub sniffer_enabled: bool,
    #[serde(default = "default_tun_stack")]
    pub tun_stack: String,
    #[serde(default = "default_tun_mtu")]
    pub tun_mtu: u16,
    #[serde(default = "default_true")]
    pub tun_strict_route: bool,
    #[serde(default)]
    pub custom_css: String,
    #[serde(default = "default_scale_pct")]
    pub ui_scale_pct: u16,
    #[serde(default = "default_scale_pct")]
    pub font_scale_pct: u16,
    #[serde(default = "default_page_title_font_size_px")]
    pub page_title_font_size_px: u16,
    #[serde(default = "default_card_title_font_size_px")]
    pub card_title_font_size_px: u16,
    #[serde(default = "default_sidebar_font_size_px")]
    pub sidebar_font_size_px: u16,
    #[serde(default = "default_row_font_size_px")]
    pub row_font_size_px: u16,
    #[serde(default = "default_badge_font_size_px")]
    pub badge_font_size_px: u16,
    #[serde(default)]
    pub proxy_group_order: Vec<String>,
    #[serde(default)]
    pub hidden_proxy_groups: Vec<String>,
    #[serde(default)]
    pub hidden_proxy_nodes: HashMap<String, Vec<String>>,
    #[serde(default = "default_wallpaper_mode")]
    pub wallpaper_mode: String,
    #[serde(default = "default_wallpaper_preset")]
    pub wallpaper_preset: String,
    #[serde(default)]
    pub wallpaper_data_path: Option<String>,
    #[serde(default = "default_wallpaper_opacity")]
    pub wallpaper_opacity_pct: u8,
    #[serde(default = "default_wallpaper_blur")]
    pub wallpaper_blur_px: u8,
    #[serde(default = "default_card_opacity")]
    pub card_opacity_pct: u8,
    #[serde(default = "default_card_blur")]
    pub card_blur_px: u8,
    #[serde(default = "default_shell_opacity")]
    pub shell_opacity_pct: u8,
    #[serde(default = "default_dashboard_probe_ids")]
    pub dashboard_probe_ids: Vec<String>,
    #[serde(default = "default_toolbox_probe_ids")]
    pub toolbox_probe_ids: Vec<String>,
    #[serde(default)]
    pub custom_service_probes: Vec<CustomServiceProbe>,
    #[serde(default)]
    pub onboarding_dismissed: bool,
    #[serde(default)]
    pub privilege_prompt_dismissed: bool,
    #[serde(default)]
    pub geodata_mode: bool,
    #[serde(default = "default_geodata_loader")]
    pub geodata_loader: String,
    #[serde(default)]
    pub geo_auto_update: bool,
    #[serde(default = "default_geo_update_interval_hours")]
    pub geo_update_interval_hours: u16,
    #[serde(default)]
    pub geox_geoip_url: String,
    #[serde(default)]
    pub geox_geosite_url: String,
    #[serde(default)]
    pub geox_mmdb_url: String,
    #[serde(default)]
    pub geox_asn_url: String,
    #[serde(default)]
    pub page_sections: HashMap<String, Vec<ModuleToggleItem>>,
    #[serde(default = "default_sidebar_status_fields")]
    pub sidebar_status_fields: Vec<ModuleToggleItem>,
    #[serde(default = "default_traffic_table_columns")]
    pub traffic_table_columns: Vec<ModuleToggleItem>,
}

impl Default for AdvancedCustomization {
    fn default() -> Self {
        Self {
            accent_color: default_accent_color(),
            sidebar_style: default_sidebar_style(),
            sidebar_width: default_sidebar_width(),
            nav_order: default_nav_order(),
            hidden_nav_items: Vec::new(),
            show_sidebar_status_card: true,
            dashboard_widgets: default_dashboard_widgets(),
            dashboard_subfields: default_dashboard_subfields(),
            dashboard_quick_group: String::new(),
            profile_card_fields: default_profile_card_fields(),
            traffic_widgets: default_traffic_widgets(),
            toolbox_widgets: default_toolbox_widgets(),
            layout_schema_version: default_layout_schema_version(),
            telemetry_interval_ms: default_telemetry_interval_ms(),
            proxy_columns: 0,
            proxy_sort_mode: default_proxy_sort_mode(),
            proxy_card_density: default_proxy_card_density(),
            proxy_node_fields: default_proxy_node_fields(),
            proxy_node_layout: Some(ProxyNodeCardLayout::default()),
            auto_probe_on_hover: true,
            auto_close_connections_on_switch: false,
            delay_test_timeout_ms: default_delay_test_timeout_ms(),
            delay_test_concurrency: default_delay_test_concurrency(),
            connection_header_metrics: default_connection_header_metrics(),
            connection_visible_fields: default_connection_visible_fields(),
            connection_layout: default_connection_layout(),
            log_visible_fields: default_log_visible_fields(),
            allow_lan: false,
            ipv6: false,
            log_level: default_log_level(),
            find_process_mode: default_find_process_mode(),
            unified_delay: true,
            tcp_concurrent: true,
            sniffer_enabled: true,
            tun_stack: default_tun_stack(),
            tun_mtu: default_tun_mtu(),
            tun_strict_route: true,
            custom_css: String::new(),
            ui_scale_pct: default_scale_pct(),
            font_scale_pct: default_scale_pct(),
            page_title_font_size_px: default_page_title_font_size_px(),
            card_title_font_size_px: default_card_title_font_size_px(),
            sidebar_font_size_px: default_sidebar_font_size_px(),
            row_font_size_px: default_row_font_size_px(),
            badge_font_size_px: default_badge_font_size_px(),
            proxy_group_order: Vec::new(),
            hidden_proxy_groups: Vec::new(),
            hidden_proxy_nodes: HashMap::new(),
            wallpaper_mode: default_wallpaper_mode(),
            wallpaper_preset: default_wallpaper_preset(),
            wallpaper_data_path: None,
            wallpaper_opacity_pct: default_wallpaper_opacity(),
            wallpaper_blur_px: default_wallpaper_blur(),
            card_opacity_pct: default_card_opacity(),
            card_blur_px: default_card_blur(),
            shell_opacity_pct: default_shell_opacity(),
            dashboard_probe_ids: default_dashboard_probe_ids(),
            toolbox_probe_ids: default_toolbox_probe_ids(),
            custom_service_probes: Vec::new(),
            onboarding_dismissed: false,
            privilege_prompt_dismissed: false,
            geodata_mode: false,
            geodata_loader: default_geodata_loader(),
            geo_auto_update: false,
            geo_update_interval_hours: default_geo_update_interval_hours(),
            geox_geoip_url: String::new(),
            geox_geosite_url: String::new(),
            geox_mmdb_url: String::new(),
            geox_asn_url: String::new(),
            page_sections: HashMap::new(),
            sidebar_status_fields: default_sidebar_status_fields(),
            traffic_table_columns: default_traffic_table_columns(),
        }
    }
}

impl AdvancedCustomization {
    fn dedup_preserve_order(list: &mut Vec<String>) {
        let mut seen = std::collections::HashSet::with_capacity(list.len());
        list.retain(|item| seen.insert(item.clone()));
    }

    pub fn normalize(&mut self) {
        let defaults = default_nav_order();
        let known: std::collections::HashSet<&str> = defaults.iter().map(|s| s.as_str()).collect();
        let mut next_nav: Vec<String> = Vec::with_capacity(defaults.len());
        for item in &self.nav_order {
            if known.contains(item.as_str()) && !next_nav.contains(item) {
                next_nav.push(item.clone());
            }
        }
        if !next_nav.iter().any(|x| x == "chains") {
            if let Some(pos) = next_nav.iter().position(|x| x == "proxies") {
                next_nav.insert(pos + 1, "chains".to_string());
            }
        }
        for item in &defaults {
            if !next_nav.contains(item) {
                next_nav.push(item.clone());
            }
        }
        self.nav_order = next_nav;
        self.hidden_nav_items
            .retain(|x| known.contains(x.as_str()) && x != "settings");
        Self::dedup_preserve_order(&mut self.hidden_nav_items);
        Self::dedup_preserve_order(&mut self.dashboard_widgets);
        Self::dedup_preserve_order(&mut self.dashboard_subfields);
        self.dashboard_quick_group = self.dashboard_quick_group.trim().to_string();
        Self::dedup_preserve_order(&mut self.profile_card_fields);
        Self::dedup_preserve_order(&mut self.traffic_widgets);
        Self::dedup_preserve_order(&mut self.toolbox_widgets);
        Self::dedup_preserve_order(&mut self.log_visible_fields);
        self.log_visible_fields.retain(|f| {
            matches!(
                f.as_str(),
                "time"
                    | "source"
                    | "level"
                    | "protocol"
                    | "src"
                    | "arrow"
                    | "dst"
                    | "rule"
                    | "processPath"
                    | "group"
                    | "node"
            )
        });
        if self.log_visible_fields.is_empty() {
            self.log_visible_fields = default_log_visible_fields();
        }
        self.proxy_node_fields.retain(|f| {
            matches!(
                f.as_str(),
                "title" | "protocol" | "delay" | "location" | "ip" | "asn" | "risk" | "tags" | "purity"
            )
        });
        Self::dedup_preserve_order(&mut self.proxy_node_fields);
        match self.proxy_node_layout.as_mut() {
            Some(layout) => layout.normalize(),
            None => {
                self.proxy_node_layout = Some(ProxyNodeCardLayout::from_legacy_fields(
                    &self.proxy_node_fields,
                ));
            }
        }

        if self.layout_schema_version < 1 {
            if !self.dashboard_widgets.iter().any(|x| x == "proxy_quick_switch") {
                if let Some(pos) = self
                    .dashboard_widgets
                    .iter()
                    .position(|x| x == "quick_metrics")
                {
                    self.dashboard_widgets
                        .insert(pos, "proxy_quick_switch".to_string());
                } else {
                    self.dashboard_widgets.push("proxy_quick_switch".to_string());
                }
            }
            self.layout_schema_version = 1;
        }
        if self.layout_schema_version < 2 {
            if !self.dashboard_subfields.iter().any(|x| x == "egress_purity_map") {
                if let Some(pos) = self
                    .dashboard_subfields
                    .iter()
                    .position(|x| x == "egress_ai_badges")
                {
                    self.dashboard_subfields
                        .insert(pos, "egress_purity_map".to_string());
                } else {
                    self.dashboard_subfields
                        .push("egress_purity_map".to_string());
                }
            }
            self.layout_schema_version = 2;
        }
        let clamp_scale = |v: u16| if v == 0 { 100 } else { v.clamp(85, 135) };
        self.ui_scale_pct = clamp_scale(self.ui_scale_pct);
        self.font_scale_pct = clamp_scale(self.font_scale_pct);
        let clamp_fs = |v: u16, min: u16, max: u16, def: u16| {
            if v == 0 {
                def
            } else {
                v.clamp(min, max)
            }
        };
        self.page_title_font_size_px =
            clamp_fs(self.page_title_font_size_px, 14, 24, default_page_title_font_size_px());
        self.card_title_font_size_px =
            clamp_fs(self.card_title_font_size_px, 13, 22, default_card_title_font_size_px());
        self.sidebar_font_size_px =
            clamp_fs(self.sidebar_font_size_px, 11, 18, default_sidebar_font_size_px());
        self.row_font_size_px =
            clamp_fs(self.row_font_size_px, 11, 18, default_row_font_size_px());
        self.badge_font_size_px =
            clamp_fs(self.badge_font_size_px, 10, 15, default_badge_font_size_px());

        if self.toolbox_widgets.iter().any(|x| x == "terminal_kernel") {
            let mut migrated = Vec::with_capacity(self.toolbox_widgets.len() + 1);
            for w in &self.toolbox_widgets {
                if w == "terminal_kernel" {
                    if !migrated.iter().any(|x| x == "terminal_proxy") {
                        migrated.push("terminal_proxy".to_string());
                    }
                    if !migrated.iter().any(|x| x == "kernel_maintenance") {
                        migrated.push("kernel_maintenance".to_string());
                    }
                } else {
                    migrated.push(w.clone());
                }
            }
            self.toolbox_widgets = migrated;
        }
        Self::dedup_preserve_order(&mut self.toolbox_widgets);
        Self::dedup_preserve_order(&mut self.log_visible_fields);
        self.log_visible_fields.retain(|f| {
            matches!(
                f.as_str(),
                "time"
                    | "source"
                    | "level"
                    | "protocol"
                    | "src"
                    | "arrow"
                    | "dst"
                    | "rule"
                    | "processPath"
                    | "group"
                    | "node"
            )
        });
        if self.log_visible_fields.is_empty() {
            self.log_visible_fields = default_log_visible_fields();
        }
        if self.layout_schema_version < 4 {
            if !self.nav_order.iter().any(|x| x == "proxy_pool") {
                if let Some(pos) = self.nav_order.iter().position(|x| x == "chains") {
                    self.nav_order.insert(pos + 1, "proxy_pool".to_string());
                } else {
                    self.nav_order.push("proxy_pool".to_string());
                }
            }
            self.layout_schema_version = 4;
        }
        if self.layout_schema_version < 5 {
            if !self.toolbox_widgets.iter().any(|x| x == "nic_metric") {
                if let Some(pos) = self.toolbox_widgets.iter().position(|x| x == "env_audit") {
                    self.toolbox_widgets.insert(pos + 1, "nic_metric".to_string());
                } else {
                    self.toolbox_widgets.push("nic_metric".to_string());
                }
            }
            self.layout_schema_version = 5;
        }
        if self.layout_schema_version < 6 {
            for w in ["route_trace", "bandwidth_speedtest"] {
                if !self.toolbox_widgets.iter().any(|x| x == w) {
                    self.toolbox_widgets.push(w.to_string());
                }
            }
            self.layout_schema_version = 6;
        }
        if self.layout_schema_version < 7 {
            if (
                self.page_title_font_size_px,
                self.card_title_font_size_px,
                self.sidebar_font_size_px,
                self.row_font_size_px,
                self.badge_font_size_px,
            ) == (17, 16, 13, 14, 12)
            {
                self.page_title_font_size_px = default_page_title_font_size_px();
                self.card_title_font_size_px = default_card_title_font_size_px();
                self.sidebar_font_size_px = default_sidebar_font_size_px();
                self.row_font_size_px = default_row_font_size_px();
                self.badge_font_size_px = default_badge_font_size_px();
            }
            self.layout_schema_version = 7;
        }
        if !self.nav_order.iter().any(|x| x == "node_monitor") {
            if let Some(pos) = self.nav_order.iter().position(|x| x == "proxies") {
                self.nav_order.insert(pos + 1, "node_monitor".to_string());
            } else {
                self.nav_order.push("node_monitor".to_string());
            }
        }
        if !self.nav_order.iter().any(|x| x == "link_aggregation") {
            if let Some(pos) = self.nav_order.iter().position(|x| x == "proxy_pool") {
                self.nav_order.insert(pos + 1, "link_aggregation".to_string());
            } else {
                self.nav_order.push("link_aggregation".to_string());
            }
        }
        if !self.nav_order.iter().any(|x| x == "overlay_mesh") {
            if let Some(pos) = self.nav_order.iter().position(|x| x == "link_aggregation") {
                self.nav_order.insert(pos + 1, "overlay_mesh".to_string());
            } else {
                self.nav_order.push("overlay_mesh".to_string());
            }
        }
        if !self.nav_order.iter().any(|x| x == "resources") {
            if let Some(pos) = self.nav_order.iter().position(|x| x == "rules") {
                self.nav_order.insert(pos + 1, "resources".to_string());
            } else {
                self.nav_order.push("resources".to_string());
            }
        }
        Self::dedup_preserve_order(&mut self.nav_order);
        Self::dedup_preserve_order(&mut self.proxy_group_order);
        Self::dedup_preserve_order(&mut self.hidden_proxy_groups);
        for nodes in self.hidden_proxy_nodes.values_mut() {
            Self::dedup_preserve_order(nodes);
        }
        self.hidden_proxy_nodes.retain(|k, v| !k.trim().is_empty() && !v.is_empty());
        if !matches!(self.wallpaper_mode.as_str(), "none" | "preset" | "custom") {
            self.wallpaper_mode = default_wallpaper_mode();
        }
        if !matches!(self.wallpaper_preset.as_str(), "aurora" | "mist" | "sunset" | "grid" | "prism") {
            self.wallpaper_preset = default_wallpaper_preset();
        }
        self.wallpaper_opacity_pct = self.wallpaper_opacity_pct.min(100);
        self.wallpaper_blur_px = self.wallpaper_blur_px.min(100);
        self.card_opacity_pct = self.card_opacity_pct.min(100);
        self.card_blur_px = self.card_blur_px.min(100);
        self.shell_opacity_pct = self.shell_opacity_pct.min(100);
        Self::dedup_preserve_order(&mut self.dashboard_probe_ids);
        Self::dedup_preserve_order(&mut self.toolbox_probe_ids);
        self.dashboard_probe_ids
            .retain(|id| !id.trim().is_empty() && id.len() <= 80);
        self.toolbox_probe_ids
            .retain(|id| !id.trim().is_empty() && id.len() <= 80);
        let mut seen_custom = std::collections::HashSet::new();
        self.custom_service_probes.retain_mut(|p| {
            p.id = p.id.trim().to_string();
            p.name = p.name.trim().to_string();
            p.url = p.url.trim().to_string();
            if p.id.is_empty() || p.name.is_empty() || p.url.is_empty() {
                return false;
            }
            let valid_url = match crate::egress_probe::validate_custom_probe_url(&p.url) {
                Ok(u) => u,
                Err(_) => return false,
            };
            if !seen_custom.insert(p.id.clone()) {
                return false;
            }
            p.url = valid_url;
            if let Some(ref ic) = p.icon_url {
                let ic_trim = ic.trim();
                p.icon_url = crate::egress_probe::validate_custom_probe_url(ic_trim).ok();
            }
            true
        });
        if self.custom_service_probes.len() > 40 {
            self.custom_service_probes.truncate(40);
        }
        self.geodata_loader = if self.geodata_loader.trim().eq_ignore_ascii_case("memconservative") {
            "memconservative".to_string()
        } else {
            "standard".to_string()
        };
        self.geo_update_interval_hours = if self.geo_update_interval_hours == 0 {
            24
        } else {
            self.geo_update_interval_hours.clamp(1, 720)
        };
        self.geox_geoip_url = self.geox_geoip_url.trim().to_string();
        self.geox_geosite_url = self.geox_geosite_url.trim().to_string();
        self.geox_mmdb_url = self.geox_mmdb_url.trim().to_string();
        self.geox_asn_url = self.geox_asn_url.trim().to_string();
        if self.sidebar_status_fields.is_empty() {
            self.sidebar_status_fields = default_sidebar_status_fields();
        } else {
            let valid_sb = [
                "sys_proxy",
                "dns_mode",
                "active_group",
                "active_node",
                "active_delay",
                "mesh_status",
                "live_speed",
                "session_traffic",
                "connections",
            ];
            let mut seen = std::collections::HashSet::new();
            self.sidebar_status_fields
                .retain(|item| valid_sb.contains(&item.id.as_str()) && seen.insert(item.id.clone()));
            for def in default_sidebar_status_fields() {
                if seen.insert(def.id.clone()) {
                    self.sidebar_status_fields.push(def);
                }
            }
        }
        if self.traffic_table_columns.is_empty() {
            self.traffic_table_columns = default_traffic_table_columns();
        } else {
            let valid_cols = [
                "download",
                "upload",
                "total",
                "connections",
                "avg_speed",
                "share_ratio",
                "meta",
            ];
            let mut seen = std::collections::HashSet::new();
            self.traffic_table_columns
                .retain(|item| valid_cols.contains(&item.id.as_str()) && seen.insert(item.id.clone()));
            for def in default_traffic_table_columns() {
                if seen.insert(def.id.clone()) {
                    self.traffic_table_columns.push(def);
                }
            }
        }
        for items in self.page_sections.values_mut() {
            let mut seen = std::collections::HashSet::new();
            items.retain(|it| !it.id.trim().is_empty() && seen.insert(it.id.clone()));
            for it in items.iter_mut() {
                it.span = match it.span {
                    Some(1) => Some(1),
                    Some(2) => Some(2),
                    _ => None,
                };
            }
        }
    }
}

fn default_pac_port() -> u16 {
    crate::pac_server::DEFAULT_PAC_PORT
}

fn default_pac_custom_bypass() -> Vec<String> {
    crate::pac_server::default_pac_bypass_list()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct HotkeyConfig {
    pub toggle_window: String,
    pub cycle_sysproxy: String,
    pub toggle_tun: String,
    pub cycle_proxy_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub ui_mode: UiMode,
    pub skin: String,
    pub brand_name: String,
    pub brand_subtitle: String,
    pub mixed_port: u16,
    pub controller_port: u16,
    pub controller_secret: String,
    pub proxy_mode: String,
    pub dns_enhanced_mode: String,
    pub dns_override_protection: bool,
    pub custom_nameservers: Vec<String>,
    pub engine_mode: EngineMode,
    pub system_proxy_enabled: bool,
    #[serde(default)]
    pub system_proxy_mode: String,
    #[serde(default = "default_pac_port")]
    pub pac_port: u16,
    #[serde(default = "default_pac_custom_bypass")]
    pub pac_custom_bypass: Vec<String>,
    pub tun_enabled: bool,
    pub mihomo_path: Option<String>,
    pub font: FontSettings,
    pub webdav: WebDavConfig,
    pub delay_test_url: String,
    #[serde(default)]
    pub advanced: AdvancedCustomization,
    #[serde(default = "default_true")]
    pub app_split_enabled: bool,
    #[serde(default = "default_app_split_mode")]
    pub app_split_mode: String,
    #[serde(default)]
    pub app_default_proxy_group: String,
    #[serde(default)]
    pub app_default_proxy_target: Option<RouteTarget>,
    #[serde(default)]
    pub app_tun_integration: bool,
    #[serde(default)]
    pub direct_bypass_lan_targets: Vec<String>,
    #[serde(default = "default_true")]
    pub direct_bypass_exclude_gateway: bool,
    #[serde(default)]
    pub launch_at_login: bool,
    #[serde(default)]
    pub launch_at_login_elevated: bool,
    #[serde(default = "default_true")]
    pub silent_autostart: bool,
    #[serde(default)]
    pub start_minimized: bool,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    #[serde(default = "default_true")]
    pub auto_start_core: bool,
    #[serde(default = "default_true")]
    pub auto_run_baseline_audit: bool,
    #[serde(default)]
    pub hotkeys: HotkeyConfig,
    #[serde(default)]
    pub floating_widget_enabled: bool,
    #[serde(default)]
    pub floating_widget_x: Option<i32>,
    #[serde(default)]
    pub floating_widget_y: Option<i32>,
    #[serde(default)]
    pub custom_app_icon_path: String,
    #[serde(default)]
    pub local_backup_dir: String,
    #[serde(default = "default_github_mirror_mode")]
    pub github_mirror_mode: String,
    #[serde(default = "default_github_mirror_prefixes")]
    pub github_mirror_prefixes: Vec<String>,
    #[serde(default)]
    pub github_mirror_custom: String,
    #[serde(default = "default_log_max_lines")]
    pub log_max_lines: usize,
    #[serde(default = "default_log_rotate_max_files")]
    pub log_rotate_max_files: usize,
    #[serde(default = "default_log_rotate_max_mb")]
    pub log_rotate_max_mb: u32,
    #[serde(default)]
    pub floating_widget_config: FloatingWidgetConfig,
    #[serde(default)]
    pub tray_config: TrayCustomization,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            ui_mode: UiMode::Simple,
            skin: "sparkle".to_string(),
            brand_name: "Prismline".to_string(),
            brand_subtitle: "按应用分流 · 链式代理 · 自愈工作台".to_string(),
            mixed_port: 17890,
            controller_port: 17897,
            controller_secret: String::new(),
            proxy_mode: "rule".to_string(),
            dns_enhanced_mode: "redir-host".to_string(),
            dns_override_protection: true,
            custom_nameservers: vec!["223.5.5.5".to_string(), "119.29.29.29".to_string()],
            engine_mode: EngineMode::RuleInject,
            system_proxy_enabled: false,
            system_proxy_mode: "off".to_string(),
            pac_port: default_pac_port(),
            pac_custom_bypass: default_pac_custom_bypass(),
            tun_enabled: false,
            mihomo_path: None,
            font: FontSettings::default(),
            webdav: WebDavConfig::default(),
            delay_test_url: "https://www.gstatic.com/generate_204".to_string(),
            advanced: AdvancedCustomization::default(),
            app_split_enabled: true,
            app_split_mode: default_app_split_mode(),
            app_default_proxy_group: String::new(),
            app_default_proxy_target: None,
            app_tun_integration: false,
            direct_bypass_lan_targets: Vec::new(),
            direct_bypass_exclude_gateway: true,
            launch_at_login: false,
            launch_at_login_elevated: false,
            silent_autostart: true,
            start_minimized: false,
            close_to_tray: true,
            auto_start_core: true,
            auto_run_baseline_audit: true,
            hotkeys: HotkeyConfig::default(),
            floating_widget_enabled: false,
            floating_widget_x: None,
            floating_widget_y: None,
            custom_app_icon_path: String::new(),
            local_backup_dir: String::new(),
            github_mirror_mode: default_github_mirror_mode(),
            github_mirror_prefixes: default_github_mirror_prefixes(),
            github_mirror_custom: String::new(),
            log_max_lines: default_log_max_lines(),
            log_rotate_max_files: default_log_rotate_max_files(),
            log_rotate_max_mb: default_log_rotate_max_mb(),
            floating_widget_config: FloatingWidgetConfig::default(),
            tray_config: TrayCustomization::default(),
        }
    }
}

impl AppSettings {
    pub fn effective_brand_name(&self) -> String {
        let trimmed = self.brand_name.trim();
        if trimmed.is_empty() {
            "Prismline".to_string()
        } else {
            trimmed.chars().take(48).collect()
        }
    }

    pub fn normalize_r114_fields(&mut self) {
        self.log_max_lines = if self.log_max_lines == 0 {
            1000
        } else {
            self.log_max_lines.clamp(100, 50_000)
        };
        self.log_rotate_max_files = if self.log_rotate_max_files == 0 {
            5
        } else {
            self.log_rotate_max_files.clamp(1, 50)
        };
        self.log_rotate_max_mb = if self.log_rotate_max_mb == 0 {
            5
        } else {
            self.log_rotate_max_mb.clamp(1, 100)
        };
        self.github_mirror_mode = match self.github_mirror_mode.trim().to_ascii_lowercase().as_str() {
            "mirror_first" => "mirror_first".to_string(),
            "direct" => "direct".to_string(),
            "proxy_only" => "proxy_only".to_string(),
            _ => "auto".to_string(),
        };
        if self.github_mirror_prefixes.is_empty() {
            self.github_mirror_prefixes = default_github_mirror_prefixes();
        }
        self.github_mirror_custom = self.github_mirror_custom.trim().to_string();
        self.local_backup_dir = self.local_backup_dir.trim().to_string();
        self.custom_app_icon_path = self.custom_app_icon_path.trim().to_string();
        self.floating_widget_config.normalize();
        self.tray_config.normalize();
    }

    /// Returns the effective proxy mode (`"off"`, `"manual"`, or `"pac"`) while preserving
    /// backward compatibility with legacy callers that only toggle `system_proxy_enabled`.
    pub fn effective_system_proxy_mode(&self) -> &'static str {
        if !self.system_proxy_enabled {
            return "off";
        }
        if self.system_proxy_mode.trim().eq_ignore_ascii_case("pac") {
            "pac"
        } else {
            "manual"
        }
    }

    pub fn normalize_engine_mode(&mut self) {
        if matches!(self.engine_mode, EngineMode::WinDivert) {
            self.engine_mode = EngineMode::RuleInject;
        }
    }

    pub fn normalize_pac_fields(&mut self) {
        self.system_proxy_mode = self.effective_system_proxy_mode().to_string();
        if self.pac_port < 1024 || self.pac_port == 65535 {
            self.pac_port = default_pac_port();
        }
        let mut seen = std::collections::HashSet::new();
        let mut cleaned = Vec::new();
        for raw in self.pac_custom_bypass.drain(..) {
            let trimmed = raw.trim();
            if trimmed.is_empty()
                || trimmed.len() > 256
                || trimmed
                    .chars()
                    .any(|c| c.is_control() || matches!(c, '\0' | '\u{2028}' | '\u{2029}'))
            {
                continue;
            }
            if seen.insert(trimmed.to_ascii_lowercase()) {
                cleaned.push(trimmed.to_string());
                if cleaned.len() >= 64 {
                    break;
                }
            }
        }
        self.pac_custom_bypass = cleaned;
    }

    /// Resolves the effective top-level default outbound target for app split rules.
    /// Supports both legacy `app_default_proxy_group` and locked `RouteTarget::ProxyNode`.
    pub fn effective_app_default_target(&self) -> Option<RouteTarget> {
        match &self.app_default_proxy_target {
            Some(RouteTarget::ProxyNode { group, node }) if !node.trim().is_empty() => {
                Some(RouteTarget::ProxyNode {
                    group: group.trim().to_string(),
                    node: node.trim().to_string(),
                })
            }
            Some(RouteTarget::ProxyGroup { group }) if !group.trim().is_empty() => {
                Some(RouteTarget::ProxyGroup {
                    group: group.trim().to_string(),
                })
            }
            _ => {
                let g = self.app_default_proxy_group.trim();
                if g.is_empty() {
                    None
                } else {
                    Some(RouteTarget::ProxyGroup {
                        group: g.to_string(),
                    })
                }
            }
        }
    }

    /// Keeps `app_default_proxy_group` and `app_default_proxy_target` synchronized and drops
    /// invalid target variants (only `ProxyGroup` / `ProxyNode` are valid default outbounds).
    pub fn sync_app_default_fields(&mut self) {
        let normalized = match self.app_default_proxy_target.take() {
            Some(RouteTarget::ProxyNode { group, node }) => {
                let g = group.trim().to_string();
                let n = node.trim().to_string();
                if n.is_empty() {
                    if g.is_empty() {
                        None
                    } else {
                        self.app_default_proxy_group = g.clone();
                        Some(RouteTarget::ProxyGroup { group: g })
                    }
                } else {
                    let effective_g = if !g.is_empty() {
                        g
                    } else {
                        self.app_default_proxy_group.trim().to_string()
                    };
                    if !effective_g.is_empty() {
                        self.app_default_proxy_group = effective_g.clone();
                    }
                    Some(RouteTarget::ProxyNode {
                        group: effective_g,
                        node: n,
                    })
                }
            }
            Some(RouteTarget::ProxyGroup { group }) => {
                let g = group.trim().to_string();
                if g.is_empty() {
                    None
                } else {
                    self.app_default_proxy_group = g.clone();
                    Some(RouteTarget::ProxyGroup { group: g })
                }
            }
            _ => None,
        };
        self.app_default_proxy_group = self.app_default_proxy_group.trim().to_string();
        self.app_default_proxy_target = normalized;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomProxyNode {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub server: String,
    pub port: u16,
    pub raw_uri: String,
    pub redacted_uri: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub remark: String,
    #[serde(default)]
    pub created_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomProxyNodeView {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub server: String,
    pub port: u16,
    pub redacted_uri: String,
    pub enabled: bool,
    pub remark: String,
    pub created_at_ms: i64,
}

impl From<&CustomProxyNode> for CustomProxyNodeView {
    fn from(n: &CustomProxyNode) -> Self {
        Self {
            id: n.id.clone(),
            name: n.name.clone(),
            protocol: n.protocol.clone(),
            server: n.server.clone(),
            port: n.port,
            redacted_uri: n.redacted_uri.clone(),
            enabled: n.enabled,
            remark: n.remark.clone(),
            created_at_ms: n.created_at_ms,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomAppProxyConfig {
    pub id: String,
    pub app_id: String,
    pub label: String,
    pub path: String,
    /// `"json_field" | "ini_proxy" | "ps1_env" | "env" | "cmd" | "vbs"`
    pub format: String,
    #[serde(default)]
    pub json_key_path: Option<String>,
    #[serde(default)]
    pub process_names: Vec<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxySyncConfig {
    #[serde(default = "default_true")]
    pub auto_sync_on_port_change: bool,
    #[serde(default)]
    pub managed_apps: HashMap<String, bool>,
    #[serde(default)]
    pub disabled_entry_ids: Vec<String>,
    #[serde(default)]
    pub last_synced_at_ms: HashMap<String, i64>,
    #[serde(default)]
    pub custom_apps: Vec<CustomAppProxyConfig>,
}

impl Default for AppProxySyncConfig {
    fn default() -> Self {
        Self {
            auto_sync_on_port_change: true,
            managed_apps: HashMap::new(),
            disabled_entry_ids: Vec::new(),
            last_synced_at_ms: HashMap::new(),
            custom_apps: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxySyncEntryView {
    pub id: String,
    pub app_id: String,
    pub label: String,
    pub display_path: String,
    pub format: String,
    pub exists: bool,
    pub managed: bool,
    /// `synced` | `drifted` | `unmanaged` | `custom_external` | `missing` | `parse_error`
    pub state: String,
    pub detected_port: Option<u16>,
    pub target_port: u16,
    pub last_backup_path: Option<String>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxySyncProcessStatus {
    /// `not_running` | `active_on_target` | `needs_restart` | `unconfirmed`
    pub state: String,
    pub pids: Vec<u32>,
    pub stale_ports: Vec<u16>,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxySyncAppView {
    pub app_id: String,
    pub app_label: String,
    pub managed: bool,
    pub rule_configured: bool,
    pub matched_rule_ids: Vec<String>,
    /// `synced` | `drifted` | `unmanaged` | `custom_external` | `missing` | `error`
    pub proxy_sync_state: String,
    pub traffic_hit: bool,
    pub verified_hits: u64,
    pub active_connections: usize,
    pub process_status: AppProxySyncProcessStatus,
    pub entries: Vec<AppProxySyncEntryView>,
    #[serde(default)]
    pub is_custom: bool,
    #[serde(default)]
    pub custom_entry_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxySyncSnapshot {
    pub effective_port: u16,
    pub auto_sync_on_port_change: bool,
    pub startup_drift_detected: bool,
    pub startup_drift_summary: Option<String>,
    pub apps: Vec<AppProxySyncAppView>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxySyncRunResult {
    pub snapshot: AppProxySyncSnapshot,
    pub updated_count: usize,
    pub skipped_count: usize,
    pub failed_count: usize,
    pub messages: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedRuleRow {
    pub index: usize,
    pub raw: String,
    pub kind: String,
    pub payload: String,
    pub target: String,
    pub is_process: bool,
    pub no_resolve: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileMeta {
    pub id: String,
    pub name: String,
    pub url: Option<String>,
    pub updated_at: String,
    pub proxy_count: usize,
    pub group_count: usize,
    pub chained_count: usize,
    pub rule_count: usize,
    pub provider_count: usize,
    pub upload_bytes: Option<u64>,
    pub download_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub expire_ts: Option<i64>,
    #[serde(default)]
    pub update_interval_hours: Option<u64>,
    #[serde(default = "default_true")]
    pub auto_update: bool,
    #[serde(default)]
    pub use_proxy: bool,
    #[serde(default)]
    pub web_page_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileStore {
    pub active_id: Option<String>,
    pub profiles: Vec<ProfileMeta>,
}

impl Default for ProfileStore {
    fn default() -> Self {
        Self {
            active_id: None,
            profiles: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChainedProxyRule {
    pub id: String,
    pub name: String,
    pub landing_node: String,
    pub dialer_proxy: String,
    #[serde(default)]
    pub landing_group: Option<String>,
    #[serde(default)]
    pub dialer_group: Option<String>,
    pub enabled: bool,
    pub note: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MatchKind {
    #[default]
    InstalledApp,
    RunningProcess,
    ExePath,
    Shortcut,
    ProcessName,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RouteTarget {
    Direct,
    Reject,
    #[default]
    FollowRules,
    ProxyGroup { group: String },
    ProxyNode { group: String, node: String },
    ChainedProxy { chain_id: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppProxyRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub match_kind: MatchKind,
    pub match_value: String,
    pub exe_path: Option<String>,
    pub icon_data_url: Option<String>,
    pub include_children: bool,
    pub cmdline_pattern: Option<String>,
    pub target: RouteTarget,
    pub verified_hits: u64,
    pub last_exit_ip: Option<String>,
    #[serde(default)]
    pub kill_switch: bool,
    #[serde(default = "default_true")]
    pub allow_quic: bool,
    #[serde(default)]
    pub bypass_tailscale: bool,
    #[serde(default)]
    pub bypass_lan_direct: bool,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub upload_limit_kbps: Option<u64>,
    #[serde(default)]
    pub download_limit_kbps: Option<u64>,
}

impl Default for AppProxyRule {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            enabled: true,
            match_kind: MatchKind::InstalledApp,
            match_value: String::new(),
            exe_path: None,
            icon_data_url: None,
            include_children: true,
            cmdline_pattern: None,
            target: RouteTarget::FollowRules,
            verified_hits: 0,
            last_exit_ip: None,
            kill_switch: false,
            allow_quic: true,
            bypass_tailscale: false,
            bypass_lan_direct: false,
            category: None,
            upload_limit_kbps: None,
            download_limit_kbps: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserRuleOverride {
    pub id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    pub rule_type: String,
    #[serde(default)]
    pub payload: String,
    pub target: String,
    #[serde(default)]
    pub no_resolve: bool,
    #[serde(default)]
    pub comment: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RuleProviderView {
    pub name: String,
    pub behavior: String,
    pub vehicle_type: String,
    pub rule_count: usize,
    #[serde(default)]
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyProviderView {
    pub name: String,
    pub vehicle_type: String,
    pub provider_type: String,
    pub proxy_count: usize,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default)]
    pub upload_bytes: Option<u64>,
    #[serde(default)]
    pub download_bytes: Option<u64>,
    #[serde(default)]
    pub total_bytes: Option<u64>,
    #[serde(default)]
    pub expire_ts: Option<i64>,
    #[serde(default)]
    pub proxy_names: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GeoAssetInfo {
    pub key: String,
    pub file_name: String,
    pub exists: bool,
    pub size_bytes: u64,
    #[serde(default)]
    pub modified_at: Option<String>,
    pub path: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoreReleaseCheck {
    #[serde(default)]
    pub current_version: Option<String>,
    pub latest_version: String,
    #[serde(default)]
    pub published_at: Option<String>,
    pub release_url: String,
    #[serde(default)]
    pub download_url: Option<String>,
    #[serde(default)]
    pub asset_name: Option<String>,
    #[serde(default)]
    pub asset_sha256: Option<String>,
    #[serde(default)]
    pub checksum_url: Option<String>,
    pub has_update: bool,
    pub channel: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemFontInfo {
    pub name: String,
    pub family: String,
    pub file: String,
    pub is_pingfang: bool,
}

fn default_font_weight() -> u16 {
    400
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CustomFontMeta {
    pub id: String,
    pub display_name: String,
    pub family_name: String,
    pub file_name: String,
    pub format: String,
    #[serde(default = "default_font_weight")]
    pub weight: u16,
    pub size_bytes: u64,
    pub imported_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FontInventory {
    pub pingfang_installed: bool,
    pub system_fonts: Vec<SystemFontInfo>,
    pub custom_fonts: Vec<CustomFontMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    pub id: String,
    pub name: String,
    pub exe_path: String,
    pub source: String,
    pub publisher: Option<String>,
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RunningProcessInfo {
    pub pid: u32,
    pub name: String,
    pub exe_path: Option<String>,
    pub cmdline: Option<String>,
    #[serde(default)]
    pub parent_pid: Option<u32>,
    #[serde(default)]
    pub parent_name: Option<String>,
    #[serde(default)]
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNodeDetail {
    pub name: String,
    pub proxy_type: String,
    pub now: Option<String>,
    pub all: Vec<String>,
    pub delay: Option<i64>,
    pub dialer_proxy: Option<String>,
    pub udp: bool,
    #[serde(default)]
    pub server: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyGroupView {
    pub name: String,
    pub group_type: String,
    pub now: String,
    pub all: Vec<String>,
    pub icon: Option<String>,
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProxiesSnapshot {
    pub groups: Vec<ProxyGroupView>,
    pub nodes: HashMap<String, ProxyNodeDetail>,
    pub core_running: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CoreStatus {
    pub running: bool,
    pub pid: Option<u32>,
    pub mihomo_path: Option<String>,
    pub version: Option<String>,
    pub mixed_port: u16,
    pub controller_port: u16,
    pub config_path: String,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AuditCheckItem {
    pub layer: u8,
    pub title: String,
    pub status: String, // "ok" | "warn" | "error"
    pub detail: String,
    pub fixable_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortOwnerInfo {
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SixLayerAuditReport {
    pub checked_at: String,
    pub overall: String,
    pub system_proxy_enabled: bool,
    pub system_proxy_server: Option<String>,
    #[serde(default)]
    pub wpad_enabled: bool,
    pub dns_servers: Vec<String>,
    pub fake_ip_residual: bool,
    pub active_ports: Vec<u16>,
    #[serde(default)]
    pub port_bindings: Vec<PortOwnerInfo>,
    pub items: Vec<AuditCheckItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RepairSnapshotMeta {
    pub id: String,
    pub created_at: String,
    pub action: String,
    pub description: String,
    pub proxy_enable: Option<u32>,
    pub proxy_server: Option<String>,
    pub auto_config_url: Option<String>,
    #[serde(default)]
    pub proxy_override: Option<String>,
    #[serde(default)]
    pub env_backups: HashMap<String, Option<String>>,
    #[serde(default)]
    pub git_proxy_backups: HashMap<String, Option<String>>,
    #[serde(default)]
    pub winhttp_backup: Option<String>,
    #[serde(default)]
    pub auto_detect_backup: Option<u32>,
    #[serde(default)]
    pub wpad_blob_backup: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectivityTargetResult {
    #[serde(default)]
    pub service_id: Option<String>,
    pub name: String,
    pub url: String,
    pub ok: bool,
    pub status_code: Option<u16>,
    pub latency_ms: Option<u64>,
    pub via_proxy: bool,
    pub error: Option<String>,
    #[serde(default)]
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExitIpInfo {
    pub ip: String,
    pub country: Option<String>,
    pub city: Option<String>,
    pub isp: Option<String>,
    pub via_proxy: bool,
    pub error: Option<String>,
    #[serde(default)]
    pub country_code: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub asn: Option<String>,
    #[serde(default)]
    pub org: Option<String>,
    #[serde(default)]
    pub risk_score: Option<u32>,
    #[serde(default)]
    pub purity_score: Option<u32>,
    #[serde(default)]
    pub risk_level: Option<String>,
    #[serde(default)]
    pub network_type: Option<String>,
    #[serde(default)]
    pub is_native: Option<bool>,
    #[serde(default)]
    pub is_residential: Option<bool>,
    #[serde(default)]
    pub latitude: Option<f64>,
    #[serde(default)]
    pub longitude: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WinDivertListenerPlan {
    pub route_id: String,
    pub route_name: String,
    pub local_port: u16,
    pub target_outbound: String,
    pub include_children: bool,
    pub cmdline_pattern: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WinDivertStatus {
    pub available: bool,
    pub running: bool,
    pub is_admin: bool,
    pub driver_present: bool,
    pub driver_path: Option<String>,
    pub message: String,
    pub active_plans: Vec<WinDivertListenerPlan>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionItem {
    pub id: String,
    pub host: String,
    pub destination_ip: String,
    pub destination_port: String,
    pub network: String,
    pub process: String,
    pub process_path: String,
    pub rule: String,
    pub rule_payload: String,
    pub chains: Vec<String>,
    pub upload: u64,
    pub download: u64,
    pub start: String,
    #[serde(default)]
    pub source_ip: String,
    #[serde(default)]
    pub source_port: String,
    #[serde(default)]
    pub inbound_name: String,
    #[serde(default)]
    pub inbound_ip: String,
    #[serde(default)]
    pub inbound_port: String,
    #[serde(default)]
    pub conn_type: String,
    #[serde(default)]
    pub dns_mode: String,
    #[serde(default)]
    pub sniff_host: String,
    #[serde(default)]
    pub special_proxy: String,
    #[serde(default)]
    pub interface_name: String,
    #[serde(default)]
    pub uid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CloseConnectionsResult {
    pub matched: usize,
    pub closed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemConnectionsSnapshot {
    pub captured_at: String,
    pub external_proxy_port: Option<u16>,
    pub external_proxy_process: Option<String>,
    pub adapters: Vec<String>,
    pub connections: Vec<ConnectionItem>,
    #[serde(default)]
    pub estats_available: bool,
    #[serde(default)]
    pub nic_up_bps: u64,
    #[serde(default)]
    pub nic_down_bps: u64,
    #[serde(default)]
    pub nic_session_upload: u64,
    #[serde(default)]
    pub nic_session_download: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TelemetrySpeedPoint {
    pub ts_ms: i64,
    pub up_bps: u64,
    pub down_bps: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveNicTelemetry {
    pub if_index: u32,
    pub alias: String,
    pub is_physical: bool,
    pub connected: bool,
    pub up_bps: u64,
    pub down_bps: u64,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    #[serde(default)]
    pub ipv4: Option<String>,
    #[serde(default)]
    pub ipv6: Option<String>,
    #[serde(default)]
    pub link_speed_mbps: Option<u64>,
    #[serde(default)]
    pub history: Vec<TelemetrySpeedPoint>,
    #[serde(default)]
    pub minute_history: Vec<TelemetrySpeedPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveTelemetrySnapshot {
    pub running: bool,
    pub uptime_secs: u64,
    pub up_bps: u64,
    pub down_bps: u64,
    pub upload_total: u64,
    pub download_total: u64,
    pub memory_bytes: u64,
    pub active_connections: usize,
    pub proxied_connections: usize,
    pub direct_connections: usize,
    pub blocked_connections: usize,
    pub tracked_apps_count: usize,
    pub sampled_at_ms: i64,
    #[serde(default)]
    pub history: Vec<TelemetrySpeedPoint>,
    #[serde(default)]
    pub sys_up_bps: u64,
    #[serde(default)]
    pub sys_down_bps: u64,
    #[serde(default)]
    pub sys_active_connections: usize,
    #[serde(default)]
    pub sys_history: Vec<TelemetrySpeedPoint>,
    #[serde(default)]
    pub minute_history: Vec<TelemetrySpeedPoint>,
    #[serde(default)]
    pub sys_minute_history: Vec<TelemetrySpeedPoint>,
    #[serde(default)]
    pub nics: Vec<LiveNicTelemetry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiServiceCheck {
    pub service: String,
    pub label: String,
    pub status: String,
    #[serde(default)]
    pub country_code: Option<String>,
    #[serde(default)]
    pub region_inferred: bool,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default)]
    pub latency_ms: Option<u64>,
    #[serde(default)]
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EgressAiProbeReport {
    pub via_proxy: bool,
    pub provider: String,
    pub ip: String,
    #[serde(default)]
    pub country: Option<String>,
    #[serde(default)]
    pub country_code: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    #[serde(default)]
    pub asn: Option<String>,
    #[serde(default)]
    pub org: Option<String>,
    #[serde(default)]
    pub isp: Option<String>,
    #[serde(default)]
    pub risk_score: Option<u32>,
    #[serde(default)]
    pub purity_score: Option<u32>,
    #[serde(default)]
    pub risk_level: Option<String>,
    #[serde(default)]
    pub network_type: Option<String>,
    #[serde(default)]
    pub is_native: Option<bool>,
    #[serde(default)]
    pub is_residential: Option<bool>,
    #[serde(default)]
    pub latitude: Option<f64>,
    #[serde(default)]
    pub longitude: Option<f64>,
    pub checked_at_ms: i64,
    #[serde(default)]
    pub ai_checks: Vec<AiServiceCheck>,
    #[serde(default)]
    pub errors: Vec<String>,
    #[serde(default)]
    pub route_mode: String,
    #[serde(default)]
    pub route_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrafficBucketWindow {
    pub start_hour_epoch: i64,
    pub end_hour_epoch: i64,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrafficBucketPoint {
    pub label: String,
    pub start_hour_epoch: i64,
    pub end_hour_epoch: i64,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    #[serde(default)]
    pub avg_upload_bps: u64,
    #[serde(default)]
    pub avg_download_bps: u64,
    #[serde(default)]
    pub peak_upload_bps: u64,
    #[serde(default)]
    pub peak_download_bps: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrafficRuleStat {
    pub rule: String,
    pub action: String,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    pub hit_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrafficProxyStat {
    pub proxy_name: String,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    pub connection_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrafficAppStat {
    pub process_name: String,
    #[serde(default)]
    pub process_path: Option<String>,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    pub connection_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrafficNicStat {
    pub nic_name: String,
    pub upload_bytes: u64,
    pub download_bytes: u64,
    #[serde(default = "default_true")]
    pub is_physical: bool,
    #[serde(default)]
    pub connected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrafficStatsReport {
    pub total_upload_bytes: u64,
    pub total_download_bytes: u64,
    pub total_connections: u64,
    #[serde(default)]
    pub buckets: Vec<TrafficBucketPoint>,
    #[serde(default)]
    pub rules: Vec<TrafficRuleStat>,
    #[serde(default)]
    pub proxies: Vec<TrafficProxyStat>,
    #[serde(default)]
    pub apps: Vec<TrafficAppStat>,
    #[serde(default)]
    pub nics: Vec<TrafficNicStat>,
    #[serde(default)]
    pub nic_total_upload_bytes: u64,
    #[serde(default)]
    pub nic_total_download_bytes: u64,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub selected_nic: String,
    #[serde(default)]
    pub first_recorded_hour_epoch: Option<i64>,
    pub last_updated_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyPoolEntry {
    pub id: String,
    pub port: u16,
    pub proxy_name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub remark: String,
    #[serde(default)]
    pub last_delay_ms: Option<i64>,
    #[serde(default)]
    pub last_exit_ip: Option<ExitIpInfo>,
    #[serde(default)]
    pub checked_at: Option<String>,
}

fn default_pool_start_port() -> u16 {
    20101
}

fn default_pool_listen_host() -> String {
    "127.0.0.1".to_string()
}

fn default_pool_protocol() -> String {
    "mixed".to_string()
}

fn default_max_risk_score() -> u8 {
    65
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProxyPoolConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_pool_start_port")]
    pub start_port: u16,
    #[serde(default = "default_pool_listen_host")]
    pub listen_host: String,
    #[serde(default = "default_pool_protocol")]
    pub protocol: String,
    #[serde(default)]
    pub auth_user: String,
    #[serde(default)]
    pub auth_pass: String,
    #[serde(default = "default_max_risk_score")]
    pub max_risk_score: u8,
    #[serde(default)]
    pub auto_disable_high_risk: bool,
    #[serde(default)]
    pub entries: Vec<ProxyPoolEntry>,
}

impl Default for ProxyPoolConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            start_port: default_pool_start_port(),
            listen_host: default_pool_listen_host(),
            protocol: default_pool_protocol(),
            auth_user: String::new(),
            auth_pass: String::new(),
            max_risk_score: default_max_risk_score(),
            auto_disable_high_risk: false,
            entries: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DnsHijackReport {
    pub host: String,
    #[serde(default)]
    pub local_ips: Vec<String>,
    #[serde(default)]
    pub doh_ips: Vec<String>,
    pub fake_ip_detected: bool,
    pub loopback_detected: bool,
    pub ipv6_present: bool,
    pub hijack_suspected: bool,
    pub provider: String,
    pub latency_ms: u64,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TargetLatencyProbe {
    pub url: String,
    #[serde(default)]
    pub resolved_ips: Vec<String>,
    #[serde(default)]
    pub rounds_ms: Vec<Option<u64>>,
    #[serde(default)]
    pub avg_ms: Option<u64>,
    #[serde(default)]
    pub p95_ms: Option<u64>,
    #[serde(default)]
    pub jitter_ms: Option<u64>,
    pub loss_pct: u8,
    #[serde(default)]
    pub http_status: Option<u16>,
    pub stability: String,
    pub via_proxy: bool,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeepNetProbeItem {
    pub id: String,
    pub label: String,
    pub status: String,
    pub latency_ms: u64,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeepNetProbesReport {
    pub tested_at: String,
    pub wpad_enabled: bool,
    pub wpad_auto_detect: bool,
    #[serde(default)]
    pub items: Vec<DeepNetProbeItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UwpLoopbackApp {
    pub name: String,
    pub sid: String,
}

fn default_mux_listen_port() -> u16 {
    17901
}

fn default_mux_scheduler() -> String {
    "adaptive_balanced".to_string()
}

fn default_mux_failover_retries() -> u8 {
    2
}

fn default_mux_quarantine_threshold() -> u32 {
    3
}

fn default_mux_quarantine_secs() -> u64 {
    12
}

fn default_mux_heavy_flow_threshold_kib() -> u32 {
    64
}

fn default_mux_dial_timeout_ms() -> u64 {
    4000
}

fn default_mux_nic_refresh_interval_secs() -> u32 {
    3
}

fn default_leg_mode() -> String {
    "direct".to_string()
}

fn default_leg_role() -> String {
    "primary".to_string()
}

fn default_leg_weight() -> u32 {
    10
}

fn default_true_bool() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkAggregationLeg {
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub nic_alias: String,
    #[serde(default)]
    pub if_index: u32,
    #[serde(default = "default_leg_mode")]
    pub mode: String,
    #[serde(default)]
    pub proxy_name: String,
    #[serde(default = "default_leg_weight")]
    pub weight: u32,
    #[serde(default)]
    pub max_active_flows: u32,
    #[serde(default = "default_leg_role")]
    pub role: String,
    #[serde(default = "default_true_bool")]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkAggregationConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_mux_listen_port")]
    pub listen_port: u16,
    #[serde(default = "default_mux_scheduler")]
    pub scheduler: String,
    #[serde(default = "default_mux_failover_retries")]
    pub failover_retries: u8,
    #[serde(default = "default_mux_quarantine_threshold")]
    pub quarantine_threshold: u32,
    #[serde(default = "default_mux_quarantine_secs")]
    pub quarantine_secs: u64,
    #[serde(default = "default_mux_heavy_flow_threshold_kib")]
    pub heavy_flow_threshold_kib: u32,
    #[serde(default = "default_mux_dial_timeout_ms")]
    pub dial_timeout_ms: u64,
    #[serde(default = "default_true_bool")]
    pub strict_source_bind: bool,
    #[serde(default = "default_true_bool")]
    pub skip_unsupported_ip_family: bool,
    #[serde(default = "default_true_bool")]
    pub udp_relay_enabled: bool,
    #[serde(default = "default_true_bool")]
    pub auto_refresh_nics: bool,
    #[serde(default = "default_mux_nic_refresh_interval_secs")]
    pub nic_refresh_interval_secs: u32,
    #[serde(default)]
    pub legs: Vec<LinkAggregationLeg>,
}

impl Default for LinkAggregationConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            listen_port: default_mux_listen_port(),
            scheduler: default_mux_scheduler(),
            failover_retries: default_mux_failover_retries(),
            quarantine_threshold: default_mux_quarantine_threshold(),
            quarantine_secs: default_mux_quarantine_secs(),
            heavy_flow_threshold_kib: default_mux_heavy_flow_threshold_kib(),
            dial_timeout_ms: default_mux_dial_timeout_ms(),
            strict_source_bind: true,
            skip_unsupported_ip_family: true,
            udp_relay_enabled: true,
            auto_refresh_nics: true,
            nic_refresh_interval_secs: default_mux_nic_refresh_interval_secs(),
            legs: Vec::new(),
        }
    }
}

impl LinkAggregationConfig {
    pub fn normalize(&mut self) {
        if self.listen_port == 0 {
            self.listen_port = default_mux_listen_port();
        }
        self.scheduler = match self.scheduler.trim().to_ascii_lowercase().as_str() {
            "weighted_rr" => "weighted_rr".to_string(),
            "least_load" => "least_load".to_string(),
            "latency_first" => "latency_first".to_string(),
            "anti_starvation" | "adaptive_balanced" | _ => "adaptive_balanced".to_string(),
        };
        self.failover_retries = self.failover_retries.min(5);
        self.quarantine_threshold = self.quarantine_threshold.clamp(1, 10);
        self.quarantine_secs = self.quarantine_secs.clamp(3, 120);
        self.heavy_flow_threshold_kib = self.heavy_flow_threshold_kib.clamp(16, 1024);
        self.dial_timeout_ms = self.dial_timeout_ms.clamp(1000, 15000);
        self.nic_refresh_interval_secs = self.nic_refresh_interval_secs.clamp(2, 30);
        if self.legs.len() > 16 {
            self.legs.truncate(16);
        }
        let mut seen = std::collections::HashSet::new();
        for (idx, leg) in self.legs.iter_mut().enumerate() {
            let clean_id: String = leg
                .id
                .trim()
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                .take(32)
                .collect();
            let base_id = if clean_id.is_empty() {
                format!("leg_{}", idx + 1)
            } else {
                clean_id
            };
            let mut final_id = base_id.clone();
            let mut suffix = 2usize;
            while !seen.insert(final_id.clone()) {
                final_id = format!("{}_{}", base_id, suffix);
                suffix += 1;
            }
            leg.id = final_id;
            leg.label = leg.label.trim().chars().take(64).collect();
            leg.nic_alias = leg.nic_alias.trim().to_string();
            leg.proxy_name = leg.proxy_name.trim().to_string();
            leg.mode = match leg.mode.trim().to_ascii_lowercase().as_str() {
                "proxy" => "proxy".to_string(),
                _ => "direct".to_string(),
            };
            leg.role = match leg.role.trim().to_ascii_lowercase().as_str() {
                "backup" => "backup".to_string(),
                _ => "primary".to_string(),
            };
            leg.max_active_flows = leg.max_active_flows.min(256);
            leg.weight = leg.weight.clamp(1, 20);
            if leg.label.is_empty() {
                leg.label = if leg.mode == "proxy" && !leg.proxy_name.is_empty() {
                    leg.proxy_name.clone()
                } else if !leg.nic_alias.is_empty() {
                    leg.nic_alias.clone()
                } else {
                    format!("线路 {}", idx + 1)
                };
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkAggregationLegRuntime {
    pub id: String,
    pub label: String,
    pub nic_alias: String,
    pub if_index: u32,
    #[serde(default)]
    pub resolved_if_index: u32,
    pub mode: String,
    pub proxy_name: String,
    pub weight: u32,
    #[serde(default = "default_leg_role")]
    pub role: String,
    #[serde(default)]
    pub max_active_flows: u32,
    pub enabled: bool,
    pub connected: bool,
    pub ipv4: Option<String>,
    pub ipv6: Option<String>,
    #[serde(default)]
    pub link_speed_mbps: Option<u64>,
    pub up_bps: u64,
    pub down_bps: u64,
    pub total_tx_bytes: u64,
    pub total_rx_bytes: u64,
    pub active_flows: u32,
    #[serde(default)]
    pub transferring_flows: u32,
    pub heavy_flows: u32,
    pub ewma_rtt_ms: Option<u64>,
    pub consecutive_failures: u32,
    pub quarantined_until_ms: u64,
    pub assigned_streams: u64,
    pub effective_upstream_port: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkAggregationSelftestResult {
    pub total_streams: u32,
    pub succeeded_streams: u32,
    pub elapsed_ms: u64,
    pub per_leg_streams: HashMap<String, u32>,
    #[serde(default)]
    pub per_leg_bytes: HashMap<String, u64>,
    #[serde(default)]
    pub per_leg_bps: HashMap<String, u64>,
    #[serde(default)]
    pub total_bytes: u64,
    #[serde(default)]
    pub aggregate_bps: u64,
    #[serde(default)]
    pub fairness_index: f64,
    #[serde(default)]
    pub payload_kib_per_stream: u32,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkAggregationSnapshot {
    pub config: LinkAggregationConfig,
    pub running: bool,
    pub active_listen_port: Option<u16>,
    pub outbound_proxy_name: String,
    pub total_active_flows: u32,
    pub total_heavy_flows: u32,
    pub legs: Vec<LinkAggregationLegRuntime>,
    pub available_nics: Vec<LiveNicTelemetry>,
    pub last_error: Option<String>,
}

fn default_overlay_mode() -> String {
    "external_coexist".to_string()
}

fn default_overlay_virtual_cidrs() -> Vec<String> {
    vec![
        "100.64.0.0/10".to_string(),
        "fd7a:115c:a1e0::/48".to_string(),
        "10.144.144.0/24".to_string(),
        "10.126.126.0/24".to_string(),
    ]
}

fn default_overlay_mesh_domains() -> Vec<String> {
    vec!["+.ts.net".to_string(), "+.et.net".to_string()]
}

fn default_tailscale_dns_server() -> String {
    "100.100.100.100".to_string()
}

fn default_easytier_socks5_port() -> u16 {
    17902
}

fn default_et_prefix_len() -> u8 {
    24
}

fn default_et_mtu() -> u32 {
    1380
}

fn default_et_default_protocol() -> String {
    "tcp".to_string()
}

fn default_et_encryption_algo() -> String {
    "aes-gcm".to_string()
}

fn default_et_compress_algo() -> String {
    "None".to_string()
}

fn default_et_relay_whitelist() -> String {
    "*".to_string()
}

fn default_et_multi_thread_count() -> u32 {
    2
}

fn default_et_run_mode() -> String {
    "normal".to_string()
}

fn default_et_log_level() -> String {
    "info".to_string()
}

fn default_et_rpc_portal() -> String {
    "127.0.0.1:15999".to_string()
}

fn default_et_listeners() -> Vec<String> {
    vec![
        "tcp://0.0.0.0:11010".to_string(),
        "udp://0.0.0.0:11010".to_string(),
        "wg://0.0.0.0:11011".to_string(),
        "ws://0.0.0.0:11011/".to_string(),
        "wss://0.0.0.0:11012/".to_string(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierPortForwardRule {
    #[serde(default = "default_et_default_protocol")]
    pub proto: String,
    #[serde(default)]
    pub bind_addr: String,
    #[serde(default)]
    pub dst_addr: String,
    #[serde(default)]
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierProxyNetwork {
    #[serde(default)]
    pub cidr: String,
    #[serde(default)]
    pub mapped_cidr: Option<String>,
    #[serde(default)]
    pub allow: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierVpnPortalClient {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub virtual_ip: String,
    #[serde(default)]
    pub groups: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierVpnPortalConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub wireguard_listen: String,
    #[serde(default)]
    pub wireguard_private_key: String,
    #[serde(default)]
    pub clients: Vec<EasyTierVpnPortalClient>,
}

impl Default for EasyTierVpnPortalConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            wireguard_listen: "0.0.0.0:22022".to_string(),
            wireguard_private_key: String::new(),
            clients: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierAclRule {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub priority: i32,
    #[serde(default = "default_true_bool")]
    pub allow: bool,
    #[serde(default)]
    pub protocol: String,
    #[serde(default)]
    pub ports: Vec<String>,
    #[serde(default)]
    pub source_ips: Vec<String>,
    #[serde(default)]
    pub destination_ips: Vec<String>,
    #[serde(default)]
    pub source_groups: Vec<String>,
    #[serde(default)]
    pub destination_groups: Vec<String>,
    #[serde(default = "default_true_bool")]
    pub stateful: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierAclChain {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub chain_type: String,
    #[serde(default = "default_true_bool")]
    pub enabled: bool,
    #[serde(default = "default_true_bool")]
    pub default_allow: bool,
    #[serde(default)]
    pub rules: Vec<EasyTierAclRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierAclConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub group_declares: Vec<String>,
    #[serde(default)]
    pub group_members: Vec<String>,
    #[serde(default)]
    pub chains: Vec<EasyTierAclChain>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierFlags {
    #[serde(default = "default_et_default_protocol")]
    pub default_protocol: String,
    #[serde(default)]
    pub dev_name: String,
    #[serde(default = "default_et_mtu")]
    pub mtu: u32,
    #[serde(default = "default_true_bool")]
    pub enable_encryption: bool,
    #[serde(default = "default_et_encryption_algo")]
    pub encryption_algorithm: String,
    #[serde(default = "default_true_bool")]
    pub enable_ipv6: bool,
    #[serde(default)]
    pub latency_first: bool,
    #[serde(default)]
    pub enable_exit_node: bool,
    #[serde(default)]
    pub no_tun: bool,
    #[serde(default)]
    pub use_smoltcp: bool,
    #[serde(default = "default_et_relay_whitelist")]
    pub relay_network_whitelist: String,
    #[serde(default)]
    pub disable_p2p: bool,
    #[serde(default)]
    pub p2p_only: bool,
    #[serde(default)]
    pub relay_all_peer_rpc: bool,
    #[serde(default)]
    pub disable_udp_hole_punching: bool,
    #[serde(default)]
    pub disable_tcp_hole_punching: bool,
    #[serde(default)]
    pub disable_sym_hole_punching: bool,
    #[serde(default = "default_true_bool")]
    pub multi_thread: bool,
    #[serde(default = "default_et_multi_thread_count")]
    pub multi_thread_count: u32,
    #[serde(default = "default_et_compress_algo")]
    pub data_compress_algo: String,
    #[serde(default = "default_true_bool")]
    pub bind_device: bool,
    #[serde(default)]
    pub enable_kcp_proxy: bool,
    #[serde(default)]
    pub disable_kcp_input: bool,
    #[serde(default)]
    pub disable_relay_kcp: bool,
    #[serde(default)]
    pub enable_quic_proxy: bool,
    #[serde(default)]
    pub disable_quic_input: bool,
    #[serde(default)]
    pub disable_relay_quic: bool,
    #[serde(default)]
    pub proxy_forward_by_system: bool,
    #[serde(default)]
    pub accept_dns: bool,
    #[serde(default)]
    pub private_mode: bool,
    #[serde(default)]
    pub disable_upnp: bool,
    #[serde(default)]
    pub disable_relay_data: bool,
    #[serde(default)]
    pub enable_udp_broadcast_relay: bool,
    #[serde(default)]
    pub enable_udp_fec: bool,
    #[serde(default)]
    pub instance_recv_bps_limit: u64,
}

impl Default for EasyTierFlags {
    fn default() -> Self {
        Self {
            default_protocol: default_et_default_protocol(),
            dev_name: String::new(),
            mtu: default_et_mtu(),
            enable_encryption: true,
            encryption_algorithm: default_et_encryption_algo(),
            enable_ipv6: true,
            latency_first: false,
            enable_exit_node: false,
            no_tun: false,
            use_smoltcp: false,
            relay_network_whitelist: default_et_relay_whitelist(),
            disable_p2p: false,
            p2p_only: false,
            relay_all_peer_rpc: false,
            disable_udp_hole_punching: false,
            disable_tcp_hole_punching: false,
            disable_sym_hole_punching: false,
            multi_thread: true,
            multi_thread_count: default_et_multi_thread_count(),
            data_compress_algo: default_et_compress_algo(),
            bind_device: true,
            enable_kcp_proxy: false,
            disable_kcp_input: false,
            disable_relay_kcp: false,
            enable_quic_proxy: false,
            disable_quic_input: false,
            disable_relay_quic: false,
            proxy_forward_by_system: false,
            accept_dns: false,
            private_mode: false,
            disable_upnp: false,
            disable_relay_data: false,
            enable_udp_broadcast_relay: false,
            enable_udp_fec: false,
            instance_recv_bps_limit: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierNetworkProfile {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub instance_name: String,
    #[serde(default)]
    pub hostname: String,
    #[serde(default = "default_true_bool")]
    pub dhcp: bool,
    #[serde(default)]
    pub ipv4: String,
    #[serde(default = "default_et_prefix_len")]
    pub network_length: u8,
    #[serde(default)]
    pub ipv6: String,
    #[serde(default)]
    pub network_name: String,
    #[serde(default)]
    pub network_secret: String,
    #[serde(default)]
    pub peers: Vec<String>,
    #[serde(default = "default_et_listeners")]
    pub listeners: Vec<String>,
    #[serde(default)]
    pub mapped_listeners: Vec<String>,
    #[serde(default)]
    pub exit_nodes: Vec<String>,
    #[serde(default)]
    pub routes: Vec<String>,
    #[serde(default)]
    pub proxy_networks: Vec<EasyTierProxyNetwork>,
    #[serde(default)]
    pub port_forwards: Vec<EasyTierPortForwardRule>,
    #[serde(default)]
    pub socks5_proxy: String,
    #[serde(default)]
    pub rpc_portal_port: u16,
    #[serde(default)]
    pub tcp_whitelist: Vec<String>,
    #[serde(default)]
    pub udp_whitelist: Vec<String>,
    #[serde(default)]
    pub stun_servers: Vec<String>,
    #[serde(default)]
    pub vpn_portal: EasyTierVpnPortalConfig,
    #[serde(default)]
    pub acl: EasyTierAclConfig,
    #[serde(default)]
    pub flags: EasyTierFlags,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub raw_toml_override: Option<String>,
}

impl Default for EasyTierNetworkProfile {
    fn default() -> Self {
        Self {
            id: "default-mesh".to_string(),
            instance_name: "default".to_string(),
            hostname: String::new(),
            dhcp: true,
            ipv4: String::new(),
            network_length: default_et_prefix_len(),
            ipv6: String::new(),
            network_name: "easytier".to_string(),
            network_secret: String::new(),
            peers: Vec::new(),
            listeners: default_et_listeners(),
            mapped_listeners: Vec::new(),
            exit_nodes: Vec::new(),
            routes: Vec::new(),
            proxy_networks: Vec::new(),
            port_forwards: Vec::new(),
            socks5_proxy: String::new(),
            rpc_portal_port: 0,
            tcp_whitelist: Vec::new(),
            udp_whitelist: Vec::new(),
            stun_servers: Vec::new(),
            vpn_portal: EasyTierVpnPortalConfig::default(),
            acl: EasyTierAclConfig::default(),
            flags: EasyTierFlags::default(),
            auto_start: false,
            raw_toml_override: None,
        }
    }
}

impl EasyTierNetworkProfile {
    pub fn normalize(&mut self) {
        let clean_id: String = self
            .id
            .trim()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .take(64)
            .collect();
        self.id = if clean_id.is_empty()
            || clean_id.eq_ignore_ascii_case("__config_server__")
            || clean_id.eq_ignore_ascii_case("__external__")
        {
            uuid::Uuid::new_v4().to_string()
        } else {
            clean_id
        };
        self.instance_name = self.instance_name.trim().chars().take(64).collect();
        if self.instance_name.is_empty() {
            self.instance_name = self.network_name.trim().to_string();
        }
        if self.instance_name.is_empty() {
            self.instance_name = "default".to_string();
        }
        self.hostname = self.hostname.trim().chars().take(64).collect();
        self.ipv4 = self.ipv4.trim().to_string();
        self.network_length = self.network_length.clamp(8, 32);
        self.ipv6 = self.ipv6.trim().to_string();
        self.network_name = self.network_name.trim().to_string();
        self.network_secret = self.network_secret.trim().to_string();
        self.socks5_proxy = self.socks5_proxy.trim().to_string();
        self.flags.mtu = self.flags.mtu.clamp(576, 1500);
        self.flags.multi_thread_count = self.flags.multi_thread_count.clamp(1, 16);
        self.flags.default_protocol = match self.flags.default_protocol.trim().to_ascii_lowercase().as_str() {
            "udp" | "wg" | "ws" | "wss" | "quic" => self.flags.default_protocol.trim().to_ascii_lowercase(),
            _ => "tcp".to_string(),
        };
        self.flags.data_compress_algo = match self.flags.data_compress_algo.trim().to_ascii_lowercase().as_str() {
            "zstd" => "Zstd".to_string(),
            "lzo" => "Lzo".to_string(),
            _ => "None".to_string(),
        };
        self.flags.encryption_algorithm = match self.flags.encryption_algorithm.trim().to_ascii_lowercase().as_str() {
            "chacha20" => "chacha20".to_string(),
            "aes-gcm-256" => "aes-gcm-256".to_string(),
            "xor" => "xor".to_string(),
            "openssl-aes128-gcm" => "openssl-aes128-gcm".to_string(),
            "openssl-aes256-gcm" => "openssl-aes256-gcm".to_string(),
            "openssl-chacha20" => "openssl-chacha20".to_string(),
            _ => "aes-gcm".to_string(),
        };
        self.peers = self.peers.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(32).collect();
        self.listeners = self.listeners.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(16).collect();
        self.mapped_listeners = self.mapped_listeners.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(16).collect();
        self.exit_nodes = self.exit_nodes.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(16).collect();
        self.routes = self.routes.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(32).collect();
        self.tcp_whitelist = self.tcp_whitelist.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(64).collect();
        self.udp_whitelist = self.udp_whitelist.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(64).collect();
        self.stun_servers = self.stun_servers.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(16).collect();
        self.proxy_networks.truncate(32);
        self.port_forwards.truncate(64);
        for pf in &mut self.port_forwards {
            pf.proto = if pf.proto.trim().eq_ignore_ascii_case("udp") {
                "udp".to_string()
            } else {
                "tcp".to_string()
            };
            pf.bind_addr = pf.bind_addr.trim().to_string();
            pf.dst_addr = pf.dst_addr.trim().to_string();
            pf.comment = pf.comment.trim().chars().take(64).collect();
        }
        self.vpn_portal.wireguard_listen = self.vpn_portal.wireguard_listen.trim().to_string();
        self.vpn_portal.wireguard_private_key = self.vpn_portal.wireguard_private_key.trim().to_string();
        self.vpn_portal.clients.truncate(64);
        self.acl.chains.truncate(16);
        for ch in &mut self.acl.chains {
            ch.chain_type = match ch.chain_type.trim().to_ascii_lowercase().as_str() {
                "outbound" => "outbound".to_string(),
                "forward" => "forward".to_string(),
                _ => "inbound".to_string(),
            };
            ch.rules.truncate(64);
        }
        if let Some(ref raw) = self.raw_toml_override {
            if raw.trim().is_empty() {
                self.raw_toml_override = None;
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayMeshConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_overlay_mode")]
    pub mode: String,
    #[serde(default = "default_overlay_virtual_cidrs")]
    pub virtual_cidrs: Vec<String>,
    #[serde(default = "default_overlay_mesh_domains")]
    pub mesh_domains: Vec<String>,
    #[serde(default = "default_tailscale_dns_server")]
    pub tailscale_dns_server: String,
    #[serde(default)]
    pub managed_easytier_enabled: bool,
    #[serde(default)]
    pub easytier_binary_path: String,
    #[serde(default = "default_easytier_socks5_port")]
    pub easytier_socks5_port: u16,
    #[serde(default)]
    pub easytier_ipv4: String,
    #[serde(default)]
    pub easytier_network_name: String,
    #[serde(default)]
    pub easytier_network_secret: String,
    #[serde(default)]
    pub easytier_peers: Vec<String>,
    #[serde(default)]
    pub easytier_coexist_enabled: Option<bool>,
    #[serde(default)]
    pub tailscale_coexist_enabled: Option<bool>,
    #[serde(default)]
    pub easytier_cidrs: Vec<String>,
    #[serde(default)]
    pub easytier_domains: Vec<String>,
    #[serde(default)]
    pub tailscale_cidrs: Vec<String>,
    #[serde(default)]
    pub tailscale_domains: Vec<String>,
    #[serde(default = "default_et_run_mode")]
    pub easytier_run_mode: String,
    #[serde(default)]
    pub easytier_config_server: String,
    #[serde(default)]
    pub easytier_config_server_enabled: bool,
    #[serde(default)]
    pub easytier_machine_id: String,
    #[serde(default = "default_et_log_level")]
    pub easytier_log_level: String,
    #[serde(default = "default_et_rpc_portal")]
    pub easytier_rpc_portal: String,
    #[serde(default)]
    pub easytier_config_dir: String,
    #[serde(default)]
    pub easytier_log_dir: String,
    #[serde(default)]
    pub easytier_cli_path: String,
    #[serde(default)]
    pub easytier_active_network_id: String,
    #[serde(default)]
    pub easytier_networks: Vec<EasyTierNetworkProfile>,
    #[serde(default)]
    pub tailscale_auto_start: bool,
}

impl Default for OverlayMeshConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: default_overlay_mode(),
            virtual_cidrs: default_overlay_virtual_cidrs(),
            mesh_domains: default_overlay_mesh_domains(),
            tailscale_dns_server: default_tailscale_dns_server(),
            managed_easytier_enabled: false,
            easytier_binary_path: String::new(),
            easytier_socks5_port: default_easytier_socks5_port(),
            easytier_ipv4: String::new(),
            easytier_network_name: String::new(),
            easytier_network_secret: String::new(),
            easytier_peers: Vec::new(),
            easytier_coexist_enabled: None,
            tailscale_coexist_enabled: None,
            easytier_cidrs: Vec::new(),
            easytier_domains: Vec::new(),
            tailscale_cidrs: Vec::new(),
            tailscale_domains: Vec::new(),
            easytier_run_mode: default_et_run_mode(),
            easytier_config_server: String::new(),
            easytier_config_server_enabled: false,
            easytier_machine_id: String::new(),
            easytier_log_level: default_et_log_level(),
            easytier_rpc_portal: default_et_rpc_portal(),
            easytier_config_dir: String::new(),
            easytier_log_dir: String::new(),
            easytier_cli_path: String::new(),
            easytier_active_network_id: String::new(),
            easytier_networks: Vec::new(),
            tailscale_auto_start: false,
        }
    }
}

impl OverlayMeshConfig {
    pub fn effective_easytier_coexist_enabled(&self) -> bool {
        self.easytier_coexist_enabled.unwrap_or(self.enabled)
    }

    pub fn effective_tailscale_coexist_enabled(&self) -> bool {
        self.tailscale_coexist_enabled.unwrap_or(self.enabled)
    }

    pub fn has_any_coexist_enabled(&self) -> bool {
        self.effective_easytier_coexist_enabled() || self.effective_tailscale_coexist_enabled()
    }

    pub fn normalize(&mut self) {
        self.mode = match self.mode.trim().to_ascii_lowercase().as_str() {
            "single_tun_userspace" => "single_tun_userspace".to_string(),
            _ => "external_coexist".to_string(),
        };
        if self.easytier_socks5_port == 0 {
            self.easytier_socks5_port = default_easytier_socks5_port();
        }
        self.tailscale_dns_server = self.tailscale_dns_server.trim().to_string();
        self.easytier_binary_path = self.easytier_binary_path.trim().to_string();
        self.easytier_cli_path = self.easytier_cli_path.trim().to_string();
        self.easytier_ipv4 = self.easytier_ipv4.trim().to_string();
        self.easytier_network_name = self.easytier_network_name.trim().to_string();
        self.easytier_network_secret = self.easytier_network_secret.trim().to_string();
        self.easytier_run_mode = match self.easytier_run_mode.trim().to_ascii_lowercase().as_str() {
            "service" => "service".to_string(),
            _ => "normal".to_string(),
        };
        self.easytier_config_server = self.easytier_config_server.trim().to_string();
        self.easytier_machine_id = self.easytier_machine_id.trim().to_string();
        self.easytier_log_level = match self.easytier_log_level.trim().to_ascii_lowercase().as_str() {
            "off" | "error" | "warn" | "debug" | "trace" => {
                self.easytier_log_level.trim().to_ascii_lowercase()
            }
            _ => "info".to_string(),
        };

        let dedup_list = |items: &[String], lower: bool| -> Vec<String> {
            let mut seen = std::collections::HashSet::new();
            items
                .iter()
                .map(|c| {
                    let t = c.trim();
                    if lower {
                        t.to_ascii_lowercase()
                    } else {
                        t.to_string()
                    }
                })
                .filter(|c| !c.is_empty() && seen.insert(c.to_ascii_lowercase()))
                .take(32)
                .collect()
        };
        self.virtual_cidrs = dedup_list(&self.virtual_cidrs, false);
        self.mesh_domains = dedup_list(&self.mesh_domains, true);
        self.easytier_peers = dedup_list(&self.easytier_peers, false);
        self.easytier_cidrs = dedup_list(&self.easytier_cidrs, false);
        self.easytier_domains = dedup_list(&self.easytier_domains, true);
        self.tailscale_cidrs = dedup_list(&self.tailscale_cidrs, false);
        self.tailscale_domains = dedup_list(&self.tailscale_domains, true);

        self.easytier_networks.truncate(16);
        let mut seen_net = std::collections::HashSet::new();
        for net in &mut self.easytier_networks {
            net.normalize();
            let base = net.id.clone();
            let mut cur = base.clone();
            let mut n = 2usize;
            while !seen_net.insert(cur.clone()) {
                cur = format!("{}-{}", base, n);
                n += 1;
            }
            net.id = cur;
        }
        self.easytier_active_network_id = self.easytier_active_network_id.trim().to_string();
        if !self.easytier_networks.is_empty()
            && !self
                .easytier_networks
                .iter()
                .any(|n| n.id == self.easytier_active_network_id)
        {
            self.easytier_active_network_id = self.easytier_networks[0].id.clone();
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayPeerItem {
    pub id: String,
    pub hostname: String,
    pub virtual_ip: String,
    pub provider: String,
    pub online: bool,
    pub relay_or_direct: String,
    pub last_ping_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierPeerRow {
    pub cidr: String,
    pub ipv4: String,
    pub hostname: String,
    pub cost: String,
    pub tunnel_proto: String,
    pub lat_ms: String,
    pub rx_bytes_text: String,
    pub tx_bytes_text: String,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub loss_rate: String,
    pub nat_type: String,
    pub version: String,
    pub peer_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierNodeDetail {
    pub peer_id: String,
    pub dev_name: String,
    pub virtual_ipv4: String,
    pub virtual_ipv6: String,
    pub hostname: String,
    pub version: String,
    pub public_ipv4: String,
    pub public_ipv6: String,
    pub local_ipv4s: Vec<String>,
    pub local_ipv6s: Vec<String>,
    pub udp_nat_type: String,
    pub tcp_nat_type: String,
    pub listeners: Vec<String>,
    pub proxy_cidrs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NicMetricEntry {
    pub if_index: u32,
    pub alias: String,
    pub description: String,
    pub is_physical: bool,
    pub connected: bool,
    pub ipv4: Option<String>,
    pub ipv6: Option<String>,
    pub link_speed_mbps: Option<u64>,
    pub has_ipv4: bool,
    pub ipv4_metric: Option<u32>,
    pub ipv4_automatic: bool,
    pub has_ipv6: bool,
    pub ipv6_metric: Option<u32>,
    pub ipv6_automatic: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NicMetricsSnapshot {
    pub elevated: bool,
    pub service_available: bool,
    pub items: Vec<NicMetricEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OverlayVirtualNicStatus {
    pub easytier_wintun_present: bool,
    pub easytier_wintun_path: Option<String>,
    pub easytier_packet_dll_present: bool,
    pub easytier_adapter_count: usize,
    pub easytier_driver_ready: bool,
    pub tailscale_installed: bool,
    pub tailscale_bin_path: Option<String>,
    pub tailscale_service_running: bool,
    pub tailscale_adapter_count: usize,
    pub tailscale_driver_ready: bool,
    pub process_elevated: bool,
    pub prismline_service_running: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TailscaleInstallerInfo {
    pub version: String,
    pub file_name: String,
    pub download_url: String,
    pub arch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierInstanceRuntime {
    pub network_id: String,
    pub running: bool,
    pub run_mode: String,
    pub pid: Option<u32>,
    pub rpc_port: Option<u16>,
    pub up_bps: u64,
    pub down_bps: u64,
    pub tx_total_bytes: u64,
    pub rx_total_bytes: u64,
    pub node_detail: Option<EasyTierNodeDetail>,
    pub peers: Vec<EasyTierPeerRow>,
    pub events: Vec<String>,
    pub last_error: Option<String>,
    #[serde(default)]
    pub history_1m: Vec<TelemetrySpeedPoint>,
    #[serde(default)]
    pub history_1h: Vec<TelemetrySpeedPoint>,
    #[serde(default)]
    pub history_24h: Vec<TelemetrySpeedPoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierVpnPortalClientInfo {
    pub name: String,
    pub virtual_ip: String,
    pub state: String,
    pub endpoint: String,
    pub tunnel_ip: String,
    pub groups: Vec<String>,
    pub client_config: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierVpnPortalStatus {
    pub vpn_type: String,
    pub listener: String,
    pub clients: Vec<EasyTierVpnPortalClientInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EasyTierReleaseInfo {
    pub current_version: Option<String>,
    pub latest_version: String,
    pub asset_name: Option<String>,
    pub download_url: Option<String>,
    pub release_url: String,
    pub has_update: bool,
    pub asset_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TailscaleSelfInfo {
    pub hostname: String,
    pub dns_name: String,
    pub tailscale_ips: Vec<String>,
    pub online: bool,
    pub magic_dns_suffix: String,
    pub backend_state: String,
    pub version: String,
    pub exit_node_status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayMeshSnapshot {
    pub config: OverlayMeshConfig,
    pub detected_easytier_nics: Vec<String>,
    pub detected_tailscale_nics: Vec<String>,
    pub external_easytier_running: bool,
    pub external_tailscale_running: bool,
    pub detected_easytier_bin: Option<String>,
    #[serde(default)]
    pub detected_easytier_cli_bin: Option<String>,
    pub detected_tailscale_bin: Option<String>,
    #[serde(default)]
    pub easytier_version: Option<String>,
    pub managed_easytier_running: bool,
    pub managed_easytier_pid: Option<u32>,
    #[serde(default)]
    pub easytier_instances: Vec<EasyTierInstanceRuntime>,
    #[serde(default)]
    pub easytier_config_server_running: bool,
    #[serde(default)]
    pub easytier_config_server_pid: Option<u32>,
    #[serde(default)]
    pub easytier_config_server_rpc_port: Option<u16>,
    #[serde(default)]
    pub easytier_config_server_runtime: Option<EasyTierInstanceRuntime>,
    #[serde(default)]
    pub tailscale_self: Option<TailscaleSelfInfo>,
    #[serde(default)]
    pub tailscale_peers: Vec<OverlayPeerItem>,
    pub cli_preview: String,
    pub socks5_bind_warning: String,
    #[serde(default)]
    pub windows_network_profile: String,
    #[serde(default)]
    pub firewall_loopback_command: String,
    pub peers: Vec<OverlayPeerItem>,
    pub injected_rules_preview: Vec<String>,
    #[serde(default)]
    pub easytier_injected_rules_preview: Vec<String>,
    #[serde(default)]
    pub tailscale_injected_rules_preview: Vec<String>,
    #[serde(default)]
    pub virtual_nic_status: OverlayVirtualNicStatus,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WebDavBackupEntry {
    pub file_name: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub modified_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalBackupEntry {
    pub file_name: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayAutostartNetworkItem {
    pub id: String,
    pub label: String,
    pub auto_start: bool,
    pub running: bool,
    pub no_tun: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartupPrivilegeSnapshot {
    pub is_elevated: bool,
    pub integrity_rid: Option<u32>,
    pub integrity_label: String,
    pub current_pid: u32,
    pub exe_path: String,
    pub service_installed: bool,
    pub service_running: bool,
    pub service_pipe_reachable: bool,
    pub launch_at_login: bool,
    pub launch_at_login_elevated: bool,
    pub silent_autostart: bool,
    pub start_minimized: bool,
    pub close_to_tray: bool,
    pub auto_start_core: bool,
    pub auto_run_baseline_audit: bool,
    pub hkcu_run_registered: bool,
    pub hkcu_run_command: Option<String>,
    pub scheduled_task_registered: bool,
    pub scheduled_task_command: Option<String>,
    pub registration_in_sync: bool,
    pub expected_args: String,
    pub latest_audit_at: Option<String>,
    pub overlay_config_server_enabled: bool,
    pub overlay_managed_easytier_enabled: bool,
    pub overlay_tailscale_auto_start: bool,
    pub overlay_networks: Vec<OverlayAutostartNetworkItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LogArchiveEntry {
    pub file_name: String,
    pub source: String,
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LogCacheSummary {
    pub total_bytes: u64,
    pub archive_count: usize,
    pub memory_lines: usize,
    pub archives: Vec<LogArchiveEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RouteTraceHop {
    pub hop: u8,
    #[serde(default)]
    pub ip: Option<String>,
    #[serde(default)]
    pub rtts_ms: Vec<f64>,
    #[serde(default)]
    pub avg_rtt_ms: Option<f64>,
    pub timeout: bool,
    #[serde(default)]
    pub asn: String,
    #[serde(default)]
    pub org: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub carrier_tag: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RouteTraceReport {
    pub target: String,
    #[serde(default)]
    pub hops: Vec<RouteTraceHop>,
    pub outbound_summary: String,
    pub return_route_note: String,
    #[serde(default)]
    pub carrier_chain: Vec<String>,
    pub elapsed_ms: u64,
    pub checked_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BandwidthSpeedtestTick {
    pub phase: String,
    pub elapsed_ms: u64,
    pub download_mbps: f64,
    pub upload_mbps: f64,
    pub bytes_transferred: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BandwidthSpeedtestReport {
    pub provider: String,
    pub route_label: String,
    pub download_mbps: f64,
    pub peak_download_mbps: f64,
    pub upload_mbps: f64,
    pub peak_upload_mbps: f64,
    #[serde(default)]
    pub latency_ms: Option<f64>,
    #[serde(default)]
    pub jitter_ms: Option<f64>,
    pub download_bytes: u64,
    pub upload_bytes: u64,
    #[serde(default)]
    pub ticks: Vec<BandwidthSpeedtestTick>,
    pub checked_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MirrorProbeResult {
    pub prefix: String,
    pub reachable: bool,
    #[serde(default)]
    pub latency_ms: Option<i64>,
    #[serde(default)]
    pub status_code: Option<u16>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedUpdateCheckResult {
    #[serde(default)]
    pub app: Option<CoreReleaseCheck>,
    #[serde(default)]
    pub app_error: Option<String>,
    #[serde(default)]
    pub mihomo: Option<CoreReleaseCheck>,
    #[serde(default)]
    pub mihomo_error: Option<String>,
    #[serde(default)]
    pub easytier: Option<EasyTierReleaseInfo>,
    #[serde(default)]
    pub easytier_error: Option<String>,
    pub checked_at_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveTrayMetrics {
    pub core_running: bool,
    pub proxy_mode: String,
    pub up_bps: u64,
    pub down_bps: u64,
    pub active_connections: usize,
    pub active_group: String,
    pub active_node: String,
    #[serde(default)]
    pub active_delay_ms: Option<i64>,
    pub mesh_peers_online: usize,
    pub updated_at_ms: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proxy_node_fields_normalize_filters_unknown_dedups_and_keeps_explicit_empty() {
        let def = AdvancedCustomization::default();
        assert_eq!(
            def.proxy_node_fields,
            vec!["protocol", "delay", "ip", "asn", "risk", "tags", "purity"]
        );

        let mut custom = AdvancedCustomization {
            proxy_node_fields: vec![
                "purity".into(),
                "bogus".into(),
                "ip".into(),
                "purity".into(),
                "delay".into(),
            ],
            ..Default::default()
        };
        custom.normalize();
        assert_eq!(custom.proxy_node_fields, vec!["purity", "ip", "delay"]);

        let mut empty = AdvancedCustomization {
            proxy_node_fields: Vec::new(),
            ..Default::default()
        };
        empty.normalize();
        assert!(empty.proxy_node_fields.is_empty());
    }

    #[test]
    fn proxy_node_card_layout_normalizes_dedups_and_fills_missing_parts() {
        let mut layout = ProxyNodeCardLayout {
            left: vec!["title".into(), "bogus".into(), "ip".into(), "ip".into()],
            right: vec!["ip".into(), "delay".into(), "risk".into()],
            hidden: vec!["asn".into(), "delay".into()],
            show_purity: false,
        };
        layout.normalize();
        assert_eq!(layout.left, vec!["title", "ip", "protocol", "location"]);
        assert_eq!(layout.right, vec!["delay", "risk", "tags"]);
        assert_eq!(layout.hidden, vec!["asn"]);
        assert!(!layout.show_purity);

        // Partial JSON keeps "title" in right instead of default_proxy_card_left stealing it back
        let mut partial: ProxyNodeCardLayout =
            serde_json::from_str(r#"{"right":["title","delay"]}"#).unwrap();
        partial.normalize();
        assert_eq!(partial.right, vec!["title", "delay", "risk", "tags"]);
        assert_eq!(partial.left, vec!["protocol", "location", "ip", "asn"]);
        assert!(partial.show_purity);

        // Legacy settings.json missing proxyNodeLayout migrates proxyNodeFields -> hidden/showPurity
        let mut legacy: AdvancedCustomization = serde_json::from_str(
            r#"{"proxyNodeFields":["protocol","delay","ip","purity"]}"#,
        )
        .unwrap();
        assert!(legacy.proxy_node_layout.is_none());
        legacy.normalize();
        let migrated = legacy.proxy_node_layout.expect("migrated layout");
        assert_eq!(migrated.hidden, vec!["asn", "risk", "tags"]);
        assert!(migrated.show_purity);
        assert!(migrated.left.contains(&"title".to_string()));
        assert!(migrated.left.contains(&"location".to_string()));
    }

    #[test]
    fn layout_schema_v4_migrates_nic_metric_into_toolbox_widgets() {
        let mut adv: AdvancedCustomization = serde_json::from_str(
            r#"{"layoutSchemaVersion":4,"toolboxWidgets":["env_audit","exit_matrix"]}"#,
        )
        .unwrap();
        adv.normalize();
        assert_eq!(adv.layout_schema_version, 7);
        assert_eq!(
            adv.toolbox_widgets,
            vec![
                "env_audit",
                "nic_metric",
                "exit_matrix",
                "route_trace",
                "bandwidth_speedtest"
            ]
        );
    }

    #[test]
    fn r115_module_span_and_startup_defaults_normalize_cleanly() {
        let mut adv: AdvancedCustomization = serde_json::from_str(
            r#"{"pageSections":{"settings_appearance":[{"id":"a","visible":true,"span":2},{"id":"b","visible":true,"span":1},{"id":"c","visible":false,"span":9}]}}"#,
        )
        .unwrap();
        adv.normalize();
        let items = adv.page_sections.get("settings_appearance").unwrap();
        assert_eq!(items[0].span, Some(2));
        assert_eq!(items[1].span, Some(1));
        assert_eq!(items[2].span, None);

        let settings = AppSettings::default();
        assert!(!settings.launch_at_login_elevated);
        assert!(settings.silent_autostart);
        assert!(settings.auto_run_baseline_audit);

        let ov = OverlayMeshConfig::default();
        assert!(!ov.tailscale_auto_start);
    }

    #[test]
    fn granular_font_sizes_default_fallback_and_clamp() {
        let mut legacy: AdvancedCustomization = serde_json::from_str("{}").unwrap();
        legacy.normalize();
        assert_eq!(legacy.layout_schema_version, 7);
        assert_eq!(legacy.page_title_font_size_px, 16);
        assert_eq!(legacy.card_title_font_size_px, 15);
        assert_eq!(legacy.sidebar_font_size_px, 13);
        assert_eq!(legacy.row_font_size_px, 13);
        assert_eq!(legacy.badge_font_size_px, 11);

        // Uncustomized v6 defaults migrate cleanly to scientific v7 defaults.
        let mut v6_default: AdvancedCustomization = serde_json::from_str(
            r#"{"layoutSchemaVersion":6,"pageTitleFontSizePx":17,"cardTitleFontSizePx":16,"sidebarFontSizePx":13,"rowFontSizePx":14,"badgeFontSizePx":12}"#,
        )
        .unwrap();
        v6_default.normalize();
        assert_eq!(v6_default.layout_schema_version, 7);
        assert_eq!(v6_default.page_title_font_size_px, 16);
        assert_eq!(v6_default.card_title_font_size_px, 15);
        assert_eq!(v6_default.sidebar_font_size_px, 13);
        assert_eq!(v6_default.row_font_size_px, 13);
        assert_eq!(v6_default.badge_font_size_px, 11);

        // Any user-customized v6 font size tuple is preserved intact.
        let mut v6_custom: AdvancedCustomization = serde_json::from_str(
            r#"{"layoutSchemaVersion":6,"pageTitleFontSizePx":17,"cardTitleFontSizePx":16,"sidebarFontSizePx":13,"rowFontSizePx":16,"badgeFontSizePx":12}"#,
        )
        .unwrap();
        v6_custom.normalize();
        assert_eq!(v6_custom.layout_schema_version, 7);
        assert_eq!(v6_custom.page_title_font_size_px, 17);
        assert_eq!(v6_custom.row_font_size_px, 16);

        let mut extreme = AdvancedCustomization {
            page_title_font_size_px: 0,
            card_title_font_size_px: 99,
            sidebar_font_size_px: 5,
            row_font_size_px: 16,
            badge_font_size_px: 20,
            ..Default::default()
        };
        extreme.normalize();
        assert_eq!(extreme.page_title_font_size_px, 16);
        assert_eq!(extreme.card_title_font_size_px, 22);
        assert_eq!(extreme.sidebar_font_size_px, 11);
        assert_eq!(extreme.row_font_size_px, 16);
        assert_eq!(extreme.badge_font_size_px, 15);
    }
}
