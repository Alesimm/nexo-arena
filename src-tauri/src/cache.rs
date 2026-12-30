use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_FILES: usize = 120;
const MAX_TOTAL_BYTES: u64 = 12 * 1024 * 1024; // 12 MiB cap en disco

pub enum CacheHit {
    Fresh(Value),
    Stale(Value),
    Miss,
}

#[derive(Clone)]
pub struct DiskCache {
    dir: PathBuf,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// FNV-1a 64-bit determinista (mismo nombre de archivo entre versiones de Rust y sin crates extra).
fn key_hash(key: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in key.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}.json")
}

impl DiskCache {
    pub fn new(root: &Path) -> Self {
        let dir = root.join("cache");
        let _ = std::fs::create_dir_all(&dir);
        Self { dir }
    }

    fn path_for(&self, key: &str) -> PathBuf {
        self.dir.join(key_hash(key))
    }

    /// Lee un registro de disco evaluando frescura (`fresh_ms`), ventana SWR (`max_stale_ms`)
    /// y parche opcional (`patch`).
    pub fn get(&self, key: &str, fresh_ms: u64, max_stale_ms: u64, patch: Option<&str>) -> CacheHit {
        let path = self.path_for(key);
        let Ok(raw) = std::fs::read_to_string(&path) else {
            return CacheHit::Miss;
        };
        let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
            let _ = std::fs::remove_file(&path);
            return CacheHit::Miss;
        };
        let saved_at = parsed["savedAt"].as_u64().unwrap_or(0);
        if saved_at == 0 {
            return CacheHit::Miss;
        }
        // Invalidación automática si cambió el parche de LoL.
        if let Some(expected) = patch.filter(|p| !p.is_empty()) {
            if let Some(stored) = parsed["patch"].as_str().filter(|p| !p.is_empty()) {
                if stored != expected {
                    // El archivo se queda: es lo que se enseña, con su fecha, si la fuente no responde.
                    return CacheHit::Miss;
                }
            }
        }
        let age = now_ms().saturating_sub(saved_at);
        let data = parsed["data"].clone();
        if data.is_null() {
            return CacheHit::Miss;
        }
        if age <= fresh_ms {
            CacheHit::Fresh(data)
        } else if age <= max_stale_ms {
            CacheHit::Stale(data)
        } else {
            CacheHit::Miss
        }
    }

    /// Lo último que se guardó, sin mirar edad ni parche, y cuándo. Solo para cuando la fuente falla.
    pub fn last(&self, key: &str) -> Option<(u64, Value)> {
        let raw = std::fs::read_to_string(self.path_for(key)).ok()?;
        let mut parsed = serde_json::from_str::<Value>(&raw).ok()?;
        let saved_at = parsed["savedAt"].as_u64().filter(|t| *t > 0)?;
        let data = parsed["data"].take();
        (!data.is_null()).then_some((saved_at, data))
    }

    /// Guarda de forma atómica un JSON compacto en disco y recorta la caché si supera los límites.
    pub fn set(&self, key: &str, data: &Value, patch: Option<&str>) {
        let _ = std::fs::create_dir_all(&self.dir);
        let target = self.path_for(key);
        let tmp = self.dir.join(format!("{}.tmp", key_hash(key)));
        let envelope = json!({
            "savedAt": now_ms(),
            "patch": patch,
            "data": data,
        });
        let Ok(text) = serde_json::to_string(&envelope) else {
            return;
        };
        if std::fs::write(&tmp, text).is_ok() {
            let _ = std::fs::rename(&tmp, &target);
        }
        self.prune_if_needed();
    }

    pub fn stats(&self) -> (usize, u64) {
        let Ok(rd) = std::fs::read_dir(&self.dir) else {
            return (0, 0);
        };
        let mut count = 0usize;
        let mut total_bytes = 0u64;
        for entry in rd.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                count += 1;
                total_bytes = total_bytes.saturating_add(meta.len());
            }
        }
        (count, total_bytes)
    }

    pub fn clear(&self) -> usize {
        let Ok(rd) = std::fs::read_dir(&self.dir) else {
            return 0;
        };
        let mut removed = 0usize;
        for entry in rd.flatten() {
            let p = entry.path();
            let ext = p.extension().and_then(|e| e.to_str());
            if matches!(ext, Some("json") | Some("tmp")) && std::fs::remove_file(&p).is_ok() {
                removed += 1;
            }
        }
        removed
    }

    fn prune_if_needed(&self) {
        let Ok(rd) = std::fs::read_dir(&self.dir) else {
            return;
        };
        let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
        let mut total_bytes: u64 = 0;
        for entry in rd.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            let len = meta.len();
            let modified = meta.modified().unwrap_or(UNIX_EPOCH);
            total_bytes = total_bytes.saturating_add(len);
            entries.push((p, len, modified));
        }
        if entries.len() <= MAX_FILES && total_bytes <= MAX_TOTAL_BYTES {
            return;
        }
        // Ordena de más antiguo a más reciente y elimina hasta respetar ambos límites.
        entries.sort_by_key(|(_, _, m)| *m);
        let mut count = entries.len();
        for (path, len, _) in entries {
            if count <= MAX_FILES && total_bytes <= MAX_TOTAL_BYTES {
                break;
            }
            if std::fs::remove_file(&path).is_ok() {
                count = count.saturating_sub(1);
                total_bytes = total_bytes.saturating_sub(len);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disk_cache_fresh_stale_and_patch_invalidation() {
        let dir = std::env::temp_dir().join(format!("veyralol-cache-test-{}", now_ms()));
        let dc = DiskCache::new(&dir);
        dc.set("picks:ALL::", &json!({ "ok": true }), Some("16.24.1"));

        match dc.get("picks:ALL::", 60_000, 300_000, Some("16.24.1")) {
            CacheHit::Fresh(v) => assert_eq!(v["ok"], json!(true)),
            _ => panic!("expected Fresh hit"),
        }
        match dc.get("picks:ALL::", 0, 300_000, Some("16.24.1")) {
            CacheHit::Stale(v) => assert_eq!(v["ok"], json!(true)),
            _ => panic!("expected Stale hit"),
        }
        match dc.get("picks:ALL::", 60_000, 300_000, Some("16.25.1")) {
            CacheHit::Miss => {}
            _ => panic!("expected Miss on patch change"),
        }
        // Tras cambiar el parche deja de servirse, pero queda como respaldo con su fecha.
        let (saved_at, data) = dc.last("picks:ALL::").expect("respaldo");
        assert!(saved_at > 0);
        assert_eq!(data["ok"], json!(true));
        assert!(dc.last("no-existe").is_none());
        assert_eq!(dc.clear(), 1);

        dc.set("a", &json!({ "v": 1 }), None);
        dc.set("b", &json!({ "v": 2 }), None);
        assert_eq!(dc.stats().0, 2);
        assert_eq!(dc.clear(), 2);
        assert_eq!(dc.stats().0, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
