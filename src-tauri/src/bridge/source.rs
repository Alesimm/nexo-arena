//! Consultas a la fuente pública de builds, meta y perfiles.
use super::*;

/// Por qué no hubo datos: la fuente contestó que no los tiene o no se pudo hablar con ella.
#[derive(Debug, PartialEq)]
pub(super) enum SourceError {
    NotFound,
    Unreachable,
}

/// Texto útil de una respuesta. «Not found» es una contestación válida; cualquier otro error, un fallo de la fuente.
pub(super) fn source_answer(reply: &Value) -> Result<String, SourceError> {
    match reply["result"]["content"][0]["text"].as_str() {
        Some(text) => Ok(text.to_string()),
        None if reply["error"]["message"].as_str().is_some_and(|m| m.to_lowercase().contains("not found")) => Err(SourceError::NotFound),
        None => Err(SourceError::Unreachable),
    }
}

impl BridgeEngine {
    pub(super) async fn opgg_mcp_call(&self, name: &str, args: Value) -> Option<String> {
        self.ask_source(name, args).await.ok()
    }

    pub(super) async fn ask_source(&self, name: &str, mut args: Value) -> Result<String, SourceError> {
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
            .map_err(|_| SourceError::Unreachable)?;
        if !res.status().is_success() {
            return Err(SourceError::Unreachable);
        }
        source_answer(&res.json::<Value>().await.map_err(|_| SourceError::Unreachable)?)
    }

    pub(super) async fn fetch_cdragon_augments(&self) -> Vec<CDragonAug> {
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

    pub(super) async fn fetch_opgg_picks(&self, position: &str, ally: &str, ally_pos: &str) -> Option<Value> {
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

    pub(super) async fn fetch_opgg_pro_builds(&self, champ_id: &str, champ_key: Option<&str>) -> Vec<Value> {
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

    pub(super) async fn fetch_opgg_build(&self, champ_id: &str, position: &str, mode: &str, champ_key: Option<&str>) -> Option<Value> {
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

    pub(super) async fn fetch_opgg_summoner_scout(&self, riot_id: &str, region: &str, champ_key: Option<&str>) -> Option<Value> {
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
}
