#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod bridge;
mod cache;
mod demo;
mod diagnostics;
mod hud_detect;
mod overlay;
mod parsers;
mod tray;
mod updater;
mod win32;

use bridge::BridgeEngine;
use overlay::{
    awake_windows, dispatch_overlay_sync, drop_overlays, init_main_window, is_awake, now_ms, phys_pos_to_logical, phys_size_to_logical,
    prewarm_overlay, set_awake, set_low_memory, sync_main_window_geometry, OverlayState, OVERLAY_LABELS,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow, WindowEvent};
use updater::{check_for_updates, download_update_asset, install_downloaded_update, UpdateState};
use win32::{acquire_single_instance, capture_and_ocr, capture_pixels, spawn_win32_watcher, PhysRect, Win32Event};

#[derive(Serialize)]
struct ApiResponse {
    status: u16,
    body: Value,
}

struct AppCtx {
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

/// Compara Riot IDs tolerando que una de las dos fuentes omita la etiqueta `#TAG`.
fn same_player(a: &str, b: &str) -> bool {
    let base = |s: &str| s.split('#').next().unwrap_or("").trim().to_lowercase();
    !a.is_empty() && (a.eq_ignore_ascii_case(b) || ((!a.contains('#') || !b.contains('#')) && base(a) == base(b)))
}

fn same_skills(a: &hud_detect::Skills, b: &hud_detect::Skills, same: impl Fn(f64, f64) -> bool) -> bool {
    same(a.cx, b.cx) && same(a.cy, b.cy) && same(a.step, b.step)
}

fn same_map(a: &hud_detect::Minimap, b: &hud_detect::Minimap, same: impl Fn(f64, f64) -> bool) -> bool {
    a.flip == b.flip && same(a.left, b.left) && same(a.size, b.size)
}

/// Aviso sonoro del sistema (no necesita archivos ni gesto del usuario en el WebView).
fn play_alert_sound() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::System::Diagnostics::Debug::MessageBeep;
        use windows::Win32::UI::WindowsAndMessaging::MB_ICONASTERISK;
        let _ = MessageBeep(MB_ICONASTERISK);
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

/// Se apunta al cambiar de tamaño: preguntárselo a la ventana desde otro hilo obligaría a esperar al principal.
static MAXIMIZED: AtomicBool = AtomicBool::new(false);

fn desktop_state_json(ctx: &AppCtx) -> Value {
    let mut lol_hud = ctx.bridge.read_lol_hud_config();
    let ov = ctx.overlay.lock().unwrap();
    lol_hud["detected"] = ov.hud_detected.clone().unwrap_or(Value::Null);
    let up = ctx.updates.lock().unwrap();
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "maximized": MAXIMIZED.load(Ordering::Relaxed),
        "overlay": { "mode": ov.mode },
        "augments": ov.detected_augments,
        "hudPreview": ov.hud_preview,
        "hudMoving": ov.hud_moving,
        "lolHud": lol_hud,
        "updates": *up,
        "win32Hook": cfg!(windows),
        "lolFocused": ov.lol_focused,
        "autostart": ctx.autostart.load(Ordering::Relaxed),
        "awake": awake_windows(),
        "lastHotkeyAt": if ov.last_toggle_at > 0 { Some(ov.last_toggle_at) } else { None },
    })
}

/// Pulsación en curso de la tecla del marcador; 0 si está suelta. Cada una lleva su número para que una
/// medición lenta no conteste a otra posterior.
static BOARD_TURN: AtomicU64 = AtomicU64::new(0);
static BOARD_HELD: AtomicU64 = AtomicU64::new(0);

/// Avisa al HUD de que se está viendo el marcador de LoL y de dónde queda cada fila. La primera vez de la
/// partida se mide en pantalla; si no se consigue, el HUD enseña su propia tira (`miss`).
fn board_key(app: &AppHandle, held: bool) {
    let send = |app: &AppHandle, rows: Value, miss: bool| {
        let _ = app.emit_str_to("hud", "board", json!({ "held": true, "rows": rows, "miss": miss }).to_string());
    };
    if !held {
        if BOARD_HELD.swap(0, Ordering::Relaxed) != 0 {
            let _ = app.emit_str_to("hud", "board", json!({ "held": false, "rows": null, "miss": false }).to_string());
        }
        return;
    }
    let ctx = app.state::<AppCtx>();
    let (rows, rect) = {
        let ov = ctx.overlay.lock().unwrap();
        if !ov.wants_board() {
            return;
        }
        (ov.board_rows.clone(), ov.lol_rect)
    };
    let turn = BOARD_TURN.fetch_add(1, Ordering::Relaxed) + 1;
    BOARD_HELD.store(turn, Ordering::Relaxed);
    if let Some(rows) = rows {
        return send(app, rows, false);
    }
    let ah = app.clone();
    std::thread::spawn(move || {
        let ctx = ah.state::<AppCtx>();
        let snap = ctx.bridge.snapshot();
        let team = |id: u64| snap["live"]["players"].as_array().map_or(0, |ps| ps.iter().filter(|p| p["team"].as_u64() == Some(id)).count());
        let count = team(100).max(team(200));
        let still = || BOARD_HELD.load(Ordering::Relaxed) == turn;
        let mut prev: Option<hud_detect::Board> = None;
        for attempt in 0..6 {
            // El marcador tarda un par de fotogramas en salir; dos lecturas iguales confirman que ya está quieto.
            std::thread::sleep(std::time::Duration::from_millis(60));
            if !still() {
                return;
            }
            let found = rect.filter(|_| count >= 3).and_then(|r| {
                let zone = hud_detect::board_zone(r.width, r.height);
                let px = capture_pixels(r.x + zone.0, r.y + zone.1, zone.2, zone.3)?;
                hud_detect::detect_board(&hud_detect::Strip::of(&px, zone, r.width), r.height, count)
            });
            if let (Some(a), Some(b), Some(r)) = (prev, found, rect) {
                if a.same(&b) {
                    let rows = b.to_json(r.height);
                    ctx.overlay.lock().unwrap().board_rows = Some(rows.clone());
                    if still() {
                        send(&ah, rows, false);
                    }
                    return;
                }
            }
            prev = found;
            // Se enseña la tira mientras se sigue intentando: nunca hay que esperar por el dato.
            if attempt == 2 && prev.is_none() && still() {
                send(&ah, Value::Null, true);
            }
        }
        if still() {
            send(&ah, Value::Null, true);
        }
    });
}

/// Envía un estado a todas las ventanas abiertas, solo si ha cambiado desde la última vez. Se lee y se envía
/// con `last` tomado para que dos hilos no puedan entregar primero el nuevo y después el viejo.
fn push_changed(app: &AppHandle, event: &str, last: &Mutex<String>, read: impl FnOnce() -> Value) {
    let mut prev = last.lock().unwrap();
    let text = read().to_string();
    if *prev == text {
        return;
    }
    for label in app.webview_windows().keys() {
        let _ = app.emit_str_to(label.as_str(), event, text.clone());
    }
    *prev = text;
}

/// Avisa a las ventanas de lo que ha cambiado en la app de escritorio, para que no tengan que preguntar.
pub fn push_desktop(app: &AppHandle) {
    static LAST: Mutex<String> = Mutex::new(String::new());
    let ctx = app.state::<AppCtx>();
    push_changed(app, "desktop", &LAST, || desktop_state_json(&ctx));
    let overlay_on = ctx.overlay.lock().unwrap().config.enabled;
    let new_version = {
        let up = ctx.updates.lock().unwrap();
        up.latest_version.clone().filter(|_| matches!(up.status.as_str(), "available" | "ready"))
    };
    tray::show_desktop(app, overlay_on, ctx.autostart.load(Ordering::Relaxed), new_version);
}

/// Lo mismo con el estado de la partida. La hora de la última lectura cambia siempre y no le importa a nadie.
fn push_bridge(app: &AppHandle) {
    static LAST: Mutex<String> = Mutex::new(String::new());
    push_changed(app, "bridge", &LAST, || {
        let mut snap = app.state::<AppCtx>().bridge.snapshot();
        if let Some(d) = snap["diagnostics"].as_object_mut() {
            d.remove("lcuLastOkAt");
            d.remove("liveLastOkAt");
        }
        tray::show_bridge(app, &snap);
        snap
    });
}

/// Parte de `a` que queda debajo de `b`, de 0 a 1.
fn covered_share(a: PhysRect, b: PhysRect) -> f64 {
    let w = (a.x + a.width).min(b.x + b.width) - a.x.max(b.x);
    let h = (a.y + a.height).min(b.y + b.height) - a.y.max(b.y);
    (w.max(0) as f64 * h.max(0) as f64) / (a.width as f64 * a.height as f64).max(1.0)
}

/// Decide si la ventana principal merece recursos: oculta, minimizada o tapada entera por el juego, deja de
/// repintar al momento (`html.asleep`) y suelta memoria a los 5 s. No se llama a `webview.hide()` porque
/// deja el marco `Tauri Window` visible con el WebView interno oculto (tarjeta vacía en blanco en Alt+Tab).
/// Solo en el hilo principal.
pub fn refresh_main(app: &AppHandle) {
    static TURN: AtomicU64 = AtomicU64::new(0);

    let Some(w) = app.get_webview_window("main") else { return };
    let visible = w.is_visible().unwrap_or(true) && !w.is_minimized().unwrap_or(false);
    let game = {
        let ctx = app.state::<AppCtx>();
        let ov = ctx.overlay.lock().unwrap();
        ov.lol_rect.filter(|_| ov.lol_focused)
    };
    let covered = match (game, w.outer_position(), w.outer_size()) {
        (Some(g), Ok(p), Ok(s)) => covered_share(PhysRect { x: p.x, y: p.y, width: s.width as i32, height: s.height as i32 }, g) > 0.97,
        _ => false,
    };
    let awake = visible && !covered;
    if !set_awake("main", awake) {
        return;
    }
    push_desktop(app);

    // Con unos segundos de margen: ir y volver con Alt+Tab no debe notarse.
    let turn = TURN.fetch_add(1, Ordering::Relaxed) + 1;
    if awake {
        set_low_memory(&w, false);
        return;
    }
    let ah = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        let _ = ah.run_on_main_thread(move || {
            if TURN.load(Ordering::Relaxed) != turn {
                return;
            }
            set_low_memory(&w, true);
        });
    });
}

/// Cierra la app del todo, también la de segundo plano.
pub fn quit(app: &AppHandle) {
    app.state::<AppCtx>().stop_flag.store(true, Ordering::Relaxed);
    app.exit(0);
}

/// Cambia el inicio con Windows. El registro tarda: se hace fuera del hilo principal.
pub fn toggle_autostart(app: &AppHandle) {
    let ah = app.clone();
    std::thread::spawn(move || {
        let ctx = ah.state::<AppCtx>();
        let _ = set_autostart(!ctx.autostart.load(Ordering::Relaxed));
        ctx.autostart.store(query_autostart(), Ordering::Relaxed);
        push_desktop(&ah);
    });
}

fn trigger_toggle(app: &AppHandle, ctx: &AppCtx) {
    let snap = {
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
            ov.apply_mode_state("auto")
        } else if ov.in_game || ov.lol_focused {
            ov.apply_mode_state("panel")
        } else {
            return;
        }
    };
    dispatch_overlay_sync(app, snap);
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
        // Entrar en la demostración o cerrar un resultado debe verse ya, no en la próxima lectura.
        if matches!(pathname.as_str(), "/bridge/demo" | "/bridge/result/dismiss") {
            push_bridge(&app);
        }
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
            let text = serde_json::to_string(&b).unwrap_or_default();
            if text.len() > 20 * 1024 * 1024 {
                return Ok(ApiResponse { status: 413, body: json!({ "error": "Respaldo demasiado grande (máx. 20 MB)." }) });
            }
            if backup::save(&ctx.backup_file, &text, backup::has_data(&b)).is_ok() {
                return Ok(ApiResponse { status: 200, body: json!({ "ok": true }) });
            }
            return Ok(ApiResponse { status: 500, body: json!({ "error": "No se pudo escribir el respaldo en disco." }) });
        }
        return Ok(ApiResponse { status: 200, body: json!({ "ok": true, "state": backup::load(&ctx.backup_file) }) });
    }

    if pathname == "/desktop/log" {
        if let Some(message) = body.as_ref().and_then(|b| b["message"].as_str()) {
            diagnostics::record(&format!("interfaz ({})", window.label()), message);
        }
        return Ok(ApiResponse { status: 200, body: json!({ "ok": true }) });
    }

    if pathname == "/desktop/diagnostics" {
        if method == "POST" && body.as_ref().is_some_and(|b| b["clear"] == true) {
            diagnostics::clear();
        }
        let (errors, total) = diagnostics::recent(20);
        let snap = ctx.bridge.snapshot();
        let (cache_files, cache_bytes) = ctx.bridge.disk_cache.stats();
        let hud = ctx.overlay.lock().unwrap().hud_detected.is_some();
        return Ok(ApiResponse {
            status: 200,
            body: json!({
                "version": env!("CARGO_PKG_VERSION"),
                "windows": diagnostics::windows_version(),
                "lolConnected": snap["lcu"]["connected"],
                "phase": snap["lcu"]["phase"],
                "queueId": snap["lcu"]["queueId"],
                "hudMeasured": hud,
                "cacheFiles": cache_files,
                "cacheKb": cache_bytes / 1024,
                "errors": errors,
                "errorCount": total,
            }),
        });
    }

    if pathname == "/desktop/updates/check" {
        let manual = body.as_ref().and_then(|b| b["manual"].as_bool()).unwrap_or(true);
        let _ = check_for_updates(ctx.updates.clone(), ctx.bridge.public_client.clone(), manual).await;
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/updates/download" {
        let up = ctx.updates.clone();
        let client = ctx.bridge.public_client.clone();
        tauri::async_runtime::spawn(async move {
            download_update_asset(up, client).await;
        });
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/updates/install" {
        if install_downloaded_update(&ctx.updates) {
            let ah = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                ah.exit(0);
            });
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/updates/dismiss" {
        if let Some(v) = body.as_ref().and_then(|b| b["version"].as_str()) {
            ctx.updates.lock().unwrap().dismissed_version = Some(v.to_string());
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/updates/config" {
        let auto = body.as_ref().and_then(|b| b["autoCheck"].as_bool()).unwrap_or(true);
        ctx.updates.lock().unwrap().auto_check = auto;
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/window/drag" {
        let _ = window.start_dragging();
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/window/minimize" {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.minimize();
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/window/maximize" {
        if let Some(w) = app.get_webview_window("main") {
            if w.is_maximized().unwrap_or(false) {
                let _ = w.unmaximize();
            } else {
                let _ = w.maximize();
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/window/zoom" {
        if let Some(scale) = body.as_ref().and_then(|b| b["scale"].as_f64()) {
            let safe = scale.clamp(0.8, 1.25);
            let ah = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(w) = ah.get_webview_window("main") {
                    let _ = w.set_zoom(safe);
                }
            });
        }
        return Ok(ApiResponse { status: 200, body: json!({ "ok": true }) });
    }

    if pathname == "/desktop/window/close" {
        let to_tray = ctx.overlay.lock().unwrap().close_to_tray;
        if let Some(w) = app.get_webview_window("main") {
            if to_tray {
                let _ = w.hide();
                let ah = app.clone();
                let _ = app.run_on_main_thread(move || refresh_main(&ah));
            } else {
                ctx.stop_flag.store(true, Ordering::Relaxed);
                app.exit(0);
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/quit" {
        quit(&app);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/tray/config" {
        let to_tray = body.as_ref().and_then(|b| b["closeToTray"].as_bool()).unwrap_or(true);
        ctx.overlay.lock().unwrap().close_to_tray = to_tray;
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/autostart" {
        let enabled = body.as_ref().and_then(|b| b["enabled"].as_bool()).unwrap_or(false);
        if set_autostart(enabled) {
            ctx.autostart.store(enabled, Ordering::Relaxed);
        } else {
            ctx.autostart.store(query_autostart(), Ordering::Relaxed);
        }
        push_desktop(&app);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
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

    if pathname == "/desktop/sound" {
        play_alert_sound();
        return Ok(ApiResponse { status: 200, body: json!({ "ok": true }) });
    }

    if pathname == "/desktop/overlay/config" {
        if let Some(b) = body {
            let snap = {
                let mut ov = ctx.overlay.lock().unwrap();
                let prev_corner = ov.config.corner.clone();
                if let Some(v) = b["enabled"].as_bool() { ov.config.enabled = v; }
                if let Some(v) = b["augmentOverlay"].as_bool() { ov.config.augment_overlay = v; }
                if let Some(v) = b["showSkillGlow"].as_bool() { ov.config.show_skill_glow = v; }
                if let Some(v) = b["showMinimapTimers"].as_bool() { ov.config.show_minimap_timers = v; }
                if let Some(v) = b["showCsGold"].as_bool() { ov.config.show_cs_gold = v; }
                if let Some(v) = b["showBackAdvice"].as_bool() { ov.config.show_back_advice = v; }
                if let Some(v) = b["showJunglePath"].as_bool() { ov.config.show_jungle_path = v; }
                if let Some(v) = b["showBoardGold"].as_bool() { ov.config.show_board_gold = v; }
                if let Some(v) = b["autoShow"].as_bool() { ov.config.auto_show = v; }
                ov.config.opacity = 1.0;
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
                    if !ov.aug_preview {
                        ov.detected_augments = None;
                        ov.aug_miss_count = 0;
                    }
                    ov.apply_mode_state("hidden")
                } else if ov.mode == "panel" {
                    ov.apply_mode_state("panel")
                } else {
                    ov.apply_mode_state("auto")
                }
            };
            dispatch_overlay_sync(&app, snap);
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/overlay/mode" {
        if let Some(m) = body.as_ref().and_then(|b| b["mode"].as_str()) {
            if matches!(m, "hidden" | "compact" | "panel" | "auto") {
                let snap = {
                    let mut ov = ctx.overlay.lock().unwrap();
                    if m == "hidden" {
                        ov.hud_preview = false;
                        ov.aug_preview = false;
                        ov.detected_augments = None;
                        ov.aug_miss_count = 0;
                    }
                    ov.apply_mode_state(m)
                };
                dispatch_overlay_sync(&app, snap);
            }
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/overlay/move-compact" {
        let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
        let snap = {
            let mut ov = ctx.overlay.lock().unwrap();
            ov.compact_moving = on;
            if ov.config.enabled {
                if on {
                    let mut s = ov.apply_mode_state("compact");
                    s.focus_compact = true;
                    Some(s)
                } else {
                    Some(ov.apply_mode_state("auto"))
                }
            } else {
                None
            }
        };
        if let Some(s) = snap {
            dispatch_overlay_sync(&app, s);
        }
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/overlay/reset-pos" {
        let snap = {
            let mut ov = ctx.overlay.lock().unwrap();
            ov.panel_pos = None;
            ov.panel_size = None;
            ov.compact_pos = None;
            let m = if ov.mode == "panel" { "panel" } else { "auto" };
            ov.apply_mode_state(m)
        };
        dispatch_overlay_sync(&app, snap);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/hud/preview" {
        let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
        let snap = {
            let mut ov = ctx.overlay.lock().unwrap();
            ov.hud_preview = on;
            if !on {
                ov.hud_moving = false;
            }
            ov.programmatic_until = now_ms() + 350;
            ov.snapshot(false, false)
        };
        dispatch_overlay_sync(&app, snap);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/hud/move-rift" {
        let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
        let snap = ctx.overlay.lock().unwrap().set_hud_moving(on);
        dispatch_overlay_sync(&app, snap);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/augments/preview" {
        let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
        let snap = {
            let mut ov = ctx.overlay.lock().unwrap();
            ov.aug_preview = on;
            if on {
                ov.detected_augments = Some(json!({
                    "championName": "Vladimir",
                    "championId": "Vladimir",
                    "avgCy": 0.41,
                    "cards": [
                        { "slot": 0, "cx": 0.25, "cy": 0.41, "id": 1088, "name": "Revolución definitiva", "nameEn": "Ultimate Revolution", "tier": 2, "tierLabel": "A", "score": 86, "lowSample": false, "bestPick": false },
                        { "slot": 1, "cx": 0.50, "cy": 0.41, "id": 3132, "name": "Mano del Barón", "nameEn": "Hand of Baron", "tier": 1, "tierLabel": "S", "score": 97, "lowSample": false, "bestPick": true },
                        { "slot": 2, "cx": 0.75, "cy": 0.41, "id": 1001, "name": "Destreza", "nameEn": "Deft", "tier": 4, "tierLabel": "C", "score": 54, "lowSample": false, "bestPick": false },
                    ]
                }));
            } else {
                ov.detected_augments = None;
                ov.aug_miss_count = 0;
            }
            ov.programmatic_until = now_ms() + 350;
            ov.snapshot(false, false)
        };
        dispatch_overlay_sync(&app, snap);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/focus" {
        let snap_opt = {
            let mut ov = ctx.overlay.lock().unwrap();
            if ov.mode == "panel" {
                Some(ov.apply_mode_state("auto"))
            } else {
                None
            }
        };
        if let Some(s) = snap_opt {
            dispatch_overlay_sync(&app, s);
        }
        let route_opt = body
            .as_ref()
            .and_then(|b| b["route"].as_str())
            .filter(|r| r.len() <= 40 && r.chars().all(|c| c.is_ascii_lowercase() || c == '/' || c == '-'))
            .map(|r| r.to_string());
        sync_main_window_geometry(&app, route_opt);
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    if pathname == "/desktop/state" {
        return Ok(ApiResponse { status: 200, body: desktop_state_json(&ctx) });
    }

    Ok(ApiResponse { status: 404, body: json!({ "error": "Ruta desconocida." }) })
}

fn main() {
    if !acquire_single_instance() {
        return;
    }

    let user_dir = resolve_user_data_dir();
    diagnostics::init(&user_dir);
    let backup_file = user_dir.join("app-state.json");
    let bridge = BridgeEngine::new(user_dir.clone());
    let overlay_file = resolve_user_data_dir().join("overlay.json");
    let mut overlay_state = OverlayState::default();
    if let Some(saved) = std::fs::read_to_string(&overlay_file).ok().and_then(|raw| serde_json::from_str(&raw).ok()) {
        overlay_state.restore(saved);
    }
    let overlay = Arc::new(Mutex::new(overlay_state));
    let updates = Arc::new(Mutex::new(UpdateState::new(env!("CARGO_PKG_VERSION").to_string())));
    let hotkey_sync = {
        let ov = overlay.lock().unwrap();
        Arc::new(Mutex::new((ov.config.enabled, ov.config.hotkey.clone())))
    };
    let stop_flag = Arc::new(AtomicBool::new(false));
    let autostart = Arc::new(AtomicBool::new(false));

    let ctx = AppCtx {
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
                        refresh_main(&app);
                    } else {
                        ctx.stop_flag.store(true, Ordering::Relaxed);
                        app.exit(0);
                    }
                }
                WindowEvent::Focused(true) if label == "main" => refresh_main(&app),
                WindowEvent::Resized(_) if label == "main" => {
                    // También llega al minimizar y al restaurar.
                    refresh_main(&app);
                    let now = window.is_maximized().unwrap_or(false);
                    if MAXIMIZED.swap(now, Ordering::Relaxed) != now {
                        push_desktop(&app);
                    }
                }
                WindowEvent::Moved(pos) if label == "compact" => {
                    let (lx, ly) = phys_pos_to_logical(&app, *pos);
                    if let Ok(mut ov) = ctx.overlay.try_lock() {
                        if now_ms() >= ov.programmatic_until {
                            ov.compact_pos = Some((lx, ly));
                        }
                    }
                }
                WindowEvent::Moved(pos) if label == "panel" => {
                    let (lx, ly) = phys_pos_to_logical(&app, *pos);
                    if let Ok(mut ov) = ctx.overlay.try_lock() {
                        if now_ms() >= ov.programmatic_until {
                            ov.panel_pos = Some((lx, ly));
                            ov.panel_dragging_until = now_ms() + 1200;
                        }
                    }
                }
                WindowEvent::Resized(size) if label == "panel" => {
                    let (lw, lh) = phys_size_to_logical(&app, window, *size);
                    if let Ok(mut ov) = ctx.overlay.try_lock() {
                        if now_ms() >= ov.programmatic_until {
                            if lw >= 400 && lh >= 300 {
                                ov.panel_size = Some((lw, lh));
                            }
                            ov.panel_dragging_until = now_ms() + 1200;
                        }
                    }
                }
                WindowEvent::Focused(false) if label == "panel" => {
                    let ah = app.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(180)).await;
                        let focused_now = ah.get_webview_window("panel").and_then(|w| w.is_focused().ok()).unwrap_or(false);
                        if focused_now {
                            return;
                        }
                        let snap = {
                            let ctx = ah.state::<AppCtx>();
                            let mut ov = ctx.overlay.lock().unwrap();
                            if ov.mode != "panel" {
                                return;
                            }
                            let now = now_ms();
                            if now.saturating_sub(ov.panel_opened_at) < 800 || now < ov.panel_dragging_until {
                                return;
                            }
                            ov.apply_mode_state("auto")
                        };
                        dispatch_overlay_sync(&ah, snap);
                    });
                }
                _ => {}
            }
        })
        .setup(|app| {
            let ah = app.handle().clone();
            let init_zoom = std::fs::read_to_string(&ah.state::<AppCtx>().backup_file)
                .ok()
                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
                .and_then(|v| {
                    (v["settings"]["visualStyle"].as_str() == Some("v6"))
                        .then(|| v["settings"]["uiScale"].as_f64())
                        .flatten()
                })
                .unwrap_or(0.8)
                .clamp(0.8, 1.25);
            let _ = init_main_window(&ah, init_zoom);
            refresh_main(&ah);

            // Consultar el registro tarda: se hace aparte para no retrasar la ventana.
            let ah_auto = ah.clone();
            std::thread::spawn(move || {
                let on = query_autostart();
                ah_auto.state::<AppCtx>().autostart.store(on, Ordering::Relaxed);
                push_desktop(&ah_auto);
            });

            // No es fatal si falla en algún entorno: queda anotado en el diagnóstico.
            if let Err(e) = tray::init(&ah) {
                diagnostics::record("bandeja", &e.to_string());
            }
            // Abrir la app cuando ya está en segundo plano: el segundo proceso solo avisa a este.
            let ah_open = ah.clone();
            win32::on_open_request(move || sync_main_window_geometry(&ah_open, None));

            let ctx = ah.state::<AppCtx>();
            let ah_tick = ah.clone();
            ctx.bridge.spawn_loop(move || push_bridge(&ah_tick));
            ctx.bridge.spawn_prewarm(ctx.backup_file.clone());

            // Hilo Win32 nativo (sin PowerShell): foco de LoL, rectángulo y atajo global.
            let ah_win = ah.clone();
            let hk_lock = ctx.hotkey_sync.clone();
            let stop_w = ctx.stop_flag.clone();
            spawn_win32_watcher(hk_lock, stop_w, move |ev| {
                let ctx = ah_win.state::<AppCtx>();
                match ev {
                    Win32Event::Toggle => trigger_toggle(&ah_win, &ctx),
                    Win32Event::ToggleMove => {
                        let snap = {
                            let mut ov = ctx.overlay.lock().unwrap();
                            if !ov.in_game && !ov.hud_moving {
                                return true;
                            }
                            let on = !ov.hud_moving;
                            ov.set_hud_moving(on)
                        };
                        dispatch_overlay_sync(&ah_win, snap);
                    }
                    Win32Event::Board(held) => board_key(&ah_win, held),
                    Win32Event::LolRect(r) => {
                        let snap = {
                            let mut ov = ctx.overlay.lock().unwrap();
                            ov.board_rows = None;
                            ov.lol_rect = Some(r);
                            ov.programmatic_until = now_ms() + 350;
                            ov.snapshot(false, false)
                        };
                        dispatch_overlay_sync(&ah_win, snap);
                    }
                    Win32Event::Focus(focused) => {
                        let panel_focused = if !focused {
                            ah_win.get_webview_window("panel").and_then(|w| w.is_focused().ok()).unwrap_or(false)
                        } else {
                            false
                        };
                        let snap = {
                            let mut ov = ctx.overlay.lock().unwrap();
                            let now = now_ms();
                            if !focused {
                                // Se está abriendo o moviendo el panel: `false` pide que se vuelva a avisar enseguida.
                                if now < ov.panel_dragging_until || panel_focused {
                                    return false;
                                }
                                if ov.mode == "panel" && now.saturating_sub(ov.panel_opened_at) < 1000 {
                                    return false;
                                }
                            }
                            if ov.lol_focused == focused {
                                return true;
                            }
                            ov.lol_focused = focused;
                            if !focused {
                                if !ov.aug_preview {
                                    ov.detected_augments = None;
                                    ov.aug_miss_count = 0;
                                }
                                ov.apply_mode_state("hidden")
                            } else if ov.mode != "panel" {
                                ov.apply_mode_state("auto")
                            } else {
                                ov.programmatic_until = now_ms() + 350;
                                ov.snapshot(false, false)
                            }
                        };
                        dispatch_overlay_sync(&ah_win, snap);
                    }
                }
                true
            });

            // Carril rápido del HUD: oro, nivel y habilidades, solo mientras se ve. Se avisa si algo cambia.
            let ah_fast = ah.clone();
            tauri::async_runtime::spawn(async move {
                let mut last = String::new();
                loop {
                    let ctx = ah_fast.state::<AppCtx>();
                    if ctx.stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let mut wait = 400;
                    if is_awake("hud") {
                        if let Some(mut me) = ctx.bridge.active_player().await {
                            me["gold"] = json!(me["gold"].as_f64().unwrap_or(0.0).floor());
                            let spent: u64 = ["Q", "W", "E", "R"].iter().filter_map(|k| me["abilities"][*k].as_u64()).sum();
                            // Con un punto por gastar, el aviso debe apagarse en cuanto se sube la habilidad.
                            wait = if me["level"].as_u64().unwrap_or(0) > spent { 120 } else { 240 };
                            let text = me.to_string();
                            if text != last {
                                let _ = ah_fast.emit_str_to("hud", "fast", text.clone());
                                last = text;
                            }
                        }
                    } else {
                        last.clear();
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
                }
            });

            // Vigilante de estado de partida y aumentos (cada 1.5 s)
            let ah_poll = ah.clone();
            tauri::async_runtime::spawn(async move {
                let overlay_file = resolve_user_data_dir().join("overlay.json");
                let overlay_tmp = overlay_file.with_extension("json.tmp");
                let mut last_saved = String::new();
                let mut idle_since: Option<std::time::Instant> = None;
                let mut hud_was_ready = false;
                loop {
                    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                    let ctx = ah_poll.state::<AppCtx>();
                    if ctx.stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let saved = ctx.overlay.lock().unwrap().to_saved();
                    if let Ok(text) = serde_json::to_string(&saved) {
                        if text != last_saved && std::fs::write(&overlay_tmp, &text).is_ok() && std::fs::rename(&overlay_tmp, &overlay_file).is_ok() {
                            last_saved = text;
                        }
                    }
                    // Por si la ventana se mostró sin pasar por aquí (por ejemplo, al abrir la app por segunda vez).
                    let ah_main = ah_poll.clone();
                    let _ = ah_poll.run_on_main_thread(move || refresh_main(&ah_main));
                    let snap = ctx.bridge.snapshot();
                    let now_live = snap["live"].is_object() && !snap["demo"].as_bool().unwrap_or(false);
                    if now_live {
                        win32::set_board_key(ctx.bridge.read_lol_hud_config()["boardKey"].as_i64().unwrap_or(0x09) as i32);
                    }
                    let gm = snap["live"]["gameMode"].as_str().unwrap_or("").to_uppercase();
                    let qn = snap["lcu"]["queueName"].as_str().unwrap_or("").to_uppercase();
                    let aug_mode = now_live && (gm == "KIWI" || gm == "CHERRY" || qn.contains("CAOS") || qn.contains("ARENA"));

                    let (need_aug_champ, snap_aug_hide): (Option<(String, String, String)>, Option<overlay::OverlaySnapshot>) = {
                        let mut ov = ctx.overlay.lock().unwrap();
                        ov.is_augment_mode = aug_mode;
                        if now_live && aug_mode && ov.config.augment_overlay {
                            let me_id = snap["live"]["me"].as_str().unwrap_or("");
                            let ps = snap["live"]["players"].as_array();
                            let me_player = ps.and_then(|arr| {
                                arr.iter()
                                    .find(|p| !me_id.is_empty() && same_player(p["riotId"].as_str().unwrap_or(""), me_id))
                            });
                            if let Some(mp) = me_player {
                                let cname = mp["championName"].as_str().unwrap_or("").to_string();
                                let craw = mp["rawChampion"].as_str().unwrap_or("").to_string();
                                let raw_key = format!("{cname}:{craw}");
                                if ov.live_aug_raw.as_deref() != Some(raw_key.as_str()) {
                                    ov.live_aug_raw = Some(raw_key.clone());
                                    ov.live_augments.clear();
                                    (Some((raw_key, cname, craw)), None)
                                } else {
                                    (None, None)
                                }
                            } else {
                                (None, None)
                            }
                        } else {
                            ov.live_aug_raw = None;
                            ov.live_augments.clear();
                            if !ov.aug_preview && ov.detected_augments.is_some() {
                                ov.detected_augments = None;
                                ov.aug_miss_count = 0;
                                (None, Some(ov.snapshot(false, false)))
                            } else {
                                (None, None)
                            }
                        }
                    };
                    if let Some(s) = snap_aug_hide {
                        dispatch_overlay_sync(&ah_poll, s);
                    }

                    if let Some((raw_key, cname, craw)) = need_aug_champ {
                        let br = ctx.bridge.clone();
                        let ah_aug = ah_poll.clone();
                        tauri::async_runtime::spawn(async move {
                            // Reintenta con espera creciente: un fallo puntual de red no deja la partida sin aumentos.
                            for wait_s in [0u64, 5, 15, 45] {
                                tokio::time::sleep(std::time::Duration::from_secs(wait_s)).await;
                                let ctx = ah_aug.state::<AppCtx>();
                                if ctx.overlay.lock().unwrap().live_aug_raw.as_deref() != Some(raw_key.as_str()) {
                                    return;
                                }
                                let Some((champ, augs)) = br.get_augments_for_champion(&cname, &craw).await else { continue };
                                if augs.is_empty() {
                                    continue;
                                }
                                let mut ov = ctx.overlay.lock().unwrap();
                                if ov.live_aug_raw.as_deref() == Some(raw_key.as_str()) {
                                    ov.live_aug_champ = Some(champ);
                                    ov.live_augments = augs;
                                }
                                return;
                            }
                        });
                    }

                    let snap_game = {
                        let mut ov = ctx.overlay.lock().unwrap();
                        let live = &snap["live"];
                        let playing = now_live && live["stage"].as_str() == Some("playing");
                        let stage_changed = ov.set_stage(playing, live["gameTime"].as_f64().unwrap_or(0.0), now_ms());
                        let ready = ov.hud_ready(now_ms());
                        let hud_changed = std::mem::replace(&mut hud_was_ready, ready) != ready;
                        if now_live != ov.in_game || stage_changed || hud_changed {
                            ov.in_game = now_live;
                            if !now_live {
                                Some(ov.apply_mode_state("hidden"))
                            } else if ov.mode != "panel" {
                                Some(ov.apply_mode_state("auto"))
                            } else {
                                ov.programmatic_until = now_ms() + 350;
                                Some(ov.snapshot(false, false))
                            }
                        } else {
                            None
                        }
                    };
                    if let Some(s) = snap_game {
                        dispatch_overlay_sync(&ah_poll, s);
                    }

                    // Desde la pantalla de carga, las ventanas del overlay se crean ocultas y de una en una:
                    // cuando se pide el panel ya está listo. Al acabar la partida se cierran.
                    let phase = snap["lcu"]["phase"].as_str().unwrap_or("");
                    let open: Vec<&str> = OVERLAY_LABELS.into_iter().filter(|l| ah_poll.get_webview_window(l).is_some()).collect();
                    if now_live || matches!(phase, "GameStart" | "InProgress") {
                        idle_since = None;
                        let warm = {
                            let mut ov = ctx.overlay.lock().unwrap();
                            let label = ov.next_to_prewarm(aug_mode, |l| open.contains(&l));
                            // Colocarla no cuenta como que el usuario la haya movido.
                            label.map(|l| {
                                ov.programmatic_until = now_ms() + 1500;
                                (l, ov.snapshot(false, false))
                            })
                        };
                        if let Some((label, warm)) = warm {
                            let ah = ah_poll.clone();
                            let _ = ah_poll.run_on_main_thread(move || prewarm_overlay(&ah, &warm, label));
                        }
                    } else {
                        let busy = {
                            let ov = ctx.overlay.lock().unwrap();
                            ov.hud_preview || ov.hud_moving || ov.aug_preview || ov.mode != "hidden"
                        };
                        if busy || open.is_empty() {
                            idle_since = None;
                        } else if idle_since.get_or_insert_with(std::time::Instant::now).elapsed().as_secs() >= 20 {
                            idle_since = None;
                            drop_overlays(&ah_poll);
                        }
                    }
                }
            });

            // Mide la posición real de Q/W/E/R y del minimapa capturando solo esas dos zonas. Con todo
            // encontrado lo repasa cada 15 s por si cambia la escala en plena partida; solo acepta un
            // valor cuando dos lecturas seguidas coinciden.
            let ah_hud = ah.clone();
            std::thread::spawn(move || {
                let mut prev = (None, None);
                let mut wait_ms = 1000;
                let mut misses = 0;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(wait_ms));
                    let ctx = ah_hud.state::<AppCtx>();
                    if ctx.stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let rect = {
                        let mut ov = ctx.overlay.lock().unwrap();
                        if !ov.playing {
                            ov.hud_detected = None;
                            ov.board_rows = None;
                            prev = (None, None);
                        }
                        let wants = ov.config.show_skill_glow || ov.config.show_minimap_timers;
                        if ov.playing && ov.lol_focused && ov.config.enabled && wants && !ov.hud_moving && ov.mode != "panel" { ov.lol_rect } else { None }
                    };
                    let Some(r) = rect else {
                        wait_ms = 1000;
                        misses = 0;
                        continue;
                    };
                    let (w, h) = (r.width, r.height);
                    let grab = |zone: hud_detect::Zone| capture_pixels(r.x + zone.0, r.y + zone.1, zone.2, zone.3).map(|px| (px, zone));
                    let flip = ctx.bridge.read_lol_hud_config()["minimapFlip"].as_bool().unwrap_or(false);
                    let find_map = |flip: bool| {
                        let (px, zone) = grab(hud_detect::minimap_zone(w, h, flip))?;
                        hud_detect::detect_minimap(&hud_detect::Strip::of(&px, zone, w), h, flip)
                    };
                    let now = (
                        grab(hud_detect::skills_zone(w, h)).and_then(|(px, zone)| hud_detect::detect_skills(&hud_detect::Strip::of(&px, zone, w), h)),
                        find_map(flip).or_else(|| find_map(!flip)),
                    );
                    let same = |a: f64, b: f64| (a - b).abs() <= 1.5;
                    let skills = match (prev.0, now.0) {
                        (Some(a), Some(b)) if same_skills(&a, &b, same) => Some(b),
                        _ => None,
                    };
                    let map = match (prev.1, now.1) {
                        (Some(a), Some(b)) if same_map(&a, &b, same) => Some(b),
                        _ => None,
                    };
                    prev = now;
                    let fresh = hud_detect::to_json(skills, map, w, h);
                    let (done, first_seen) = {
                        let mut ov = ctx.overlay.lock().unwrap();
                        let was_ready = ov.hud_ready(now_ms());
                        let mut merged = ov.hud_detected.clone().filter(|d| d["aspect"] == fresh["aspect"]).unwrap_or_else(|| fresh.clone());
                        for key in ["skills", "minimap"] {
                            if fresh[key].is_object() {
                                merged[key] = fresh[key].clone();
                            }
                        }
                        let done = merged["skills"].is_object() && merged["minimap"].is_object();
                        ov.hud_detected = Some(merged);
                        let first_seen = (!was_ready && ov.hud_ready(now_ms())).then(|| ov.snapshot(false, false));
                        (done, first_seen)
                    };
                    // Primera vez que se ve la interfaz del juego: el HUD sale ya, y ya en su sitio.
                    match first_seen {
                        Some(s) => dispatch_overlay_sync(&ah_hud, s),
                        None => push_desktop(&ah_hud),
                    }
                    // Algo visible que no coincide con lo anterior: puede haber cambiado la escala y se confirma enseguida.
                    let moved = (now.0.is_some() && skills.is_none()) || (now.1.is_some() && map.is_none());
                    misses = if done || moved { 0 } else { misses + 1 };
                    wait_ms = if moved { 1000 } else if done { 15_000 } else { (1000 + misses * 250).min(4000) };
                }
            });

            // Hilo nativo de OCR WinRT para aumentos ARAM Caos / Arena. Leer la pantalla es lo más caro de la
            // app: se hace seguido con cartas a la vista y con más calma cuando llevan rato sin salir.
            let ah_ocr = ah.clone();
            std::thread::spawn(move || {
                let mut last_seen = std::time::Instant::now();
                let mut wait_ms = 650;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(wait_ms));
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
                    let Some((rect, augs, champ_opt)) = task_data else {
                        wait_ms = 650;
                        last_seen = std::time::Instant::now();
                        continue;
                    };
                    let Some(lines) = capture_and_ocr(rect) else { continue };
                    let matched = parsers::match_on_screen_augments(&lines, &augs);
                    if matched.is_some() {
                        last_seen = std::time::Instant::now();
                    }
                    wait_ms = if matched.is_some() { 400 } else if last_seen.elapsed().as_secs() < 20 { 650 } else { 1000 };
                    let snap_ocr = {
                        let mut ov = ctx.overlay.lock().unwrap();
                        if let Some(mut m) = matched {
                            ov.aug_miss_count = 0;
                            if let Some(ch) = champ_opt {
                                m["championName"] = ch["name"].clone();
                                m["championId"] = ch["id"].clone();
                            }
                            // Las mismas cartas de antes: no hay nada que recolocar.
                            let ids = |v: &Value| v["cards"].as_array().map(|c| c.iter().map(|x| x["id"].clone()).collect::<Vec<_>>());
                            if ov.detected_augments.as_ref().is_some_and(|prev| ids(prev) == ids(&m)) {
                                None
                            } else {
                                ov.detected_augments = Some(m);
                                ov.programmatic_until = now_ms() + 350;
                                Some(ov.snapshot(false, false))
                            }
                        } else if ov.detected_augments.is_some() {
                            ov.aug_miss_count = ov.aug_miss_count.saturating_add(1);
                            if ov.aug_miss_count >= 2 && !ov.aug_preview {
                                ov.detected_augments = None;
                                ov.aug_miss_count = 0;
                                ov.programmatic_until = now_ms() + 350;
                                Some(ov.snapshot(false, false))
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    };
                    if let Some(s) = snap_ocr {
                        dispatch_overlay_sync(&ah_ocr, s);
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
                        push_desktop(&ah_upd);
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(30 * 60)).await;
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error al iniciar VeyraLoL");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_how_much_the_game_covers() {
        let r = |x, y, width, height| PhysRect { x, y, width, height };
        let game = r(0, 0, 1920, 1080);
        assert_eq!(covered_share(r(300, 100, 1280, 800), game), 1.0);
        assert!(covered_share(r(-8, -8, 1936, 1096), game) > 0.97, "maximizada con bordes invisibles");
        assert_eq!(covered_share(r(1920, 0, 1280, 800), game), 0.0, "en el otro monitor");
        assert!((covered_share(r(1280, 0, 1280, 800), game) - 0.5).abs() < 1e-9);
    }
}
