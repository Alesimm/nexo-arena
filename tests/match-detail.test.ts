import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LcuMatchDetail, LcuMatchItem } from '../src/bridge/client';
import { clearDetails, hasDetail, MAX_DETAILS, saveDetail, savedDetail } from '../src/core/matchArchive';
import { dayLabel, groupByDay, queueName } from '../src/core/matchFormat';
import { analyzeGame, countsWards } from '../src/core/postGame';
import { mergePublicProfile, profileFromPublic } from '../src/core/profileCache';

const api = vi.hoisted(() => ({ fetchLcuMatchDetail: vi.fn(), fetchTrackerMatchDetail: vi.fn(), fetchTrackerSummoner: vi.fn() }));
vi.mock('../src/bridge/client', () => api);
const { loadMatchDetail } = await import('../src/bridge/matchDetail');

const match = (id: string, extra: object = {}): LcuMatchItem => ({ id, at: 1_000_000, durationSec: 1800, queueId: 420, mode: 'CLASSIC', championKey: '103', win: true, k: 7, d: 4, a: 8, cs: 180, gold: 12000, damage: 20000, items: [], ...extra });
const team = { teamId: 100 as const, win: true, kills: 1, deaths: 0, assists: 0, gold: 1, towers: 0, inhibs: 0, dragons: 0, barons: 0, heralds: 0, bans: [] };
const detail = (id: string, at = 1): LcuMatchDetail => ({ id, at, durationSec: 1800, queueId: 420, mode: 'CLASSIC', players: [{ participantId: 1 } as never], teams: { blue: team, red: { ...team, teamId: 200 } } });
const summoner = (matches: LcuMatchItem[], image: string | null = null) => ({ source: 'opgg' as const, riotId: 'Uno#LAS', region: 'LAS', level: 30, profileImageUrl: image, solo: null, flex: null, topChamps: [], totalSeasonGames: 0, matches: matches as never, fetchedAt: 1 });
const closed = { riotId: 'Uno#LAS', region: 'LAS', online: false };

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  });
  Object.values(api).forEach((f) => f.mockReset());
});

describe('detalle de una partida', () => {
  it('abre con LoL cerrado una partida que se guardó desde el cliente', async () => {
    api.fetchTrackerSummoner.mockResolvedValue(summoner([match('otra', { k: 1 }), match('publica', { at: 1_060_000, createdAt: '2026-12-30' })]));
    api.fetchTrackerMatchDetail.mockResolvedValue(detail('publica'));
    expect((await loadMatchDetail(match('123'), closed)).id).toBe('publica');
    expect(api.fetchLcuMatchDetail).not.toHaveBeenCalled();
    expect(api.fetchTrackerMatchDetail).toHaveBeenCalledWith('publica', '2026-12-30', 'LAS', 'Uno#LAS');
  });
  it('la segunda vez no necesita ni cliente ni conexión', async () => {
    api.fetchLcuMatchDetail.mockResolvedValue(detail('123'));
    await loadMatchDetail(match('123'), { ...closed, online: true });
    expect((await loadMatchDetail(match('123'), closed)).id).toBe('123');
    expect(api.fetchLcuMatchDetail).toHaveBeenCalledTimes(1);
    expect(api.fetchTrackerSummoner).not.toHaveBeenCalled();
  });
  it('si el cliente no la tiene prueba con la fuente pública, y si nadie la tiene lo explica', async () => {
    api.fetchLcuMatchDetail.mockRejectedValue(new Error('no está'));
    api.fetchTrackerSummoner.mockResolvedValue(summoner([match('p', { createdAt: 'x' })]));
    api.fetchTrackerMatchDetail.mockResolvedValue(detail('p'));
    expect((await loadMatchDetail(match('123'), { ...closed, online: true })).id).toBe('p');
    api.fetchTrackerSummoner.mockResolvedValue(summoner([]));
    await expect(loadMatchDetail(match('999'), closed)).rejects.toThrow(/fuente pública/);
    expect(hasDetail('999')).toBe(false);
  });
});

describe('partidas guardadas en el equipo', () => {
  it('suelta las más antiguas y se borran al olvidar la cuenta', () => {
    for (let i = 0; i < MAX_DETAILS + 3; i++) saveDetail(`m${i}`, detail(`m${i}`, i + 1));
    expect(hasDetail('m0')).toBe(false);
    expect(hasDetail('m2')).toBe(false);
    expect(savedDetail('m3')?.id).toBe('m3');
    localStorage.setItem('veyralol/otra-cosa', '1');
    clearDetails();
    expect(hasDetail('m50')).toBe(false);
    expect(localStorage.getItem('veyralol/otra-cosa')).toBe('1');
  });
  it('ignora una copia dañada', () => {
    localStorage.setItem('veyralol/match/rota', '{"players":');
    expect(savedDetail('rota')).toBeNull();
  });
});

describe('historial por días', () => {
  const now = new Date(2026, 11, 30, 12).getTime();
  const at = (day: number, hour: number) => ({ at: new Date(2026, 11, day, hour).getTime() });
  it('agrupa por el día local', () => {
    expect(groupByDay([at(30, 1), at(29, 23), at(29, 2), at(28, 9)], now).map((g) => [g.label, g.items.length])).toEqual([['Hoy', 1], ['Ayer', 2], ['Lunes, 28 de diciembre', 1]]);
    expect(dayLabel(at(30, 0).at, now)).toBe('Hoy');
  });
  it('nombra la cola o, si no la conoce, el modo', () => {
    expect(queueName({ queueId: 440, mode: 'CLASSIC' })).toBe('Flexible');
    expect(queueName({ queueId: 99999, mode: 'KIWI' })).toBe('ARAM Caos');
    expect(queueName({ queueId: 99999, mode: 'NUEVO' })).toBe('Otro modo');
  });
});

describe('datos públicos', () => {
  it('toma el icono de perfil también al actualizar una cuenta que no lo tenía', () => {
    const me = profileFromPublic(summoner([]));
    expect(me.profileIconId).toBeNull();
    expect(mergePublicProfile(me, summoner([], 'https://x/profileIcon4649.jpg')).profileIconId).toBe(4649);
    expect(mergePublicProfile({ ...me, profileIconId: 7 }, summoner([])).profileIconId).toBe(7);
  });
  it('no llama puntuación de visión a los guardianes colocados', () => {
    const p = (isMe: boolean, vision: number, wardsPlaced: number) => ({ teamId: (isMe ? 100 : 200) as 100 | 200, isMe, role: 'TOP', championKey: '1', k: 1, d: 1, a: 1, cs: 100, gold: 1, damage: 1, vision, wardsPlaced });
    expect(countsWards([p(true, 9, 9), p(false, 4, 4)])).toBe(true);
    const label = (list: ReturnType<typeof p>[]) => analyzeGame(list, 1800)?.metrics.find((m) => m.id === 'vision')?.label;
    expect(label([p(true, 9, 9), p(false, 4, 4)])).toBe('Guardianes colocados');
    expect(label([p(true, 21, 9), p(false, 4, 4)])).toBe('Puntuación de visión');
  });
});
