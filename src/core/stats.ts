import type { GameRecord, Player } from './types';

/** Variación Elo para el equipo A (el B recibe la contraria). Se usa la media de cada equipo. */
export function eloDelta(avgA: number, avgB: number, aWon: boolean, k = 32): number {
  const expected = 1 / (1 + 10 ** ((avgB - avgA) / 400));
  return Math.round(k * ((aWon ? 1 : 0) - expected));
}

export function gameRatingDelta(game: Pick<GameRecord, 'sides' | 'winner'>, ratings: Map<string, number>): Record<string, number> {
  const avg = (i: 0 | 1) => {
    const ps = game.sides[i].players;
    return ps.length ? ps.reduce((s, p) => s + (ratings.get(p.playerId) ?? 1000), 0) / ps.length : 1000;
  };
  const d = eloDelta(avg(0), avg(1), game.winner === 0);
  const out: Record<string, number> = {};
  game.sides[0].players.forEach((p) => (out[p.playerId] = d));
  game.sides[1].players.forEach((p) => (out[p.playerId] = -d));
  return out;
}

export interface Tally {
  games: number;
  wins: number;
}

export interface PlayerStats {
  playerId: string;
  games: number;
  wins: number;
  losses: number;
  winrate: number;
  /** Racha actual: positiva = victorias seguidas, negativa = derrotas. */
  streak: number;
  bestStreak: number;
  kills: number;
  deaths: number;
  assists: number;
  /** Partidas con KDA registrado (para las medias). */
  kdaGames: number;
  kda: number | null;
  mvps: number;
  byRole: Record<string, Tally>;
  byChampion: Record<string, Tally & { k: number; d: number; a: number }>;
  blue: Tally;
  red: Tally;
  /** Últimos resultados, del más reciente al más antiguo. */
  form: boolean[];
  ratingHistory: { t: number; rating: number }[];
}

const empty = (playerId: string): PlayerStats => ({
  playerId,
  games: 0,
  wins: 0,
  losses: 0,
  winrate: 0,
  streak: 0,
  bestStreak: 0,
  kills: 0,
  deaths: 0,
  assists: 0,
  kdaGames: 0,
  kda: null,
  mvps: 0,
  byRole: {},
  byChampion: {},
  blue: { games: 0, wins: 0 },
  red: { games: 0, wins: 0 },
  form: [],
  ratingHistory: [],
});

export function computeStats(games: GameRecord[], players: Player[]): Map<string, PlayerStats> {
  const out = new Map<string, PlayerStats>(players.map((p) => [p.id, empty(p.id)]));
  const ordered = games.slice().sort((a, b) => a.playedAt - b.playedAt);
  // La puntuación actual es el final de la historia: se reconstruye hacia atrás.
  const totalDelta = new Map<string, number>();
  for (const g of ordered) for (const [id, d] of Object.entries(g.ratingDelta)) totalDelta.set(id, (totalDelta.get(id) ?? 0) + d);
  const running = new Map(players.map((p) => [p.id, p.rating - (totalDelta.get(p.id) ?? 0)]));
  for (const p of players) out.get(p.id)!.ratingHistory.push({ t: p.createdAt, rating: running.get(p.id)! });

  for (const g of ordered) {
    g.sides.forEach((side, si) => {
      const won = g.winner === si;
      for (const sp of side.players) {
        const s = out.get(sp.playerId);
        if (!s) continue;
        s.games++;
        if (won) s.wins++;
        else s.losses++;
        s.streak = won ? (s.streak > 0 ? s.streak + 1 : 1) : s.streak < 0 ? s.streak - 1 : -1;
        s.bestStreak = Math.max(s.bestStreak, s.streak);
        s.form.unshift(won);
        const sideTally = si === 0 ? s.blue : s.red;
        sideTally.games++;
        if (won) sideTally.wins++;
        if (sp.role) {
          const r = (s.byRole[sp.role] ??= { games: 0, wins: 0 });
          r.games++;
          if (won) r.wins++;
        }
        const hasKda = sp.k != null || sp.d != null || sp.a != null;
        if (hasKda) {
          s.kills += sp.k ?? 0;
          s.deaths += sp.d ?? 0;
          s.assists += sp.a ?? 0;
          s.kdaGames++;
        }
        if (sp.championId) {
          const c = (s.byChampion[sp.championId] ??= { games: 0, wins: 0, k: 0, d: 0, a: 0 });
          c.games++;
          if (won) c.wins++;
          c.k += sp.k ?? 0;
          c.d += sp.d ?? 0;
          c.a += sp.a ?? 0;
        }
        if (g.mvpId === sp.playerId) s.mvps++;
        const delta = g.ratingDelta[sp.playerId] ?? 0;
        const next = (running.get(sp.playerId) ?? 1000) + delta;
        running.set(sp.playerId, next);
        s.ratingHistory.push({ t: g.playedAt, rating: next });
      }
    });
  }
  for (const s of out.values()) {
    s.winrate = s.games ? s.wins / s.games : 0;
    s.kda = s.kdaGames ? (s.kills + s.assists) / Math.max(1, s.deaths) : null;
  }
  return out;
}

export interface HeadToHead {
  together: Tally;
  /** Partidas enfrentados; `wins` cuenta las que ganó el primer jugador. */
  versus: Tally;
}

export function headToHead(games: GameRecord[], a: string, b: string): HeadToHead {
  const out: HeadToHead = { together: { games: 0, wins: 0 }, versus: { games: 0, wins: 0 } };
  for (const g of games) {
    const sa = g.sides.findIndex((s) => s.players.some((p) => p.playerId === a));
    const sb = g.sides.findIndex((s) => s.players.some((p) => p.playerId === b));
    if (sa < 0 || sb < 0) continue;
    if (sa === sb) {
      out.together.games++;
      if (g.winner === sa) out.together.wins++;
    } else {
      out.versus.games++;
      if (g.winner === sa) out.versus.wins++;
    }
  }
  return out;
}

export interface DuoStat {
  a: string;
  b: string;
  games: number;
  wins: number;
}

/** Parejas que más juegan juntas y cómo les va. */
export function duoStats(games: GameRecord[], minGames = 2): DuoStat[] {
  const map = new Map<string, DuoStat>();
  for (const g of games) {
    g.sides.forEach((side, si) => {
      const ids = side.players.map((p) => p.playerId).sort();
      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) {
          const key = `${ids[i]}|${ids[j]}`;
          const d = map.get(key) ?? { a: ids[i], b: ids[j], games: 0, wins: 0 };
          d.games++;
          if (g.winner === si) d.wins++;
          map.set(key, d);
        }
    });
  }
  return [...map.values()].filter((d) => d.games >= minGames).sort((x, y) => y.wins / y.games - x.wins / x.games || y.games - x.games);
}

/**
 * Sugiere un MVP a partir de las estadísticas registradas en la partida (KDA, CS y daño, con
 * ligero peso al equipo ganador). Devuelve null si ningún jugador tiene KDA cargado.
 */
export function suggestMvp(sides: GameRecord['sides'], winner: 0 | 1 | null): string | null {
  let bestId: string | null = null;
  let bestScore = -Infinity;
  let hasStats = false;
  sides.forEach((side, si) => {
    const winBonus = winner === si ? 2.5 : 0;
    for (const sp of side.players) {
      if (sp.k == null && sp.d == null && sp.a == null) continue;
      hasStats = true;
      const k = sp.k ?? 0;
      const d = sp.d ?? 0;
      const a = sp.a ?? 0;
      const score = k * 3 + a * 1.5 - d * 1.2 + (sp.cs ?? 0) / 100 + (sp.damage ?? 0) / 10000 + winBonus;
      if (score > bestScore) {
        bestScore = score;
        bestId = sp.playerId;
      }
    }
  });
  return hasStats ? bestId : null;
}
