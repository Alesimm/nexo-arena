import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/rng';
import { assignRoles, generateTeams, type GenPlayer } from '../src/core/teams';
import {
  computeStandings,
  createBracket,
  createDoubleElim,
  createRoundRobin,
  createSingleElim,
  resolveBracket,
  sanitizeMatches,
  seedOrder,
  tournamentChampion,
} from '../src/core/bracket';
import { computeStats, eloDelta, gameRatingDelta, headToHead, suggestMvp } from '../src/core/stats';
import { getState, recordGame, resetAll, savePlayer, updateGame } from '../src/store/store';
import type { GameRecord, Player, Team, TMatch, TournamentFormat } from '../src/core/types';

const ROLES5 = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'];
const mkPlayers = (n: number, rng = mulberry32(7)): GenPlayer[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, rating: 700 + Math.round(rng() * 600), roles: [ROLES5[i % 5], ROLES5[(i + 2) % 5]] }));

describe('generador de equipos', () => {
  it.each([1, 2, 3, 4, 5])('reparte %iv%i sin repetir ni perder jugadores', (size) => {
    const players = mkPlayers(size * 2 + 1);
    const r = generateTeams(players, { teamCount: 2, teamSize: size, balance: 'balanced', roleSet: ROLES5.slice(0, size), roleMode: 'preference', rng: mulberry32(1) });
    const all = [...r.teams.flatMap((t) => t.playerIds), ...r.bench];
    expect(new Set(all).size).toBe(players.length);
    expect(r.teams.every((t) => t.playerIds.length === size)).toBe(true);
    expect(r.bench).toHaveLength(1);
    for (const t of r.teams) expect(Object.keys(t.roles)).toHaveLength(size);
  });

  it('el modo equilibrado es al menos tan parejo como el azar y casi óptimo', () => {
    let balanced = 0;
    let random = 0;
    for (let s = 0; s < 40; s++) {
      const players = mkPlayers(10, mulberry32(s + 100));
      balanced += generateTeams(players, { teamCount: 2, teamSize: 5, balance: 'balanced', roleSet: [], roleMode: 'none', rng: mulberry32(s) }).spread;
      random += generateTeams(players, { teamCount: 2, teamSize: 5, balance: 'random', roleSet: [], roleMode: 'none', rng: mulberry32(s) }).spread;
    }
    expect(balanced / 40).toBeLessThanOrEqual(45); // margen de variedad: 8 puntos por jugador
    expect(balanced).toBeLessThan(random / 3);
  });

  it('varía el reparto entre sorteos aunque sea equilibrado', () => {
    const players = mkPlayers(10, mulberry32(3));
    const seen = new Set<string>();
    for (let s = 0; s < 30; s++) {
      const r = generateTeams(players, { teamCount: 2, teamSize: 5, balance: 'balanced', roleSet: [], roleMode: 'none', rng: mulberry32(s) });
      seen.add(r.teams.map((t) => t.playerIds.slice().sort().join(',')).sort().join(' | '));
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('equilibra varios equipos (torneo de 4 equipos de 3)', () => {
    const players = mkPlayers(12, mulberry32(9));
    const r = generateTeams(players, { teamCount: 4, teamSize: 3, balance: 'balanced', roleSet: ['TOP', 'JUNGLE', 'MID'], roleMode: 'random', rng: mulberry32(2) });
    const rand = generateTeams(players, { teamCount: 4, teamSize: 3, balance: 'random', roleSet: [], roleMode: 'none', rng: mulberry32(2) });
    expect(r.teams).toHaveLength(4);
    expect(r.spread).toBeLessThanOrEqual(rand.spread);
    expect(r.spread).toBeLessThan(200);
  });

  it('avisa si faltan jugadores', () => {
    expect(() => generateTeams(mkPlayers(9), { teamCount: 2, teamSize: 5, balance: 'random', roleSet: [], roleMode: 'none' })).toThrow(/Faltan jugadores/);
  });

  it('el sorteo por preferencia da a cada uno su rol principal cuando es posible', () => {
    const team: GenPlayer[] = ROLES5.map((r, i) => ({ id: `p${i}`, rating: 1000, roles: [r] }));
    for (let s = 0; s < 10; s++) {
      const { roles, score } = assignRoles(team, ROLES5, 'preference', mulberry32(s));
      team.forEach((p) => expect(roles[p.id]).toBe(p.roles[0]));
      expect(score).toBe(15);
    }
  });

  it('con menos roles que jugadores deja a los sobrantes libres', () => {
    const team: GenPlayer[] = mkPlayers(4);
    const { roles } = assignRoles(team, ['ADC', 'SUPPORT'], 'random', mulberry32(1));
    expect(Object.values(roles).sort()).toEqual(['ADC', 'SUPPORT']);
  });
});

const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`);
const teamsOf = (n: number): Team[] => ids(n).map((id) => ({ id, name: id, hue: 0, playerIds: [], roles: {} }));

/** Juega el torneo entero con resultados al azar y devuelve los enfrentamientos finales. */
function playOut(matches: TMatch[], rng: () => number): TMatch[] {
  for (let guard = 0; guard < 2000; guard++) {
    const states = resolveBracket(matches);
    const next = matches.find((m) => states[m.id].playable);
    if (!next) return matches;
    const st = states[next.id];
    const winner = (rng() < 0.5 ? st.a : st.b) as string;
    matches = matches.map((m) => (m.id === next.id ? { ...m, wins: [...m.wins, winner] } : m));
  }
  throw new Error('el torneo no termina');
}

describe('brackets', () => {
  it('ordena las cabezas de serie', () => {
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('eliminación directa de 8: 7 enfrentamientos y avance visual del ganador', () => {
    let m = createSingleElim(ids(8), { bestOf: 1, finalBestOf: 3 });
    expect(m).toHaveLength(7);
    expect(m.find((x) => x.id === 'W3-0')!.bestOf).toBe(3);
    m = m.map((x) => (x.id === 'W1-0' ? { ...x, wins: ['t8'] } : x));
    const st = resolveBracket(m);
    expect(st['W1-0'].winner).toBe('t8');
    expect(st['W2-0'].a).toBe('t8');
    expect(st['W2-0'].b).toBeNull();
  });

  it('con 5 equipos los mejores cabezas de serie pasan por BYE', () => {
    const st = resolveBracket(createSingleElim(ids(5), { bestOf: 1, finalBestOf: 1 }));
    expect(st['W1-0'].walkover).toBe(true);
    expect(st['W1-0'].winner).toBe('t1');
    expect(st['W1-1'].playable).toBe(true); // t4 vs t5
    expect(st['W2-1'].playable).toBe(true); // t2 vs t3: ambos pasaron por BYE
    expect(Object.values(st).filter((s) => s.playable)).toHaveLength(2);
  });

  it('las series BO3 y BO5 se deciden al llegar a 2 y 3 victorias', () => {
    let m = createSingleElim(ids(2), { bestOf: 1, finalBestOf: 5 });
    m = [{ ...m[0], wins: ['t1', 't2', 't1'] }];
    expect(resolveBracket(m)['W1-0'].decided).toBe(false);
    m = [{ ...m[0], wins: ['t1', 't2', 't1', 't1', 't2'] }];
    const st = resolveBracket(m)['W1-0'];
    expect([st.scoreA, st.scoreB, st.winner]).toEqual([3, 1, 't1']); // la 5.ª partida sobra y no cuenta
  });

  it.each([3, 4, 5, 6, 7, 8, 9, 12, 16])('doble eliminación con %i equipos: termina y nadie pierde más de 2 series', (n) => {
    for (let seed = 0; seed < 15; seed++) {
      const matches = playOut(createDoubleElim(ids(n), { bestOf: 1, finalBestOf: 1 }), mulberry32(seed * 31 + n));
      const st = resolveBracket(matches);
      expect(st['GF'].decided).toBe(true);
      const losses = new Map<string, number>();
      for (const s of Object.values(st)) if (s.decided && !s.walkover && typeof s.loser === 'string') losses.set(s.loser, (losses.get(s.loser) ?? 0) + 1);
      const champ = st['GF'].winner as string;
      for (const id of ids(n)) {
        if (id === champ) expect(losses.get(id) ?? 0).toBeLessThanOrEqual(1);
        else expect(losses.get(id)).toBe(id === st['GF'].loser && (losses.get(id) ?? 0) === 1 ? 1 : 2);
      }
      const rows = computeStandings({ format: 'double', matches, teams: teamsOf(n) });
      expect(rows[0].teamId).toBe(champ);
      expect(rows[0].place).toBe(1);
      expect(rows[1].place).toBe(2);
      expect(rows.every((r) => r.place !== null)).toBe(true);
    }
  });

  it.each([2, 3, 4, 5, 6, 7, 8, 11, 16])('eliminación directa con %i equipos: campeón y puestos', (n) => {
    for (let seed = 0; seed < 10; seed++) {
      const matches = playOut(createSingleElim(ids(n), { bestOf: 3, finalBestOf: 5, thirdPlace: true }), mulberry32(seed + n * 7));
      const t = { format: 'single' as TournamentFormat, matches, teams: teamsOf(n) };
      const champ = tournamentChampion(t);
      expect(champ).not.toBeNull();
      const rows = computeStandings(t);
      expect(rows[0].teamId).toBe(champ);
      expect(rows.map((r) => r.place).slice(0, Math.min(n, 4))).toEqual([1, 2, 3, 4].slice(0, Math.min(n, 4)));
    }
  });

  it('liga: todos contra todos una vez, o ida y vuelta', () => {
    for (const n of [3, 4, 5, 6]) {
      const single = createRoundRobin(ids(n), { bestOf: 1, finalBestOf: 1 });
      expect(single).toHaveLength((n * (n - 1)) / 2);
      const pairs = new Set(single.map((m) => [(m.a as { id: string }).id, (m.b as { id: string }).id].sort().join('-')));
      expect(pairs.size).toBe(single.length);
      expect(createRoundRobin(ids(n), { bestOf: 1, finalBestOf: 1, doubleRound: true })).toHaveLength(n * (n - 1));
      expect(new Set(single.map((m) => m.id)).size).toBe(single.length);
    }
    const done = playOut(createRoundRobin(ids(4), { bestOf: 3, finalBestOf: 3 }), mulberry32(5));
    const rows = computeStandings({ format: 'roundrobin', matches: done, teams: teamsOf(4) });
    expect(rows.map((r) => r.place)).toEqual([1, 2, 3, 4]);
    expect(rows.reduce((s, r) => s + r.won, 0)).toBe(6);
    expect(rows[0].won).toBeGreaterThanOrEqual(rows[3].won);
  });

  it('corregir un resultado anterior invalida lo jugado después', () => {
    let m = createBracket('single', ids(4), { bestOf: 1, finalBestOf: 1 });
    const set = (id: string, wins: string[], gameIds: string[]) => (m = m.map((x) => (x.id === id ? { ...x, wins, gameIds } : x)));
    set('W1-0', ['t1'], ['g1']);
    set('W1-1', ['t2'], ['g2']);
    set('W2-0', ['t1'], ['g3']);
    expect(sanitizeMatches(m).orphanGameIds).toEqual([]);
    set('W1-0', ['t4'], ['g4']); // ahora la final es t4 vs t2: el resultado t1 ya no vale
    const clean = sanitizeMatches(m);
    expect(clean.orphanGameIds).toEqual(['g3']);
    expect(resolveBracket(clean.matches)['W2-0'].playable).toBe(true);
  });
});

describe('puntuación y estadísticas', () => {
  it('Elo: ganar al favorito da más que ganar al débil y suma cero', () => {
    expect(eloDelta(1000, 1000, true)).toBe(16);
    expect(eloDelta(900, 1100, true)).toBeGreaterThan(eloDelta(1100, 900, true));
    expect(eloDelta(1000, 1200, false)).toBeLessThan(0);
  });

  it('acumula victorias, rachas, roles, campeones e historial de puntuación', () => {
    const mkP = (id: string): Player => ({ id, username: id, nickname: id, riotId: '', region: 'LAS', avatar: { kind: 'emblem', hue: 0 }, favoriteChampions: [], roles: [], skill: 5, rating: 1000, createdAt: 0 });
    const players = ['a', 'b', 'c', 'd'].map(mkP);
    const ratings = new Map(players.map((p) => [p.id, p.rating]));
    const games: GameRecord[] = [];
    const play = (winner: 0 | 1, t: number) => {
      const g: GameRecord = {
        id: `g${t}`,
        playedAt: t,
        teamSize: 2,
        gameMode: 'x',
        sides: [
          { name: 'Azul', players: [{ playerId: 'a', role: 'ADC', championId: 'Jinx', k: 5, d: 1, a: 3 }, { playerId: 'b', role: 'SUPPORT' }] },
          { name: 'Rojo', players: [{ playerId: 'c' }, { playerId: 'd' }] },
        ],
        winner,
        mvpId: winner === 0 ? 'a' : 'c',
        source: 'manual',
        ratingDelta: {},
      };
      g.ratingDelta = gameRatingDelta(g, ratings);
      for (const [id, d] of Object.entries(g.ratingDelta)) ratings.set(id, ratings.get(id)! + d);
      games.push(g);
    };
    play(0, 1);
    play(0, 2);
    play(1, 3);
    players.forEach((p) => (p.rating = ratings.get(p.id)!));
    const stats = computeStats(games, players);
    const a = stats.get('a')!;
    expect([a.games, a.wins, a.losses, a.streak, a.bestStreak, a.mvps]).toEqual([3, 2, 1, -1, 2, 2]);
    expect(a.byRole.ADC).toEqual({ games: 3, wins: 2 });
    expect(a.byChampion.Jinx.games).toBe(3);
    expect(a.kda).toBeCloseTo((15 + 9) / 3);
    expect(a.form).toEqual([false, true, true]);
    expect(a.ratingHistory[0].rating).toBe(1000);
    expect(a.ratingHistory.at(-1)!.rating).toBe(ratings.get('a'));
    expect([...ratings.values()].reduce((s, r) => s + r, 0)).toBe(4000);
    expect(headToHead(games, 'a', 'b').together).toEqual({ games: 3, wins: 2 });
    expect(headToHead(games, 'a', 'c').versus).toEqual({ games: 3, wins: 2 });
  });

  it('sugiere MVP solo cuando hay estadísticas de KDA y favorece el rendimiento en el equipo ganador', () => {
    const emptySides: GameRecord['sides'] = [
      { name: 'Azul', players: [{ playerId: 'a' }] },
      { name: 'Rojo', players: [{ playerId: 'b' }] },
    ];
    expect(suggestMvp(emptySides, 0)).toBeNull();

    const sides: GameRecord['sides'] = [
      {
        name: 'Azul',
        players: [
          { playerId: 'a', k: 10, d: 2, a: 8, cs: 210, damage: 28000 },
          { playerId: 'b', k: 2, d: 5, a: 10, cs: 40, damage: 7000 },
        ],
      },
      {
        name: 'Rojo',
        players: [
          { playerId: 'c', k: 8, d: 4, a: 3, cs: 190, damage: 22000 },
          { playerId: 'd', k: 1, d: 7, a: 4, cs: 30, damage: 6000 },
        ],
      },
    ];
    expect(suggestMvp(sides, 0)).toBe('a');
  });

  it('updateGame edita una partida, guarda notas y recalcula correctamente los puntos internos', () => {
    resetAll();
    const a = savePlayer({ username: 'A', nickname: 'A', riotId: 'A#LAS', region: 'LAS', avatar: { kind: 'emblem', hue: 10 }, favoriteChampions: [], roles: ['TOP'], skill: 5 });
    const b = savePlayer({ username: 'B', nickname: 'B', riotId: 'B#LAS', region: 'LAS', avatar: { kind: 'emblem', hue: 20 }, favoriteChampions: [], roles: ['TOP'], skill: 5 });
    const sides: GameRecord['sides'] = [
      { name: 'Azul', players: [{ playerId: a, championId: 'Darius', k: 5, d: 1, a: 2 }] },
      { name: 'Rojo', players: [{ playerId: b, championId: 'Garen', k: 1, d: 5, a: 0 }] },
    ];
    const gid = recordGame({ teamSize: 1, gameMode: '1v1', sides, winner: 0, source: 'manual' });
    expect(getState().players.find((p) => p.id === a)!.rating).toBe(1016);
    expect(getState().players.find((p) => p.id === b)!.rating).toBe(984);

    // Corregimos el ganador al lado rojo y añadimos una nota + MVP
    const ok = updateGame(gid, { sides, winner: 1, durationMin: 18, mvpId: b, notes: 'Remontada en el último minuto' });
    expect(ok).toBe(true);
    expect(getState().players.find((p) => p.id === a)!.rating).toBe(984);
    expect(getState().players.find((p) => p.id === b)!.rating).toBe(1016);
    const saved = getState().games.find((g) => g.id === gid)!;
    expect(saved.winner).toBe(1);
    expect(saved.durationMin).toBe(18);
    expect(saved.mvpId).toBe(b);
    expect(saved.notes).toBe('Remontada en el último minuto');
    expect(updateGame('inexistente', { sides, winner: 0 })).toBe(false);
    resetAll();
  });
});
