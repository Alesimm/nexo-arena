import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LcuMatchDetail, LcuMatchDetailPlayer, LcuMatchItem } from '../src/bridge/client';
import { placeLabel, placePlayers } from '../src/core/matchScore';
import { clearFriends, loadFriends, lpChanges, recentMates, saveFriends, signed } from '../src/core/recent';
import { DEFAULT_UI_SCALE, mergeSettings } from '../src/core/types';

const player = (id: number, over: Partial<LcuMatchDetailPlayer> = {}): LcuMatchDetailPlayer => ({
  participantId: id, teamId: id <= 5 ? 100 : 200, riotId: `J${id}#LAS`, isMe: id === 1, championKey: String(id), level: 15, role: null, win: id <= 5,
  k: 5, d: 5, a: 5, cs: 150, gold: 10_000, damage: 15_000, damageTaken: 15_000, heal: 1000, vision: 10, wardsPlaced: 10, wardsKilled: 0,
  firstBlood: false, multiKill: 0, spells: [], primaryRune: null, secondaryStyle: null, items: [], trinket: 0, ...over,
});
const team = (teamId: 100 | 200) => ({ teamId, win: teamId === 100, kills: 25, deaths: 25, assists: 25, gold: 0, towers: 0, inhibs: 0, dragons: 0, barons: 0, heralds: 0, bans: [] });
const game = (id: string, at: number, players: LcuMatchDetailPlayer[], durationSec = 1800): LcuMatchDetail => ({ id, at, durationSec, queueId: 420, mode: 'CLASSIC', players, teams: { blue: team(100), red: team(200) } });
const ten = (over: Record<number, Partial<LcuMatchDetailPlayer>> = {}) => Array.from({ length: 10 }, (_, i) => player(i + 1, over[i + 1]));

describe('puesto en la partida', () => {
  it('da el MVP al mejor del equipo ganador y el ACE al mejor del perdedor', () => {
    const out = placePlayers(game('a', 1, ten({ 3: { k: 15, d: 1, damage: 40_000 }, 8: { k: 12, d: 3, damage: 35_000 } })));
    expect(placeLabel(out.get(3)!)).toBe('MVP');
    expect(out.get(3)!.place).toBe(1);
    expect(placeLabel(out.get(8)!)).toBe('ACE');
    expect([...out.values()].map((p) => p.place).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const p of out.values()) expect(p.score).toBeGreaterThanOrEqual(0), expect(p.score).toBeLessThanOrEqual(10);
  });
  it('no se rompe si la fuente no da curación ni visión', () => {
    const blank = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, { heal: undefined as never, vision: 0, damage: 0 }]));
    for (const p of placePlayers(game('b', 1, ten(blank))).values()) expect(Number.isFinite(p.score)).toBe(true);
  });
});

describe('PL de cada partida', () => {
  const m = (id: string, at: number, win: boolean, queueId = 420) => ({ id, at, win, queueId }) as LcuMatchItem;
  const lp = (at: number, value: number, rank = 'II') => ({ at, tier: 'GOLD', rank, lp: value });
  it('lo sabe cuando hubo una sola clasificatoria entre dos lecturas', () => {
    const out = lpChanges([m('a', 15, true), m('aram', 16, true, 450), m('b', 25, false)], [lp(10, 90), lp(20, 11, 'I'), lp(30, 95)]);
    expect(out.get('a')).toBe(21);
    expect(out.get('b')).toBe(-16);
    expect(out.has('aram')).toBe(false);
  });
  it('calla si hubo varias o si el cambio no cuadra con el resultado', () => {
    expect(lpChanges([m('a', 12, true), m('b', 15, true)], [lp(10, 10), lp(20, 50)]).size).toBe(0);
    expect(lpChanges([m('a', 12, false)], [lp(10, 10), lp(20, 30)]).size).toBe(0);
  });
  it('escribe el signo', () => expect([signed(18), signed(-19)]).toEqual(['+18', '−19']));
});

const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });

describe('con quién has jugado', () => {
  beforeEach(() => store.clear());
  it('cuenta solo a los de tu equipo que se repiten, y a los amigos siempre', () => {
    const list = [game('a', 1, ten()), game('b', 2, ten({ 1: { k: 9 }, 4: { riotId: 'Otro#LAS' } }), 2000), game('de-otro', 3, ten({ 1: { riotId: 'X#LAS' } }))];
    const mates = recentMates(list, 'j1#las', ['otro#las']);
    expect(mates.map((x) => [x.riotId, x.games, x.wins]).sort()).toEqual([['J2#LAS', 2, 2], ['J3#LAS', 2, 2], ['J5#LAS', 2, 2], ['Otro#LAS', 1, 1]]);
    expect(mates.filter((x) => x.friend).map((x) => x.riotId)).toEqual(['Otro#LAS']);
    expect(mates.at(-1)!.riotId).toBe('Otro#LAS');
  });
  it('no cuenta dos veces una partida guardada desde las dos fuentes', () => {
    expect(recentMates([game('lcu', 1, ten()), game('publica', 9, ten())], 'J1#LAS')).toEqual([]);
  });
  it('guarda los amigos por cuenta', () => {
    saveFriends('Uno#LAS', ['Dos#LAS']);
    expect(loadFriends('uno#las')).toEqual(['Dos#LAS']);
    expect(loadFriends('Otra#LAS')).toEqual([]);
    clearFriends();
    expect(loadFriends('Uno#LAS')).toEqual([]);
  });
});

it('migra la escala antigua por defecto al 80 %, pero respeta una escala personalizada', () => {
  expect(mergeSettings({ visualStyle: 'v4', uiScale: 0.96 }).uiScale).toBe(DEFAULT_UI_SCALE);
  expect(mergeSettings({ visualStyle: 'v5', uiScale: 1 }).uiScale).toBe(DEFAULT_UI_SCALE);
  expect(mergeSettings({ visualStyle: 'v4', uiScale: 1.1 }).uiScale).toBe(1.1);
  expect(mergeSettings({ visualStyle: 'v6', uiScale: 0.96 }).uiScale).toBe(0.96);
});
