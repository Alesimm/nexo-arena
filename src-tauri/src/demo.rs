use serde_json::{json, Value};
use std::collections::HashMap;

struct RosterEntry {
    riot_id: &'static str,
    id: &'static str,
    display: &'static str,
    team: &'static str,
    position: &'static str,
    cs_min: f64,
    kill_weight: f64,
    build: &'static [(u64, u64)],
}

const ROSTER: &[RosterEntry] = &[
    RosterEntry { riot_id: "Kaiser#LAS", id: "Darius", display: "Darius", team: "ORDER", position: "TOP", cs_min: 7.1, kill_weight: 2.0, build: &[(1054, 450), (3047, 1200), (3071, 3000), (3053, 3200), (3742, 2900), (3065, 2700)] },
    RosterEntry { riot_id: "Sombra#LAS", id: "LeeSin", display: "Lee Sin", team: "ORDER", position: "JUNGLE", cs_min: 5.4, kill_weight: 3.0, build: &[(1101, 450), (3111, 1250), (6692, 2900), (3071, 3000), (6333, 3300), (3156, 3100)] },
    RosterEntry { riot_id: "Volcán#LAS", id: "Ahri", display: "Ahri", team: "ORDER", position: "MIDDLE", cs_min: 7.6, kill_weight: 3.0, build: &[(1056, 400), (3020, 1100), (6655, 2750), (4645, 3200), (3157, 3250), (3089, 3500)] },
    RosterEntry { riot_id: "Nocturna#LAS", id: "Jinx", display: "Jinx", team: "ORDER", position: "BOTTOM", cs_min: 8.0, kill_weight: 3.0, build: &[(1055, 450), (3006, 1100), (6672, 3100), (3085, 2650), (3031, 3450), (3036, 3100)] },
    RosterEntry { riot_id: "Brisa#LAS", id: "Nami", display: "Nami", team: "ORDER", position: "UTILITY", cs_min: 1.0, kill_weight: 1.0, build: &[(3865, 400), (3158, 900), (6617, 2200), (3504, 2200), (3107, 2300), (3222, 2300)] },
    RosterEntry { riot_id: "ElTanque#LAS", id: "Ornn", display: "Ornn", team: "CHAOS", position: "TOP", cs_min: 6.6, kill_weight: 1.0, build: &[(1054, 450), (3047, 1200), (3068, 2700), (3075, 2450), (3143, 2700), (2502, 2800)] },
    RosterEntry { riot_id: "Halcón#LAS", id: "Vi", display: "Vi", team: "CHAOS", position: "JUNGLE", cs_min: 5.2, kill_weight: 3.0, build: &[(1101, 450), (3047, 1200), (3071, 3000), (3053, 3200), (3742, 2900), (3156, 3100)] },
    RosterEntry { riot_id: "Lunita#LAS", id: "Syndra", display: "Syndra", team: "CHAOS", position: "MIDDLE", cs_min: 7.9, kill_weight: 3.0, build: &[(1056, 400), (3020, 1100), (6655, 2750), (4645, 3200), (3089, 3500), (3135, 3000)] },
    RosterEntry { riot_id: "Flechazo#LAS", id: "Caitlyn", display: "Caitlyn", team: "CHAOS", position: "BOTTOM", cs_min: 8.2, kill_weight: 3.0, build: &[(1055, 450), (3006, 1100), (3031, 3450), (3094, 2650), (3036, 3100), (3072, 3400)] },
    RosterEntry { riot_id: "Pixelito#LAS", id: "Lulu", display: "Lulu", team: "CHAOS", position: "UTILITY", cs_min: 0.9, kill_weight: 1.0, build: &[(3865, 400), (3158, 900), (3504, 2200), (6616, 2250), (3107, 2300), (3222, 2300)] },
];

fn spells_for(pos: &str) -> (&'static str, &'static str) {
    match pos {
        "TOP" => ("SummonerFlash", "SummonerTeleport"),
        "JUNGLE" => ("SummonerFlash", "SummonerSmite"),
        "MIDDLE" => ("SummonerFlash", "SummonerDot"),
        "BOTTOM" => ("SummonerFlash", "SummonerHeal"),
        _ => ("SummonerFlash", "SummonerExhaust"),
    }
}

fn mulberry(mut seed: u32) -> impl FnMut() -> f64 {
    move || {
        seed = seed.wrapping_add(0x6d2b_79f5);
        let mut t = (seed ^ (seed >> 15)).wrapping_mul(1 | seed);
        t = (t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t))) ^ t;
        ((t ^ (t >> 14)) as f64) / 4_294_967_296.0
    }
}

fn roster_name(idx: usize) -> &'static str {
    ROSTER[idx].riot_id.split('#').next().unwrap_or("")
}

pub fn demo_clock(started_ms: u64, now_ms: u64) -> f64 {
    240.0 + ((now_ms.saturating_sub(started_ms)) as f64 / 1000.0 * 4.0) % (1800.0 - 240.0)
}

#[derive(Clone)]
struct DemoEvent {
    time: f64,
    kind: &'static str,
    killer: String,
    victim: String,
    assisters: Vec<String>,
    dragon_type: &'static str,
    structure: &'static str,
}

fn build_events() -> Vec<DemoEvent> {
    let mut rnd = mulberry(20260);
    let mut events = vec![
        DemoEvent { time: 0.0, kind: "GameStart", killer: String::new(), victim: String::new(), assisters: vec![], dragon_type: "", structure: "" },
        DemoEvent { time: 65.0, kind: "MinionsSpawning", killer: String::new(), victim: String::new(), assisters: vec![], dragon_type: "", structure: "" },
    ];
    let order = [0usize, 1, 2, 3, 4];
    let chaos = [5usize, 6, 7, 8, 9];
    let pick_weighted = |side: &[usize], r_val: f64| -> usize {
        let total: f64 = side.iter().map(|&i| ROSTER[i].kill_weight).sum();
        let mut r = r_val * total;
        for &i in side {
            r -= ROSTER[i].kill_weight;
            if r <= 0.0 {
                return i;
            }
        }
        side[0]
    };

    let mut t = 150.0 + rnd() * 40.0;
    while t < 1800.0 {
        let blue = rnd() < 0.56;
        let (mine, theirs) = if blue { (&order, &chaos) } else { (&chaos, &order) };
        let killer_idx = pick_weighted(mine, rnd());
        let victim_idx = theirs[(rnd() * 5.0).floor().min(4.0) as usize];
        let mut assisters = Vec::new();
        for &i in mine {
            if i != killer_idx && rnd() < 0.38 {
                assisters.push(roster_name(i).to_string());
            }
        }
        events.push(DemoEvent {
            time: t,
            kind: "ChampionKill",
            killer: roster_name(killer_idx).to_string(),
            victim: roster_name(victim_idx).to_string(),
            assisters,
            dragon_type: "",
            structure: "",
        });
        t += 28.0 + rnd() * 44.0;
    }

    for (i, &dtype) in ["Fire", "Water", "Earth", "Fire", "Elder"].iter().enumerate() {
        let j = if rnd() < 0.6 { 1 } else { 6 };
        events.push(DemoEvent {
            time: 300.0 + (i as f64) * 305.0 + rnd() * 40.0,
            kind: "DragonKill",
            killer: roster_name(j).to_string(),
            victim: String::new(),
            assisters: vec![],
            dragon_type: dtype,
            structure: "",
        });
    }
    for i in 0..3 {
        events.push(DemoEvent {
            time: 500.0 + (i as f64) * 6.0,
            kind: "HordeKill",
            killer: roster_name(1).to_string(),
            victim: String::new(),
            assisters: vec![],
            dragon_type: "",
            structure: "",
        });
    }
    events.push(DemoEvent { time: 905.0, kind: "HeraldKill", killer: roster_name(6).to_string(), victim: String::new(), assisters: vec![], dragon_type: "", structure: "" });
    events.push(DemoEvent { time: 1335.0, kind: "BaronKill", killer: roster_name(1).to_string(), victim: String::new(), assisters: vec![], dragon_type: "", structure: "" });

    let turrets = [
        (760.0, "T2_L_03_A"), (840.0, "T1_R_03_A"), (930.0, "T2_C_05_A"),
        (1010.0, "T2_R_03_A"), (1105.0, "T1_L_03_A"), (1190.0, "T2_L_02_A"),
        (1290.0, "T2_C_04_A"), (1410.0, "T2_C_03_A"), (1490.0, "T1_C_05_A"),
        (1580.0, "T2_R_02_A"), (1700.0, "T2_C_02_A"),
    ];
    for (tt, sid) in turrets {
        let killer_idx = if sid.starts_with("T2") { 3 } else { 8 };
        events.push(DemoEvent {
            time: tt,
            kind: "TurretKilled",
            killer: roster_name(killer_idx).to_string(),
            victim: String::new(),
            assisters: vec![],
            dragon_type: "",
            structure: sid,
        });
    }
    events.push(DemoEvent { time: 1740.0, kind: "InhibKilled", killer: roster_name(3).to_string(), victim: String::new(), assisters: vec![], dragon_type: "", structure: "Barracks_T2_C1" });
    events.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));
    events
}

pub fn demo_game(t: f64) -> Value {
    let events = build_events();
    let visible: Vec<&DemoEvent> = events.iter().filter(|e| e.time <= t).collect();
    let mut k_arr = [0u64; 10];
    let mut d_arr = [0u64; 10];
    let mut a_arr = [0u64; 10];
    let mut died_at = [-999.0f64; 10];
    let mut by_name = HashMap::new();
    for i in 0..ROSTER.len() {
        by_name.insert(roster_name(i), i);
    }

    for e in &visible {
        if e.kind == "ChampionKill" {
            if let Some(&ki) = by_name.get(e.killer.as_str()) {
                k_arr[ki] += 1;
            }
            if let Some(&vi) = by_name.get(e.victim.as_str()) {
                d_arr[vi] += 1;
                died_at[vi] = e.time;
            }
            for ass in &e.assisters {
                if let Some(&ai) = by_name.get(ass.as_str()) {
                    a_arr[ai] += 1;
                }
            }
        }
    }

    let mut active_gold = 0.0;
    let mut all_players = Vec::with_capacity(ROSTER.len());
    for (i, r) in ROSTER.iter().enumerate() {
        let lv_div = if r.position == "UTILITY" { 110.0 } else { 92.0 };
        let level = (1 + (t / lv_div).floor() as u64).min(18);
        let cs = (((t - 90.0).max(0.0) / 60.0) * r.cs_min).round() as u64;
        let earned = 500.0 + (t - 110.0).max(0.0) * 2.04 + (cs as f64) * 21.0 + (k_arr[i] as f64) * 300.0 + (a_arr[i] as f64) * 150.0;
        let mut spent = 0.0;
        let mut items = Vec::new();
        for (slot, &(item_id, price)) in r.build.iter().enumerate() {
            if spent + (price as f64) <= earned {
                spent += price as f64;
                items.push(json!({ "itemID": item_id, "count": 1, "price": price, "slot": slot }));
            }
        }
        items.push(json!({ "itemID": 3340, "count": 1, "price": 0, "slot": 6 }));
        if i == 0 {
            active_gold = (earned - spent).round();
        }
        let respawn = 8.0 + (level as f64) * 2.2;
        let is_dead = (t - died_at[i]) < respawn;
        let (s1, s2) = spells_for(r.position);
        let mut parts = r.riot_id.split('#');
        let gn = parts.next().unwrap_or("");
        let tl = parts.next().unwrap_or("");
        let ward_rate = if r.position == "UTILITY" { 2.1 } else { 0.6 };
        let ward_score = ((t / 60.0) * ward_rate * 10.0).round() / 10.0;

        all_players.push(json!({
            "championName": r.display,
            "rawChampionName": format!("game_character_displayname_{}", r.id),
            "isBot": false,
            "isDead": is_dead,
            "items": items,
            "level": level,
            "position": r.position,
            "riotId": r.riot_id,
            "riotIdGameName": gn,
            "riotIdTagLine": tl,
            "summonerName": gn,
            "skinID": 0,
            "team": r.team,
            "scores": {
                "kills": k_arr[i],
                "deaths": d_arr[i],
                "assists": a_arr[i],
                "creepScore": cs,
                "wardScore": ward_score,
            },
            "summonerSpells": {
                "summonerSpellOne": { "rawDisplayName": format!("GeneratedTip_SummonerSpell_{s1}_DisplayName") },
                "summonerSpellTwo": { "rawDisplayName": format!("GeneratedTip_SummonerSpell_{s2}_DisplayName") },
            }
        }));
    }

    let ev_json: Vec<Value> = visible
        .iter()
        .enumerate()
        .map(|(idx, e)| {
            let mut obj = json!({
                "EventID": idx,
                "EventName": e.kind,
                "EventTime": e.time,
                "KillerName": e.killer,
            });
            if !e.dragon_type.is_empty() {
                obj["DragonType"] = json!(e.dragon_type);
            }
            if e.kind == "TurretKilled" {
                obj["TurretKilled"] = json!(format!("Turret_{}", e.structure));
            } else if e.kind == "InhibKilled" {
                obj["InhibKilled"] = json!(e.structure);
            }
            obj
        })
        .collect();

    json!({
        "activePlayer": {
            "riotId": ROSTER[0].riot_id,
            "riotIdGameName": roster_name(0),
            "riotIdTagLine": "LAS",
            "currentGold": active_gold,
            "level": all_players[0]["level"],
            "fullRunes": { "keystone": { "id": 8010 } },
        },
        "allPlayers": all_players,
        "events": { "Events": ev_json },
        "gameData": { "gameTime": t, "gameMode": "CLASSIC" },
    })
}
