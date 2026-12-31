use super::source::{source_answer, SourceError};
use super::{install_path_from_yaml, keep_after_failure, recent_games, BridgeEngine};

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

#[test]
fn tells_a_missing_player_from_a_source_failure() {
    assert_eq!(source_answer(&json!({ "result": { "content": [{ "text": "datos" }] } })), Ok("datos".into()));
    assert_eq!(source_answer(&json!({ "error": { "code": -32600, "message": "Summoner not found" } })), Err(SourceError::NotFound));
    assert_eq!(source_answer(&json!({ "error": { "code": -32000, "message": "Too many requests" } })), Err(SourceError::Unreachable));
    assert_eq!(source_answer(&json!({ "result": { "content": [] } })), Err(SourceError::Unreachable));
}

#[test]
fn scouting_ignores_practice_and_remakes() {
    let game = |id: u64, mode: &str, secs: u64| json!({ "gameId": id, "gameMode": mode, "gameDuration": secs, "participants": [{ "puuid": "yo", "championId": 1, "stats": {} }] });
    let history = json!({ "games": { "games": [game(1, "CLASSIC", 1800), game(2, "PRACTICETOOL", 900), game(3, "CLASSIC", 200)] } });
    let ids: Vec<_> = recent_games(Some(&history), "yo").iter().map(|g| g["id"].clone()).collect();
    assert_eq!(ids, vec![json!("1")]);
}

/// Sirve el puente por HTTP para revisar la interfaz en un navegador (`npm run dev:puente`). Solo local.
#[tokio::test(flavor = "multi_thread")]
#[ignore = "servidor de desarrollo: no termina solo"]
async fn dev_server() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let eng = BridgeEngine::new(std::env::temp_dir().join("veyralol-dev"));
    eng.spawn_loop(|| {});
    let listener = tokio::net::TcpListener::bind("127.0.0.1:5174").await.unwrap();
    loop {
        let (mut sock, _) = listener.accept().await.unwrap();
        let eng = eng.clone();
        tokio::spawn(async move {
            let mut raw = Vec::new();
            let mut buf = [0u8; 8192];
            let (head, body) = loop {
                let n = sock.read(&mut buf).await.unwrap_or(0);
                raw.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&raw).into_owned();
                if let Some((h, b)) = text.split_once("\r\n\r\n") {
                    let want = h.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
                    if b.len() >= want {
                        break (h.to_string(), b.to_string());
                    }
                }
                if n == 0 {
                    return;
                }
            };
            let mut first = head.split_whitespace();
            let (method, target) = (first.next().unwrap_or("GET"), first.next().unwrap_or("/"));
            let (path, query) = target.split_once('?').unwrap_or((target, ""));
            let (status, json) = eng.handle_request(method, path, query, serde_json::from_str(&body).ok()).await;
            let json = json.to_string();
            let _ = sock
                .write_all(format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{json}", json.len()).as_bytes())
                .await;
        });
    }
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

/// Lo que la prueba de arriba no toca: ARAM, sinergias, evaluación por modo y la calidad de cada build.
#[tokio::test]
#[ignore = "usa la red"]
async fn live_builds_smoke_test() {
    let eng = BridgeEngine::new(std::env::temp_dir().join("veyralol-smoke-builds"));
    let get = |path: &'static str, query: &'static str| {
        let eng = eng.clone();
        async move { eng.handle_request("GET", path, query, None).await }
    };
    let (top, jungle, adc, support, aram, synergy, eval) = tokio::join!(
        get("/bridge/meta/build", "champion=Darius&position=TOP&mode=Solo/D%C3%BAo"),
        get("/bridge/meta/build", "champion=LeeSin&position=JUNGLE&mode=Flexible"),
        get("/bridge/meta/build", "champion=Jinx&position=ADC&mode=Solo/D%C3%BAo"),
        get("/bridge/meta/build", "champion=Nami&position=SUPPORT&mode=Solo/D%C3%BAo"),
        get("/bridge/meta/build", "champion=Ahri&position=MID&mode=ARAM&championKey=103"),
        get("/bridge/meta/picks", "position=JUNGLE&ally=Ahri&allyPos=MID"),
        get("/bridge/meta/mode-eval", "champions=Ahri,Garen&mode=ARAM"),
    );
    for (name, (status, build)) in [("top", &top), ("jungla", &jungle), ("adc", &adc), ("support", &support), ("aram", &aram)] {
        assert_eq!(*status, 200, "{name}: {build}");
        assert!(build["core"]["ids"].as_array().is_some_and(|a| a.len() >= 2), "{name}: objetos {}", build["core"]);
        assert!(build["runes"]["primaryIds"].as_array().is_some_and(|a| a.len() >= 4), "{name}: runas {}", build["runes"]);
        assert_eq!(build["spells"].as_array().map(|a| a.len()), Some(2), "{name}: hechizos");
        assert!(build["staleSince"].is_null(), "{name}: son datos guardados, la fuente no respondió");
    }
    assert_eq!(synergy.0, 200);
    assert!(!synergy.1["synergies"].as_array().expect("synergies").is_empty());
    assert_eq!(eval.1["results"].as_object().map(|o| o.len()), Some(2), "{}", eval.1);
}
