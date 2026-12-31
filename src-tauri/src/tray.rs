//! Icono y menú de la bandeja del sistema.

use crate::overlay::sync_main_window_geometry;
use crate::win32;
use serde_json::Value;
use std::sync::Mutex;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, IconMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Wry};

/// Dibujos de 96 px en fila: el cristal de la bandeja y los iconos del menú.
const GLYPHS: &[u8] = include_bytes!("../icons/tray-glyphs.png");
const CELL: u32 = 96;

/// Las partes del menú que cambian solas.
pub struct TrayMenu {
    status: MenuItem<Wry>,
    overlay: CheckMenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
    update: IconMenuItem<Wry>,
}

/// Reduce un dibujo de la fila al tamaño exacto en píxeles, promediando: Windows lo haría borroso.
fn glyph(sheet: &Image, index: u32, size: u32) -> Image<'static> {
    let src = sheet.rgba();
    let step = CELL as f64 / size as f64;
    let mut out = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        for x in 0..size {
            let (x0, y0) = (x as f64 * step, y as f64 * step);
            let (mut sum, mut alpha, mut area) = ([0.0; 3], 0.0, 0.0);
            for sy in y0 as u32..((y0 + step).ceil() as u32).min(CELL) {
                for sx in x0 as u32..((x0 + step).ceil() as u32).min(CELL) {
                    let part = |a: u32, from: f64| (a as f64 + 1.0).min(from + step) - (a as f64).max(from);
                    let w = part(sx, x0) * part(sy, y0);
                    let i = ((sy * sheet.width() + index * CELL + sx) * 4) as usize;
                    let a = src[i + 3] as f64 * w;
                    for c in 0..3 {
                        sum[c] += src[i + c] as f64 * a;
                    }
                    alpha += a;
                    area += w;
                }
            }
            out.extend(sum.map(|v| (v / alpha.max(1e-9)).round() as u8));
            out.push((alpha / area).round() as u8);
        }
    }
    Image::new_owned(out, size, size)
}

/// Crea el icono y su menú. Hay que llamarla en el hilo principal.
pub fn init(app: &AppHandle) -> tauri::Result<()> {
    win32::force_dark_menus();
    let sheet = Image::from_bytes(GLYPHS)?;
    let px = win32::small_icon_px();
    let item = |id: &str, text: &str, icon: u32| IconMenuItem::with_id(app, id, text, true, Some(glyph(&sheet, icon, px)), None::<&str>);
    let line = || PredefinedMenuItem::separator(app);

    let status = MenuItem::with_id(app, "status", "LoL cerrado", false, None::<&str>)?;
    let overlay = CheckMenuItem::with_id(app, "overlay", "Overlay en partida", true, false, None::<&str>)?;
    let autostart = CheckMenuItem::with_id(app, "autostart", "Iniciar con Windows", true, false, None::<&str>)?;
    let update = item("update", "Buscar actualizaciones", 5)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &line()?,
            &item("open", "Abrir VeyraLoL", 1)?,
            &item("vivo", "En vivo", 2)?,
            &item("builds", "Builds", 3)?,
            &item("perfil", "Mi perfil", 4)?,
            &line()?,
            &overlay,
            &autostart,
            &line()?,
            &update,
            &item("ajustes", "Ajustes", 6)?,
            &item("quit", "Salir", 7)?,
        ],
    )?;
    TrayIconBuilder::with_id("main-tray")
        .icon(glyph(&sheet, 0, px))
        .tooltip("VeyraLoL")
        .menu(&menu)
        // Clic izquierdo abre la app; el menú sale con el derecho.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| {
            // Windows marca la casilla por su cuenta: en el próximo aviso se vuelve a poner el valor real.
            *LAST_DESKTOP.lock().unwrap() = None;
            match ev.id().as_ref() {
                "open" => sync_main_window_geometry(app, None),
                route @ ("vivo" | "builds" | "perfil" | "ajustes") => sync_main_window_geometry(app, Some(route.to_string())),
                "update" => sync_main_window_geometry(app, Some("ajustes/sistema".to_string())),
                // El ajuste es de la interfaz: ella lo cambia, lo guarda y avisa de vuelta.
                "overlay" => {
                    let _ = app.emit_to("main", "tray", "overlay");
                }
                "autostart" => crate::toggle_autostart(app),
                "quit" => crate::quit(app),
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                sync_main_window_geometry(tray.app_handle(), None);
            }
        })
        .build(app)?;
    app.manage(TrayMenu { status, overlay, autostart, update });
    Ok(())
}

/// Qué está pasando, en una línea: encabeza el menú y sale al pasar el ratón por el icono.
fn status_line(bridge: &Value) -> String {
    if bridge["live"].is_object() {
        return match (bridge["demo"].as_bool(), bridge["live"]["stage"].as_str()) {
            (Some(true), _) => "Simulación en marcha",
            (_, Some("loading")) => "Cargando partida",
            _ => "En partida",
        }
        .to_string();
    }
    if bridge["champSelect"].is_object() {
        return "Selección de campeones".to_string();
    }
    match (bridge["lcu"]["connected"].as_bool(), bridge["lcu"]["me"].as_str().filter(|me| !me.is_empty())) {
        (Some(true), Some(me)) => format!("LoL abierto · {}", me.split('#').next().unwrap_or(me)),
        (Some(true), None) => "LoL abierto".to_string(),
        _ => "LoL cerrado".to_string(),
    }
}

pub fn show_bridge(app: &AppHandle, bridge: &Value) {
    static LAST: Mutex<String> = Mutex::new(String::new());
    let text = status_line(bridge);
    if std::mem::replace(&mut *LAST.lock().unwrap(), text.clone()) == text {
        return;
    }
    let ah = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(menu) = ah.try_state::<TrayMenu>() {
            let _ = menu.status.set_text(&text);
        }
        if let Some(tray) = ah.tray_by_id("main-tray") {
            let _ = tray.set_tooltip(Some(format!("VeyraLoL · {text}")));
        }
    });
}

static LAST_DESKTOP: Mutex<Option<(bool, bool, Option<String>)>> = Mutex::new(None);

pub fn show_desktop(app: &AppHandle, overlay_on: bool, autostart_on: bool, new_version: Option<String>) {
    let now = Some((overlay_on, autostart_on, new_version.clone()));
    if std::mem::replace(&mut *LAST_DESKTOP.lock().unwrap(), now.clone()) == now {
        return;
    }
    let ah = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(menu) = ah.try_state::<TrayMenu>() else { return };
        let _ = menu.overlay.set_checked(overlay_on);
        let _ = menu.autostart.set_checked(autostart_on);
        let _ = menu.update.set_text(match new_version {
            Some(v) => format!("Actualizar a la {v}"),
            None => "Buscar actualizaciones".to_string(),
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn describes_what_is_going_on() {
        assert_eq!(status_line(&json!({ "lcu": { "connected": false } })), "LoL cerrado");
        assert_eq!(status_line(&json!({ "lcu": { "connected": true, "me": "Uno#LAS" } })), "LoL abierto · Uno");
        assert_eq!(status_line(&json!({ "lcu": { "connected": true }, "champSelect": {} })), "Selección de campeones");
        assert_eq!(status_line(&json!({ "lcu": { "connected": true }, "live": {}, "champSelect": {} })), "En partida");
        assert_eq!(status_line(&json!({ "lcu": { "connected": true }, "live": { "stage": "loading" } })), "Cargando partida");
    }

    #[test]
    fn shrinks_every_glyph_without_losing_it() {
        let sheet = Image::from_bytes(GLYPHS).unwrap();
        assert_eq!((sheet.width(), sheet.height()), (CELL * 8, CELL));
        for size in [16, 20, 24, 32] {
            for i in 0..8 {
                let g = glyph(&sheet, i, size);
                assert_eq!(g.rgba().len(), (size * size * 4) as usize);
                assert!(g.rgba().chunks(4).any(|p| p[3] > 150), "dibujo {i} a {size} px");
                assert_eq!(g.rgba()[3], 0, "esquina transparente");
            }
        }
    }
}
