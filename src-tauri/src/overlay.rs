use crate::win32::PhysRect;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize, Position, Size, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayConfig {
    pub enabled: bool,
    pub augment_overlay: bool,
    pub show_skill_glow: bool,
    pub show_minimap_timers: bool,
    pub show_cs_gold: bool,
    pub show_back_advice: bool,
    pub show_jungle_path: bool,
    pub hotkey: String,
    pub auto_show: bool,
    pub corner: String,
    pub opacity: f64,
    pub scale: f64,
}

impl Default for OverlayConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            augment_overlay: true,
            show_skill_glow: true,
            show_minimap_timers: true,
            show_cs_gold: true,
            show_back_advice: true,
            show_jungle_path: true,
            hotkey: "Control+Shift+Space".into(),
            auto_show: true,
            corner: "top-center".into(),
            opacity: 0.92,
            scale: 1.0,
        }
    }
}

pub struct OverlayState {
    pub mode: String,
    pub in_game: bool,
    pub lol_focused: bool,
    pub lol_rect: Option<PhysRect>,
    pub close_to_tray: bool,
    pub compact_moving: bool,
    pub compact_pos: Option<(i32, i32)>,
    pub panel_pos: Option<(i32, i32)>,
    pub panel_size: Option<(u32, u32)>,
    pub panel_opened_at: u64,
    pub panel_dragging_until: u64,
    pub last_toggle_at: u64,
    pub is_augment_mode: bool,
    pub aug_preview: bool,
    pub hud_preview: bool,
    pub detected_augments: Option<Value>,
    pub aug_miss_count: u8,
    pub live_aug_raw: Option<String>,
    pub live_aug_champ: Option<Value>,
    pub live_augments: Vec<Value>,
    pub config: OverlayConfig,
}

impl Default for OverlayState {
    fn default() -> Self {
        Self {
            mode: "hidden".into(),
            in_game: false,
            lol_focused: false,
            lol_rect: None,
            close_to_tray: true,
            compact_moving: false,
            compact_pos: None,
            panel_pos: None,
            panel_size: None,
            panel_opened_at: 0,
            panel_dragging_until: 0,
            last_toggle_at: 0,
            is_augment_mode: false,
            aug_preview: false,
            hud_preview: false,
            detected_augments: None,
            aug_miss_count: 0,
            live_aug_raw: None,
            live_aug_champ: None,
            live_augments: vec![],
            config: OverlayConfig::default(),
        }
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn route_window(w: &WebviewWindow, hash: &str) {
    let js = format!("location.hash = {};", serde_json::to_string(hash).unwrap_or_else(|_| "\"#/\"".into()));
    let _ = w.eval(&js);
}

fn monitor_for_phys_point(app: &AppHandle, px: i32, py: i32) -> Option<tauri::Monitor> {
    if let Ok(monitors) = app.available_monitors() {
        for m in monitors {
            let p = m.position();
            let s = m.size();
            if px >= p.x && px < p.x + (s.width as i32) && py >= p.y && py < p.y + (s.height as i32) {
                return Some(m);
            }
        }
    }
    app.primary_monitor().ok().flatten()
}

fn overlay_bounds(app: &AppHandle, lol_rect: Option<PhysRect>) -> (f64, f64, f64, f64, f64) {
    if let Some(r) = lol_rect {
        if r.width >= 640 && r.height >= 400 {
            let scale = monitor_for_phys_point(app, r.x + r.width / 2, r.y + r.height / 2)
                .map(|m| m.scale_factor())
                .unwrap_or(1.0);
            return (
                (r.x as f64) / scale,
                (r.y as f64) / scale,
                (r.width as f64) / scale,
                (r.height as f64) / scale,
                scale,
            );
        }
    }
    if let Ok(Some(mon)) = app.primary_monitor() {
        let scale = mon.scale_factor();
        let p = mon.position();
        let s = mon.size();
        return (
            (p.x as f64) / scale,
            (p.y as f64) / scale,
            (s.width as f64) / scale,
            (s.height as f64) / scale,
            scale,
        );
    }
    (0.0, 0.0, 1920.0, 1080.0, 1.0)
}

fn ensure_overlay_window(app: &AppHandle, label: &str, title: &str, hash: &str, focusable: bool, resizable: bool, w: f64, h: f64) -> Option<WebviewWindow> {
    if let Some(win) = app.get_webview_window(label) {
        return Some(win);
    }
    let url = WebviewUrl::App("index.html".into());
    let init_js = format!("location.hash = {};", serde_json::to_string(hash).unwrap_or_else(|_| "\"#/\"".into()));
    let mut b = WebviewWindowBuilder::new(app, label, url)
        .initialization_script(&init_js)
        .title(title)
        .inner_size(w, h)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .visible(false)
        .focusable(focusable)
        .resizable(resizable);
    if label == "panel" {
        b = b.min_inner_size(560.0, 400.0);
    }
    b.build().ok()
}

pub fn hide_window(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.hide();
        route_window(&w, "#/overlay/idle");
    }
}

pub fn place_compact(app: &AppHandle, st: &OverlayState) {
    let Some(w) = ensure_overlay_window(app, "compact", "VeyraLoL · Marcador", "#/overlay/compact", false, false, 680.0, 54.0) else {
        return;
    };
    let (bx, by, bw, bh, _) = overlay_bounds(app, st.lol_rect);
    let cw = (bw - 20.0).min(680.0 * st.config.scale);
    let ch = (if st.compact_moving { 68.0 } else { 54.0 }) * st.config.scale;
    let margin = 10.0;
    let def_left = if st.config.corner.ends_with("left") {
        bx + margin
    } else if st.config.corner.ends_with("right") {
        bx + bw - cw - margin
    } else {
        bx + (bw - cw) / 2.0
    };
    let def_top = if st.config.corner.starts_with("top") { by + margin } else { by + bh - ch - margin };
    let (left, top) = if let Some((cx, cy)) = st.compact_pos {
        (
            (cx as f64).clamp(bx, (bx + bw - cw).max(bx)),
            (cy as f64).clamp(by, (by + bh - ch).max(by)),
        )
    } else {
        (def_left, def_top)
    };
    let _ = w.set_size(Size::Logical(LogicalSize { width: cw, height: ch }));
    let _ = w.set_position(Position::Logical(LogicalPosition { x: left, y: top }));
}

pub fn place_panel(app: &AppHandle, st: &OverlayState) {
    let Some(w) = ensure_overlay_window(app, "panel", "VeyraLoL · Panel", "#/overlay/panel", true, true, 1060.0, 690.0) else {
        return;
    };
    let (bx, by, bw, bh, _) = overlay_bounds(app, st.lol_rect);
    let pw = st
        .panel_size
        .map(|s| (s.0 as f64).clamp(560.0f64.min(bw - 24.0), (bw - 24.0).max(560.0)))
        .unwrap_or_else(|| (bw - 36.0).min(1180.0 * st.config.scale));
    let ph = st
        .panel_size
        .map(|s| (s.1 as f64).clamp(400.0f64.min(bh - 24.0), (bh - 24.0).max(400.0)))
        .unwrap_or_else(|| (bh - 36.0).min(750.0 * st.config.scale));
    let def_left = bx + (bw - pw) / 2.0;
    let def_top = by + (bh - ph) / 2.0;
    let (left, top) = if let Some((px, py)) = st.panel_pos {
        (
            (px as f64).clamp(bx, (bx + bw - pw).max(bx)),
            (py as f64).clamp(by, (by + bh - ph).max(by)),
        )
    } else {
        (def_left, def_top)
    };
    let _ = w.set_size(Size::Logical(LogicalSize { width: pw, height: ph }));
    let _ = w.set_position(Position::Logical(LogicalPosition { x: left, y: top }));
}

pub fn set_mode(app: &AppHandle, st: &mut OverlayState, req_mode: &str) {
    let mut next = if req_mode == "auto" {
        if st.config.auto_show && st.in_game && st.lol_focused { "compact" } else { "hidden" }
    } else {
        req_mode
    };
    if !st.config.enabled {
        next = "hidden";
    }
    if next != "compact" {
        st.compact_moving = false;
    }
    st.mode = next.to_string();

    if next != "panel" {
        hide_window(app, "panel");
    }

    let keep_compact = st.config.enabled && st.config.auto_show && st.in_game && st.lol_focused;
    if next == "hidden" || (next != "compact" && !keep_compact) {
        hide_window(app, "compact");
    }
    if next == "hidden" {
        return;
    }

    if next == "panel" {
        st.panel_opened_at = now_ms();
        place_panel(app, st);
        if let Some(w) = app.get_webview_window("panel") {
            let _ = w.set_ignore_cursor_events(false);
            route_window(&w, "#/overlay/panel");
            let _ = w.show();
            let _ = w.set_focus();
        }
    } else {
        place_compact(app, st);
        if let Some(w) = app.get_webview_window("compact") {
            let _ = w.set_ignore_cursor_events(!st.compact_moving);
            let _ = w.set_focusable(st.compact_moving);
            route_window(&w, if st.compact_moving { "#/overlay/compact-move" } else { "#/overlay/compact" });
            let _ = w.show();
        }
    }
}

pub fn sync_hud_overlay(app: &AppHandle, st: &OverlayState) {
    let any_hud = st.config.show_skill_glow || st.config.show_minimap_timers || st.config.show_cs_gold || st.config.show_back_advice || st.config.show_jungle_path;
    let want = st.hud_preview || (st.config.enabled && any_hud && st.in_game && st.lol_focused);
    if !want {
        hide_window(app, "hud");
        return;
    }
    let (bx, by, bw, bh, _) = overlay_bounds(app, st.lol_rect);
    let Some(w) = ensure_overlay_window(app, "hud", "VeyraLoL · HUD", "#/overlay/hud", false, false, bw, bh) else {
        return;
    };
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.set_position(Position::Logical(LogicalPosition { x: bx, y: by }));
    let _ = w.set_size(Size::Logical(LogicalSize { width: bw, height: bh }));
    route_window(&w, "#/overlay/hud");
    let _ = w.show();
}

pub fn show_aug_overlay(app: &AppHandle, st: &mut OverlayState, payload: Value) {
    let avg_cy = payload["avgCy"].as_f64().unwrap_or(0.41);
    st.detected_augments = Some(payload);
    let (bx, by, bw, bh, _) = overlay_bounds(app, st.lol_rect);
    let ah = (86.0 * st.config.scale).round();
    let ratio_y = (avg_cy + 0.25).clamp(0.55, 0.86);
    let top = if st.aug_preview {
        by + bh * 0.68
    } else {
        by + bh * ratio_y - ah / 2.0
    };
    let Some(w) = ensure_overlay_window(app, "augments", "VeyraLoL · Aumentos", "#/overlay/augments", false, false, bw, ah) else {
        return;
    };
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.set_position(Position::Logical(LogicalPosition { x: bx, y: top.round() }));
    let _ = w.set_size(Size::Logical(LogicalSize { width: bw.round(), height: ah }));
    route_window(&w, "#/overlay/augments");
    let _ = w.show();
}

pub fn hide_aug_overlay(app: &AppHandle, st: &mut OverlayState) {
    st.detected_augments = None;
    st.aug_miss_count = 0;
    hide_window(app, "augments");
}

pub fn sync_main_window_geometry(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn init_main_window(app: &AppHandle) -> Option<WebviewWindow> {
    let start_minimized = std::env::args().any(|a| a == "--minimized");
    let (init_w, init_h) = if let Ok(Some(mon)) = app.primary_monitor() {
        let sf = mon.scale_factor();
        let wa = mon.work_area();
        let ww = ((wa.size.width as f64) / sf - 24.0).clamp(1180.0, 1440.0);
        let wh = ((wa.size.height as f64) / sf - 24.0).clamp(700.0, 900.0);
        (ww, wh)
    } else {
        (1280.0, 800.0)
    };
    let bg = tauri::window::Color(9, 10, 12, 255);
    let mut b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("VeyraLoL")
        .inner_size(init_w, init_h)
        .min_inner_size(960.0, 620.0)
        .decorations(false)
        .background_color(bg)
        .center()
        .visible(!start_minimized);
    if let Ok(icon_img) = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png")) {
        b = b.icon(icon_img).unwrap_or_else(|_| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("VeyraLoL")
                .inner_size(init_w, init_h)
                .min_inner_size(960.0, 620.0)
                .decorations(false)
                .background_color(bg)
                .center()
                .visible(!start_minimized)
        });
    }
    b.build().ok()
}

pub fn phys_pos_to_logical(app: &AppHandle, pos: PhysicalPosition<i32>) -> (i32, i32) {
    let sf = monitor_for_phys_point(app, pos.x, pos.y).map(|m| m.scale_factor()).unwrap_or(1.0);
    (((pos.x as f64) / sf).round() as i32, ((pos.y as f64) / sf).round() as i32)
}

pub fn phys_size_to_logical(_app: &AppHandle, win: &tauri::Window, size: PhysicalSize<u32>) -> (u32, u32) {
    let sf = win.scale_factor().unwrap_or(1.0);
    (((size.width as f64) / sf).round() as u32, ((size.height as f64) / sf).round() as u32)
}
