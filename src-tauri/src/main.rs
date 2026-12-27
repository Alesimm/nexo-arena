#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod cache;
mod demo;
mod overlay;
mod parsers;
mod updater;
mod win32;

use bridge::BridgeEngine;
use overlay::{
    hide_aug_overlay, hide_window, init_main_window, now_ms, phys_pos_to_logical, phys_size_to_logical, place_compact,
    route_window, set_mode, show_aug_overlay, sync_hud_overlay, sync_main_window_geometry, OverlayState,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WebviewWindow, WindowEvent};
use updater::{check_for_updates, download_update_asset, install_downloaded_update, UpdateState};
use win32::{acquire_single_instance, capture_and_ocr, spawn_win32_watcher, Win32Event};

#[derive(Serialize)]
struct ApiResponse {
    status: u16,
    body: Value,
}

struct AppCtx {
    user_dir: PathBuf,
    backup_file: PathBuf,
    bridge: BridgeEngine,
    overlay: Arc<Mutex<OverlayState>>,
    updates: Arc<Mutex<UpdateState>>,
    hotkey_sync: Arc<Mutex<(bool, String)>>,
    stop_flag: Arc<AtomicBool>,
    autostart: Arc<AtomicBool>,
}

fn query_autostart() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("reg.exe")
            .args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "VeyraLoL"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

fn set_autostart(enabled: bool) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if enabled {
            let Ok(exe) = std::env::current_exe() else {
                return false;
            };
            let val = format!("\"{}\" --minimized", exe.to_string_lossy());
            std::process::Command::new("reg.exe")
                .args([
                    "add",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "VeyraLoL",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &val,
                    "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map(|s| s.success())
                .unwrap_or(false)
        } else {
            let _ = std::process::Command::new("reg.exe")
                .args(["delete", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", "VeyraLoL", "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
            true
        }
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        false
    }
}

fn resolve_user_data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir());
    let dir = base.join("VeyraLoL");
    let _ = std::fs::create_dir_all(&dir);

    // Migra automáticamente el respaldo de la app anterior (`Nexo Arena`) si aún no existe en `VeyraLoL`.
    let dst = dir.join("app-state.json");
    if !dst.exists() {
        let legacy = base.join("Nexo Arena").join("app-state.json");
        if legacy.exists() {
            let _ = std::fs::copy(&legacy, &dst);
        }
    }
    dir
}

fn desktop_state_json(app: &AppHandle, ctx: &AppCtx) -> Value {
    let maximized = app.get_webview_window("main").and_then(|w| w.is_maximized().ok()).unwrap_or(false);
    let ov = ctx.overlay.lock().unwrap();
    let up = ctx.updates.lock().unwrap();
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "maximized": maximized,
        "overlay": { "mode": ov.mode },
        "augments": ov.detected_augments,
        "hudPreview": ov.hud_preview,
        "updates": *up,
        "hotkeyOk": ov.config.enabled,
        "shortcutOk": true,
        "win32Hook": cfg!(windows),
        "lolFocused": ov.lol_focused,
        "autostart": ctx.autostart.load(Ordering::Relaxed),
        "lastHotkeyAt": if ov.last_toggle_at > 0 { Some(ov.last_toggle_at) } else { None },
    })
}

fn trigger_toggle(app: &AppHandle, ctx: &AppCtx) {
    let mut ov = ctx.overlay.lock().unwrap();
    let now = now_ms();
    if now.saturating_sub(ov.last_toggle_at) < 350 {
        return;
    }
    ov.last_toggle_at = now;
    if !ov.config.enabled {
        return;
    }
    if ov.mode == "panel" {
        set_mode(app, &mut ov, "auto");
        return;
    }
    if !ov.in_game || !ov.lol_focused {
        return;
    }
    set_mode(app, &mut ov, "panel");
}

#[tauri::command]
async fn api_request(
    app: AppHandle,
    window: WebviewWindow,
    ctx: State<'_, AppCtx>,
    method: String,
    pathname: String,
    query: String,
    body: Option<Value>,
) -> Result<ApiResponse, String> {
    if pathname.starts_with("/bridge/") {
        let (status, resp_body) = ctx.bridge.handle_request(&method, &pathname, &query, body).await;
        return Ok(ApiResponse { status, body: resp_body });
    }

    if pathname == "/desktop/backup" {
        if method == "POST" {
            let Some(b) = body else {
                return Ok(ApiResponse { status: 400, body: json!({ "error": "Estado inválido." }) });
            };
            if b["version"].as_u64() != Some(1) || !b["players"].is_array() || !b["games"].is_array() {
                return Ok(ApiResponse { status: 400, body: json!({ "error": "Estado inválido." }) });
            }
            let tmp = ctx.user_dir.join("app-state.json.tmp");
            let text = serde_json::to_string(&b).unwrap_or_default();
            if std::fs::write(&tmp, text).is_ok() && std::fs::rename(&tmp, &ctx.backup_file).is_ok() {
                return Ok(ApiResponse { status: 200, body: json!({ "ok": true }) });
            }
            return Ok(ApiResponse { status: 500, body: json!({ "error": "No se pudo escribir el respaldo en disco." }) });
        }
        if let Ok(raw) = std::fs::read_to_string(&ctx.backup_file) {
            if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
                return Ok(ApiResponse { status: 200, body: json!({ "ok": true, "state": parsed }) });
            }
        }
        return Ok(ApiResponse { status: 200, body: json!({ "ok": true, "state": null }) });
    }

    if pathname == "/desktop/updates/check" {
        let manual = body.as_ref().and_then(|b| b["manual"].as_bool()).unwrap_or(true);
        let _ = check_for_updates(ctx.updates.clone(), ctx.bridge.public_client.clone(), manual).await;
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/updates/download" {
        let up = ctx.updates.clone();
        let client = ctx.bridge.public_client.clone();
        tauri::async_runtime::spawn(async move {
            download_update_asset(up, client).await;
        });
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/updates/install" {
        if install_downloaded_update(&ctx.updates) {
            let ah = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                ah.exit(0);
            });
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/updates/dismiss" {
        if let Some(v) = body.as_ref().and_then(|b| b["version"].as_str()) {
            ctx.updates.lock().unwrap().dismissed_version = Some(v.to_string());
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/updates/config" {
        let auto = body.as_ref().and_then(|b| b["autoCheck"].as_bool()).unwrap_or(true);
        ctx.updates.lock().unwrap().auto_check = auto;
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/window/drag" {
        let _ = window.start_dragging();
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/window/minimize" {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.minimize();
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/window/maximize" {
        if let Some(w) = app.get_webview_window("main") {
            if w.is_maximized().unwrap_or(false) {
                let _ = w.unmaximize();
            } else {
                let _ = w.maximize();
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/window/close" {
        let to_tray = ctx.overlay.lock().unwrap().close_to_tray;
        if let Some(w) = app.get_webview_window("main") {
            if to_tray {
                let _ = w.hide();
            } else {
                ctx.stop_flag.store(true, Ordering::Relaxed);
                app.exit(0);
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/quit" {
        ctx.stop_flag.store(true, Ordering::Relaxed);
        app.exit(0);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/tray/config" {
        let to_tray = body.as_ref().and_then(|b| b["closeToTray"].as_bool()).unwrap_or(true);
        ctx.overlay.lock().unwrap().close_to_tray = to_tray;
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/autostart" {
        let enabled = body.as_ref().and_then(|b| b["enabled"].as_bool()).unwrap_or(false);
        if set_autostart(enabled) {
            ctx.autostart.store(enabled, Ordering::Relaxed);
        } else {
            ctx.autostart.store(query_autostart(), Ordering::Relaxed);
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/open-url" {
        if let Some(raw) = body.as_ref().and_then(|b| b["url"].as_str()) {
            if let Ok(u) = url::Url::parse(raw) {
                if u.scheme() == "https" && u.host_str() == Some("github.com") {
                    #[cfg(windows)]
                    {
                        use std::os::windows::process::CommandExt;
                        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                        let _ = std::process::Command::new("rundll32.exe")
                            .args(["url.dll,FileProtocolHandler", u.as_str()])
                            .creation_flags(CREATE_NO_WINDOW)
                            .spawn();
                    }
                    return Ok(ApiResponse { status: 200, body: json!({ "ok": true }) });
                }
            }
        }
        return Ok(ApiResponse { status: 400, body: json!({ "error": "URL no permitida." }) });
    }

    if pathname == "/desktop/overlay/config" {
        if let Some(b) = body {
            let mut ov = ctx.overlay.lock().unwrap();
            let prev_corner = ov.config.corner.clone();
            if let Some(v) = b["enabled"].as_bool() { ov.config.enabled = v; }
            if let Some(v) = b["augmentOverlay"].as_bool() { ov.config.augment_overlay = v; }
            if let Some(v) = b["showSkillGlow"].as_bool() { ov.config.show_skill_glow = v; }
            if let Some(v) = b["showMinimapTimers"].as_bool() { ov.config.show_minimap_timers = v; }
            if let Some(v) = b["showCsGold"].as_bool() { ov.config.show_cs_gold = v; }
            if let Some(v) = b["showBackAdvice"].as_bool() { ov.config.show_back_advice = v; }
            if let Some(v) = b["showJunglePath"].as_bool() { ov.config.show_jungle_path = v; }
            if let Some(v) = b["autoShow"].as_bool() { ov.config.auto_show = v; }
            if let Some(v) = b["opacity"].as_f64() { ov.config.opacity = v.clamp(0.4, 1.0); }
            if let Some(v) = b["scale"].as_f64() { ov.config.scale = v.clamp(0.8, 1.4); }
            if let Some(hk) = b["hotkey"].as_str() {
                if ["Control+Shift+Space", "F9", "F8", "Insert", "Alt+Z", "Shift+Tab", "Control+Shift+O"].contains(&hk) {
                    ov.config.hotkey = hk.to_string();
                }
            }
            if let Some(c) = b["corner"].as_str() {
                if ["top-left", "top-center", "top-right", "bottom-left", "bottom-right"].contains(&c) {
                    if c != prev_corner {
                        ov.compact_pos = None;
                    }
                    ov.config.corner = c.to_string();
                }
            }
            {
                let mut hs = ctx.hotkey_sync.lock().unwrap();
                *hs = (ov.config.enabled, ov.config.hotkey.clone());
            }
            if !ov.config.enabled {
                set_mode(&app, &mut ov, "hidden");
                hide_window(&app, "hud");
                if !ov.aug_preview {
                    hide_aug_overlay(&app, &mut ov);
                }
            } else if ov.mode == "panel" {
                set_mode(&app, &mut ov, "panel");
                sync_hud_overlay(&app, &ov);
            } else {
                set_mode(&app, &mut ov, "auto");
                sync_hud_overlay(&app, &ov);
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/overlay/mode" {
        if let Some(m) = body.as_ref().and_then(|b| b["mode"].as_str()) {
            if matches!(m, "hidden" | "compact" | "panel" | "auto") {
                let mut ov = ctx.overlay.lock().unwrap();
                set_mode(&app, &mut ov, m);
                if m == "hidden" {
                    ov.hud_preview = false;
                    ov.aug_preview = false;
                    hide_window(&app, "hud");
                    hide_aug_overlay(&app, &mut ov);
                }
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/overlay/move-compact" {
        let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
        let mut ov = ctx.overlay.lock().unwrap();
        ov.compact_moving = on;
        if ov.config.enabled {
            if on {
                set_mode(&app, &mut ov, "compact");
                if let Some(w) = app.get_webview_window("compact") {
                    let _ = w.set_focus();
                }
            } else {
                set_mode(&app, &mut ov, "auto");
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/overlay/reset-pos" {
        let mut ov = ctx.overlay.lock().unwrap();
        ov.panel_pos = None;
        ov.panel_size = None;
        ov.compact_pos = None;
        let m = if ov.mode == "panel" { "panel" } else { "auto" };
        set_mode(&app, &mut ov, m);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/hud/preview" {
        let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
        let mut ov = ctx.overlay.lock().unwrap();
        ov.hud_preview = on;
        sync_hud_overlay(&app, &ov);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/augments/preview" {
        let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
        let mut ov = ctx.overlay.lock().unwrap();
        ov.aug_preview = on;
        if on {
            show_aug_overlay(
                &app,
                &mut ov,
                json!({
                    "championName": "Vladimir",
                    "championId": "Vladimir",
                    "avgCy": 0.41,
                    "cards": [
                        { "slot": 0, "cx": 0.25, "cy": 0.41, "id": 1088, "name": "Revolución definitiva", "nameEn": "Ultimate Revolution", "tier": 2, "tierLabel": "A", "score": 86, "lowSample": false, "bestPick": false },
                        { "slot": 1, "cx": 0.50, "cy": 0.41, "id": 3132, "name": "Mano del Barón", "nameEn": "Hand of Baron", "tier": 1, "tierLabel": "S", "score": 97, "lowSample": false, "bestPick": true },
                        { "slot": 2, "cx": 0.75, "cy": 0.41, "id": 1001, "name": "Destreza", "nameEn": "Deft", "tier": 4, "tierLabel": "C", "score": 54, "lowSample": false, "bestPick": false },
                    ]
                }),
            );
        } else {
            hide_aug_overlay(&app, &mut ov);
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/focus" {
        {
            let mut ov = ctx.overlay.lock().unwrap();
            if ov.mode == "panel" {
                set_mode(&app, &mut ov, "auto");
            }
        }
        sync_main_window_geometry(&app);
        if let Some(r) = body.as_ref().and_then(|b| b["route"].as_str()) {
            if r.len() <= 40 && r.chars().all(|c| c.is_ascii_lowercase() || c == '/' || c == '-') {
                if let Some(w) = app.get_webview_window("main") {
                    route_window(&w, &format!("#/{r}"));
                }
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    if pathname == "/desktop/state" {
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&app, &ctx) });
    }

    Ok(ApiResponse { status: 404, body: json!({ "error": "Ruta desconocida." }) })
}

fn main() {
    if !acquire_single_instance() {
        return;
    }

    let user_dir = resolve_user_data_dir();
    let backup_file = user_dir.join("app-state.json");
    let bridge = BridgeEngine::new(user_dir.clone());
    let overlay = Arc::new(Mutex::new(OverlayState::default()));
    let updates = Arc::new(Mutex::new(UpdateState::new(env!("CARGO_PKG_VERSION").to_string())));
    let hotkey_sync = Arc::new(Mutex::new((false, "Control+Shift+Space".to_string())));
    let stop_flag = Arc::new(AtomicBool::new(false));
    let autostart = Arc::new(AtomicBool::new(query_autostart()));

    let ctx = AppCtx {
        user_dir,
        backup_file,
        bridge,
        overlay,
        updates,
        hotkey_sync,
        stop_flag,
        autostart,
    };

    tauri::Builder::default()
        .manage(ctx)
        .invoke_handler(tauri::generate_handler![api_request])
        .on_window_event(|window, event| {
            let label = window.label().to_string();
            let app = window.app_handle().clone();
            let ctx = app.state::<AppCtx>();
            match event {
                WindowEvent::CloseRequested { api, .. } if label == "main" => {
                    let to_tray = ctx.overlay.lock().unwrap().close_to_tray;
                    if to_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    } else {
                        ctx.stop_flag.store(true, Ordering::Relaxed);
                        app.exit(0);
                    }
                }
                WindowEvent::Moved(pos) if label == "compact" => {
                    let (lx, ly) = phys_pos_to_logical(&app, *pos);
                    ctx.overlay.lock().unwrap().compact_pos = Some((lx, ly));
                }
                WindowEvent::Moved(pos) if label == "panel" => {
                    let (lx, ly) = phys_pos_to_logical(&app, *pos);
                    let mut ov = ctx.overlay.lock().unwrap();
                    ov.panel_pos = Some((lx, ly));
                    ov.panel_dragging_until = now_ms() + 1200;
                }
                WindowEvent::Resized(size) if label == "panel" => {
                    let (lw, lh) = phys_size_to_logical(&app, window, *size);
                    let mut ov = ctx.overlay.lock().unwrap();
                    if lw >= 400 && lh >= 300 {
                        ov.panel_size = Some((lw, lh));
                    }
                    ov.panel_dragging_until = now_ms() + 1200;
                }
                WindowEvent::Focused(false) if label == "panel" => {
                    let ah = app.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(180)).await;
                        let ctx = ah.state::<AppCtx>();
                        let mut ov = ctx.overlay.lock().unwrap();
                        if ov.mode != "panel" {
                            return;
                        }
                        let now = now_ms();
                        if now.saturating_sub(ov.panel_opened_at) < 800 || now < ov.panel_dragging_until {
                            return;
                        }
                        if ah.get_webview_window("panel").and_then(|w| w.is_focused().ok()).unwrap_or(false) {
                            return;
                        }
                        set_mode(&ah, &mut ov, "auto");
                    });
                }
                _ => {}
            }
        })
        .setup(|app| {
            let ah = app.handle().clone();
            let _ = init_main_window(&ah);

            // Bandeja del sistema nativa con icono transparente V (no fatal si falla en algún entorno)
            let _ = (|| -> tauri::Result<()> {
                let tray_img = Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?;
                let open_i = MenuItem::with_id(&ah, "open", "Abrir VeyraLoL", true, None::<&str>)?;
                let live_i = MenuItem::with_id(&ah, "live", "Ir a En vivo / Selección", true, None::<&str>)?;
                let quit_i = MenuItem::with_id(&ah, "quit", "Salir de VeyraLoL", true, None::<&str>)?;
                let menu = Menu::with_items(&ah, &[&open_i, &live_i, &quit_i])?;
                let _ = TrayIconBuilder::with_id("main-tray")
                    .icon(tray_img)
                    .tooltip("VeyraLoL — En segundo plano")
                    .menu(&menu)
                    .on_menu_event(|app, ev| match ev.id().as_ref() {
                        "open" => sync_main_window_geometry(app),
                        "live" => {
                            sync_main_window_geometry(app);
                            if let Some(w) = app.get_webview_window("main") {
                                route_window(&w, "#/vivo");
                            }
                        }
                        "quit" => {
                            app.state::<AppCtx>().stop_flag.store(true, Ordering::Relaxed);
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, ev| {
                        if let TrayIconEvent::Click { button: MouseButton::Left, .. } = ev {
                            sync_main_window_geometry(tray.app_handle());
                        }
                    })
                    .build(&ah)?;
                Ok(())
            })();

            let ctx = ah.state::<AppCtx>();
            ctx.bridge.spawn_loop();
            ctx.bridge.spawn_prewarm(ctx.backup_file.clone());

            // Hilo Win32 nativo (sin PowerShell): foco de LoL, rectángulo y atajo global.
            let ah_win = ah.clone();
            let hk_lock = ctx.hotkey_sync.clone();
            let stop_w = ctx.stop_flag.clone();
            spawn_win32_watcher(hk_lock, stop_w, move |ev| {
                let ctx = ah_win.state::<AppCtx>();
                match ev {
                    Win32Event::Toggle => trigger_toggle(&ah_win, &ctx),
                    Win32Event::LolRect(r) => {
                        let mut ov = ctx.overlay.lock().unwrap();
                        ov.lol_rect = Some(r);
                        if ov.mode == "compact" {
                            place_compact(&ah_win, &ov);
                        }
                        sync_hud_overlay(&ah_win, &ov);
                    }
                    Win32Event::Focus(focused) => {
                        let mut ov = ctx.overlay.lock().unwrap();
                        let now = now_ms();
                        if !focused {
                            if now < ov.panel_dragging_until {
                                return;
                            }
                            if ov.mode == "panel" && now.saturating_sub(ov.panel_opened_at) < 1000 {
                                return;
                            }
                            if ah_win.get_webview_window("panel").and_then(|w| w.is_focused().ok()).unwrap_or(false) {
                                return;
                            }
                        }
                        if ov.lol_focused == focused {
                            return;
                        }
                        ov.lol_focused = focused;
                        if !focused {
                            set_mode(&ah_win, &mut ov, "hidden");
                            if !ov.aug_preview {
                                hide_aug_overlay(&ah_win, &mut ov);
                            }
                            if !ov.hud_preview {
                                hide_window(&ah_win, "hud");
                            }
                        } else {
                            if ov.mode != "panel" {
                                set_mode(&ah_win, &mut ov, "auto");
                            }
                            sync_hud_overlay(&ah_win, &ov);
                        }
                    }
                }
            });

            // Vigilante de estado de partida y aumentos (cada 1.5 s)
            let ah_poll = ah.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                    let ctx = ah_poll.state::<AppCtx>();
                    if ctx.stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let snap = ctx.bridge.snapshot();
                    let now_live = snap["live"].is_object() && !snap["demo"].as_bool().unwrap_or(false);
                    let gm = snap["live"]["gameMode"].as_str().unwrap_or("").to_uppercase();
                    let qn = snap["lcu"]["queueName"].as_str().unwrap_or("").to_uppercase();
                    let aug_mode = now_live && (gm == "KIWI" || gm == "CHERRY" || gm == "ARAM" || qn.contains("CAOS") || qn.contains("ARENA") || qn.contains("ARAM"));

                    let need_aug_champ: Option<(String, String, String)> = {
                        let mut ov = ctx.overlay.lock().unwrap();
                        ov.is_augment_mode = aug_mode;
                        if now_live && aug_mode && ov.config.augment_overlay {
                            let me_id = snap["live"]["me"].as_str().unwrap_or("");
                            let ps = snap["live"]["players"].as_array();
                            let me_player = ps.and_then(|arr| {
                                arr.iter()
                                    .find(|p| !me_id.is_empty() && p["riotId"].as_str() == Some(me_id))
                                    .or_else(|| arr.first())
                            });
                            if let Some(mp) = me_player {
                                let cname = mp["championName"].as_str().unwrap_or("").to_string();
                                let craw = mp["rawChampion"].as_str().unwrap_or("").to_string();
                                let raw_key = format!("{cname}:{craw}");
                                if ov.live_aug_raw.as_deref() != Some(raw_key.as_str()) {
                                    ov.live_aug_raw = Some(raw_key.clone());
                                    ov.live_augments.clear();
                                    Some((raw_key, cname, craw))
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        } else {
                            ov.live_aug_raw = None;
                            ov.live_augments.clear();
                            if !ov.aug_preview {
                                hide_aug_overlay(&ah_poll, &mut ov);
                            }
                            None
                        }
                    };

                    if let Some((raw_key, cname, craw)) = need_aug_champ {
                        let br = ctx.bridge.clone();
                        let ah_aug = ah_poll.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Some((champ, augs)) = br.get_augments_for_champion(&cname, &craw).await {
                                let ctx = ah_aug.state::<AppCtx>();
                                let mut ov = ctx.overlay.lock().unwrap();
                                if ov.live_aug_raw.as_deref() == Some(raw_key.as_str()) {
                                    ov.live_aug_champ = Some(champ);
                                    ov.live_augments = augs;
                                }
                            }
                        });
                    }

                    let mut ov = ctx.overlay.lock().unwrap();
                    if now_live != ov.in_game {
                        ov.in_game = now_live;
                        if !now_live {
                            ov.lol_rect = None;
                            set_mode(&ah_poll, &mut ov, "hidden");
                            if !ov.hud_preview {
                                hide_window(&ah_poll, "hud");
                            }
                        } else {
                            if ov.mode != "panel" {
                                set_mode(&ah_poll, &mut ov, "auto");
                            }
                            sync_hud_overlay(&ah_poll, &ov);
                        }
                    }
                }
            });

            // Hilo nativo de OCR WinRT para aumentos ARAM Caos / Arena (cada 650 ms solo cuando aplica)
            let ah_ocr = ah.clone();
            std::thread::spawn(move || {
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(650));
                    let ctx = ah_ocr.state::<AppCtx>();
                    if ctx.stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let task_data = {
                        let ov = ctx.overlay.lock().unwrap();
                        if ov.in_game && ov.is_augment_mode && ov.lol_focused && ov.config.augment_overlay && !ov.aug_preview && !ov.live_augments.is_empty() {
                            ov.lol_rect.map(|r| (r, ov.live_augments.clone(), ov.live_aug_champ.clone()))
                        } else {
                            None
                        }
                    };
                    let Some((rect, augs, champ_opt)) = task_data else { continue };
                    let Some(lines) = capture_and_ocr(rect) else { continue };
                    let matched = parsers::match_on_screen_augments(&lines, &augs);
                    let mut ov = ctx.overlay.lock().unwrap();
                    if let Some(mut m) = matched {
                        ov.aug_miss_count = 0;
                        if let Some(ch) = champ_opt {
                            m["championName"] = ch["name"].clone();
                            m["championId"] = ch["id"].clone();
                        }
                        show_aug_overlay(&ah_ocr, &mut ov, m);
                    } else if ov.detected_augments.is_some() {
                        ov.aug_miss_count = ov.aug_miss_count.saturating_add(1);
                        if ov.aug_miss_count >= 2 && !ov.aug_preview {
                            hide_aug_overlay(&ah_ocr, &mut ov);
                        }
                    }
                }
            });

            // Búsqueda inicial de actualizaciones (6 s) + cada 30 minutos
            let ah_upd = ah.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(6)).await;
                loop {
                    let (auto, up, client) = {
                        let ctx = ah_upd.state::<AppCtx>();
                        let auto = ctx.updates.lock().unwrap().auto_check;
                        (auto, ctx.updates.clone(), ctx.bridge.public_client.clone())
                    };
                    if auto {
                        let _ = check_for_updates(up, client, false).await;
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(30 * 60)).await;
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al iniciar VeyraLoL");
}
