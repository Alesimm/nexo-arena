import { describe, expect, it } from 'vitest';
import type { LcuMatchItem } from '../src/bridge/client';
import { buildGroupTrackerSummary, buildLcuTrackerSummary, classifyTrackerMode } from '../src/core/tracker';
import type { GameRecord, Player } from '../src/core/types';

const now = Date.UTC(2026, 11, 20, 22, 0, 0);

const players: Player[] = [
  {
    id: 'p1',
    username: 'alex',
    nickname: 'Alex',
    riotId: 'Alex#LAS',
    region: 'LAS',
    avatar: { kind: 'emblem', hue: 20 },
    favoriteChampions: ['Ahri'],
    roles: ['MID'],
    skill: 6,
    rating: 1030,
    createdAt: now - 40 * 86400_000,
  },
];

const games: GameRecord[] = [
  {
    id: 'g1',
    playedAt: now - 10 * 86400_000,
    teamSize: 5,
    gameMode: 'Grieta del Invocador',
    sides: [
      { name: 'Azul', players: [{ playerId: 'p1', role: 'MID', championId: 'Ahri', k: 6, d: 2, a: 8 }] },
      { name: 'Rojo', players: [] },
    ],
    winner: 0,
    mvpId: 'p1',
    source: 'manual',
    ratingDelta: { p1: 18 },
  },
  {
    id: 'g2',
    playedAt: now - 2 * 86400_000,
    teamSize: 5,
    gameMode: 'ARAM',
    sides: [
      { name: 'Azul', players: [{ playerId: 'p1', role: 'MID', championId: 'Jinx', k: 8, d: 4, a: 10 }] },
      { name: 'Rojo', players: [] },
    ],
    winner: 1,
    source: 'manual',
    ratingDelta: { p1: -12 },
  },
  {
    id: 'g3',
    playedAt: now - 3600_000,
    teamSize: 5,
    gameMode: 'Grieta del Invocador',
    sides: [
      { name: 'Azul', players: [{ playerId: 'p1', role: 'TOP', championId: 'Ahri', k: 10, d: 2, a: 6 }] },
      { name: 'Rojo', players: [] },
    ],
    winner: 0,
    mvpId: 'p1',
    source: 'manual',
    ratingDelta: { p1: 24 },
  },
];

describe('tracker propio', () => {
  it('clasifica correctamente modos entre Grieta, ARAM y Personalizado', () => {
    expect(classifyTrackerMode('ARAM', 450)).toBe('aram');
    expect(classifyTrackerMode('KIWI', 2400)).toBe('aram');
    expect(classifyTrackerMode('Grieta del Invocador', 420)).toBe('grieta');
    expect(classifyTrackerMode('Personalizado', 0)).toBe('custom');
  });

  it('calcula curva de Elo, racha, KDA, campeones y filtros por modo/periodo', () => {
    const all = buildGroupTrackerSummary(games, players, 'p1', { now });
    expect(all.games).toBe(3);
    expect(all.wins).toBe(2);
    expect(all.losses).toBe(1);
    expect(all.mvps).toBe(2);
    expect(all.ratingDeltaPeriod).toBe(30);
    expect(all.curve[0].rating).toBe(1018);
    expect(all.curve[2].rating).toBe(1030);
    expect(all.byChampion[0].key).toBe('Ahri');
    expect(all.byChampion[0].games).toBe(2);
    expect(all.session?.games).toBe(1);
    expect(all.session?.delta).toBe(24);

    const grietaOnly = buildGroupTrackerSummary(games, players, 'p1', { mode: 'grieta', now });
    expect(grietaOnly.games).toBe(2);
    expect(grietaOnly.winrate).toBe(1);

    const last7d = buildGroupTrackerSummary(games, players, 'p1', { range: '7d', now });
    expect(last7d.games).toBe(2);
  });

  it('genera métricas locales desde el historial cacheado de LoL', () => {
    const lcu: LcuMatchItem[] = [
      { id: '1', at: now - 3600_000, durationSec: 1600, queueId: 420, mode: 'CLASSIC', championKey: '103', win: true, k: 8, d: 2, a: 6, cs: 180, gold: 12000, damage: 22000, items: [] },
      { id: '2', at: now - 1800_000, durationSec: 1100, queueId: 450, mode: 'ARAM', championKey: '103', win: false, k: 5, d: 5, a: 10, cs: 40, gold: 9000, damage: 15000, items: [] },
    ];
    const s = buildLcuTrackerSummary(lcu, { now });
    expect(s.games).toBe(2);
    expect(s.wins).toBe(1);
    expect(s.avgKda).toBe(4.14);
    expect(s.byMode).toHaveLength(2);
    expect(s.curve.map((c) => c.rating)).toEqual([1, 0]);
  });
});
