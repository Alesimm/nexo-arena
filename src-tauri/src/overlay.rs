use crate::win32::{focus_lol, overlay_owner, show_quietly, PhysRect};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct OverlayConfig {
    pub enabled: bool,
    pub augment_overlay: bool,
    pub show_skill_glow: bool,
    pub show_minimap_timers: bool,
    pub show_cs_gold: bool,
    pub show_back_advice: bool,
    pub show_jungle_path: bool,
    /// Diferencia de oro en objetos sobre el marcador de LoL, mientras se mantiene su tecla.
    pub show_board_gold: bool,
    pub hotkey: String,
    pub auto_show: bool,
    pub corner: String,
    pub opacity: f64,
    pub scale: f64,
}

impl OverlayConfig {
    /// ¿Hay algo activado que se dibuje sobre la partida?
    pub fn any_hud(&self) -> bool {
        self.show_skill_glow || self.show_minimap_timers || self.show_cs_gold || self.show_back_advice || self.show_jungle_path || self.show_board_gold
    }
}

impl Default for OverlayConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            augment_overlay: false,
            show_skill_glow: true,
            show_minimap_timers: true,
            show_cs_gold: true,
            show_back_advice: true,
            show_jungle_path: true,
            show_board_gold: true,
            hotkey: "Control+Shift+Space".into(),
            auto_show: false,
            corner: "top-center".into(),
            opacity: 1.0,
            scale: 1.0,
        }
    }
}

pub struct OverlayState {
    pub mode: String,
    /// LoL ya responde, también durante la pantalla de carga: vale para preparar ventanas y abrir el panel.
    pub in_game: bool,
    /// Partida en marcha de verdad: ni pantalla de carga ni pantalla de victoria.
    pub playing: bool,
    pub playing_since: u64,
    pub game_time: f64,
    pub lol_focused: bool,
    pub lol_rect: Option<PhysRect>,
    pub close_to_tray: bool,
    pub compact_moving: bool,
    pub compact_pos: Option<(i32, i32)>,
    pub panel_pos: Option<(i32, i32)>,
    pub panel_size: Option<(u32, u32)>,
    pub panel_opened_at: u64,
    pub panel_dragging_until: u64,
    pub programmatic_until: u64,
    pub last_toggle_at: u64,
    pub is_augment_mode: bool,
    pub aug_preview: bool,
    pub hud_preview: bool,
    pub hud_moving: bool,
    /// Posición medida en pantalla de las habilidades y el minimapa de LoL.
    pub hud_detected: Option<Value>,
    /// Filas del marcador de LoL (Tab) medidas en pantalla durante esta partida.
    pub board_rows: Option<Value>,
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
            playing: false,
            playing_since: 0,
            game_time: 0.0,
            lol_focused: false,
            lol_rect: None,
            close_to_tray: true,
            compact_moving: false,
            compact_pos: None,
            panel_pos: None,
            panel_size: None,
            panel_opened_at: 0,
            panel_dragging_until: 0,
            programmatic_until: 0,
            last_toggle_at: 0,
            is_augment_mode: false,
            aug_preview: false,
            hud_preview: false,
            hud_moving: false,
            hud_detected: None,
            board_rows: None,
            detected_augments: None,
            aug_miss_count: 0,
            live_aug_raw: None,
            live_aug_champ: None,
            live_augments: vec![],
            config: OverlayConfig::default(),
        }
    }
}

/// Lo que sobrevive a un reinicio: ajustes del overlay y posiciones de sus ventanas.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SavedOverlay {
    pub compact_pos: Option<(i32, i32)>,
    pub panel_pos: Option<(i32, i32)>,
    pub panel_size: Option<(u32, u32)>,
    pub config: Option<OverlayConfig>,
}

impl OverlayState {
    pub fn to_saved(&self) -> SavedOverlay {
        SavedOverlay { compact_pos: self.compact_pos, panel_pos: self.panel_pos, panel_size: self.panel_size, config: Some(self.config.clone()) }
    }

    pub fn restore(&mut self, saved: SavedOverlay) {
        self.compact_pos = saved.compact_pos;
        self.panel_pos = saved.panel_pos;
        self.panel_size = saved.panel_size;
        if let Some(mut config) = saved.config {
            config.opacity = 1.0;
            self.config = config;
        }
    }
}

/// Instantánea inmutable para aplicar cambios de ventanas Tauri en el hilo principal
/// SIN sostener jamás ningún `Mutex` (elimina deadlocks AB-BA y reentrantes en Windows).
#[derive(Clone)]
pub struct OverlaySnapshot {
    pub mode: String,
    pub playing: bool,
    pub hud_ready: bool,
    pub lol_focused: bool,
    pub lol_rect: Option<PhysRect>,
    pub compact_moving: bool,
    pub compact_pos: Option<(i32, i32)>,
    pub panel_pos: Option<(i32, i32)>,
    pub panel_size: Option<(u32, u32)>,
    pub hud_preview: bool,
    pub hud_moving: bool,
    pub aug_preview: bool,
    pub aug_avg_cy: Option<f64>,
    pub focus_panel: bool,
    pub focus_compact: bool,
    pub config: OverlayConfig,
}

impl OverlaySnapshot {
    /// ¿Debe verse el HUD ahora mismo?
    fn wants_hud(&self) -> bool {
        self.hud_preview || self.hud_moving || (self.config.enabled && self.config.any_hud() && self.hud_ready && self.lol_focused)
    }

    /// El marcador se mantiene a la vista toda la partida si el usuario lo ha activado.
    fn keeps_compact(&self) -> bool {
        self.config.enabled && self.config.auto_show && self.playing && self.lol_focused
    }
}

/// Si no se consigue medir la interfaz de LoL, el HUD sale igualmente, en su posición calculada, pasado este tiempo.
const HUD_UNMEASURED_AFTER_MS: u64 = 12_000;
const HUD_UNMEASURED_AFTER_GAME_S: f64 = 15.0;

impl OverlayState {
    /// Apunta en qué fase está la partida. Devuelve `true` si empieza o deja de jugarse.
    pub fn set_stage(&mut self, playing: bool, game_time: f64, now: u64) -> bool {
        self.game_time = game_time;
        if self.playing == playing {
            return false;
        }
        self.playing = playing;
        self.playing_since = if playing { now } else { 0 };
        true
    }

    /// ¿Se puede dibujar sobre el marcador de LoL ahora mismo?
    pub fn wants_board(&self) -> bool {
        self.playing && self.lol_focused && self.config.enabled && self.config.show_board_gold && self.mode != "panel" && !self.hud_moving
    }

    /// ¿Está ya en pantalla la interfaz de LoL? Las habilidades y el minimapa se colocan sobre ella: además de
    /// que la partida haya empezado, se espera a haberla visto (en la carga y al reconectar no existe).
    pub fn hud_ready(&self, now: u64) -> bool {
        let anchored = self.config.show_skill_glow || self.config.show_minimap_timers;
        let seen = self.hud_detected.as_ref().is_some_and(|d| d["skills"].is_object() || d["minimap"].is_object());
        let waited = self.game_time >= HUD_UNMEASURED_AFTER_GAME_S && now.saturating_sub(self.playing_since) >= HUD_UNMEASURED_AFTER_MS;
        self.playing && (!anchored || seen || waited)
    }

    /// Siguiente ventana que conviene dejar preparada, o ninguna si ya están todas.
    pub fn next_to_prewarm(&self, augments: bool, exists: impl Fn(&str) -> bool) -> Option<&'static str> {
        let c = &self.config;
        let wanted = [("hud", c.any_hud()), ("panel", true), ("augments", augments && c.augment_overlay)];
        wanted.into_iter().find(|(label, want)| c.enabled && *want && !exists(label)).map(|(label, _)| label)
    }

    /// Calcula el modo efectivo y devuelve una instantánea lista para despachar al hilo UI.
    pub fn apply_mode_state(&mut self, req_mode: &str) -> OverlaySnapshot {
        let mut next = if req_mode == "auto" {
            if self.config.auto_show && self.playing && self.lol_focused {
                "compact"
            } else {
                "hidden"
            }
        } else {
            req_mode
        };
        if !self.config.enabled {
            next = "hidden";
        }
        let prev_mode = self.mode.clone();
        if next != "compact" {
            self.compact_moving = false;
        }
        self.mode = next.to_string();
        let focus_panel = next == "panel" && prev_mode != "panel";
        if focus_panel {
            self.panel_opened_at = now_ms();
        }
        self.programmatic_until = now_ms() + 350;
        self.snapshot(focus_panel, false)
    }

    /// Activa o termina la edición de posiciones. Al terminar no deja la vista previa colgada.
    pub fn set_hud_moving(&mut self, on: bool) -> OverlaySnapshot {
        self.hud_moving = on;
        self.hud_preview = false;
        self.programmatic_until = now_ms() + 350;
        if on && self.mode == "panel" {
            return self.apply_mode_state("auto");
        }
        self.snapshot(false, false)
    }

    pub fn snapshot(&self, focus_panel: bool, focus_compact: bool) -> OverlaySnapshot {
        OverlaySnapshot {
            mode: self.mode.clone(),
            playing: self.playing,
            hud_ready: self.hud_ready(now_ms()),
            lol_focused: self.lol_focused,
            lol_rect: self.lol_rect,
            compact_moving: self.compact_moving,
            compact_pos: self.compact_pos,
            panel_pos: self.panel_pos,
            panel_size: self.panel_size,
            hud_preview: self.hud_preview,
            hud_moving: self.hud_moving,
            aug_preview: self.aug_preview,
            aug_avg_cy: self
                .detected_augments
                .as_ref()
                .map(|p| p["avgCy"].as_f64().unwrap_or(0.41)),
            focus_panel,
            focus_compact,
            config: self.config.clone(),
        }
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn route_window(w: &WebviewWindow, hash: &str) {
    let js = format!(
        "if (location.hash !== {h}) location.hash = {h};",
        h = serde_json::to_string(hash).unwrap_or_else(|_| "\"#/\"".into())
    );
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

fn overlay_bounds_phys(app: &AppHandle, lol_rect: Option<PhysRect>) -> (i32, i32, i32, i32, f64) {
    if let Some(r) = lol_rect {
        if r.width >= 640 && r.height >= 400 {
            let scale = monitor_for_phys_point(app, r.x + r.width / 2, r.y + r.height / 2)
                .map(|m| m.scale_factor())
                .unwrap_or(1.0);
            return (r.x, r.y, r.width, r.height, scale);
        }
    }
    if let Ok(Some(mon)) = app.primary_monitor() {
        let scale = mon.scale_factor();
        let p = mon.position();
        let s = mon.size();
        return (p.x, p.y, s.width as i32, s.height as i32, scale);
    }
    (0, 0, 1920, 1080, 1.0)
}

fn ensure_overlay_window(
    app: &AppHandle,
    label: &str,
    title: &str,
    hash: &str,
    focusable: bool,
    resizable: bool,
    w: f64,
    h: f64,
) -> Option<WebviewWindow> {
    if let Some(win) = app.get_webview_window(label) {
        return Some(win);
    }
    let url = WebviewUrl::App("index.html".into());
    let init_js = format!(
        "location.hash = {};",
        serde_json::to_string(hash).unwrap_or_else(|_| "\"#/\"".into())
    );
    let mut b = WebviewWindowBuilder::new(app, label, url)
        .initialization_script(&init_js)
        .title(title)
        .inner_size(w, h)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        // Con dueño, Windows no la enseña en Alt+Tab ni en la barra de tareas.
        .skip_taskbar(true)
        .shadow(false)
        .visible(false)
        .focusable(focusable)
        .resizable(resizable);
    if label == "panel" {
        b = b.min_inner_size(560.0, 400.0);
    }
    #[cfg(windows)]
    if let (Some(owner), Some(Ok(mut hwnd))) = (overlay_owner(), app.get_webview_window("main").map(|m| m.hwnd())) {
        // Mismo tipo que usa Tauri para sus ventanas, con el identificador de la dueña.
        hwnd.0 = owner as *mut _;
        b = b.owner_raw(hwnd);
    }
    let win = b.build().ok()?;
    #[cfg(windows)]
    if let Ok(h) = win.hwnd() {
        crate::win32::hide_from_task_switcher(h.0 as isize);
    }
    set_crisp_icons(&win);
    Some(win)
}

pub const OVERLAY_LABELS: [&str; 4] = ["hud", "panel", "compact", "augments"];

/// Ventanas que merece la pena dibujar. La interfaz lo recibe en el estado de escritorio y, dormida, no
/// repinta ni anima. No se apaga WebView2 en cada cambio: hacerlo bloquea el hilo principal y, si se
/// abre y se cierra deprisa, la ventana puede quedarse sin pintar.
static AWAKE: Mutex<BTreeMap<&'static str, bool>> = Mutex::new(BTreeMap::new());

pub fn is_awake(label: &str) -> bool {
    AWAKE.lock().unwrap().get(label).copied().unwrap_or(false)
}

/// Devuelve `true` si ha cambiado.
pub fn set_awake(label: &'static str, on: bool) -> bool {
    AWAKE.lock().unwrap().insert(label, on) != Some(on)
}

pub fn awake_windows() -> BTreeMap<&'static str, bool> {
    AWAKE.lock().unwrap().clone()
}

/// Pide a WebView2 que suelte la memoria que no necesita mientras la ventana no se ve.
pub fn set_low_memory(w: &WebviewWindow, low: bool) {
    #[cfg(windows)]
    let _ = w.with_webview(move |view| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL};
        use windows_core::Interface;
        if let Ok(core) = view.controller().CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_19>()) {
            let _ = core.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL(low as i32));
        }
    });
    #[cfg(not(windows))]
    let _ = (w, low);
}

pub fn hide_window(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.hide();
    }
}

/// Cambia con cada apertura o cierre del panel: un cierre pendiente se anula si se vuelve a abrir.
static PANEL_TURN: AtomicU64 = AtomicU64::new(0);
static PANEL_LEAVING: AtomicBool = AtomicBool::new(false);
/// Lo que dura la animación de salida (`usePanelMotion`), más un fotograma.
const PANEL_EXIT_MS: u64 = 140;

/// Cierra el panel con su animación. El juego recupera el foco y el ratón desde el primer momento.
fn leave_panel(app: &AppHandle) {
    let Some(w) = app.get_webview_window("panel") else { return };
    if !w.is_visible().unwrap_or(false) || PANEL_LEAVING.swap(true, Ordering::Relaxed) {
        return;
    }
    let turn = PANEL_TURN.fetch_add(1, Ordering::Relaxed) + 1;
    let _ = w.set_ignore_cursor_events(true);
    if w.is_focused().unwrap_or(false) {
        focus_lol();
    }
    let ah = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(PANEL_EXIT_MS)).await;
        let main = ah.clone();
        let _ = ah.run_on_main_thread(move || {
            if PANEL_TURN.load(Ordering::Relaxed) == turn {
                hide_window(&main, "panel");
                PANEL_LEAVING.store(false, Ordering::Relaxed);
            }
        });
    });
}

/// Coloca la ventana solo si ha cambiado de sitio o de tamaño: cada cambio obliga a maquetar de nuevo.
fn place(w: &WebviewWindow, x: i32, y: i32, width: i32, height: i32) {
    let size = PhysicalSize { width: width.max(1) as u32, height: height.max(1) as u32 };
    if w.inner_size().ok() != Some(size) {
        let _ = w.set_size(Size::Physical(size));
    }
    let pos = PhysicalPosition { x, y };
    if w.outer_position().ok() != Some(pos) {
        let _ = w.set_position(Position::Physical(pos));
    }
}

/// La primera vez que se muestra una ventana, Windows tarda medio segundo en preparar su superficie. Se
/// adelanta a la pantalla de carga: el panel pasa un instante transparente, sin foco y sin tocar el ratón.
fn warm_panel_surface(app: &AppHandle) {
    let ah = app.clone();
    tauri::async_runtime::spawn(async move {
        for (wait, on) in [(2500, true), (700, false)] {
            tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
            let main = ah.clone();
            let _ = ah.run_on_main_thread(move || {
                // Si entretanto se ha abierto de verdad, no se toca.
                let Some(w) = main.get_webview_window("panel").filter(|_| !is_awake("panel")) else { return };
                if on {
                    let _ = w.set_ignore_cursor_events(true);
                }
                #[cfg(windows)]
                if let Ok(h) = w.hwnd() {
                    show_quietly(h.0 as isize, on);
                }
            });
        }
    });
}

/// Crea una ventana del overlay oculta: carga y se dibuja sin verse, y abrirla después es inmediato.
pub fn prewarm_overlay(app: &AppHandle, snap: &OverlaySnapshot, label: &str) {
    if app.get_webview_window(label).is_some() {
        return;
    }
    let (bx, by, bw, bh, sf) = overlay_bounds_phys(app, snap.lol_rect);
    let (lw, lh) = (bw as f64 / sf, bh as f64 / sf);
    match label {
        "hud" => {
            if let Some(w) = ensure_overlay_window(app, "hud", "VeyraLoL · HUD", "#/overlay/hud", false, false, lw, lh) {
                place(&w, bx, by, bw, bh);
            }
        }
        "panel" => {
            if place_panel_snap(app, snap).is_some() {
                warm_panel_surface(app);
            }
        }
        "augments" => {
            let _ = ensure_overlay_window(app, "augments", "VeyraLoL · Aumentos", "#/overlay/augments", false, false, lw, 86.0);
        }
        _ => {}
    }
}

/// Cierra las ventanas del overlay para devolver su memoria. Se vuelven a crear en la próxima partida.
pub fn drop_overlays(app: &AppHandle) {
    let ah = app.clone();
    let _ = app.run_on_main_thread(move || {
        for label in OVERLAY_LABELS {
            if let Some(w) = ah.get_webview_window(label) {
                let _ = w.destroy();
            }
            set_awake(label, false);
        }
    });
}

fn place_compact_snap(app: &AppHandle, snap: &OverlaySnapshot) -> Option<WebviewWindow> {
    let w = ensure_overlay_window(
        app,
        "compact",
        "VeyraLoL · Marcador",
        "#/overlay/compact",
        false,
        false,
        680.0,
        54.0,
    )?;
    let (bx, by, bw, bh, sf) = overlay_bounds_phys(app, snap.lol_rect);
    let cw = (bw - (20.0 * sf).round() as i32)
        .min((680.0 * snap.config.scale * sf).round() as i32)
        .max(200);
    let ch = ((if snap.compact_moving { 68.0 } else { 54.0 }) * snap.config.scale * sf).round() as i32;
    let margin = (10.0 * sf).round() as i32;
    let def_left = if snap.config.corner.ends_with("left") {
        bx + margin
    } else if snap.config.corner.ends_with("right") {
        bx + bw - cw - margin
    } else {
        bx + (bw - cw) / 2
    };
    let def_top = if snap.config.corner.starts_with("top") {
        by + margin
    } else {
        by + bh - ch - margin
    };
    let (left, top) = if let Some((cx, cy)) = snap.compact_pos {
        (
            ((cx as f64 * sf).round() as i32).clamp(bx, (bx + bw - cw).max(bx)),
            ((cy as f64 * sf).round() as i32).clamp(by, (by + bh - ch).max(by)),
        )
    } else {
        (def_left, def_top)
    };
    place(&w, left, top, cw, ch);
    Some(w)
}

fn place_panel_snap(app: &AppHandle, snap: &OverlaySnapshot) -> Option<WebviewWindow> {
    let w = ensure_overlay_window(
        app,
        "panel",
        "VeyraLoL · Panel",
        "#/overlay/panel",
        true,
        true,
        1060.0,
        690.0,
    )?;
    let (bx, by, bw, bh, sf) = overlay_bounds_phys(app, snap.lol_rect);
    let min_w = (560.0 * sf).round() as i32;
    let min_h = (400.0 * sf).round() as i32;
    let pad = (24.0 * sf).round() as i32;
    let pw = snap
        .panel_size
        .map(|s| ((s.0 as f64 * sf).round() as i32).clamp(min_w.min(bw - pad), (bw - pad).max(min_w)))
        .unwrap_or_else(|| (bw - (32.0 * sf).round() as i32).min((1440.0 * snap.config.scale * sf).round() as i32));
    let ph = snap
        .panel_size
        .map(|s| ((s.1 as f64 * sf).round() as i32).clamp(min_h.min(bh - pad), (bh - pad).max(min_h)))
        .unwrap_or_else(|| (bh - (32.0 * sf).round() as i32).min((860.0 * snap.config.scale * sf).round() as i32));
    let def_left = bx + (bw - pw) / 2;
    let def_top = by + (bh - ph) / 2;
    let (left, top) = if let Some((px, py)) = snap.panel_pos {
        (
            ((px as f64 * sf).round() as i32).clamp(bx, (bx + bw - pw).max(bx)),
            ((py as f64 * sf).round() as i32).clamp(by, (by + bh - ph).max(by)),
        )
    } else {
        (def_left, def_top)
    };
    place(&w, left, top, pw, ph);
    Some(w)
}

/// Aplica el estado completo de overlays. DEBE llamarse exclusivamente en el hilo principal UI
/// y SIN sostener ningún `Mutex` para evitar deadlocks en Windows WebView2.
fn apply_overlay_snapshot(app: &AppHandle, snap: OverlaySnapshot) {
    // 1. Panel & Marcador compacto
    if snap.mode != "panel" {
        leave_panel(app);
    }
    let keep_compact = snap.keeps_compact();
    if snap.mode == "hidden" || (snap.mode != "compact" && !keep_compact) {
        hide_window(app, "compact");
    }

    if snap.mode == "panel" {
        if let Some(w) = place_panel_snap(app, &snap) {
            let _ = w.set_always_on_top(true);
            let _ = w.set_ignore_cursor_events(false);
            route_window(&w, "#/overlay/panel");
            PANEL_TURN.fetch_add(1, Ordering::Relaxed);
            PANEL_LEAVING.store(false, Ordering::Relaxed);
            let _ = w.show();
            if snap.focus_panel {
                let _ = w.set_focus();
            }
        }
    } else if snap.mode == "compact" || keep_compact {
        if let Some(w) = place_compact_snap(app, &snap) {
            let _ = w.set_always_on_top(true);
            let _ = w.set_ignore_cursor_events(!snap.compact_moving);
            route_window(
                &w,
                if snap.compact_moving {
                    "#/overlay/compact-move"
                } else {
                    "#/overlay/compact"
                },
            );
            let _ = w.show();
        }
    }

    // 2. HUD click-through (Q/W/E/R + minimapa)
    let want_hud = snap.wants_hud();
    if !want_hud {
        hide_window(app, "hud");
    } else {
        let (bx, by, bw, bh, sf) = overlay_bounds_phys(app, snap.lol_rect);
        if let Some(w) = ensure_overlay_window(
            app,
            "hud",
            "VeyraLoL · HUD",
            "#/overlay/hud",
            false,
            false,
            (bw as f64) / sf,
            (bh as f64) / sf,
        ) {
            let _ = w.set_always_on_top(true);
            let _ = w.set_ignore_cursor_events(!snap.hud_moving);
            place(&w, bx, by, bw, bh);
            route_window(&w, "#/overlay/hud");
            let _ = w.show();
        }
    }

    // 3. Aumentos OCR
    if let Some(avg_cy) = snap.aug_avg_cy {
        let (bx, by, bw, bh, sf) = overlay_bounds_phys(app, snap.lol_rect);
        let ah = (86.0 * snap.config.scale * sf).round() as i32;
        let ratio_y = if snap.aug_preview {
            0.68
        } else {
            (avg_cy + 0.25).clamp(0.55, 0.86)
        };
        let top = by + ((bh as f64) * ratio_y).round() as i32 - ah / 2;
        if let Some(w) = ensure_overlay_window(
            app,
            "augments",
            "VeyraLoL · Aumentos",
            "#/overlay/augments",
            false,
            false,
            (bw as f64) / sf,
            (ah as f64) / sf,
        ) {
            let _ = w.set_always_on_top(true);
            let _ = w.set_ignore_cursor_events(true);
            place(&w, bx, top, bw, ah);
            route_window(&w, "#/overlay/augments");
            let _ = w.show();
        }
    } else {
        hide_window(app, "augments");
    }
}

/// Despacha de forma segura (no bloqueante) la sincronización de overlays al hilo principal UI.
pub fn dispatch_overlay_sync(app: &AppHandle, snap: OverlaySnapshot) {
    let ah = app.clone();
    let _ = app.run_on_main_thread(move || {
        // Primero se avisa a la interfaz: mientras Windows muestra la ventana, ella ya va dibujando.
        set_awake("panel", snap.mode == "panel");
        set_awake("compact", snap.mode == "compact" || snap.keeps_compact());
        set_awake("hud", snap.wants_hud());
        set_awake("augments", snap.aug_avg_cy.is_some());
        crate::push_desktop(&ah);
        apply_overlay_snapshot(&ah, snap);
        crate::refresh_main(&ah);
    });
}

/// Restaura y enfoca la ventana principal de forma segura en el hilo principal UI.
pub fn sync_main_window_geometry(app: &AppHandle, route: Option<String>) {
    let ah = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = ah.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
            crate::refresh_main(&ah);
            if let Some(r) = route {
                route_window(&w, &format!("#/{r}"));
            }
        }
    });
}

/// Tamaño con el que se abre la app: amplio para que con la escala al 80 % quepa todo holgado y ordenado,
/// dejando margen limpio alrededor. En pantallas pequeñas ocupa casi todo el escritorio.
fn main_window_size(work_w: f64, work_h: f64) -> (f64, f64) {
    let w = (work_w * 0.92).clamp(1320.0, 1960.0).min(work_w - 24.0).max(960.0);
    let h = (work_h * 0.93).clamp(780.0, 1240.0).min(work_h - 24.0).max(620.0);
    (w.round(), h.round())
}

pub fn init_main_window(app: &AppHandle, init_zoom: f64) -> Option<WebviewWindow> {
    let start_minimized = std::env::args().any(|a| a == "--minimized");
    let (init_w, init_h) = match app.primary_monitor() {
        Ok(Some(mon)) => {
            let sf = mon.scale_factor();
            let wa = mon.work_area();
            main_window_size(wa.size.width as f64 / sf, wa.size.height as f64 / sf)
        }
        _ => (1440.0, 900.0),
    };
    let bg = tauri::window::Color(12, 13, 15, 255);
    let b = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("VeyraLoL")
        .inner_size(init_w, init_h)
        .min_inner_size(960.0, 620.0)
        .decorations(false)
        .background_color(bg)
        .center()
        .visible(!start_minimized);
    let win = b.build().ok()?;
    let _ = win.set_zoom(init_zoom.clamp(0.8, 1.25));
    set_crisp_icons(&win);
    Some(win)
}

/// Cada sitio donde Windows enseña el icono (título, barra, Alt+Tab) recibe el dibujo hecho a su tamaño.
fn set_crisp_icons(w: &WebviewWindow) {
    #[cfg(windows)]
    if let Ok(h) = w.hwnd() {
        crate::win32::set_window_icons(h.0 as isize);
    }
    #[cfg(not(windows))]
    let _ = w;
}

pub fn phys_pos_to_logical(app: &AppHandle, pos: PhysicalPosition<i32>) -> (i32, i32) {
    let sf = monitor_for_phys_point(app, pos.x, pos.y)
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    (((pos.x as f64) / sf).round() as i32, ((pos.y as f64) / sf).round() as i32)
}

pub fn phys_size_to_logical(_app: &AppHandle, win: &tauri::Window, size: PhysicalSize<u32>) -> (u32, u32) {
    let sf = win.scale_factor().unwrap_or(1.0);
    (((size.width as f64) / sf).round() as u32, ((size.height as f64) / sf).round() as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn main_window_fits_common_screens() {
        assert_eq!(main_window_size(1920.0, 1040.0), (1766.0, 967.0), "1080p");
        assert_eq!(main_window_size(2560.0, 1400.0), (1960.0, 1240.0), "1440p");
        assert_eq!(main_window_size(1536.0, 824.0), (1413.0, 780.0), "1080p al 125 %");
        assert_eq!(main_window_size(1366.0, 728.0), (1320.0, 704.0), "portátil pequeño");
        assert_eq!(main_window_size(900.0, 500.0), (960.0, 620.0), "nunca por debajo del mínimo");
    }

    #[test]
    fn hud_waits_for_the_game_interface() {
        let mut ov = OverlayState::default();
        ov.config.enabled = true;
        ov.config.auto_show = true;
        ov.lol_focused = true;
        ov.in_game = true;
        assert!(!ov.set_stage(false, 0.0, 1_000));
        let snap = ov.snapshot(false, false);
        assert!(!snap.wants_hud() && !snap.keeps_compact(), "pantalla de carga");

        assert!(ov.set_stage(true, 1.0, 100_000));
        assert!(!ov.hud_ready(101_000), "aún no se ha visto la interfaz");
        assert!(ov.snapshot(false, false).keeps_compact(), "el marcador no depende de ella");
        ov.hud_detected = Some(serde_json::json!({ "skills": null, "minimap": { "size": 0.2 } }));
        assert!(ov.hud_ready(101_000));

        // Sin poder medirla, sale pasado un tiempo; al reconectar el reloj ya va alto y manda la espera.
        ov.hud_detected = Some(serde_json::json!({ "skills": null, "minimap": null }));
        ov.game_time = 900.0;
        assert!(!ov.hud_ready(105_000));
        assert!(ov.hud_ready(112_000));

        ov.config.show_skill_glow = false;
        ov.config.show_minimap_timers = false;
        assert!(ov.hud_ready(100_001), "lo demás no se apoya en la interfaz");
        assert!(ov.set_stage(false, 1800.0, 200_000));
        assert!(!ov.hud_ready(300_000), "partida terminada");
    }

    #[test]
    fn prewarms_only_what_the_match_needs() {
        let mut ov = OverlayState::default();
        assert_eq!(ov.next_to_prewarm(true, |_| false), None, "overlay desactivado");
        ov.config.enabled = true;
        assert_eq!(ov.next_to_prewarm(true, |l| l != "augments"), None, "notas de aumentos apagadas por defecto");
        ov.config.augment_overlay = true;
        assert_eq!(ov.next_to_prewarm(true, |_| false), Some("hud"));
        assert_eq!(ov.next_to_prewarm(true, |l| l == "hud"), Some("panel"));
        assert_eq!(ov.next_to_prewarm(true, |l| l != "augments"), Some("augments"));
        assert_eq!(ov.next_to_prewarm(false, |l| l != "augments"), None, "modo sin aumentos");
        ov.config.show_skill_glow = false;
        ov.config.show_minimap_timers = false;
        ov.config.show_cs_gold = false;
        ov.config.show_back_advice = false;
        ov.config.show_jungle_path = false;
        ov.config.show_board_gold = false;
        assert_eq!(ov.next_to_prewarm(true, |_| false), Some("panel"), "HUD sin nada que enseñar");
    }
}
