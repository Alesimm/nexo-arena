import { cryptoRng, shuffle, type Rng } from './rng';

export interface GenPlayer {
  id: string;
  rating: number;
  /** Roles habituales en orden de preferencia. */
  roles: string[];
}

export interface GenTeam {
  playerIds: string[];
  roles: Record<string, string>;
  total: number;
}

export interface GenOptions {
  teamCount: number;
  teamSize: number;
  balance: 'random' | 'balanced';
  /** Roles en juego. Vacío = no se sortean roles. */
  roleSet: string[];
  roleMode: 'none' | 'random' | 'preference';
  rng?: Rng;
}

export interface GenResult {
  teams: GenTeam[];
  /** Jugadores que se quedan fuera cuando sobran. */
  bench: string[];
  /** Diferencia entre el equipo con más y con menos puntuación total. */
  spread: number;
}

const sum = (ps: GenPlayer[]) => ps.reduce((s, p) => s + p.rating, 0);

/** Cuánto encaja un rol con las preferencias del jugador (0 = no lo juega). */
export function prefScore(roles: string[], role: string): number {
  const i = roles.indexOf(role);
  if (i < 0) return 0;
  return i === 0 ? 3 : i === 1 ? 2 : 1;
}

/**
 * Sortea roles dentro de un equipo.
 * - random: reparto totalmente al azar.
 * - preference: maximiza las preferencias del equipo y desempata al azar.
 * Si hay más jugadores que roles, los que sobran quedan sin rol (libres).
 */
export function assignRoles(
  team: GenPlayer[],
  roleSet: string[],
  mode: GenOptions['roleMode'],
  rng: Rng = cryptoRng,
): { roles: Record<string, string>; score: number } {
  const roles = roleSet.slice(0, team.length);
  if (mode === 'none' || roles.length === 0) return { roles: {}, score: 0 };

  const order = shuffle(team, rng);
  if (mode === 'random' || team.length > 7) {
    const out: Record<string, string> = {};
    let score = 0;
    roles.forEach((r, i) => {
      out[order[i].id] = r;
      score += prefScore(order[i].roles, r);
    });
    return { roles: out, score };
  }

  // Búsqueda exhaustiva (como mucho 5! combinaciones en 5v5).
  let best: number[] = [];
  let bestScore = -1;
  const used = new Array(order.length).fill(false);
  const current: number[] = [];
  const walk = (ri: number, score: number) => {
    if (ri === roles.length) {
      if (score > bestScore) {
        bestScore = score;
        best = current.slice();
      }
      return;
    }
    for (let pi = 0; pi < order.length; pi++) {
      if (used[pi]) continue;
      used[pi] = true;
      current.push(pi);
      walk(ri + 1, score + prefScore(order[pi].roles, roles[ri]));
      current.pop();
      used[pi] = false;
    }
  };
  walk(0, 0);
  const out: Record<string, string> = {};
  best.forEach((pi, ri) => (out[order[pi].id] = roles[ri]));
  return { roles: out, score: bestScore };
}

function combinations(n: number, k: number): number {
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return Math.round(c);
}

/** Dos equipos: se evalúan todos los repartos posibles y se sortea entre los más parejos. */
function exactTwo(players: GenPlayer[], size: number, roleSet: string[], preferRoles: boolean, rng: Rng): GenPlayer[][] {
  const n = players.length;
  const total = sum(players);
  const splits: { mask: number; diff: number }[] = [];
  const idx: number[] = [0]; // el primer jugador siempre va en A: evita repartos espejo
  const walk = (start: number) => {
    if (idx.length === size) {
      let mask = 0;
      let a = 0;
      for (const i of idx) {
        mask |= 1 << i;
        a += players[i].rating;
      }
      splits.push({ mask, diff: Math.abs(total - 2 * a) });
      return;
    }
    for (let i = start; i < n; i++) {
      idx.push(i);
      walk(i + 1);
      idx.pop();
    }
  };
  walk(1);

  const best = Math.min(...splits.map((s) => s.diff));
  const tolerance = 8 * size; // margen para que cada sorteo no repita siempre el mismo reparto
  let candidates = splits.filter((s) => s.diff <= best + tolerance);
  const build = (mask: number) => [players.filter((_, i) => mask & (1 << i)), players.filter((_, i) => !(mask & (1 << i)))];

  if (preferRoles && roleSet.length && candidates.length > 1) {
    const scored = candidates.map((c) => {
      const [a, b] = build(c.mask);
      return { c, score: assignRoles(a, roleSet, 'preference', rng).score + assignRoles(b, roleSet, 'preference', rng).score };
    });
    const top = Math.max(...scored.map((s) => s.score));
    candidates = scored.filter((s) => s.score === top).map((s) => s.c);
  }
  const chosen = candidates[Math.floor(rng() * candidates.length)];
  const [a, b] = build(chosen.mask);
  return rng() < 0.5 ? [a, b] : [b, a];
}

/** Más de dos equipos: reparto en serpiente + intercambios que reducen la diferencia. */
function heuristic(players: GenPlayer[], teamCount: number, rng: Rng): GenPlayer[][] {
  const jitter = new Map(players.map((p) => [p.id, p.rating + (rng() - 0.5) * 30]));
  const sorted = players.slice().sort((x, y) => jitter.get(y.id)! - jitter.get(x.id)!);
  const teams: GenPlayer[][] = Array.from({ length: teamCount }, () => []);
  sorted.forEach((p, i) => {
    const round = Math.floor(i / teamCount);
    const pos = i % teamCount;
    teams[round % 2 === 0 ? pos : teamCount - 1 - pos].push(p);
  });

  for (let iter = 0; iter < 200; iter++) {
    const totals = teams.map(sum);
    const hi = totals.indexOf(Math.max(...totals));
    const lo = totals.indexOf(Math.min(...totals));
    const gap = totals[hi] - totals[lo];
    if (hi === lo || gap === 0) break;
    let bestGain = 0;
    let swap: [number, number] | null = null;
    teams[hi].forEach((p, i) =>
      teams[lo].forEach((q, j) => {
        const d = p.rating - q.rating;
        if (d <= 0) return;
        const gain = gap - Math.abs(gap - 2 * d);
        if (gain > bestGain) {
          bestGain = gain;
          swap = [i, j];
        }
      }),
    );
    if (!swap) break;
    const [i, j] = swap as [number, number];
    [teams[hi][i], teams[lo][j]] = [teams[lo][j], teams[hi][i]];
  }
  return shuffle(teams, rng);
}

/** Ordena a los jugadores por carril (TOP arriba, SUPPORT abajo) para que los equipos se lean enfrentados. */
export function sortByRole(playerIds: string[], roles: Record<string, string>, roleSet: string[]): string[] {
  const rank = (id: string) => {
    const i = roleSet.indexOf(roles[id]);
    return i < 0 ? roleSet.length : i;
  };
  return playerIds.slice().sort((a, b) => rank(a) - rank(b));
}

export function generateTeams(players: GenPlayer[], o: GenOptions): GenResult {
  const rng = o.rng ?? cryptoRng;
  const need = o.teamCount * o.teamSize;
  if (o.teamCount < 2) throw new Error('Se necesitan al menos 2 equipos.');
  if (players.length < need) {
    throw new Error(`Faltan jugadores: hacen falta ${need} y hay ${players.length} seleccionados.`);
  }
  const pool = shuffle(players, rng);
  const chosen = pool.slice(0, need);
  const bench = pool.slice(need).map((p) => p.id);

  let groups: GenPlayer[][];
  if (o.balance === 'random') {
    groups = Array.from({ length: o.teamCount }, (_, t) => chosen.slice(t * o.teamSize, (t + 1) * o.teamSize));
  } else if (o.teamCount === 2 && chosen.length <= 30 && combinations(chosen.length, o.teamSize) <= 40000) {
    groups = exactTwo(chosen, o.teamSize, o.roleSet, o.roleMode === 'preference', rng);
  } else {
    groups = heuristic(chosen, o.teamCount, rng);
  }

  const teams = groups.map((g) => {
    const roles = assignRoles(g, o.roleSet, o.roleMode, rng).roles;
    return { playerIds: sortByRole(g.map((p) => p.id), roles, o.roleSet), roles, total: sum(g) };
  });
  const totals = teams.map((t) => t.total);
  return { teams, bench, spread: Math.max(...totals) - Math.min(...totals) };
}
