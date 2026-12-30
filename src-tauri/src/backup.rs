//! Respaldo en disco de los datos del grupo, con copias anteriores por si la última se daña o se vacía.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const DAY: Duration = Duration::from_secs(24 * 3600);

fn sibling(main: &Path, suffix: &str) -> PathBuf {
    main.with_extension(format!("{suffix}.json"))
}

pub fn has_data(state: &Value) -> bool {
    ["players", "games", "tournaments"].iter().any(|k| state[k].as_array().is_some_and(|a| !a.is_empty()))
}

/// Partidas y PL propios: también merecen copia, aunque el grupo esté vacío.
fn has_history(state: &Value) -> bool {
    state["history"]["accounts"].as_object().is_some_and(|a| !a.is_empty())
}

fn has_notes(state: &Value) -> bool {
    state["notes"].as_object().is_some_and(|n| !n.is_empty())
}

fn read_valid(path: &Path) -> Option<Value> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    (v["version"].as_u64() == Some(1)).then_some(v)
}

/// Guarda el estado de forma atómica. Conserva una copia de cada uno de los dos últimos días de uso
/// y otra aparte justo antes de que un estado con datos pase a estar vacío.
pub fn save(main: &Path, text: &str, new_has_data: bool) -> std::io::Result<()> {
    if let Some(current) = read_valid(main) {
        if has_data(&current) || has_history(&current) || has_notes(&current) {
            if has_data(&current) && !new_has_data {
                let _ = std::fs::copy(main, sibling(main, "antes-de-vaciar"));
            }
            let first = sibling(main, "1");
            let fresh = std::fs::metadata(&first)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| SystemTime::now().duration_since(t).ok())
                .is_some_and(|age| age < DAY);
            if !fresh {
                let _ = std::fs::rename(&first, sibling(main, "2"));
                // Se escribe en vez de copiar para que la fecha sea la de esta copia y no la del original.
                let _ = std::fs::write(&first, current.to_string());
            }
        }
    }
    let tmp = main.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, main)
}

/// Devuelve el respaldo más reciente que se pueda leer.
pub fn load(main: &Path) -> Option<Value> {
    read_valid(main).or_else(|| read_valid(&sibling(main, "1"))).or_else(|| read_valid(&sibling(main, "2")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(names: &[&str]) -> Value {
        serde_json::json!({ "version": 1, "players": names, "games": [], "tournaments": [] })
    }

    #[test]
    fn recovers_from_damaged_file_and_keeps_data_before_emptying() {
        let dir = std::env::temp_dir().join(format!("veyra-respaldo-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let main = dir.join("app-state.json");
        let put = |s: &Value| save(&main, &s.to_string(), has_data(s)).unwrap();

        put(&state(&["a"]));
        put(&state(&["a", "b"]));
        assert_eq!(load(&main), Some(state(&["a", "b"])));

        std::fs::write(&main, "{roto").unwrap();
        assert_eq!(load(&main), Some(state(&["a"])));

        put(&state(&["c"]));
        put(&state(&[]));
        assert_eq!(read_valid(&sibling(&main, "antes-de-vaciar")), Some(state(&["c"])));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn keeps_a_copy_of_personal_history_without_group_data() {
        let dir = std::env::temp_dir().join(format!("veyra-historial-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let main = dir.join("app-state.json");
        let mut own = state(&[]);
        own["history"] = serde_json::json!({ "accounts": { "uno#las": { "matches": [] } } });
        save(&main, &own.to_string(), has_data(&own)).unwrap();
        save(&main, &state(&[]).to_string(), false).unwrap();
        assert_eq!(read_valid(&sibling(&main, "1")), Some(own));
        assert!(!sibling(&main, "antes-de-vaciar").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
