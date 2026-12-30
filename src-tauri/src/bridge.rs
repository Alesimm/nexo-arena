use crate::cache::{CacheHit, DiskCache};
use crate::demo::{demo_clock, demo_game};
use crate::parsers::{
    estimate_unranked_augment, norm_aug, num_u64, parse_champ_select, parse_eog, parse_history, parse_lcu_match_detail,
    parse_lcu_match_list, parse_lcu_ranked, parse_live, parse_lobby, parse_opgg_analysis, parse_opgg_aram_augments,
    parse_active_player, parse_opgg_counters, parse_opgg_game_detail, parse_opgg_lane_matchup, parse_opgg_leaderboard, parse_opgg_pro_match,
    parse_opgg_summoner_matches, parse_opgg_summoner_profile, parse_opgg_synergies, parse_opgg_tier_list,
    parse_opgg_trending_leaders, resolve_queue_name, riot_id_of,
};
use base64::Engine as _;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn routing_for(region: &str) -> Option<(&'static str, &'static str)> {
    match region {
        "LAS" => Some(("la2", "americas")),
        "LAN" => Some(("la1", "americas")),
        "BR" => Some(("br1", "americas")),
        "NA" => Some(("na1", "americas")),
        "EUW" => Some(("euw1", "europe")),
        "EUNE" => Some(("eun1", "europe")),
        "TR" => Some(("tr1", "europe")),
        "ME" => Some(("me1", "europe")),
        "KR" => Some(("kr", "asia")),
        "JP" => Some(("jp1", "asia")),
        "OCE" => Some(("oc1", "sea")),
        "SEA" => Some(("sg2", "sea")),
        "TW" => Some(("tw2", "sea")),
        "VN" => Some(("vn2", "sea")),
        _ => None,
    }
}

fn opgg_champ(id: &str) -> String {
    match id {
        "MonkeyKing" => return "WUKONG".into(),
        "AurelionSol" => return "AURELION_SOL".into(),
        "DrMundo" => return "DR_MUNDO".into(),
        "JarvanIV" => return "JARVAN_IV".into(),
        "KogMaw" => return "KOG_MAW".into(),
        "LeeSin" => return "LEE_SIN".into(),
        "MasterYi" => return "MASTER_YI".into(),
        "MissFortune" => return "MISS_FORTUNE".into(),
        "RekSai" => return "REK_SAI".into(),
        "Renata" => return "RENATA_GLASC".into(),
        "TahmKench" => return "TAHM_KENCH".into(),
        "TwistedFate" => return "TWISTED_FATE".into(),
        "XinZhao" => return "XIN_ZHAO".into(),
        "KSante" => return "KSANTE".into(),
        "Belveth" => return "BEL_VETH".into(),
        _ => {}
    }
    let mut out = String::with_capacity(id.len() + 4);
    let mut prev_lower = false;
    for ch in id.chars() {
        if ch.is_ascii_uppercase() && prev_lower {
            out.push('_');
        }
        out.push(ch.to_ascii_uppercase());
        prev_lower = ch.is_ascii_lowercase();
    }
    out
}

fn opgg_pos(pos: &str) -> &'static str {
    match pos.to_uppercase().as_str() {
        "ALL" => "all",
        "TOP" => "top",
        "JUNGLE" => "jungle",
        "ADC" | "BOTTOM" => "adc",
        "SUPPORT" | "UTILITY" => "support",
        _ => "mid",
    }
}

/// Carpetas candidatas de League of Legends: variable `LOL_PATH`, metadatos del Riot Client y rutas habituales.
fn lol_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("LOL_PATH") {
        if !p.trim().is_empty() {
            dirs.push(PathBuf::from(p));
        }
    }
    let program_data = std::env::var("ProgramData").unwrap_or_else(|_| "C:/ProgramData".into());
    let meta = PathBuf::from(program_data).join("Riot Games/Metadata/league_of_legends.live/league_of_legends.live.product_settings.yaml");
    if let Some(dir) = std::fs::read_to_string(meta).ok().and_then(|raw| install_path_from_yaml(&raw)) {
        dirs.push(dir);
    }
    for drive in ["C", "D", "E", "F"] {
        dirs.push(PathBuf::from(format!("{drive}:/Riot Games/League of Legends")));
    }
    dirs
}

fn install_path_from_yaml(raw: &str) -> Option<PathBuf> {
    raw.lines()
        .find_map(|l| l.trim().strip_prefix("product_install_full_path:"))
        .map(|v| v.trim().trim_matches(['"', '\'']))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

/// Resumen compacto de las últimas partidas de un jugador, para las etiquetas de scouting.
fn recent_games(history: Option<&Value>, puuid: &str) -> Vec<Value> {
    let Some(h) = history else { return vec![] };
    parse_lcu_match_list(h, Some(puuid))
        .into_iter()
        .map(|m| json!({ "id": m["id"], "at": m["at"], "queueId": m["queueId"], "championKey": m["championKey"], "win": m["win"], "k": m["k"], "d": m["d"], "a": m["a"] }))
        .collect()
}

fn find_lockfile() -> Option<(u16, String, String)> {
    let dirs = lol_dirs();
    for dir in dirs {
        let file = dir.join("lockfile");
        if let Ok(raw) = std::fs::read_to_string(&file) {
            let parts: Vec<&str> = raw.split(':').collect();
            if parts.len() >= 4 {
                if let Ok(port) = parts[2].trim().parse::<u16>() {
                    let pass = parts[3].trim().to_string();
                    if port > 0 && !pass.is_empty() {
                        return Some((port, pass, file.to_string_lossy().to_string()));
                    }
                }
            }
        }
    }
    None
}

/// Decide si se conserva el dato anterior ante un fallo de red (estado 0) de las API locales de LoL.
/// Tolera dos fallos seguidos; una respuesta real, aunque sea un error, siempre se respeta.
fn keep_after_failure(status: u16, has_previous: bool, fails: &mut u8) -> bool {
    if status != 0 || !has_previous || *fails >= 2 {
        *fails = 0;
        return false;
    }
    *fails += 1;
    true
}

#[derive(Clone)]
struct CacheEntry {
    at: Instant,
    data: Value,
}

#[derive(Clone)]
struct CDragonAug {
    id: u64,
    name: String,
    name_en: String,
    rarity: u64,
}

struct LastGame {
    game_id: Option<String>,
    is_custom: bool,
    queue_id: Option<u64>,
    queue_name: Option<String>,
    last_live: Option<Value>,
    history_tries: u8,
}

pub struct BridgeInner {
    pub lcu_connected: bool,
    pub lcu_phase: String,
    pub lcu_is_custom: bool,
    pub lcu_game_id: Option<String>,
    pub lcu_me: Option<String>,
    pub lcu_queue_id: Option<u64>,
    pub lcu_queue_name: Option<String>,
    pub lobby: Option<Value>,
    pub champ_select: Option<Value>,
    pub live: Option<Value>,
    pub result: Option<Value>,
    pub lockfile_path: Option<String>,
    pub lcu_last_ok_at: Option<u64>,
    pub live_last_ok_at: Option<u64>,
    pub last_error: Option<String>,
    pub demo_started_at: Option<u64>,
    last_game: Option<LastGame>,
    dismissed_ids: HashSet<String>,
    session_puuids: HashMap<String, String>,
    lcu_fails: u8,
    cs_fails: u8,
    live_fails: u8,
    build_cache: HashMap<String, CacheEntry>,
    scout_cache: HashMap<String, CacheEntry>,
    cdragon_aug_cache: Option<(Instant, Vec<CDragonAug>)>,
    champ_map_cache: Option<HashMap<String, (String, String, String)>>,
    pub current_patch: Option<String>,
    busy: bool,
    lockfile: Option<(Instant, (u16, String, String))>,
    session: Option<(Instant, String, Value)>,
}

struct InflightGuard {
    set: Arc<Mutex<HashSet<String>>>,
    key: String,
}

impl Drop for InflightGuard {
    fn drop(&mut self) {
        if let Ok(mut g) = self.set.lock() {
            g.remove(&self.key);
        }
    }
}

fn insert_bounded(map: &mut HashMap<String, CacheEntry>, key: String, data: Value, max_entries: usize) {
    if map.len() >= max_entries && !map.contains_key(&key) {
        if let Some(oldest) = map.iter().min_by_key(|(_, e)| e.at).map(|(k, _)| k.clone()) {
            map.remove(&oldest);
        }
    }
    map.insert(key, CacheEntry { at: Instant::now(), data });
}

#[derive(Clone)]
pub struct BridgeEngine {
    pub inner: Arc<Mutex<BridgeInner>>,
    pub local_client: reqwest::Client,
    pub public_client: reqwest::Client,
    pub live_port: u16,
    pub disk_cache: DiskCache,
    pub inflight: Arc<Mutex<HashSet<String>>>,
}

impl BridgeEngine {
    pub fn new(root: PathBuf) -> Self {
        let live_port = std::env::var("LIVE_PORT").ok().and_then(|s| s.parse::<u16>().ok()).unwrap_or(2999);
        let local_client = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .timeout(Duration::from_millis(1500))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let public_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .user_agent(concat!("VeyraLoL/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        let disk_cache = DiskCache::new(&root);

        let inner = Arc::new(Mutex::new(BridgeInner {
            lcu_connected: false,
            lcu_phase: "None".into(),
            lcu_is_custom: false,
            lcu_game_id: None,
            lcu_me: None,
            lcu_queue_id: None,
            lcu_queue_name: None,
            lobby: None,
            champ_select: None,
            live: None,
            result: None,
            lockfile_path: None,
            lcu_last_ok_at: None,
            live_last_ok_at: None,
            last_error: None,
            demo_started_at: None,
            last_game: None,
            dismissed_ids: HashSet::new(),
            session_puuids: HashMap::new(),
            lcu_fails: 0,
            cs_fails: 0,
            live_fails: 0,
            build_cache: HashMap::new(),
            scout_cache: HashMap::new(),
            cdragon_aug_cache: None,
            champ_map_cache: None,
            current_patch: None,
            busy: false,
            lockfile: None,
            session: None,
        }));

        Self {
            inner,
            local_client,
            public_client,
            live_port,
            disk_cache,
            inflight: Arc::new(Mutex::new(HashSet::new())),
        }
    }

    fn acquire_inflight(&self, key: &str) -> Option<InflightGuard> {
        let mut g = self.inflight.lock().unwrap();
        if g.insert(key.to_string()) {
            Some(InflightGuard { set: self.inflight.clone(), key: key.to_string() })
        } else {
            None
        }
    }

    async fn ensure_current_patch(&self) -> Option<String> {
        static CHECKED_AT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        const TTL_MS: u64 = 3 * 3_600_000;
        let cached = self.inner.lock().unwrap().current_patch.clone();
        if cached.is_some() && now_ms().saturating_sub(CHECKED_AT.load(std::sync::atomic::Ordering::Relaxed)) < TTL_MS {
            return cached;
        }
        CHECKED_AT.store(now_ms(), std::sync::atomic::Ordering::Relaxed);
        let vers = self
            .public_client
            .get("https://ddragon.leagueoflegends.com/api/versions.json")
            .send()
            .await
            .ok();
        let vers = match vers {
            Some(r) => r.json::<Vec<String>>().await.ok(),
            None => None,
        };
        let Some(ver) = vers.and_then(|v| v.into_iter().next()) else {
            return cached;
        };
        if !ver.is_empty() {
            self.inner.lock().unwrap().current_patch = Some(ver.clone());
            return Some(ver);
        }
        None
    }

    /// Precalienta en segundo plano (4 s tras abrir) la tier list global y los destacados de la región
    /// del usuario solo si no están frescos en disco, para no frenar el splash ni gastar red.
    pub fn spawn_prewarm(&self, backup_file: PathBuf) {
        let eng = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(4)).await;
            let patch = eng.ensure_current_patch().await;
            let region = std::fs::read_to_string(&backup_file)
                .ok()
                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
                .and_then(|v| v["settings"]["region"].as_str().map(|s| s.to_uppercase()))
                .filter(|r| routing_for(r).is_some())
                .unwrap_or_else(|| "LAS".into());

            if !matches!(eng.disk_cache.get("picks:ALL::", 30 * 60_000, 24 * 3600_000, patch.as_deref()), CacheHit::Fresh(_)) {
                let _ = eng.handle_request("GET", "/bridge/meta/picks", "position=ALL", None).await;
            }
            let tkey = format!("trktrend:{region}");
            if !matches!(eng.disk_cache.get(&tkey, 30 * 60_000, 12 * 3600_000, None), CacheHit::Fresh(_)) {
                let q = format!("region={region}");
                let _ = eng.handle_request("GET", "/bridge/tracker/trending", &q, None).await;
            }
            // La app puede pasar días en la bandeja o arrancar sin red: se vuelve a comprobar el parche.
            loop {
                let known = eng.inner.lock().unwrap().current_patch.is_some();
                tokio::time::sleep(Duration::from_secs(if known { 1800 } else { 60 })).await;
                eng.ensure_current_patch().await;
            }
        });
    }

    /// Lee el cliente de LoL sin parar. `on_tick` se llama tras cada lectura para avisar a las ventanas.
    pub fn spawn_loop(&self, on_tick: impl Fn() + Send + Sync + 'static) {
        let eng = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            loop {
                eng.tick().await;
                on_tick();
                let delay = {
                    let g = eng.inner.lock().unwrap();
                    if g.live.is_some() || g.champ_select.is_some() || g.demo_started_at.is_some() {
                        1000
                    } else if g.lcu_connected {
                        2000
                    } else {
                        4000
                    }
                };
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }
        });
    }

    async fn lcu_request(&self, method: &str, pathname: &str, body: Option<Value>) -> (u16, Option<Value>) {
        let Some((port, pass)) = self.lockfile() else { return (0, None) };
        let auth = base64::engine::general_purpose::STANDARD.encode(format!("riot:{pass}"));
        let url = format!("https://127.0.0.1:{port}{pathname}");
        let m = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
        let mut req = self.local_client.request(m, &url).header("Authorization", format!("Basic {auth}"));
        if let Some(b) = body {
            req = req.json(&b);
        }
        match req.send().await {
            Ok(r) => {
                let st = r.status().as_u16();
                let j = r.json::<Value>().await.ok();
                (st, j)
            }
            Err(_) => {
                // El cliente se cerró o se reinició con otro puerto.
                self.inner.lock().unwrap().lockfile = None;
                (0, None)
            }
        }
    }

    /// Puerto y clave del cliente de LoL. Se recuerdan unos segundos para no leer el disco en cada petición.
    fn lockfile(&self) -> Option<(u16, String)> {
        if let Some((at, (port, pass, _))) = self.inner.lock().unwrap().lockfile.as_ref() {
            if at.elapsed() < Duration::from_secs(5) {
                return Some((*port, pass.clone()));
            }
        }
        let found = find_lockfile();
        let mut g = self.inner.lock().unwrap();
        g.lockfile_path = found.as_ref().map(|f| f.2.clone());
        g.lockfile = found.clone().map(|f| (Instant::now(), f));
        found.map(|(port, pass, _)| (port, pass))
    }

    /// Datos de la partida según el cliente. Apenas cambian dentro de una misma fase, así que se reutilizan.
    async fn gameflow_session(&self, phase: &str, ttl: Duration) -> Option<Value> {
        if let Some((at, p, v)) = self.inner.lock().unwrap().session.as_ref() {
            if p == phase && at.elapsed() < ttl && num_u64(&v["gameData"]["gameId"]).is_some_and(|id| id > 0) {
                return Some(v.clone());
            }
        }
        let (st, session) = self.lcu_get("/lol-gameflow/v1/session").await;
        let session = session.filter(|_| st == 200)?;
        self.inner.lock().unwrap().session = Some((Instant::now(), phase.to_string(), session.clone()));
        Some(session)
    }

    async fn lcu_get(&self, pathname: &str) -> (u16, Option<Value>) {
        self.lcu_request("GET", pathname, None).await
    }

    async fn live_get(&self, pathname: &str) -> (u16, Option<Value>) {
        let url = format!("https://127.0.0.1:{}{}", self.live_port, pathname);
        match self.local_client.get(&url).timeout(Duration::from_millis(1200)).send().await {
            Ok(r) => {
                let st = r.status().as_u16();
                let j = r.json::<Value>().await.ok();
                (st, j)
            }
            Err(_) => (0, None),
        }
    }

    /// Carril rápido del HUD: solo mi campeón, sin esperar al ciclo general de 1 s.
    pub async fn active_player(&self) -> Option<Value> {
        if self.inner.lock().unwrap().live.is_none() {
            return None;
        }
        let (st, data) = self.live_get("/liveclientdata/activeplayer").await;
        data.as_ref().filter(|_| st == 200).and_then(parse_active_player)
    }

    pub async fn tick(&self) {
        {
            let mut g = self.inner.lock().unwrap();
            if g.busy {
                return;
            }
            g.busy = true;
        }
        self.tick_inner().await;
        let mut g = self.inner.lock().unwrap();
        g.busy = false;
    }

    async fn tick_inner(&self) {
        let (st, phase_val) = self.lcu_get("/lol-gameflow/v1/gameflow-phase").await;
        {
            // Un corte puntual del cliente no debe vaciar la partida ni la selección en pantalla.
            let mut g = self.inner.lock().unwrap();
            if keep_after_failure(st, g.lcu_connected && g.lockfile_path.is_some(), &mut g.lcu_fails) {
                return;
            }
        }
        let connected = st == 200 && phase_val.as_ref().and_then(|v| v.as_str()).is_some();
        let phase = if connected {
            phase_val.as_ref().and_then(|v| v.as_str()).unwrap_or("None").to_string()
        } else {
            "None".to_string()
        };

        {
            let mut g = self.inner.lock().unwrap();
            g.lcu_connected = connected;
            g.lcu_phase = phase.clone();
            if connected {
                g.lcu_last_ok_at = Some(now_ms());
            } else {
                g.lcu_me = None;
                g.lcu_is_custom = false;
                g.lcu_game_id = None;
                g.lcu_queue_id = None;
                g.lcu_queue_name = None;
            }
        }

        if connected {
            let need_me = { self.inner.lock().unwrap().lcu_me.is_none() };
            if need_me {
                let (ms, mj) = self.lcu_get("/lol-summoner/v1/current-summoner").await;
                if ms == 200 {
                    if let Some(m) = mj {
                        let rid = riot_id_of(m["gameName"].as_str().or_else(|| m["displayName"].as_str()), m["tagLine"].as_str());
                        if !rid.is_empty() {
                            self.inner.lock().unwrap().lcu_me = Some(rid);
                        }
                    }
                }
            }
        }

        if connected && phase == "Lobby" {
            let (ls, lj) = self.lcu_get("/lol-lobby/v2/lobby").await;
            let parsed = if ls == 200 { lj.as_ref().and_then(parse_lobby) } else { None };
            let mut g = self.inner.lock().unwrap();
            if let Some(ref lob) = parsed {
                if let Some(arr) = lob["players"].as_array() {
                    for p in arr {
                        if let (Some(rid), Some(pu)) = (p["riotId"].as_str(), p["puuid"].as_str()) {
                            g.session_puuids.insert(rid.to_lowercase(), pu.to_string());
                        }
                    }
                }
                g.lcu_is_custom = lob["isCustom"].as_bool().unwrap_or(false);
                g.lcu_queue_id = lob["queueId"].as_u64();
                g.lcu_queue_name = lob["queueName"].as_str().map(|s| s.to_string());
                g.lcu_game_id = None;
            }
            g.lobby = parsed;
        } else {
            let mut g = self.inner.lock().unwrap();
            g.lobby = None;
            if connected && phase == "None" {
                g.lcu_is_custom = false;
                g.lcu_queue_id = None;
                g.lcu_queue_name = None;
                g.lcu_game_id = None;
            }
        }

        let in_game = matches!(phase.as_str(), "GameStart" | "InProgress" | "Reconnect");
        let post_game = matches!(phase.as_str(), "WaitingForStats" | "PreEndOfGame" | "EndOfGame");
        let in_cs = phase == "ChampSelect" || phase == "Planning";

        let mut session_json: Option<Value> = None;
        if connected && (in_game || post_game || in_cs) {
            let ttl = if in_game { 20 } else if in_cs { 4 } else { 2 };
            session_json = self.gameflow_session(&phase, Duration::from_secs(ttl)).await;
            if let Some(ref sj_val) = session_json {
                let gd = &sj_val["gameData"];
                if gd.is_object() {
                    let mut g = self.inner.lock().unwrap();
                    if g.session_puuids.len() > 400 {
                        g.session_puuids.clear();
                    }
                    g.lcu_is_custom = gd["isCustomGame"].as_bool().unwrap_or(false);
                    if let Some(gid) = num_u64(&gd["gameId"]) {
                        g.lcu_game_id = Some(gid.to_string());
                    }
                    if let Some(qid) = num_u64(&gd["queue"]["id"]) {
                        g.lcu_queue_id = Some(qid);
                    }
                    let gm = gd["queue"]["gameMode"].as_str().unwrap_or("");
                    let qd = gd["queue"]["description"].as_str().or_else(|| gd["queue"]["name"].as_str()).unwrap_or("");
                    g.lcu_queue_name = resolve_queue_name(g.lcu_queue_id, g.lcu_is_custom, gm, qd);
                    for key in ["teamOne", "teamTwo"] {
                        if let Some(arr) = gd[key].as_array() {
                            for p in arr {
                                let rid = riot_id_of(p["riotIdGameName"].as_str().or_else(|| p["summonerName"].as_str()), p["riotIdTagLine"].as_str());
                                if let Some(pu) = p["puuid"].as_str() {
                                    if !rid.is_empty() {
                                        g.session_puuids.insert(rid.to_lowercase(), pu.to_string());
                                        if let Some(base) = rid.split('#').next() {
                                            g.session_puuids.insert(base.to_lowercase(), pu.to_string());
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let Some(ref gid) = g.lcu_game_id {
                        let changed = g.last_game.as_ref().and_then(|lg| lg.game_id.as_ref()) != Some(gid);
                        if changed {
                            g.last_game = Some(LastGame {
                                game_id: Some(gid.clone()),
                                is_custom: g.lcu_is_custom,
                                queue_id: g.lcu_queue_id,
                                queue_name: g.lcu_queue_name.clone(),
                                last_live: None,
                                history_tries: 0,
                            });
                        }
                    }
                }
            }
        }

        if connected && in_cs {
            let (cs_st, cs_j) = self.lcu_get("/lol-champ-select/v1/session").await;
            let parsed = if cs_st == 200 { cs_j.as_ref().and_then(|v| parse_champ_select(v, session_json.as_ref())) } else { None };
            let mut g = self.inner.lock().unwrap();
            if parsed.is_some() {
                g.demo_started_at = None;
            }
            let has_prev = g.champ_select.is_some();
            if !keep_after_failure(cs_st, has_prev, &mut g.cs_fails) {
                g.champ_select = parsed;
            }
        } else {
            self.inner.lock().unwrap().champ_select = None;
        }

        if in_game || !connected {
            let (lv_st, lv_j) = self.live_get("/liveclientdata/allgamedata").await;
            let parsed = if lv_st == 200 { lv_j.as_ref().and_then(parse_live) } else { None };
            let mut g = self.inner.lock().unwrap();
            if let Some(ref pv) = parsed {
                g.demo_started_at = None;
                g.live_last_ok_at = Some(now_ms());
                if g.last_game.is_none() {
                    g.last_game = Some(LastGame {
                        game_id: g.lcu_game_id.clone(),
                        is_custom: g.lcu_is_custom,
                        queue_id: g.lcu_queue_id,
                        queue_name: g.lcu_queue_name.clone(),
                        last_live: None,
                        history_tries: 0,
                    });
                }
                if let Some(ref mut lg) = g.last_game {
                    lg.last_live = Some(pv.clone());
                }
            }
            let has_prev = g.live.is_some();
            if !keep_after_failure(lv_st, has_prev, &mut g.live_fails) {
                g.live = parsed;
            }
        } else {
            self.inner.lock().unwrap().live = None;
        }

        // 1) EOG
        if post_game {
            let cur_gid = { self.inner.lock().unwrap().lcu_game_id.clone() };
            let already = {
                let g = self.inner.lock().unwrap();
                cur_gid.as_deref().map(|id| g.dismissed_ids.contains(id) || g.result.as_ref().and_then(|r| r["gameId"].as_str()) == Some(id)).unwrap_or(false)
            };
            if !already {
                let (es, ej) = self.lcu_get("/lol-end-of-game/v1/eog-stats-block").await;
                if es == 200 {
                    if let Some(mut parsed) = ej.as_ref().and_then(parse_eog) {
                        if parsed["gameId"].is_null() {
                            if let Some(id) = cur_gid {
                                parsed["gameId"] = json!(id);
                            }
                        }
                        self.attach_and_set_result(parsed);
                    }
                }
            }
        }

        // 2) History fallback
        let hist_target = {
            let mut g = self.inner.lock().unwrap();
            if connected && !in_game && !post_game {
                let gid = g.last_game.as_ref().and_then(|lg| lg.game_id.clone());
                let tries = g.last_game.as_ref().map(|lg| lg.history_tries).unwrap_or(99);
                let have = gid.as_deref().map(|id| g.dismissed_ids.contains(id) || g.result.as_ref().and_then(|r| r["gameId"].as_str()) == Some(id)).unwrap_or(true);
                if !have && tries < 30 {
                    if let Some(ref mut lg) = g.last_game {
                        lg.history_tries += 1;
                    }
                    gid
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(gid) = hist_target {
            let (hs, hj) = self.lcu_get(&format!("/lol-match-history/v1/games/{gid}")).await;
            if hs == 200 {
                if let Some(parsed) = hj.as_ref().and_then(parse_history) {
                    self.attach_and_set_result(parsed);
                }
            }
        }

        // 3) Live GameEnd fallback
        let live_end = {
            let mut g = self.inner.lock().unwrap();
            let have_recent_live = g.result.as_ref().map(|r| r["source"].as_str() == Some("live") && r["at"].as_u64().unwrap_or(0) > now_ms().saturating_sub(600_000)).unwrap_or(false);
            if g.live.is_none() && !have_recent_live {
                let gid = g.last_game.as_ref().and_then(|lg| lg.game_id.clone());
                let have = gid.as_deref().map(|id| g.dismissed_ids.contains(id) || g.result.as_ref().and_then(|r| r["gameId"].as_str()) == Some(id)).unwrap_or(false);
                let ready = !connected || gid.is_none() || g.last_game.as_ref().map(|lg| lg.history_tries >= 30).unwrap_or(false);
                if !have && ready {
                    if let Some(ref mut lg) = g.last_game {
                        if let Some(ll) = lg.last_live.take() {
                            if ll["winnerTeam"].as_u64().is_some() {
                                Some((gid, lg.is_custom, lg.queue_id, ll))
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some((gid, is_cust, qid, ll)) = live_end {
            self.attach_and_set_result(json!({
                "gameId": gid,
                "source": "live",
                "isCustom": is_cust,
                "queueId": qid,
                "gameMode": ll["gameMode"],
                "durationSec": ll["gameTime"].as_f64().unwrap_or(0.0).round() as u64,
                "earlySurrender": false,
                "winnerTeam": ll["winnerTeam"],
                "players": ll["players"],
            }));
        }
    }

    fn attach_and_set_result(&self, mut parsed: Value) {
        let mut g = self.inner.lock().unwrap();
        let gid = parsed["gameId"].as_str().map(|s| s.to_string());
        if let Some(ref id) = gid {
            if g.dismissed_ids.contains(id) {
                return;
            }
        }
        let is_custom = parsed["isCustom"].as_bool().unwrap_or(false)
            || g.last_game.as_ref().map(|lg| lg.is_custom).unwrap_or(false)
            || (gid.is_some() && gid == g.lcu_game_id && g.lcu_is_custom);
        let qid = parsed["queueId"].as_u64().or_else(|| g.last_game.as_ref().and_then(|lg| lg.queue_id));
        let gm = parsed["gameMode"].as_str().unwrap_or("");
        let qname = parsed["queueName"]
            .as_str()
            .map(|s| s.to_string())
            .or_else(|| g.last_game.as_ref().and_then(|lg| lg.queue_name.clone()))
            .or_else(|| resolve_queue_name(qid, is_custom, gm, ""));
        parsed["isCustom"] = json!(is_custom);
        parsed["queueId"] = json!(qid);
        parsed["queueName"] = json!(qname);
        parsed["at"] = json!(now_ms());
        g.result = Some(parsed);
    }

    pub fn read_lol_hud_config(&self) -> Value {
        static HUD_CACHE: std::sync::Mutex<Option<(PathBuf, std::time::SystemTime, Value)>> = std::sync::Mutex::new(None);
        let mut dirs = lol_dirs();
        if let Some(parent) = self.inner.lock().unwrap().lockfile_path.as_deref().and_then(|lf| Path::new(lf).parent()) {
            dirs.insert(0, parent.to_path_buf());
        }
        let found = dirs.iter().map(|d| d.join("Config").join("PersistedSettings.json")).find_map(|f| {
            let modified = std::fs::metadata(&f).and_then(|m| m.modified()).ok()?;
            Some((f, modified))
        });
        if let (Some((file, modified)), Some((cf, cm, value))) = (found.as_ref(), HUD_CACHE.lock().unwrap().as_ref()) {
            if cf == file && cm == modified {
                return value.clone();
            }
        }
        let value = Self::parse_hud_config(dirs);
        if let Some((file, modified)) = found {
            *HUD_CACHE.lock().unwrap() = Some((file, modified, value.clone()));
        }
        value
    }

    fn parse_hud_config(dirs: Vec<PathBuf>) -> Value {
        for dir in dirs {
            let file = dir.join("Config").join("PersistedSettings.json");
            let Ok(raw) = std::fs::read_to_string(&file) else { continue };
            let Ok(parsed) = serde_json::from_str::<Value>(&raw) else { continue };
            let Some(files) = parsed["files"].as_array() else { continue };
            for f in files {
                if f["name"].as_str() != Some("Game.cfg") {
                    continue;
                }
                let Some(sections) = f["sections"].as_array() else { continue };
                for s in sections {
                    if s["name"].as_str() != Some("HUD") {
                        continue;
                    }
                    let mut global_scale: f64 = 0.5;
                    let mut minimap_scale: f64 = 1.0;
                    let mut minimap_flip = false;
                    if let Some(settings) = s["settings"].as_array() {
                        for st in settings {
                            let val = st["value"].as_str().unwrap_or("");
                            match st["name"].as_str() {
                                Some("GlobalScale") => {
                                    if let Ok(n) = val.parse::<f64>() {
                                        global_scale = n.clamp(0.0, 1.5);
                                    }
                                }
                                Some("MinimapScale") => {
                                    if let Ok(n) = val.parse::<f64>() {
                                        minimap_scale = n.clamp(0.0, 3.0);
                                    }
                                }
                                Some("FlipMiniMap") => {
                                    minimap_flip = val == "1" || val.eq_ignore_ascii_case("true");
                                }
                                _ => {}
                            }
                        }
                    }
                    return json!({
                        "found": true,
                        "globalScale": global_scale,
                        "minimapScale": minimap_scale,
                        "minimapFlip": minimap_flip,
                    });
                }
            }
        }
        json!({
            "found": false,
            "globalScale": 0.5,
            "minimapScale": 1.0,
            "minimapFlip": false,
        })
    }

    pub fn snapshot(&self) -> Value {
        let g = self.inner.lock().unwrap();
        let diag = json!({
            "lockfilePath": g.lockfile_path,
            "lcuLastOkAt": g.lcu_last_ok_at,
            "liveLastOkAt": g.live_last_ok_at,
            "lastError": g.last_error,
        });
        let demo = g.demo_started_at.is_some() && g.live.is_none() && g.champ_select.is_none();
        let live_val = if demo {
            let t = demo_clock(g.demo_started_at.unwrap(), now_ms());
            parse_live(&demo_game(t))
        } else {
            g.live.clone()
        };
        json!({
            "lcu": {
                "connected": g.lcu_connected,
                "phase": g.lcu_phase,
                "isCustom": g.lcu_is_custom,
                "gameId": g.lcu_game_id,
                "me": g.lcu_me,
                "queueId": g.lcu_queue_id,
                "queueName": g.lcu_queue_name,
            },
            "lobby": g.lobby,
            "champSelect": g.champ_select,
            "live": live_val,
            "result": g.result,
            "demo": demo,
            "diagnostics": diag,
        })
    }

    async fn opgg_mcp_call(&self, name: &str, mut args: Value) -> Option<String> {
        if let Some(obj) = args.as_object_mut() {
            if !obj.contains_key("lang") {
                obj.insert("lang".into(), json!("es_ES"));
            }
            obj.insert("client_app".into(), json!(concat!("VeyraLoL/", env!("CARGO_PKG_VERSION"))));
        }
        let body = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": name, "arguments": args }
        });
        let res = self
            .public_client
            .post("https://mcp-api.op.gg/mcp")
            .header("Accept", "application/json, text/event-stream")
            .json(&body)
            .send()
            .await
            .ok()?;
        if !res.status().is_success() {
            return None;
        }
        let j = res.json::<Value>().await.ok()?;
        j["result"]["content"][0]["text"].as_str().map(|s| s.to_string())
    }

    async fn fetch_cdragon_augments(&self) -> Vec<CDragonAug> {
        {
            let g = self.inner.lock().unwrap();
            if let Some((at, ref list)) = g.cdragon_aug_cache {
                if at.elapsed() < Duration::from_secs(6 * 3600) {
                    return list.clone();
                }
            }
        }
        let load = |loc: &str| {
            let client = self.public_client.clone();
            let u = format!("https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/{loc}/v1/cherry-augments.json");
            async move {
                client
                    .get(&u)
                    .send()
                    .await
                    .ok()?
                    .json::<Vec<Value>>()
                    .await
                    .ok()
            }
        };
        let (es_opt, en_opt) = tokio::join!(load("es_mx"), load("default"));
        let es_raw = es_opt.unwrap_or_default();
        let en_raw = en_opt.unwrap_or_default();
        let en_by_id: HashMap<u64, &Value> = en_raw.iter().filter_map(|a| a["id"].as_u64().map(|id| (id, a))).collect();
        let map_list = if !es_raw.is_empty() { &es_raw } else { &en_raw };
        let list: Vec<CDragonAug> = map_list
            .iter()
            .filter_map(|a| {
                let id = a["id"].as_u64()?;
                let en = en_by_id.get(&id).copied();
                let name = a["nameTRA"].as_str().filter(|s| !s.is_empty()).or_else(|| en.and_then(|e| e["nameTRA"].as_str())).unwrap_or("");
                if name.is_empty() {
                    return None;
                }
                let name_en = en.and_then(|e| e["nameTRA"].as_str()).unwrap_or(name);
                let rarity = match a["rarity"].as_str().unwrap_or("") {
                    "kSilver" => 1,
                    "kPrismatic" => 3,
                    _ => 2,
                };
                Some(CDragonAug {
                    id,
                    name: name.to_string(),
                    name_en: name_en.to_string(),
                    rarity,
                })
            })
            .collect();
        if !list.is_empty() {
            self.inner.lock().unwrap().cdragon_aug_cache = Some((Instant::now(), list.clone()));
        }
        list
    }

    pub async fn fetch_opgg_augments_bilingual(&self, champ_key: &str) -> Vec<Value> {
        let Ok(id) = champ_key.trim().parse::<u64>() else {
            return vec![];
        };
        if id == 0 {
            return vec![];
        }
        let call_lang = |lang: &str| {
            let eng = self.clone();
            let l = lang.to_string();
            async move {
                let body = json!({
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": { "name": "lol_list_aram_augments", "arguments": { "champion_id": id, "lang": l } }
                });
                let r = eng
                    .public_client
                    .post("https://mcp-api.op.gg/mcp")
                    .header("Accept", "application/json, text/event-stream")
                    .json(&body)
                    .send()
                    .await
                    .ok()?;
                if !r.status().is_success() {
                    return None;
                }
                let j = r.json::<Value>().await.ok()?;
                j["result"]["content"][0]["text"].as_str().map(|s| s.to_string())
            }
        };
        let (es_txt, en_txt, catalog) = tokio::join!(call_lang("es_ES"), call_lang("en_US"), self.fetch_cdragon_augments());
        let es_list = es_txt.as_deref().map(|t| parse_opgg_aram_augments(t, 250)).unwrap_or_default();
        let en_list = en_txt.as_deref().map(|t| parse_opgg_aram_augments(t, 250)).unwrap_or_default();
        let en_by_id: HashMap<u64, &Value> = en_list.iter().filter_map(|a| a["id"].as_u64().map(|k| (k, a))).collect();
        let cat_by_id: HashMap<u64, &CDragonAug> = catalog.iter().map(|c| (c.id, c)).collect();
        let base = if !es_list.is_empty() { es_list } else { en_list.clone() };

        let mut merged: Vec<Value> = Vec::with_capacity(base.len() + catalog.len());
        let mut seen_id = HashSet::new();
        let mut by_norm: HashMap<String, Value> = HashMap::new();

        for mut a in base {
            let aid = a["id"].as_u64().unwrap_or(0);
            let en = en_by_id.get(&aid).copied();
            let cat = cat_by_id.get(&aid).copied();
            let name = a["name"]
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| cat.map(|c| c.name.as_str()))
                .or_else(|| en.and_then(|e| e["name"].as_str()))
                .unwrap_or("")
                .to_string();
            let name_en = en
                .and_then(|e| e["name"].as_str())
                .filter(|s| !s.is_empty())
                .or_else(|| cat.map(|c| c.name_en.as_str()))
                .unwrap_or(&name)
                .to_string();
            let desc_en = en.and_then(|e| e["desc"].as_str()).unwrap_or("").to_string();
            a["name"] = json!(name);
            a["nameEn"] = json!(name_en);
            a["descEn"] = json!(desc_en);
            if let Some(c) = cat {
                a["rarity"] = json!(c.rarity);
            }
            seen_id.insert(aid);
            if !name.is_empty() {
                by_norm.insert(norm_aug(&name), a.clone());
            }
            if !name_en.is_empty() {
                by_norm.insert(norm_aug(&name_en), a.clone());
            }
            merged.push(a);
        }

        for c in catalog {
            if !seen_id.insert(c.id) {
                continue;
            }
            if let Some(mut stats_ref) = by_norm.get(&norm_aug(&c.name_en)).or_else(|| by_norm.get(&norm_aug(&c.name))).cloned() {
                stats_ref["id"] = json!(c.id);
                stats_ref["name"] = json!(c.name);
                stats_ref["nameEn"] = json!(c.name_en);
                stats_ref["rarity"] = json!(c.rarity);
                merged.push(stats_ref);
            } else {
                let (tier, tier_label, score, verdict) = estimate_unranked_augment(c.rarity);
                merged.push(json!({
                    "id": c.id,
                    "name": c.name,
                    "nameEn": c.name_en,
                    "desc": "",
                    "descEn": "",
                    "rarity": c.rarity,
                    "tier": tier,
                    "tierLabel": tier_label,
                    "score": score,
                    "verdict": verdict,
                    "lowSample": true,
                    "estimated": true,
                    "performance": 0.0,
                    "popular": 0.0,
                }));
            }
        }
        merged
    }

    pub async fn get_augments_for_champion(&self, champ_name: &str, raw_champ: &str) -> Option<(Value, Vec<Value>)> {
        let map = {
            let existing = self.inner.lock().unwrap().champ_map_cache.clone();
            if let Some(m) = existing {
                Some(m)
            } else {
                let ver = self.ensure_current_patch().await.unwrap_or_else(|| "15.24.1".into());
                let c_url = format!("https://ddragon.leagueoflegends.com/cdn/{ver}/data/es_ES/champion.json");
                let c_json = self.public_client.get(&c_url).send().await.ok()?.json::<Value>().await.ok()?;
                let mut m = HashMap::new();
                if let Some(obj) = c_json["data"].as_object() {
                    for c in obj.values() {
                        let key = c["key"].as_str().unwrap_or("").to_string();
                        let id = c["id"].as_str().unwrap_or("").to_string();
                        let name = c["name"].as_str().unwrap_or("").to_string();
                        let entry = (key.clone(), id.clone(), name.clone());
                        m.insert(norm_aug(&id), entry.clone());
                        m.insert(norm_aug(&name), entry.clone());
                        m.insert(norm_aug(&key), entry);
                    }
                }
                self.inner.lock().unwrap().champ_map_cache = Some(m.clone());
                Some(m)
            }
        }?;

        let raw_id = raw_champ.trim_start_matches("Character_").split('_').next().unwrap_or("");
        let resolved = [raw_id, champ_name].iter().find_map(|c| map.get(&norm_aug(c)).cloned())?;
        let (key, id, name) = resolved;
        let cache_key = format!("aug:{key}");
        let hit = {
            let g = self.inner.lock().unwrap();
            g.build_cache.get(&cache_key).filter(|e| e.at.elapsed() < Duration::from_secs(1800)).map(|e| e.data.clone())
        };
        let augments = if let Some(v) = hit {
            v.as_array().cloned().unwrap_or_default()
        } else {
            let list = self.fetch_opgg_augments_bilingual(&key).await;
            if !list.is_empty() {
                let mut g = self.inner.lock().unwrap();
                insert_bounded(&mut g.build_cache, cache_key, Value::Array(list.clone()), 80);
            }
            list
        };
        Some((json!({ "key": key, "id": id, "name": name }), augments))
    }

    async fn fetch_opgg_picks(&self, position: &str, ally: &str, ally_pos: &str) -> Option<Value> {
        let raw_pos = position.to_uppercase();
        if raw_pos == "ALL" {
            let lanes = [("TOP", "top"), ("JUNGLE", "jungle"), ("MID", "mid"), ("ADC", "adc"), ("SUPPORT", "support")];
            let futs = lanes.iter().map(|(key, api)| {
                let eng = self.clone();
                let k = (*key).to_string();
                let a = (*api).to_string();
                async move {
                    let txt = eng.opgg_mcp_call("lol_list_lane_meta_champions", json!({ "position": a })).await?;
                    let rows: Vec<Value> = parse_opgg_tier_list(&txt)
                        .into_iter()
                        .map(|mut r| {
                            r["position"] = json!(k);
                            r
                        })
                        .collect();
                    Some(rows)
                }
            });
            let all_res = futures_util::future::join_all(futs).await;
            let mut by_name: HashMap<String, Value> = HashMap::new();
            for rows in all_res.into_iter().flatten() {
                for r in rows {
                    let name_k = r["name"].as_str().unwrap_or("").to_lowercase();
                    let play = r["play"].as_u64().unwrap_or(0);
                    let replace = by_name.get(&name_k).map(|p| play > p["play"].as_u64().unwrap_or(0)).unwrap_or(true);
                    if replace {
                        by_name.insert(name_k, r);
                    }
                }
            }
            let mut tier_list: Vec<Value> = by_name.into_values().collect();
            tier_list.sort_by(|a, b| {
                a["tier"].as_u64().unwrap_or(3).cmp(&b["tier"].as_u64().unwrap_or(3)).then_with(|| {
                    b["winRate"].as_f64().unwrap_or(0.0).partial_cmp(&a["winRate"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal)
                })
            });
            if tier_list.is_empty() {
                return None;
            }
            return Some(json!({
                "source": "opgg",
                "sources": ["OP.GG", "Data Dragon", "CDragon"],
                "updatedAt": now_ms(),
                "position": "all",
                "tierList": tier_list,
                "synergies": [],
            }));
        }

        let pos = opgg_pos(position);
        let syn_pos = if ally_pos.is_empty() { None } else { Some(opgg_pos(ally_pos)) };
        let tier_fut = self.opgg_mcp_call("lol_list_lane_meta_champions", json!({ "position": pos }));
        let syn_fut = async {
            if pos != "all" && !ally.is_empty() {
                if let Some(sp) = syn_pos.filter(|&s| s != pos && s != "all") {
                    return self.opgg_mcp_call("lol_get_champion_synergies", json!({ "champion": opgg_champ(ally), "my_position": sp, "synergy_position": pos })).await;
                }
            }
            None
        };
        let (tier_txt, syn_txt) = tokio::join!(tier_fut, syn_fut);
        let norm_pos = match raw_pos.as_str() {
            "MIDDLE" => "MID".to_string(),
            "BOTTOM" => "ADC".to_string(),
            "UTILITY" => "SUPPORT".to_string(),
            _ => raw_pos,
        };
        let tier_list: Vec<Value> = tier_txt
            .as_deref()
            .map(parse_opgg_tier_list)
            .unwrap_or_default()
            .into_iter()
            .map(|mut r| {
                r["position"] = json!(norm_pos);
                r
            })
            .collect();
        let synergies = syn_txt.as_deref().map(parse_opgg_synergies).unwrap_or_default();
        if tier_list.is_empty() && synergies.is_empty() {
            return None;
        }
        Some(json!({
            "source": "opgg",
            "sources": ["OP.GG", "Data Dragon", "CDragon"],
            "updatedAt": now_ms(),
            "position": pos,
            "tierList": tier_list,
            "synergies": synergies,
        }))
    }

    async fn fetch_opgg_pro_builds(&self, champ_id: &str, champ_key: Option<&str>) -> Vec<Value> {
        let Some(lb_txt) = self.opgg_mcp_call("lol_list_champion_leaderboard", json!({ "champion": opgg_champ(champ_id), "region": "KR" })).await else {
            return vec![];
        };
        let leaders = parse_opgg_leaderboard(&lb_txt);
        if leaders.is_empty() {
            return vec![];
        }
        let futs = leaders.into_iter().map(|p| {
            let eng = self.clone();
            let ck = champ_key.map(|s| s.to_string());
            async move {
                let gn = p["gameName"].as_str()?;
                let tl = p["tagLine"].as_str()?;
                let m_txt = eng.opgg_mcp_call("lol_list_summoner_matches", json!({
                    "game_name": gn,
                    "tag_line": tl,
                    "region": "KR",
                    "limit": 5,
                    "desired_output_fields": ["data.game_history[].{created_at,participants[].{champion_id,position,team_key,items[],summoner.{game_name},stats.{result,kill,death,assist}}}"]
                })).await?;
                let mut m = ck.as_deref().and_then(|k| parse_opgg_pro_match(&m_txt, Some(k))).or_else(|| parse_opgg_pro_match(&m_txt, None))?;
                m["name"] = json!(gn);
                m["tagLine"] = json!(tl);
                m["region"] = json!("KR");
                m["profileImageUrl"] = p["profileImageUrl"].clone();
                m["tier"] = p["tier"].clone();
                m["lp"] = p["lp"].clone();
                Some(m)
            }
        });
        futures_util::future::join_all(futs).await.into_iter().flatten().collect()
    }

    async fn fetch_opgg_build(&self, champ_id: &str, position: &str, mode: &str, champ_key: Option<&str>) -> Option<Value> {
        let is_aram = mode.to_uppercase().contains("ARAM");
        let game_mode = if is_aram { "aram" } else if mode == "Flexible" { "flex" } else { "ranked" };
        let pos = if is_aram { "mid" } else { let p = opgg_pos(position); if p == "all" { "mid" } else { p } };
        let fields = json!([
            "champion", "position",
            "data.summary.average_stats.{play,win_rate,pick_rate,ban_rate,kda,tier,rank}",
            "data.summary.positions[].counters[].{champion_id,champion_name,play,win}",
            "data.core_items.{ids[],ids_names[],play,win,pick_rate}",
            "data.boots.{ids[],ids_names[],play,win,pick_rate}",
            "data.starter_items.{ids[],ids_names[],play,win,pick_rate}",
            "data.last_items[].{ids[],ids_names[],play,win,pick_rate}",
            "data.fourth_items[].{ids[],ids_names[],play,win,pick_rate}",
            "data.summoner_spells.{ids[],ids_names[],play,win,pick_rate}",
            "data.runes.{primary_page_id,primary_rune_ids[],secondary_page_id,secondary_rune_ids[],stat_mod_ids[],play,win,pick_rate}",
            "data.skills.{order[],play,win,pick_rate}",
            "data.skill_masteries.{ids[],play,win,pick_rate}"
        ]);
        let oc = opgg_champ(champ_id);
        let main_fut = self.opgg_mcp_call("lol_get_champion_analysis", json!({ "champion": oc, "position": pos, "game_mode": game_mode, "desired_output_fields": fields }));
        let master_fut = async {
            if !is_aram {
                self.opgg_mcp_call("lol_get_champion_analysis", json!({
                    "champion": opgg_champ(champ_id),
                    "position": pos,
                    "game_mode": game_mode,
                    "tier": "master_plus",
                    "desired_output_fields": ["data.core_items.{ids[],ids_names[],play,win,pick_rate}", "data.boots.{ids[],ids_names[],play,win,pick_rate}"]
                })).await
            } else {
                None
            }
        };
        let aug_fut = async {
            if is_aram {
                if let Some(id) = champ_key.and_then(|k| k.parse::<u64>().ok()).filter(|&n| n > 0) {
                    return self.opgg_mcp_call("lol_list_aram_augments", json!({ "champion_id": id })).await;
                }
            }
            None
        };
        let pro_fut = async {
            let pk = format!("pro:{champ_id}");
            let hit = {
                let g = self.inner.lock().unwrap();
                g.build_cache.get(&pk).filter(|e| e.at.elapsed() < Duration::from_secs(1800)).map(|e| e.data.clone())
            };
            if let Some(v) = hit {
                return v.as_array().cloned().unwrap_or_default();
            }
            let pros = self.fetch_opgg_pro_builds(champ_id, champ_key).await;
            if !pros.is_empty() {
                self.inner.lock().unwrap().build_cache.insert(pk, CacheEntry { at: Instant::now(), data: Value::Array(pros.clone()) });
            }
            pros
        };

        let (text, master_text, aug_text, pro_builds) = tokio::join!(main_fut, master_fut, aug_fut, pro_fut);
        let mut parsed = text.as_deref().and_then(parse_opgg_analysis)?;
        if let Some(mp) = master_text.as_deref().and_then(parse_opgg_analysis) {
            if mp["core"].is_object() && mp["core"]["ids"] != parsed["core"]["ids"] {
                parsed["altCore"] = json!({ "core": mp["core"], "boots": mp["boots"] });
            }
        }
        if !pro_builds.is_empty() {
            parsed["proBuilds"] = json!(pro_builds);
        }
        let augs = aug_text.as_deref().map(|t| parse_opgg_aram_augments(t, 12)).unwrap_or_default();
        if !augs.is_empty() {
            parsed["augments"] = json!(augs);
        }
        Some(parsed)
    }

    async fn fetch_opgg_summoner_scout(&self, riot_id: &str, region: &str, champ_key: Option<&str>) -> Option<Value> {
        let hash = riot_id.rfind('#')?;
        if hash == 0 || hash + 1 >= riot_id.len() {
            return None;
        }
        let gn = riot_id[..hash].trim();
        let tl = riot_id[hash + 1..].trim();
        let txt = self.opgg_mcp_call("lol_get_summoner_profile", json!({
            "game_name": gn,
            "tag_line": tl,
            "region": if region.is_empty() { "LAS" } else { region },
            "desired_output_fields": [
                "data.summoner.level",
                "data.summoner.profile_image_url",
                "data.summoner.league_stats[].{game_type,win,lose,is_hot_streak,tier_info.{tier,division,lp}}",
                "data.summoner.most_champions.champion_stats[].{id,play,win,lose,kill,death,assist,minion_kill}"
            ]
        })).await?;
        let p = parse_opgg_summoner_profile(&txt, champ_key)?;
        Some(json!({
            "riotId": riot_id,
            "level": p["level"],
            "profileImageUrl": p["profileImageUrl"],
            "solo": p["solo"],
            "flex": p["flex"],
            "champMastery": Value::Null,
            "topMastery": [],
            "champStats": p["champStats"],
            "topChamps": p["topChamps"],
            "totalSeasonGames": p["totalSeasonGames"],
            "source": "opgg",
        }))
    }

    pub async fn handle_request(&self, method: &str, pathname: &str, query: &str, body: Option<Value>) -> (u16, Value) {
        let params: HashMap<String, String> = url::form_urlencoded::parse(query.as_bytes()).into_owned().collect();

        if pathname == "/bridge/state" {
            return (200, self.snapshot());
        }
        if pathname == "/bridge/live/fast" {
            return match self.active_player().await {
                Some(active) => (200, active),
                None => (404, json!({ "error": "Sin partida en curso." })),
            };
        }
        if pathname == "/bridge/meta/counters" {
            let champ = params.get("champion").map(|s| s.trim().to_string()).unwrap_or_default();
            if champ.is_empty() {
                return (400, json!({ "error": "Falta el campeón." }));
            }
            let pos = match opgg_pos(params.get("position").map(|s| s.as_str()).unwrap_or("MID")) {
                "all" => "MID".to_string(),
                p => p.to_uppercase(),
            };
            let key = format!("counters:{champ}:{pos}");
            let patch = self.inner.lock().unwrap().current_patch.clone();
            if let CacheHit::Fresh(v) | CacheHit::Stale(v) = self.disk_cache.get(&key, 6 * 3600_000, 24 * 3600_000, patch.as_deref()) {
                return (200, v);
            }
            // La guía trae todos los enfrentamientos del campeón; el rival indicado solo afecta a los consejos.
            let foil = if champ.eq_ignore_ascii_case("Garen") { "Darius" } else { "Garen" };
            let text = self.opgg_mcp_call("lol_get_lane_matchup_guide", json!({
                "my_champion": opgg_champ(&champ),
                "opponent_champion": opgg_champ(foil),
                "position": pos,
            })).await;
            let Some(parsed) = text.as_deref().and_then(parse_opgg_counters) else {
                return (404, json!({ "error": "Sin enfrentamientos disponibles." }));
            };
            self.disk_cache.set(&key, &parsed, patch.as_deref());
            return (200, parsed);
        }
        if pathname == "/bridge/demo" && method == "POST" {
            let on = body.as_ref().and_then(|b| b["on"].as_bool()).unwrap_or(false);
            let mut g = self.inner.lock().unwrap();
            g.demo_started_at = if on { Some(g.demo_started_at.unwrap_or_else(now_ms)) } else { None };
            return (200, json!({ "demo": g.demo_started_at.is_some() }));
        }
        if pathname == "/bridge/result/dismiss" && method == "POST" {
            let mut g = self.inner.lock().unwrap();
            if let Some(id) = g.result.as_ref().and_then(|r| r["gameId"].as_str()).map(|s| s.to_string()) {
                g.dismissed_ids.insert(id);
            }
            g.result = None;
            return (200, json!({ "ok": true }));
        }
        if pathname == "/bridge/meta/picks" {
            let pos = params.get("position").map(|s| s.trim().to_string()).unwrap_or_else(|| "MID".into());
            let ally = params.get("ally").map(|s| s.trim().to_string()).unwrap_or_default();
            let ally_pos = params.get("allyPos").map(|s| s.trim().to_string()).unwrap_or_default();
            let refresh = params.get("refresh").map(|s| s == "1").unwrap_or(false);
            let key = format!("picks:{pos}:{ally}:{ally_pos}");
            let mem_hit = {
                let g = self.inner.lock().unwrap();
                g.build_cache.get(&key).cloned()
            };
            let cur_patch = self.inner.lock().unwrap().current_patch.clone();
            if !refresh {
                if let Some(ref h) = mem_hit {
                    if h.at.elapsed() < Duration::from_secs(1800) {
                        return (200, h.data.clone());
                    }
                }
                match self.disk_cache.get(&key, 30 * 60_000, 24 * 3600_000, cur_patch.as_deref()) {
                    CacheHit::Fresh(v) => {
                        let mut g = self.inner.lock().unwrap();
                        insert_bounded(&mut g.build_cache, key, v.clone(), 80);
                        return (200, v);
                    }
                    CacheHit::Stale(v) => {
                        // SWR: devuelve al instante y refresca en segundo plano sin duplicar llamadas.
                        if let Some(guard) = self.acquire_inflight(&key) {
                            let eng = self.clone();
                            let k = key.clone();
                            let patch_bg = cur_patch.clone();
                            tauri::async_runtime::spawn(async move {
                                let _guard = guard;
                                if let Some(data) = eng.fetch_opgg_picks(&pos, &ally, &ally_pos).await {
                                    eng.disk_cache.set(&k, &data, patch_bg.as_deref());
                                    let mut g = eng.inner.lock().unwrap();
                                    insert_bounded(&mut g.build_cache, k, data, 80);
                                }
                            });
                        }
                        return (200, v);
                    }
                    CacheHit::Miss => {}
                }
            }
            if let Some(data) = self.fetch_opgg_picks(&pos, &ally, &ally_pos).await {
                self.disk_cache.set(&key, &data, cur_patch.as_deref());
                let mut g = self.inner.lock().unwrap();
                insert_bounded(&mut g.build_cache, key, data.clone(), 80);
                return (200, data);
            }
            if let Some(h) = mem_hit {
                return (200, h.data);
            }
            return (404, json!({ "error": "Sin tier list disponible para este rol." }));
        }
        if pathname == "/bridge/meta/mode-eval" {
            let raw_champs: Vec<String> = params.get("champions").unwrap_or(&String::new()).split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).take(12).collect();
            if raw_champs.is_empty() {
                return (400, json!({ "error": "Faltan campeones." }));
            }
            let mode = params.get("mode").map(|s| s.trim().to_string()).unwrap_or_else(|| "ARAM".into());
            let pos = params.get("position").map(|s| s.trim().to_string()).unwrap_or_else(|| "MID".into());
            let futs = raw_champs.into_iter().map(|c| {
                let eng = self.clone();
                let m = mode.clone();
                let p = pos.clone();
                async move {
                    let key = format!("eval:{c}:{m}:{p}");
                    let hit = { eng.inner.lock().unwrap().build_cache.get(&key).filter(|e| e.at.elapsed() < Duration::from_secs(900)).map(|e| e.data.clone()) };
                    if let Some(v) = hit {
                        return Some((c, v));
                    }
                    let is_aram = m.to_uppercase().contains("ARAM");
                    let gm = if is_aram { "aram" } else if m == "Flexible" { "flex" } else { "ranked" };
                    let op = if is_aram { "mid" } else { let x = opgg_pos(&p); if x == "all" { "mid" } else { x } };
                    let txt = eng.opgg_mcp_call("lol_get_champion_analysis", json!({ "champion": opgg_champ(&c), "position": op, "game_mode": gm, "desired_output_fields": ["champion", "data.summary.average_stats.{play,win_rate,pick_rate,ban_rate,kda,tier,rank}"] })).await?;
                    let parsed = parse_opgg_analysis(&txt)?;
                    let sum = parsed.get("summary").filter(|v| v.is_object())?;
                    let mut obj = sum.clone();
                    obj["champion"] = json!(c);
                    obj["mode"] = json!(gm);
                    insert_bounded(&mut eng.inner.lock().unwrap().build_cache, key, obj.clone(), 80);
                    Some((c, obj))
                }
            });
            let mut results = serde_json::Map::new();
            for item in futures_util::future::join_all(futs).await.into_iter().flatten() {
                results.insert(item.0, item.1);
            }
            return (200, json!({ "mode": mode, "results": results }));
        }
        if pathname == "/bridge/meta/augments" {
            let ck = params.get("championKey").map(|s| s.trim()).unwrap_or("");
            if ck.is_empty() {
                return (400, json!({ "error": "Falta el championKey." }));
            }
            let key = format!("aug:{ck}");
            let hit = { self.inner.lock().unwrap().build_cache.get(&key).filter(|e| e.at.elapsed() < Duration::from_secs(1800)).map(|e| e.data.clone()) };
            if let Some(v) = hit {
                return (200, json!({ "augments": v }));
            }
            let augs = self.fetch_opgg_augments_bilingual(ck).await;
            let val = Value::Array(augs);
            if val.as_array().is_some_and(|a| !a.is_empty()) {
                insert_bounded(&mut self.inner.lock().unwrap().build_cache, key, val.clone(), 80);
            }
            return (200, json!({ "augments": val }));
        }
        if pathname == "/bridge/meta/build" {
            let champ = params.get("champion").map(|s| s.trim().to_string()).unwrap_or_default();
            if champ.is_empty() {
                return (400, json!({ "error": "Falta el campeón." }));
            }
            let ck = params.get("championKey").map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            let pos = params.get("position").map(|s| s.trim().to_string()).unwrap_or_else(|| "MID".into());
            let mode = params.get("mode").map(|s| s.trim().to_string()).unwrap_or_else(|| "Solo/Dúo".into());
            // «build2»: descarta lo guardado cuando las runas llegaban vacías.
            let key = format!("build2:{champ}:{}:{pos}:{mode}", ck.as_deref().unwrap_or(""));
            let hit = { self.inner.lock().unwrap().build_cache.get(&key).filter(|e| e.at.elapsed() < Duration::from_secs(1800)).map(|e| e.data.clone()) };
            if let Some(v) = hit {
                return (200, v);
            }
            let cur_patch = self.inner.lock().unwrap().current_patch.clone();
            match self.disk_cache.get(&key, 30 * 60_000, 24 * 3600_000, cur_patch.as_deref()) {
                CacheHit::Fresh(v) => {
                    insert_bounded(&mut self.inner.lock().unwrap().build_cache, key, v.clone(), 80);
                    return (200, v);
                }
                CacheHit::Stale(v) => {
                    if let Some(guard) = self.acquire_inflight(&key) {
                        let eng = self.clone();
                        let k = key.clone();
                        let patch_bg = cur_patch.clone();
                        tauri::async_runtime::spawn(async move {
                            let _guard = guard;
                            if let Some(data) = eng.fetch_opgg_build(&champ, &pos, &mode, ck.as_deref()).await {
                                eng.disk_cache.set(&k, &data, patch_bg.as_deref());
                                insert_bounded(&mut eng.inner.lock().unwrap().build_cache, k, data, 80);
                            }
                        });
                    }
                    return (200, v);
                }
                CacheHit::Miss => {}
            }
            if let Some(data) = self.fetch_opgg_build(&champ, &pos, &mode, ck.as_deref()).await {
                self.disk_cache.set(&key, &data, cur_patch.as_deref());
                let mut g = self.inner.lock().unwrap();
                insert_bounded(&mut g.build_cache, key, data.clone(), 80);
                return (200, data);
            }
            return (404, json!({ "error": "Sin datos en vivo para esta combinación." }));
        }
        if pathname == "/bridge/meta/matchup" {
            let champ = params.get("champion").map(|s| s.trim()).unwrap_or("");
            let opp = params.get("opponent").map(|s| s.trim()).unwrap_or("");
            let pos = params.get("position").map(|s| s.trim()).unwrap_or("MID");
            if champ.is_empty() || opp.is_empty() {
                return (400, json!({ "error": "Faltan los campeones del enfrentamiento." }));
            }
            let norm_pos = {
                let p = opgg_pos(pos);
                if p == "all" { "MID".to_string() } else { p.to_uppercase() }
            };
            let ckey = format!("mup:{champ}:{opp}:{norm_pos}");
            let hit = { self.inner.lock().unwrap().build_cache.get(&ckey).filter(|e| e.at.elapsed() < Duration::from_secs(900)).map(|e| e.data.clone()) };
            if let Some(v) = hit {
                return (200, v);
            }
            let Some(txt) = self.opgg_mcp_call("lol_get_lane_matchup_guide", json!({
                "my_champion": opgg_champ(champ),
                "opponent_champion": opgg_champ(opp),
                "position": norm_pos,
                "lang": "es_ES",
            })).await else {
                return (502, json!({ "error": "No se pudo consultar la guía de enfrentamiento." }));
            };
            let Some(parsed) = parse_opgg_lane_matchup(&txt, opp) else {
                return (404, json!({ "error": "Sin guía disponible para este duelo." }));
            };
            {
                let mut g = self.inner.lock().unwrap();
                insert_bounded(&mut g.build_cache, ckey, parsed.clone(), 80);
            }
            return (200, parsed);
        }
        if pathname == "/bridge/lcu/import-runes" && method == "POST" {
            let Some(b) = body else {
                return (400, json!({ "error": "Datos de runas inválidos." }));
            };
            let name = b["name"].as_str().unwrap_or("VeyraLoL").trim().chars().take(30).collect::<String>();
            let primary_style = b["primaryStyleId"].as_u64().unwrap_or(0);
            let sub_style = b["subStyleId"].as_u64().unwrap_or(0);
            let mut perks: Vec<u64> = b["selectedPerkIds"]
                .as_array()
                .map(|a| a.iter().filter_map(|x| x.as_u64()).filter(|&id| id > 0).collect())
                .unwrap_or_default();
            if perks.len() == 6 {
                perks.extend_from_slice(&[5008, 5008, 5001]);
            }
            if primary_style == 0 || sub_style == 0 || perks.len() != 9 {
                return (400, json!({ "error": "La página de runas está incompleta." }));
            }
            let (ps, pj) = self.lcu_get("/lol-perks/v1/pages").await;
            if ps == 0 {
                return (503, json!({ "error": "Abre League of Legends para exportar las runas." }));
            }
            // Solo reemplaza automáticamente una página creada previamente por VeyraLoL.
            let previous = pj.as_ref().and_then(|v| v.as_array()).and_then(|arr| {
                arr.iter()
                    .find(|p| p["isEditable"].as_bool() == Some(true) && p["name"].as_str().map(|n| n.starts_with("VeyraLoL")).unwrap_or(false))
                    .cloned()
            });
            if let Some(id) = previous.as_ref().and_then(|p| p["id"].as_u64()) {
                let _ = self.lcu_request("DELETE", &format!("/lol-perks/v1/pages/{id}"), None).await;
            }
            let (cs, cj) = self.lcu_request("POST", "/lol-perks/v1/pages", Some(json!({
                "name": name,
                "primaryStyleId": primary_style,
                "subStyleId": sub_style,
                "selectedPerkIds": perks,
                "current": true,
            }))).await;
            if cs == 200 || cs == 201 {
                return (200, json!({ "ok": true, "name": name }));
            }
            // Si el cliente rechaza la página nueva, se devuelve la anterior para no dejarte sin runas.
            if let Some(old) = previous {
                let _ = self.lcu_request("POST", "/lol-perks/v1/pages", Some(json!({
                    "name": old["name"],
                    "primaryStyleId": old["primaryStyleId"],
                    "subStyleId": old["subStyleId"],
                    "selectedPerkIds": old["selectedPerkIds"],
                    "current": true,
                }))).await;
            }
            let max_msg = cj
                .as_ref()
                .and_then(|v| v["message"].as_str())
                .map(|m| m.to_lowercase())
                .unwrap_or_default();
            if max_msg.contains("max") || max_msg.contains("limit") || cs == 409 {
                return (409, json!({ "error": "No tienes ranuras libres de runas. Libera una página o renombra una a 'VeyraLoL' para actualizarla sin perder tus páginas." }));
            }
            return (502, json!({ "error": "El cliente de LoL rechazó la página de runas (revisa que estés fuera de partida o tengas una ranura libre)." }));
        }
        if pathname == "/bridge/lcu/import-items" && method == "POST" {
            let Some(b) = body else {
                return (400, json!({ "error": "Datos de objetos inválidos." }));
            };
            let title = b["title"].as_str().unwrap_or("VeyraLoL").trim().chars().take(48).collect::<String>();
            let champ_id = b["championId"].as_u64().unwrap_or(0);
            let map_id = b["mapId"].as_u64().unwrap_or(11);
            let formatted_blocks: Vec<Value> = b["blocks"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|blk| {
                            let bt = blk["type"].as_str().unwrap_or("Objetos");
                            let items: Vec<Value> = blk["items"]
                                .as_array()
                                .map(|ia| {
                                    ia.iter()
                                        .filter_map(|x| x.as_u64())
                                        .filter(|&id| id > 0)
                                        .map(|id| json!({ "id": id.to_string(), "count": 1 }))
                                        .collect()
                                })
                                .unwrap_or_default();
                            if items.is_empty() {
                                None
                            } else {
                                Some(json!({ "type": bt, "items": items }))
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            if formatted_blocks.is_empty() {
                return (400, json!({ "error": "No hay objetos válidos para exportar." }));
            }
            let (ms, mj) = self.lcu_get("/lol-summoner/v1/current-summoner").await;
            if ms != 200 || mj.is_none() {
                return (503, json!({ "error": "Abre League of Legends para exportar los objetos." }));
            }
            let me = mj.unwrap();
            let summoner_id = me["summonerId"].as_u64().unwrap_or(0);
            let account_id = me["accountId"].as_u64().unwrap_or(summoner_id);
            if summoner_id == 0 {
                return (502, json!({ "error": "No se pudo leer tu cuenta en el cliente de LoL." }));
            }
            let path = format!("/lol-item-sets/v1/item-sets/{summoner_id}/sets");
            let (gs, existing_opt) = self.lcu_get(&path).await;
            if gs != 200 || existing_opt.is_none() {
                return (502, json!({ "error": "No se pudieron leer tus conjuntos de objetos actuales. Se canceló la exportación para no sobrescribirlos." }));
            }
            let mut sets: Vec<Value> = existing_opt
                .as_ref()
                .and_then(|v| v["itemSets"].as_array())
                .map(|arr| {
                    arr.iter()
                        .filter(|s| s["title"].as_str() != Some(title.as_str()))
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            let uid = format!("veyralol-{champ_id}-{map_id}");
            sets.push(json!({
                "uid": uid,
                "title": title,
                "mode": "any",
                "map": if map_id == 12 { "HA" } else { "SR" },
                "type": "custom",
                "sortrank": 1,
                "startedFrom": "blank",
                "associatedChampions": if champ_id > 0 { json!([champ_id]) } else { json!([]) },
                "associatedMaps": [map_id],
                "blocks": formatted_blocks,
            }));
            let (ps, _) = self.lcu_request("PUT", &path, Some(json!({
                "accountId": account_id,
                "itemSets": sets,
                "timestamp": now_ms(),
            }))).await;
            if ps == 200 || ps == 201 || ps == 204 {
                return (200, json!({ "ok": true, "title": title }));
            }
            return (502, json!({ "error": "El cliente de LoL no permitió guardar el conjunto de objetos." }));
        }
        if pathname == "/bridge/lcu/import-spells" && method == "POST" {
            let Some(b) = body else {
                return (400, json!({ "error": "Hechizos inválidos." }));
            };
            let s1 = b["spell1Id"].as_u64().unwrap_or(0);
            let s2 = b["spell2Id"].as_u64().unwrap_or(0);
            if s1 == 0 || s2 == 0 {
                return (400, json!({ "error": "Faltan los IDs de hechizos." }));
            }
            let (cs, _) = self.lcu_request("PATCH", "/lol-champ-select/v1/session/my-selection", Some(json!({
                "spell1Id": s1,
                "spell2Id": s2,
            }))).await;
            if cs == 200 || cs == 204 {
                return (200, json!({ "ok": true }));
            }
            if cs == 0 {
                return (503, json!({ "error": "Abre League of Legends para aplicar hechizos." }));
            }
            return (409, json!({ "error": "Solo puedes aplicar hechizos durante la selección de campeones." }));
        }
        if pathname == "/bridge/lcu/me" {
            let (ms, mj) = self.lcu_get("/lol-summoner/v1/current-summoner").await;
            if ms != 200 || mj.is_none() {
                return (404, json!({ "error": "Abre el cliente de League of Legends para cargar tu perfil automáticamente." }));
            }
            let me = mj.unwrap();
            let puuid = me["puuid"].as_str().map(|s| s.to_string());
            let (r_res, m_res, h_res) = tokio::join!(
                self.lcu_get("/lol-ranked/v1/current-ranked-stats"),
                self.lcu_get("/lol-champion-mastery/v1/local-player/champion-mastery"),
                self.lcu_get("/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=19"),
            );
            let ranked = if r_res.0 == 200 { r_res.1.as_ref().map(parse_lcu_ranked).unwrap_or_else(|| json!({ "solo": null, "flex": null })) } else { json!({ "solo": null, "flex": null }) };
            let mut mastery_raw = m_res.1.as_ref().and_then(|v| v.as_array()).cloned().unwrap_or_default();
            mastery_raw.sort_by(|a, b| b["championPoints"].as_u64().unwrap_or(0).cmp(&a["championPoints"].as_u64().unwrap_or(0)));
            let mastery: Vec<Value> = mastery_raw
                .into_iter()
                .take(8)
                .map(|m| json!({
                    "championKey": m["championId"].as_u64().map(|x| x.to_string()).unwrap_or_default(),
                    "level": m["championLevel"].as_u64().unwrap_or(0),
                    "points": m["championPoints"].as_u64().unwrap_or(0),
                }))
                .collect();
            let matches = if h_res.0 == 200 { h_res.1.as_ref().map(|v| parse_lcu_match_list(v, puuid.as_deref())).unwrap_or_default() } else { vec![] };
            let rid = riot_id_of(me["gameName"].as_str().or_else(|| me["displayName"].as_str()), me["tagLine"].as_str());
            return (200, json!({
                "source": "lcu",
                "riotId": rid,
                "puuid": puuid,
                "level": me["summonerLevel"].as_u64(),
                "profileIconId": me["profileIconId"].as_u64(),
                "solo": ranked["solo"],
                "flex": ranked["flex"],
                "mastery": mastery,
                "matches": matches,
            }));
        }
        if pathname == "/bridge/lcu/match" {
            let gid = params.get("gameId").map(|s| s.trim()).unwrap_or("");
            if gid.len() < 4 || gid.len() > 20 || !gid.chars().all(|c| c.is_ascii_digit()) {
                return (400, json!({ "error": "ID de partida inválido." }));
            }
            let ckey = format!("match:{gid}");
            let hit = { self.inner.lock().unwrap().build_cache.get(&ckey).filter(|e| e.at.elapsed() < Duration::from_secs(1800)).map(|e| e.data.clone()) };
            if let Some(v) = hit {
                return (200, v);
            }
            let match_path = format!("/lol-match-history/v1/games/{gid}");
            let ((ms, mj), (gs, gj)) = tokio::join!(
                self.lcu_get("/lol-summoner/v1/current-summoner"),
                self.lcu_get(&match_path)
            );
            if gs != 200 || gj.is_none() {
                return (404, json!({ "error": "Abre el cliente de League of Legends para cargar el detalle completo de esta partida." }));
            }
            let puuid = if ms == 200 { mj.as_ref().and_then(|m| m["puuid"].as_str()).map(|s| s.to_string()) } else { None };
            let Some(detail) = gj.as_ref().and_then(|g| parse_lcu_match_detail(g, puuid.as_deref())) else {
                return (404, json!({ "error": "No se pudo leer el detalle de la partida." }));
            };
            insert_bounded(&mut self.inner.lock().unwrap().build_cache, ckey, detail.clone(), 80);
            return (200, detail);
        }
        if pathname == "/bridge/riot/scout" && method == "POST" {
            let region = body
                .as_ref()
                .and_then(|b| b["region"].as_str())
                .filter(|r| routing_for(r).is_some())
                .unwrap_or("LAS")
                .to_string();
            let list = body.as_ref().and_then(|b| b["players"].as_array()).cloned().unwrap_or_default();
            let items: Vec<(String, String, Option<String>)> = list
                .into_iter()
                .take(10)
                .filter_map(|it| {
                    let rid = it["riotId"].as_str()?.trim().to_string();
                    if rid.is_empty() {
                        return None;
                    }
                    let ckey = it["championKey"].as_str().map(|s| s.to_string()).unwrap_or_default();
                    let pu = it["puuid"].as_str().map(|s| s.to_string());
                    Some((rid, ckey, pu))
                })
                .collect();

            let mut results: HashMap<String, Value> = HashMap::new();
            let mut used_lcu = false;
            let (lcu_conn, puuid_map) = {
                let g = self.inner.lock().unwrap();
                (g.lcu_connected, g.session_puuids.clone())
            };

            if lcu_conn {
                let futs = items.iter().map(|(rid, _, pu)| {
                    let eng = self.clone();
                    let low = rid.to_lowercase();
                    let resolved_pu = pu.clone().or_else(|| puuid_map.get(&low).cloned()).or_else(|| low.split('#').next().and_then(|b| puuid_map.get(b).cloned()));
                    let r_orig = rid.clone();
                    async move {
                        let puuid = resolved_pu?;
                        let ck = format!("lcu:{puuid}");
                        let hit = { eng.inner.lock().unwrap().scout_cache.get(&ck).filter(|e| e.at.elapsed() < Duration::from_secs(300)).map(|e| e.data.clone()) };
                        if let Some(mut v) = hit {
                            v["riotId"] = json!(r_orig);
                            return Some((low, v));
                        }
                        let enc: String = url::form_urlencoded::byte_serialize(puuid.as_bytes()).collect();
                        let ranked_path = format!("/lol-ranked/v1/ranked-stats/{enc}");
                        let recent_path = format!("/lol-match-history/v1/products/lol/{enc}/matches?begIndex=0&endIndex=19");
                        let ((st, j), (hs, hj)) = tokio::join!(eng.lcu_get(&ranked_path), eng.lcu_get(&recent_path));
                        if st == 200 {
                            if let Some(jv) = j {
                                let rk = parse_lcu_ranked(&jv);
                                let entry = json!({ "riotId": r_orig, "level": null, "solo": rk["solo"], "flex": rk["flex"], "champMastery": null, "topMastery": [], "source": "lcu", "recent": recent_games(if hs == 200 { hj.as_ref() } else { None }, &puuid) });
                                insert_bounded(&mut eng.inner.lock().unwrap().scout_cache, ck, entry.clone(), 120);
                                return Some((low, entry));
                            }
                        }
                        None
                    }
                });
                for item in futures_util::future::join_all(futs).await.into_iter().flatten() {
                    results.insert(item.0, item.1);
                    used_lcu = true;
                }
            }

            let mut used_opgg = false;
            let opgg_targets: Vec<&(String, String, Option<String>)> = items.iter().filter(|(rid, _, _)| rid.contains('#')).collect();
            for chunk in opgg_targets.chunks(5) {
                let futs = chunk.iter().map(|(rid, ckey, _)| {
                    let eng = self.clone();
                    let r_str = rid.clone();
                    let c_str = ckey.clone();
                    let reg = region.clone();
                    async move {
                        let low = r_str.to_lowercase();
                        let ck = format!("opgg:{reg}:{low}:{c_str}");
                        let hit = { eng.inner.lock().unwrap().scout_cache.get(&ck).filter(|e| e.at.elapsed() < Duration::from_secs(600)).map(|e| e.data.clone()) };
                        let data = if let Some(v) = hit {
                            Some(v)
                        } else {
                            let d = eng.fetch_opgg_summoner_scout(&r_str, &reg, if c_str.is_empty() { None } else { Some(&c_str) }).await;
                            if let Some(ref dv) = d {
                                insert_bounded(&mut eng.inner.lock().unwrap().scout_cache, ck, dv.clone(), 120);
                            }
                            d
                        };
                        data.map(|d| (low, d))
                    }
                });
                for (low, mut data) in futures_util::future::join_all(futs).await.into_iter().flatten() {
                    if let Some(prev) = results.get(&low) {
                        if !prev["solo"].is_null() {
                            data["solo"] = prev["solo"].clone();
                        }
                        if !prev["flex"].is_null() {
                            data["flex"] = prev["flex"].clone();
                        }
                        data["recent"] = prev["recent"].clone();
                    }
                    results.insert(low, data);
                    used_opgg = true;
                }
            }

            if !used_lcu && !used_opgg {
                return (412, json!({ "error": "No se pudieron consultar los perfiles en este momento." }));
            }
            let src = if used_opgg { "opgg" } else { "lcu" };
            return (200, json!({ "results": results, "partial": false, "source": src }));
        }
        if pathname == "/bridge/tracker/trending" {
            let region = params.get("region").map(|s| s.trim().to_uppercase()).filter(|r| routing_for(r).is_some()).unwrap_or_else(|| "LAS".into());
            let ckey = format!("trktrend:{region}");
            let hit = { self.inner.lock().unwrap().scout_cache.get(&ckey).filter(|e| e.at.elapsed() < Duration::from_secs(1800)).map(|e| e.data.clone()) };
            if let Some(v) = hit {
                return (200, v);
            }
            match self.disk_cache.get(&ckey, 30 * 60_000, 12 * 3600_000, None) {
                CacheHit::Fresh(v) => {
                    insert_bounded(&mut self.inner.lock().unwrap().scout_cache, ckey, v.clone(), 120);
                    return (200, v);
                }
                CacheHit::Stale(v) => {
                    if let Some(guard) = self.acquire_inflight(&ckey) {
                        let eng = self.clone();
                        let k = ckey.clone();
                        let reg = region.clone();
                        tauri::async_runtime::spawn(async move {
                            let _guard = guard;
                            let fields = json!([
                                "champion", "region", "leaderboard[].rank",
                                "leaderboard[].summoner.{game_name,tagline,level,profile_image_url}",
                                "leaderboard[].summoner.league_stats[].{game_type,win,lose,is_hot_streak}",
                                "leaderboard[].summoner.league_stats[].tier_info.{tier,division,lp}"
                            ]);
                            let f1 = eng.opgg_mcp_call("lol_list_champion_leaderboard", json!({ "region": &reg, "champion": "AHRI", "desired_output_fields": &fields }));
                            let f2 = eng.opgg_mcp_call("lol_list_champion_leaderboard", json!({ "region": &reg, "champion": "YASUO", "desired_output_fields": &fields }));
                            let f3 = eng.opgg_mcp_call("lol_list_champion_leaderboard", json!({ "region": &reg, "champion": "JINX", "desired_output_fields": &fields }));
                            let (r1, r2, r3) = tokio::join!(f1, f2, f3);
                            let mut combined = Vec::new();
                            let mut seen = HashSet::new();
                            for (txt_opt, champ) in [(r1, "Ahri"), (r2, "Yasuo"), (r3, "Jinx")] {
                                if let Some(txt) = txt_opt {
                                    for item in parse_opgg_trending_leaders(&txt, champ, &reg) {
                                        let key = item["riotId"].as_str().unwrap_or("").to_lowercase();
                                        if !key.is_empty() && seen.insert(key) { combined.push(item); }
                                    }
                                }
                            }
                            if !combined.is_empty() {
                                let tier_rank = |t: &str| match t { "CHALLENGER" => 0, "GRANDMASTER" => 1, "MASTER" => 2, "DIAMOND" => 3, "EMERALD" => 4, _ => 5 };
                                combined.sort_by(|a, b| tier_rank(a["tier"].as_str().unwrap_or("")).cmp(&tier_rank(b["tier"].as_str().unwrap_or(""))).then_with(|| b["lp"].as_u64().unwrap_or(0).cmp(&a["lp"].as_u64().unwrap_or(0))));
                                combined.truncate(9);
                                let payload = json!({ "region": reg, "updatedAt": now_ms(), "players": combined });
                                eng.disk_cache.set(&k, &payload, None);
                                insert_bounded(&mut eng.inner.lock().unwrap().scout_cache, k, payload, 120);
                            }
                        });
                    }
                    return (200, v);
                }
                CacheHit::Miss => {}
            }
            let fields = json!([
                "champion",
                "region",
                "leaderboard[].rank",
                "leaderboard[].summoner.{game_name,tagline,level,profile_image_url}",
                "leaderboard[].summoner.league_stats[].{game_type,win,lose,is_hot_streak}",
                "leaderboard[].summoner.league_stats[].tier_info.{tier,division,lp}"
            ]);
            let f1 = self.opgg_mcp_call("lol_list_champion_leaderboard", json!({ "region": &region, "champion": "AHRI", "desired_output_fields": &fields }));
            let f2 = self.opgg_mcp_call("lol_list_champion_leaderboard", json!({ "region": &region, "champion": "YASUO", "desired_output_fields": &fields }));
            let f3 = self.opgg_mcp_call("lol_list_champion_leaderboard", json!({ "region": &region, "champion": "JINX", "desired_output_fields": &fields }));
            let (r1, r2, r3) = tokio::join!(f1, f2, f3);
            let mut combined = Vec::new();
            let mut seen = HashSet::new();
            for (txt_opt, champ) in [(r1, "Ahri"), (r2, "Yasuo"), (r3, "Jinx")] {
                if let Some(txt) = txt_opt {
                    for item in parse_opgg_trending_leaders(&txt, champ, &region) {
                        let key = item["riotId"].as_str().unwrap_or("").to_lowercase();
                        if !key.is_empty() && seen.insert(key) {
                            combined.push(item);
                        }
                    }
                }
            }
            let tier_rank = |t: &str| match t {
                "CHALLENGER" => 0,
                "GRANDMASTER" => 1,
                "MASTER" => 2,
                "DIAMOND" => 3,
                "EMERALD" => 4,
                _ => 5,
            };
            combined.sort_by(|a, b| {
                let ta = tier_rank(a["tier"].as_str().unwrap_or(""));
                let tb = tier_rank(b["tier"].as_str().unwrap_or(""));
                ta.cmp(&tb).then_with(|| b["lp"].as_u64().unwrap_or(0).cmp(&a["lp"].as_u64().unwrap_or(0)))
            });
            combined.truncate(9);
            let payload = json!({
                "region": region,
                "updatedAt": now_ms(),
                "players": combined,
            });
            if !payload["players"].as_array().map(|a| a.is_empty()).unwrap_or(true) {
                self.disk_cache.set(&ckey, &payload, None);
                let mut g = self.inner.lock().unwrap();
                insert_bounded(&mut g.scout_cache, ckey, payload.clone(), 120);
            }
            return (200, payload);
        }
        if pathname == "/bridge/tracker/summoner" {
            let riot_id = params.get("riotId").map(|s| s.trim()).unwrap_or("");
            let region = params.get("region").map(|s| s.trim()).filter(|r| routing_for(r).is_some()).unwrap_or("LAS");
            let refresh = params.get("refresh").map(|s| s == "1").unwrap_or(false);
            let Some(hash) = riot_id.rfind('#').filter(|&h| h > 0 && h + 1 < riot_id.len()) else {
                return (400, json!({ "error": "Escribe el Riot ID completo con formato Nombre#TAG (ej. Jugador#LAS)." }));
            };
            let gn = riot_id[..hash].trim();
            let tl = riot_id[hash + 1..].trim();
            let ckey = format!("trk:{region}:{}", riot_id.to_lowercase());
            if !refresh {
                let hit = { self.inner.lock().unwrap().scout_cache.get(&ckey).filter(|e| e.at.elapsed() < Duration::from_secs(300)).map(|e| e.data.clone()) };
                if let Some(v) = hit {
                    return (200, v);
                }
            }
            let prof_fut = self.opgg_mcp_call("lol_get_summoner_profile", json!({
                "game_name": gn,
                "tag_line": tl,
                "region": region,
                "desired_output_fields": [
                    "data.summoner.level",
                    "data.summoner.profile_image_url",
                    "data.summoner.league_stats[].{game_type,win,lose,is_hot_streak,tier_info.{tier,division,lp}}",
                    "data.summoner.most_champions.champion_stats[].{id,play,win,lose,kill,death,assist,minion_kill}"
                ]
            }));
            let matches_fut = self.opgg_mcp_call("lol_list_summoner_matches", json!({
                "game_name": gn,
                "tag_line": tl,
                "region": region,
                "limit": 20,
                "desired_output_fields": [
                    "data.game_history[].{created_at,game_type,game_map,game_length_second,average_tier_info.{tier,division},participants[].{champion_id,position,team_key,items[],spells[],summoner.{game_name,tagline},rune.{primary_rune_id,secondary_page_id},stats.{result,kill,death,assist,minion_kill,neutral_minion_kill,gold_earned,total_damage_dealt_to_champions,total_damage_taken,total_heal,champion_level,ward_place,op_score,op_score_rank,largest_multi_kill}}}"
                ]
            }));
            let (prof_txt, matches_txt) = tokio::join!(prof_fut, matches_fut);
            let prof = prof_txt.as_deref().and_then(|t| parse_opgg_summoner_profile(t, None));
            let matches = matches_txt.as_deref().map(parse_opgg_summoner_matches).unwrap_or_default();
            if prof.is_none() && matches.is_empty() {
                return (404, json!({ "error": format!("No se encontró a {riot_id} en {region}. Revisa el nombre, TAG y región.") }));
            }
            let p = prof.unwrap_or_else(|| json!({ "profileImageUrl": null, "level": null, "solo": null, "flex": null, "topChamps": [], "totalSeasonGames": 0 }));
            let payload = json!({
                "source": "opgg",
                "riotId": format!("{gn}#{tl}"),
                "region": region,
                "level": p["level"],
                "profileImageUrl": p["profileImageUrl"],
                "solo": p["solo"],
                "flex": p["flex"],
                "topChamps": p["topChamps"],
                "totalSeasonGames": p["totalSeasonGames"],
                "matches": matches,
                "fetchedAt": now_ms(),
            });
            {
                let mut g = self.inner.lock().unwrap();
                insert_bounded(&mut g.scout_cache, ckey, payload.clone(), 120);
            }
            return (200, payload);
        }
        if pathname == "/bridge/tracker/match" {
            let gid = params.get("gameId").map(|s| s.trim()).unwrap_or("");
            let created_at = params.get("createdAt").map(|s| s.trim()).unwrap_or("");
            let region = params.get("region").map(|s| s.trim()).filter(|r| routing_for(r).is_some()).unwrap_or("LAS");
            let focus = params.get("focusRiotId").map(|s| s.trim()).unwrap_or("");
            if gid.is_empty() || created_at.is_empty() {
                return (400, json!({ "error": "Faltan datos de la partida para cargar el detalle." }));
            }
            let ckey = format!("trkm:{region}:{gid}:{focus}");
            let hit = { self.inner.lock().unwrap().build_cache.get(&ckey).filter(|e| e.at.elapsed() < Duration::from_secs(1800)).map(|e| e.data.clone()) };
            if let Some(v) = hit {
                return (200, v);
            }
            // Una partida terminada nunca cambia: guardamos en disco hasta 7 días.
            if let CacheHit::Fresh(v) = self.disk_cache.get(&ckey, 7 * 24 * 3600_000, 7 * 24 * 3600_000, None) {
                insert_bounded(&mut self.inner.lock().unwrap().build_cache, ckey, v.clone(), 80);
                return (200, v);
            }
            let mut args = json!({
                "region": region,
                "game_id": gid,
                "created_at": created_at,
                "desired_output_fields": [
                    "data.game_detail.{created_at,game_length_second,game_map,game_type}",
                    "data.game_detail.teams[].{key,banned_champions[],game_stat.{baron_kill,champion_kill,dragon_kill,gold_earned,inhibitor_kill,is_win,rift_herald_kill,tower_kill}}",
                    "data.game_detail.teams[].participants[].{champion_id,is_target,items[],position,spells[],team_key}",
                    "data.game_detail.teams[].participants[].summoner.{game_name,tagline}",
                    "data.game_detail.teams[].participants[].stats.{assist,champion_level,death,gold_earned,kill,minion_kill,neutral_minion_kill,result,total_damage_dealt_to_champions,total_damage_taken,total_heal,ward_place,vision_wards_bought_in_game}"
                ]
            });
            if focus.contains('#') {
                args["focus_riot_id"] = json!(focus);
            }
            let Some(txt) = self.opgg_mcp_call("lol_get_summoner_game_detail", args).await else {
                return (502, json!({ "error": "No se pudo consultar el detalle de esta partida." }));
            };
            let Some(detail) = parse_opgg_game_detail(&txt, gid) else {
                return (404, json!({ "error": "Detalle de partida no disponible." }));
            };
            self.disk_cache.set(&ckey, &detail, None);
            {
                let mut g = self.inner.lock().unwrap();
                insert_bounded(&mut g.build_cache, ckey, detail.clone(), 80);
            }
            return (200, detail);
        }
        if pathname == "/bridge/cache/stats" && method == "GET" {
            let (disk_files, disk_bytes) = self.disk_cache.stats();
            let (mem_builds, mem_scouts) = {
                let g = self.inner.lock().unwrap();
                (g.build_cache.len(), g.scout_cache.len())
            };
            return (200, json!({
                "diskFiles": disk_files,
                "diskBytes": disk_bytes,
                "memBuilds": mem_builds,
                "memScouts": mem_scouts,
            }));
        }
        if pathname == "/bridge/cache/clear" && method == "POST" {
            let removed_disk = self.disk_cache.clear();
            let removed_mem = {
                let mut g = self.inner.lock().unwrap();
                let total = g.build_cache.len() + g.scout_cache.len();
                g.build_cache.clear();
                g.scout_cache.clear();
                g.cdragon_aug_cache = None;
                total
            };
            return (200, json!({ "ok": true, "removedDisk": removed_disk, "removedMem": removed_mem }));
        }
        (404, json!({ "error": "Ruta desconocida." }))
    }
}

#[cfg(test)]
mod tests {
    use super::{install_path_from_yaml, keep_after_failure, BridgeEngine};

    #[test]
    fn tolerates_short_local_api_outages() {
        let mut fails = 0;
        assert!(keep_after_failure(0, true, &mut fails));
        assert!(keep_after_failure(0, true, &mut fails));
        assert!(!keep_after_failure(0, true, &mut fails));
        assert!(!keep_after_failure(404, true, &mut fails));
        assert!(!keep_after_failure(0, false, &mut fails));
        assert!(keep_after_failure(0, true, &mut fails));
        assert!(!keep_after_failure(200, true, &mut fails));
        assert_eq!(fails, 0);
    }
    use std::path::PathBuf;
    use crate::updater::{check_for_updates, UpdateState};
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    #[test]
    fn reads_install_path_from_riot_metadata() {
        let yaml = "auto_patching_enabled_by_player: false\nproduct_install_full_path: \"G:/Juegos/League of Legends\"\n";
        assert_eq!(install_path_from_yaml(yaml), Some(PathBuf::from("G:/Juegos/League of Legends")));
        assert_eq!(install_path_from_yaml("otra: cosa"), None);
    }

    #[tokio::test]
    #[ignore]
    async fn live_endpoints_smoke_test() {
        let eng = BridgeEngine::new(std::env::temp_dir().join("veyralol-smoke-test"));

        let (st_demo, demo_res) = eng.handle_request("POST", "/bridge/demo", "", Some(json!({ "on": true }))).await;
        assert_eq!(st_demo, 200);
        assert_eq!(demo_res["demo"], json!(true));
        let (st_state, snap) = eng.handle_request("GET", "/bridge/state", "", None).await;
        assert_eq!(st_state, 200);
        assert_eq!(snap["live"]["players"].as_array().map(|a| a.len()), Some(10));

        let (st_picks, picks) = eng.handle_request("GET", "/bridge/meta/picks", "position=ALL", None).await;
        assert_eq!(st_picks, 200);
        let tl = picks["tierList"].as_array().expect("tierList");
        assert!(tl.len() >= 100, "expected >= 100 champs, got {}", tl.len());
        let roles: std::collections::HashSet<&str> = tl.iter().filter_map(|x| x["position"].as_str()).collect();
        assert!(roles.len() >= 4, "expected multiple roles, got {:?}", roles);

        let (st_build, build) = eng.handle_request("GET", "/bridge/meta/build", "champion=Ahri&position=MID&mode=Solo/D%C3%BAo", None).await;
        assert_eq!(st_build, 200);
        assert!(!build["core"]["ids"].as_array().unwrap().is_empty());
        assert!(!build["skills"]["order"].as_array().unwrap().is_empty());

        let (st_aug, aug) = eng.handle_request("GET", "/bridge/meta/augments", "championKey=53", None).await;
        assert_eq!(st_aug, 200);
        let augs = aug["augments"].as_array().expect("augments");
        assert!(augs.len() >= 130, "expected >= 130 augments, got {}", augs.len());

        let up = Arc::new(Mutex::new(UpdateState::new("1.2.0".into())));
        let up_res = check_for_updates(up, eng.public_client.clone(), true).await;
        assert!(up_res.error.is_none(), "unexpected updater error: {:?}", up_res.error);
        assert!(up_res.status == "up-to-date" || up_res.status == "available", "unexpected status: {}", up_res.status);

        let (st_tr, tr) = eng.handle_request("GET", "/bridge/tracker/trending", "region=LAS", None).await;
        assert_eq!(st_tr, 200);
        assert!(!tr["players"].as_array().expect("trending players").is_empty(), "expected trending LAS players");

        let (st_mup, mup) = eng.handle_request("GET", "/bridge/meta/matchup", "champion=Ahri&opponent=Zed&position=MID", None).await;
        assert_eq!(st_mup, 200);
        assert_eq!(mup["opponent"], json!("Zed"));

        // Se usa el primer destacado público del momento: ninguna identidad queda fija en el código.
        let rid = tr["players"][0]["riotId"].as_str().expect("riotId").to_string();
        let rid_q: String = url::form_urlencoded::byte_serialize(rid.as_bytes()).collect();
        let (st_cnt, cnt) = eng.handle_request("GET", "/bridge/meta/counters", "champion=Darius&position=TOP", None).await;
        assert_eq!(st_cnt, 200, "{cnt}");
        assert!(cnt["counters"].as_object().unwrap().len() > 20);

        let (st_trk, trk) = eng.handle_request("GET", "/bridge/tracker/summoner", &format!("riotId={rid_q}&region=LAS"), None).await;
        assert_eq!(st_trk, 200);
        let t_matches = trk["matches"].as_array().expect("tracker matches");
        assert!(!t_matches.is_empty(), "expected matches");
        let gid = t_matches[0]["id"].as_str().unwrap();
        let cat = t_matches[0]["createdAt"].as_str().unwrap();
        let q = format!(
            "gameId={}&createdAt={}&region=LAS&focusRiotId={}",
            url::form_urlencoded::byte_serialize(gid.as_bytes()).collect::<String>(),
            url::form_urlencoded::byte_serialize(cat.as_bytes()).collect::<String>(),
            rid_q,
        );
        let (st_det, det) = eng.handle_request("GET", "/bridge/tracker/match", &q, None).await;
        assert_eq!(st_det, 200);
        assert_eq!(det["players"].as_array().map(|a| a.len()), Some(10));
    }
}
