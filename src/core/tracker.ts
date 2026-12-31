import { isRealGame } from './progress';
import type { LcuMatchItem } from '../bridge/client';
import type { GameRecord, Player } from './types';

export type TrackerModeFilter = 'all' | 'grieta' | 'aram' | 'custom';
export type TrackerRangeFilter = 'all' | '7d' | '30d';

export interface TrackerFilterOptions {
  mode?: TrackerModeFilter;
  role?: string;
  range?: TrackerRangeFilter;
  now?: number;
}

export interface TrackerEloPoint {
  idx: number;
  t: number;
  rating: number;
  delta: number;
  won: boolean;
  label: string;
}

export interface TrackerChampionStat {
  key: string;
  games: number;
  wins: number;
  losses: number;
  winrate: number;
  k: number;
  d: number;
  a: number;
  kda: number;
  mvps: number;
}

export interface TrackerBreakdownRow {
  key: string;
  label: string;
  games: number;
  wins: number;
  winrate: number;
}

export interface TrackerRecentMatch {
  id: string;
  playedAt: number;
  mode: string;
  championKey: string;
  role: string;
  won: boolean;
  k: number;
  d: number;
  a: number;
  delta?: number;
  durationSec?: number;
  cs?: number;
}

export interface TrackerSummary {
  games: number;
  wins: number;
  losses: number;
  winrate: number;
  avgKda: number | null;
  streak: number;
  bestStreak: number;
  mvps: number;
  currentRating: number | null;
  ratingDeltaPeriod: number;
  curve: TrackerEloPoint[];
  byChampion: TrackerChampionStat[];
  byRole: TrackerBreakdownRow[];
  byMode: TrackerBreakdownRow[];
  session: { games: number; wins: number; losses: number; delta: number; label: string } | null;
  recent: TrackerRecentMatch[];
  form: boolean[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function classifyTrackerMode(gameMode: string, queueId?: number): Exclude<TrackerModeFilter, 'all'> {
  const gm = String(gameMode ?? '').toUpperCase();
  if (queueId === 450 || gm.includes('ARAM') || gm.includes('ABISMO') || gm.includes('KIWI') || gm.includes('CAOS')) return 'aram';
  if (gm.includes('PERSONALIZ') || gm.includes('CUSTOM') || queueId === 0) return 'custom';
  return 'grieta';
}

const modeLabel = (m: Exclude<TrackerModeFilter, 'all'>): string =>
  m === 'aram' ? 'ARAM' : m === 'custom' ? 'Personalizado' : 'Grieta';

export function filterTrackerGames(games: GameRecord[], opts: TrackerFilterOptions = {}): GameRecord[] {
  const now = opts.now ?? Date.now();
  const minTime = opts.range === '7d' ? now - 7 * DAY_MS : opts.range === '30d' ? now - 30 * DAY_MS : 0;
  return games.filter((g) => {
    if (minTime > 0 && g.playedAt < minTime) return false;
    if (opts.mode && opts.mode !== 'all' && classifyTrackerMode(g.gameMode) !== opts.mode) return false;
    return true;
  });
}

function computeStreakFromOrdered(results: boolean[]): { streak: number; bestStreak: number } {
  let streak = 0;
  let bestStreak = 0;
  for (const won of results) {
    streak = won ? (streak > 0 ? streak + 1 : 1) : streak < 0 ? streak - 1 : -1;
    if (streak > bestStreak) bestStreak = streak;
  }
  return { streak, bestStreak };
}

function buildSessionSummary(items: { playedAt: number; won: boolean; delta: number }[]): TrackerSummary['session'] {
  if (!items.length) return null;
  const latestDay = new Date(items[items.length - 1].playedAt);
  const sameDay = (ts: number) => {
    const d = new Date(ts);
    return d.getFullYear() === latestDay.getFullYear() && d.getMonth() === latestDay.getMonth() && d.getDate() === latestDay.getDate();
  };
  const sessionGames = items.filter((i) => sameDay(i.playedAt));
  if (!sessionGames.length) return null;
  const wins = sessionGames.filter((i) => i.won).length;
  const losses = sessionGames.length - wins;
  const delta = sessionGames.reduce((s, i) => s + i.delta, 0);
  const now = new Date();
  const isToday =
    latestDay.getFullYear() === now.getFullYear() &&
    latestDay.getMonth() === now.getMonth() &&
    latestDay.getDate() === now.getDate();
  const label = isToday ? 'Hoy' : latestDay.toLocaleDateString('es', { day: 'numeric', month: 'short' });
  return { games: sessionGames.length, wins, losses, delta, label };
}

/** Construye el resumen del Tracker propio para un jugador del grupo (100 % local). */
export function buildGroupTrackerSummary(
  games: GameRecord[],
  players: Player[],
  focusPlayerId: string,
  opts: TrackerFilterOptions = {},
): TrackerSummary {
  const player = players.find((p) => p.id === focusPlayerId);
  const orderedAll = games.slice().sort((a, b) => a.playedAt - b.playedAt);

  // Reconstruye el Elo histórico real antes de aplicar filtros de periodo/modo.
  const totalDelta = orderedAll.reduce((s, g) => s + (g.ratingDelta[focusPlayerId] ?? 0), 0);
  let running = (player?.rating ?? 1000) - totalDelta;
  const ratingAfterGame = new Map<string, number>();
  for (const g of orderedAll) {
    running += g.ratingDelta[focusPlayerId] ?? 0;
    ratingAfterGame.set(g.id, running);
  }

  const filtered = filterTrackerGames(orderedAll, opts);
  const rows: {
    game: GameRecord;
    won: boolean;
    role: string;
    championKey: string;
    k: number;
    d: number;
    a: number;
    delta: number;
    ratingAfter: number;
    modeCat: Exclude<TrackerModeFilter, 'all'>;
  }[] = [];

  for (const g of filtered) {
    for (let si = 0; si < 2; si++) {
      const sp = g.sides[si].players.find((p) => p.playerId === focusPlayerId);
      if (!sp) continue;
      if (opts.role && opts.role !== 'ALL' && (sp.role ?? '') !== opts.role) continue;
      rows.push({
        game: g,
        won: g.winner === si,
        role: sp.role ?? '',
        championKey: sp.championId ?? '',
        k: sp.k ?? 0,
        d: sp.d ?? 0,
        a: sp.a ?? 0,
        delta: g.ratingDelta[focusPlayerId] ?? 0,
        ratingAfter: ratingAfterGame.get(g.id) ?? player?.rating ?? 1000,
        modeCat: classifyTrackerMode(g.gameMode),
      });
    }
  }

  const wins = rows.filter((r) => r.won).length;
  const losses = rows.length - wins;
  const totK = rows.reduce((s, r) => s + r.k, 0);
  const totD = rows.reduce((s, r) => s + r.d, 0);
  const totA = rows.reduce((s, r) => s + r.a, 0);
  const avgKda = rows.length ? Number(((totK + totA) / Math.max(1, totD)).toFixed(2)) : null;
  const { streak, bestStreak } = computeStreakFromOrdered(rows.map((r) => r.won));
  const mvps = rows.filter((r) => r.game.mvpId === focusPlayerId).length;
  const ratingDeltaPeriod = rows.reduce((s, r) => s + r.delta, 0);

  const curve: TrackerEloPoint[] = rows.map((r, idx) => ({
    idx,
    t: r.game.playedAt,
    rating: r.ratingAfter,
    delta: r.delta,
    won: r.won,
    label: new Date(r.game.playedAt).toLocaleDateString('es', { day: 'numeric', month: 'short' }),
  }));

  const champMap = new Map<string, TrackerChampionStat>();
  const roleMap = new Map<string, { games: number; wins: number }>();
  const modeMap = new Map<string, { games: number; wins: number }>();

  for (const r of rows) {
    if (r.championKey) {
      const c = champMap.get(r.championKey) ?? { key: r.championKey, games: 0, wins: 0, losses: 0, winrate: 0, k: 0, d: 0, a: 0, kda: 0, mvps: 0 };
      c.games++;
      if (r.won) c.wins++;
      else c.losses++;
      c.k += r.k;
      c.d += r.d;
      c.a += r.a;
      if (r.game.mvpId === focusPlayerId) c.mvps++;
      c.winrate = c.wins / c.games;
      c.kda = Number(((c.k + c.a) / Math.max(1, c.d)).toFixed(2));
      champMap.set(r.championKey, c);
    }
    if (r.role) {
      const rl = roleMap.get(r.role) ?? { games: 0, wins: 0 };
      rl.games++;
      if (r.won) rl.wins++;
      roleMap.set(r.role, rl);
    }
    const md = modeMap.get(r.modeCat) ?? { games: 0, wins: 0 };
    md.games++;
    if (r.won) md.wins++;
    modeMap.set(r.modeCat, md);
  }

  return {
    games: rows.length,
    wins,
    losses,
    winrate: rows.length ? wins / rows.length : 0,
    avgKda,
    streak,
    bestStreak,
    mvps,
    currentRating: player?.rating ?? null,
    ratingDeltaPeriod,
    curve,
    byChampion: [...champMap.values()].sort((a, b) => b.games - a.games || b.winrate - a.winrate).slice(0, 8),
    byRole: [...roleMap.entries()]
      .map(([key, v]) => ({ key, label: key, games: v.games, wins: v.wins, winrate: v.games ? v.wins / v.games : 0 }))
      .sort((a, b) => b.games - a.games),
    byMode: [...modeMap.entries()]
      .map(([key, v]) => ({
        key,
        label: modeLabel(key as Exclude<TrackerModeFilter, 'all'>),
        games: v.games,
        wins: v.wins,
        winrate: v.games ? v.wins / v.games : 0,
      }))
      .sort((a, b) => b.games - a.games),
    session: buildSessionSummary(rows.map((r) => ({ playedAt: r.game.playedAt, won: r.won, delta: r.delta }))),
    recent: rows
      .slice()
      .reverse()
      .slice(0, 15)
      .map((r) => ({
        id: r.game.id,
        playedAt: r.game.playedAt,
        mode: r.game.gameMode,
        championKey: r.championKey,
        role: r.role,
        won: r.won,
        k: r.k,
        d: r.d,
        a: r.a,
        delta: r.delta,
        durationSec: r.game.durationMin ? r.game.durationMin * 60 : undefined,
      })),
    form: rows
      .slice()
      .reverse()
      .slice(0, 10)
      .map((r) => r.won),
  };
}

/** Construye el resumen del Tracker propio desde el historial local cacheado de la cuenta de LoL. */
export function buildLcuTrackerSummary(matches: LcuMatchItem[], opts: TrackerFilterOptions = {}): TrackerSummary {
  const now = opts.now ?? Date.now();
  const minTime = opts.range === '7d' ? now - 7 * DAY_MS : opts.range === '30d' ? now - 30 * DAY_MS : 0;
  const filtered = matches
    .filter((m) => {
      if (!isRealGame(m) || (minTime > 0 && m.at < minTime)) return false;
      if (opts.mode && opts.mode !== 'all' && classifyTrackerMode(m.mode, m.queueId) !== opts.mode) return false;
      return true;
    })
    .slice()
    .sort((a, b) => a.at - b.at);

  const wins = filtered.filter((m) => m.win).length;
  const losses = filtered.length - wins;
  const totK = filtered.reduce((s, m) => s + (m.k ?? 0), 0);
  const totD = filtered.reduce((s, m) => s + (m.d ?? 0), 0);
  const totA = filtered.reduce((s, m) => s + (m.a ?? 0), 0);
  const avgKda = filtered.length ? Number(((totK + totA) / Math.max(1, totD)).toFixed(2)) : null;
  const { streak, bestStreak } = computeStreakFromOrdered(filtered.map((m) => m.win));

  // Para la cuenta de LoL la curva muestra balance neto acumulado (V = +1, D = -1).
  let net = 0;
  const curve: TrackerEloPoint[] = filtered.map((m, idx) => {
    const delta = m.win ? 1 : -1;
    net += delta;
    return {
      idx,
      t: m.at,
      rating: net,
      delta,
      won: m.win,
      label: new Date(m.at).toLocaleDateString('es', { day: 'numeric', month: 'short' }),
    };
  });

  const champMap = new Map<string, TrackerChampionStat>();
  const modeMap = new Map<string, { games: number; wins: number }>();

  for (const m of filtered) {
    const ck = String(m.championKey || '');
    if (ck) {
      const c = champMap.get(ck) ?? { key: ck, games: 0, wins: 0, losses: 0, winrate: 0, k: 0, d: 0, a: 0, kda: 0, mvps: 0 };
      c.games++;
      if (m.win) c.wins++;
      else c.losses++;
      c.k += m.k ?? 0;
      c.d += m.d ?? 0;
      c.a += m.a ?? 0;
      c.winrate = c.wins / c.games;
      c.kda = Number(((c.k + c.a) / Math.max(1, c.d)).toFixed(2));
      champMap.set(ck, c);
    }
    const cat = classifyTrackerMode(m.mode, m.queueId);
    const md = modeMap.get(cat) ?? { games: 0, wins: 0 };
    md.games++;
    if (m.win) md.wins++;
    modeMap.set(cat, md);
  }

  return {
    games: filtered.length,
    wins,
    losses,
    winrate: filtered.length ? wins / filtered.length : 0,
    avgKda,
    streak,
    bestStreak,
    mvps: 0,
    currentRating: null,
    ratingDeltaPeriod: net,
    curve,
    byChampion: [...champMap.values()].sort((a, b) => b.games - a.games || b.winrate - a.winrate).slice(0, 8),
    byRole: [],
    byMode: [...modeMap.entries()]
      .map(([key, v]) => ({
        key,
        label: modeLabel(key as Exclude<TrackerModeFilter, 'all'>),
        games: v.games,
        wins: v.wins,
        winrate: v.games ? v.wins / v.games : 0,
      }))
      .sort((a, b) => b.games - a.games),
    session: buildSessionSummary(filtered.map((m) => ({ playedAt: m.at, won: m.win, delta: 0 }))),
    recent: filtered
      .slice()
      .reverse()
      .slice(0, 15)
      .map((m) => ({
        id: m.id,
        playedAt: m.at,
        mode: m.mode,
        championKey: String(m.championKey || ''),
        role: '',
        won: m.win,
        k: m.k ?? 0,
        d: m.d ?? 0,
        a: m.a ?? 0,
        durationSec: m.durationSec,
        cs: m.cs,
      })),
    form: filtered
      .slice()
      .reverse()
      .slice(0, 10)
      .map((m) => m.win),
  };
}
