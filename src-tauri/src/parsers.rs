use regex::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use unicode_normalization::UnicodeNormalization;

pub fn num_f64(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}

pub fn num_u64(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_i64().filter(|&x| x >= 0).map(|x| x as u64)).or_else(|| v.as_f64().filter(|x| x.is_finite() && *x >= 0.0).map(|x| x as u64))
}

pub fn riot_id_of(name: Option<&str>, tag: Option<&str>) -> String {
    let n = name.unwrap_or("").trim();
    if n.is_empty() {
        return String::new();
    }
    match tag.map(|t| t.trim()).filter(|t| !t.is_empty()) {
        Some(t) => format!("{n}#{t}"),
        None => n.to_string(),
    }
}

pub fn resolve_queue_name(qid: Option<u64>, is_custom: bool, g_mode: &str, desc: &str) -> Option<String> {
    if is_custom {
        return Some("Personalizada".to_string());
    }
    if let Some(id) = qid {
        let lbl = match id {
            400 | 430 => Some("Normal"),
            420 => Some("Solo/Dúo"),
            440 => Some("Flexible"),
            450 => Some("ARAM"),
            480 | 490 => Some("Rápida"),
            900 => Some("ARURF"),
            830..=890 => Some("Coop vs IA"),
            1700 => Some("Arena"),
            1900 => Some("URF"),
            2000 => Some("Tutorial"),
            2300 | 2400 => Some("ARAM Caos"),
            _ => None,
        };
        if let Some(s) = lbl {
            return Some(s.to_string());
        }
    }
    let up_desc = desc.to_uppercase();
    let up_mode = g_mode.to_uppercase();
    if up_desc.contains("CAOS") || up_desc.contains("MAYHEM") || up_mode == "KIWI" {
        return Some("ARAM Caos".to_string());
    }
    if up_mode == "CHERRY" || up_desc.contains("ARENA") {
        return Some("Arena".to_string());
    }
    if up_mode == "ARAM" || up_desc.contains("ARAM") {
        return Some("ARAM".to_string());
    }
    if up_desc.contains("BOT") || up_desc.contains("COOP") || up_desc.contains("INTRO") {
        return Some("Coop vs IA".to_string());
    }
    if up_mode == "URF" || up_mode == "ULTBOOK" {
        return Some(up_mode);
    }
    None
}

pub fn parse_lobby(lobby: &Value) -> Option<Value> {
    let obj = lobby.as_object()?;
    let cfg = obj.get("gameConfig").and_then(|v| v.as_object());
    let is_custom = cfg.and_then(|c| c.get("isCustom")).and_then(|v| v.as_bool()).unwrap_or(false);

    let parse_member = |m: &Value, fallback_team: u64| -> Value {
        let name = m["riotIdGameName"].as_str().or_else(|| m["summonerName"].as_str());
        let tag = m["riotIdTagLine"].as_str();
        let team = if m["teamId"].as_u64() == Some(200) || fallback_team == 200 { 200 } else { 100 };
        json!({
            "riotId": riot_id_of(name, tag),
            "puuid": m.get("puuid").and_then(|v| v.as_str()),
            "team": team,
            "bot": m["isBot"].as_bool().unwrap_or(false),
        })
    };

    let mut players: Vec<Value> = Vec::new();
    if is_custom {
        if let Some(c) = cfg {
            if let Some(arr) = c.get("customTeam100").and_then(|v| v.as_array()) {
                players.extend(arr.iter().map(|m| parse_member(m, 100)));
            }
            if let Some(arr) = c.get("customTeam200").and_then(|v| v.as_array()) {
                players.extend(arr.iter().map(|m| parse_member(m, 200)));
            }
        }
    } else if let Some(arr) = obj.get("members").and_then(|v| v.as_array()) {
        players.extend(arr.iter().map(|m| parse_member(m, m["teamId"].as_u64().unwrap_or(100))));
    }

    let spectators: Vec<Value> = cfg
        .and_then(|c| c.get("customSpectators"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .map(|m| parse_member(m, 0))
                .filter(|p| !p["bot"].as_bool().unwrap_or(false) && !p["riotId"].as_str().unwrap_or("").is_empty())
                .collect()
        })
        .unwrap_or_default();

    players.retain(|p| !p["bot"].as_bool().unwrap_or(false) && !p["riotId"].as_str().unwrap_or("").is_empty());
    if players.is_empty() && spectators.is_empty() {
        return None;
    }

    let qid = cfg.and_then(|c| c.get("queueId")).and_then(num_u64);
    let gmode = cfg.and_then(|c| c.get("gameMode")).and_then(|v| v.as_str()).unwrap_or("");
    let map_id = cfg.and_then(|c| c.get("mapId")).and_then(num_u64);
    let queue_name = resolve_queue_name(qid, is_custom, gmode, "").or_else(|| if is_custom { Some("Personalizada".to_string()) } else { None });

    Some(json!({
        "isCustom": is_custom,
        "mapId": map_id,
        "queueId": qid,
        "queueName": queue_name,
        "players": players,
        "spectators": spectators,
    }))
}

pub fn parse_champ_select(cs: &Value, session: Option<&Value>) -> Option<Value> {
    let cs_obj = cs.as_object()?;
    let mut by_puuid: HashMap<String, String> = HashMap::new();
    let gd = session.and_then(|s| s.get("gameData"));
    if let Some(gd_val) = gd {
        for key in ["teamOne", "teamTwo"] {
            if let Some(list) = gd_val.get(key).and_then(|v| v.as_array()) {
                for p in list {
                    let id = riot_id_of(
                        p["riotIdGameName"].as_str().or_else(|| p["summonerName"].as_str()),
                        p["riotIdTagLine"].as_str(),
                    );
                    if let (Some(puuid), true) = (p["puuid"].as_str(), !id.is_empty()) {
                        by_puuid.insert(puuid.to_string(), id);
                    }
                }
            }
        }
    }

    let mut actions: Vec<&Value> = Vec::new();
    if let Some(outer) = cs_obj.get("actions").and_then(|v| v.as_array()) {
        for item in outer {
            if let Some(inner) = item.as_array() {
                actions.extend(inner.iter());
            } else {
                actions.push(item);
            }
        }
    }

    let pick_done: HashSet<u64> = actions
        .iter()
        .filter(|a| a["type"].as_str() == Some("pick") && a["completed"].as_bool().unwrap_or(false) && a["championId"].as_u64().unwrap_or(0) > 0)
        .filter_map(|a| a["actorCellId"].as_u64())
        .collect();

    let phase = cs_obj.get("timer").and_then(|t| t["phase"].as_str()).unwrap_or("PLANNING");

    let map_member = |m: &Value, team: u64| -> Value {
        let cid = m["championId"].as_u64().filter(|&x| x > 0).or_else(|| m["championPickIntent"].as_u64().filter(|&x| x > 0)).unwrap_or(0);
        // Riot prohíbe identificar a quien el juego oculta: sin nombre ni puuid para esos huecos.
        let hidden = m["nameVisibilityType"].as_str() == Some("HIDDEN");
        let puuid = m["puuid"].as_str().filter(|_| !hidden);
        let mut rid = riot_id_of(
            m["riotIdGameName"].as_str().or_else(|| m["gameName"].as_str()),
            m["riotIdTagLine"].as_str().or_else(|| m["tagLine"].as_str()),
        );
        if hidden {
            rid.clear();
        }
        if rid.is_empty() {
            if let Some(p) = puuid {
                if let Some(found) = by_puuid.get(p) {
                    rid = found.clone();
                }
            }
        }
        let pos = m["assignedPosition"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && *s != "NONE")
            .map(|s| s.to_uppercase());
        let cell_id = m["cellId"].as_u64().unwrap_or(0);
        let completed = m["championId"].as_u64().unwrap_or(0) > 0 && (pick_done.contains(&cell_id) || phase == "FINALIZATION");
        let spells: Vec<u64> = [m["spell1Id"].as_u64(), m["spell2Id"].as_u64()].into_iter().flatten().filter(|&x| x > 0).collect();

        json!({
            "cellId": cell_id,
            "team": team,
            "puuid": puuid,
            "riotId": rid,
            "championKey": if cid > 0 { Some(cid.to_string()) } else { None },
            "hidden": hidden,
            "completed": completed,
            "position": pos,
            "spells": spells,
        })
    };

    let my_team: Vec<Value> = cs_obj.get("myTeam").and_then(|v| v.as_array()).map(|a| a.iter().map(|m| map_member(m, 100)).collect()).unwrap_or_default();
    let their_team: Vec<Value> = cs_obj.get("theirTeam").and_then(|v| v.as_array()).map(|a| a.iter().map(|m| map_member(m, 200)).collect()).unwrap_or_default();
    if my_team.is_empty() && their_team.is_empty() {
        return None;
    }

    let clean_bans = |v: Option<&Value>| -> Vec<String> {
        v.and_then(|x| x.as_array())
            .map(|a| a.iter().filter_map(|n| n.as_u64().filter(|&x| x > 0).map(|x| x.to_string())).collect())
            .unwrap_or_default()
    };

    let mut my_bans = clean_bans(cs_obj.get("bans").and_then(|b| b.get("myTeamBans")));
    let mut their_bans = clean_bans(cs_obj.get("bans").and_then(|b| b.get("theirTeamBans")));
    if my_bans.is_empty() && their_bans.is_empty() {
        let my_cells: HashSet<u64> = my_team.iter().filter_map(|m| m["cellId"].as_u64()).collect();
        for a in actions {
            if a["type"].as_str() == Some("ban") && a["completed"].as_bool().unwrap_or(false) {
                if let Some(cid) = a["championId"].as_u64().filter(|&x| x > 0) {
                    let actor = a["actorCellId"].as_u64().unwrap_or(0);
                    if my_cells.contains(&actor) {
                        my_bans.push(cid.to_string());
                    } else {
                        their_bans.push(cid.to_string());
                    }
                }
            }
        }
    }

    let is_custom = cs_obj.get("isCustomGame").and_then(|v| v.as_bool()).or_else(|| gd.and_then(|g| g["isCustomGame"].as_bool())).unwrap_or(false);
    let qid = gd.and_then(|g| g["queue"]["id"].as_u64());
    let bench_enabled = cs_obj.get("benchEnabled").and_then(|v| v.as_bool()).unwrap_or(false);
    let g_mode = gd
        .and_then(|g| g["queue"]["gameMode"].as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(if bench_enabled { "ARAM" } else { "CLASSIC" });
    let q_desc = gd.and_then(|g| g["queue"]["description"].as_str().or_else(|| g["queue"]["name"].as_str())).unwrap_or("");
    let bench_champs: Vec<String> = cs_obj
        .get("benchChampions")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|b| b["championId"].as_u64().filter(|&x| x > 0).map(|x| x.to_string())).collect())
        .unwrap_or_default();

    let time_left_ms = cs_obj.get("timer").and_then(|t| t["adjustedTimeLeftInPhase"].as_f64()).unwrap_or(0.0);
    let time_left_sec = (time_left_ms / 1000.0).ceil().max(0.0) as u64;
    let queue_name = resolve_queue_name(qid, is_custom, g_mode, q_desc).or_else(|| if bench_enabled { Some("ARAM".to_string()) } else { None });

    Some(json!({
        "isCustom": is_custom,
        "phase": phase,
        "timeLeftSec": time_left_sec,
        "localCellId": cs_obj.get("localPlayerCellId").and_then(|v| v.as_u64()),
        "queueId": qid,
        "queueName": queue_name,
        "gameMode": g_mode,
        "benchEnabled": bench_enabled,
        "benchChampions": bench_champs,
        "myTeam": my_team,
        "theirTeam": their_team,
        "bans": { "myTeam": my_bans, "theirTeam": their_bans },
    }))
}

#[derive(Default)]
struct TeamAccum {
    kills: u64,
    gold: u64,
    towers: u64,
    inhibs: u64,
    dragons: Vec<String>,
    barons: u64,
    heralds: u64,
    grubs: u64,
}

impl TeamAccum {
    fn to_json(&self) -> Value {
        json!({
            "kills": self.kills,
            "gold": self.gold,
            "towers": self.towers,
            "inhibs": self.inhibs,
            "dragons": self.dragons,
            "barons": self.barons,
            "heralds": self.heralds,
            "grubs": self.grubs,
        })
    }
}

pub fn parse_live(data: &Value) -> Option<Value> {
    let all_players = data.get("allPlayers")?.as_array()?;
    let mut blue = TeamAccum::default();
    let mut red = TeamAccum::default();
    let mut by_name: HashMap<String, u64> = HashMap::new();
    static SPELL_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let spell_rx = SPELL_RX.get_or_init(|| Regex::new(r"SummonerSpell_(\w+?)_DisplayName").unwrap());
    let mut players = Vec::with_capacity(all_players.len());

    for p in all_players {
        let team: u64 = if p["team"].as_str() == Some("CHAOS") { 200 } else { 100 };
        let mut raw_items: Vec<(u64, u64, u64, u64)> = p["items"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|i| {
                        let id = num_u64(&i["itemID"]).filter(|&x| x > 0)?;
                        let count = num_u64(&i["count"]).unwrap_or(1);
                        let price = num_u64(&i["price"]).unwrap_or(0);
                        let slot = num_u64(&i["slot"]).unwrap_or(0);
                        Some((slot, id, count, price))
                    })
                    .collect()
            })
            .unwrap_or_default();
        raw_items.sort_by_key(|x| x.0);
        let item_gold: u64 = raw_items.iter().map(|x| x.3 * x.2).sum();
        let items: Vec<Value> = raw_items.iter().map(|x| json!({ "id": x.1, "count": x.2 })).collect();

        let rid = p["riotId"]
            .as_str()
            .map(|s| s.to_string())
            .unwrap_or_else(|| riot_id_of(p["riotIdGameName"].as_str().or_else(|| p["summonerName"].as_str()), p["riotIdTagLine"].as_str()));

        let k = num_u64(&p["scores"]["kills"]).unwrap_or(0);
        if team == 200 {
            red.kills += k;
            red.gold += item_gold;
        } else {
            blue.kills += k;
            blue.gold += item_gold;
        }

        for cand in [
            p["riotIdGameName"].as_str(),
            p["summonerName"].as_str(),
            Some(rid.as_str()),
            rid.split('#').next(),
        ] {
            if let Some(n) = cand.filter(|s| !s.is_empty()) {
                by_name.insert(n.to_lowercase(), team);
            }
        }

        let pos = p["position"].as_str().filter(|s| !s.is_empty() && *s != "NONE");
        let mut spells = Vec::new();
        for skey in ["summonerSpellOne", "summonerSpellTwo"] {
            if let Some(raw) = p["summonerSpells"][skey]["rawDisplayName"].as_str() {
                if let Some(cap) = spell_rx.captures(raw) {
                    spells.push(cap[1].to_string());
                }
            }
        }

        players.push(json!({
            "riotId": rid,
            "championName": p["championName"],
            "rawChampion": p["rawChampionName"],
            "skinId": num_u64(&p["skinID"]).unwrap_or(0),
            "team": team,
            "bot": p["isBot"].as_bool().unwrap_or(false),
            "k": num_u64(&p["scores"]["kills"]),
            "d": num_u64(&p["scores"]["deaths"]),
            "a": num_u64(&p["scores"]["assists"]),
            "cs": num_u64(&p["scores"]["creepScore"]),
            "level": num_u64(&p["level"]),
            "dead": p["isDead"].as_bool().unwrap_or(false),
            "position": pos,
            "wards": num_f64(&p["scores"]["wardScore"]),
            "spells": spells,
            "items": items,
            "itemGold": item_gold,
        }));
    }

    let ap = data.get("activePlayer");
    let me = ap
        .and_then(|a| {
            a["riotId"]
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| Some(riot_id_of(a["riotIdGameName"].as_str(), a["riotIdTagLine"].as_str())))
        })
        .filter(|s| !s.is_empty());

    let events = data["events"]["Events"].as_array().cloned().unwrap_or_default();
    let mut feed: Vec<Value> = Vec::new();
    let mut end_result: Option<&str> = None;
    let mut last_dragon_kill_at: Option<f64> = None;
    let mut last_baron_kill_at: Option<f64> = None;
    let mut last_herald_kill_at: Option<f64> = None;
    let mut inhibs_down: HashMap<String, Value> = HashMap::new();

    for e in &events {
        let ev_name = e["EventName"].as_str().unwrap_or("");
        let ev_time = num_f64(&e["EventTime"]).unwrap_or(0.0);
        if ev_name == "GameEnd" {
            end_result = e["Result"].as_str();
        }
        let killer_team = by_name.get(&e["KillerName"].as_str().unwrap_or("").to_lowercase()).copied();
        let structure = e["TurretKilled"].as_str().or_else(|| e["InhibKilled"].as_str()).unwrap_or("");
        let structure_team = if structure.contains("_T1_") {
            Some(200)
        } else if structure.contains("_T2_") {
            Some(100)
        } else {
            killer_team
        };

        let (kind, team) = match ev_name {
            "TurretKilled" => ("tower", structure_team),
            "InhibKilled" => ("inhib", structure_team),
            "DragonKill" => ("dragon", killer_team),
            "BaronKill" => ("baron", killer_team),
            "HeraldKill" => ("herald", killer_team),
            "HordeKill" => ("grub", killer_team),
            _ => continue,
        };
        if kind == "dragon" {
            last_dragon_kill_at = Some(last_dragon_kill_at.map_or(ev_time, |prev| prev.max(ev_time)));
        } else if kind == "baron" {
            last_baron_kill_at = Some(last_baron_kill_at.map_or(ev_time, |prev| prev.max(ev_time)));
        } else if kind == "herald" {
            last_herald_kill_at = Some(last_herald_kill_at.map_or(ev_time, |prev| prev.max(ev_time)));
        } else if kind == "inhib" && !structure.is_empty() {
            let destroyed_team: u64 = if structure.contains("_T1_") { 100 } else { 200 };
            let lane = if structure.contains("_L1") || structure.contains("_L_") {
                "TOP"
            } else if structure.contains("_R1") || structure.contains("_R_") {
                "BOT"
            } else {
                "MID"
            };
            inhibs_down.insert(
                structure.to_string(),
                json!({
                    "structure": structure,
                    "team": destroyed_team,
                    "lane": lane,
                    "killedAt": ev_time,
                }),
            );
        }
        let Some(tid) = team else { continue };
        let t = if tid == 200 { &mut red } else { &mut blue };
        match kind {
            "tower" => t.towers += 1,
            "inhib" => t.inhibs += 1,
            "dragon" => t.dragons.push(e["DragonType"].as_str().unwrap_or("").to_string()),
            "baron" => t.barons += 1,
            "herald" => t.heralds += 1,
            _ => t.grubs += 1,
        }
        if kind != "grub" {
            let mut item = json!({
                "t": ev_time.round() as i64,
                "kind": kind,
                "team": tid,
            });
            if kind == "dragon" {
                item["detail"] = json!(e["DragonType"].as_str().unwrap_or(""));
            }
            feed.push(item);
        }
    }
    let inhibs_vec: Vec<Value> = inhibs_down.into_values().collect();

    let mut winner_team: Option<u64> = None;
    if let (Some(res), Some(ref me_id)) = (end_result, &me) {
        if res == "Win" || res == "Lose" {
            if let Some(mine) = players.iter().find(|p| p["riotId"].as_str() == Some(me_id.as_str())).and_then(|p| p["team"].as_u64()) {
                winner_team = Some(if res == "Win" { mine } else if mine == 100 { 200 } else { 100 });
            }
        }
    }

    let feed_len = feed.len();
    if feed_len > 8 {
        feed = feed.split_off(feed_len - 8);
    }

    let game_time = num_f64(&data["gameData"]["gameTime"]).unwrap_or(0.0);
    Some(json!({
        "gameTime": game_time,
        "stage": game_stage(&events, game_time),
        "gameMode": data["gameData"]["gameMode"],
        "me": me,
        "active": ap.and_then(parse_active_player),
        "players": players,
        "teams": { "blue": blue.to_json(), "red": red.to_json() },
        "objectives": {
            "lastDragonKillAt": last_dragon_kill_at,
            "lastBaronKillAt": last_baron_kill_at,
            "lastHeraldKillAt": last_herald_kill_at,
            "inhibsDown": inhibs_vec,
        },
        "feed": feed,
        "winnerTeam": winner_team,
    }))
}

/// Sin ningún evento a estas alturas, la partida ya va en marcha y es la lista la que no ha llegado.
const STARTED_WITHOUT_EVENTS: f64 = 180.0;

/// Fase de la partida. LoL ya responde durante la pantalla de carga, con los diez jugadores y el reloj
/// parado: hasta el primer evento (`GameStart`) no hay nada en pantalla sobre lo que dibujar.
fn game_stage(events: &[Value], game_time: f64) -> &'static str {
    let is = |name: &str| events.iter().any(|e| e["EventName"].as_str() == Some(name));
    if is("GameEnd") {
        "ended"
    } else if (!events.is_empty() && game_time > 0.0) || game_time >= STARTED_WITHOUT_EVENTS {
        "playing"
    } else {
        "loading"
    }
}

/// Oro, nivel y habilidades del jugador activo (`/liveclientdata/activeplayer`).
pub fn parse_active_player(a: &Value) -> Option<Value> {
    a.get("level")?;
    let ab = a.get("abilities").filter(|x| x.is_object());
    let lv = |k: &str| ab.and_then(|x| num_u64(&x[k]["abilityLevel"])).unwrap_or(0);
    Some(json!({
        "gold": num_f64(&a["currentGold"]),
        "level": num_u64(&a["level"]),
        "abilities": ab.map(|_| json!({ "Q": lv("Q"), "W": lv("W"), "E": lv("E"), "R": lv("R") })),
        "keystone": num_u64(&a["fullRunes"]["keystone"]["id"]),
    }))
}

pub fn parse_eog(block: &Value) -> Option<Value> {
    let teams = block.get("teams")?.as_array()?;
    if teams.len() < 2 {
        return None;
    }
    let mut players = Vec::new();
    let mut winner_team: Option<u64> = None;
    for team in teams {
        if team["isWinningTeam"].as_bool().unwrap_or(false) {
            winner_team = team["teamId"].as_u64();
        }
        if let Some(ps) = team["players"].as_array() {
            for p in ps {
                let s = &p["stats"];
                let cs = num_u64(&s["MINIONS_KILLED"]).unwrap_or(0) + num_u64(&s["NEUTRAL_MINIONS_KILLED"]).unwrap_or(0);
                players.push(json!({
                    "riotId": riot_id_of(p["riotIdGameName"].as_str().or_else(|| p["summonerName"].as_str()), p["riotIdTagLine"].as_str()),
                    "puuid": p["puuid"],
                    "championKey": p["championId"].as_u64().map(|x| x.to_string()),
                    "championName": p["championName"],
                    "team": team["teamId"],
                    "bot": p["botPlayer"].as_bool().unwrap_or(false),
                    "k": num_u64(&s["CHAMPIONS_KILLED"]),
                    "d": num_u64(&s["NUM_DEATHS"]),
                    "a": num_u64(&s["ASSISTS"]),
                    "cs": cs,
                    "gold": num_u64(&s["GOLD_EARNED"]),
                    "damage": num_u64(&s["TOTAL_DAMAGE_DEALT_TO_CHAMPIONS"]),
                }));
            }
        }
    }
    let wt = winner_team?;
    if players.is_empty() {
        return None;
    }
    let qid = num_u64(&block["queueId"]);
    let is_custom = block["gameType"].as_str() == Some("CUSTOM_GAME");
    let g_mode = block["gameMode"].as_str().unwrap_or("");
    let g_type = block["gameType"].as_str().unwrap_or("");
    Some(json!({
        "gameId": block["gameId"].as_u64().map(|x| x.to_string()).or_else(|| block["gameId"].as_str().map(|s| s.to_string())),
        "source": "eog",
        "isCustom": is_custom,
        "queueId": qid,
        "queueName": resolve_queue_name(qid, is_custom, g_mode, g_type),
        "durationSec": num_u64(&block["gameLength"]),
        "earlySurrender": block["gameEndedInEarlySurrender"].as_bool().unwrap_or(false),
        "winnerTeam": wt,
        "players": players,
    }))
}

pub fn parse_history(game: &Value) -> Option<Value> {
    let parts = game.get("participants")?.as_array()?;
    if parts.is_empty() {
        return None;
    }
    let mut idents: HashMap<u64, &Value> = HashMap::new();
    if let Some(arr) = game["participantIdentities"].as_array() {
        for i in arr {
            if let Some(pid) = i["participantId"].as_u64() {
                idents.insert(pid, &i["player"]);
            }
        }
    }
    let mut winner_team: Option<u64> = None;
    if let Some(teams) = game["teams"].as_array() {
        for t in teams {
            if t["win"].as_str() == Some("Win") || t["win"].as_bool() == Some(true) {
                winner_team = t["teamId"].as_u64();
            }
        }
    }
    let mut players = Vec::with_capacity(parts.len());
    for p in parts {
        let pid = p["participantId"].as_u64().unwrap_or(0);
        let who = idents.get(&pid).copied();
        let s = &p["stats"];
        if winner_team.is_none() && s["win"].as_bool() == Some(true) {
            winner_team = p["teamId"].as_u64();
        }
        let name = who.and_then(|w| w["gameName"].as_str().or_else(|| w["summonerName"].as_str()));
        let tag = who.and_then(|w| w["tagLine"].as_str());
        let puuid = who.and_then(|w| w["puuid"].as_str());
        let cs = num_u64(&s["totalMinionsKilled"]).unwrap_or(0) + num_u64(&s["neutralMinionsKilled"]).unwrap_or(0);
        players.push(json!({
            "riotId": riot_id_of(name, tag),
            "puuid": puuid,
            "championKey": p["championId"].as_u64().map(|x| x.to_string()),
            "team": p["teamId"],
            "bot": who.and_then(|w| w["botPlayer"].as_bool()).unwrap_or(false) || p["botPlayer"].as_bool().unwrap_or(false),
            "k": num_u64(&s["kills"]),
            "d": num_u64(&s["deaths"]),
            "a": num_u64(&s["assists"]),
            "cs": cs,
            "gold": num_u64(&s["goldEarned"]),
            "damage": num_u64(&s["totalDamageDealtToChampions"]),
        }));
    }
    let wt = winner_team?;
    let qid = num_u64(&game["queueId"]);
    let is_custom = game["gameType"].as_str() == Some("CUSTOM_GAME");
    let g_mode = game["gameMode"].as_str().unwrap_or("");
    let g_type = game["gameType"].as_str().unwrap_or("");
    Some(json!({
        "gameId": game["gameId"].as_u64().map(|x| x.to_string()).or_else(|| game["gameId"].as_str().map(|s| s.to_string())),
        "source": "history",
        "isCustom": is_custom,
        "queueId": qid,
        "queueName": resolve_queue_name(qid, is_custom, g_mode, g_type),
        "durationSec": num_u64(&game["gameDuration"]),
        "earlySurrender": false,
        "winnerTeam": wt,
        "players": players,
    }))
}

pub fn parse_lcu_ranked(data: &Value) -> Value {
    let mut raw_list: Vec<&Value> = Vec::new();
    if let Some(arr) = data.get("queues").and_then(|v| v.as_array()) {
        raw_list.extend(arr.iter());
    } else if let Some(map) = data.get("queueMap").and_then(|v| v.as_object()) {
        raw_list.extend(map.values());
    }
    let pick = |qt: &str| -> Value {
        let Some(q) = raw_list.iter().find(|x| x["queueType"].as_str() == Some(qt)) else {
            return Value::Null;
        };
        let tier = q["tier"].as_str().unwrap_or("");
        if tier.is_empty() || tier == "NONE" || tier == "UNRANKED" {
            return Value::Null;
        }
        let wins = num_u64(&q["wins"]).unwrap_or(0);
        let losses = num_u64(&q["losses"]).unwrap_or(0);
        let games = wins + losses;
        let div = q["division"].as_str().filter(|d| *d != "NA").unwrap_or("");
        let prev = q["previousSeasonEndTier"].as_str().filter(|s| *s != "NONE");
        json!({
            "tier": tier,
            "rank": div,
            "lp": num_u64(&q["leaguePoints"]).unwrap_or(0),
            "wins": wins,
            "losses": losses,
            "winrate": if games > 0 { (wins as f64) / (games as f64) } else { 0.0 },
            "hotStreak": q["isHotStreak"].as_bool().unwrap_or(false),
            "prevTier": prev,
        })
    };
    json!({
        "solo": pick("RANKED_SOLO_5x5"),
        "flex": pick("RANKED_FLEX_SR"),
    })
}

pub fn parse_lcu_match_list(data: &Value, my_puuid: Option<&str>) -> Vec<Value> {
    let list = data["games"]["games"]
        .as_array()
        .or_else(|| data["games"].as_array())
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for g in list {
        let parts = g["participants"].as_array().cloned().unwrap_or_default();
        let idents = g["participantIdentities"].as_array().or_else(|| g["identity"].as_array()).cloned().unwrap_or_default();
        let mut me: Option<&Value> = None;
        if let Some(puuid) = my_puuid {
            me = parts.iter().find(|p| p["puuid"].as_str() == Some(puuid));
            if me.is_none() {
                if let Some(pid) = idents.iter().find(|i| i["player"]["puuid"].as_str() == Some(puuid)).and_then(|i| i["participantId"].as_u64()) {
                    me = parts.iter().find(|p| p["participantId"].as_u64() == Some(pid));
                }
            }
        }
        me = me.or_else(|| parts.first());
        let Some(m) = me else { continue };
        let s = &m["stats"];
        let items: Vec<u64> = ["item0", "item1", "item2", "item3", "item4", "item5", "item6"]
            .iter()
            .filter_map(|k| s[k].as_u64().filter(|&id| id > 0))
            .collect();
        let spells: Vec<u64> = [m["spell1Id"].as_u64(), m["spell2Id"].as_u64()].into_iter().flatten().filter(|&x| x > 0).collect();
        let cs = num_u64(&s["totalMinionsKilled"]).unwrap_or(0) + num_u64(&s["neutralMinionsKilled"]).unwrap_or(0);
        out.push(json!({
            "id": g["gameId"].as_u64().map(|x| x.to_string()).or_else(|| g["gameId"].as_str().map(|x| x.to_string())).unwrap_or_default(),
            "at": num_u64(&g["gameCreation"]).unwrap_or(0),
            "durationSec": num_u64(&g["gameDuration"]).unwrap_or(0),
            "queueId": num_u64(&g["queueId"]).unwrap_or(0),
            "mode": g["gameMode"].as_str().unwrap_or("CLASSIC"),
            "championKey": m["championId"].as_u64().map(|x| x.to_string()).unwrap_or_default(),
            "win": s["win"].as_bool().unwrap_or(false),
            "k": num_u64(&s["kills"]).unwrap_or(0),
            "d": num_u64(&s["deaths"]).unwrap_or(0),
            "a": num_u64(&s["assists"]).unwrap_or(0),
            "cs": cs,
            "gold": num_u64(&s["goldEarned"]).unwrap_or(0),
            "damage": num_u64(&s["totalDamageDealtToChampions"]).unwrap_or(0),
            "spells": spells,
            "firstBlood": s["firstBloodKill"].as_bool().unwrap_or(false),
            "multiKill": num_u64(&s["largestMultiKill"]).unwrap_or(0),
            "spree": num_u64(&s["largestKillingSpree"]).unwrap_or(0),
            "vision": num_u64(&s["visionScore"]).unwrap_or(0),
            "items": items,
        }));
    }
    out
}

/// Riot ID de cada amigo del cliente. Solo el nombre: ni estado, ni notas, ni grupos.
pub fn parse_lcu_friends(data: &Value) -> Vec<String> {
    let text = |v: &Value| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    data.as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| Some(format!("{}#{}", text(&f["gameName"])?, text(&f["gameTag"])?)))
        .collect()
}

pub fn parse_lcu_match_detail(g: &Value, my_puuid: Option<&str>) -> Option<Value> {
    let parts = g.get("participants")?.as_array()?;
    let mut ident_by_pid: HashMap<u64, &Value> = HashMap::new();
    if let Some(idents) = g["participantIdentities"].as_array() {
        for it in idents {
            if let Some(pid) = it["participantId"].as_u64() {
                ident_by_pid.insert(pid, &it["player"]);
            }
        }
    }
    let mut players = Vec::with_capacity(parts.len());
    for p in parts {
        let s = &p["stats"];
        let pid = p["participantId"].as_u64().unwrap_or(0);
        let pl = ident_by_pid.get(&pid).copied();
        let gn = pl.and_then(|x| x["gameName"].as_str().or_else(|| x["summonerName"].as_str())).unwrap_or("");
        let tl = pl.and_then(|x| x["tagLine"].as_str()).unwrap_or("");
        let rid = if gn.is_empty() {
            "Invocador".to_string()
        } else if tl.is_empty() {
            gn.to_string()
        } else {
            format!("{gn}#{tl}")
        };
        let items: Vec<u64> = ["item0", "item1", "item2", "item3", "item4", "item5"]
            .iter()
            .map(|k| s[k].as_u64().unwrap_or(0))
            .collect();
        let trinket = s["item6"].as_u64().unwrap_or(0);
        let puuid = p["puuid"].as_str().or_else(|| pl.and_then(|x| x["puuid"].as_str()));
        let spells: Vec<u64> = [p["spell1Id"].as_u64(), p["spell2Id"].as_u64()].into_iter().flatten().filter(|&x| x > 0).collect();
        let cs = num_u64(&s["totalMinionsKilled"]).unwrap_or(0) + num_u64(&s["neutralMinionsKilled"]).unwrap_or(0);
        players.push(json!({
            "participantId": pid,
            "teamId": if p["teamId"].as_u64() == Some(200) { 200 } else { 100 },
            "riotId": rid,
            "isMe": my_puuid.is_some() && puuid == my_puuid,
            "championKey": p["championId"].as_u64().map(|x| x.to_string()).unwrap_or_default(),
            "level": num_u64(&s["champLevel"]).unwrap_or(1),
            "role": p["timeline"]["lane"].as_str().or_else(|| p["timeline"]["role"].as_str()),
            "win": s["win"].as_bool().unwrap_or(false),
            "k": num_u64(&s["kills"]).unwrap_or(0),
            "d": num_u64(&s["deaths"]).unwrap_or(0),
            "a": num_u64(&s["assists"]).unwrap_or(0),
            "cs": cs,
            "gold": num_u64(&s["goldEarned"]).unwrap_or(0),
            "damage": num_u64(&s["totalDamageDealtToChampions"]).unwrap_or(0),
            "damageTaken": num_u64(&s["totalDamageTaken"]).unwrap_or(0),
            "heal": num_u64(&s["totalHeal"]).unwrap_or(0),
            "vision": num_u64(&s["visionScore"]).unwrap_or(0),
            "wardsPlaced": num_u64(&s["wardsPlaced"]).unwrap_or(0),
            "wardsKilled": num_u64(&s["wardsKilled"]).unwrap_or(0),
            "firstBlood": s["firstBloodKill"].as_bool().unwrap_or(false),
            "multiKill": num_u64(&s["largestMultiKill"]).unwrap_or(0),
            "spells": spells,
            "primaryRune": num_u64(&s["perk0"]),
            "secondaryStyle": num_u64(&s["perkSubStyle"]),
            "items": items,
            "trinket": trinket,
        }));
    }

    let team_arr = g["teams"].as_array().cloned().unwrap_or_default();
    let summarize = |tid: u64| -> Value {
        let t = team_arr.iter().find(|x| x["teamId"].as_u64() == Some(tid));
        let ps: Vec<&Value> = players.iter().filter(|x| x["teamId"].as_u64() == Some(tid)).collect();
        let bans: Vec<String> = t
            .and_then(|x| x["bans"].as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|b| b["championId"].as_i64().filter(|&id| id > 0).map(|id| id.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        json!({
            "teamId": tid,
            "win": t.and_then(|x| x["win"].as_str()) == Some("Win") || ps.iter().any(|x| x["win"].as_bool().unwrap_or(false)),
            "kills": ps.iter().map(|x| x["k"].as_u64().unwrap_or(0)).sum::<u64>(),
            "deaths": ps.iter().map(|x| x["d"].as_u64().unwrap_or(0)).sum::<u64>(),
            "assists": ps.iter().map(|x| x["a"].as_u64().unwrap_or(0)).sum::<u64>(),
            "gold": ps.iter().map(|x| x["gold"].as_u64().unwrap_or(0)).sum::<u64>(),
            "towers": t.and_then(|x| num_u64(&x["towerKills"])).unwrap_or(0),
            "inhibs": t.and_then(|x| num_u64(&x["inhibitorKills"])).unwrap_or(0),
            "dragons": t.and_then(|x| num_u64(&x["dragonKills"])).unwrap_or(0),
            "barons": t.and_then(|x| num_u64(&x["baronKills"])).unwrap_or(0),
            "heralds": t.and_then(|x| num_u64(&x["riftHeraldKills"])).unwrap_or(0),
            "bans": bans,
        })
    };

    Some(json!({
        "id": g["gameId"].as_u64().map(|x| x.to_string()).or_else(|| g["gameId"].as_str().map(|x| x.to_string())).unwrap_or_default(),
        "at": num_u64(&g["gameCreation"]).unwrap_or(0),
        "durationSec": num_u64(&g["gameDuration"]).unwrap_or(0),
        "queueId": num_u64(&g["queueId"]).unwrap_or(0),
        "mode": g["gameMode"].as_str().unwrap_or("CLASSIC"),
        "players": players,
        "teams": { "blue": summarize(100), "red": summarize(200) },
    }))
}

fn parse_csv_nums(s: &str) -> Vec<u64> {
    s.split(',').filter_map(|p| p.trim().parse::<u64>().ok()).filter(|&n| n > 0).collect()
}

pub fn parse_opgg_analysis(text: &str) -> Option<Value> {
    let idx = text.find("LolGetChampionAnalysis(")?;
    let body = &text[idx..];

    static CORE_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let core_rx = CORE_RX.get_or_init(|| Regex::new(r"CoreItems\(\[([0-9,\s]*)\],\[([^\]]*)\],(\d+),(\d+),([0-9.]+)\)").unwrap());
    let core_matches: Vec<(Vec<u64>, u64, u64, f64, f64)> = core_rx
        .captures_iter(body)
        .map(|c| {
            let ids = parse_csv_nums(&c[1]);
            let play = c[3].parse::<u64>().unwrap_or(0);
            let win = c[4].parse::<u64>().unwrap_or(0);
            let wr = if play > 0 { (win as f64) / (play as f64) } else { 0.0 };
            let pr = c[5].parse::<f64>().unwrap_or(0.0);
            (ids, play, win, wr, pr)
        })
        .collect();

    let to_core_json = |item: &(Vec<u64>, u64, u64, f64, f64)| {
        json!({ "ids": item.0, "play": item.1, "win": item.2, "winRate": item.3, "pickRate": item.4 })
    };

    let core = core_matches.iter().find(|c| c.0.len() >= 3);
    let boots = core_matches.iter().find(|c| c.0.len() == 1 && c.0[0] >= 3000 && c.0[0] < 3200);
    let starter = core_matches
        .iter()
        .find(|c| !c.0.is_empty() && c.0.iter().any(|&id| id < 2100 || matches!(id, 3865 | 3112 | 3184 | 2051)));
    let spells = core_matches.iter().find(|c| c.0.len() == 2 && c.0.iter().all(|&id| id > 0 && id < 60));

    let mut extra_items = Vec::new();
    let mut seen_extra = HashSet::new();
    for c in &core_matches {
        if c.0.len() == 1 && c.0[0] >= 2500 && boots.map(|b| b.0[0] != c.0[0]).unwrap_or(true) {
            if seen_extra.insert(c.0[0]) {
                extra_items.push(c.0[0]);
                if extra_items.len() >= 8 {
                    break;
                }
            }
        }
    }

    static RUNE_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    // La fuente manda la página con o sin identificador y nombres según la versión: se aceptan ambas formas.
    let rune_rx = RUNE_RX.get_or_init(|| {
        Regex::new(r#"Runes\((?:\d+,)??(\d+),(?:"[^"]*",)?\[([0-9,\s]+)\],(?:\["[^\]]*\],)?(\d+),(?:"[^"]*",)?\[([0-9,\s]+)\],(?:\["[^\]]*\],)?\[([0-9,\s]*)\],(?:\["[^\]]*\],)?(\d+),(\d+)"#).unwrap()
    });
    let runes = rune_rx.captures(body).map(|c| {
        json!({
            "primaryStyleId": c[1].parse::<u64>().unwrap_or(0),
            "primaryIds": parse_csv_nums(&c[2]),
            "secondaryStyleId": c[3].parse::<u64>().unwrap_or(0),
            "secondaryIds": parse_csv_nums(&c[4]),
            "statModIds": parse_csv_nums(&c[5]),
            "play": c[6].parse::<u64>().unwrap_or(0),
            "win": c[7].parse::<u64>().unwrap_or(0),
        })
    });

    static SKILLS_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let skills_rx = SKILLS_RX.get_or_init(|| Regex::new(r"Skills\(\[([^\]]+)\],(\d+),(\d+)").unwrap());
    let skills_cap = skills_rx.captures(body);
    let order: Vec<String> = skills_cap
        .as_ref()
        .map(|c| {
            c[1].replace('"', "")
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| matches!(s.as_str(), "Q" | "W" | "E" | "R"))
                .collect()
        })
        .unwrap_or_default();

    static MASTERY_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let mastery_rx = MASTERY_RX.get_or_init(|| Regex::new(r"SkillMasteries\(\[([^\]]+)\],(\d+),(\d+)").unwrap());
    let priority: Vec<String> = mastery_rx
        .captures(body)
        .map(|c| {
            c[1].replace('"', "")
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| matches!(s.as_str(), "Q" | "W" | "E"))
                .collect()
        })
        .unwrap_or_default();

    static AVG_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let avg_rx = AVG_RX.get_or_init(|| Regex::new(r"AverageStats\(([^)]+)\)").unwrap());
    let summary = avg_rx.captures(body).and_then(|c| {
        let p: Vec<f64> = c[1].split(',').map(|s| s.trim().parse::<f64>().unwrap_or(0.0)).collect();
        if p.len() >= 7 {
            Some(json!({ "games": p[0] as u64, "winRate": p[1], "pickRate": p[2], "banRate": p[3], "kda": p[4], "tier": p[5] as u64, "rank": p[6] as u64 }))
        } else if p.len() >= 6 {
            Some(json!({ "games": p[0] as u64, "winRate": p[1], "pickRate": p[2], "banRate": 0.0, "kda": p[3], "tier": p[4] as u64, "rank": p[5] as u64 }))
        } else {
            None
        }
    });

    static COUNTER_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let counter_rx = COUNTER_RX.get_or_init(|| Regex::new(r#"Counter\((\d+),"([^"]+)",(\d+),(\d+)\)"#).unwrap());
    let counters: Vec<Value> = counter_rx
        .captures_iter(body)
        .take(6)
        .map(|c| {
            let play = c[3].parse::<u64>().unwrap_or(0);
            let win = c[4].parse::<u64>().unwrap_or(0);
            json!({
                "championId": &c[1],
                "name": &c[2],
                "play": play,
                "win": win,
                "winRate": if play > 0 { (win as f64) / (play as f64) } else { 0.0 },
            })
        })
        .collect();

    if core.is_none() && runes.is_none() && order.is_empty() && summary.is_none() {
        return None;
    }

    let skills_json = if !order.is_empty() {
        let pri = if priority.len() == 3 {
            priority
        } else {
            vec!["Q".into(), "E".into(), "W".into()]
        };
        Some(json!({
            "order": order,
            "priority": pri,
            "play": skills_cap.as_ref().and_then(|c| c[2].parse::<u64>().ok()).unwrap_or(0),
            "win": skills_cap.as_ref().and_then(|c| c[3].parse::<u64>().ok()).unwrap_or(0),
        }))
    } else {
        None
    };

    Some(json!({
        "source": "opgg",
        "summary": summary,
        "core": core.map(to_core_json),
        "boots": boots.map(to_core_json),
        "starter": starter.map(to_core_json),
        "extraItems": extra_items,
        "spells": spells.map(|s| s.0.clone()).unwrap_or_default(),
        "runes": runes,
        "skills": skills_json,
        "counters": counters,
    }))
}

pub fn parse_opgg_tier_list(text: &str) -> Vec<Value> {
    let Some(idx) = text.find("LolListLaneMetaChampions(") else {
        return vec![];
    };
    let body = &text[idx..];
    static TIER_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let rx = TIER_RX.get_or_init(|| Regex::new(r#"(Top|Jungle|Mid|Adc|Support)\("([^"]+)",(true|false),(\d+),(\d+),(\d+),([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),(\d+),(\d+),(\d+),(\d+)\)"#).unwrap());
    rx.captures_iter(body)
        .map(|c| {
            let role = match &c[1] {
                "Top" => "TOP",
                "Jungle" => "JUNGLE",
                "Adc" => "ADC",
                "Support" => "SUPPORT",
                _ => "MID",
            };
            let play = c[4].parse::<u64>().unwrap_or(0);
            let win = c[5].parse::<u64>().unwrap_or(0);
            let wr = if play > 0 { (win as f64) / (play as f64) } else { c[7].parse::<f64>().unwrap_or(0.0) };
            json!({
                "position": role,
                "name": &c[2],
                "play": play,
                "win": win,
                "winRate": wr,
                "pickRate": c[8].parse::<f64>().unwrap_or(0.0),
                "banRate": c[10].parse::<f64>().unwrap_or(0.0),
                "kda": c[11].parse::<f64>().unwrap_or(0.0),
                "tier": c[12].parse::<u64>().unwrap_or(3),
                "rank": c[13].parse::<u64>().unwrap_or(99),
            })
        })
        .collect()
}

pub fn parse_opgg_synergies(text: &str) -> Vec<Value> {
    let Some(idx) = text.find("LolGetChampionSynergies(") else {
        return vec![];
    };
    let body = &text[idx..];
    static SYN_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let rx = SYN_RX.get_or_init(|| Regex::new(r#"Synergie\(\d+,"([^"]+)","[^"]*",(\d+),"([^"]+)","[^"]*",\d+,[^,]+,(\d+),(\d+),([0-9.]+),SynergyTierData\((\d+)"#).unwrap());
    rx.captures_iter(body)
        .map(|c| {
            let play = c[4].parse::<u64>().unwrap_or(0);
            let win = c[5].parse::<u64>().unwrap_or(0);
            let wr = if play > 0 { (win as f64) / (play as f64) } else { c[6].parse::<f64>().unwrap_or(0.0) };
            json!({
                "allyName": &c[1],
                "championId": &c[2],
                "name": &c[3],
                "play": play,
                "win": win,
                "winRate": wr,
                "tier": c[7].parse::<u64>().unwrap_or(3),
            })
        })
        .collect()
}

pub fn parse_opgg_leaderboard(text: &str) -> Vec<Value> {
    static RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let Some(idx) = text.find("LolListChampionLeaderboard(") else {
        return vec![];
    };
    let body = &text[idx..];
    let rx = RX.get_or_init(|| {
        Regex::new(r#"Leaderboard\((\d+),Summoner\(\d+,"[^"]*","[^"]*","[^"]*","([^"]+)","([^"]+)","[^"]*","[^"]*","([^"]*)",\d+,"[^"]*",\[LeagueStat\("SOLORANKED",TierInfo\("([^"]*)",[^,]*,(\d+|null)"#).unwrap()
    });
    rx.captures_iter(body)
        .take(3)
        .enumerate()
        .map(|(i, c)| {
            let lp = if &c[6] != "null" { c[6].parse::<u64>().unwrap_or(0) } else { 0 };
            let img_url = if c[4].is_empty() { Value::Null } else { json!(&c[4]) };
            json!({
                "rank": c[1].parse::<u64>().unwrap_or((i + 1) as u64),
                "gameName": &c[2],
                "tagLine": &c[3],
                "profileImageUrl": img_url,
                "tier": c[5].to_uppercase(),
                "lp": lp,
            })
        })
        .collect()
}

pub fn parse_opgg_trending_leaders(text: &str, champion: &str, region: &str) -> Vec<Value> {
    static RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let Some(idx) = text.find("LolListChampionLeaderboard(") else {
        return vec![];
    };
    let body = &text[idx..];
    let rx = RX.get_or_init(|| {
        Regex::new(
            r#"Leaderboard\((\d+),Summoner\("([^"]+)","([^"]+)",(?:"([^"]*)"|null),(\d+|null),\[LeagueStat\("SOLORANKED",TierInfo\("([^"]*)",(\d+|null),(\d+|null)\),(\d+),(\d+),(true|false)\)"#,
        )
        .unwrap()
    });
    rx.captures_iter(body)
        .take(5)
        .map(|c| {
            let gn = &c[2];
            let tl = &c[3];
            let img_url = c.get(4).map(|m| m.as_str()).filter(|s| !s.is_empty()).map(|s| json!(s)).unwrap_or(Value::Null);
            let level = c.get(5).and_then(|m| m.as_str().parse::<u64>().ok());
            let tier = c[6].to_uppercase();
            let div = c.get(7).and_then(|m| m.as_str().parse::<u64>().ok()).map(|n| match n {
                1 => "I",
                2 => "II",
                3 => "III",
                4 => "IV",
                _ => "",
            });
            let lp = c.get(8).and_then(|m| m.as_str().parse::<u64>().ok()).unwrap_or(0);
            let wins = c[9].parse::<u64>().unwrap_or(0);
            let losses = c[10].parse::<u64>().unwrap_or(0);
            let tot = wins + losses;
            let wr = if tot > 0 { wins as f64 / tot as f64 } else { 0.0 };
            let hot = &c[11] == "true";
            json!({
                "riotId": format!("{gn}#{tl}"),
                "region": region,
                "champion": champion,
                "rank": c[1].parse::<u64>().unwrap_or(0),
                "level": level,
                "profileImageUrl": img_url,
                "tier": tier,
                "division": div,
                "lp": lp,
                "wins": wins,
                "losses": losses,
                "winrate": wr,
                "hotStreak": hot,
            })
        })
        .collect()
}

pub fn parse_opgg_pro_match(text: &str, champion_key: Option<&str>) -> Option<Value> {
    static RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let idx = text.find("LolListSummonerMatches(")?;
    let body = &text[idx..];
    let rx = RX.get_or_init(|| {
        Regex::new(r#"GameHistory\("[^"]*","([^"]+)",\[Participant\(Summoner\("[^"]*"\),(\d+),"[^"]*","[^"]*",\[([0-9,\s]*)\],Stats\((\d+),(\d+),(\d+),"(WIN|LOSE)"\)\)\]\)"#).unwrap()
    });
    for c in rx.captures_iter(body) {
        if let Some(ck) = champion_key {
            if &c[2] != ck {
                continue;
            }
        }
        let items: Vec<u64> = c[3].split(',').filter_map(|s| s.trim().parse::<u64>().ok()).filter(|&n| n >= 2000).take(6).collect();
        if items.len() < 2 {
            continue;
        }
        return Some(json!({
            "createdAt": &c[1],
            "championKey": &c[2],
            "items": items,
            "k": c[4].parse::<u64>().unwrap_or(0),
            "d": c[5].parse::<u64>().unwrap_or(0),
            "a": c[6].parse::<u64>().unwrap_or(0),
            "win": &c[7] == "WIN",
        }));
    }
    None
}

pub fn parse_opgg_summoner_profile(text: &str, champion_key: Option<&str>) -> Option<Value> {
    let idx = text.find("LolGetSummonerProfile(")?;
    let body = &text[idx..];
    static HEAD_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static SOLO_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static FLEX_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let head_rx = HEAD_RX.get_or_init(|| Regex::new(r#"Summoner\((?:"([^"]*)"|null),(\d+|null),\["#).unwrap());
    let head = head_rx.captures(body)?;
    let profile_image = head.get(1).map(|m| m.as_str().to_string()).filter(|s| !s.is_empty());
    let level = head.get(2).and_then(|m| if m.as_str() == "null" { None } else { m.as_str().parse::<u64>().ok() });

    let parse_league = |rx: &Regex| -> Value {
        let Some(c) = rx.captures(body) else {
            return Value::Null;
        };
        let Some(tier_m) = c.get(1) else {
            return Value::Null;
        };
        let div = c.get(2).and_then(|m| m.as_str().parse::<u64>().ok()).map(|n| match n {
            1 => "I",
            2 => "II",
            3 => "III",
            4 => "IV",
            _ => "",
        }).unwrap_or("");
        let lp = c.get(3).and_then(|m| m.as_str().parse::<u64>().ok()).unwrap_or(0);
        let wins = c.get(4).and_then(|m| m.as_str().parse::<u64>().ok()).unwrap_or(0);
        let losses = c.get(5).and_then(|m| m.as_str().parse::<u64>().ok()).unwrap_or(0);
        let games = wins + losses;
        json!({
            "tier": tier_m.as_str().to_uppercase(),
            "rank": div,
            "lp": lp,
            "wins": wins,
            "losses": losses,
            "winrate": if games > 0 { (wins as f64) / (games as f64) } else { 0.0 },
            "hotStreak": &c[6] == "true",
        })
    };

    let solo_rx = SOLO_RX.get_or_init(|| Regex::new(r#"LeagueStat\("SOLORANKED",TierInfo\((?:"([^"]*)"|null),(\d+|null),(\d+|null)\),(\d+|null),(\d+|null),(true|false)\)"#).unwrap());
    let flex_rx = FLEX_RX.get_or_init(|| Regex::new(r#"LeagueStat\("FLEXRANKED",TierInfo\((?:"([^"]*)"|null),(\d+|null),(\d+|null)\),(\d+|null),(\d+|null),(true|false)\)"#).unwrap());
    let solo = parse_league(solo_rx);
    let flex = parse_league(flex_rx);

    static CHAMP_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let champ_rx = CHAMP_RX.get_or_init(|| Regex::new(r"ChampionStat\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)").unwrap());
    let champs: Vec<Value> = champ_rx
        .captures_iter(body)
        .map(|c| {
            let play = c[2].parse::<u64>().unwrap_or(0);
            let win = c[3].parse::<u64>().unwrap_or(0);
            let lose = c[4].parse::<u64>().unwrap_or(0);
            let k = c[5].parse::<u64>().unwrap_or(0);
            let d = c[6].parse::<u64>().unwrap_or(0);
            let a = c[7].parse::<u64>().unwrap_or(0);
            let cs = c[8].parse::<u64>().unwrap_or(0);
            let pf = play.max(1) as f64;
            json!({
                "championKey": &c[1],
                "play": play,
                "win": win,
                "lose": lose,
                "winRate": if play > 0 { (win as f64) / pf } else { 0.0 },
                "avgK": if play > 0 { ((k as f64) / pf * 10.0).round() / 10.0 } else { 0.0 },
                "avgD": if play > 0 { ((d as f64) / pf * 10.0).round() / 10.0 } else { 0.0 },
                "avgA": if play > 0 { ((a as f64) / pf * 10.0).round() / 10.0 } else { 0.0 },
                "avgCs": if play > 0 { ((cs as f64) / pf).round() as u64 } else { 0 },
            })
        })
        .collect();

    let champ_stats = champion_key
        .and_then(|ck| champs.iter().find(|c| c["championKey"].as_str() == Some(ck)).cloned());
    let total_season_games: u64 = champs.iter().map(|c| c["play"].as_u64().unwrap_or(0)).sum();
    let top_champs: Vec<Value> = champs
        .iter()
        .take(5)
        .map(|c| json!({ "championKey": c["championKey"], "play": c["play"], "win": c["win"], "winRate": c["winRate"] }))
        .collect();

    Some(json!({
        "profileImageUrl": profile_image,
        "level": level,
        "solo": solo,
        "flex": flex,
        "champStats": champ_stats,
        "topChamps": top_champs,
        "totalSeasonGames": total_season_games,
    }))
}

pub fn norm_aug(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_space = true;
    for ch in s.to_lowercase().nfd() {
        let code = ch as u32;
        if (0x0300..=0x036f).contains(&code) {
            continue;
        }
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn edit_similarity(a: &str, b: &str) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    if a == b {
        return 1.0;
    }
    let ab: Vec<char> = a.chars().collect();
    let bb: Vec<char> = b.chars().collect();
    let m = ab.len();
    let n = bb.len();
    if m >= 6 && n >= 6 && (a.contains(b) || b.contains(a)) {
        return ((m.min(n) as f64) / (m.max(n) as f64)).max(0.84);
    }
    if m.abs_diff(n) > 6usize.max(((m.max(n) as f64) * 0.45).ceil() as usize) {
        return 0.0;
    }
    let mut dp: Vec<usize> = (0..=n).collect();
    for i in 1..=m {
        let mut prev = i - 1;
        dp[0] = i;
        for j in 1..=n {
            let tmp = dp[j];
            dp[j] = if ab[i - 1] == bb[j - 1] {
                prev
            } else {
                1 + prev.min(dp[j]).min(dp[j - 1])
            };
            prev = tmp;
        }
    }
    1.0 - (dp[n] as f64) / (m.max(n) as f64)
}

fn desc_overlap_score(line_text: &str, desc_text: &str) -> f64 {
    const STOP: &[&str] = &["the", "and", "for", "with", "your", "you", "that", "this", "from", "into", "when", "after", "all", "are", "per", "los", "las", "con", "por", "para", "que", "una", "uno", "del", "tus", "sus", "tras", "cada", "mas"];
    let tokens = |s: &str| -> HashSet<String> {
        norm_aug(s)
            .split(' ')
            .filter(|w| w.len() >= 4 && !STOP.contains(w))
            .map(|w| w.to_string())
            .collect()
    };
    let lt = tokens(line_text);
    if lt.len() < 3 {
        return 0.0;
    }
    let dt = tokens(desc_text);
    if dt.len() < 3 {
        return 0.0;
    }
    let hit = lt.iter().filter(|w| dt.contains(*w)).count();
    let ratio = (hit as f64) / (lt.len() as f64);
    if hit >= 3 && ratio >= 0.6 {
        (0.55 + ratio * 0.25).min(0.82)
    } else {
        0.0
    }
}

pub fn tier_letter(t: u64) -> &'static str {
    match t {
        1 => "S",
        2 => "A",
        3 => "B",
        4 => "C",
        _ => "D",
    }
}

pub fn estimate_unranked_augment(rarity: u64) -> (u64, &'static str, u64, &'static str) {
    match rarity {
        3 => (2, "A", 78, "Est. · Prismático"),
        2 => (3, "B", 66, "Est. · Oro"),
        _ => (3, "B", 58, "Est. · Plata"),
    }
}

pub fn parse_opgg_aram_augments(text: &str, limit: usize) -> Vec<Value> {
    let Some(idx) = text.find("LolListAramAugments(") else {
        return vec![];
    };
    let body = &text[idx..];
    static AUG_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static TAG_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static SPACE_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let rx = AUG_RX.get_or_init(|| Regex::new(r#"Augment\((\d+),(?:"((?:\\.|[^"\\])*)"|null),(?:"((?:\\.|[^"\\])*)"|null),(\d+),([0-9.]+),([0-9.]+)\)"#).unwrap());
    let tag_rx = TAG_RX.get_or_init(|| Regex::new(r"<[^>]+>").unwrap());
    let space_rx = SPACE_RX.get_or_init(|| Regex::new(r"\s+").unwrap());

    struct RawAug {
        id: u64,
        name: String,
        desc: String,
        rarity: u64,
        performance: f64,
        popular: f64,
        low_sample: bool,
        composite: f64,
    }

    let raw: Vec<RawAug> = rx
        .captures_iter(body)
        .map(|c| {
            let perf = c[5].parse::<f64>().unwrap_or(0.0);
            let pop = c[6].parse::<f64>().unwrap_or(0.0);
            let low_sample = pop <= 0.005;
            let opgg_tier = c[4].parse::<u64>().unwrap_or(5);
            let composite = if low_sample {
                perf.min(55.0) * 0.6
            } else {
                perf + (pop.sqrt() * 14.0).min(9.0)
            };
            let raw_desc = c.get(3).map(|m| m.as_str()).unwrap_or("");
            let no_tags = tag_rx.replace_all(raw_desc, "");
            let clean_desc = space_rx
                .replace_all(&no_tags.replace("&nbsp;", " ").replace("\\\"", "\""), " ")
                .trim()
                .to_string();

            RawAug {
                id: c[1].parse::<u64>().unwrap_or(0),
                name: c.get(2).map(|m| m.as_str().to_string()).unwrap_or_default(),
                desc: clean_desc,
                rarity: if opgg_tier <= 3 { 3 } else if opgg_tier == 4 { 2 } else { 1 },
                performance: perf,
                popular: pop,
                low_sample,
                composite,
            }
        })
        .collect();

    let mut valid_idx: Vec<(usize, f64)> = raw
        .iter()
        .enumerate()
        .filter(|(_, a)| !a.low_sample && a.performance > 0.0)
        .map(|(i, a)| (i, a.composite))
        .collect();
    valid_idx.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let total_valid = valid_idx.len();
    let mut rank_by_id: HashMap<u64, usize> = HashMap::new();
    for (rank, (orig_i, _)) in valid_idx.iter().enumerate() {
        rank_by_id.insert(raw[*orig_i].id, rank);
    }

    let mut out: Vec<(u64, u64, f64, Value)> = raw
        .into_iter()
        .map(|a| {
            let (tier, score, estimated) = if let Some(&rank) = rank_by_id.get(&a.id) {
                let pct_rank = if total_valid <= 1 {
                    0.0
                } else {
                    (rank as f64) / ((total_valid - 1) as f64)
                };
                let t = if pct_rank <= 0.16 {
                    1
                } else if pct_rank <= 0.4 {
                    2
                } else if pct_rank <= 0.7 {
                    3
                } else if pct_rank <= 0.9 {
                    4
                } else {
                    5
                };
                (t, (98.0 - pct_rank * 48.0).round() as u64, false)
            } else if a.performance > 0.0 {
                let t = if a.performance >= 80.0 && a.popular > 0.0 { 3 } else { 4 };
                (t, (45.0 + a.performance.min(100.0) * 0.2).round().min(68.0) as u64, true)
            } else {
                (4, 45, true)
            };
            let pop = a.popular;
            let val = json!({
                "id": a.id,
                "name": a.name,
                "desc": a.desc,
                "rarity": a.rarity,
                "tier": tier,
                "tierLabel": tier_letter(tier),
                "score": score,
                "lowSample": a.low_sample,
                "estimated": estimated,
                "performance": a.performance,
                "popular": a.popular,
            });
            (tier, score, pop, val)
        })
        .collect();

    out.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| b.1.cmp(&a.1))
            .then_with(|| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal))
    });
    out.into_iter().take(limit).map(|x| x.3).collect()
}

pub struct OcrLine {
    pub cx: f64,
    pub cy: f64,
    pub text: String,
}

pub fn match_on_screen_augments(ocr_lines: &[OcrLine], augments: &[Value]) -> Option<Value> {
    if ocr_lines.is_empty() || augments.is_empty() {
        return None;
    }
    struct Entry<'a> {
        aug: &'a Value,
        es: String,
        en: String,
        desc_es: &'a str,
        desc_en: &'a str,
    }
    let indexed: Vec<Entry> = augments
        .iter()
        .map(|a| {
            let name = a["name"].as_str().unwrap_or("");
            let name_en = a["nameEn"].as_str().unwrap_or(name);
            Entry {
                aug: a,
                es: norm_aug(name),
                en: norm_aug(name_en),
                desc_es: a["desc"].as_str().unwrap_or(""),
                desc_en: a["descEn"].as_str().unwrap_or(""),
            }
        })
        .collect();

    struct Hit<'a> {
        cx: f64,
        cy: f64,
        sim: f64,
        aug: &'a Value,
    }
    let mut hits: Vec<Hit> = Vec::new();
    for line in ocr_lines {
        let text = norm_aug(&line.text);
        if !line.cx.is_finite() || !line.cy.is_finite() || text.len() < 4 {
            continue;
        }
        if line.cy < 0.16 || line.cy > 0.66 || line.cx < 0.05 || line.cx > 0.95 {
            continue;
        }
        let mut best: Option<(f64, &Value)> = None;
        for entry in &indexed {
            let s_es = if entry.es.len() >= 4 { edit_similarity(&text, &entry.es) } else { 0.0 };
            let s_en = if entry.en.len() >= 4 { edit_similarity(&text, &entry.en) } else { 0.0 };
            let mut sim = s_es.max(s_en);
            if sim < 0.72 {
                let d_es = if !entry.desc_es.is_empty() { desc_overlap_score(&text, entry.desc_es) } else { 0.0 };
                let d_en = if !entry.desc_en.is_empty() { desc_overlap_score(&text, entry.desc_en) } else { 0.0 };
                sim = sim.max(d_es.max(d_en));
            }
            if sim >= 0.68 && best.map(|b| sim > b.0).unwrap_or(true) {
                best = Some((sim, entry.aug));
            }
        }
        if let Some((sim, aug)) = best {
            hits.push(Hit { cx: line.cx, cy: line.cy, sim, aug });
        }
    }
    if hits.len() < 2 {
        return None;
    }

    let mut by_slot: [Option<Hit>; 3] = [None, None, None];
    for h in hits {
        let slot = if h.cx < 0.37 { 0 } else if h.cx <= 0.63 { 1 } else { 2 };
        if by_slot[slot].as_ref().map(|p| h.sim > p.sim).unwrap_or(true) {
            by_slot[slot] = Some(h);
        }
    }

    let chosen: Vec<(usize, Hit)> = by_slot
        .into_iter()
        .enumerate()
        .filter_map(|(s, h)| h.map(|x| (s, x)))
        .collect();
    if chosen.len() < 2 {
        return None;
    }

    let mut ys: Vec<f64> = chosen.iter().map(|(_, h)| h.cy).collect();
    ys.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    if ys.last().unwrap() - ys.first().unwrap() > 0.16 {
        return None;
    }

    let mut unique_names: HashSet<String> = HashSet::new();
    for (_, h) in &chosen {
        let n = h.aug["nameEn"]
            .as_str()
            .filter(|s| !s.is_empty())
            .or_else(|| h.aug["name"].as_str())
            .map(norm_aug)
            .unwrap_or_else(|| h.aug["id"].to_string());
        unique_names.insert(n);
    }
    if unique_names.len() < chosen.len() {
        return None;
    }

    let mut sorted_scores: Vec<u64> = chosen.iter().map(|(_, h)| h.aug["score"].as_u64().unwrap_or(0)).collect();
    sorted_scores.sort_by(|a, b| b.cmp(a));
    let top_score = sorted_scores[0];
    let has_real_winner = chosen
        .iter()
        .any(|(_, h)| !h.aug["lowSample"].as_bool().unwrap_or(false) && !h.aug["estimated"].as_bool().unwrap_or(false))
        && sorted_scores[0] > sorted_scores.get(1).copied().unwrap_or(0);

    let verdict_for = |aug: &Value| -> String {
        if let Some(v) = aug["verdict"].as_str().filter(|s| !s.is_empty()) {
            return v.to_string();
        }
        if aug["lowSample"].as_bool().unwrap_or(false) || aug["estimated"].as_bool().unwrap_or(false) {
            let r = match aug["rarity"].as_u64().unwrap_or(2) {
                1 => "Plata",
                3 => "Prismático",
                _ => "Oro",
            };
            return format!("Est. · {r}");
        }
        match aug["tier"].as_u64().unwrap_or(3) {
            1 => "Imprescindible",
            2 => "Muy buena",
            3 => "Sólida",
            4 => "Situacional",
            _ => "Evitar",
        }
        .to_string()
    };

    let avg_cy = chosen.iter().map(|(_, h)| h.cy).sum::<f64>() / (chosen.len() as f64);
    let cards: Vec<Value> = chosen
        .iter()
        .map(|(slot, h)| {
            let a = h.aug;
            let score = a["score"].as_u64().unwrap_or(0);
            let tier = a["tier"].as_u64().unwrap_or(3);
            let best_pick = if has_real_winner {
                score == top_score
            } else {
                sorted_scores[0] > sorted_scores.get(1).copied().unwrap_or(0) && score == top_score
            };
            json!({
                "slot": slot,
                "cx": h.cx,
                "cy": h.cy,
                "id": a["id"],
                "name": a["name"],
                "nameEn": a["nameEn"].as_str().or_else(|| a["name"].as_str()).unwrap_or(""),
                "tier": tier,
                "tierLabel": a["tierLabel"].as_str().unwrap_or_else(|| tier_letter(tier)),
                "score": score,
                "performance": (a["performance"].as_f64().unwrap_or(0.0) * 10.0).round() / 10.0,
                "popular": (a["popular"].as_f64().unwrap_or(0.0) * 1000.0).round() / 10.0,
                "verdict": verdict_for(a),
                "lowSample": a["lowSample"].as_bool().unwrap_or(false),
                "estimated": a["estimated"].as_bool().unwrap_or(false),
                "bestPick": best_pick,
            })
        })
        .collect();

    Some(json!({ "avgCy": avg_cy, "cards": cards }))
}

fn game_type_to_queue_id(gt: &str) -> u64 {
    match gt.to_uppercase().as_str() {
        "SOLORANKED" => 420,
        "FLEXRANKED" => 440,
        "ARAM" | "ARAM_MAYHEM" | "KIWI" => 450,
        "NORMAL" | "QUICKPLAY" => 400,
        "ARENA" | "CHERRY" => 1700,
        "URF" | "ARURF" => 900,
        _ => 400,
    }
}

fn iso_to_epoch_ms(iso: &str) -> u64 {
    // Parse basic ISO-8601 "YYYY-MM-DDTHH:MM:SS(+HH:MM|-HH:MM|Z)" into Unix ms without extra crates.
    let s = iso.trim();
    if !s.is_ascii() || s.len() < 19 {
        return 0;
    }
    let y = s[0..4].parse::<i64>().unwrap_or(1970);
    let mo = s[5..7].parse::<u32>().unwrap_or(1);
    let d = s[8..10].parse::<u32>().unwrap_or(1);
    let h = s[11..13].parse::<i64>().unwrap_or(0);
    let mi = s[14..16].parse::<i64>().unwrap_or(0);
    let se = s[17..19].parse::<i64>().unwrap_or(0);

    // Howard Hinnant civil-from-days inverse
    let y_adj = y - if mo <= 2 { 1 } else { 0 };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = (y_adj - era * 400) as u64;
    let m_adj = if mo > 2 { mo - 3 } else { mo + 9 } as u64;
    let doy = (153 * m_adj + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + (doe as i64) - 719_468;
    let mut secs = days * 86_400 + h * 3_600 + mi * 60 + se;

    let rest = &s[19..];
    if let Some(pos) = rest.find(['+', '-']) {
        let sign = if &rest[pos..pos + 1] == "+" { 1i64 } else { -1i64 };
        let tz = &rest[pos + 1..];
        if tz.len() >= 5 {
            let tzh = tz[0..2].parse::<i64>().unwrap_or(0);
            let tzm = tz[3..5].parse::<i64>().unwrap_or(0);
            secs -= sign * (tzh * 3_600 + tzm * 60);
        }
    }
    (secs.max(0) as u64) * 1000
}

pub fn parse_opgg_summoner_matches(text: &str) -> Vec<Value> {
    static RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let Some(idx) = text.find("LolListSummonerMatches(") else {
        return vec![];
    };
    let body = &text[idx..];
    let rx = RX.get_or_init(|| {
        Regex::new(
            r#"GameHistory\("([^"]+)","([^"]+)","([^"]*)","([^"]*)",(\d+),(?:AverageTierInfo\((?:"([^"]*)"|null),(\d+|null)\)|null),\[Participant\(Summoner\("([^"]*)","([^"]*)"\),(\d+),"(BLUE|RED)","([^"]*)",\[([0-9,\s]*)\],(?:Rune\((\d+|null),(\d+|null)\)|null),\[([0-9,\s]*)\],Stats\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),"(WIN|LOSE|UNKNOWN)",([0-9.]+|null),(\d+|null)\)"#,
        )
        .unwrap()
    });

    rx.captures_iter(body)
        .map(|c| {
            let id = &c[1];
            let created_at = &c[2];
            let game_map = &c[3];
            let game_type = &c[4];
            let dur = c[5].parse::<u64>().unwrap_or(0);
            let avg_tier = c.get(6).map(|m| m.as_str()).filter(|s| !s.is_empty());
            let avg_div = c.get(7).and_then(|m| m.as_str().parse::<u64>().ok()).map(|n| match n {
                1 => "I",
                2 => "II",
                3 => "III",
                4 => "IV",
                _ => "",
            });
            let champ_id = c[10].parse::<u64>().unwrap_or(0);
            let team = &c[11];
            let position = &c[12];
            let items: Vec<u64> = parse_csv_nums(&c[13]);
            let primary_rune = c.get(14).and_then(|m| m.as_str().parse::<u64>().ok());
            let secondary_style = c.get(15).and_then(|m| m.as_str().parse::<u64>().ok());
            let spells: Vec<u64> = parse_csv_nums(&c[16]);
            let level = c[17].parse::<u64>().unwrap_or(1);
            let dmg_taken = c[18].parse::<u64>().unwrap_or(0);
            let dmg_dealt = c[19].parse::<u64>().unwrap_or(0);
            let wards = c[20].parse::<u64>().unwrap_or(0);
            let k = c[21].parse::<u64>().unwrap_or(0);
            let d = c[22].parse::<u64>().unwrap_or(0);
            let a = c[23].parse::<u64>().unwrap_or(0);
            let multi_kill = c[24].parse::<u64>().unwrap_or(0);
            let cs = c[25].parse::<u64>().unwrap_or(0) + c[26].parse::<u64>().unwrap_or(0);
            let gold = c[27].parse::<u64>().unwrap_or(0);
            let heal = c[28].parse::<u64>().unwrap_or(0);
            let win = &c[29] == "WIN";
            let op_score = c[30].parse::<f64>().ok();
            let op_rank = c[31].parse::<u64>().ok();
            let queue_id = game_type_to_queue_id(game_type);
            let mode = if game_map.to_uppercase().contains("HOWLING") || game_type.to_uppercase().contains("ARAM") {
                "ARAM"
            } else {
                "CLASSIC"
            };
            json!({
                "id": id,
                "createdAt": created_at,
                "at": iso_to_epoch_ms(created_at),
                "durationSec": dur,
                "queueId": queue_id,
                "gameType": game_type,
                "mode": mode,
                "avgTier": avg_tier,
                "avgRank": avg_div,
                "championKey": champ_id.to_string(),
                "team": if team == "RED" { 200 } else { 100 },
                "position": position,
                "win": win,
                "k": k,
                "d": d,
                "a": a,
                "cs": cs,
                "gold": gold,
                "damage": dmg_dealt,
                "damageTaken": dmg_taken,
                "heal": heal,
                "level": level,
                "vision": wards,
                "multiKill": multi_kill,
                "spells": spells,
                "primaryRune": primary_rune,
                "secondaryStyle": secondary_style,
                "items": items,
                "opScore": op_score,
                "opScoreRank": op_rank,
            })
        })
        .collect()
}

pub fn parse_opgg_game_detail(text: &str, game_id: &str) -> Option<Value> {
    static HEAD_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static TEAM_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    static PART_RX: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    let idx = text.find("LolGetSummonerGameDetail(")?;
    let body = &text[idx..];
    let head_rx = HEAD_RX.get_or_init(|| Regex::new(r#"GameDetail\("([^"]+)","([^"]*)","([^"]*)",(\d+),\["#).unwrap());
    let head = head_rx.captures(body)?;
    let created_at = &head[1];
    let game_map = &head[2];
    let game_type = &head[3];
    let dur = head[4].parse::<u64>().unwrap_or(0);

    let team_rx = TEAM_RX.get_or_init(|| Regex::new(r#"Team\("(BLUE|RED)",GameStat\((true|false),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\),\[([0-9,\s]*)\],\["#).unwrap());
    let part_rx = PART_RX.get_or_init(|| {
        Regex::new(
            r#"Participant\((true|false),Summoner\("([^"]*)","([^"]*)"\),(\d+),"[^"]*","(BLUE|RED)","([^"]*)",\[([0-9,\s]*)\],\[([0-9,\s]*)\],Stats\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),"(WIN|LOSE|UNKNOWN)",([0-9.]+|null),(\d+|null)\)\)"#,
        )
        .unwrap()
    });

    let mut players = Vec::new();
    for (pi, c) in part_rx.captures_iter(body).enumerate() {
        let is_me = &c[1] == "true";
        let gn = &c[2];
        let tl = &c[3];
        let rid = riot_id_of(Some(gn), Some(tl));
        let champ_key = &c[4];
        let tid = if &c[5] == "RED" { 200u64 } else { 100u64 };
        let role = &c[6];
        let raw_items = parse_csv_nums(&c[7]);
        let mut items = vec![0u64; 6];
        let mut trinket = 0u64;
        for (i, &it) in raw_items.iter().enumerate() {
            if i < 6 {
                items[i] = it;
            } else {
                trinket = it;
            }
        }
        let spells = parse_csv_nums(&c[8]);
        let level = c[9].parse::<u64>().unwrap_or(1);
        let dmg_taken = c[10].parse::<u64>().unwrap_or(0);
        let dmg = c[11].parse::<u64>().unwrap_or(0);
        let pink = c[12].parse::<u64>().unwrap_or(0);
        let wards = c[13].parse::<u64>().unwrap_or(0);
        let k = c[14].parse::<u64>().unwrap_or(0);
        let d = c[15].parse::<u64>().unwrap_or(0);
        let a = c[16].parse::<u64>().unwrap_or(0);
        let multi = c[17].parse::<u64>().unwrap_or(0);
        let cs = c[19].parse::<u64>().unwrap_or(0) + c[20].parse::<u64>().unwrap_or(0);
        let gold = c[21].parse::<u64>().unwrap_or(0);
        let heal = c[22].parse::<u64>().unwrap_or(0);
        let win = &c[23] == "WIN";
        let op_score = c[24].parse::<f64>().ok();
        let op_rank = c[25].parse::<u64>().ok();

        players.push(json!({
            "participantId": (pi + 1) as u64,
            "teamId": tid,
            "riotId": rid,
            "isMe": is_me,
            "championKey": champ_key,
            "level": level,
            "role": role,
            "win": win,
            "k": k,
            "d": d,
            "a": a,
            "cs": cs,
            "gold": gold,
            "damage": dmg,
            "damageTaken": dmg_taken,
            "heal": heal,
            "vision": wards,
            "wardsPlaced": wards,
            "wardsKilled": 0,
            "controlWards": pink,
            "firstBlood": false,
            "multiKill": multi,
            "spells": spells,
            "primaryRune": Value::Null,
            "secondaryStyle": Value::Null,
            "items": items,
            "trinket": trinket,
            "opScore": op_score,
            "opScoreRank": op_rank,
        }));
    }

    let make_team = |key: &str, tid: u64| -> Value {
        let cap = team_rx.captures_iter(body).find(|c| &c[1] == key);
        let ps: Vec<&Value> = players.iter().filter(|p| p["teamId"].as_u64() == Some(tid)).collect();
        if let Some(c) = cap {
            let bans: Vec<String> = parse_csv_nums(&c[10]).into_iter().map(|n| n.to_string()).collect();
            json!({
                "teamId": tid,
                "win": &c[2] == "true",
                "kills": c[3].parse::<u64>().unwrap_or(0),
                "deaths": ps.iter().map(|p| p["d"].as_u64().unwrap_or(0)).sum::<u64>(),
                "assists": ps.iter().map(|p| p["a"].as_u64().unwrap_or(0)).sum::<u64>(),
                "gold": c[9].parse::<u64>().unwrap_or(0),
                "towers": c[8].parse::<u64>().unwrap_or(0),
                "inhibs": c[4].parse::<u64>().unwrap_or(0),
                "dragons": c[6].parse::<u64>().unwrap_or(0),
                "barons": c[7].parse::<u64>().unwrap_or(0),
                "heralds": c[5].parse::<u64>().unwrap_or(0),
                "bans": bans,
            })
        } else {
            json!({
                "teamId": tid,
                "win": ps.iter().any(|p| p["win"].as_bool().unwrap_or(false)),
                "kills": ps.iter().map(|p| p["k"].as_u64().unwrap_or(0)).sum::<u64>(),
                "deaths": ps.iter().map(|p| p["d"].as_u64().unwrap_or(0)).sum::<u64>(),
                "assists": ps.iter().map(|p| p["a"].as_u64().unwrap_or(0)).sum::<u64>(),
                "gold": ps.iter().map(|p| p["gold"].as_u64().unwrap_or(0)).sum::<u64>(),
                "towers": 0, "inhibs": 0, "dragons": 0, "barons": 0, "heralds": 0, "bans": [],
            })
        }
    };

    let queue_id = game_type_to_queue_id(game_type);
    let mode = if game_map.to_uppercase().contains("HOWLING") || game_type.to_uppercase().contains("ARAM") {
        "ARAM"
    } else {
        "CLASSIC"
    };

    Some(json!({
        "id": game_id,
        "at": iso_to_epoch_ms(created_at),
        "durationSec": dur,
        "queueId": queue_id,
        "mode": mode,
        "players": players,
        "teams": {
            "blue": make_team("BLUE", 100),
            "red": make_team("RED", 200),
        },
    }))
}

/// Resultado del campeón consultado contra cada rival: `{ "championKey": { play, winRate } }`.
pub fn parse_opgg_counters(text: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(text).ok()?;
    let mut out = serde_json::Map::new();
    for c in v["data"]["counters"].as_array()? {
        let (Some(id), Some(play), Some(win)) = (c["champion_id"].as_u64(), c["play"].as_u64(), c["win"].as_u64()) else { continue };
        if play > 0 {
            out.insert(id.to_string(), json!({ "play": play, "winRate": win as f64 / play as f64 }));
        }
    }
    if out.is_empty() { None } else { Some(json!({ "counters": out })) }
}

pub fn parse_opgg_lane_matchup(text: &str, opponent_name: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(text).ok()?;
    let d = v.get("data")?;
    let tip = d["opponent_champion_tip"]
        .as_str()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let lane_adv = d["lane_advantage_champion"].as_str().map(|s| s.to_string());
    let solo_kill_adv = d["lane_solo_kill_advantage_champion"].as_str().map(|s| s.to_string());
    let play_style = d["recommended_play_style"].as_str().map(|s| s.to_string());

    let opp_lc = opponent_name.trim().to_lowercase();
    let counter_hit = d["counters"].as_array().and_then(|arr| {
        arr.iter().find(|c| {
            c["champion_name"]
                .as_str()
                .map(|n| n.trim().to_lowercase() == opp_lc)
                .unwrap_or(false)
        })
    });
    let (matchup_wr, matchup_games) = if let Some(c) = counter_hit {
        let play = c["play"].as_u64().unwrap_or(0);
        let win = c["win"].as_u64().unwrap_or(0);
        let wr = if play > 0 { Some(win as f64 / play as f64) } else { None };
        (wr, play)
    } else {
        let avg = &d["summary"]["average_stats"];
        (avg["win_rate"].as_f64(), avg["play"].as_u64().unwrap_or(0))
    };

    let rune_pages: Vec<Value> = d["runes"].as_array().into_iter().flatten().take(5).filter_map(|r| {
        let primary_style = r["primary_page_id"].as_u64()?;
        let secondary_style = r["secondary_page_id"].as_u64()?;
        let primary_ids: Vec<u64> = r["primary_rune_ids"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_u64()).collect())
            .unwrap_or_default();
        let secondary_ids: Vec<u64> = r["secondary_rune_ids"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_u64()).collect())
            .unwrap_or_default();
        let stat_mods: Vec<u64> = r["stat_mod_ids"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_u64()).collect())
            .unwrap_or_default();
        Some(json!({
            "primaryStyleId": primary_style,
            "primaryIds": primary_ids,
            "secondaryStyleId": secondary_style,
            "secondaryIds": secondary_ids,
            "statModIds": stat_mods,
            "play": r["play"].as_u64().unwrap_or(0),
            "win": r["win"].as_u64().unwrap_or(0),
        }))
    }).collect();
    let runes = rune_pages.first().cloned();

    let core_items: Vec<u64> = d["core_items"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|c| c["ids"].as_array())
        .map(|a| a.iter().filter_map(|x| x.as_u64()).collect())
        .unwrap_or_default();

    let spells: Vec<u64> = d["summoner_spells"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|s| s["ids"].as_array())
        .map(|a| a.iter().filter_map(|x| x.as_u64()).collect())
        .unwrap_or_default();

    Some(json!({
        "opponent": opponent_name,
        "tip": tip,
        "laneAdvantage": lane_adv,
        "soloKillAdvantage": solo_kill_adv,
        "playStyle": play_style,
        "matchupWinRate": matchup_wr,
        "matchupGames": matchup_games,
        "runes": runes,
        "runePages": rune_pages,
        "coreItems": core_items,
        "spells": spells,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::demo::demo_game;

    #[test]
    fn hidden_champ_select_players_are_never_identified() {
        let cs = json!({ "myTeam": [{ "cellId": 0, "puuid": "abc", "gameName": "Jugador", "tagLine": "TST", "nameVisibilityType": "HIDDEN" }], "theirTeam": [] });
        let parsed = parse_champ_select(&cs, None).unwrap();
        assert_eq!(parsed["myTeam"][0]["riotId"], "");
        assert!(parsed["myTeam"][0]["puuid"].is_null());
        assert_eq!(parsed["myTeam"][0]["hidden"], true);
    }

    #[test]
    fn parses_live_and_demo_game() {
        let raw = demo_game(900.0);
        let parsed = parse_live(&raw).expect("live");
        assert_eq!(parsed["players"].as_array().unwrap().len(), 10);
        assert!(parsed["winnerTeam"].is_null());
        assert!(parsed["teams"]["blue"]["gold"].as_u64().unwrap() > 0);
        assert_eq!(parsed["stage"], json!("playing"));
    }

    #[test]
    fn tells_the_loading_screen_from_the_match() {
        let start = json!({ "EventName": "GameStart", "EventTime": 0.02 });
        let end = json!({ "EventName": "GameEnd", "EventTime": 1800.0, "Result": "Win" });
        assert_eq!(game_stage(&[], 0.0), "loading");
        assert_eq!(game_stage(&[], 0.05), "loading", "reloj parado en la carga");
        assert_eq!(game_stage(&[start.clone()], 0.0), "loading");
        assert_eq!(game_stage(&[start.clone()], 1.2), "playing");
        assert_eq!(game_stage(&[], 600.0), "playing", "reconexión sin lista de eventos");
        assert_eq!(game_stage(&[start, end], 1801.0), "ended");
    }

    #[test]
    fn parses_opgg_analysis_and_aram_augments() {
        let txt = r#"LolGetChampionAnalysis("AHRI","MID",Data(Summary(AverageStats(5000,0.52,0.08,0.04,2.8,1,3)),[CoreItems([6655,4645,3089],["L"],1200,660,0.41),CoreItems([3020],["B"],1200,640,0.55),CoreItems([1056],["S"],1200,610,0.50),CoreItems([4,14],["Sp"],1200,620,0.50)],Runes(1,8100,"D",[8112,8126],[],8200,"S",[8226,8210],[],[],1000,540),Skills(["Q","W","E","Q","Q","R"],900,500),SkillMasteries(["Q","W","E"],900,500),[Counter(157,"Yasuo",300,140)]))"#;
        let a = parse_opgg_analysis(txt).expect("analysis");
        assert_eq!(a["core"]["ids"], json!([6655, 4645, 3089]));
        assert_eq!(a["skills"]["priority"], json!(["Q", "W", "E"]));
        assert_eq!(a["counters"][0]["name"], json!("Yasuo"));

        let aug_txt = r#"LolListAramAugments("en_US",53,Data([Augment(1032,null,null,5,94.88,0.01),Augment(1028,"Erosion","Damaging enemies adds a stacking Armor and Magic Resist shred",3,75.1,0.22),Augment(1026,"Don't Blink","Gain bonus damage per Move Speed you have more than enemies",3,72.0,0.18),Augment(1,"Outlier","Test",2,170.0,0.0)]))"#;
        let augs = parse_opgg_aram_augments(aug_txt, 20);
        assert!(augs.iter().any(|x| x["id"] == 1032));
        let outlier = augs.iter().find(|x| x["id"] == 1).unwrap();
        assert_eq!(outlier["lowSample"], json!(true));
        assert!(outlier["tier"].as_u64().unwrap() >= 3);

        let lines = vec![
            OcrLine { cx: 0.25, cy: 0.36, text: "Damaging enemies adds stacking Armor and Magic Resist shred".into() },
            OcrLine { cx: 0.75, cy: 0.37, text: "Gain bonus damage per Move Speed more than enemies".into() },
        ];
        let matched = match_on_screen_augments(&lines, &augs).expect("ocr match");
        assert_eq!(matched["cards"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn parses_runes_with_and_without_names() {
        let short = r#"LolGetChampionAnalysis("LEE_SIN","JUNGLE",Data(Runes(8000,[8010,9111,9104,8014],8300,[8304,8347],[5005,5008,5001],94517,46442,0.58)))"#;
        let long = r#"LolGetChampionAnalysis("X","MID",Data(Runes(1,8000,"Precision",[8010,9111,9104,8014],["Conqueror","a","b","c"],8300,"Inspiration",[8304,8347],["d","e"],[5005,5008,5001],["f","g","h"],94517,46442,0.58)))"#;
        for text in [short, long] {
            let r = parse_opgg_analysis(text).expect("análisis")["runes"].clone();
            assert_eq!(r["primaryStyleId"], json!(8000), "{text}");
            assert_eq!(r["primaryIds"], json!([8010, 9111, 9104, 8014]));
            assert_eq!(r["secondaryStyleId"], json!(8300));
            assert_eq!(r["secondaryIds"], json!([8304, 8347]));
            assert_eq!(r["statModIds"], json!([5005, 5008, 5001]));
            assert_eq!(r["play"], json!(94517));
        }
    }

    #[test]
    fn keeps_only_the_riot_id_of_each_friend() {
        let list = json!([{ "gameName": "Uno", "gameTag": "LAS", "note": "x" }, { "gameName": "", "gameTag": "LAS" }, { "name": "viejo" }]);
        assert_eq!(parse_lcu_friends(&list), vec!["Uno#LAS"]);
        assert!(parse_lcu_friends(&json!({ "error": 1 })).is_empty());
    }

    #[test]
    fn parses_lcu_ranked_and_match_detail() {
        let ranked = parse_lcu_ranked(&json!({
            "queues": [{ "queueType": "RANKED_SOLO_5x5", "tier": "EMERALD", "division": "II", "leaguePoints": 45, "wins": 20, "losses": 15, "isHotStreak": true }]
        }));
        assert_eq!(ranked["solo"]["tier"], json!("EMERALD"));
        assert_eq!(ranked["solo"]["rank"], json!("II"));

        let detail = parse_lcu_match_detail(&json!({
            "gameId": 1234567,
            "gameCreation": 1700000000000u64,
            "gameDuration": 1800,
            "queueId": 420,
            "gameMode": "CLASSIC",
            "participantIdentities": [{ "participantId": 1, "player": { "gameName": "Alex", "tagLine": "LAS", "puuid": "p1" } }],
            "participants": [{ "participantId": 1, "teamId": 100, "championId": 103, "spell1Id": 4, "spell2Id": 14, "stats": { "win": true, "kills": 9, "deaths": 2, "assists": 7, "champLevel": 16, "totalMinionsKilled": 180, "neutralMinionsKilled": 10, "goldEarned": 14000, "totalDamageDealtToChampions": 28000, "item0": 6655 } }],
            "teams": [{ "teamId": 100, "win": "Win", "towerKills": 8, "dragonKills": 3, "baronKills": 1, "riftHeraldKills": 1, "inhibitorKills": 2, "bans": [] }]
        }), Some("p1")).expect("detail");
        assert_eq!(detail["players"][0]["isMe"], json!(true));
        assert_eq!(detail["teams"]["blue"]["towers"], json!(8));
    }

    #[test]
    fn parses_lobby_champ_select_eog_and_opgg_lists() {
        let lob = parse_lobby(&json!({
            "gameConfig": { "isCustom": false, "queueId": 450, "mapId": 12 },
            "members": [{ "riotIdGameName": "Alex", "riotIdTagLine": "LAS", "teamId": 100, "puuid": "p1", "isBot": false }]
        })).expect("lobby");
        assert_eq!(lob["queueName"], json!("ARAM"));

        let cs = parse_champ_select(&json!({
            "timer": { "phase": "BAN_PICK", "adjustedTimeLeftInPhase": 24500 },
            "localPlayerCellId": 0,
            "benchEnabled": true,
            "benchChampions": [{ "championId": 103 }],
            "myTeam": [{ "cellId": 0, "championId": 53, "puuid": "p1", "assignedPosition": "UTILITY", "spell1Id": 4, "spell2Id": 3 }],
            "theirTeam": [],
            "actions": [[{ "type": "pick", "completed": true, "actorCellId": 0, "championId": 53 }]]
        }), Some(&json!({ "gameData": { "queue": { "id": 2400, "gameMode": "KIWI", "description": "ARAM Caos" }, "teamOne": [{ "puuid": "p1", "riotIdGameName": "Alex", "riotIdTagLine": "LAS" }] } }))).expect("cs");
        assert_eq!(cs["queueName"], json!("ARAM Caos"));
        assert_eq!(cs["myTeam"][0]["riotId"], json!("Alex#LAS"));

        let tiers = parse_opgg_tier_list(r#"LolListLaneMetaChampions("es_ES","mid",[Mid("Ahri",false,2000,1080,920,0.54,0.08,0.04,0.03,2.9,1,2,10,1)])"#);
        assert_eq!(tiers.len(), 1);
        assert_eq!(tiers[0]["position"], json!("MID"));

        let prof = parse_opgg_summoner_profile(r#"LolGetSummonerProfile(Summoner("https://img.png",210,[LeagueStat("SOLORANKED",TierInfo("DIAMOND",1,75),448,371,true)]),[ChampionStat(777,63,31,32,400,250,350,14301)])"#, Some("777")).expect("prof");
        assert_eq!(prof["solo"]["tier"], json!("DIAMOND"));
        assert_eq!(prof["champStats"]["play"], json!(63));

        let m_txt = r#"LolListSummonerMatches(Data([GameHistory("abc=","2026-12-27T07:16:24+09:00","SUMMONERS_RIFT","FLEXRANKED",1165,AverageTierInfo("MASTER",1),[Participant(Summoner("Jugador","TST"),222,"BLUE","ADC",[1086,3032,3144],Rune(8008,8300),[21,4],Stats(10,15993,9845,3,2,11,6,1,104,0,6948,1002,"LOSE",3.11,9))])]))"#;
        let ms = parse_opgg_summoner_matches(m_txt);
        assert_eq!(ms.len(), 1);
        assert_eq!(ms[0]["championKey"], json!("222"));
        assert_eq!(ms[0]["queueId"], json!(440));
        assert_eq!(ms[0]["opScore"], json!(3.11));

        let d_txt = r#"LolGetSummonerGameDetail(Data(GameDetail("2026-12-27T07:16:24+09:00","SUMMONERS_RIFT","FLEXRANKED",1165,[Team("BLUE",GameStat(false,15,0,0,0,0,1,35310),[54,60],[Participant(true,Summoner("Jugador","TST"),222,"Jinx","BLUE","ADC",[1086,3032],[21,4],Stats(10,15993,9845,0,3,2,11,6,1,0,104,0,6948,1002,"LOSE",3.11,9))])])))"#;
        let det = parse_opgg_game_detail(d_txt, "abc=").expect("opgg detail");
        assert_eq!(det["players"][0]["isMe"], json!(true));
        assert_eq!(det["teams"]["blue"]["kills"], json!(15));

        let mup_txt = r#"{"data":{"summary":{"average_stats":{"play":1000,"win_rate":0.51}},"opponent_champion_tip":"Hold E for R","lane_advantage_champion":"Zed","lane_solo_kill_advantage_champion":"Zed","recommended_play_style":"even","counters":[{"champion_name":"Zed","play":500,"win":260}],"runes":[{"primary_page_id":8100,"primary_rune_ids":[8112,8139,8140,8106],"secondary_page_id":8200,"secondary_rune_ids":[8210,8226],"stat_mod_ids":[5005,5008,5001],"play":200,"win":105}],"core_items":[{"ids":[3118,4645,3157]}],"summoner_spells":[{"ids":[4,14]}]}}"#;
        let mup = parse_opgg_lane_matchup(mup_txt, "Zed").expect("matchup");
        assert_eq!(mup["laneAdvantage"], json!("Zed"));
        assert_eq!(mup["matchupGames"], json!(500));
        assert_eq!(mup["coreItems"], json!([3118, 4645, 3157]));

        assert_eq!(mup["runePages"].as_array().unwrap().len(), 1);
        let cnt = parse_opgg_counters(r#"{"data":{"counters":[{"champion_id":86,"play":200,"win":90}]}}"#).unwrap();
        assert_eq!(cnt["counters"]["86"]["winRate"], json!(0.45));
        let ap = parse_active_player(&json!({ "level": 3, "currentGold": 10.5, "abilities": { "Q": { "abilityLevel": 2 } } })).unwrap();
        assert_eq!(ap["abilities"], json!({ "Q": 2, "W": 0, "E": 0, "R": 0 }));

        let tr_txt = r#"LolListChampionLeaderboard("LAS","103",[Leaderboard(1,Summoner("Jugador","LAS","https://img.example/a.jpg",2048,[LeagueStat("SOLORANKED",TierInfo("MASTER",1,494),414,415,true)]))])"#;
        let tr = parse_opgg_trending_leaders(tr_txt, "Ahri", "LAS");
        assert_eq!(tr.len(), 1);
        assert_eq!(tr[0]["riotId"], json!("Jugador#LAS"));
        assert_eq!(tr[0]["tier"], json!("MASTER"));
        assert_eq!(tr[0]["lp"], json!(494));
        assert_eq!(tr[0]["hotStreak"], json!(true));
    }
}
