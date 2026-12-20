// Puente local con League of Legends y con la API oficial de Riot.
//
// Qué hace:
//  - Lee (solo lectura) el cliente de LoL que corre en ESTE PC: fase de la partida, si es
//    personalizada, participantes en vivo y resultado al terminar.
//  - Consulta la API oficial de Riot con tu clave, que se queda en este proceso y nunca llega
//    al navegador (Riot prohíbe incluir la clave en el cliente).
//
// Qué no hace, a propósito: no lee memoria del juego, no inyecta nada, no pulsa botones ni
// realiza acciones en tu nombre. Solo peticiones HTTP a 127.0.0.1, el patrón que Riot tolera.

import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { demoClock, demoGame } from './demo.mjs';

const IN_GAME = new Set(['GameStart', 'InProgress', 'Reconnect']);
const POST_GAME = new Set(['WaitingForStats', 'PreEndOfGame', 'EndOfGame']);
const QUEUE_LABEL = {
  400: 'Normal',
  420: 'Solo/Dúo',
  430: 'Normal',
  440: 'Flexible',
  450: 'ARAM',
  480: 'Rápida',
  490: 'Rápida',
  900: 'ARURF',
  830: 'Coop vs IA',
  840: 'Coop vs IA',
  850: 'Coop vs IA',
  870: 'Coop vs IA',
  880: 'Coop vs IA',
  890: 'Coop vs IA',
  1700: 'Arena',
  1900: 'URF',
  2000: 'Tutorial',
  2300: 'ARAM Caos',
  2400: 'ARAM Caos',
};

function resolveQueueName(qid, isCustom, gMode, desc = '') {
  if (isCustom) return 'Personalizada';
  if (qid != null && QUEUE_LABEL[qid]) return QUEUE_LABEL[qid];
  const upDesc = String(desc || '').toUpperCase();
  const upMode = String(gMode || '').toUpperCase();
  if (upDesc.includes('CAOS') || upDesc.includes('MAYHEM') || upMode === 'KIWI') return 'ARAM Caos';
  if (upMode === 'CHERRY' || upDesc.includes('ARENA')) return 'Arena';
  if (upMode === 'ARAM' || upDesc.includes('ARAM')) return 'ARAM';
  if (upDesc.includes('BOT') || upDesc.includes('COOP') || upDesc.includes('INTRO')) return 'Coop vs IA';
  if (upMode === 'URF' || upMode === 'ULTBOOK') return upMode;
  return null;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const riotIdOf = (name, tag) => (name ? (tag ? `${name}#${tag}` : String(name)) : '');

// ───────────── Normalización de los tres orígenes del resultado ─────────────

/** Sala actual del cliente (/lol-lobby/v2/lobby): útil para importar jugadores sin teclear Riot IDs. */
export function parseLobby(lobby) {
  if (!lobby || typeof lobby !== 'object') return null;
  const cfg = lobby.gameConfig ?? {};
  const isCustom = Boolean(cfg.isCustom);
  const member = (m, fallbackTeam = 100) => {
    const riotId = riotIdOf(m?.riotIdGameName ?? m?.summonerName, m?.riotIdTagLine);
    return {
      riotId,
      puuid: m?.puuid ?? undefined,
      team: m?.teamId === 200 || fallbackTeam === 200 ? 200 : 100,
      bot: Boolean(m?.isBot),
    };
  };
  let players = [];
  if (isCustom && (Array.isArray(cfg.customTeam100) || Array.isArray(cfg.customTeam200))) {
    players = [
      ...(Array.isArray(cfg.customTeam100) ? cfg.customTeam100.map((m) => member(m, 100)) : []),
      ...(Array.isArray(cfg.customTeam200) ? cfg.customTeam200.map((m) => member(m, 200)) : []),
    ];
  } else if (Array.isArray(lobby.members)) {
    players = lobby.members.map((m) => member(m, m?.teamId ?? 100));
  }
  const spectators = Array.isArray(cfg.customSpectators) ? cfg.customSpectators.map((m) => member(m, 0)) : [];
  players = players.filter((p) => !p.bot && p.riotId);
  const cleanSpecs = spectators.filter((p) => !p.bot && p.riotId);
  if (!players.length && !cleanSpecs.length) return null;
  const qid = num(cfg.queueId) ?? null;
  return {
    isCustom,
    mapId: num(cfg.mapId) ?? null,
    queueId: qid,
    queueName: resolveQueueName(qid, isCustom, cfg.gameMode, '') ?? (isCustom ? 'Personalizada' : null),
    players,
    spectators: cleanSpecs,
  };
}

/** Selección de campeones del cliente (/lol-champ-select/v1/session). */
export function parseChampSelect(cs, session = null) {
  if (!cs || typeof cs !== 'object') return null;
  const byPuuid = new Map();
  const gd = session?.gameData;
  for (const list of [gd?.teamOne, gd?.teamTwo]) {
    if (!Array.isArray(list)) continue;
    for (const p of list) {
      const id = riotIdOf(p?.riotIdGameName ?? p?.summonerName, p?.riotIdTagLine);
      if (p?.puuid && id) byPuuid.set(p.puuid, id);
    }
  }
  const actions = Array.isArray(cs.actions) ? cs.actions.flat() : [];
  const pickDone = new Set(actions.filter((a) => a?.type === 'pick' && a?.completed && a?.championId > 0).map((a) => a.actorCellId));
  const mapMember = (m, team) => {
    const cid = num(m?.championId) || num(m?.championPickIntent) || 0;
    const puuid = m?.puuid ?? undefined;
    const riotId = riotIdOf(m?.riotIdGameName ?? m?.gameName, m?.riotIdTagLine ?? m?.tagLine) || (puuid ? byPuuid.get(puuid) : '') || '';
    const pos = typeof m?.assignedPosition === 'string' && m.assignedPosition && m.assignedPosition !== 'NONE' ? m.assignedPosition.toUpperCase() : null;
    return {
      cellId: num(m?.cellId) ?? 0,
      team,
      puuid,
      riotId,
      championKey: cid > 0 ? String(cid) : undefined,
      completed: Boolean(m?.championId > 0 && (pickDone.has(m?.cellId) || cs.timer?.phase === 'FINALIZATION')),
      position: pos,
      spells: [num(m?.spell1Id), num(m?.spell2Id)].filter((x) => x && x > 0),
    };
  };
  const myTeam = (Array.isArray(cs.myTeam) ? cs.myTeam : []).map((m) => mapMember(m, 100));
  const theirTeam = (Array.isArray(cs.theirTeam) ? cs.theirTeam : []).map((m) => mapMember(m, 200));
  if (!myTeam.length && !theirTeam.length) return null;
  const cleanBans = (arr) => (Array.isArray(arr) ? arr.filter((x) => typeof x === 'number' && x > 0).map(String) : []);
  let myTeamBans = cleanBans(cs.bans?.myTeamBans);
  let theirTeamBans = cleanBans(cs.bans?.theirTeamBans);
  if (!myTeamBans.length && !theirTeamBans.length) {
    const myCells = new Set(myTeam.map((m) => m.cellId));
    for (const a of actions) {
      if (a?.type === 'ban' && a?.completed && a?.championId > 0) {
        (myCells.has(a.actorCellId) ? myTeamBans : theirTeamBans).push(String(a.championId));
      }
    }
  }
  const isCustom = Boolean(cs.isCustomGame ?? gd?.isCustomGame);
  const qid = num(gd?.queue?.id) ?? null;
  const gMode = typeof gd?.queue?.gameMode === 'string' && gd.queue.gameMode ? gd.queue.gameMode : cs.benchEnabled ? 'ARAM' : 'CLASSIC';
  const qDesc = gd?.queue?.description ?? gd?.queue?.name ?? '';
  const benchChampions = Array.isArray(cs.benchChampions) ? cs.benchChampions.map((b) => num(b?.championId)).filter((x) => x && x > 0).map(String) : [];
  return {
    isCustom,
    phase: typeof cs.timer?.phase === 'string' ? cs.timer.phase : 'PLANNING',
    timeLeftSec: Math.max(0, Math.ceil((num(cs.timer?.adjustedTimeLeftInPhase) ?? 0) / 1000)),
    localCellId: num(cs.localPlayerCellId) ?? null,
    queueId: qid,
    queueName: resolveQueueName(qid, isCustom, gMode, qDesc) ?? (cs.benchEnabled ? 'ARAM' : null),
    gameMode: gMode,
    benchEnabled: Boolean(cs.benchEnabled),
    benchChampions,
    myTeam,
    theirTeam,
    bans: { myTeam: myTeamBans, theirTeam: theirTeamBans },
  };
}

/**
 * Parsea la respuesta compacta de OP.GG MCP (lol_get_champion_analysis) en datos reales
 * del parche actual: core items, botas, iniciales, runas, hechizos, habilidades y counters.
 */
export function parseOpggAnalysis(text) {
  if (typeof text !== 'string' || !text.includes('LolGetChampionAnalysis(')) return null;
  const body = text.slice(text.indexOf('LolGetChampionAnalysis('));
  const coreMatches = [...body.matchAll(/CoreItems\(\[([0-9,\s]*)\],\[([^\]]*)\],(\d+),(\d+),([0-9.]+)\)/g)].map((m) => {
    const ids = m[1].split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
    const play = Number(m[3]) || 0;
    const win = Number(m[4]) || 0;
    return { ids, play, win, winRate: play > 0 ? win / play : 0, pickRate: Number(m[5]) || 0 };
  });
  const core = coreMatches.find((c) => c.ids.length >= 3) ?? null;
  const boots = coreMatches.find((c) => c.ids.length === 1 && c.ids[0] >= 3000 && c.ids[0] < 3200) ?? null;
  const starter = coreMatches.find((c) => c.ids.length >= 1 && c.ids.some((id) => id < 2100 || id === 3865 || id === 3112 || id === 3184 || id === 2051)) ?? null;
  const spells = coreMatches.find((c) => c.ids.length === 2 && c.ids.every((id) => id > 0 && id < 60)) ?? null;
  const extraItems = coreMatches.filter((c) => c.ids.length === 1 && c.ids[0] >= 2500 && c !== boots).map((c) => c.ids[0]);

  const runeMatch = body.match(/Runes\(\d+,(\d+),"[^"]*",\[([0-9,\s]+)\],\[[^\]]*\],(\d+),"[^"]*",\[([0-9,\s]+)\],\[[^\]]*\],\[([0-9,\s]*)\],\[[^\]]*\],(\d+),(\d+)/);
  const runes = runeMatch
    ? {
        primaryStyleId: Number(runeMatch[1]),
        primaryIds: runeMatch[2].split(',').map((s) => Number(s.trim())).filter(Boolean),
        secondaryStyleId: Number(runeMatch[3]),
        secondaryIds: runeMatch[4].split(',').map((s) => Number(s.trim())).filter(Boolean),
        play: Number(runeMatch[6]) || 0,
        win: Number(runeMatch[7]) || 0,
      }
    : null;

  const skillsMatch = body.match(/Skills\(\[([^\]]+)\],(\d+),(\d+)/);
  const order = skillsMatch
    ? skillsMatch[1].replace(/"/g, '').split(',').map((s) => s.trim()).filter((s) => ['Q', 'W', 'E', 'R'].includes(s))
    : [];
  const masteryMatch = body.match(/SkillMasteries\(\[([^\]]+)\],(\d+),(\d+)/);
  const priority = masteryMatch
    ? masteryMatch[1].replace(/"/g, '').split(',').map((s) => s.trim()).filter((s) => ['Q', 'W', 'E'].includes(s))
    : [];

  const avgRaw = body.match(/AverageStats\(([^)]+)\)/);
  let summary = null;
  if (avgRaw) {
    const p = avgRaw[1].split(',').map((s) => Number(s.trim()));
    if (p.length >= 7) {
      summary = { games: p[0] || 0, winRate: p[1] || 0, pickRate: p[2] || 0, banRate: p[3] || 0, kda: p[4] || 0, tier: p[5] || 3, rank: p[6] || 0 };
    } else if (p.length >= 6) {
      // En ARAM no existe ban_rate: (play, win_rate, pick_rate, kda, tier, rank)
      summary = { games: p[0] || 0, winRate: p[1] || 0, pickRate: p[2] || 0, banRate: 0, kda: p[3] || 0, tier: p[4] || 3, rank: p[5] || 0 };
    }
  }

  const counters = [...body.matchAll(/Counter\((\d+),"([^"]+)",(\d+),(\d+)\)/g)]
    .slice(0, 6)
    .map((m) => {
      const play = Number(m[3]) || 0;
      const win = Number(m[4]) || 0;
      return { championId: String(m[1]), name: m[2], play, win, winRate: play > 0 ? win / play : 0 };
    });

  if (!core && !runes && !order.length && !summary) return null;
  return {
    source: 'opgg',
    summary,
    core,
    boots,
    starter,
    extraItems: [...new Set(extraItems)].slice(0, 8),
    spells: spells?.ids ?? [],
    runes,
    skills: order.length ? { order, priority: priority.length === 3 ? priority : ['Q', 'E', 'W'], play: Number(skillsMatch?.[2] ?? 0), win: Number(skillsMatch?.[3] ?? 0) } : null,
    counters,
  };
}

/**
 * Parsea la lista meta por línea de OP.GG MCP (lol_list_lane_meta_champions).
 */
export function parseOpggTierList(text) {
  if (typeof text !== 'string' || !text.includes('LolListLaneMetaChampions(')) return [];
  const body = text.slice(text.indexOf('LolListLaneMetaChampions('));
  const ROLE_TAG = { Top: 'TOP', Jungle: 'JUNGLE', Mid: 'MID', Adc: 'ADC', Support: 'SUPPORT' };
  return [...body.matchAll(/(Top|Jungle|Mid|Adc|Support)\("([^"]+)",(true|false),(\d+),(\d+),(\d+),([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),(\d+),(\d+),(\d+),(\d+)\)/g)].map((m) => {
    const play = Number(m[4]) || 0;
    const win = Number(m[5]) || 0;
    return {
      position: ROLE_TAG[m[1]] ?? 'MID',
      name: m[2],
      play,
      win,
      winRate: play > 0 ? win / play : Number(m[7]) || 0,
      pickRate: Number(m[8]) || 0,
      banRate: Number(m[10]) || 0,
      kda: Number(m[11]) || 0,
      tier: Number(m[12]) || 3,
      rank: Number(m[13]) || 99,
    };
  });
}

const TIER_LETTER = { 1: 'S', 2: 'A', 3: 'B', 4: 'C', 5: 'D' };
const normAug = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function editSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 6 && b.length >= 6 && (a.includes(b) || b.includes(a))) {
    return Math.max(0.84, Math.min(a.length, b.length) / Math.max(a.length, b.length));
  }
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > Math.max(6, Math.ceil(Math.max(m, n) * 0.45))) return 0;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return 1 - dp[n] / Math.max(m, n);
}

const AUG_STOPWORDS = new Set(['the', 'and', 'for', 'with', 'your', 'you', 'that', 'this', 'from', 'into', 'when', 'after', 'all', 'are', 'per', 'los', 'las', 'con', 'por', 'para', 'que', 'una', 'uno', 'del', 'tus', 'sus', 'tras', 'cada', 'mas']);
const augTokens = (s) =>
  new Set(
    normAug(s)
      .split(' ')
      .filter((w) => w.length >= 4 && !AUG_STOPWORDS.has(w)),
  );

function descOverlapScore(lineText, descText) {
  const lt = augTokens(lineText);
  if (lt.size < 3) return 0;
  const dt = augTokens(descText);
  if (dt.size < 3) return 0;
  let hit = 0;
  for (const w of lt) if (dt.has(w)) hit++;
  const ratio = hit / lt.size;
  return hit >= 3 && ratio >= 0.6 ? Math.min(0.82, 0.55 + ratio * 0.25) : 0;
}

const RARITY_LABEL = { 1: 'Plata', 2: 'Oro', 3: 'Prismático' };

function estimateUnrankedAugment(rarity = 2) {
  if (rarity === 3) return { tier: 2, tierLabel: 'A', score: 78, verdict: 'Est. · Prismático' };
  if (rarity === 2) return { tier: 3, tierLabel: 'B', score: 66, verdict: 'Est. · Oro' };
  return { tier: 3, tierLabel: 'B', score: 58, verdict: 'Est. · Plata' };
}

/**
 * Parsea aumentos de ARAM Caos (Mayhem) / Arena de OP.GG MCP (lol_list_aram_augments)
 * incluyendo filas con nombre/descripción `null` (para completarlas luego con CommunityDragon),
 * calibrando las calificaciones D..S según el percentil real del campeón y filtrando valores
 * atípicos con popularidad 0 (p. ej. 170.0 pts con 0 partidas).
 */
export function parseOpggAramAugments(text, limit = 250) {
  if (typeof text !== 'string' || !text.includes('LolListAramAugments(')) return [];
  const body = text.slice(text.indexOf('LolListAramAugments('));
  const rx = /Augment\((\d+),(?:"((?:\\.|[^"\\])*)"|null),(?:"((?:\\.|[^"\\])*)"|null),(\d+),([0-9.]+),([0-9.]+)\)/g;
  const raw = [...body.matchAll(rx)].map((m) => {
    const performance = Number(m[5]) || 0;
    const popular = Number(m[6]) || 0;
    const lowSample = popular <= 0.005;
    const opggTier = Number(m[4]) || 5;
    // Sin muestra real (popular <= 0.005) evitamos que un 170.0 artificial domine la lista.
    const composite = lowSample
      ? Math.min(performance, 55) * 0.6
      : performance + Math.min(9, Math.sqrt(popular) * 14);
    const cleanDesc = (m[3] ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\\"/g, '"').replace(/\s+/g, ' ').trim();
    return {
      id: Number(m[1]),
      name: m[2] ?? '',
      desc: cleanDesc,
      opggTier,
      rarity: opggTier <= 3 ? 3 : opggTier === 4 ? 2 : 1,
      performance,
      popular,
      lowSample,
      composite,
    };
  });

  const valid = raw.filter((a) => !a.lowSample && a.performance > 0).sort((a, b) => b.composite - a.composite);
  const rankById = new Map(valid.map((a, idx) => [a.id, idx]));
  const totalValid = valid.length;

  return raw
    .map((a) => {
      let tier = 5;
      let score = 42;
      let estimated = false;
      const rank = rankById.get(a.id);
      if (rank != null && totalValid > 0) {
        const pctRank = totalValid === 1 ? 0 : rank / Math.max(1, totalValid - 1);
        tier = pctRank <= 0.16 ? 1 : pctRank <= 0.4 ? 2 : pctRank <= 0.7 ? 3 : pctRank <= 0.9 ? 4 : 5;
        score = Math.round(98 - pctRank * 48);
      } else if (a.performance > 0) {
        estimated = true;
        tier = a.performance >= 80 && a.popular > 0 ? 3 : 4;
        score = Math.min(68, Math.round(45 + Math.min(a.performance, 100) * 0.2));
      } else {
        estimated = true;
        tier = 4;
        score = 45;
      }
      return {
        id: a.id,
        name: a.name,
        desc: a.desc,
        rarity: a.rarity,
        tier,
        tierLabel: TIER_LETTER[tier] ?? 'C',
        score,
        lowSample: a.lowSample,
        estimated,
        performance: a.performance,
        popular: a.popular,
      };
    })
    .sort((a, b) => a.tier - b.tier || b.score - a.score || b.popular - a.popular)
    .slice(0, limit);
}

/**
 * Empareja líneas OCR de la ventana de LoL contra la lista bilingüe de aumentos del campeón activo.
 * Usa coincidencia por título (ES/EN) y respaldo por palabras clave de la descripción (cuando el
 * título queda parcialmente recortado o ilegible), validando alineación horizontal.
 */
export function matchOnScreenAugments(ocrLines, augments) {
  if (!Array.isArray(ocrLines) || !ocrLines.length || !Array.isArray(augments) || !augments.length) return null;
  const indexed = augments.map((a) => ({
    aug: a,
    es: normAug(a.name),
    en: normAug(a.nameEn ?? a.name),
    descEs: a.desc ?? '',
    descEn: a.descEn ?? '',
  }));

  const hits = [];
  for (const line of ocrLines) {
    const cx = Number(line?.cx);
    const cy = Number(line?.cy);
    const text = normAug(line?.text);
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || text.length < 4) continue;
    if (cy < 0.16 || cy > 0.66 || cx < 0.05 || cx > 0.95) continue;

    let best = null;
    for (const entry of indexed) {
      const sEs = entry.es.length >= 4 ? editSimilarity(text, entry.es) : 0;
      const sEn = entry.en.length >= 4 ? editSimilarity(text, entry.en) : 0;
      let sim = Math.max(sEs, sEn);
      if (sim < 0.72) {
        const dEs = entry.descEs ? descOverlapScore(text, entry.descEs) : 0;
        const dEn = entry.descEn ? descOverlapScore(text, entry.descEn) : 0;
        const dSim = Math.max(dEs, dEn);
        if (dSim > sim) sim = dSim;
      }
      if (sim >= 0.68 && (!best || sim > best.sim)) {
        best = { aug: entry.aug, sim };
      }
    }
    if (best) hits.push({ cx, cy, sim: best.sim, aug: best.aug });
  }
  if (hits.length < 2) return null;

  const slotOf = (cx) => (cx < 0.37 ? 0 : cx <= 0.63 ? 1 : 2);
  const bySlot = new Map();
  for (const h of hits) {
    const slot = slotOf(h.cx);
    const prev = bySlot.get(slot);
    if (!prev || h.sim > prev.sim) bySlot.set(slot, h);
  }
  if (bySlot.size < 2) return null;

  const chosen = [...bySlot.entries()].sort((a, b) => a[0] - b[0]).map(([slot, h]) => ({ slot, ...h }));
  // Verifica alineación horizontal (los títulos o descripciones de las 3 cartas comparten banda similar).
  const ys = chosen.map((c) => c.cy).sort((a, b) => a - b);
  const spread = ys[ys.length - 1] - ys[0];
  if (spread > 0.16) return null;

  // Evita falsos positivos repetidos del mismo aumento si el OCR leyó varias líneas de la misma carta.
  const uniqueNames = new Set(chosen.map((c) => normAug(c.aug.nameEn || c.aug.name || String(c.aug.id))));
  if (uniqueNames.size < chosen.length) return null;

  const topScore = Math.max(...chosen.map((c) => c.aug.score ?? 0));
  const sortedScores = chosen.map((c) => c.aug.score ?? 0).sort((a, b) => b - a);
  const hasRealWinner = chosen.some((c) => !c.aug.lowSample && !c.aug.estimated) && sortedScores[0] > (sortedScores[1] ?? -1);
  const verdictFor = (aug) => {
    if (aug.verdict) return aug.verdict;
    if (aug.lowSample || aug.estimated) return `Est. · ${RARITY_LABEL[aug.rarity] ?? 'Oro'}`;
    if (aug.tier === 1) return 'Imprescindible';
    if (aug.tier === 2) return 'Muy buena';
    if (aug.tier === 3) return 'Sólida';
    if (aug.tier === 4) return 'Situacional';
    return 'Evitar';
  };
  return {
    avgCy: chosen.reduce((s, c) => s + c.cy, 0) / chosen.length,
    cards: chosen.map((c) => ({
      slot: c.slot,
      cx: c.cx,
      cy: c.cy,
      id: c.aug.id,
      name: c.aug.name,
      nameEn: c.aug.nameEn ?? c.aug.name,
      tier: c.aug.tier,
      tierLabel: c.aug.tierLabel ?? TIER_LETTER[c.aug.tier] ?? 'B',
      score: c.aug.score ?? 0,
      performance: Math.round((c.aug.performance ?? 0) * 10) / 10,
      popular: Math.round((c.aug.popular ?? 0) * 1000) / 10,
      verdict: verdictFor(c.aug),
      lowSample: Boolean(c.aug.lowSample),
      estimated: Boolean(c.aug.estimated),
      bestPick: hasRealWinner ? (c.aug.score ?? 0) === topScore : sortedScores[0] > (sortedScores[1] ?? -1) && (c.aug.score ?? 0) === topScore,
    })),
  };
}

let cdragonAugmentsCache = null;

async function fetchCDragonAugmentCatalog() {
  if (cdragonAugmentsCache && Date.now() - cdragonAugmentsCache.at < 6 * 3600_000) return cdragonAugmentsCache.list;
  const loadJson = (locale) =>
    fetch(`https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/${locale}/v1/cherry-augments.json`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => []);
  const [esRaw, enRaw] = await Promise.all([loadJson('es_mx'), loadJson('default')]);
  const enById = new Map((Array.isArray(enRaw) ? enRaw : []).map((a) => [a.id, a]));
  const mapList = Array.isArray(esRaw) && esRaw.length ? esRaw : Array.isArray(enRaw) ? enRaw : [];
  const rarityNum = { kSilver: 1, kGold: 2, kPrismatic: 3 };
  const list = mapList
    .filter((a) => a?.id && (a.nameTRA || enById.get(a.id)?.nameTRA))
    .map((a) => {
      const en = enById.get(a.id);
      const r = rarityNum[a.rarity] ?? 2;
      return {
        id: Number(a.id),
        name: String(a.nameTRA || en?.nameTRA || ''),
        nameEn: String(en?.nameTRA || a.nameTRA || ''),
        rarity: r,
        tags: Array.isArray(a.augmentDisplayTags) ? a.augmentDisplayTags : [],
      };
    });
  if (list.length) cdragonAugmentsCache = { at: Date.now(), list };
  return list;
}

async function fetchOpggAugmentsBilingual(championKey) {
  const id = Number(championKey);
  if (!id || id <= 0) return [];
  const callLang = (lang) =>
    fetch('https://mcp-api.op.gg/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'lol_list_aram_augments', arguments: { champion_id: id, lang } },
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.result?.content?.[0]?.text ?? null)
      .catch(() => null);

  const [esText, enText, catalog] = await Promise.all([callLang('es_ES'), callLang('en_US'), fetchCDragonAugmentCatalog()]);
  const esList = parseOpggAramAugments(esText, 250);
  const enList = parseOpggAramAugments(enText, 250);
  const enById = new Map(enList.map((a) => [a.id, a]));
  const catById = new Map(catalog.map((c) => [c.id, c]));
  const base = esList.length ? esList : enList;
  const merged = base.map((a) => {
    const en = enById.get(a.id);
    const cat = catById.get(a.id);
    return {
      ...a,
      name: a.name || cat?.name || en?.name || '',
      nameEn: en?.name || cat?.nameEn || a.name || cat?.name || '',
      descEn: en?.desc || '',
      rarity: cat?.rarity ?? a.rarity,
    };
  });

  const seenId = new Set(merged.map((a) => a.id));
  const byNorm = new Map();
  for (const a of merged) {
    if (a.name) byNorm.set(normAug(a.name), a);
    if (a.nameEn) byNorm.set(normAug(a.nameEn), a);
  }
  // Completa con el catálogo completo (Arena + ARAM Caos ES/EN) para que siempre se reconozcan las cartas.
  for (const c of catalog) {
    if (seenId.has(c.id)) continue;
    const statsRef = byNorm.get(normAug(c.nameEn)) ?? byNorm.get(normAug(c.name));
    if (statsRef) {
      merged.push({ ...statsRef, id: c.id, name: c.name || statsRef.name, nameEn: c.nameEn || statsRef.nameEn, rarity: c.rarity });
    } else {
      const est = estimateUnrankedAugment(c.rarity);
      merged.push({
        id: c.id,
        name: c.name,
        nameEn: c.nameEn,
        desc: '',
        descEn: '',
        rarity: c.rarity,
        tier: est.tier,
        tierLabel: est.tierLabel,
        score: est.score,
        verdict: est.verdict,
        lowSample: true,
        estimated: true,
        performance: 0,
        popular: 0,
      });
    }
    seenId.add(c.id);
  }
  return merged;
}

/**
 * Parsea sinergias entre un campeón aliado y picks del rol destino (lol_get_champion_synergies).
 */
export function parseOpggSynergies(text) {
  if (typeof text !== 'string' || !text.includes('LolGetChampionSynergies(')) return [];
  const body = text.slice(text.indexOf('LolGetChampionSynergies('));
  return [...body.matchAll(/Synergie\(\d+,"([^"]+)","[^"]*",(\d+),"([^"]+)","[^"]*",\d+,[^,]+,(\d+),(\d+),([0-9.]+),SynergyTierData\((\d+)/g)].map((m) => {
    const play = Number(m[4]) || 0;
    const win = Number(m[5]) || 0;
    return {
      allyName: m[1],
      championId: String(m[2]),
      name: m[3],
      play,
      win,
      winRate: play > 0 ? win / play : Number(m[6]) || 0,
      tier: Number(m[7]) || 3,
    };
  });
}

const OPGG_POS = { ALL: 'all', TOP: 'top', JUNGLE: 'jungle', MID: 'mid', MIDDLE: 'mid', ADC: 'adc', BOTTOM: 'adc', SUPPORT: 'support', UTILITY: 'support' };
const OPGG_CHAMP_MAP = { MonkeyKing: 'WUKONG', AurelionSol: 'AURELION_SOL', DrMundo: 'DR_MUNDO', JarvanIV: 'JARVAN_IV', KogMaw: 'KOG_MAW', LeeSin: 'LEE_SIN', MasterYi: 'MASTER_YI', MissFortune: 'MISS_FORTUNE', RekSai: 'REK_SAI', Renata: 'RENATA_GLASC', TahmKench: 'TAHM_KENCH', TwistedFate: 'TWISTED_FATE', XinZhao: 'XIN_ZHAO', KSante: 'KSANTE', Belveth: 'BEL_VETH' };
const opggChamp = (id) => OPGG_CHAMP_MAP[id] ?? String(id).replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
const opggPos = (pos) => OPGG_POS[String(pos ?? 'MID').toUpperCase()] ?? 'mid';

async function opggMcpCall(name, args) {
  const res = await fetch('https://mcp-api.op.gg/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { ...args, lang: 'es_ES', client_app: 'NexoArena/0.9.11' } },
    }),
  });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  return json?.result?.content?.[0]?.text ?? null;
}

/**
 * Parsea el top 3 de jugadores OTP / Master+ de un campeón (lol_list_champion_leaderboard).
 */
export function parseOpggLeaderboard(text) {
  if (typeof text !== 'string' || !text.includes('LolListChampionLeaderboard(')) return [];
  const body = text.slice(text.indexOf('LolListChampionLeaderboard('));
  const rx = /Leaderboard\((\d+),Summoner\(\d+,"[^"]*","[^"]*","[^"]*","([^"]+)","([^"]+)","[^"]*","[^"]*","([^"]*)",\d+,"[^"]*",\[LeagueStat\("SOLORANKED",TierInfo\("([^"]*)",[^,]*,(\d+|null)/g;
  const out = [];
  for (const m of body.matchAll(rx)) {
    out.push({
      rank: Number(m[1]) || out.length + 1,
      gameName: m[2],
      tagLine: m[3],
      profileImageUrl: m[4] || null,
      tier: (m[5] || 'MASTER').toUpperCase(),
      lp: m[6] && m[6] !== 'null' ? Number(m[6]) : 0,
    });
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Parsea la partida más reciente con un campeón concreto desde lol_list_summoner_matches.
 */
export function parseOpggProMatch(text, championKey) {
  if (typeof text !== 'string' || !text.includes('LolListSummonerMatches(')) return null;
  const body = text.slice(text.indexOf('LolListSummonerMatches('));
  const rx = /GameHistory\("[^"]*","([^"]+)",\[Participant\(Summoner\("[^"]*"\),(\d+),"[^"]*","[^"]*",\[([0-9,\s]*)\],Stats\((\d+),(\d+),(\d+),"(WIN|LOSE)"\)\)\]\)/g;
  for (const m of body.matchAll(rx)) {
    if (championKey && String(m[2]) !== String(championKey)) continue;
    const items = m[3].split(',').map((s) => Number(s.trim())).filter((n) => n >= 2000);
    if (items.length < 2) continue;
    return {
      createdAt: m[1],
      championKey: String(m[2]),
      items: items.slice(0, 6),
      k: Number(m[4]) || 0,
      d: Number(m[5]) || 0,
      a: Number(m[6]) || 0,
      win: m[7] === 'WIN',
    };
  }
  return null;
}

async function fetchOpggProBuilds(championId, championKey) {
  const lbText = await opggMcpCall('lol_list_champion_leaderboard', { champion: opggChamp(championId), region: 'KR' }).catch(() => null);
  const leaders = parseOpggLeaderboard(lbText);
  if (!leaders.length) return [];
  const rows = await Promise.all(
    leaders.map(async (p) => {
      const mText = await opggMcpCall('lol_list_summoner_matches', {
        game_name: p.gameName,
        tag_line: p.tagLine,
        region: 'KR',
        limit: 5,
        desired_output_fields: ['data.game_history[].{created_at,participants[].{champion_id,position,team_key,items[],summoner.{game_name},stats.{result,kill,death,assist}}}'],
      }).catch(() => null);
      const match = parseOpggProMatch(mText, championKey) ?? parseOpggProMatch(mText, null);
      if (!match) return null;
      return {
        name: p.gameName,
        tagLine: p.tagLine,
        region: 'KR',
        profileImageUrl: p.profileImageUrl,
        tier: p.tier,
        lp: p.lp,
        ...match,
      };
    }),
  );
  return rows.filter(Boolean);
}

async function fetchOpggBuild(championId, position, mode, championKey = null, proCache = null) {
  const isAram = String(mode).toUpperCase().includes('ARAM');
  const gameMode = isAram ? 'aram' : mode === 'Flexible' ? 'flex' : 'ranked';
  const pos = isAram ? 'mid' : opggPos(position) === 'all' ? 'mid' : opggPos(position);
  const buildFields = [
    'champion',
    'position',
    'data.summary.average_stats.{play,win_rate,pick_rate,ban_rate,kda,tier,rank}',
    'data.summary.positions[].counters[].{champion_id,champion_name,play,win}',
    'data.core_items.{ids[],ids_names[],play,win,pick_rate}',
    'data.boots.{ids[],ids_names[],play,win,pick_rate}',
    'data.starter_items.{ids[],ids_names[],play,win,pick_rate}',
    'data.last_items[].{ids[],ids_names[],play,win,pick_rate}',
    'data.fourth_items[].{ids[],ids_names[],play,win,pick_rate}',
    'data.summoner_spells.{ids[],ids_names[],play,win,pick_rate}',
    'data.runes.{primary_page_id,primary_rune_ids[],secondary_page_id,secondary_rune_ids[],stat_mod_ids[],play,win,pick_rate}',
    'data.skills.{order[],play,win,pick_rate}',
    'data.skill_masteries.{ids[],play,win,pick_rate}',
  ];

  const getPros = async () => {
    const pk = `pro:${championId}`;
    const hit = proCache?.get(pk);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.data;
    const data = await fetchOpggProBuilds(championId, championKey).catch(() => []);
    if (proCache && data.length) proCache.set(pk, { at: Date.now(), data });
    return data;
  };

  const [text, masterText, augText, proBuilds] = await Promise.all([
    opggMcpCall('lol_get_champion_analysis', { champion: opggChamp(championId), position: pos, game_mode: gameMode, desired_output_fields: buildFields }),
    !isAram
      ? opggMcpCall('lol_get_champion_analysis', { champion: opggChamp(championId), position: pos, game_mode: gameMode, tier: 'master_plus', desired_output_fields: ['data.core_items.{ids[],ids_names[],play,win,pick_rate}', 'data.boots.{ids[],ids_names[],play,win,pick_rate}'] }).catch(() => null)
      : Promise.resolve(null),
    isAram && championKey && Number(championKey) > 0
      ? opggMcpCall('lol_list_aram_augments', { champion_id: Number(championKey) })
      : Promise.resolve(null),
    getPros(),
  ]);
  const parsed = parseOpggAnalysis(text);
  if (!parsed) return null;
  const masterParsed = parseOpggAnalysis(masterText);
  const sameCore = masterParsed?.core && parsed.core && masterParsed.core.ids.join(',') === parsed.core.ids.join(',');
  const altCore = masterParsed?.core && !sameCore ? { core: masterParsed.core, boots: masterParsed.boots } : null;
  const augments = parseOpggAramAugments(augText, 12);
  return {
    ...parsed,
    ...(altCore ? { altCore } : {}),
    ...(proBuilds.length ? { proBuilds } : {}),
    ...(augments.length ? { augments } : {}),
  };
}

async function fetchOpggModeEval(championId, mode, position = 'MID') {
  const isAram = String(mode).toUpperCase().includes('ARAM');
  const gameMode = isAram ? 'aram' : mode === 'Flexible' ? 'flex' : 'ranked';
  const pos = isAram ? 'mid' : opggPos(position) === 'all' ? 'mid' : opggPos(position);
  const text = await opggMcpCall('lol_get_champion_analysis', {
    champion: opggChamp(championId),
    position: pos,
    game_mode: gameMode,
    desired_output_fields: ['champion', 'data.summary.average_stats.{play,win_rate,pick_rate,ban_rate,kda,tier,rank}'],
  });
  const parsed = parseOpggAnalysis(text);
  if (!parsed?.summary) return null;
  return { champion: championId, mode: gameMode, ...parsed.summary };
}

async function fetchOpggPicks(position, allyChamp, allyPos) {
  const rawPos = String(position ?? 'MID').toUpperCase();
  // En «ALL», OP.GG MCP etiqueta a todos los campeones como `Top(...)`.
  // Consultamos las 5 líneas reales en paralelo y conservamos la línea principal (más partidas) de cada campeón.
  if (rawPos === 'ALL') {
    const LANES = [
      { key: 'TOP', api: 'top' },
      { key: 'JUNGLE', api: 'jungle' },
      { key: 'MID', api: 'mid' },
      { key: 'ADC', api: 'adc' },
      { key: 'SUPPORT', api: 'support' },
    ];
    const results = await Promise.all(
      LANES.map((l) =>
        opggMcpCall('lol_list_lane_meta_champions', { position: l.api })
          .then((txt) => parseOpggTierList(txt).map((row) => ({ ...row, position: l.key })))
          .catch(() => []),
      ),
    );
    const byName = new Map();
    for (const rows of results) {
      for (const r of rows) {
        const k = r.name.toLowerCase();
        const prev = byName.get(k);
        if (!prev || r.play > prev.play) byName.set(k, r);
      }
    }
    const tierList = [...byName.values()].sort((a, b) => a.tier - b.tier || b.winRate - a.winRate);
    if (!tierList.length) return null;
    return { source: 'opgg', sources: ['OP.GG', 'Data Dragon', 'CDragon'], updatedAt: Date.now(), position: 'all', tierList, synergies: [] };
  }

  const pos = opggPos(position);
  const synPos = allyPos ? opggPos(allyPos) : null;
  const [tierText, synText] = await Promise.all([
    opggMcpCall('lol_list_lane_meta_champions', { position: pos }),
    pos !== 'all' && allyChamp && synPos && synPos !== pos && synPos !== 'all'
      ? opggMcpCall('lol_get_champion_synergies', { champion: opggChamp(allyChamp), my_position: synPos, synergy_position: pos })
      : Promise.resolve(null),
  ]);
  const tierList = parseOpggTierList(tierText).map((r) => ({ ...r, position: rawPos === 'MIDDLE' ? 'MID' : rawPos === 'BOTTOM' ? 'ADC' : rawPos === 'UTILITY' ? 'SUPPORT' : rawPos }));
  const synergies = parseOpggSynergies(synText);
  if (!tierList.length && !synergies.length) return null;
  return { source: 'opgg', sources: ['OP.GG', 'Data Dragon', 'CDragon'], updatedAt: Date.now(), position: pos, tierList, synergies };
}

/** Parsea /lol-ranked/v1/current-ranked-stats o /lol-ranked/v1/ranked-stats/{puuid}. */
export function parseLcuRanked(data) {
  if (!data || typeof data !== 'object') return { solo: null, flex: null };
  const rawList = Array.isArray(data.queues)
    ? data.queues
    : data.queueMap && typeof data.queueMap === 'object'
      ? Object.values(data.queueMap)
      : [];
  const pick = (queueType) => {
    const q = rawList.find((x) => x?.queueType === queueType);
    if (!q || !q.tier || q.tier === 'NONE' || q.tier === 'UNRANKED') return null;
    const wins = num(q.wins) ?? 0;
    const losses = num(q.losses) ?? 0;
    const games = wins + losses;
    return {
      tier: q.tier,
      rank: q.division && q.division !== 'NA' ? q.division : '',
      lp: num(q.leaguePoints) ?? 0,
      wins,
      losses,
      winrate: games > 0 ? wins / games : 0,
      hotStreak: Boolean(q.isHotStreak),
      prevTier: q.previousSeasonEndTier && q.previousSeasonEndTier !== 'NONE' ? q.previousSeasonEndTier : null,
    };
  };
  return { solo: pick('RANKED_SOLO_5x5'), flex: pick('RANKED_FLEX_SR') };
}

/** Parsea /lol-match-history/v1/products/lol/current-summoner/matches para la página Mi perfil. */
export function parseLcuMatchList(data, myPuuid = null) {
  const list = Array.isArray(data?.games?.games) ? data.games.games : Array.isArray(data?.games) ? data.games : [];
  const out = [];
  for (const g of list) {
    const parts = Array.isArray(g.participants) ? g.participants : [];
    const idents = Array.isArray(g.participantIdentities) ? g.participantIdentities : Array.isArray(g.identity) ? g.identity : [];
    let me = null;
    if (myPuuid) {
      me = parts.find((p) => p.puuid === myPuuid);
      if (!me) {
        const pid = idents.find((i) => i?.player?.puuid === myPuuid)?.participantId;
        if (pid != null) me = parts.find((p) => p.participantId === pid);
      }
    }
    me ??= parts[0];
    if (!me) continue;
    const s = me.stats ?? {};
    const items = [s.item0, s.item1, s.item2, s.item3, s.item4, s.item5, s.item6].filter((id) => typeof id === 'number' && id > 0);
    out.push({
      id: String(g.gameId ?? ''),
      at: num(g.gameCreation) ?? Date.now(),
      durationSec: num(g.gameDuration) ?? 0,
      queueId: num(g.queueId) ?? 0,
      mode: typeof g.gameMode === 'string' ? g.gameMode : 'CLASSIC',
      championKey: me.championId != null ? String(me.championId) : '',
      win: Boolean(s.win),
      k: num(s.kills) ?? 0,
      d: num(s.deaths) ?? 0,
      a: num(s.assists) ?? 0,
      cs: (num(s.totalMinionsKilled) ?? 0) + (num(s.neutralMinionsKilled) ?? 0),
      gold: num(s.goldEarned) ?? 0,
      damage: num(s.totalDamageDealtToChampions) ?? 0,
      spells: [num(me.spell1Id), num(me.spell2Id)].filter((x) => x && x > 0),
      firstBlood: Boolean(s.firstBloodKill),
      multiKill: num(s.largestMultiKill) ?? 0,
      spree: num(s.largestKillingSpree) ?? 0,
      vision: num(s.visionScore) ?? 0,
      items,
    });
  }
  return out;
}

/** Parsea el detalle completo de una partida (/lol-match-history/v1/games/{gameId}). */
export function parseLcuMatchDetail(g, myPuuid = null) {
  if (!g || !Array.isArray(g.participants)) return null;
  const parts = g.participants;
  const idents = Array.isArray(g.participantIdentities) ? g.participantIdentities : [];
  const identByPid = new Map();
  for (const it of idents) {
    if (it?.participantId != null) identByPid.set(it.participantId, it.player ?? {});
  }
  const players = parts.map((p) => {
    const s = p.stats ?? {};
    const pl = identByPid.get(p.participantId) ?? {};
    const gameName = pl.gameName ?? pl.summonerName ?? '';
    const tagLine = pl.tagLine ?? '';
    const riotId = gameName ? (tagLine ? `${gameName}#${tagLine}` : gameName) : 'Invocador';
    const items = [s.item0, s.item1, s.item2, s.item3, s.item4, s.item5].map((id) => (typeof id === 'number' && id > 0 ? id : 0));
    const trinket = typeof s.item6 === 'number' && s.item6 > 0 ? s.item6 : 0;
    const puuid = p.puuid ?? pl.puuid ?? null;
    return {
      participantId: num(p.participantId) ?? 0,
      teamId: p.teamId === 200 ? 200 : 100,
      riotId,
      isMe: Boolean(myPuuid && puuid === myPuuid),
      championKey: p.championId != null ? String(p.championId) : '',
      level: num(s.champLevel) ?? 1,
      role: p.timeline?.lane ?? p.timeline?.role ?? null,
      win: Boolean(s.win),
      k: num(s.kills) ?? 0,
      d: num(s.deaths) ?? 0,
      a: num(s.assists) ?? 0,
      cs: (num(s.totalMinionsKilled) ?? 0) + (num(s.neutralMinionsKilled) ?? 0),
      gold: num(s.goldEarned) ?? 0,
      damage: num(s.totalDamageDealtToChampions) ?? 0,
      damageTaken: num(s.totalDamageTaken) ?? 0,
      heal: num(s.totalHeal) ?? 0,
      vision: num(s.visionScore) ?? 0,
      wardsPlaced: num(s.wardsPlaced) ?? 0,
      wardsKilled: num(s.wardsKilled) ?? 0,
      firstBlood: Boolean(s.firstBloodKill),
      multiKill: num(s.largestMultiKill) ?? 0,
      spells: [num(p.spell1Id), num(p.spell2Id)].filter((x) => x && x > 0),
      primaryRune: num(s.perk0) ?? null,
      secondaryStyle: num(s.perkSubStyle) ?? null,
      items,
      trinket,
    };
  });
  const teamArr = Array.isArray(g.teams) ? g.teams : [];
  const summarize = (tid) => {
    const t = teamArr.find((x) => x.teamId === tid) ?? {};
    const ps = players.filter((x) => x.teamId === tid);
    return {
      teamId: tid,
      win: t.win === 'Win' || ps.some((x) => x.win),
      kills: ps.reduce((sum, x) => sum + x.k, 0),
      deaths: ps.reduce((sum, x) => sum + x.d, 0),
      assists: ps.reduce((sum, x) => sum + x.a, 0),
      gold: ps.reduce((sum, x) => sum + x.gold, 0),
      towers: num(t.towerKills) ?? 0,
      inhibs: num(t.inhibitorKills) ?? 0,
      dragons: num(t.dragonKills) ?? 0,
      barons: num(t.baronKills) ?? 0,
      heralds: num(t.riftHeraldKills) ?? 0,
      bans: Array.isArray(t.bans) ? t.bans.map((b) => String(b?.championId ?? '')).filter((id) => id && id !== '-1') : [],
    };
  };
  return {
    id: String(g.gameId ?? ''),
    at: num(g.gameCreation) ?? Date.now(),
    durationSec: num(g.gameDuration) ?? 0,
    queueId: num(g.queueId) ?? 0,
    mode: typeof g.gameMode === 'string' ? g.gameMode : 'CLASSIC',
    players,
    teams: { blue: summarize(100), red: summarize(200) },
  };
}

/** Bloque de fin de partida del cliente (/lol-end-of-game/v1/eog-stats-block). */
export function parseEog(block) {
  if (!block || !Array.isArray(block.teams) || block.teams.length < 2) return null;
  const players = [];
  let winnerTeam = null;
  for (const team of block.teams) {
    if (team.isWinningTeam) winnerTeam = team.teamId;
    for (const p of team.players ?? []) {
      const s = p.stats ?? {};
      players.push({
        riotId: riotIdOf(p.riotIdGameName ?? p.summonerName, p.riotIdTagLine),
        puuid: p.puuid,
        championKey: p.championId != null ? String(p.championId) : undefined,
        championName: p.championName,
        team: team.teamId,
        bot: Boolean(p.botPlayer),
        k: num(s.CHAMPIONS_KILLED),
        d: num(s.NUM_DEATHS),
        a: num(s.ASSISTS),
        cs: num((s.MINIONS_KILLED ?? 0) + (s.NEUTRAL_MINIONS_KILLED ?? 0)),
        gold: num(s.GOLD_EARNED),
        damage: num(s.TOTAL_DAMAGE_DEALT_TO_CHAMPIONS),
      });
    }
  }
  if (winnerTeam == null || !players.length) return null;
  const qid = num(block.queueId) ?? null;
  const isCustom = block.gameType === 'CUSTOM_GAME';
  return {
    gameId: block.gameId != null ? String(block.gameId) : null,
    source: 'eog',
    isCustom,
    queueId: qid,
    queueName: resolveQueueName(qid, isCustom, block.gameMode, block.gameType),
    durationSec: num(block.gameLength),
    earlySurrender: Boolean(block.gameEndedInEarlySurrender),
    winnerTeam,
    players,
  };
}

/** Partida del historial local del cliente (/lol-match-history/v1/games/{id}). */
export function parseHistory(game) {
  if (!game || !Array.isArray(game.participants) || !game.participants.length) return null;
  const idents = new Map((game.participantIdentities ?? []).map((i) => [i.participantId, i.player ?? {}]));
  let winnerTeam = null;
  for (const t of game.teams ?? []) if (t.win === 'Win' || t.win === true) winnerTeam = t.teamId;
  const players = game.participants.map((p) => {
    const who = idents.get(p.participantId) ?? {};
    const s = p.stats ?? {};
    if (winnerTeam == null && s.win) winnerTeam = p.teamId;
    return {
      riotId: riotIdOf(who.gameName ?? who.summonerName, who.tagLine),
      puuid: who.puuid,
      championKey: p.championId != null ? String(p.championId) : undefined,
      team: p.teamId,
      bot: Boolean(who.botPlayer || p.botPlayer),
      k: num(s.kills),
      d: num(s.deaths),
      a: num(s.assists),
      cs: num((s.totalMinionsKilled ?? 0) + (s.neutralMinionsKilled ?? 0)),
      gold: num(s.goldEarned),
      damage: num(s.totalDamageDealtToChampions),
    };
  });
  if (winnerTeam == null) return null;
  const qid = num(game.queueId) ?? null;
  const isCustom = game.gameType === 'CUSTOM_GAME';
  return {
    gameId: game.gameId != null ? String(game.gameId) : null,
    source: 'history',
    isCustom,
    queueId: qid,
    queueName: resolveQueueName(qid, isCustom, game.gameMode, game.gameType),
    durationSec: num(game.gameDuration),
    earlySurrender: false,
    winnerTeam,
    players,
  };
}

const emptyTeam = () => ({ kills: 0, gold: 0, towers: 0, inhibs: 0, dragons: [], barons: 0, heralds: 0, grubs: 0 });
const spellId = (s) => String(s?.rawDisplayName ?? '').match(/SummonerSpell_(\w+?)_DisplayName/)?.[1] ?? null;

/**
 * Datos en vivo (Live Client Data API, /liveclientdata/allgamedata).
 * Todo lo que sale de aquí es lo mismo que el jugador ve en su marcador (TAB): no hay
 * temporizadores de enemigos ni información oculta.
 */
export function parseLive(data) {
  if (!data || !Array.isArray(data.allPlayers)) return null;
  const teams = { blue: emptyTeam(), red: emptyTeam() };
  const side = (team) => (team === 200 ? teams.red : teams.blue);
  const byName = new Map();
  const players = data.allPlayers.map((p) => {
    const team = p.team === 'CHAOS' ? 200 : 100;
    const items = (Array.isArray(p.items) ? p.items : []).filter((i) => num(i.itemID)).map((i) => ({ id: i.itemID, count: num(i.count) ?? 1, price: num(i.price) ?? 0, slot: num(i.slot) ?? 0 }));
    const itemGold = items.reduce((s, i) => s + i.price * i.count, 0);
    const out = {
      riotId: p.riotId ?? riotIdOf(p.riotIdGameName ?? p.summonerName, p.riotIdTagLine),
      championName: p.championName,
      rawChampion: p.rawChampionName,
      skinId: num(p.skinID) ?? 0,
      team,
      bot: Boolean(p.isBot),
      k: num(p.scores?.kills),
      d: num(p.scores?.deaths),
      a: num(p.scores?.assists),
      cs: num(p.scores?.creepScore),
      level: num(p.level),
      dead: Boolean(p.isDead),
      position: typeof p.position === 'string' && p.position && p.position !== 'NONE' ? p.position : null,
      wards: num(p.scores?.wardScore),
      spells: [spellId(p.summonerSpells?.summonerSpellOne), spellId(p.summonerSpells?.summonerSpellTwo)].filter(Boolean),
      items: items.sort((a, b) => a.slot - b.slot).map(({ id, count }) => ({ id, count })),
      itemGold,
    };
    side(team).kills += out.k ?? 0;
    side(team).gold += itemGold;
    for (const n of [p.riotIdGameName, p.summonerName, out.riotId, out.riotId.split('#')[0]]) if (n) byName.set(String(n).toLowerCase(), team);
    return out;
  });
  const me = data.activePlayer?.riotId ?? riotIdOf(data.activePlayer?.riotIdGameName, data.activePlayer?.riotIdTagLine);
  const events = Array.isArray(data.events?.Events) ? data.events.Events : [];
  const feed = [];
  for (const e of events) {
    const killerTeam = byName.get(String(e.KillerName ?? '').toLowerCase());
    // Las estructuras llevan su equipo en el nombre (T1 = azul, T2 = rojo): puntúa el contrario.
    const structure = String(e.TurretKilled ?? e.InhibKilled ?? '');
    const structureTeam = structure.includes('_T1_') ? 200 : structure.includes('_T2_') ? 100 : killerTeam;
    let kind = null;
    let team = killerTeam;
    if (e.EventName === 'TurretKilled' && structureTeam) [kind, team] = ['tower', structureTeam];
    else if (e.EventName === 'InhibKilled' && structureTeam) [kind, team] = ['inhib', structureTeam];
    else if (e.EventName === 'DragonKill' && team) kind = 'dragon';
    else if (e.EventName === 'BaronKill' && team) kind = 'baron';
    else if (e.EventName === 'HeraldKill' && team) kind = 'herald';
    else if (e.EventName === 'HordeKill' && team) kind = 'grub';
    if (!kind) continue;
    const t = side(team);
    if (kind === 'tower') t.towers++;
    else if (kind === 'inhib') t.inhibs++;
    else if (kind === 'dragon') t.dragons.push(String(e.DragonType ?? ''));
    else if (kind === 'baron') t.barons++;
    else if (kind === 'herald') t.heralds++;
    else t.grubs++;
    if (kind !== 'grub') feed.push({ t: Math.round(num(e.EventTime) ?? 0), kind, team, detail: kind === 'dragon' ? String(e.DragonType ?? '') : undefined });
  }
  const end = events.find((e) => e.EventName === 'GameEnd');
  let winnerTeam = null;
  if (end && (end.Result === 'Win' || end.Result === 'Lose')) {
    // El resultado es relativo al jugador local: hay que saber en qué equipo está.
    const mine = players.find((p) => p.riotId && p.riotId === me)?.team;
    if (mine) winnerTeam = end.Result === 'Win' ? mine : mine === 100 ? 200 : 100;
  }
  return {
    gameTime: num(data.gameData?.gameTime) ?? 0,
    gameMode: data.gameData?.gameMode,
    me: me || null,
    active: data.activePlayer ? { gold: num(data.activePlayer.currentGold) ?? null, level: num(data.activePlayer.level) ?? null } : null,
    players,
    teams,
    feed: feed.slice(-8),
    winnerTeam,
  };
}

// ───────────── Acceso local ─────────────

function httpsJson({ host, port, pathname, headers, timeout = 1500, insecure = false }) {
  return new Promise((resolve) => {
    const req = https.request({ host, port, path: pathname, method: 'GET', headers, timeout, rejectUnauthorized: !insecure }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        let json = null;
        try {
          json = body ? JSON.parse(body) : null;
        } catch {
          /* respuesta no JSON */
        }
        resolve({ status: res.statusCode ?? 0, json });
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0, json: null }));
    req.end();
  });
}

function findLockfile() {
  const dirs = [process.env.LOL_PATH, 'C:/Riot Games/League of Legends', 'D:/Riot Games/League of Legends', '/Applications/League of Legends.app/Contents/LoL'];
  for (const dir of dirs) {
    if (!dir) continue;
    try {
      const file = path.join(dir, 'lockfile');
      const [, , port, password] = fs.readFileSync(file, 'utf8').split(':');
      if (port && password) return { port: Number(port), password, file };
    } catch {
      /* el cliente no está abierto en esta ruta */
    }
  }
  return null;
}

/** Acceso real a las APIs locales. El certificado es autofirmado y solo se acepta para 127.0.0.1. */
export const realLocal = {
  lockfilePath: null,
  async lcu(pathname) {
    const lock = findLockfile();
    this.lockfilePath = lock?.file ?? null;
    if (!lock) return { status: 0, json: null };
    const auth = Buffer.from(`riot:${lock.password}`).toString('base64');
    return httpsJson({ host: '127.0.0.1', port: lock.port, pathname, headers: { Authorization: `Basic ${auth}` }, insecure: true });
  },
  live(pathname) {
    return httpsJson({ host: '127.0.0.1', port: Number(process.env.LIVE_PORT ?? 2999), pathname, insecure: true, timeout: 1200 });
  },
};

// ───────────── API oficial de Riot ─────────────

const ROUTING = {
  LAS: ['la2', 'americas'],
  LAN: ['la1', 'americas'],
  BR: ['br1', 'americas'],
  NA: ['na1', 'americas'],
  EUW: ['euw1', 'europe'],
  EUNE: ['eun1', 'europe'],
  TR: ['tr1', 'europe'],
  ME: ['me1', 'europe'],
  KR: ['kr', 'asia'],
  JP: ['jp1', 'asia'],
  OCE: ['oc1', 'sea'],
  SEA: ['sg2', 'sea'],
  TW: ['tw2', 'sea'],
  VN: ['vn2', 'sea'],
};

function readEnvKey(root) {
  if (process.env.RIOT_API_KEY) return process.env.RIOT_API_KEY.trim();
  for (const file of ['.env.local', '.env']) {
    try {
      const m = fs.readFileSync(path.join(root, file), 'utf8').match(/^\s*RIOT_API_KEY\s*=\s*["']?([^"'\r\n#]+)/m);
      if (m) return m[1].trim();
    } catch {
      /* sin archivo */
    }
  }
  return null;
}

/** Guarda la clave en el archivo .env de la carpeta de datos (vacía = la quita). */
function writeEnvKey(root, key) {
  const file = path.join(root, '.env');
  let lines = [];
  try {
    lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !/^\s*RIOT_API_KEY\s*=/.test(l));
  } catch {
    /* todavía no existe */
  }
  if (key) lines.push(`RIOT_API_KEY=${key}`);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(file, lines.length ? lines.join('\n') + '\n' : '');
}

/**
 * Consulta ligera de cuenta pública de Riot para scouting en vivo/pre-partida (estilo Porofessor).
 * Solo devuelve rango público, winrate de clasificatorias y maestría con el campeón actual.
 */
async function riotScoutOne(key, riotId, region, championKey) {
  const route = ROUTING[region];
  if (!route) return null;
  const [name, tag] = String(riotId ?? '').split('#');
  if (!name || !tag) return null;
  const [platform, cluster] = route;
  const accountCluster = cluster === 'sea' ? 'asia' : cluster;
  const call = async (host, pathname) => {
    const res = await fetch(`https://${host}.api.riotgames.com${pathname}`, { headers: { 'X-Riot-Token': key } });
    return { status: res.status, json: res.ok ? await res.json() : null };
  };
  const account = await call(accountCluster, `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`);
  if (account.status === 401 || account.status === 403) return { error: 'key', status: account.status };
  if (account.status === 429) return { error: 'rate', status: 429 };
  if (!account.json?.puuid) return null;
  const puuid = account.json.puuid;
  const [summoner, leagues, mastery] = await Promise.all([
    call(platform, `/lol/summoner/v4/summoners/by-puuid/${puuid}`),
    call(platform, `/lol/league/v4/entries/by-puuid/${puuid}`),
    championKey
      ? call(platform, `/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/by-champion/${encodeURIComponent(championKey)}`)
      : call(platform, `/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=3`),
  ]);
  const list = Array.isArray(leagues.json) ? leagues.json : [];
  const pickQueue = (q) => {
    const l = list.find((x) => x.queueType === q);
    if (!l) return null;
    const games = (l.wins ?? 0) + (l.losses ?? 0);
    return { tier: l.tier, rank: l.rank, lp: l.leaguePoints, wins: l.wins, losses: l.losses, winrate: games > 0 ? l.wins / games : 0 };
  };
  const champMastery = championKey && mastery.json && !Array.isArray(mastery.json)
    ? { championKey: String(mastery.json.championId), level: mastery.json.championLevel, points: mastery.json.championPoints }
    : null;
  const topMastery = Array.isArray(mastery.json)
    ? mastery.json.map((m) => ({ championKey: String(m.championId), level: m.championLevel, points: m.championPoints }))
    : [];
  return {
    riotId: `${account.json.gameName}#${account.json.tagLine}`,
    level: summoner.json?.summonerLevel ?? null,
    solo: pickQueue('RANKED_SOLO_5x5'),
    flex: pickQueue('RANKED_FLEX_SR'),
    champMastery,
    topMastery,
  };
}

async function riotProfile(key, riotId, region) {
  const route = ROUTING[region];
  if (!route) return { status: 400, body: { error: `Región desconocida: ${region}` } };
  const [name, tag] = riotId.split('#');
  if (!name || !tag) return { status: 400, body: { error: 'El Riot ID debe tener el formato Nombre#TAG.' } };
  const [platform, cluster] = route;
  const accountCluster = cluster === 'sea' ? 'asia' : cluster; // account-v1 no existe en "sea"
  const call = async (host, pathname) => {
    const res = await fetch(`https://${host}.api.riotgames.com${pathname}`, { headers: { 'X-Riot-Token': key } });
    return { status: res.status, json: res.ok ? await res.json() : null };
  };
  const account = await call(accountCluster, `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(name)}/${encodeURIComponent(tag)}`);
  if (account.status === 404) return { status: 404, body: { error: 'No existe ninguna cuenta con ese Riot ID.' } };
  if (account.status === 401 || account.status === 403) return { status: 502, body: { error: 'Riot rechazó la clave de API (caducada o sin permiso). Las claves de desarrollo duran 24 horas.' } };
  if (account.status === 429) return { status: 429, body: { error: 'Límite de peticiones de Riot alcanzado. Espera un par de minutos.' } };
  if (!account.json) return { status: 502, body: { error: `La API de Riot respondió ${account.status}.` } };
  const puuid = account.json.puuid;
  const [summoner, leagues, mastery, matchIds] = await Promise.all([
    call(platform, `/lol/summoner/v4/summoners/by-puuid/${puuid}`),
    call(platform, `/lol/league/v4/entries/by-puuid/${puuid}`),
    call(platform, `/lol/champion-mastery/v4/champion-masteries/by-puuid/${puuid}/top?count=5`),
    call(cluster, `/lol/match/v5/matches/by-puuid/${puuid}/ids?start=0&count=5`),
  ]);
  const matches = [];
  for (const id of matchIds.json ?? []) {
    const m = await call(cluster, `/lol/match/v5/matches/${id}`);
    const me = m.json?.info?.participants?.find((p) => p.puuid === puuid);
    if (me) {
      matches.push({
        id,
        queueId: m.json.info.queueId,
        mode: m.json.info.gameMode,
        at: m.json.info.gameCreation,
        durationSec: m.json.info.gameDuration,
        championKey: String(me.championId),
        win: Boolean(me.win),
        k: me.kills,
        d: me.deaths,
        a: me.assists,
      });
    }
  }
  return {
    status: 200,
    body: {
      riotId: `${account.json.gameName}#${account.json.tagLine}`,
      level: summoner.json?.summonerLevel ?? null,
      profileIconId: summoner.json?.profileIconId ?? null,
      leagues: (leagues.json ?? []).map((l) => ({ queue: l.queueType, tier: l.tier, rank: l.rank, lp: l.leaguePoints, wins: l.wins, losses: l.losses })),
      mastery: (mastery.json ?? []).map((m) => ({ championKey: String(m.championId), level: m.championLevel, points: m.championPoints })),
      matches,
    },
  };
}

// ───────────── Máquina de estados + rutas HTTP ─────────────

const PROFILE_TTL = 5 * 60_000;

const ROMAN_DIV = { 1: 'I', 2: 'II', 3: 'III', 4: 'IV' };

/**
 * Parsea perfil público de OP.GG (lol_get_summoner_profile): nivel, icono, rangos SoloQ/Flex y
 * estadísticas de temporada por campeón (partidas, victorias, K/D/A y súbditos).
 */
export function parseOpggSummonerProfile(text, championKey = null) {
  if (typeof text !== 'string' || !text.includes('LolGetSummonerProfile(')) return null;
  const body = text.slice(text.indexOf('LolGetSummonerProfile('));
  const head = body.match(/Summoner\((?:"([^"]*)"|null),(\d+|null),\[/);
  if (!head) return null;
  const profileImageUrl = head[1] || null;
  const level = head[2] && head[2] !== 'null' ? Number(head[2]) : null;

  const parseLeague = (type) => {
    const rx = new RegExp(`LeagueStat\\("${type}",TierInfo\\((?:"([^"]*)"|null),(\\d+|null),(\\d+|null)\\),(\\d+|null),(\\d+|null),(true|false)\\)`);
    const m = body.match(rx);
    if (!m || !m[1]) return null;
    const wins = m[4] && m[4] !== 'null' ? Number(m[4]) : 0;
    const losses = m[5] && m[5] !== 'null' ? Number(m[5]) : 0;
    const games = wins + losses;
    const div = m[2] && m[2] !== 'null' ? (ROMAN_DIV[Number(m[2])] ?? '') : '';
    return {
      tier: m[1].toUpperCase(),
      rank: div,
      lp: m[3] && m[3] !== 'null' ? Number(m[3]) : 0,
      wins,
      losses,
      winrate: games > 0 ? wins / games : 0,
      hotStreak: m[6] === 'true',
    };
  };

  const solo = parseLeague('SOLORANKED');
  const flex = parseLeague('FLEXRANKED');

  const champs = [...body.matchAll(/ChampionStat\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/g)].map((m) => {
    const play = Number(m[2]) || 0;
    const win = Number(m[3]) || 0;
    const lose = Number(m[4]) || 0;
    const kills = Number(m[5]) || 0;
    const deaths = Number(m[6]) || 0;
    const assists = Number(m[7]) || 0;
    const cs = Number(m[8]) || 0;
    return {
      championKey: String(m[1]),
      play,
      win,
      lose,
      winRate: play > 0 ? win / play : 0,
      avgK: play > 0 ? Math.round((kills / play) * 10) / 10 : 0,
      avgD: play > 0 ? Math.round((deaths / play) * 10) / 10 : 0,
      avgA: play > 0 ? Math.round((assists / play) * 10) / 10 : 0,
      avgCs: play > 0 ? Math.round(cs / play) : 0,
    };
  });

  const champStats = championKey ? (champs.find((c) => c.championKey === String(championKey)) ?? null) : null;
  const totalSeasonGames = champs.reduce((s, c) => s + c.play, 0);
  const topChamps = champs.slice(0, 5).map((c) => ({ championKey: c.championKey, play: c.play, win: c.win, winRate: c.winRate }));

  return { profileImageUrl, level, solo, flex, champStats, topChamps, totalSeasonGames };
}

async function fetchOpggSummonerScout(caller, riotId, region, championKey) {
  const hash = riotId.lastIndexOf('#');
  if (hash < 1 || hash === riotId.length - 1 || !caller) return null;
  const game_name = riotId.slice(0, hash).trim();
  const tag_line = riotId.slice(hash + 1).trim();
  const text = await caller('lol_get_summoner_profile', {
    game_name,
    tag_line,
    region: region || 'LAS',
    desired_output_fields: [
      'data.summoner.level',
      'data.summoner.profile_image_url',
      'data.summoner.league_stats[].{game_type,win,lose,is_hot_streak,tier_info.{tier,division,lp}}',
      'data.summoner.most_champions.champion_stats[].{id,play,win,lose,kill,death,assist,minion_kill}',
    ],
  });
  const parsed = parseOpggSummonerProfile(text, championKey);
  if (!parsed) return null;
  return {
    riotId,
    level: parsed.level,
    profileImageUrl: parsed.profileImageUrl,
    solo: parsed.solo,
    flex: parsed.flex,
    champMastery: null,
    topMastery: [],
    champStats: parsed.champStats,
    topChamps: parsed.topChamps,
    totalSeasonGames: parsed.totalSeasonGames,
    source: 'opgg',
  };
}

export function createBridge({ root = process.cwd(), local = realLocal, opgg = opggMcpCall } = {}) {
  const state = {
    lcu: { connected: false, phase: 'None', isCustom: false, gameId: null, me: null, queueId: null, queueName: null },
    lobby: null,
    champSelect: null,
    live: null,
    result: null,
  };
  const diagnostics = { lockfilePath: null, lcuLastOkAt: null, liveLastOkAt: null, lastError: null };
  const profileCache = new Map();
  const scoutCache = new Map();
  const buildCache = new Map();
  const sessionPuuids = new Map(); // riotId (lower) -> puuid desde gameflow/lobby/champSelect
  const dismissedGameIds = new Set();
  let lastGame = null; // { gameId, isCustom, queueId, queueName, lastLive, historyTries }
  let busy = false;
  let lastPolledAt = 0;
  let demoStartedAt = null;
  let champMapCache = null; // Map<normName, { key, id, name }>

  async function resolveChampionInfo({ championKey, championName, rawChampion }) {
    if (championKey && /^\d+$/.test(String(championKey))) {
      return { key: String(championKey), id: championName || null, name: championName || '' };
    }
    if (!champMapCache) {
      try {
        const vRes = await fetch('https://ddragon.leagueoflegends.com/api/versions.json');
        const versions = vRes.ok ? await vRes.json() : [];
        const ver = Array.isArray(versions) && versions[0] ? versions[0] : '15.24.1';
        const cRes = await fetch(`https://ddragon.leagueoflegends.com/cdn/${ver}/data/es_ES/champion.json`);
        const data = cRes.ok ? (await cRes.json())?.data : null;
        if (data && typeof data === 'object') {
          const map = new Map();
          for (const c of Object.values(data)) {
            const entry = { key: String(c.key), id: String(c.id), name: String(c.name) };
            for (const k of [c.id, c.name, c.key]) map.set(normAug(k), entry);
          }
          champMapCache = map;
        }
      } catch {
        return null;
      }
    }
    if (!champMapCache) return null;
    const rawId = String(rawChampion ?? '').replace(/^Character_/i, '').split('_')[0];
    for (const cand of [rawId, championName]) {
      const hit = champMapCache.get(normAug(cand));
      if (hit) return hit;
    }
    return null;
  }

  async function getAugmentsForChampion(info) {
    const resolved = await resolveChampionInfo(info);
    if (!resolved?.key) return null;
    const key = `aug:${resolved.key}`;
    const hit = buildCache.get(key);
    let augments = hit && Date.now() - hit.at < 30 * 60_000 ? hit.data : null;
    if (!augments) {
      augments = await fetchOpggAugmentsBilingual(resolved.key).catch(() => []);
      if (augments.length) {
        if (buildCache.size >= 160) buildCache.delete(buildCache.keys().next().value);
        buildCache.set(key, { at: Date.now(), data: augments });
      }
    }
    return { champion: resolved, augments };
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const phaseRes = await local.lcu('/lol-gameflow/v1/gameflow-phase');
      const connected = phaseRes.status === 200 && typeof phaseRes.json === 'string';
      const phase = connected ? phaseRes.json : 'None';
      state.lcu.connected = connected;
      state.lcu.phase = phase;
      diagnostics.lockfilePath = local.lockfilePath ?? null;
      if (connected) diagnostics.lcuLastOkAt = Date.now();

      if (connected && !state.lcu.me) {
        const me = await local.lcu('/lol-summoner/v1/current-summoner');
        if (me.status === 200 && me.json) state.lcu.me = riotIdOf(me.json.gameName ?? me.json.displayName, me.json.tagLine);
      }
      if (!connected) {
        state.lcu.me = null;
        state.lcu.isCustom = false;
        state.lcu.gameId = null;
        state.lcu.queueId = null;
        state.lcu.queueName = null;
      }

      if (connected && phase === 'Lobby') {
        const lob = await local.lcu('/lol-lobby/v2/lobby');
        state.lobby = lob.status === 200 ? parseLobby(lob.json) : null;
        for (const p of state.lobby?.players ?? []) {
          if (p.riotId && p.puuid) sessionPuuids.set(p.riotId.toLowerCase(), p.puuid);
        }
        state.lcu.isCustom = Boolean(state.lobby?.isCustom);
        state.lcu.queueId = state.lobby?.queueId ?? null;
        state.lcu.queueName = state.lobby?.queueName ?? null;
        state.lcu.gameId = null;
      } else {
        state.lobby = null;
        if (connected && phase === 'None') {
          state.lcu.isCustom = false;
          state.lcu.queueId = null;
          state.lcu.queueName = null;
          state.lcu.gameId = null;
        }
      }

      let sessionJson = null;
      if (connected && (IN_GAME.has(phase) || POST_GAME.has(phase) || phase === 'ChampSelect' || phase === 'Planning')) {
        const session = await local.lcu('/lol-gameflow/v1/session');
        sessionJson = session.status === 200 ? session.json : null;
        const gd = sessionJson?.gameData;
        if (gd) {
          state.lcu.isCustom = Boolean(gd.isCustomGame);
          state.lcu.gameId = gd.gameId ? String(gd.gameId) : state.lcu.gameId;
          state.lcu.queueId = num(gd.queue?.id) ?? state.lcu.queueId;
          state.lcu.queueName = resolveQueueName(state.lcu.queueId, state.lcu.isCustom, gd.queue?.gameMode, gd.queue?.description ?? gd.queue?.name);
          for (const team of [gd.teamOne, gd.teamTwo]) {
            for (const p of Array.isArray(team) ? team : []) {
              const rid = riotIdOf(p?.riotIdGameName ?? p?.summonerName, p?.riotIdTagLine);
              if (rid && p?.puuid) {
                sessionPuuids.set(rid.toLowerCase(), p.puuid);
                sessionPuuids.set(rid.split('#')[0].toLowerCase(), p.puuid);
              }
            }
          }
        }
        if (state.lcu.gameId && lastGame?.gameId !== state.lcu.gameId) {
          lastGame = {
            gameId: state.lcu.gameId,
            isCustom: state.lcu.isCustom,
            queueId: state.lcu.queueId,
            queueName: state.lcu.queueName,
            lastLive: null,
            historyTries: 0,
          };
        }
      }

      if (connected && (phase === 'ChampSelect' || phase === 'Planning')) {
        const cs = await local.lcu('/lol-champ-select/v1/session');
        state.champSelect = cs.status === 200 ? parseChampSelect(cs.json, sessionJson) : null;
        if (state.champSelect) demoStartedAt = null;
      } else {
        state.champSelect = null;
      }

      // En partida (o con el cliente cerrado durante la partida) se consulta la API en vivo.
      if (IN_GAME.has(phase) || !connected) {
        const live = await local.live('/liveclientdata/allgamedata');
        const parsed = live.status === 200 ? parseLive(live.json) : null;
        state.live = parsed;
        if (parsed) {
          demoStartedAt = null;
          diagnostics.liveLastOkAt = Date.now();
          lastGame ??= {
            gameId: state.lcu.gameId,
            isCustom: state.lcu.isCustom,
            queueId: state.lcu.queueId,
            queueName: state.lcu.queueName,
            lastLive: null,
            historyTries: 0,
          };
          lastGame.lastLive = parsed;
        }
      } else {
        state.live = null;
      }

      const have = (gameId) => Boolean(gameId && ((state.result && state.result.gameId === gameId) || dismissedGameIds.has(gameId)));
      const attachMeta = (parsed) => {
        if (!parsed) return null;
        const isCustom = Boolean(parsed.isCustom || lastGame?.isCustom || (parsed.gameId && parsed.gameId === state.lcu.gameId && state.lcu.isCustom));
        const queueId = parsed.queueId ?? lastGame?.queueId ?? null;
        const queueName = parsed.queueName ?? lastGame?.queueName ?? resolveQueueName(queueId, isCustom, parsed.gameMode ?? lastGame?.lastLive?.gameMode, '');
        return { ...parsed, isCustom, queueId, queueName, at: Date.now() };
      };

      // 1) Fuente principal: bloque de fin de partida.
      if (POST_GAME.has(phase) && !have(state.lcu.gameId)) {
        const eog = await local.lcu('/lol-end-of-game/v1/eog-stats-block');
        const parsed = eog.status === 200 ? parseEog(eog.json) : null;
        if (parsed) {
          parsed.gameId ??= state.lcu.gameId;
          if (!have(parsed.gameId)) state.result = attachMeta(parsed);
        }
      }

      // 2) Respaldo: historial local, cuando ya se salió de la pantalla de resultados.
      if (connected && !IN_GAME.has(phase) && !POST_GAME.has(phase) && lastGame?.gameId && !have(lastGame.gameId) && lastGame.historyTries < 5) {
        lastGame.historyTries++;
        const hist = await local.lcu(`/lol-match-history/v1/games/${lastGame.gameId}`);
        const parsed = hist.status === 200 ? parseHistory(hist.json) : null;
        if (parsed && !have(parsed.gameId)) state.result = attachMeta(parsed);
      }

      // 3) Último recurso: el evento GameEnd de la API en vivo (solo KDA y súbditos).
      const ll = lastGame?.lastLive;
      if (ll?.winnerTeam && !state.live && !have(lastGame.gameId) && !(state.result && state.result.source === 'live' && state.result.at > Date.now() - 600000)) {
        if (!lastGame.gameId || lastGame.historyTries >= 5 || !connected) {
          state.result = attachMeta({
            gameId: lastGame.gameId,
            source: 'live',
            isCustom: Boolean(lastGame.isCustom),
            queueId: lastGame.queueId ?? null,
            gameMode: ll.gameMode,
            durationSec: Math.round(ll.gameTime),
            earlySurrender: false,
            winnerTeam: ll.winnerTeam,
            players: ll.players,
          });
          lastGame.lastLive = null;
        }
      }
    } finally {
      busy = false;
    }
  }

  // Solo se sondea mientras la aplicación esté abierta y preguntando, y al ritmo que hace falta:
  // cada segundo en partida, más despacio en el cliente y casi nada con todo cerrado.
  let timer = null;
  let stopped = false;
  const loop = async () => {
    if (stopped) return;
    if (Date.now() - lastPolledAt < 15000) {
      await tick().catch((err) => {
        diagnostics.lastError = err?.message ?? String(err);
      });
    }
    if (stopped) return;
    timer = setTimeout(loop, state.live || state.champSelect ? 1000 : state.lcu.connected ? 2000 : 4000);
    timer.unref?.();
  };
  timer = setTimeout(loop, 500);
  timer.unref?.();

  // Partida simulada para previsualizar el panel en vivo y el overlay.
  const snapshot = () => {
    const diag = { ...diagnostics, riotCacheSize: profileCache.size };
    const base = { ...state, demo: false, riotKey: Boolean(readEnvKey(root)), diagnostics: diag };
    if (demoStartedAt == null || state.live || state.champSelect) return base;
    return { ...base, demo: true, live: parseLive(demoGame(demoClock(demoStartedAt))) };
  };

  /**
   * Atiende una petición ya interpretada. La usan tanto el servidor HTTP local como la app de
   * escritorio (que no abre ningún puerto).
   */
  async function request({ method = 'GET', pathname, searchParams = new URLSearchParams(), body = null }) {
    if (pathname === '/bridge/state') {
      lastPolledAt = Date.now();
      return { status: 200, body: snapshot() };
    }
    if (pathname === '/bridge/demo' && method === 'POST') {
      demoStartedAt = body?.on ? (demoStartedAt ?? Date.now()) : null;
      return { status: 200, body: { demo: demoStartedAt != null } };
    }
    if (pathname === '/bridge/result/dismiss' && method === 'POST') {
      if (state.result?.gameId) dismissedGameIds.add(state.result.gameId);
      state.result = null;
      return { status: 200, body: { ok: true } };
    }
    if (pathname === '/bridge/meta/picks') {
      const pos = (searchParams.get('position') ?? 'MID').trim();
      const ally = (searchParams.get('ally') ?? '').trim();
      const allyPos = (searchParams.get('allyPos') ?? '').trim();
      const refresh = searchParams.get('refresh') === '1';
      const key = `picks:${pos}:${ally}:${allyPos}`;
      const hit = buildCache.get(key);
      if (!refresh && hit && Date.now() - hit.at < 15 * 60_000) return { status: 200, body: hit.data };
      try {
        const data = await fetchOpggPicks(pos, ally, allyPos);
        if (!data) return { status: 404, body: { error: 'Sin tier list disponible para este rol.' } };
        if (buildCache.size >= 80) buildCache.delete(buildCache.keys().next().value);
        buildCache.set(key, { at: Date.now(), data });
        return { status: 200, body: data };
      } catch {
        if (hit) return { status: 200, body: hit.data };
        return { status: 502, body: { error: 'No se pudo consultar la tier list.' } };
      }
    }
    if (pathname === '/bridge/meta/mode-eval') {
      const rawChamps = (searchParams.get('champions') ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12);
      const mode = (searchParams.get('mode') ?? 'ARAM').trim();
      const pos = (searchParams.get('position') ?? 'MID').trim();
      if (!rawChamps.length) return { status: 400, body: { error: 'Faltan campeones.' } };
      const results = {};
      await Promise.all(
        rawChamps.map(async (c) => {
          const key = `eval:${c}:${mode}:${pos}`;
          const hit = buildCache.get(key);
          if (hit && Date.now() - hit.at < 15 * 60_000) {
            results[c] = hit.data;
            return;
          }
          const data = await fetchOpggModeEval(c, mode, pos).catch(() => null);
          if (data) {
            if (buildCache.size >= 160) buildCache.delete(buildCache.keys().next().value);
            buildCache.set(key, { at: Date.now(), data });
            results[c] = data;
          }
        }),
      );
      return { status: 200, body: { mode, results } };
    }
    if (pathname === '/bridge/meta/augments') {
      const champKey = (searchParams.get('championKey') ?? '').trim();
      if (!champKey) return { status: 400, body: { error: 'Falta el championKey.' } };
      const key = `aug:${champKey}`;
      const hit = buildCache.get(key);
      if (hit && Date.now() - hit.at < 30 * 60_000) return { status: 200, body: { augments: hit.data } };
      try {
        const augments = await fetchOpggAugmentsBilingual(champKey);
        if (buildCache.size >= 160) buildCache.delete(buildCache.keys().next().value);
        buildCache.set(key, { at: Date.now(), data: augments });
        return { status: 200, body: { augments } };
      } catch {
        return { status: 502, body: { error: 'No se pudieron consultar los aumentos.' } };
      }
    }
    if (pathname === '/bridge/meta/build') {
      const champ = (searchParams.get('champion') ?? '').trim();
      const champKey = (searchParams.get('championKey') ?? '').trim() || null;
      const pos = (searchParams.get('position') ?? 'MID').trim();
      const mode = (searchParams.get('mode') ?? 'Solo/Dúo').trim();
      if (!champ) return { status: 400, body: { error: 'Falta el campeón.' } };
      const key = `${champ}:${champKey ?? ''}:${pos}:${mode}`;
      const hit = buildCache.get(key);
      if (hit && Date.now() - hit.at < 15 * 60_000) return { status: 200, body: hit.data };
      try {
        const data = await fetchOpggBuild(champ, pos, mode, champKey, buildCache);
        if (!data) return { status: 404, body: { error: 'Sin datos en vivo para esta combinación.' } };
        if (buildCache.size >= 160) buildCache.delete(buildCache.keys().next().value);
        buildCache.set(key, { at: Date.now(), data });
        return { status: 200, body: data };
      } catch {
        return { status: 502, body: { error: 'No se pudo consultar la API de builds.' } };
      }
    }
    if (pathname === '/bridge/lcu/me') {
      const meRes = await local.lcu('/lol-summoner/v1/current-summoner');
      if (meRes.status !== 200 || !meRes.json) {
        return { status: 404, body: { error: 'Abre el cliente de League of Legends para cargar tu perfil automáticamente.' } };
      }
      const me = meRes.json;
      const puuid = me.puuid ?? null;
      const [rankedRes, masteryRes, historyRes] = await Promise.all([
        local.lcu('/lol-ranked/v1/current-ranked-stats'),
        local.lcu('/lol-champion-mastery/v1/local-player/champion-mastery'),
        local.lcu('/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=19'),
      ]);
      const ranked = rankedRes.status === 200 ? parseLcuRanked(rankedRes.json) : { solo: null, flex: null };
      const masteryList = Array.isArray(masteryRes.json) ? masteryRes.json : [];
      const mastery = masteryList
        .slice()
        .sort((a, b) => (b.championPoints ?? 0) - (a.championPoints ?? 0))
        .slice(0, 8)
        .map((m) => ({ championKey: String(m.championId), level: num(m.championLevel) ?? 0, points: num(m.championPoints) ?? 0 }));
      const matches = historyRes.status === 200 ? parseLcuMatchList(historyRes.json, puuid) : [];
      return {
        status: 200,
        body: {
          source: 'lcu',
          riotId: riotIdOf(me.gameName ?? me.displayName, me.tagLine),
          puuid,
          level: num(me.summonerLevel) ?? null,
          profileIconId: num(me.profileIconId) ?? null,
          solo: ranked.solo,
          flex: ranked.flex,
          mastery,
          matches,
        },
      };
    }
    if (pathname === '/bridge/lcu/match') {
      const gameId = (searchParams.get('gameId') ?? '').trim();
      if (!/^\d{4,20}$/.test(gameId)) return { status: 400, body: { error: 'ID de partida inválido.' } };
      const cKey = `match:${gameId}`;
      const hit = buildCache.get(cKey);
      if (hit && Date.now() - hit.at < 30 * 60_000) return { status: 200, body: hit.data };
      const [meRes, gameRes] = await Promise.all([
        local.lcu('/lol-summoner/v1/current-summoner').catch(() => ({ status: 0, json: null })),
        local.lcu(`/lol-match-history/v1/games/${gameId}`),
      ]);
      if (gameRes.status !== 200 || !gameRes.json) {
        return { status: 404, body: { error: 'Abre el cliente de League of Legends para cargar el detalle completo de esta partida.' } };
      }
      const puuid = meRes.status === 200 ? (meRes.json?.puuid ?? null) : null;
      const detail = parseLcuMatchDetail(gameRes.json, puuid);
      if (!detail) return { status: 404, body: { error: 'No se pudo leer el detalle de la partida.' } };
      if (buildCache.size >= 180) buildCache.delete(buildCache.keys().next().value);
      buildCache.set(cKey, { at: Date.now(), data: detail });
      return { status: 200, body: detail };
    }
    if (pathname === '/bridge/riot/scout' && method === 'POST') {
      const key = readEnvKey(root);
      const region = typeof body?.region === 'string' && ROUTING[body.region] ? body.region : 'LAS';
      const list = Array.isArray(body?.players) ? body.players.slice(0, 10) : [];
      const results = {};
      let usedLcu = false;
      let stopped = null;

      // 1) Vía sin clave de API: si el cliente de LoL está abierto, consultamos /lol-ranked/v1/ranked-stats/{puuid}
      //    usando los puuids que el propio cliente informó en gameflow/lobby/champSelect.
      if (state.lcu.connected) {
        await Promise.all(
          list.map(async (item) => {
            const rid = typeof item?.riotId === 'string' ? item.riotId.trim() : '';
            if (!rid) return;
            const low = rid.toLowerCase();
            const puuid = item?.puuid || sessionPuuids.get(low) || sessionPuuids.get(low.split('#')[0]);
            if (!puuid) return;
            const cKey = `lcu:${puuid}`;
            const hit = scoutCache.get(cKey);
            if (hit && Date.now() - hit.at < PROFILE_TTL) {
              results[low] = { ...hit.data, riotId: rid };
              usedLcu = true;
              return;
            }
            const r = await local.lcu(`/lol-ranked/v1/ranked-stats/${encodeURIComponent(puuid)}`);
            if (r.status === 200 && r.json) {
              const ranked = parseLcuRanked(r.json);
              const entry = { riotId: rid, level: null, solo: ranked.solo, flex: ranked.flex, champMastery: null, topMastery: [], source: 'lcu' };
              scoutCache.set(cKey, { at: Date.now(), data: entry });
              results[low] = entry;
              usedLcu = true;
            }
          }),
        );
      }

      // 2) Perfiles públicos enriquecidos vía OP.GG (nivel, icono, rango SoloQ/Flex y stats de temporada por campeón).
      let usedOpgg = false;
      if (opgg) {
        const opggTargets = list.filter((item) => typeof item?.riotId === 'string' && item.riotId.includes('#'));
        for (let i = 0; i < opggTargets.length; i += 5) {
          const batch = opggTargets.slice(i, i + 5);
          await Promise.all(
            batch.map(async (item) => {
              const rid = item.riotId.trim();
              const low = rid.toLowerCase();
              const ckey = item?.championKey ? String(item.championKey) : '';
              const cKey = `opgg:${region}:${low}:${ckey}`;
              const hit = scoutCache.get(cKey);
              let data = hit && Date.now() - hit.at < 10 * 60_000 ? hit.data : null;
              if (!data) {
                data = await fetchOpggSummonerScout(opgg, rid, region, ckey).catch(() => null);
                if (data) {
                  if (scoutCache.size >= 200) scoutCache.delete(scoutCache.keys().next().value);
                  scoutCache.set(cKey, { at: Date.now(), data });
                }
              }
              if (data) {
                const prev = results[low];
                results[low] = {
                  ...data,
                  solo: prev?.solo ?? data.solo,
                  flex: prev?.flex ?? data.flex,
                };
                usedOpgg = true;
              }
            }),
          );
        }
      }

      // 3) Respaldo opcional con clave de API de Riot (maestría exacta si el usuario configuró clave).
      const remaining = key ? list.filter((item) => {
        const rid = typeof item?.riotId === 'string' ? item.riotId.trim().toLowerCase() : '';
        return rid.includes('#') && (!results[rid] || !results[rid].champMastery);
      }) : [];

      if (!key && !usedLcu && !usedOpgg) {
        return {
          status: 412,
          body: { error: 'No se pudieron consultar los perfiles en este momento.' },
        };
      }

      // Consultas de 2 en 2 para respetar el límite de peticiones de Riot (20 req/s).
      for (let i = 0; i < remaining.length; i += 2) {
        const batch = remaining.slice(i, i + 2);
        const settled = await Promise.all(
          batch.map(async (item) => {
            const rid = typeof item?.riotId === 'string' ? item.riotId.trim() : '';
            const ckey = item?.championKey ? String(item.championKey) : '';
            if (!rid.includes('#')) return null;
            const cKey = `${region}:${rid.toLowerCase()}:${ckey}`;
            const hit = scoutCache.get(cKey);
            if (hit && Date.now() - hit.at < PROFILE_TTL) return { rid, data: hit.data };
            const data = await riotScoutOne(key, rid, region, ckey).catch(() => null);
            if (data?.error) return { error: data.error };
            if (data) {
              if (scoutCache.size >= 150) scoutCache.delete(scoutCache.keys().next().value);
              scoutCache.set(cKey, { at: Date.now(), data });
            }
            return { rid, data };
          }),
        );
        for (const r of settled) {
          if (!r) continue;
          if (r.error) {
            stopped = r.error;
            break;
          }
          if (r.data) {
            const low = r.rid.toLowerCase();
            const prev = results[low];
            results[low] = { ...prev, ...r.data, profileImageUrl: prev?.profileImageUrl ?? null, champStats: prev?.champStats ?? null, topChamps: prev?.topChamps ?? [], source: 'riot' };
          }
        }
        if (stopped) break;
      }
      if (stopped === 'key' && !usedLcu && !usedOpgg) {
        diagnostics.lastError = 'Clave de API de Riot rechazada (caducada o inválida).';
        return { status: 502, body: { error: diagnostics.lastError, results } };
      }
      if (stopped === 'rate') {
        diagnostics.lastError = 'Límite temporal de Riot API alcanzado; mostrando resultados parciales.';
        return { status: 200, body: { results, partial: true, warning: diagnostics.lastError } };
      }
      return { status: 200, body: { results, partial: false, source: usedOpgg ? 'opgg' : usedLcu && !key ? 'lcu' : 'riot' } };
    }
    if (pathname === '/bridge/riot/profile') {
      const key = readEnvKey(root);
      if (!key) return { status: 412, body: { error: 'No hay clave de API de Riot configurada.' } };
      const riotId = (searchParams.get('riotId') ?? '').trim();
      const region = (searchParams.get('region') ?? 'LAS').trim();
      const refresh = searchParams.get('refresh') === '1';
      const cacheKey = `${region}:${riotId.toLowerCase()}`;
      const cached = !refresh ? profileCache.get(cacheKey) : null;
      if (cached && Date.now() - cached.at < PROFILE_TTL) {
        return { status: 200, body: { ...cached.body, cached: true } };
      }
      try {
        const out = await riotProfile(key, riotId, region);
        if (out.status === 200) {
          if (profileCache.size >= 100) profileCache.delete(profileCache.keys().next().value);
          profileCache.set(cacheKey, { at: Date.now(), body: out.body });
          diagnostics.lastError = null;
        } else if (out.body?.error) {
          diagnostics.lastError = out.body.error;
        }
        return out;
      } catch {
        diagnostics.lastError = 'No se pudo contactar con la API de Riot.';
        return { status: 502, body: { error: 'No se pudo contactar con la API de Riot.' } };
      }
    }
    if (pathname === '/bridge/riot/key' && method === 'POST') {
      const key = typeof body?.key === 'string' ? body.key.trim() : null;
      if (key === null) return { status: 400, body: { error: 'Falta la clave.' } };
      if (key && !/^RGAPI-[0-9a-fA-F-]{20,60}$/.test(key)) return { status: 400, body: { error: 'La clave no tiene el formato de Riot (RGAPI-…).' } };
      try {
        writeEnvKey(root, key);
        return { status: 200, body: { ok: true } };
      } catch {
        return { status: 500, body: { error: 'No se pudo guardar la clave en este equipo.' } };
      }
    }
    return { status: 404, body: { error: 'Ruta desconocida.' } };
  }

  const send = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };

  const readBody = (req) =>
    new Promise((resolve) => {
      let raw = '';
      req.on('data', (c) => {
        raw += c;
        if (raw.length > 4096) req.destroy();
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch {
          resolve(null);
        }
      });
      req.on('error', () => resolve(null));
    });

  /** Adaptador HTTP. Devuelve true si la petición era del puente. */
  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/bridge/')) return false;
    // Solo se atiende desde este mismo PC y desde la propia app (evita que otra web lea tu
    // cliente o cambie tu clave).
    const hostHeader = String(req.headers.host ?? '');
    const host = hostHeader.replace(/:\d+$/, '');
    const origin = req.headers.origin;
    if ((host !== 'localhost' && host !== '127.0.0.1') || (origin && new URL(origin).host !== hostHeader)) {
      send(res, 403, { error: 'El puente solo responde en este equipo.' });
      return true;
    }
    const body = req.method === 'POST' ? await readBody(req) : null;
    const out = await request({ method: req.method, pathname: url.pathname, searchParams: url.searchParams, body });
    send(res, out.status, out.body);
    return true;
  }

  return {
    handle,
    request,
    tick,
    state,
    getAugmentsForChampion,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
