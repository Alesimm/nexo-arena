use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;

pub const GITHUB_REPO: &str = "Alesimm/nexo-arena";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    pub status: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_name: Option<String>,
    pub release_notes: Option<String>,
    pub release_url: Option<String>,
    pub published_at: Option<String>,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: u64,
    /// SHA-256 publicado por GitHub para el instalador (hexadecimal en minúsculas).
    pub asset_sha256: Option<String>,
    pub download_progress: u8,
    pub downloaded_path: Option<String>,
    pub checked_at: Option<u64>,
    pub message: Option<String>,
    pub error: Option<String>,
    pub dismissed_version: Option<String>,
    pub auto_check: bool,
}

impl UpdateState {
    pub fn new(current_version: String) -> Self {
        Self {
            status: "idle".to_string(),
            current_version,
            latest_version: None,
            release_name: None,
            release_notes: None,
            release_url: None,
            published_at: None,
            asset_name: None,
            asset_url: None,
            asset_size: 0,
            asset_sha256: None,
            download_progress: 0,
            downloaded_path: None,
            checked_at: None,
            message: None,
            error: None,
            dismissed_version: None,
            auto_check: true,
        }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn compare_versions(a: &str, b: &str) -> i32 {
    let parse = |s: &str| -> Vec<u64> {
        s.trim()
            .trim_start_matches(['v', 'V'])
            .split('-')
            .next()
            .unwrap_or("")
            .split('.')
            .map(|p| p.parse::<u64>().unwrap_or(0))
            .collect()
    };
    let pa = parse(a);
    let pb = parse(b);
    let n = pa.len().max(pb.len());
    for i in 0..n {
        let va = *pa.get(i).unwrap_or(&0);
        let vb = *pb.get(i).unwrap_or(&0);
        if va > vb {
            return 1;
        }
        if va < vb {
            return -1;
        }
    }
    0
}

fn allowed_update_url(raw: &str) -> bool {
    if let Ok(u) = url::Url::parse(raw) {
        if u.scheme() != "https" {
            return false;
        }
        if let Some(h) = u.host_str() {
            return matches!(
                h,
                "github.com" | "objects.githubusercontent.com" | "github-releases.githubusercontent.com" | "release-assets.githubusercontent.com"
            );
        }
    }
    false
}

fn parse_sha256_digest(raw: &str) -> Option<String> {
    let hex = raw.strip_prefix("sha256:")?.trim().to_lowercase();
    (hex.len() == 64 && hex.chars().all(|c| c.is_ascii_hexdigit())).then_some(hex)
}

fn build_download_client(cur_ver: &str) -> reqwest::Client {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Demasiadas redirecciones al descargar la actualización.");
        }
        if allowed_update_url(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.error("Redirección de descarga bloqueada por seguridad.")
        }
    });
    reqwest::Client::builder()
        .redirect(policy)
        .connect_timeout(std::time::Duration::from_secs(15))
        .timeout(std::time::Duration::from_secs(300))
        .user_agent(format!("VeyraLoL/{cur_ver}"))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

fn is_nsis_installer_path(path: &str) -> bool {
    let file = std::path::Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    file.ends_with("-setup.exe") || (file.ends_with(".exe") && file.contains("setup"))
}

pub async fn check_for_updates(state_lock: Arc<Mutex<UpdateState>>, client: reqwest::Client, manual: bool) -> UpdateState {
    let cur_ver = {
        let mut s = state_lock.lock().unwrap();
        if s.status == "checking" || s.status == "downloading" {
            return s.clone();
        }
        if !manual && s.status == "ready" && s.downloaded_path.as_deref().map(|p| std::path::Path::new(p).exists()).unwrap_or(false) {
            return s.clone();
        }
        s.status = "checking".to_string();
        s.error = None;
        s.message = None;
        s.current_version.clone()
    };

    let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", format!("VeyraLoL/{cur_ver}"))
        .timeout(std::time::Duration::from_secs(12))
        .send()
        .await;

    let now = now_ms();
    match resp {
        Ok(r) if r.status().as_u16() == 404 => {
            let mut s = state_lock.lock().unwrap();
            s.status = "up-to-date".to_string();
            s.latest_version = Some(cur_ver.clone());
            s.checked_at = Some(now);
            s.message = Some("No hay releases públicos en GitHub aún.".to_string());
            s.error = None;
            s.clone()
        }
        Ok(r) if r.status().is_success() => match r.json::<serde_json::Value>().await {
            Ok(data) => {
                let raw_tag = data["tag_name"].as_str().or_else(|| data["name"].as_str()).unwrap_or("").trim();
                let latest = raw_tag.trim_start_matches(['v', 'V']).to_string();
                let assets = data["assets"].as_array().cloned().unwrap_or_default();
                let exe_asset = assets
                    .iter()
                    .find(|a| a["name"].as_str().map(|n| n.ends_with("-setup.exe")).unwrap_or(false))
                    .or_else(|| assets.iter().find(|a| a["name"].as_str().map(|n| n.ends_with(".exe")).unwrap_or(false)));

                let is_newer = !latest.is_empty() && compare_versions(&latest, &cur_ver) > 0;
                let mut s = state_lock.lock().unwrap();
                let keep_dismissed = !manual && s.dismissed_version.as_deref() == Some(latest.as_str());
                s.status = if is_newer { "available" } else { "up-to-date" }.to_string();
                s.latest_version = Some(if latest.is_empty() { cur_ver.clone() } else { latest.clone() });
                s.release_name = data["name"].as_str().map(|x| x.to_string()).or_else(|| Some(format!("v{latest}")));
                s.release_notes = data["body"].as_str().map(|x| x.trim().chars().take(2000).collect());
                s.release_url = data["html_url"]
                    .as_str()
                    .filter(|u| allowed_update_url(u))
                    .map(|u| u.to_string())
                    .or_else(|| Some(format!("https://github.com/{GITHUB_REPO}/releases")));
                s.published_at = data["published_at"].as_str().map(|x| x.to_string());
                s.asset_name = exe_asset.and_then(|a| a["name"].as_str()).map(|x| x.to_string());
                s.asset_url = exe_asset
                    .and_then(|a| a["browser_download_url"].as_str())
                    .filter(|u| allowed_update_url(u))
                    .map(|x| x.to_string());
                s.asset_size = exe_asset.and_then(|a| a["size"].as_u64()).unwrap_or(0);
                s.asset_sha256 = exe_asset.and_then(|a| a["digest"].as_str()).and_then(parse_sha256_digest);
                s.download_progress = 0;
                s.downloaded_path = None;
                s.checked_at = Some(now);
                if !keep_dismissed {
                    s.dismissed_version = None;
                }
                s.message = Some(if is_newer {
                    format!("Nueva versión v{latest} disponible.")
                } else {
                    format!("Ya tienes la última versión (v{cur_ver}).")
                });
                s.error = None;
                s.clone()
            }
            Err(_) => {
                let mut s = state_lock.lock().unwrap();
                s.status = "error".to_string();
                s.checked_at = Some(now);
                s.error = Some("Respuesta inválida de GitHub Releases.".to_string());
                s.clone()
            }
        },
        Ok(r) => {
            let mut s = state_lock.lock().unwrap();
            s.status = "error".to_string();
            s.checked_at = Some(now);
            s.error = Some(format!("GitHub respondió HTTP {}", r.status().as_u16()));
            s.clone()
        }
        Err(_) => {
            let mut s = state_lock.lock().unwrap();
            s.status = "error".to_string();
            s.checked_at = Some(now);
            s.error = Some("No se pudo conectar con GitHub para buscar actualizaciones.".to_string());
            s.clone()
        }
    }
}

pub async fn download_update_asset(state_lock: Arc<Mutex<UpdateState>>, _client: reqwest::Client) {
    let (asset_url, asset_name, asset_size, expected_sha, cur_ver) = {
        let mut s = state_lock.lock().unwrap();
        if s.status == "downloading" {
            return;
        }
        if s.asset_url.is_some() && s.asset_sha256.is_none() {
            s.status = "error".to_string();
            s.error = Some("La publicación no incluye una huella SHA-256; descarga el instalador desde GitHub.".to_string());
            return;
        }
        let Some(url) = s.asset_url.clone().filter(|u| allowed_update_url(u)) else {
            return;
        };
        let name = s.asset_name.clone().unwrap_or_else(|| "VeyraLoL-setup.exe".to_string());
        s.status = "downloading".to_string();
        s.download_progress = 0;
        s.error = None;
        s.message = Some(format!("Descargando {name}…"));
        (url, name, s.asset_size, s.asset_sha256.clone(), s.current_version.clone())
    };

    let safe_name: String = PathBuf::from(&asset_name)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("VeyraLoL-setup.exe")
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '_' })
        .collect();

    let dir = std::env::temp_dir().join("veyralol-update");
    let _ = tokio::fs::create_dir_all(&dir).await;
    let target = dir.join(&safe_name);
    let tmp = dir.join(format!("{safe_name}.download"));

    let dl_client = build_download_client(&cur_ver);
    let res = dl_client.get(&asset_url).send().await;

    let resp = match res {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            let mut s = state_lock.lock().unwrap();
            s.status = "error".to_string();
            s.download_progress = 0;
            s.error = Some(format!("Error al descargar (HTTP {})", r.status().as_u16()));
            return;
        }
        Err(e) => {
            let mut s = state_lock.lock().unwrap();
            s.status = "error".to_string();
            s.download_progress = 0;
            s.error = Some(format!("No se pudo descargar la actualización: {e}"));
            return;
        }
    };

    let content_len = resp.content_length();
    let total = content_len.unwrap_or(asset_size);
    let mut file = match tokio::fs::File::create(&tmp).await {
        Ok(f) => f,
        Err(e) => {
            let mut s = state_lock.lock().unwrap();
            s.status = "error".to_string();
            s.error = Some(format!("No se pudo crear archivo temporal: {e}"));
            return;
        }
    };

    let mut received: u64 = 0;
    let mut hasher = Sha256::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        match chunk {
            Ok(bytes) => {
                if let Err(e) = file.write_all(&bytes).await {
                    let _ = tokio::fs::remove_file(&tmp).await;
                    let mut s = state_lock.lock().unwrap();
                    s.status = "error".to_string();
                    s.error = Some(format!("Error de escritura: {e}"));
                    return;
                }
                hasher.update(&bytes);
                received += bytes.len() as u64;
                if total > 0 {
                    let pct = ((received * 100) / total).min(99) as u8;
                    let mut s = state_lock.lock().unwrap();
                    s.download_progress = pct;
                }
            }
            Err(e) => {
                let _ = tokio::fs::remove_file(&tmp).await;
                let mut s = state_lock.lock().unwrap();
                s.status = "error".to_string();
                s.error = Some(format!("Descarga interrumpida: {e}"));
                return;
            }
        }
    }
    let _ = file.flush().await;
    drop(file);

    if received < 100_000 || (content_len.is_some() && received != total) {
        let _ = tokio::fs::remove_file(&tmp).await;
        let mut s = state_lock.lock().unwrap();
        s.status = "error".to_string();
        s.error = Some("Archivo descargado incompleto. Intenta descargar nuevamente.".to_string());
        return;
    }

    let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if expected_sha.as_deref() != Some(actual.as_str()) {
        let _ = tokio::fs::remove_file(&tmp).await;
        let mut s = state_lock.lock().unwrap();
        s.status = "error".to_string();
        s.error = Some("La huella del instalador no coincide con la publicada. Se descartó la descarga.".to_string());
        return;
    }

    if let Err(e) = tokio::fs::rename(&tmp, &target).await {
        let _ = tokio::fs::remove_file(&tmp).await;
        let mut s = state_lock.lock().unwrap();
        s.status = "error".to_string();
        s.error = Some(format!("No se pudo preparar el instalador: {e}"));
        return;
    }

    let mut s = state_lock.lock().unwrap();
    s.status = "ready".to_string();
    s.download_progress = 100;
    s.downloaded_path = Some(target.to_string_lossy().to_string());
    s.message = Some(format!("Lista para instalar: {safe_name}"));
    s.error = None;
}

/// `cmd.exe` no entiende las comillas escapadas (`\"`) que genera `Command::args`: hay que pasarle la línea tal cual.
#[cfg(windows)]
fn shell_command(line: &str) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    let mut cmd = std::process::Command::new("cmd.exe");
    cmd.raw_arg(format!("/D /S /C \"{line}\""));
    cmd
}

pub fn install_downloaded_update(state_lock: &Arc<Mutex<UpdateState>>) -> bool {
    let exe = {
        let s = state_lock.lock().unwrap();
        s.downloaded_path.clone()
    };
    let Some(exe_path) = exe.filter(|p| std::path::Path::new(p).exists()) else {
        return false;
    };

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const DETACHED_PROCESS: u32 = 0x0000_0008;

        let current_exe = std::env::current_exe().ok().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
        if exe_path.contains(['"', '\r', '\n']) || current_exe.contains(['"', '\r', '\n']) {
            return false;
        }
        let is_nsis = is_nsis_installer_path(&exe_path);

        let cmd_str = if is_nsis && !current_exe.is_empty() {
            format!(
                "ping 127.0.0.1 -n 3 > nul & start \"\" /wait \"{exe_path}\" /S & start \"\" \"{current_exe}\" & del /f /q \"{exe_path}\""
            )
        } else {
            format!("ping 127.0.0.1 -n 2 > nul & start \"\" \"{exe_path}\"")
        };

        return shell_command(&cmd_str)
            .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
            .spawn()
            .is_ok();
    }
    #[cfg(not(windows))]
    {
        let _ = exe_path;
        false
    }
}

#[cfg(test)]
mod tests {
    use super::{allowed_update_url, compare_versions, is_nsis_installer_path, parse_sha256_digest};

    #[test]
    fn accepts_only_sha256_digests() {
        let ok = format!("sha256:{}", "AB".repeat(32));
        assert_eq!(parse_sha256_digest(&ok), Some("ab".repeat(32)));
        assert_eq!(parse_sha256_digest("md5:abcd"), None);
        assert_eq!(parse_sha256_digest("sha256:zz"), None);
    }

    /// Regresión: con las comillas escapadas el instalador descargado nunca llegaba a ejecutarse.
    #[cfg(windows)]
    #[test]
    fn shell_command_runs_quoted_paths_with_spaces() {
        let dir = std::env::temp_dir().join(format!("veyra prueba {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("instalador falso.cmd");
        let out = dir.join("resultado.txt");
        std::fs::write(&script, format!("@echo %1> \"{}\"\r\n@exit\r\n", out.display())).unwrap();
        let line = format!("start \"\" /b /wait \"{}\" /S & del /f /q \"{}\"", script.display(), script.display());
        let status = super::shell_command(&line).status().unwrap();
        let written = std::fs::read_to_string(&out).unwrap_or_default();
        let deleted = !script.exists();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(status.success());
        assert_eq!(written.trim(), "/S");
        assert!(deleted);
    }

    #[test]
    fn compares_semver_versions() {
        assert_eq!(compare_versions("1.0.0", "0.9.28"), 1);
        assert_eq!(compare_versions("v1.0.1", "1.0.0"), 1);
        assert_eq!(compare_versions("1.0.0", "1.0.0"), 0);
        assert_eq!(compare_versions("0.9.27", "1.0.0"), -1);
    }

    #[test]
    fn validates_update_urls_and_installer_names() {
        assert!(allowed_update_url("https://github.com/Alesimm/nexo-arena/releases/latest"));
        assert!(allowed_update_url("https://release-assets.githubusercontent.com/abc/VeyraLoL-setup.exe"));
        assert!(!allowed_update_url("http://github.com/Alesimm/nexo-arena/releases/latest"));
        assert!(!allowed_update_url("https://evil.example/VeyraLoL-setup.exe"));

        assert!(is_nsis_installer_path("C:\\Temp\\VeyraLoL_1.2.0_x64-setup.exe"));
        assert!(!is_nsis_installer_path("C:\\Users\\setup-user\\VeyraLoL.exe"));
    }
}
