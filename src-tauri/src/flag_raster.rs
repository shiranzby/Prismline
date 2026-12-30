//! Pure-Rust country flag extractor, emoji stripper, and 16x16 RGBA rasterizer
//! for Win32 native tray menus (which otherwise render Unicode regional indicators as plain ASCII).

fn is_regional_indicator(c: char) -> bool {
    ('\u{1F1E6}'..='\u{1F1FF}').contains(&c)
}

fn ri_to_ascii(c: char) -> u8 {
    b'A' + (c as u32 - 0x1F1E6) as u8
}

/// Removes Unicode regional indicator emoji sequences (and a redundant leading `|`
/// left immediately after stripped flags, e.g. `🇸🇬|SG-HY2` -> `SG-HY2`).
pub fn strip_regional_indicator_emojis(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut saw_ri = false;
    let mut pending_leading_pipe = false;
    for ch in text.chars() {
        if is_regional_indicator(ch) || ch == '\u{FE0F}' || ch == '\u{200D}' {
            if is_regional_indicator(ch) {
                saw_ri = true;
                if out.trim().is_empty() {
                    pending_leading_pipe = true;
                }
            }
            continue;
        }
        if pending_leading_pipe {
            if ch.is_whitespace() {
                continue;
            }
            if matches!(ch, '|' | '｜') {
                pending_leading_pipe = false;
                continue;
            }
            pending_leading_pipe = false;
        }
        out.push(ch);
    }
    let trimmed = out.trim();
    if saw_ri && trimmed.is_empty() {
        return text.trim().to_string();
    }
    trimmed.to_string()
}

fn push_unique_code(codes: &mut Vec<[u8; 2]>, code: [u8; 2]) {
    if !codes.contains(&code) && codes.len() < 4 {
        codes.push(code);
    }
}

fn is_known_iso2_prefix(code: [u8; 2]) -> bool {
    matches!(
        &code,
        b"HK" | b"TW" | b"MO" | b"SG" | b"JP" | b"US" | b"KR" | b"GB" | b"UK"
            | b"DE" | b"FR" | b"NL" | b"CA" | b"AU" | b"RU" | b"IN" | b"TH"
            | b"VN" | b"MY" | b"ID" | b"PH" | b"TR" | b"BR" | b"AR" | b"CH"
            | b"SE" | b"NO" | b"FI" | b"DK" | b"PL" | b"IT" | b"ES" | b"PT"
            | b"IE" | b"AT" | b"BE" | b"CZ" | b"UA" | b"IL" | b"AE" | b"ZA"
            | b"MX" | b"CL" | b"CO" | b"NZ" | b"CN" | b"LU" | b"RO" | b"HU"
            | b"GR" | b"BG" | b"HR" | b"SK" | b"EE" | b"LV" | b"LT" | b"IS"
    )
}

fn normalize_code(code: [u8; 2]) -> [u8; 2] {
    if &code == b"UK" { *b"GB" } else { code }
}

/// Extracts up to 4 distinct ISO-3166 alpha-2 codes in appearance order.
pub fn extract_country_codes(text: &str) -> Vec<[u8; 2]> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let upper = trimmed.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "DIRECT" | "REJECT" | "REJECT-DROP" | "AUTO" | "PROXY" | "GLOBAL" | "COMPATIBLE" | "PASS"
    ) {
        return Vec::new();
    }

    let mut codes = Vec::new();

    // 1. Unicode Regional Indicator pairs (e.g., 🇭🇰🇸🇬🇯🇵🇺🇸|自有VPS)
    let chars: Vec<char> = trimmed.chars().collect();
    let mut i = 0;
    while i + 1 < chars.len() {
        if is_regional_indicator(chars[i]) && is_regional_indicator(chars[i + 1]) {
            let pair = [ri_to_ascii(chars[i]), ri_to_ascii(chars[i + 1])];
            push_unique_code(&mut codes, normalize_code(pair));
            i += 2;
            continue;
        }
        i += 1;
    }
    if !codes.is_empty() {
        return codes;
    }

    // 2. Leading ISO2 prefix token (e.g., "SG|SG-HY2", "[HK] node", "US-Oregon")
    let clean_lead = trimmed.trim_start_matches(['[', '(', '【', '（', ' ']);
    let bytes = clean_lead.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1].is_ascii_alphabetic() {
        let third_is_sep = bytes.len() == 2
            || matches!(
                bytes[2],
                b'|' | b'-' | b'_' | b' ' | b']' | b')' | b'.' | b':' | b'/'
            );
        if third_is_sep {
            let cand = [bytes[0].to_ascii_uppercase(), bytes[1].to_ascii_uppercase()];
            if is_known_iso2_prefix(cand) {
                push_unique_code(&mut codes, normalize_code(cand));
                return codes;
            }
        }
    }

    // 3. Common CJK & English country/city keywords
    const RULES: &[(&[&str], [u8; 2])] = &[
        (&["香港", "HONG KONG", "HONGKONG"], *b"HK"),
        (&["台湾", "台灣", "TAIWAN", "TAIPEI", "台北"], *b"TW"),
        (&["澳门", "澳門", "MACAU", "MACAO"], *b"MO"),
        (&["新加坡", "狮城", "SINGAPORE"], *b"SG"),
        (&["日本", "东京", "大阪", "JAPAN", "TOKYO", "OSAKA"], *b"JP"),
        (
            &[
                "美国", "美國", "洛杉矶", "圣何塞", "西雅图", "爱荷华", "俄勒冈", "南卡", "纽约",
                "达拉斯", "硅谷", "UNITED STATES", "AMERICA", "OREGON", "IOWA", "SEATTLE",
                "SILICON", "DALLAS", "CHICAGO",
            ],
            *b"US",
        ),
        (&["韩国", "韓國", "首尔", "KOREA", "SEOUL"], *b"KR"),
        (&["英国", "英國", "伦敦", "UNITED KINGDOM", "BRITAIN", "LONDON"], *b"GB"),
        (&["德国", "德國", "法兰克福", "GERMANY", "FRANKFURT"], *b"DE"),
        (&["法国", "法國", "巴黎", "FRANCE", "PARIS"], *b"FR"),
        (&["荷兰", "荷蘭", "阿姆斯特丹", "NETHERLANDS", "AMSTERDAM"], *b"NL"),
        (&["加拿大", "多伦多", "温哥华", "CANADA", "TORONTO", "VANCOUVER"], *b"CA"),
        (&["澳大利亚", "澳洲", "悉尼", "AUSTRALIA", "SYDNEY"], *b"AU"),
        (&["俄罗斯", "俄羅斯", "莫斯科", "RUSSIA", "MOSCOW"], *b"RU"),
        (&["印度", "孟买", "INDIA", "MUMBAI"], *b"IN"),
        (&["泰国", "曼谷", "THAILAND", "BANGKOK"], *b"TH"),
        (&["越南", "VIETNAM", "HANOI", "SAIGON"], *b"VN"),
        (&["马来西亚", "馬來西亞", "吉隆坡", "MALAYSIA"], *b"MY"),
        (&["印度尼西亚", "印尼", "INDONESIA", "JAKARTA"], *b"ID"),
        (&["菲律宾", "PHILIPPINES", "MANILA"], *b"PH"),
        (&["土耳其", "TURKEY", "ISTANBUL"], *b"TR"),
        (&["巴西", "BRAZIL", "SAO PAULO"], *b"BR"),
        (&["阿根廷", "ARGENTINA"], *b"AR"),
        (&["瑞士", "SWITZERLAND", "ZURICH"], *b"CH"),
        (&["瑞典", "SWEDEN", "STOCKHOLM"], *b"SE"),
        (&["意大利", "ITALY", "MILAN"], *b"IT"),
        (&["西班牙", "SPAIN", "MADRID"], *b"ES"),
        (&["波兰", "POLAND", "WARSAW"], *b"PL"),
        (&["爱尔兰", "IRELAND", "DUBLIN"], *b"IE"),
        (&["芬兰", "FINLAND", "HELSINKI"], *b"FI"),
        (&["挪威", "NORWAY", "OSLO"], *b"NO"),
        (&["丹麦", "DENMARK"], *b"DK"),
        (&["以色列", "ISRAEL"], *b"IL"),
        (&["阿联酋", "迪拜", "DUBAI", "UAE"], *b"AE"),
        (&["南非", "SOUTH AFRICA"], *b"ZA"),
        (&["中国", "国内", "CHINA", "BEIJING", "SHANGHAI", "SHENZHEN", "HANGZHOU"], *b"CN"),
    ];
    for (keywords, code) in RULES {
        if keywords.iter().any(|kw| {
            if kw.is_ascii() {
                upper.contains(kw)
            } else {
                trimmed.contains(kw)
            }
        }) {
            push_unique_code(&mut codes, *code);
        }
    }
    codes
}

#[inline]
fn set_px(buf: &mut [u8], size: usize, x: usize, y: usize, rgba: [u8; 4]) {
    if x >= size || y >= size {
        return;
    }
    let idx = (y * size + x) * 4;
    buf[idx..idx + 4].copy_from_slice(&rgba);
}

#[inline]
fn blend_px(buf: &mut [u8], size: usize, x: usize, y: usize, rgba: [u8; 4]) {
    if x >= size || y >= size {
        return;
    }
    let idx = (y * size + x) * 4;
    let a = rgba[3] as f32 / 255.0;
    let inv = 1.0 - a;
    for c in 0..3 {
        buf[idx + c] = (rgba[c] as f32 * a + buf[idx + c] as f32 * inv).round().clamp(0.0, 255.0) as u8;
    }
    buf[idx + 3] = ((a + (buf[idx + 3] as f32 / 255.0) * inv) * 255.0)
        .round()
        .clamp(0.0, 255.0) as u8;
}

fn flag_pixel(code: [u8; 2], u: f32, v: f32) -> [u8; 4] {
    let rgb = match &code {
        b"SG" => {
            if v < 0.5 {
                if u < 0.44 && v < 0.42 && ((u - 0.24).powi(2) + (v - 0.24).powi(2)) < 0.025 {
                    [255, 255, 255]
                } else {
                    [239, 51, 64]
                }
            } else {
                [255, 255, 255]
            }
        }
        b"HK" => {
            let d2 = (u - 0.5).powi(2) + (v - 0.5).powi(2);
            if d2 < 0.055 && d2 > 0.008 {
                [255, 255, 255]
            } else {
                [222, 41, 16]
            }
        }
        b"TW" => {
            if u < 0.5 && v < 0.5 {
                if (u - 0.25).powi(2) + (v - 0.25).powi(2) < 0.018 {
                    [255, 255, 255]
                } else {
                    [0, 0, 149]
                }
            } else {
                [254, 0, 0]
            }
        }
        b"CN" => {
            if u < 0.45 && v < 0.52 && (u - 0.22).powi(2) + (v - 0.26).powi(2) < 0.018 {
                [255, 222, 0]
            } else {
                [222, 41, 16]
            }
        }
        b"JP" => {
            if (u - 0.5).powi(2) + (v - 0.5).powi(2) < 0.075 {
                [188, 0, 45]
            } else {
                [255, 255, 255]
            }
        }
        b"US" => {
            if u < 0.46 && v < 0.54 {
                if ((u * 8.0) as i32 + (v * 6.0) as i32) % 2 == 0 && u > 0.06 && v > 0.06 && u < 0.40 && v < 0.48 {
                    [240, 244, 255]
                } else {
                    [10, 49, 97]
                }
            } else if ((v * 7.0) as i32) % 2 == 0 {
                [179, 25, 66]
            } else {
                [255, 255, 255]
            }
        }
        b"KR" => {
            let d2 = (u - 0.5).powi(2) + (v - 0.5).powi(2);
            if d2 < 0.06 {
                if v < 0.5 { [205, 46, 58] } else { [0, 71, 160] }
            } else {
                [255, 255, 255]
            }
        }
        b"GB" => {
            let dx = (u - 0.5).abs();
            let dy = (v - 0.5).abs();
            if dx < 0.09 || dy < 0.11 {
                [200, 16, 46]
            } else if dx < 0.15 || dy < 0.18 || (u - v).abs() < 0.08 || (u + v - 1.0).abs() < 0.08 {
                if (u - v).abs() < 0.04 || (u + v - 1.0).abs() < 0.04 {
                    [200, 16, 46]
                } else {
                    [255, 255, 255]
                }
            } else {
                [1, 33, 105]
            }
        }
        b"DE" => {
            if v < 0.33 { [22, 22, 26] } else if v < 0.67 { [221, 0, 0] } else { [255, 206, 0] }
        }
        b"FR" => {
            if u < 0.33 { [0, 85, 164] } else if u < 0.67 { [255, 255, 255] } else { [239, 65, 53] }
        }
        b"NL" => {
            if v < 0.33 { [174, 28, 40] } else if v < 0.67 { [255, 255, 255] } else { [33, 70, 139] }
        }
        b"RU" => {
            if v < 0.33 { [255, 255, 255] } else if v < 0.67 { [0, 57, 166] } else { [213, 43, 30] }
        }
        b"CA" => {
            if u < 0.26 || u > 0.74 {
                [255, 0, 0]
            } else if (u - 0.5).powi(2) + (v - 0.5).powi(2) < 0.045 {
                [255, 0, 0]
            } else {
                [255, 255, 255]
            }
        }
        b"AU" | b"NZ" => {
            if u < 0.45 && v < 0.5 {
                if (u - 0.22).abs() < 0.05 || (v - 0.25).abs() < 0.06 {
                    [200, 16, 46]
                } else {
                    [1, 33, 105]
                }
            } else if u > 0.7 && ((v - 0.3).abs() < 0.06 || (v - 0.72).abs() < 0.06) {
                if &code == b"NZ" { [204, 20, 43] } else { [255, 255, 255] }
            } else {
                [0, 36, 125]
            }
        }
        b"IT" => {
            if u < 0.33 { [0, 146, 70] } else if u < 0.67 { [255, 255, 255] } else { [206, 43, 55] }
        }
        b"IE" => {
            if u < 0.33 { [22, 155, 98] } else if u < 0.67 { [255, 255, 255] } else { [255, 136, 62] }
        }
        b"SE" => {
            if (u - 0.36).abs() < 0.09 || (v - 0.5).abs() < 0.11 { [254, 204, 2] } else { [0, 106, 167] }
        }
        b"FI" => {
            if (u - 0.36).abs() < 0.09 || (v - 0.5).abs() < 0.11 { [0, 47, 108] } else { [255, 255, 255] }
        }
        b"CH" => {
            if ((u - 0.5).abs() < 0.09 && (v - 0.5).abs() < 0.28)
                || ((v - 0.5).abs() < 0.11 && (u - 0.5).abs() < 0.24)
            {
                [255, 255, 255]
            } else {
                [218, 41, 28]
            }
        }
        b"IN" => {
            if v < 0.33 {
                [255, 153, 51]
            } else if v < 0.67 {
                if (u - 0.5).powi(2) + (v - 0.5).powi(2) < 0.015 { [0, 0, 128] } else { [255, 255, 255] }
            } else {
                [19, 136, 8]
            }
        }
        b"TH" => {
            if v < 0.18 || v > 0.82 { [165, 25, 49] }
            else if v < 0.34 || v > 0.66 { [244, 245, 248] }
            else { [45, 42, 74] }
        }
        b"MY" => {
            if u < 0.45 && v < 0.52 {
                if (u - 0.22).powi(2) + (v - 0.26).powi(2) < 0.02 { [255, 204, 0] } else { [1, 0, 102] }
            } else if ((v * 7.0) as i32) % 2 == 0 {
                [204, 0, 1]
            } else {
                [255, 255, 255]
            }
        }
        b"VN" => {
            if (u - 0.5).powi(2) + (v - 0.5).powi(2) < 0.045 { [255, 255, 0] } else { [218, 37, 29] }
        }
        b"ID" => {
            if v < 0.5 { [206, 17, 38] } else { [255, 255, 255] }
        }
        b"PL" => {
            if v < 0.5 { [255, 255, 255] } else { [220, 20, 60] }
        }
        b"UA" => {
            if v < 0.5 { [0, 87, 183] } else { [255, 215, 0] }
        }
        b"TR" => {
            let outer = (u - 0.40).powi(2) + (v - 0.5).powi(2);
            let inner = (u - 0.45).powi(2) + (v - 0.5).powi(2);
            if outer < 0.06 && inner > 0.036 { [255, 255, 255] } else { [227, 10, 23] }
        }
        b"BR" => {
            if (u - 0.5).abs() * 1.4 + (v - 0.5).abs() < 0.52 {
                if (u - 0.5).powi(2) + (v - 0.5).powi(2) < 0.025 { [0, 39, 118] } else { [255, 223, 0] }
            } else {
                [0, 156, 59]
            }
        }
        b"AR" => {
            if v < 0.33 || v > 0.67 { [116, 172, 223] }
            else if (u - 0.5).powi(2) + (v - 0.5).powi(2) < 0.018 { [246, 180, 14] }
            else { [255, 255, 255] }
        }
        b"ES" => {
            if v < 0.25 || v > 0.75 { [170, 21, 27] } else { [241, 191, 0] }
        }
        b"PT" => {
            if u < 0.4 { [0, 102, 0] } else { [255, 0, 0] }
        }
        b"AE" => {
            if u < 0.28 { [255, 0, 0] }
            else if v < 0.33 { [0, 115, 47] }
            else if v < 0.67 { [255, 255, 255] }
            else { [20, 20, 20] }
        }
        b"IL" => {
            if (v > 0.14 && v < 0.28) || (v > 0.72 && v < 0.86) || (u - 0.5).powi(2) + (v - 0.5).powi(2) < 0.025 {
                [0, 56, 184]
            } else {
                [255, 255, 255]
            }
        }
        b"PH" => {
            if u < 0.35 && (v - 0.5).abs() < (0.5 - u) * 1.4 { [255, 255, 255] }
            else if v < 0.5 { [0, 56, 168] } else { [206, 17, 38] }
        }
        _ => {
            let h = (code[0] as u32).wrapping_mul(31).wrapping_add(code[1] as u32);
            let c1 = [((h * 67) % 180 + 50) as u8, ((h * 41) % 160 + 60) as u8, ((h * 89) % 170 + 65) as u8];
            let c2 = [((h * 29) % 180 + 60) as u8, ((h * 97) % 160 + 50) as u8, ((h * 53) % 170 + 60) as u8];
            if v < 0.34 { c1 } else if v < 0.67 { [245, 247, 250] } else { c2 }
        }
    };
    [rgb[0], rgb[1], rgb[2], 255]
}

fn draw_flag_rect(
    buf: &mut [u8],
    size: usize,
    x0: usize,
    y0: usize,
    w: usize,
    h: usize,
    code: [u8; 2],
) {
    for dy in 0..h {
        let v = (dy as f32 + 0.5) / h.max(1) as f32;
        for dx in 0..w {
            let u = (dx as f32 + 0.5) / w.max(1) as f32;
            let px = flag_pixel(code, u, v);
            let is_border = dx == 0 || dy == 0 || dx + 1 == w || dy + 1 == h;
            let color = if is_border {
                [
                    (px[0] as f32 * 0.78) as u8,
                    (px[1] as f32 * 0.78) as u8,
                    (px[2] as f32 * 0.78) as u8,
                    255,
                ]
            } else {
                px
            };
            set_px(buf, size, x0 + dx, y0 + dy, color);
        }
    }
}

fn overlay_selected_dot(buf: &mut [u8], size: usize) {
    let cx = 12.5f32;
    let cy = 12.5f32;
    for y in 9..size {
        for x in 9..size {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            if d <= 2.3 {
                set_px(buf, size, x, y, [16, 185, 129, 255]);
            } else if d <= 3.3 {
                blend_px(buf, size, x, y, [255, 255, 255, 255]);
            }
        }
    }
}

/// Renders a crisp 16x16 RGBA icon for 1 or more country codes (up to 4 arranged in a 2x2 grid).
/// When `selected` is true, overlays a crisp emerald indicator dot at the bottom-right.
pub fn render_flag_rgba_16x16(codes: &[[u8; 2]], selected: bool) -> Vec<u8> {
    const SIZE: usize = 16;
    let mut buf = vec![0u8; SIZE * SIZE * 4];
    match codes.len() {
        0 => {
            // Subtle neutral node dot when no country flag applies (e.g. DIRECT/Auto)
            let fill = if selected { [16, 185, 129, 255] } else { [148, 163, 184, 210] };
            let r_max = if selected { 3.3f32 } else { 2.4f32 };
            for y in 4..12 {
                for x in 4..12 {
                    let d = ((x as f32 + 0.5 - 8.0).powi(2) + (y as f32 + 0.5 - 8.0).powi(2)).sqrt();
                    if d <= r_max {
                        blend_px(&mut buf, SIZE, x, y, fill);
                    }
                }
            }
            return buf;
        }
        1 => {
            draw_flag_rect(&mut buf, SIZE, 0, 2, 16, 12, codes[0]);
        }
        2 => {
            draw_flag_rect(&mut buf, SIZE, 0, 4, 7, 8, codes[0]);
            draw_flag_rect(&mut buf, SIZE, 9, 4, 7, 8, codes[1]);
        }
        3 => {
            draw_flag_rect(&mut buf, SIZE, 0, 1, 7, 6, codes[0]);
            draw_flag_rect(&mut buf, SIZE, 9, 1, 7, 6, codes[1]);
            draw_flag_rect(&mut buf, SIZE, 4, 9, 8, 6, codes[2]);
        }
        _ => {
            draw_flag_rect(&mut buf, SIZE, 0, 1, 7, 6, codes[0]);
            draw_flag_rect(&mut buf, SIZE, 9, 1, 7, 6, codes[1]);
            draw_flag_rect(&mut buf, SIZE, 0, 9, 7, 6, codes[2]);
            draw_flag_rect(&mut buf, SIZE, 9, 9, 7, 6, codes[3]);
        }
    }
    if selected {
        overlay_selected_dot(&mut buf, SIZE);
    }
    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_multi_flags_and_strips_emoji_prefix() {
        let g = "🇭🇰🇸🇬🇯🇵🇺🇸|自有VPS";
        let codes = extract_country_codes(g);
        assert_eq!(codes, vec![*b"HK", *b"SG", *b"JP", *b"US"]);
        assert_eq!(strip_regional_indicator_emojis(g), "自有VPS");

        let n = "🇸🇬|SG-HY2 · 新加坡";
        assert_eq!(extract_country_codes(n), vec![*b"SG"]);
        assert_eq!(strip_regional_indicator_emojis(n), "SG-HY2 · 新加坡");

        assert_eq!(extract_country_codes("SG|Node"), vec![*b"SG"]);
        assert_eq!(extract_country_codes("DIRECT"), Vec::<[u8; 2]>::new());
        assert_eq!(extract_country_codes("日本东京专线"), vec![*b"JP"]);

        let img = render_flag_rgba_16x16(&codes, true);
        assert_eq!(img.len(), 16 * 16 * 4);
        assert!(img.iter().skip(3).step_by(4).any(|&a| a == 255));
    }
}
