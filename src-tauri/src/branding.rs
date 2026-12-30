//! Safe custom application icon validation, persistence, and runtime branding applier.

use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use base64::Engine;
use tauri::image::Image;
use tauri::{AppHandle, Manager, Wry};

use crate::models::AppSettings;
use crate::storage::atomic_write_bytes;

const MAX_ICON_BYTES: usize = 2 * 1024 * 1024;
const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const ICON_FILE_NAME: &str = "app-icon.png";

pub fn branding_dir(base: &Path) -> PathBuf {
    base.join("branding")
}

pub fn custom_icon_file_path(base: &Path) -> PathBuf {
    branding_dir(base).join(ICON_FILE_NAME)
}

fn ensure_not_symlink(path: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err("拒绝操作符号链接路径".to_string());
        }
    }
    Ok(())
}

/// Validates PNG magic, size ceiling, dimensions (`16..=1024`), and decodes pixels to RGBA8.
pub fn decode_png_to_rgba(png_bytes: &[u8]) -> Result<(Vec<u8>, u32, u32), String> {
    if png_bytes.len() < 24 || png_bytes.len() > MAX_ICON_BYTES {
        return Err("图标 PNG 文件大小须在 24 B 至 2 MB 之间".to_string());
    }
    if &png_bytes[..8] != PNG_MAGIC {
        return Err("仅支持合法的 PNG 图片作为自定义应用图标".to_string());
    }
    let decoder = png::Decoder::new(Cursor::new(png_bytes));
    let mut reader = decoder
        .read_info()
        .map_err(|e| format!("解析 PNG 头部失败: {}", e))?;
    let info = reader.info();
    let (w, h) = (info.width, info.height);
    if !(16..=1024).contains(&w) || !(16..=1024).contains(&h) {
        return Err("图标尺寸须在 16×16 至 1024×1024 像素之间".to_string());
    }
    if info.bit_depth != png::BitDepth::Eight {
        return Err("暂仅支持 8-bit 色深 PNG 图标".to_string());
    }
    let buf_size = reader
        .output_buffer_size()
        .ok_or_else(|| "PNG 解码缓冲区过大".to_string())?;
    let mut raw = vec![0u8; buf_size];
    let frame = reader
        .next_frame(&mut raw)
        .map_err(|e| format!("解码 PNG 像素失败: {}", e))?;
    let src = &raw[..frame.buffer_size()];
    let pixel_count = (w as usize) * (h as usize);
    let mut rgba = Vec::with_capacity(pixel_count * 4);
    match frame.color_type {
        png::ColorType::Rgba => {
            if src.len() < pixel_count * 4 {
                return Err("PNG RGBA 像素数据不完整".to_string());
            }
            rgba.extend_from_slice(&src[..pixel_count * 4]);
        }
        png::ColorType::Rgb => {
            if src.len() < pixel_count * 3 {
                return Err("PNG RGB 像素数据不完整".to_string());
            }
            for px in src[..pixel_count * 3].chunks_exact(3) {
                rgba.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
        }
        png::ColorType::GrayscaleAlpha => {
            if src.len() < pixel_count * 2 {
                return Err("PNG 灰度透明像素数据不完整".to_string());
            }
            for px in src[..pixel_count * 2].chunks_exact(2) {
                rgba.extend_from_slice(&[px[0], px[0], px[0], px[1]]);
            }
        }
        png::ColorType::Grayscale => {
            if src.len() < pixel_count {
                return Err("PNG 灰度像素数据不完整".to_string());
            }
            for &g in &src[..pixel_count] {
                rgba.extend_from_slice(&[g, g, g, 255]);
            }
        }
        png::ColorType::Indexed => {
            return Err("暂不支持索引色 PNG，请在前端转换或上传真彩色 PNG".to_string());
        }
    }
    Ok((rgba, w, h))
}

pub fn save_custom_icon_from_base64(base: &Path, png_base64: &str) -> Result<String, String> {
    let cleaned = png_base64
        .trim()
        .strip_prefix("data:image/png;base64,")
        .unwrap_or_else(|| png_base64.trim());
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(cleaned)
        .map_err(|_| "图标 Base64 数据无效".to_string())?;
    let _ = decode_png_to_rgba(&bytes)?;

    let dir = branding_dir(base);
    if crate::service_ipc::has_reparse_point_in_ancestry(base) {
        return Err("拒绝写入包含符号链接的数据目录".to_string());
    }
    fs::create_dir_all(&dir).map_err(|e| format!("创建品牌目录失败: {}", e))?;
    if crate::service_ipc::has_reparse_point_in_ancestry(&dir) {
        return Err("拒绝写入包含符号链接的品牌目录".to_string());
    }
    ensure_not_symlink(&dir)?;
    let path = custom_icon_file_path(base);
    ensure_not_symlink(&path)?;
    atomic_write_bytes(&path, &bytes).map_err(|e| format!("写入自定义图标失败: {}", e))?;
    Ok(path.display().to_string())
}

pub fn clear_custom_icon(base: &Path) -> Result<(), String> {
    let path = custom_icon_file_path(base);
    if path.exists() {
        ensure_not_symlink(&path)?;
        fs::remove_file(&path).map_err(|e| format!("删除自定义图标失败: {}", e))?;
    }
    Ok(())
}

pub fn load_custom_icon_rgba(base: &Path, settings: &AppSettings) -> Option<(Vec<u8>, u32, u32)> {
    let path = if settings.custom_app_icon_path.trim().is_empty() {
        custom_icon_file_path(base)
    } else {
        let cand = custom_icon_file_path(base);
        if cand.is_file() {
            cand
        } else {
            return None;
        }
    };
    if !path.is_file() || ensure_not_symlink(&path).is_err() {
        return None;
    }
    let bytes = fs::read(&path).ok()?;
    decode_png_to_rgba(&bytes).ok()
}

pub fn read_custom_icon_data_url(base: &Path) -> Option<String> {
    let path = custom_icon_file_path(base);
    if !path.is_file() || ensure_not_symlink(&path).is_err() {
        return None;
    }
    let bytes = fs::read(&path).ok()?;
    if bytes.len() > MAX_ICON_BYTES || !bytes.starts_with(PNG_MAGIC) {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:image/png;base64,{}", encoded))
}

/// Applies custom brand title and icon across main window, floating HUD window, and main tray.
pub fn apply_branding_runtime(app: &AppHandle<Wry>, settings: &AppSettings, base: &Path) {
    let brand = settings.effective_brand_name();
    let custom_rgba = load_custom_icon_rgba(base, settings);
    let effective_icon = || -> Option<Image<'static>> {
        if let Some((ref rgba, w, h)) = custom_rgba {
            Some(Image::new_owned(rgba.clone(), w, h))
        } else {
            app.default_window_icon().cloned().map(|img| {
                Image::new_owned(img.rgba().to_vec(), img.width(), img.height())
            })
        }
    };

    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_title(&brand);
        if let Some(icon) = effective_icon() {
            let _ = win.set_icon(icon);
        }
    }
    if let Some(fw) = app.get_webview_window(crate::FLOATING_WIDGET_LABEL) {
        let _ = fw.set_title(&format!("{} 悬浮窗", brand));
        if let Some(icon) = effective_icon() {
            let _ = fw.set_icon(icon);
        }
    }
    if let Some(tray) = app.tray_by_id(crate::tray::MAIN_TRAY_ID) {
        if let Some(icon) = effective_icon() {
            let _ = tray.set_icon(Some(icon));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_magic_and_accepts_encoded_png() {
        assert!(decode_png_to_rgba(b"not a png file at all").is_err());

        let mut buf = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut buf, 16, 16);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().unwrap();
            let data = vec![128u8; 16 * 16 * 4];
            writer.write_image_data(&data).unwrap();
        }
        let (rgba, w, h) = decode_png_to_rgba(&buf).unwrap();
        assert_eq!((w, h), (16, 16));
        assert_eq!(rgba.len(), 16 * 16 * 4);
    }
}
