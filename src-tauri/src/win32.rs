use crate::parsers::OcrLine;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct PhysRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[cfg(windows)]
pub fn acquire_single_instance() -> bool {
    use windows::core::w;
    use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows::Win32::System::Threading::CreateMutexW;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW};

    // Solo en desarrollo: permite probar junto a la versión instalada sin cerrarla.
    if cfg!(debug_assertions) && std::env::var_os("VEYRALOL_DEV").is_some() {
        return true;
    }

    unsafe {
        let handle = CreateMutexW(None, true, w!("Local\\VeyraLoL_SingleInstance_v1"));
        if handle.is_err() {
            return true;
        }
        if GetLastError() == ERROR_ALREADY_EXISTS {
            if let Ok(hwnd) = FindWindowW(None, w!("VeyraLoL")) {
                if !hwnd.is_invalid() {
                    let _ = ShowWindow(hwnd, SW_SHOW);
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                    let _ = SetForegroundWindow(hwnd);
                }
            }
            return false;
        }
        true
    }
}

#[cfg(not(windows))]
pub fn acquire_single_instance() -> bool {
    true
}

pub fn hotkey_vks(hotkey: &str) -> Vec<i32> {
    match hotkey {
        "F9" => vec![0x78],
        "F8" => vec![0x77],
        "Insert" => vec![0x2d],
        "Control+Shift+Space" => vec![0x11, 0x10, 0x20],
        "Alt+Z" => vec![0x12, 0x5a],
        "Shift+Tab" => vec![0x10, 0x09],
        "Control+Shift+O" => vec![0x11, 0x10, 0x4f],
        _ => vec![],
    }
}

/// Última ventana de la partida vista en primer plano, para devolverle el foco al cerrar el panel.
static LOL_HWND: AtomicIsize = AtomicIsize::new(0);

/// Enseña u oculta una ventana sin darle el foco, para no sacar a nadie de la partida.
pub fn show_quietly(hwnd: isize, on: bool) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};
        let _ = ShowWindow(HWND(hwnd as *mut _), if on { SW_SHOWNOACTIVATE } else { SW_HIDE });
    }
    #[cfg(not(windows))]
    let _ = (hwnd, on);
}

/// Devuelve el foco a la partida. Solo funciona si lo tiene una ventana nuestra (el panel).
pub fn focus_lol() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{IsWindow, SetForegroundWindow};
        let hwnd = HWND(LOL_HWND.load(Ordering::Relaxed) as *mut _);
        if !hwnd.0.is_null() && IsWindow(hwnd).as_bool() {
            let _ = SetForegroundWindow(hwnd);
        }
    }
}

/// Teclas cada 20 ms con la partida delante, para que el panel responda al instante; fuera, con calma.
const KEYS_MS: u64 = 20;
const IDLE_MS: u64 = 120;
const FOCUS_EVERY: Duration = Duration::from_millis(100);
/// Una ventana ya identificada no se vuelve a investigar hasta pasado este tiempo.
const REIDENTIFY: Duration = Duration::from_secs(5);

/// ¿Es la ventana de la partida? ¿Es una de las nuestras sobre el juego?
#[cfg(windows)]
fn identify(hwnd: windows::Win32::Foundation::HWND) -> (bool, bool) {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowTextW, GetWindowThreadProcessId};

    let mut proc_name = String::new();
    let title = unsafe {
        let mut buf = [0u16; 256];
        let tlen = GetWindowTextW(hwnd, &mut buf);
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid > 0 {
            if let Ok(ph) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut pbuf = [0u16; 512];
                let mut plen = pbuf.len() as u32;
                if QueryFullProcessImageNameW(ph, PROCESS_NAME_WIN32, windows::core::PWSTR(pbuf.as_mut_ptr()), &mut plen).is_ok() {
                    let full = String::from_utf16_lossy(&pbuf[..plen as usize]);
                    if let Some(file) = full.rsplit('\\').next() {
                        proc_name = file.trim_end_matches(".exe").to_string();
                    }
                }
                let _ = CloseHandle(ph);
            }
        }
        String::from_utf16_lossy(&buf[..tlen.max(0) as usize])
    };
    let is_lol = proc_name.eq_ignore_ascii_case("League of Legends") || title.starts_with("League of Legends (TM) Client");
    let is_overlay = matches!(title.as_str(), "VeyraLoL · Panel" | "VeyraLoL · Marcador" | "VeyraLoL · HUD" | "VeyraLoL · Aumentos");
    (is_lol, is_overlay)
}

/// `on_event` devuelve `false` si aún no puede atender el aviso: entonces se repite en la siguiente vuelta.
#[cfg(windows)]
pub fn spawn_win32_watcher<F>(
    hotkey_lock: Arc<Mutex<(bool, String)>>,
    stop_flag: Arc<AtomicBool>,
    on_event: F,
) where
    F: Fn(Win32Event) -> bool + Send + 'static,
{
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect};

    std::thread::spawn(move || {
        let mut was_down = false;
        let mut move_down = false;
        let mut last_focus: Option<bool> = None;
        let mut last_rect: Option<PhysRect> = None;
        let mut last_check: Option<Instant> = None;
        // Ventana en primer plano ya identificada: (ventana, cuándo, es LoL, es nuestra).
        let mut known: Option<(isize, Instant, bool, bool)> = None;

        while !stop_flag.load(Ordering::Relaxed) {
            let (enabled, hk) = {
                let g = hotkey_lock.lock().unwrap();
                (g.0, g.1.clone())
            };
            let vks = if enabled { hotkey_vks(&hk) } else { vec![] };
            if !vks.is_empty() {
                let all_down = vks.iter().all(|&vk| unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 });
                if all_down && !was_down {
                    let _ = on_event(Win32Event::Toggle);
                }
                was_down = all_down;
            } else {
                was_down = false;
            }

            // Ctrl+Shift+M: mover el HUD sin salir de la partida.
            let move_now = enabled && [0x11, 0x10, 0x4d].iter().all(|&vk| unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 });
            if move_now && !move_down {
                let _ = on_event(Win32Event::ToggleMove);
            }
            move_down = move_now;

            if last_check.map_or(true, |at| at.elapsed() >= FOCUS_EVERY) {
                last_check = Some(Instant::now());
                unsafe {
                    let hwnd: HWND = GetForegroundWindow();
                    if !hwnd.0.is_null() {
                        let id = hwnd.0 as isize;
                        let cached = known.filter(|k| k.0 == id && k.1.elapsed() < REIDENTIFY);
                        let (is_lol, is_overlay) = if let Some(k) = cached {
                            (k.2, k.3)
                        } else {
                            let (is_lol, is_overlay) = identify(hwnd);
                            known = Some((id, Instant::now(), is_lol, is_overlay));
                            (is_lol, is_overlay)
                        };

                        if is_lol {
                            LOL_HWND.store(id, Ordering::Relaxed);
                            use windows::Win32::Foundation::POINT;
                            use windows::Win32::Graphics::Gdi::ClientToScreen;
                            use windows::Win32::UI::WindowsAndMessaging::GetClientRect;

                            let mut crc = RECT::default();
                            let mut pt = POINT { x: 0, y: 0 };
                            let got_client = GetClientRect(hwnd, &mut crc).is_ok()
                                && ClientToScreen(hwnd, &mut pt).as_bool()
                                && (crc.right - crc.left) >= 640
                                && (crc.bottom - crc.top) >= 400;
                            let next_opt = if got_client && pt.x > -10000 {
                                Some(PhysRect {
                                    x: pt.x,
                                    y: pt.y,
                                    width: crc.right - crc.left,
                                    height: crc.bottom - crc.top,
                                })
                            } else {
                                let mut rc = RECT::default();
                                if GetWindowRect(hwnd, &mut rc).is_ok()
                                    && (rc.right - rc.left) >= 640
                                    && (rc.bottom - rc.top) >= 400
                                    && rc.left > -10000
                                {
                                    Some(PhysRect {
                                        x: rc.left,
                                        y: rc.top,
                                        width: rc.right - rc.left,
                                        height: rc.bottom - rc.top,
                                    })
                                } else {
                                    None
                                }
                            };
                            if let Some(next_rect) = next_opt {
                                if last_rect != Some(next_rect) {
                                    last_rect = Some(next_rect);
                                    let _ = on_event(Win32Event::LolRect(next_rect));
                                }
                            }
                        }

                        if !is_overlay && last_focus != Some(is_lol) && on_event(Win32Event::Focus(is_lol)) {
                            last_focus = Some(is_lol);
                        }
                    }
                }
            }
            // `last_focus` sigue siendo LoL mientras el foco lo tiene el panel.
            std::thread::sleep(Duration::from_millis(if last_focus == Some(true) { KEYS_MS } else { IDLE_MS }));
        }
    });
}

#[cfg(not(windows))]
pub fn spawn_win32_watcher<F>(_: Arc<Mutex<(bool, String)>>, _: Arc<AtomicBool>, _: F)
where
    F: Fn(Win32Event) -> bool + Send + 'static,
{
}

pub enum Win32Event {
    Toggle,
    ToggleMove,
    Focus(bool),
    LolRect(PhysRect),
}

/// Copia una zona de la pantalla en BGRA (solo píxeles visibles, igual que una captura normal).
#[cfg(windows)]
pub fn capture_pixels(cx: i32, cy: i32, cw: i32, ch: i32) -> Option<Vec<u8>> {
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, SRCCOPY,
    };
    if cw <= 0 || ch <= 0 {
        return None;
    }
    let mut pixels = vec![0u8; (cw * ch * 4) as usize];
    unsafe {
        let hdc_screen = GetDC(None);
        let hdc_mem = CreateCompatibleDC(hdc_screen);
        let hbmp = CreateCompatibleBitmap(hdc_screen, cw, ch);
        let old = SelectObject(hdc_mem, hbmp);
        let ok = BitBlt(hdc_mem, 0, 0, cw, ch, hdc_screen, cx, cy, SRCCOPY).is_ok();

        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bmi.bmiHeader.biWidth = cw;
        bmi.bmiHeader.biHeight = -ch;
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB.0;

        if ok {
            let _ = GetDIBits(hdc_mem, hbmp, 0, ch as u32, Some(pixels.as_mut_ptr() as *mut _), &mut bmi, DIB_RGB_COLORS);
        }
        SelectObject(hdc_mem, old);
        let _ = DeleteObject(hbmp);
        let _ = DeleteDC(hdc_mem);
        ReleaseDC(None, hdc_screen);
        if !ok {
            return None;
        }
    }
    Some(pixels)
}

#[cfg(not(windows))]
pub fn capture_pixels(_: i32, _: i32, _: i32, _: i32) -> Option<Vec<u8>> {
    None
}

#[cfg(windows)]
pub fn capture_and_ocr(rect: PhysRect) -> Option<Vec<OcrLine>> {
    use windows::core::h;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Security::Cryptography::CryptographicBuffer;

    if rect.width < 640 || rect.height < 400 {
        return None;
    }
    let cx = rect.x + ((rect.width as f64) * 0.05) as i32;
    let cy = rect.y + ((rect.height as f64) * 0.16) as i32;
    let cw = ((rect.width as f64) * 0.90) as i32;
    // Cubre hasta 0.66 en Y para coincidir con el límite de `match_on_screen_augments`.
    let ch = ((rect.height as f64) * 0.50) as i32;
    if cw <= 0 || ch <= 0 {
        return None;
    }

    let pixels = capture_pixels(cx, cy, cw, ch)?;

    thread_local! {
        static OCR_ENGINE: std::cell::RefCell<Option<OcrEngine>> = const { std::cell::RefCell::new(None) };
    }
    let buf = CryptographicBuffer::CreateFromByteArray(&pixels).ok()?;
    let sb = SoftwareBitmap::CreateCopyFromBuffer(&buf, BitmapPixelFormat::Bgra8, cw, ch).ok()?;
    let res = OCR_ENGINE.with(|cell| {
        let mut slot = cell.borrow_mut();
        if slot.is_none() {
            *slot = OcrEngine::TryCreateFromUserProfileLanguages()
                .or_else(|_| Language::CreateLanguage(h!("en-US")).and_then(|l| OcrEngine::TryCreateFromLanguage(&l)))
                .ok();
        }
        slot.as_ref()?.RecognizeAsync(&sb).ok()?.get().ok()
    })?;
    let lines = res.Lines().ok()?;
    let count = lines.Size().ok()?;
    let mut out = Vec::with_capacity(count as usize);

    for i in 0..count {
        let Ok(line) = lines.GetAt(i) else { continue };
        let Ok(words) = line.Words() else { continue };
        let wcount = words.Size().unwrap_or(0);
        if wcount == 0 {
            continue;
        }
        let Ok(first) = words.GetAt(0).and_then(|w| w.BoundingRect()) else { continue };
        let Ok(last) = words.GetAt(wcount - 1).and_then(|w| w.BoundingRect()) else { continue };
        let nx = (((cx as f64) + ((first.X + last.X + last.Width) as f64) / 2.0) - (rect.x as f64)) / (rect.width as f64);
        let ny = (((cy as f64) + ((first.Y + first.Height / 2.0) as f64)) - (rect.y as f64)) / (rect.height as f64);
        let text = line.Text().map(|s| s.to_string_lossy()).unwrap_or_default();
        out.push(OcrLine { cx: nx, cy: ny, text });
    }
    Some(out)
}

#[cfg(not(windows))]
pub fn capture_and_ocr(_: PhysRect) -> Option<Vec<OcrLine>> {
    None
}
