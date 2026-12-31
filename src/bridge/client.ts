import type { RecentGame } from '../core/playerTags';
import { useSyncExternalStore } from 'react';
import type { CounterMap } from '../core/picks';
import { isAwake, onAwakeChange } from '../core/awake';
import { apiFetch, isTauri } from './api';
import { onHost } from './events';
import type { GameSide, Player } from '../core/types';
import { champFromLive, type ChampData } from '../data/ddragon';

export interface DetPlayer {
  riotId: string;
  championKey?: string;
  championName?: string;
  rawChampion?: string;
  team: number;
  bot?: boolean;
  k?: number;
  d?: number;
  a?: number;
  cs?: number;
  gold?: number;
  damage?: number;
}

/** Jugador durante la partida: lo mismo que enseña el marcador del juego (TAB). */
export interface LivePlayer extends DetPlayer {
  skinId?: number;
  level?: number;
  dead?: boolean;
  position?: string | null;
  wards?: number;
  spells?: string[];
  items?: { id: number; count: number }[];
  /** Valor de los objetos comprados: la base de la estimación de oro. */
  itemGold?: number;
}

export interface TeamTotals {
  kills: number;
  gold: number;
  towers: number;
  inhibs: number;
  dragons: string[];
  barons: number;
  heralds: number;
  grubs: number;
}

export interface LiveGame {
  gameTime: number;
  /** LoL ya informa durante la pantalla de carga, con el reloj parado. */
  stage?: 'loading' | 'playing' | 'ended';
  gameMode?: string;
  me: string | null;
  active: {
    gold: number | null;
    level: number | null;
    abilities?: { Q: number; W: number; E: number; R: number } | null;
    /** Piedra angular que llevas en esta partida. */
    keystone?: number | null;
  } | null;
  players: LivePlayer[];
  teams: { blue: TeamTotals; red: TeamTotals };
  objectives?: {
    lastDragonKillAt: number | null;
    lastBaronKillAt: number | null;
    lastHeraldKillAt: number | null;
    inhibsDown: { structure: string; team: 100 | 200; lane: 'TOP' | 'MID' | 'BOT'; killedAt: number }[];
  };
  feed: { t: number; kind: 'tower' | 'inhib' | 'dragon' | 'baron' | 'herald'; team: number; detail?: string }[];
  winnerTeam: number | null;
}

export interface DetResult {
  gameId: string | null;
  source: 'eog' | 'history' | 'live';
  isCustom?: boolean;
  queueId?: number | null;
  queueName?: string | null;
  durationSec?: number;
  earlySurrender: boolean;
  winnerTeam: number;
  players: DetPlayer[];
  at: number;
}

export interface LobbyMember {
  riotId: string;
  puuid?: string;
  team: number;
  bot?: boolean;
}

export interface LobbyState {
  isCustom: boolean;
  mapId: number | null;
  queueId?: number | null;
  queueName?: string | null;
  players: LobbyMember[];
  spectators: LobbyMember[];
}

export interface ChampSelectMember {
  cellId: number;
  team: number;
  puuid?: string;
  riotId: string;
  championKey?: string;
  /** El juego oculta la identidad de este jugador (no se analiza). */
  hidden?: boolean;
  completed: boolean;
  position: string | null;
  spells: number[];
}

export interface ChampSelectState {
  isCustom: boolean;
  phase: string;
  timeLeftSec: number;
  localCellId: number | null;
  queueId?: number | null;
  queueName?: string | null;
  gameMode?: string;
  benchEnabled?: boolean;
  benchChampions?: string[];
  myTeam: ChampSelectMember[];
  theirTeam: ChampSelectMember[];
  bans: { myTeam: string[]; theirTeam: string[] };
}

export interface BridgeDiagnostics {
  lockfilePath: string | null;
  lcuLastOkAt: number | null;
  liveLastOkAt: number | null;
  lastError: string | null;
}

export interface BridgeState {
  lcu: { connected: boolean; phase: string; isCustom: boolean; gameId: string | null; me: string | null; queueId?: number | null; queueName?: string | null };
  lobby: LobbyState | null;
  champSelect: ChampSelectState | null;
  live: LiveGame | null;
  result: DetResult | null;
  /** La partida en vivo es la simulación de prueba, no una real. */
  demo: boolean;
  diagnostics?: BridgeDiagnostics;
}

// Un único estado compartido por toda la app. En escritorio lo envía Rust solo cuando cambia;
// en el navegador se sondea mientras alguien lo usa.
let snapshot: BridgeState | null = null;
let timer: number | undefined;
let stale = false;
const subs = new Set<() => void>();

/** Lo que debe reaccionar aunque la ventana esté tapada: importar la build, cambiar de fase o registrar el resultado. */
export function bridgeKey(s: BridgeState | null): string {
  if (!s) return '';
  const { timeLeftSec: _clock, ...select } = s.champSelect ?? { timeLeftSec: 0 };
  return JSON.stringify([s.lcu, Boolean(s.live), s.live?.players.length ?? 0, s.champSelect ? select : null, s.result?.gameId ?? null, s.result?.at ?? null, s.demo, s.lobby?.players.length ?? 0]);
}

function publish(next: BridgeState | null) {
  const notify = isAwake() || bridgeKey(next) !== bridgeKey(snapshot);
  snapshot = next;
  if (notify) {
    stale = false;
    subs.forEach((s) => s());
  } else {
    stale = true;
  }
}

let pushes = 0;

async function poll() {
  const before = pushes;
  let next: BridgeState | null = null;
  try {
    const res = await apiFetch('/bridge/state', { cache: 'no-store' });
    if (res.ok && res.headers.get('content-type')?.includes('json')) next = (await res.json()) as BridgeState;
  } catch {
    next = null;
  }
  // Si mientras tanto llegó un aviso, ese es más reciente.
  if (before === pushes && JSON.stringify(next) !== JSON.stringify(snapshot)) publish(next);
}

// Ritmo del sondeo: cada segundo en partida, más espaciado en reposo o con la ventana oculta.
let generation = 0;

async function loop(mine: number) {
  await poll();
  if (mine !== generation) return;
  const active = Boolean(snapshot?.live || snapshot?.champSelect);
  timer = window.setTimeout(() => loop(mine), active ? 1000 : document.hidden ? 3000 : 2000);
}

let pushed = false;

/** Conecta con los avisos de la app de escritorio una sola vez por ventana. */
function startPush() {
  if (pushed) return;
  pushed = true;
  onHost<BridgeState>('bridge', (next) => {
    pushes++;
    publish(next);
  });
  onAwakeChange(() => {
    if (!isAwake()) return;
    // Al volver se enseña al momento lo último recibido y se pide lo que falte.
    if (stale) publish(snapshot);
    void poll();
  });
  void poll();
}

function subscribe(cb: () => void) {
  subs.add(cb);
  if (isTauri()) startPush();
  else if (subs.size === 1) void loop(++generation);
  return () => {
    subs.delete(cb);
    if (!subs.size && !isTauri()) {
      generation++;
      window.clearTimeout(timer);
    }
  };
}

/** Estado del puente con el cliente de LoL. `null` = el puente no está disponible. */
export function useBridge(): BridgeState | null {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** Un solo dato del puente (texto, número o booleano): quien lo usa solo repinta cuando cambia ese dato. */
export function useBridgeValue<T extends string | number | boolean | null | undefined>(select: (s: BridgeState | null) => T): T {
  return useSyncExternalStore(subscribe, () => select(snapshot));
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');

export function matchPlayer(det: DetPlayer, players: Player[]): Player | undefined {
  const id = norm(det.riotId ?? '');
  if (!id) return undefined;
  const full = players.find((p) => p.riotId && norm(p.riotId) === id);
  if (full) return full;
  // Algunas fuentes solo dan el nombre sin la etiqueta.
  const name = id.split('#')[0];
  return players.find((p) => p.riotId && norm(p.riotId).split('#')[0] === name);
}

const champId = (det: DetPlayer, champs: ChampData | null) =>
  champs ? (det.championKey ? champs.byKey[det.championKey]?.id : undefined) ?? champFromLive(champs, det.rawChampion, det.championName)?.id : undefined;

/** Monta los dos lados (azul = equipo 100, rojo = equipo 200) con los jugadores registrados que estén en la partida. */
export function sidesFromDetection(det: DetPlayer[], players: Player[], champs: ChampData | null): { sides: [GameSide, GameSide]; unmatched: string[] } {
  const sides: [GameSide, GameSide] = [
    { name: 'Equipo azul', players: [] },
    { name: 'Equipo rojo', players: [] },
  ];
  const unmatched: string[] = [];
  for (const d of det) {
    if (d.bot) continue;
    const p = matchPlayer(d, players);
    if (!p) {
      unmatched.push(d.riotId || '¿?');
      continue;
    }
    sides[d.team === 200 ? 1 : 0].players.push({ playerId: p.id, championId: champId(d, champs), k: d.k, d: d.d, a: d.a, cs: d.cs, gold: d.gold, damage: d.damage });
  }
  return { sides, unmatched };
}

/**
 * Vuelca en los lados ya definidos en la app lo que se detectó en el cliente: campeón y
 * estadísticas de cada jugador, y el ganador según en qué equipo real jugó la mayoría.
 */
export function applyDetection(
  sides: [GameSide, GameSide],
  result: Pick<DetResult, 'winnerTeam' | 'players'>,
  players: Player[],
  champs: ChampData | null,
): { sides: [GameSide, GameSide]; winner: 0 | 1 | null; matched: number; unmatched: string[] } {
  const byPlayer = new Map<string, DetPlayer>();
  const unmatched: string[] = [];
  for (const d of result.players) {
    if (d.bot) continue;
    const p = matchPlayer(d, players);
    if (p) byPlayer.set(p.id, d);
    else unmatched.push(d.riotId || '¿?');
  }
  const votes = [0, 0];
  let matched = 0;
  const filled = sides.map((side, si) => ({
    ...side,
    players: side.players.map((sp) => {
      const d = byPlayer.get(sp.playerId);
      if (!d) return sp;
      matched++;
      votes[d.team === result.winnerTeam ? si : 1 - si]++;
      return { ...sp, championId: champId(d, champs) ?? sp.championId, k: d.k, d: d.d, a: d.a, cs: d.cs, gold: d.gold, damage: d.damage };
    }),
  })) as [GameSide, GameSide];
  const winner = votes[0] === votes[1] ? null : votes[0] > votes[1] ? 0 : 1;
  return { sides: filled, winner, matched, unmatched };
}

export interface RiotRankInfo {
  tier: string;
  rank: string;
  lp: number;
  wins: number;
  losses: number;
  winrate: number;
  hotStreak?: boolean;
  prevTier?: string | null;
}

export interface LcuMatchItem {
  id: string;
  at: number;
  durationSec: number;
  queueId: number;
  mode: string;
  championKey: string;
  win: boolean;
  k: number;
  d: number;
  a: number;
  cs: number;
  gold: number;
  damage: number;
  spells?: number[];
  firstBlood?: boolean;
  multiKill?: number;
  spree?: number;
  vision?: number;
  items: number[];
}

export interface OpggAramAugment {
  id: number;
  name: string;
  nameEn?: string;
  desc: string;
  rarity?: number;
  tier: number;
  performance: number;
  popular: number;
}

export interface OpggProBuild {
  name: string;
  tagLine: string;
  region: string;
  profileImageUrl: string | null;
  tier: string;
  lp: number;
  createdAt: string;
  championKey: string;
  items: number[];
  k: number;
  d: number;
  a: number;
  win: boolean;
}

export interface OpggBuildData {
  source: 'opgg';
  /** La fuente no respondió: es la última copia guardada, de esta fecha. */
  staleSince?: number;
  summary: { games: number; winRate: number; pickRate: number; banRate: number; kda?: number; tier: number; rank?: number } | null;
  core: { ids: number[]; play: number; win: number; winRate: number; pickRate: number } | null;
  altCore?: {
    core: { ids: number[]; play: number; win: number; winRate: number; pickRate: number };
    boots: { ids: number[]; play: number; win: number; winRate: number; pickRate: number } | null;
  } | null;
  boots: { ids: number[]; play: number; win: number; winRate: number; pickRate: number } | null;
  starter: { ids: number[]; play: number; win: number } | null;
  extraItems: number[];
  spells: number[];
  runes: { primaryStyleId: number; primaryIds: number[]; secondaryStyleId: number; secondaryIds: number[]; statModIds?: number[]; play: number; win: number } | null;
  skills: { order: ('Q' | 'W' | 'E' | 'R')[]; priority: ('Q' | 'W' | 'E')[]; play: number; win: number } | null;
  counters: { championId: string; name: string; play: number; win: number; winRate: number }[];
  proBuilds?: OpggProBuild[];
  augments?: OpggAramAugment[];
}

export async function fetchOpggAugments(championKey: string): Promise<OpggAramAugment[]> {
  try {
    const res = await apiFetch(`/bridge/meta/augments?championKey=${encodeURIComponent(championKey)}`);
    if (!res.ok) return [];
    const body = (await res.json()) as { augments?: OpggAramAugment[] };
    return body.augments ?? [];
  } catch {
    return [];
  }
}

export async function dismissDetectedResult(): Promise<void> {
  await apiFetch('/bridge/result/dismiss', { method: 'POST' }).catch(() => null);
  await poll();
}

function setBounded<V>(map: Map<string, { at: number; data: V }>, key: string, data: V, max: number) {
  if (map.size >= max && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { at: Date.now(), data });
}

const buildClientCache = new Map<string, { at: number; data: OpggBuildData }>();
const matchupClientCache = new Map<string, { at: number; data: LaneMatchupGuide }>();
const summonerClientCache = new Map<string, { at: number; data: TrackerSummonerData }>();
const matchDetailClientCache = new Map<string, { at: number; data: LcuMatchDetail }>();

export async function fetchOpggBuild(champion: string, position: string, mode: string, championKey?: string): Promise<OpggBuildData | null> {
  const ckey = `${champion}:${championKey ?? ''}:${position}:${mode}`;
  const hit = buildClientCache.get(ckey);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.data;
  try {
    const q = `champion=${encodeURIComponent(champion)}&position=${encodeURIComponent(position)}&mode=${encodeURIComponent(mode)}${championKey ? `&championKey=${encodeURIComponent(championKey)}` : ''}`;
    const res = await apiFetch(`/bridge/meta/build?${q}`);
    if (!res.ok) return null;
    const data = (await res.json()) as OpggBuildData;
    if (!data.staleSince) setBounded(buildClientCache, ckey, data, 30);
    return data;
  } catch {
    return null;
  }
}

export interface LaneMatchupGuide {
  opponent: string;
  tip: string | null;
  laneAdvantage: string | null;
  soloKillAdvantage: string | null;
  playStyle: string | null;
  matchupWinRate: number | null;
  matchupGames: number;
  runes: {
    primaryStyleId: number;
    primaryIds: number[];
    secondaryStyleId: number;
    secondaryIds: number[];
    statModIds: number[];
    play: number;
    win: number;
  } | null;
  runePages?: NonNullable<LaneMatchupGuide['runes']>[];
  coreItems: number[];
  spells: number[];
}

export async function fetchLaneMatchup(champion: string, opponent: string, position = 'MID'): Promise<LaneMatchupGuide | null> {
  const ckey = `${champion}:${opponent}:${position}`;
  const hit = matchupClientCache.get(ckey);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.data;
  try {
    const q = `champion=${encodeURIComponent(champion)}&opponent=${encodeURIComponent(opponent)}&position=${encodeURIComponent(position)}`;
    const res = await apiFetch(`/bridge/meta/matchup?${q}`);
    if (!res.ok) return null;
    const data = (await res.json()) as LaneMatchupGuide;
    setBounded(matchupClientCache, ckey, data, 30);
    return data;
  } catch {
    return null;
  }
}

const counterClientCache = new Map<string, { at: number; data: CounterMap }>();

/** Cómo le va a `champion` contra cada campeón en esa línea. */
export async function fetchCounters(champion: string, position: string): Promise<CounterMap | null> {
  const ckey = `${champion}:${position}`;
  const hit = counterClientCache.get(ckey);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.data;
  try {
    const res = await apiFetch(`/bridge/meta/counters?champion=${encodeURIComponent(champion)}&position=${encodeURIComponent(position)}`);
    if (!res.ok) return null;
    const { counters } = (await res.json()) as { counters: CounterMap };
    setBounded(counterClientCache, ckey, counters, 40);
    return counters;
  } catch {
    return null;
  }
}

export type ActivePlayer = NonNullable<LiveGame['active']>;

/** Oro, nivel y habilidades al instante (consulta directa al juego). `null` fuera de partida. */
export async function fetchLiveFast(): Promise<ActivePlayer | null> {
  try {
    const res = await apiFetch('/bridge/live/fast', { cache: 'no-store' });
    return res.ok ? ((await res.json()) as ActivePlayer) : null;
  } catch {
    return null;
  }
}

export async function importRunesToLcu(payload: {
  name: string;
  primaryStyleId: number;
  subStyleId: number;
  selectedPerkIds: number[];
}): Promise<{ ok: true; name: string }> {
  const res = await apiFetch('/bridge/lcu/import-runes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; name?: string; error?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? 'No se pudieron exportar las runas.');
  return { ok: true, name: body.name ?? payload.name };
}

export async function importItemsToLcu(payload: {
  title: string;
  championId: number;
  mapId: number;
  blocks: { type: string; items: number[] }[];
}): Promise<{ ok: true }> {
  const res = await apiFetch('/bridge/lcu/import-items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? 'No se pudieron exportar los objetos.');
  return { ok: true };
}

export async function importSpellsToLcu(spell1Id: number, spell2Id: number): Promise<{ ok: true }> {
  const res = await apiFetch('/bridge/lcu/import-spells', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ spell1Id, spell2Id }),
  });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? 'No se pudieron aplicar los hechizos.');
  return { ok: true };
}

export interface ModeChampEval {
  champion: string;
  mode: string;
  games: number;
  winRate: number;
  pickRate: number;
  banRate: number;
  kda: number;
  tier: number;
  rank: number;
}

export async function fetchModeEvals(champions: string[], mode: string, position = 'MID'): Promise<Record<string, ModeChampEval>> {
  if (!champions.length) return {};
  try {
    const q = `champions=${encodeURIComponent(champions.join(','))}&mode=${encodeURIComponent(mode)}&position=${encodeURIComponent(position)}`;
    const res = await apiFetch(`/bridge/meta/mode-eval?${q}`);
    if (!res.ok) return {};
    const body = (await res.json()) as { results?: Record<string, ModeChampEval> };
    return body.results ?? {};
  } catch {
    return {};
  }
}

export interface OpggTierPick {
  position?: string;
  name: string;
  play: number;
  win: number;
  winRate: number;
  pickRate: number;
  banRate: number;
  kda: number;
  tier: number;
  rank: number;
}

export interface OpggSynergyPick {
  allyName: string;
  championId: string;
  name: string;
  play: number;
  win: number;
  winRate: number;
  tier: number;
}

export interface OpggPicksData {
  source: 'opgg';
  sources?: string[];
  updatedAt?: number;
  /** La fuente no respondió: es la última copia guardada, de esta fecha. */
  staleSince?: number;
  position: string;
  tierList: OpggTierPick[];
  synergies: OpggSynergyPick[];
}

export interface ClientCacheStats {
  builds: number;
  matchups: number;
  summoners: number;
  matchDetails: number;
  picks: number;
  trending: number;
  total: number;
}

export interface BackendCacheStats {
  diskFiles: number;
  diskBytes: number;
  memBuilds: number;
  memScouts: number;
}

export function getClientCacheStats(): ClientCacheStats {
  const builds = buildClientCache.size;
  const matchups = matchupClientCache.size;
  const summoners = summonerClientCache.size;
  const matchDetails = matchDetailClientCache.size;
  const picks = picksClientCache.size;
  const trending = trendingClientCache.size;
  return {
    builds,
    matchups,
    summoners,
    matchDetails,
    picks,
    trending,
    total: builds + matchups + summoners + matchDetails + picks + trending,
  };
}

export function clearClientCaches(): void {
  buildClientCache.clear();
  matchupClientCache.clear();
  summonerClientCache.clear();
  matchDetailClientCache.clear();
  picksClientCache.clear();
  trendingClientCache.clear();
}

export async function fetchBackendCacheStats(): Promise<BackendCacheStats | null> {
  try {
    const res = await apiFetch('/bridge/cache/stats');
    if (!res.ok) return null;
    return (await res.json()) as BackendCacheStats;
  } catch {
    return null;
  }
}

export async function clearAllCaches(): Promise<{ removedDisk: number; removedMem: number }> {
  clearClientCaches();
  try {
    const res = await apiFetch('/bridge/cache/clear', { method: 'POST' });
    if (!res.ok) return { removedDisk: 0, removedMem: 0 };
    const body = (await res.json()) as { removedDisk?: number; removedMem?: number };
    return { removedDisk: body.removedDisk ?? 0, removedMem: body.removedMem ?? 0 };
  } catch {
    return { removedDisk: 0, removedMem: 0 };
  }
}

const picksClientCache = new Map<string, { at: number; data: OpggPicksData }>();

export async function fetchOpggPicks(position: string, ally?: string | null, allyPos?: string | null, refresh = false): Promise<OpggPicksData | null> {
  const ckey = `${position}:${ally ?? ''}:${allyPos ?? ''}`;
  if (!refresh) {
    const hit = picksClientCache.get(ckey);
    if (hit && Date.now() - hit.at < 120_000) return hit.data;
  }
  try {
    const q = `position=${encodeURIComponent(position)}&ally=${encodeURIComponent(ally ?? '')}&allyPos=${encodeURIComponent(allyPos ?? '')}${refresh ? '&refresh=1' : ''}`;
    const res = await apiFetch(`/bridge/meta/picks?${q}`);
    if (!res.ok) return null;
    const data = (await res.json()) as OpggPicksData;
    if (!data.staleSince) setBounded(picksClientCache, ckey, data, 24);
    return data;
  } catch {
    return null;
  }
}

export interface LcuMeProfile {
  source: 'lcu' | 'public';
  riotId: string;
  puuid: string | null;
  level: number | null;
  profileIconId: number | null;
  solo: RiotRankInfo | null;
  flex: RiotRankInfo | null;
  mastery: { championKey: string; level: number; points: number }[];
  matches: LcuMatchItem[];
}

export async function fetchLcuMe(): Promise<LcuMeProfile> {
  const res = await apiFetch('/bridge/lcu/me', { cache: 'no-store' });
  const body = (await res.json().catch(() => null)) as (LcuMeProfile & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? 'No se pudo leer tu perfil del cliente de LoL.');
  return body;
}

export interface LcuMatchDetailPlayer {
  participantId: number;
  teamId: 100 | 200;
  riotId: string;
  isMe: boolean;
  championKey: string;
  level: number;
  role: string | null;
  win: boolean;
  k: number;
  d: number;
  a: number;
  cs: number;
  gold: number;
  damage: number;
  damageTaken: number;
  heal: number;
  vision: number;
  wardsPlaced: number;
  wardsKilled: number;
  controlWards?: number;
  firstBlood: boolean;
  multiKill: number;
  spells: number[];
  primaryRune: number | null;
  secondaryStyle: number | null;
  items: number[];
  trinket: number;
}

export interface LcuMatchDetailTeam {
  teamId: 100 | 200;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  gold: number;
  towers: number;
  inhibs: number;
  dragons: number;
  barons: number;
  heralds: number;
  bans: string[];
}

export interface LcuMatchDetail {
  id: string;
  at: number;
  durationSec: number;
  queueId: number;
  mode: string;
  players: LcuMatchDetailPlayer[];
  teams: { blue: LcuMatchDetailTeam; red: LcuMatchDetailTeam };
}

export async function fetchLcuMatchDetail(gameId: string): Promise<LcuMatchDetail> {
  const res = await apiFetch(`/bridge/lcu/match?gameId=${encodeURIComponent(gameId)}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => null)) as (LcuMatchDetail & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? 'No se pudo cargar el detalle de la partida.');
  return body;
}

/** Riot ID de los amigos del cliente de LoL. Solo con él abierto. */
export async function fetchLcuFriends(): Promise<string[] | null> {
  try {
    const res = await apiFetch('/bridge/lcu/friends', { cache: 'no-store' });
    const body = res.ok ? ((await res.json()) as { friends?: string[] }) : null;
    return Array.isArray(body?.friends) ? body.friends : null;
  } catch {
    return null;
  }
}

export interface TrackerMatchItem extends LcuMatchItem {
  createdAt: string;
  gameType: string;
  avgTier?: string | null;
  avgRank?: string | null;
  team?: number;
  position?: string;
  damageTaken?: number;
  heal?: number;
  level?: number;
  opScore?: number | null;
  opScoreRank?: number | null;
}

export interface TrackerSummonerData {
  source: 'opgg';
  riotId: string;
  region: string;
  level: number | null;
  profileImageUrl: string | null;
  solo: RiotRankInfo | null;
  flex: RiotRankInfo | null;
  topChamps: { championKey: string; play: number; win: number; winRate: number }[];
  totalSeasonGames: number;
  matches: TrackerMatchItem[];
  fetchedAt: number;
  /** Faltó una de las dos consultas (perfil o partidas): no se guarda para poder completarlo enseguida. */
  partial?: boolean;
}

export interface TrackerTrendingPlayer {
  riotId: string;
  region: string;
  champion: string;
  rank: number;
  level: number | null;
  profileImageUrl: string | null;
  tier: string;
  division: string | null;
  lp: number;
  wins: number;
  losses: number;
  winrate: number;
  hotStreak: boolean;
}

const trendingClientCache = new Map<string, { at: number; data: TrackerTrendingPlayer[] }>();

export async function fetchTrackerTrending(region: string): Promise<TrackerTrendingPlayer[]> {
  const reg = region.toUpperCase();
  const hit = trendingClientCache.get(reg);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.data;
  try {
    const res = await apiFetch(`/bridge/tracker/trending?region=${encodeURIComponent(reg)}`);
    if (!res.ok) return [];
    const body = (await res.json()) as { players?: TrackerTrendingPlayer[] };
    const players = Array.isArray(body.players) ? body.players : [];
    if (players.length > 0) setBounded(trendingClientCache, reg, players, 12);
    return players;
  } catch {
    return [];
  }
}

export async function fetchTrackerSummoner(riotId: string, region: string, refresh = false): Promise<TrackerSummonerData> {
  const ckey = `${region.toUpperCase()}:${riotId.trim().toLowerCase()}`;
  if (!refresh) {
    const hit = summonerClientCache.get(ckey);
    if (hit && Date.now() - hit.at < 2 * 60_000) return hit.data;
  }
  const q = `riotId=${encodeURIComponent(riotId)}&region=${encodeURIComponent(region)}${refresh ? '&refresh=1' : ''}`;
  const res = await apiFetch(`/bridge/tracker/summoner?${q}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => null)) as (TrackerSummonerData & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? 'No se pudo buscar este jugador.');
  if (!body.partial) setBounded(summonerClientCache, ckey, body, 15);
  return body;
}

export async function fetchTrackerMatchDetail(
  gameId: string,
  createdAt: string,
  region: string,
  focusRiotId?: string,
): Promise<LcuMatchDetail> {
  const ckey = `${region.toUpperCase()}:${gameId}:${focusRiotId ?? ''}`;
  const hit = matchDetailClientCache.get(ckey);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.data;
  const q = `gameId=${encodeURIComponent(gameId)}&createdAt=${encodeURIComponent(createdAt)}&region=${encodeURIComponent(region)}${focusRiotId ? `&focusRiotId=${encodeURIComponent(focusRiotId)}` : ''}`;
  const res = await apiFetch(`/bridge/tracker/match?${q}`, { cache: 'no-store' });
  const body = (await res.json().catch(() => null)) as (LcuMatchDetail & { error?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.error ?? 'No se pudo cargar el detalle de la partida.');
  setBounded(matchDetailClientCache, ckey, body, 30);
  return body;
}

export interface ScoutChampStats {
  championKey: string;
  play: number;
  win: number;
  lose: number;
  winRate: number;
  avgK: number;
  avgD: number;
  avgA: number;
  avgCs: number;
}

export interface RiotAccountScout {
  riotId: string;
  level: number | null;
  profileImageUrl?: string | null;
  solo: RiotRankInfo | null;
  flex: RiotRankInfo | null;
  champMastery: { championKey: string; level: number; points: number } | null;
  topMastery: { championKey: string; level: number; points: number }[];
  champStats?: ScoutChampStats | null;
  topChamps?: { championKey: string; play: number; win: number; winRate: number }[];
  totalSeasonGames?: number;
  source?: 'lcu' | 'riot' | 'opgg';
  /** Últimas partidas del jugador según el cliente de LoL. */
  recent?: RecentGame[];
}

export async function scoutRiotAccounts(
  players: { riotId: string; championKey?: string; puuid?: string }[],
  region: string,
): Promise<{ results: Record<string, RiotAccountScout>; partial?: boolean; warning?: string; source?: string }> {
  const res = await apiFetch('/bridge/riot/scout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ players, region }),
  });
  const body = (await res.json().catch(() => null)) as { results?: Record<string, RiotAccountScout>; partial?: boolean; warning?: string; source?: string; error?: string } | null;
  if (!res.ok || !body?.results) throw new Error(body?.error ?? 'No se pudieron consultar las cuentas.');
  return { results: body.results, partial: body.partial, warning: body.warning, source: body.source };
}

/** Activa o detiene la partida simulada (para probar el panel en vivo y el overlay). */
export async function setDemo(on: boolean): Promise<void> {
  await apiFetch('/bridge/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) }).catch(() => null);
  await poll();
}

export const PHASE_LABEL: Record<string, string> = {
  None: 'En el cliente',
  Lobby: 'En sala',
  Matchmaking: 'Buscando partida',
  ReadyCheck: 'Aceptando partida',
  ChampSelect: 'Selección de campeones',
  GameStart: 'Cargando partida',
  InProgress: 'Partida en curso',
  Reconnect: 'Reconectando',
  WaitingForStats: 'Esperando estadísticas',
  PreEndOfGame: 'Fin de partida',
  EndOfGame: 'Pantalla de resultados',
};
