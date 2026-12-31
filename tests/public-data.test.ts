import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LcuMatchItem, LcuMeProfile, RiotRankInfo, TrackerMatchItem, TrackerSummonerData } from '../src/bridge/client';
import { loadLastProfile, mergePublicProfile, publicIsBehind, rememberProfile } from '../src/core/profileCache';
import { completeRiotId } from '../src/core/riotId';

const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const match = (id: string, at: number, over: Partial<LcuMatchItem> = {}): LcuMatchItem => ({ id, at, durationSec: 1800, queueId: 420, mode: 'CLASSIC', championKey: '103', win: true, k: 5, d: 3, a: 7, cs: 180, gold: 11_000, damage: 20_000, items: [], ...over });
const rank = (lp: number): RiotRankInfo => ({ tier: 'GOLD', rank: 'II', lp, wins: 50, losses: 45, winrate: 0.52 });
const mine = (over: Partial<LcuMeProfile> = {}): LcuMeProfile => ({ source: 'lcu', riotId: 'Jugador#LAS', puuid: null, level: 200, profileIconId: 1, solo: rank(75), flex: null, mastery: [], matches: [match('lcu-2', NOW), match('lcu-1', NOW - 5 * HOUR, { k: 1 })], ...over });
const open = (over: Partial<TrackerSummonerData> = {}): TrackerSummonerData => ({ source: 'opgg', riotId: 'Jugador#LAS', region: 'LAS', level: 200, profileImageUrl: null, solo: rank(55), flex: rank(10), topChamps: [], totalSeasonGames: 95, matches: [], fetchedAt: NOW, ...over });
const theirs = (m: LcuMatchItem) => ({ ...m, createdAt: '', gameType: 'SOLORANKED' }) as TrackerMatchItem;

describe('rango de la fuente pública', () => {
  it('no pisa al del cliente si aún no tiene la última partida', () => {
    const fresh = open({ matches: [theirs(match('p-1', NOW - 5 * HOUR, { k: 1 }))] });
    expect(publicIsBehind(mine().matches, fresh.matches)).toBe(true);
    const out = mergePublicProfile(mine(), fresh);
    expect(out.solo?.lp).toBe(75);
    // Lo que el cliente no sabía sí se completa.
    expect(out.flex?.lp).toBe(10);
  });
  it('manda cuando ya conoce la última partida o trae una posterior', () => {
    // La misma partida llega con otro identificador y unos minutos de diferencia.
    expect(mergePublicProfile(mine(), open({ matches: [theirs(match('p-2', NOW + 1_800_000))] })).solo?.lp).toBe(55);
    expect(mergePublicProfile(mine(), open({ matches: [theirs(match('p-9', NOW + 9 * HOUR, { k: 12 }))] })).solo?.lp).toBe(55);
  });
  it('se acepta en una cuenta sin partidas guardadas y se ignora si llega sin historial', () => {
    expect(mergePublicProfile(mine({ matches: [], solo: null }), open()).solo?.lp).toBe(55);
    expect(mergePublicProfile(mine(), open()).solo?.lp).toBe(75);
  });
});

describe('perfil guardado', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
  });
  it('conserva las partidas si el cliente responde sin historial', () => {
    rememberProfile(mine());
    expect(rememberProfile(mine({ matches: [], level: 201 })).matches).toHaveLength(2);
    expect(loadLastProfile()).toMatchObject({ level: 201, matches: [{ id: 'lcu-2' }, { id: 'lcu-1' }] });
  });
  it('no mezcla las partidas de otra cuenta', () => {
    rememberProfile(mine());
    expect(rememberProfile(mine({ riotId: 'Otra#LAS', matches: [] })).matches).toEqual([]);
  });
});

describe('Riot ID escrito a mano', () => {
  it('respeta la etiqueta escrita y limpia los espacios', () => {
    expect(completeRiotId('  Nombre  Largo # abc ', 'LAS')).toEqual({ riotId: 'Nombre Largo#abc', guessed: false });
  });
  it('pone la habitual de la región si falta', () => {
    expect(completeRiotId('Nombre', 'LAS')).toEqual({ riotId: 'Nombre#LAS', guessed: true });
    expect(completeRiotId('Nombre#', 'na')).toEqual({ riotId: 'Nombre#NA1', guessed: true });
  });
  it('sin nombre no hay nada que buscar', () => expect([completeRiotId(' ', 'LAS'), completeRiotId('#LAS', 'LAS')]).toEqual([null, null]));
});
