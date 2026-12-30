//! Pure-Rust dynamic 32x32 RGBA secondary system tray status icon renderer.
//! Windows `tray.set_title()` is a no-op, so live speed / delay / connection counts
//! are rasterized directly into a crisp bitmap badge via `set_icon()` + multi-line tooltip.

use tauri::image::Image;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Wry};

use crate::models::{AppSettings, LiveTrayMetrics};

pub const STATUS_TRAY_ID: &str = "prismline-status-tray";
const SIZE: usize = 32;

fn glyph_3x5(ch: char) -> [u8; 5] {
    match ch {
        '0' => [0b111, 0b101, 0b101, 0b101, 0b111],
        '1' => [0b010, 0b110, 0b010, 0b010, 0b111],
        '2' => [0b111, 0b001, 0b111, 0b100, 0b111],
        '3' => [0b111, 0b001, 0b111, 0b001, 0b111],
        '4' => [0b101, 0b101, 0b111, 0b001, 0b001],
        '5' => [0b111, 0b100, 0b111, 0b001, 0b111],
        '6' => [0b111, 0b100, 0b111, 0b101, 0b111],
        '7' => [0b111, 0b001, 0b010, 0b010, 0b010],
        '8' => [0b111, 0b101, 0b111, 0b101, 0b111],
        '9' => [0b111, 0b101, 0b111, 0b001, 0b111],
        'K' | 'k' => [0b101, 0b101, 0b110, 0b101, 0b101],
        'M' | 'm' => [0b101, 0b111, 0b111, 0b101, 0b101],
        'G' | 'g' => [0b111, 0b100, 0b101, 0b101, 0b111],
        'B' | 'b' => [0b110, 0b101, 0b110, 0b101, 0b110],
        'S' | 's' => [0b111, 0b100, 0b111, 0b001, 0b111],
        '.' => [0b000, 0b000, 0b000, 0b000, 0b010],
        '-' => [0b000, 0b000, 0b111, 0b000, 0b000],
        '+' => [0b000, 0b010, 0b111, 0b010, 0b000],
        _ => [0, 0, 0, 0, 0],
    }
}

fn glyph_width(ch: char) -> usize {
    if ch == '.' { 2 } else { 3 }
}

fn draw_px(buf: &mut [u8], x: i32, y: i32, rgba: [u8; 4]) {
    if x < 0 || y < 0 || x >= SIZE as i32 || y >= SIZE as i32 {
        return;
    }
    let idx = (y as usize * SIZE + x as usize) * 4;
    let a = rgba[3] as f32 / 255.0;
    let inv = 1.0 - a;
    for c in 0..3 {
        buf[idx + c] = (rgba[c] as f32 * a + buf[idx + c] as f32 * inv)
            .round()
            .clamp(0.0, 255.0) as u8;
    }
    buf[idx + 3] = ((a + (buf[idx + 3] as f32 / 255.0) * inv) * 255.0)
        .round()
        .clamp(0.0, 255.0) as u8;
}

fn fill_rounded_rect(buf: &mut [u8], x0: i32, y0: i32, w: i32, h: i32, r: i32, rgba: [u8; 4]) {
    for y in y0..y0 + h {
        for x in x0..x0 + w {
            let mut inside = true;
            if x < x0 + r && y < y0 + r {
                let dx = x0 + r - x;
                let dy = y0 + r - y;
                inside = dx * dx + dy * dy <= r * r + r;
            } else if x >= x0 + w - r && y < y0 + r {
                let dx = x - (x0 + w - r - 1);
                let dy = y0 + r - y;
                inside = dx * dx + dy * dy <= r * r + r;
            } else if x < x0 + r && y >= y0 + h - r {
                let dx = x0 + r - x;
                let dy = y - (y0 + h - r - 1);
                inside = dx * dx + dy * dy <= r * r + r;
            } else if x >= x0 + w - r && y >= y0 + h - r {
                let dx = x - (x0 + w - r - 1);
                let dy = y - (y0 + h - r - 1);
                inside = dx * dx + dy * dy <= r * r + r;
            }
            if inside {
                draw_px(buf, x, y, rgba);
            }
        }
    }
}

fn draw_text_centered(buf: &mut [u8], text: &str, y_top: i32, scale: i32, color: [u8; 4]) {
    let chars: Vec<char> = text.chars().collect();
    if chars.is_empty() {
        return;
    }
    let total_w: i32 = chars
        .iter()
        .map(|&c| glyph_width(c) as i32 * scale)
        .sum::<i32>()
        + (chars.len().saturating_sub(1) as i32) * scale;
    let mut x = (SIZE as i32 - total_w) / 2;
    for ch in chars {
        let rows = glyph_3x5(ch);
        let gw = glyph_width(ch);
        for (ry, &bits) in rows.iter().enumerate() {
            for rx in 0..gw {
                let shift = if gw == 2 { 1 - rx } else { 2 - rx };
                if ((bits >> shift) & 1) == 1 {
                    for sy in 0..scale {
                        for sx in 0..scale {
                            draw_px(buf, x + rx as i32 * scale + sx, y_top + ry as i32 * scale + sy, color);
                        }
                    }
                }
            }
        }
        x += (gw as i32 + 1) * scale;
    }
}

pub fn format_compact_rate(bps: u64) -> String {
    if bps >= 100 * 1024 * 1024 {
        format!("{}M", (bps as f64 / (1024.0 * 1024.0)).round() as u64)
    } else if bps >= 1024 * 1024 {
        let mb = bps as f64 / (1024.0 * 1024.0);
        if mb >= 10.0 {
            format!("{:.0}M", mb)
        } else {
            format!("{:.1}M", mb)
        }
    } else if bps >= 1024 {
        format!("{}K", (bps as f64 / 1024.0).round() as u64)
    } else if bps > 0 {
        format!("{}B", bps.min(999))
    } else {
        "0K".to_string()
    }
}

fn delay_badge_color(delay_ms: Option<i64>) -> [u8; 4] {
    match delay_ms {
        Some(d) if d > 0 && d <= 200 => [16, 185, 129, 255],
        Some(d) if d > 200 && d <= 2000 => [245, 158, 11, 255],
        Some(_) => [239, 68, 68, 255],
        None => [100, 116, 139, 255],
    }
}

fn format_delay_compact(delay_ms: Option<i64>) -> String {
    match delay_ms {
        Some(d) if d > 0 && d <= 999 => format!("{}", d),
        Some(d) if d > 999 && d <= 9999 => format!("{:.1}S", d as f64 / 1000.0),
        Some(_) => "--".to_string(),
        None => "--".to_string(),
    }
}

pub fn render_status_tray_rgba(mode: &str, m: &LiveTrayMetrics) -> Vec<u8> {
    let mut buf = vec![0u8; SIZE * SIZE * 4];
    let bg = [18, 24, 38, 232];
    fill_rounded_rect(&mut buf, 0, 0, 32, 32, 6, bg);

    match mode.trim().to_ascii_lowercase().as_str() {
        "delay" => {
            let accent = delay_badge_color(m.active_delay_ms);
            fill_rounded_rect(&mut buf, 2, 2, 28, 28, 5, accent);
            let txt = format_delay_compact(m.active_delay_ms);
            let scale = if txt.len() <= 2 { 3 } else { 2 };
            let y_top = if scale == 3 { 8 } else { 11 };
            draw_text_centered(&mut buf, &txt, y_top, scale, [255, 255, 255, 255]);
        }
        "connections" => {
            let mode_color = match m.proxy_mode.as_str() {
                "global" => [139, 92, 246, 255],
                "direct" => [16, 185, 129, 255],
                _ => [14, 165, 233, 255],
            };
            fill_rounded_rect(&mut buf, 2, 2, 28, 5, 2, mode_color);
            let c_str = if m.active_connections > 999 {
                "999".to_string()
            } else {
                m.active_connections.to_string()
            };
            let scale = if c_str.len() <= 2 { 3 } else { 2 };
            let y_top = if scale == 3 { 11 } else { 13 };
            draw_text_centered(&mut buf, &c_str, y_top, scale, [248, 250, 252, 255]);
        }
        "speed_delay" => {
            let accent = delay_badge_color(m.active_delay_ms);
            let up_ratio = ((m.up_bps as f64) / (5.0 * 1024.0 * 1024.0)).clamp(0.08, 1.0);
            let dn_ratio = ((m.down_bps as f64) / (10.0 * 1024.0 * 1024.0)).clamp(0.08, 1.0);
            let up_w = (26.0 * up_ratio).round() as i32;
            let dn_w = (26.0 * dn_ratio).round() as i32;
            fill_rounded_rect(&mut buf, 3, 4, up_w, 4, 1, [245, 158, 11, 255]);
            fill_rounded_rect(&mut buf, 3, 10, dn_w, 4, 1, [56, 189, 248, 255]);
            fill_rounded_rect(&mut buf, 2, 17, 28, 13, 3, accent);
            let txt = format_delay_compact(m.active_delay_ms);
            draw_text_centered(&mut buf, &txt, 19, 2, [255, 255, 255, 255]);
        }
        _ => {
            // "speed" default: dual-row amber upload / sky download compact rates
            let up = format_compact_rate(m.up_bps);
            let dn = format_compact_rate(m.down_bps);
            draw_text_centered(&mut buf, &up, 4, 2, [251, 191, 36, 255]);
            draw_text_centered(&mut buf, &dn, 18, 2, [56, 189, 248, 255]);
        }
    }
    buf
}

pub fn format_status_tray_tooltip(settings: &AppSettings, m: &LiveTrayMetrics) -> String {
    let brand = settings.effective_brand_name();
    let mode_label = match m.proxy_mode.as_str() {
        "global" => "全局",
        "direct" => "直连",
        _ => "规则",
    };
    let delay_str = match m.active_delay_ms {
        Some(d) if d > 0 => format!("{}ms", d),
        Some(_) => "超时".to_string(),
        None => "--".to_string(),
    };
    format!(
        "{} 状态 · {}\n↑ {}/s  ↓ {}/s\n节点: {} ({})\n连接: {} · 组网在线: {}",
        brand,
        mode_label,
        format_compact_rate(m.up_bps),
        format_compact_rate(m.down_bps),
        if m.active_node.is_empty() { "未选中" } else { &m.active_node },
        delay_str,
        m.active_connections,
        m.mesh_peers_online
    )
}

/// Creates, updates, or destroys the optional secondary live status tray icon on the main thread.
pub fn reconcile_status_tray(
    app: &AppHandle<Wry>,
    settings: &AppSettings,
    metrics: &LiveTrayMetrics,
) {
    let enabled = settings.tray_config.status_tray_enabled;
    if !enabled {
        if let Some(old) = app.remove_tray_by_id(STATUS_TRAY_ID) {
            drop(old);
        }
        return;
    }
    let rgba = render_status_tray_rgba(&settings.tray_config.status_tray_mode, metrics);
    let icon = Image::new_owned(rgba, SIZE as u32, SIZE as u32);
    let tooltip = format_status_tray_tooltip(settings, metrics);

    if let Some(tray) = app.tray_by_id(STATUS_TRAY_ID) {
        let _ = tray.set_icon(Some(icon));
        let _ = tray.set_tooltip(Some(&tooltip));
        return;
    }
    let _ = TrayIconBuilder::with_id(STATUS_TRAY_ID)
        .icon(icon)
        .tooltip(&tooltip)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                crate::tray::show_main_window(app);
            }
        })
        .build(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_all_status_tray_modes_as_32x32_rgba() {
        let m = LiveTrayMetrics {
            core_running: true,
            proxy_mode: "rule".to_string(),
            up_bps: 120 * 1024,
            down_bps: 2_500_000,
            active_connections: 18,
            active_group: "PROXY".to_string(),
            active_node: "SG-HY2".to_string(),
            active_delay_ms: Some(72),
            mesh_peers_online: 6,
            updated_at_ms: 0,
        };
        for mode in ["speed", "delay", "connections", "speed_delay"] {
            let rgba = render_status_tray_rgba(mode, &m);
            assert_eq!(rgba.len(), 32 * 32 * 4);
            assert!(rgba.iter().skip(3).step_by(4).any(|&a| a > 200));
        }
        assert_eq!(format_compact_rate(0), "0K");
        assert_eq!(format_compact_rate(2_500_000), "2.4M");
    }
}
