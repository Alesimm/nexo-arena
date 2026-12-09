import type { Slot, TMatch, Tournament, TournamentFormat } from './types';

/**
 * Motor de brackets.
 *
 * El bracket es un grafo: cada hueco (Slot) es un equipo fijo, un BYE, o "el ganador/perdedor
 * de tal enfrentamiento". El estado (quién juega, marcador, quién avanza) se DERIVA siempre de
 * los resultados guardados, así que corregir un resultado nunca deja el cuadro inconsistente.
 */

export type Res = string | 'BYE' | null;

export interface MatchState {
  a: Res;
  b: Res;
  scoreA: number;
  scoreB: number;
  winner: Res;
  loser: Res;
  /** Ya tiene ganador (jugado o por BYE). */
  decided: boolean;
  /** Ambos equipos conocidos y serie sin terminar. */
  playable: boolean;
  /** Se resolvió sin jugar porque un lado era BYE. */
  walkover: boolean;
}

const team = (id: string): Slot => ({ t: 'team', id });
const BYE: Slot = { t: 'bye' };
const W = (m: string): Slot => ({ t: 'w', m });
const L = (m: string): Slot => ({ t: 'l', m });

const match = (id: string, bracket: TMatch['bracket'], round: number, index: number, a: Slot, b: Slot, bestOf: number): TMatch => ({
  id,
  bracket,
  round,
  index,
  a,
  b,
  bestOf,
  wins: [],
  gameIds: [],
});

export const nextPow2 = (n: number) => {
  let s = 1;
  while (s < n) s *= 2;
  return s;
};

/** Orden de cabezas de serie: 1 vs último, y los mejores no se cruzan hasta el final. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

export interface BracketOptions {
  bestOf: number;
  finalBestOf: number;
  thirdPlace?: boolean;
  doubleRound?: boolean;
}

export function createSingleElim(teamIds: string[], o: BracketOptions): TMatch[] {
  if (teamIds.length < 2) throw new Error('Se necesitan al menos 2 equipos.');
  const size = nextPow2(teamIds.length);
  const rounds = Math.log2(size);
  const order = seedOrder(size);
  const seed = (s: number): Slot => (s <= teamIds.length ? team(teamIds[s - 1]) : BYE);
  const out: TMatch[] = [];
  for (let r = 1; r <= rounds; r++) {
    const count = size / 2 ** r;
    for (let i = 0; i < count; i++) {
      const a = r === 1 ? seed(order[2 * i]) : W(`W${r - 1}-${2 * i}`);
      const b = r === 1 ? seed(order[2 * i + 1]) : W(`W${r - 1}-${2 * i + 1}`);
      out.push(match(`W${r}-${i}`, 'W', r, i, a, b, r === rounds ? o.finalBestOf : o.bestOf));
    }
  }
  if (o.thirdPlace && rounds >= 2) {
    out.push(match('3P', '3P', rounds, 0, L(`W${rounds - 1}-0`), L(`W${rounds - 1}-1`), o.bestOf));
  }
  return out;
}

export function createDoubleElim(teamIds: string[], o: BracketOptions): TMatch[] {
  if (teamIds.length < 3) throw new Error('La doble eliminación necesita al menos 3 equipos.');
  const size = nextPow2(teamIds.length);
  const k = Math.log2(size);
  const out = createSingleElim(teamIds, { bestOf: o.bestOf, finalBestOf: o.bestOf });
  // Llave inferior: alterna rondas "menores" (solo supervivientes) y "mayores" (entran los que caen de arriba).
  for (let j = 1; j <= k - 1; j++) {
    const count = size / 2 ** (j + 1);
    const minor = 2 * j - 1;
    const major = 2 * j;
    for (let i = 0; i < count; i++) {
      const a = j === 1 ? L(`W1-${2 * i}`) : W(`L${minor - 1}-${2 * i}`);
      const b = j === 1 ? L(`W1-${2 * i + 1}`) : W(`L${minor - 1}-${2 * i + 1}`);
      out.push(match(`L${minor}-${i}`, 'L', minor, i, a, b, o.bestOf));
    }
    for (let i = 0; i < count; i++) {
      // Se invierte el orden en rondas alternas para retrasar los reencuentros.
      const from = j % 2 === 1 ? count - 1 - i : i;
      out.push(match(`L${major}-${i}`, 'L', major, i, W(`L${minor}-${i}`), L(`W${j + 1}-${from}`), o.bestOf));
    }
  }
  out.push(match('GF', 'GF', 1, 0, W(`W${k}-0`), W(`L${2 * (k - 1)}-0`), o.finalBestOf));
  return out;
}

export function createRoundRobin(teamIds: string[], o: BracketOptions): TMatch[] {
  if (teamIds.length < 2) throw new Error('Se necesitan al menos 2 equipos.');
  const ring: (string | null)[] = teamIds.slice();
  if (ring.length % 2 === 1) ring.push(null);
  const n = ring.length;
  const out: TMatch[] = [];
  const legs = o.doubleRound ? 2 : 1;
  for (let leg = 0; leg < legs; leg++) {
    const rot = ring.slice();
    for (let r = 0; r < n - 1; r++) {
      let idx = 0;
      for (let i = 0; i < n / 2; i++) {
        const x = rot[i];
        const y = rot[n - 1 - i];
        if (x && y) {
          const round = leg * (n - 1) + r + 1;
          // Se alterna el lado para repartir azul/rojo; la vuelta invierte la ida.
          const flip = (r + i + leg) % 2 === 1;
          out.push(match(`RR${round}-${idx}`, 'RR', round, idx, team(flip ? y : x), team(flip ? x : y), o.bestOf));
          idx++;
        }
      }
      rot.splice(1, 0, rot.pop()!);
    }
  }
  return out;
}

export function createBracket(format: TournamentFormat, teamIds: string[], o: BracketOptions): TMatch[] {
  if (format === 'double') return createDoubleElim(teamIds, o);
  if (format === 'roundrobin') return createRoundRobin(teamIds, o);
  return createSingleElim(teamIds, o);
}

export const winsNeeded = (bestOf: number) => Math.floor(bestOf / 2) + 1;

export function resolveBracket(matches: TMatch[]): Record<string, MatchState> {
  const byId = new Map(matches.map((m) => [m.id, m]));
  const memo: Record<string, MatchState> = {};

  const slot = (s: Slot): Res => {
    if (s.t === 'team') return s.id;
    if (s.t === 'bye') return 'BYE';
    const src = byId.get(s.m);
    if (!src) return 'BYE';
    const st = state(src);
    return s.t === 'w' ? st.winner : st.loser;
  };

  const state = (m: TMatch): MatchState => {
    if (memo[m.id]) return memo[m.id];
    const a = slot(m.a);
    const b = slot(m.b);
    const st: MatchState = { a, b, scoreA: 0, scoreB: 0, winner: null, loser: null, decided: false, playable: false, walkover: false };
    if (a === null || b === null) {
      // Falta por conocer un lado.
    } else if (a === 'BYE' || b === 'BYE') {
      st.winner = a === 'BYE' ? b : a;
      st.loser = 'BYE';
      st.decided = true;
      st.walkover = true;
    } else {
      const need = winsNeeded(m.bestOf);
      for (const w of m.wins) {
        if (st.scoreA >= need || st.scoreB >= need) break;
        if (w === a) st.scoreA++;
        else if (w === b) st.scoreB++;
      }
      if (st.scoreA >= need || st.scoreB >= need) {
        st.winner = st.scoreA > st.scoreB ? a : b;
        st.loser = st.scoreA > st.scoreB ? b : a;
        st.decided = true;
      } else {
        st.playable = true;
      }
    }
    memo[m.id] = st;
    return st;
  };

  matches.forEach(state);
  return memo;
}

/**
 * Limpia resultados que dejaron de ser válidos (p. ej. tras corregir una ronda anterior cambian
 * los participantes de las siguientes). Devuelve también las partidas huérfanas para borrarlas.
 */
export function sanitizeMatches(matches: TMatch[]): { matches: TMatch[]; orphanGameIds: string[] } {
  const orphanGameIds: string[] = [];
  let current = matches;
  // Una pasada por enfrentamiento basta: los cambios solo se propagan hacia delante.
  for (let i = 0; i < matches.length; i++) {
    const states = resolveBracket(current);
    const m = current[i];
    const st = states[m.id];
    const wins: string[] = [];
    const gameIds: string[] = [];
    const need = winsNeeded(m.bestOf);
    let sa = 0;
    let sb = 0;
    m.wins.forEach((w, gi) => {
      const valid = st.a !== null && st.b !== null && st.a !== 'BYE' && st.b !== 'BYE' && (w === st.a || w === st.b) && sa < need && sb < need;
      if (valid) {
        wins.push(w);
        if (m.gameIds[gi]) gameIds.push(m.gameIds[gi]);
        if (w === st.a) sa++;
        else sb++;
      } else if (m.gameIds[gi]) {
        orphanGameIds.push(m.gameIds[gi]);
      }
    });
    if (wins.length !== m.wins.length) {
      current = current.map((x) => (x.id === m.id ? { ...x, wins, gameIds } : x));
    }
  }
  return { matches: current, orphanGameIds };
}

export interface StandingRow {
  teamId: string;
  played: number;
  won: number;
  lost: number;
  gamesWon: number;
  gamesLost: number;
  /** Puesto final si ya está decidido (1 = campeón). */
  place: number | null;
  alive: boolean;
}

/** Enfrentamiento que decide el título, según el formato. */
export function finalMatchId(t: Pick<Tournament, 'format' | 'matches'>): string | null {
  if (t.format === 'double') return 'GF';
  if (t.format === 'single') {
    const w = t.matches.filter((m) => m.bracket === 'W');
    return w.length ? w.reduce((x, y) => (y.round > x.round ? y : x)).id : null;
  }
  return null;
}

export function computeStandings(t: Pick<Tournament, 'format' | 'matches' | 'teams'>): StandingRow[] {
  const states = resolveBracket(t.matches);
  const rows = new Map<string, StandingRow & { stage: number }>(
    t.teams.map((tm) => [tm.id, { teamId: tm.id, played: 0, won: 0, lost: 0, gamesWon: 0, gamesLost: 0, place: null, alive: true, stage: 0 }]),
  );
  const real = (r: Res): r is string => r !== null && r !== 'BYE';

  for (const m of t.matches) {
    const st = states[m.id];
    if (!real(st.a) || !real(st.b)) continue;
    const ra = rows.get(st.a);
    const rb = rows.get(st.b);
    if (!ra || !rb) continue;
    ra.gamesWon += st.scoreA;
    ra.gamesLost += st.scoreB;
    rb.gamesWon += st.scoreB;
    rb.gamesLost += st.scoreA;
    if (st.decided) {
      ra.played++;
      rb.played++;
      const [w, l] = st.winner === st.a ? [ra, rb] : [rb, ra];
      w.won++;
      l.lost++;
    }
  }

  const allDecided = t.matches.every((m) => states[m.id].decided || states[m.id].a === 'BYE' || states[m.id].b === 'BYE');

  if (t.format === 'roundrobin') {
    const h2h = (x: string, y: string) => {
      let d = 0;
      for (const m of t.matches) {
        const st = states[m.id];
        if (!st.decided) continue;
        if ((st.a === x && st.b === y) || (st.a === y && st.b === x)) d += st.winner === x ? 1 : -1;
      }
      return d;
    };
    const sorted = [...rows.values()].sort(
      (x, y) =>
        y.won - x.won ||
        y.gamesWon - y.gamesLost - (x.gamesWon - x.gamesLost) ||
        h2h(y.teamId, x.teamId) ||
        y.gamesWon - x.gamesWon,
    );
    sorted.forEach((r, i) => {
      r.alive = !allDecided;
      r.place = allDecided ? i + 1 : null;
    });
    return sorted;
  }

  // Eliminatorias: cuanto más tarde cae un equipo, mejor puesto.
  const maxW = Math.max(...t.matches.filter((m) => m.bracket === 'W').map((m) => m.round));
  const stageOf = (m: TMatch): number => {
    if (m.bracket === 'GF') return 1000;
    if (m.bracket === '3P') return 0;
    if (t.format === 'double') return m.bracket === 'L' ? m.round : 0;
    return m.round;
  };
  for (const m of t.matches) {
    const st = states[m.id];
    if (!st.decided || !real(st.loser)) continue;
    const eliminates = t.format === 'single' ? m.bracket === 'W' : m.bracket === 'L' || m.bracket === 'GF';
    if (!eliminates) continue;
    const row = rows.get(st.loser);
    if (row) {
      row.alive = false;
      row.stage = stageOf(m);
    }
  }
  const fid = finalMatchId(t as Tournament);
  const final = fid ? states[fid] : null;
  const champion = final?.decided && real(final.winner) ? final.winner : null;
  const third = states['3P'];

  const sorted = [...rows.values()].sort((x, y) => {
    if (x.teamId === champion) return -1;
    if (y.teamId === champion) return 1;
    if (x.alive !== y.alive) return x.alive ? -1 : 1;
    if (x.stage !== y.stage) return y.stage - x.stage;
    if (third?.decided && t.format === 'single' && x.stage === maxW - 1) {
      if (third.winner === x.teamId) return -1;
      if (third.winner === y.teamId) return 1;
    }
    return y.won - x.won || y.gamesWon - y.gamesLost - (x.gamesWon - x.gamesLost);
  });
  if (champion) {
    rows.get(champion)!.alive = false;
    let place = 0;
    sorted.forEach((r, i) => {
      const prev = sorted[i - 1];
      const tied =
        prev && prev.teamId !== champion && !prev.alive && !r.alive && prev.stage === r.stage && !(third?.decided && r.stage === maxW - 1 && t.format === 'single');
      if (!tied) place = i + 1;
      r.place = r.alive ? null : place;
    });
  }
  return sorted;
}

export function tournamentChampion(t: Pick<Tournament, 'format' | 'matches' | 'teams'>): string | null {
  if (t.format === 'roundrobin') {
    const rows = computeStandings(t);
    return rows[0]?.place === 1 ? rows[0].teamId : null;
  }
  const fid = finalMatchId(t as Tournament);
  if (!fid) return null;
  const st = resolveBracket(t.matches)[fid];
  return st?.decided && st.winner && st.winner !== 'BYE' ? st.winner : null;
}

export function matchTitle(m: TMatch, format: TournamentFormat, matches: TMatch[]): string {
  if (m.bracket === 'GF') return 'Gran final';
  if (m.bracket === '3P') return 'Tercer puesto';
  if (m.bracket === 'RR') return `Jornada ${m.round}`;
  if (m.bracket === 'L') return `Llave inferior · Ronda ${m.round}`;
  const maxW = Math.max(...matches.filter((x) => x.bracket === 'W').map((x) => x.round));
  const fromEnd = maxW - m.round;
  const prefix = format === 'double' ? 'Llave superior · ' : '';
  if (fromEnd === 0) return format === 'double' ? 'Final de llave superior' : 'Final';
  if (fromEnd === 1) return `${prefix}Semifinal`;
  if (fromEnd === 2) return `${prefix}Cuartos de final`;
  if (fromEnd === 3) return `${prefix}Octavos de final`;
  return `${prefix}Ronda ${m.round}`;
}
