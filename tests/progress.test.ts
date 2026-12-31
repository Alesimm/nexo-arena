import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LcuMatchItem, LcuMeProfile, TrackerSummonerData } from '../src/bridge/client';
import { addMatches, exportHistory, importHistory, loadHistory, recordProfile, saveGoal } from '../src/core/history';
import { profileFromPublic } from '../src/core/profileCache';
import { summarizeTrend } from '../src/core/postGame';
import { buildGoals, filterGames, isRealGame, lastSession, outcome, sessionAdvice, timeBands } from '../src/core/progress';
import { buildLcuTrackerSummary } from '../src/core/tracker';
import { ladderPoints, rankLabel } from '../src/core/ranks';

const MIN = 60_000;
const NOW = Date.UTC(2026, 0, 10, 20, 0);
/** `ago`: minutos desde que empezó. */
const game = (ago: number, win: boolean, over: Partial<LcuMatchItem> = {}): LcuMatchItem => ({
  id: `g${ago}`, at: NOW - ago * MIN, durationSec: 1800, queueId: 420, mode: 'CLASSIC', championKey: '1', win,
  k: 6, d: 5, a: 6, cs: 180, gold: 12000, damage: 18000, items: [], ...over,
});

describe('rangos', () => {
  it('subir de división nunca se ve como una caída', () => {
    expect(ladderPoints({ tier: 'GOLD', rank: 'I', lp: 95 })).toBeLessThan(ladderPoints({ tier: 'PLATINUM', rank: 'IV', lp: 5 }));
    expect(ladderPoints({ tier: 'DIAMOND', rank: 'I', lp: 99 })).toBeLessThan(ladderPoints({ tier: 'MASTER', rank: 'I', lp: 0 }));
  });
  it('los rangos altos no llevan división', () => {
    expect(rankLabel({ tier: 'MASTER', rank: 'I', lp: 40 })).toBe('Maestro · 40 PL');
    expect(rankLabel(null)).toBe('Sin clasificar');
  });
});

describe('partidas que no cuentan', () => {
  const practice = game(20, false, { queueId: 3140, mode: 'PRACTICETOOL', durationSec: 900, k: 0, d: 1, a: 0 });
  const remake = game(60, false, { durationSec: 200 });
  const list = [practice, remake, game(100, true)];
  it('dice qué fue cada una', () => {
    expect(list.map(outcome)).toEqual(['No cuenta', 'Rehecha', 'Victoria']);
    expect(list.filter(isRealGame)).toHaveLength(1);
  });
  it('ni la práctica ni la rehecha tocan los promedios', () => {
    expect(summarizeTrend(list)).toMatchObject({ games: 1, winRate: 1 });
    expect(buildLcuTrackerSummary(list, { now: NOW })).toMatchObject({ games: 1, wins: 1, losses: 0 });
    expect(lastSession(list, NOW)?.streak).toBe(1);
  });
});

describe('sesión de juego', () => {
  it('corta en la primera pausa de dos horas y no cuenta partidas rehechas', () => {
    const s = lastSession([game(40, false), game(60, true, { durationSec: 120 }), game(90, false), game(130, false), game(600, true)], NOW)!;
    expect(s).toMatchObject({ games: 3, wins: 0, losses: 3, streak: -3, active: true });
    expect(sessionAdvice(s)).toContain('3 derrotas');
  });
  it('no aconseja nada de una sesión que ya terminó', () => {
    const s = lastSession([game(900, false), game(940, false), game(980, false)], NOW)!;
    expect(s.active).toBe(false);
    expect(sessionAdvice(s)).toBeNull();
  });
});

describe('objetivos y filtros', () => {
  it('propone una meta mejor que la media y respeta la elegida', () => {
    const list = [game(40, true), game(90, true)];
    const [cs, deaths] = buildGoals(list);
    expect(cs.current).toBeCloseTo(6);
    expect(cs.target).toBeGreaterThan(6);
    expect(deaths.target).toBeLessThan(5);
    expect(buildGoals(list, { cs: 6 })[0].hits).toEqual([true, true]);
  });
  it('filtra por cola y campeón', () => {
    const list = [game(1, true), game(2, true, { queueId: 450, mode: 'ARAM' }), game(3, true, { championKey: '64' })];
    expect(filterGames(list, 'aram')).toHaveLength(1);
    expect(filterGames(list, 'ranked', '64')).toHaveLength(1);
  });
  it('reparte todas las partidas entre las franjas del día', () => {
    const list = Array.from({ length: 24 }, (_, i) => game(i * 60 + 1, i % 2 === 0));
    expect(timeBands(list).map((b) => b.games)).toEqual([6, 6, 6, 6]);
  });
});

describe('historial por cuenta', () => {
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
    vi.stubGlobal('window', { dispatchEvent: () => true });
  });
  const profile = (riotId: string, matches: LcuMatchItem[], lp = 10): LcuMeProfile => ({
    source: 'lcu', riotId, puuid: null, level: 1, profileIconId: 1, flex: null, mastery: [], matches,
    solo: { tier: 'GOLD', rank: 'II', lp, wins: 1, losses: 1, winrate: 0.5 },
  });

  it('no mezcla dos cuentas', () => {
    recordProfile(profile('Uno#LAS', [game(1, true)]));
    recordProfile(profile('Dos#LAS', [game(2, true), game(50, true)]));
    expect(loadHistory('uno#las').matches).toHaveLength(1);
    expect(loadHistory('Dos#LAS').matches).toHaveLength(2);
  });
  it('solo apunta los PL cuando cambian y conserva los objetivos', () => {
    recordProfile(profile('Uno#LAS', [], 10));
    saveGoal('Uno#LAS', 'cs', 8);
    recordProfile(profile('Uno#LAS', [], 10));
    recordProfile(profile('Uno#LAS', [], 32));
    expect(loadHistory('Uno#LAS')).toMatchObject({ goals: { cs: 8 }, lp: [{ lp: 10 }, { lp: 32 }] });
  });
  it('hereda el historial antiguo en la última cuenta usada', () => {
    localStorage.setItem('nexo-arena/last-profile-v1', JSON.stringify(profile('Uno#LAS', [])));
    localStorage.setItem('veyralol/match-history', JSON.stringify([game(1, true)]));
    expect(loadHistory('Uno#LAS').matches).toHaveLength(1);
    expect(localStorage.getItem('veyralol/match-history')).toBeNull();
  });
  it('no duplica la misma partida leída de dos fuentes', () => {
    expect(addMatches([game(1, true)], [game(1, true, { id: 'otro' })])).toHaveLength(1);
  });
  it('la copia de seguridad devuelve historial, PL, objetivos y cuenta en un equipo nuevo', () => {
    recordProfile(profile('Uno#LAS', [game(1, true)], 10));
    saveGoal('Uno#LAS', 'cs', 8);
    localStorage.setItem('nexo-arena/last-profile-v1', JSON.stringify({ ...profile('Uno#LAS', []), savedAt: 1 }));
    const copy = JSON.parse(JSON.stringify(exportHistory()));
    ['veyralol/history/uno#las', 'nexo-arena/last-profile-v1'].forEach((k) => localStorage.removeItem(k));
    expect(importHistory(copy)).toBe(1);
    expect(loadHistory('Uno#LAS')).toMatchObject({ matches: [{ id: 'g1' }], lp: [{ lp: 10 }], goals: { cs: 8 } });
    expect(JSON.parse(localStorage.getItem('nexo-arena/last-profile-v1')!).riotId).toBe('Uno#LAS');
  });
  it('restaurar no borra partidas propias, no duplica y descarta lo dañado', () => {
    recordProfile(profile('Uno#LAS', [game(1, true)], 10));
    const copy = JSON.parse(JSON.stringify(exportHistory()));
    recordProfile(profile('Uno#LAS', [game(500, false)], 32));
    copy.accounts['uno#las'].matches.push({ id: 'rota' }, null);
    importHistory(copy);
    importHistory(copy);
    const h = loadHistory('Uno#LAS');
    expect(h.matches.map((m) => m.id)).toEqual(['g1', 'g500']);
    expect(h.lp.map((p) => p.lp)).toEqual([10, 32]);
    expect(importHistory('x')).toBe(0);
  });
  it('crea el perfil con datos públicos', () => {
    const p = profileFromPublic({ riotId: 'Uno#LAS', profileImageUrl: 'https://x/profileIcon785.jpg?v=1', level: 30, solo: null, flex: null, matches: [] } as unknown as TrackerSummonerData);
    expect(p).toMatchObject({ riotId: 'Uno#LAS', profileIconId: 785, level: 30, source: 'public' });
  });
});
