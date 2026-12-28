import { describe, expect, it } from 'vitest';
import { itemBlocks, orderSpells } from '../src/core/autoImport';
import { detectPremades, recentTags, streakOf, type RecentGame } from '../src/core/playerTags';
import { analyzeGame, laneRival, mergeHistory, summarizeTrend, type PostPlayer } from '../src/core/postGame';

const game = (i: number, win: boolean, championKey = '1'): RecentGame => ({ id: String(i), at: i, queueId: 420, championKey, win, k: 5, d: 5, a: 5 });

describe('etiquetas de historial', () => {
  it('cuenta la racha desde la partida más reciente', () => {
    expect(streakOf([game(1, false), game(2, true), game(3, true)])).toBe(2);
    expect(streakOf([game(1, true), game(2, false)])).toBe(-1);
  });

  it('marca especialista y racha', () => {
    const labels = recentTags(Array.from({ length: 10 }, (_, i) => game(i, true)), '1').map((t) => t.label);
    expect(labels).toContain('10 victorias seguidas');
    expect(labels).toContain('Especialista');
  });

  it('agrupa a quienes comparten dos o más partidas', () => {
    const groups = detectPremades([
      { riotId: 'A#1', recent: [game(1, true), game(2, true)] },
      { riotId: 'B#1', recent: [game(1, true), game(2, true)] },
      { riotId: 'C#1', recent: [game(2, true), game(9, true)] },
    ]);
    expect(groups).toEqual({ 'a#1': 1, 'b#1': 1 });
  });
});

describe('importación automática', () => {
  it('respeta la tecla elegida para Destello', () => {
    expect(orderSpells([4, 14], 'F')).toEqual([14, 4]);
    expect(orderSpells([14, 4], 'D')).toEqual([4, 14]);
    expect(orderSpells([11, 12], 'D')).toEqual([11, 12]);
    expect(orderSpells([4], 'D')).toBeNull();
  });

  it('omite los bloques vacíos', () => {
    expect(itemBlocks({ core: { ids: [1, 2] }, extraItems: [] })).toEqual([{ type: 'Núcleo', items: [1, 2] }]);
  });
});

describe('análisis posterior a la partida', () => {
  const player = (over: Partial<PostPlayer>): PostPlayer => ({ teamId: 100, isMe: false, role: 'MID', championKey: '1', k: 5, d: 5, a: 5, cs: 150, gold: 10000, damage: 15000, vision: 20, ...over });

  it('compara con el rival de línea', () => {
    const report = analyzeGame([player({ isMe: true, cs: 240, d: 9 }), player({ teamId: 200 })], 1800)!;
    expect(report.metrics.find((m) => m.id === 'cs')?.verdict).toBe('good');
    expect(report.metrics.find((m) => m.id === 'deaths')?.verdict).toBe('bad');
  });

  it('empareja tirador con tirador y apoyo con apoyo en la línea inferior', () => {
    const bot = (teamId: 100 | 200, cs: number, isMe = false) => player({ teamId, cs, isMe, role: 'BOTTOM' });
    const support = bot(100, 30, true);
    expect(laneRival([bot(100, 250), support, bot(200, 240), bot(200, 25)], support)?.cs).toBe(25);
  });

  it('no analiza partidas rehechas', () => {
    expect(analyzeGame([player({ isMe: true })], 200)).toBeNull();
  });

  it('une historiales sin duplicar y resume la tendencia', () => {
    const row = (id: string, at: number) => ({ id, at, win: true, k: 1, d: 1, a: 1, cs: 100, durationSec: 600, championKey: '1' });
    const merged = mergeHistory([row('a', 1)], [row('a', 1), row('b', 2)]);
    expect(merged.map((g) => g.id)).toEqual(['b', 'a']);
    expect(summarizeTrend(merged)).toMatchObject({ games: 2, winRate: 1, csPerMin: 10 });
  });
});
