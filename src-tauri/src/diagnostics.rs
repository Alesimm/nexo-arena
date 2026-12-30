//! Registro local de errores e informe para copiar. Nada de esto sale del equipo por sí solo.

use regex::Regex;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_BYTES: usize = 64 * 1024;
const MAX_ENTRY: usize = 1200;

static LOG_FILE: OnceLock<PathBuf> = OnceLock::new();
static WRITING: Mutex<()> = Mutex::new(());

/// Prepara el registro y apunta en él cualquier fallo de Rust justo antes de que la app se cierre.
pub fn init(dir: &Path) {
    let _ = LOG_FILE.set(dir.join("errores.log"));
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        record("cierre", &info.to_string());
        previous(info);
    }));
}

/// Quita del texto la carpeta del usuario y los Riot ID: el informe se comparte con otras personas.
fn redact(text: &str) -> String {
    static HOME: OnceLock<Regex> = OnceLock::new();
    static RIOT_ID: OnceLock<Regex> = OnceLock::new();
    let home = HOME.get_or_init(|| Regex::new(r#"(?i)(users[\\/]+)[^\\/"']+"#).unwrap());
    let riot = RIOT_ID.get_or_init(|| Regex::new(r"[\p{L}\p{N}][\p{L}\p{N} ._]{1,15}(?:#|%23)[\p{L}\p{N}]{2,5}\b").unwrap());
    let text = home.replace_all(text, "${1}***");
    riot.replace_all(&text, "(jugador)").into_owned()
}

/// Fecha y hora UTC sin dependencias (algoritmo de días civiles de Howard Hinnant).
fn stamp(secs: u64) -> String {
    let z = (secs / 86_400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let t = secs % 86_400;
    format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} UTC", t / 3600, t / 60 % 60, t % 60)
}

/// Añade una entrada y, si el archivo crece demasiado, conserva solo las más recientes.
fn append(file: &Path, source: &str, message: &str) {
    let short: String = redact(message).replace(['\r', '\n'], " ").chars().take(MAX_ENTRY).collect();
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut text = std::fs::read_to_string(file).unwrap_or_default();
    let _ = writeln!(text, "[{}] v{} · {source}: {short}", stamp(now), env!("CARGO_PKG_VERSION"));
    if text.len() > MAX_BYTES {
        let from = text.len() - MAX_BYTES / 2;
        let cut = text.bytes().skip(from).position(|b| b == b'\n').map_or(0, |i| from + i + 1);
        text.drain(..cut);
    }
    let _ = std::fs::write(file, text);
}

pub fn record(source: &str, message: &str) {
    // `try_lock`: si el fallo ocurre mientras se escribe, esperar aquí colgaría la app.
    let Ok(_guard) = WRITING.try_lock() else { return };
    if let Some(file) = LOG_FILE.get() {
        append(file, source, message);
    }
}

/// Últimas entradas, de antigua a reciente, y cuántas hay en total.
pub fn recent(limit: usize) -> (Vec<String>, usize) {
    let text = LOG_FILE.get().and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default();
    let lines: Vec<&str> = text.lines().filter(|l| !l.is_empty()).collect();
    (lines[lines.len().saturating_sub(limit)..].iter().map(|l| l.to_string()).collect(), lines.len())
}

pub fn clear() {
    if let Some(file) = LOG_FILE.get() {
        let _ = std::fs::remove_file(file);
    }
}

/// «10.0.26300» o vacío si no se puede saber.
pub fn windows_version() -> String {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let out = std::process::Command::new("cmd.exe").args(["/D", "/C", "ver"]).creation_flags(CREATE_NO_WINDOW).output();
        let text = out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
        text.split(|c: char| !c.is_ascii_digit() && c != '.').find(|p| p.matches('.').count() >= 2).unwrap_or("").to_string()
    }
    #[cfg(not(windows))]
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_personal_data() {
        let out = redact(r"fallo en C:\Users\Persona\AppData\x.json al leer Jugador Uno#LAS");
        assert!(!out.contains("Persona") && !out.contains("Jugador Uno") && out.contains(r"\AppData\x.json"), "{out}");
        assert_eq!(redact("índice 5 fuera de rango (src\\main.rs:12)"), "índice 5 fuera de rango (src\\main.rs:12)");
    }

    #[test]
    fn formats_dates_and_reads_the_windows_version() {
        assert_eq!(stamp(0), "1970-01-01 00:00:00 UTC");
        assert_eq!(stamp(951_827_696), "2000-02-29 12:34:56 UTC");
        #[cfg(windows)]
        assert!(windows_version().starts_with("10."), "{}", windows_version());
    }

    #[test]
    fn keeps_only_the_latest_entries() {
        let file = std::env::temp_dir().join(format!("veyra-errores-{}.log", std::process::id()));
        for i in 0..200 {
            append(&file, "prueba", &format!("entrada {i} {}", "ñ".repeat(500)));
        }
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.len() <= MAX_BYTES);
        assert!(text.starts_with('[') && text.lines().last().unwrap().contains("entrada 199 "));
        let _ = std::fs::remove_file(&file);
    }
}
