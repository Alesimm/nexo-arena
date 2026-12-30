import { describe, expect, it } from 'vitest';
import type { ChampSelectMember, ChampSelectState } from '../src/bridge/client';
import { describeError, diagnosticsText } from '../src/core/errorLog';
import { buildGamePlan } from '../src/core/gamePlan';
import { analyzeGame, keyPoints, type PostPlayer } from '../src/core/postGame';
import { buildGoals, type ProgressGame } from '../src/core/progress';
import { selectOpponent } from '../src/core/selectRole';
import type { Champ } from '../src/data/ddragon';
import type { RuneRec } from '../src/data/meta';

const champ = (id: string, tags: string[], attackrange = 150): Champ =>
  ({ id, key: id, name: id, tags, info: { attack: 5, defense: 5, magic: 5, difficulty: 5 }, stats: { attackrange } }) as unknown as Champ;

describe('rival de línea en la selección', () => {
  const lanes = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
  const recs = Object.fromEntries(lanes.map((position, i) => [`${i}`, [{ mapId: 11, position, isDefaultPosition: true } as unknown as RuneRec]]));
  const enemy = (i: number, position: string | null = null, championKey: string | undefined = `${i}`): ChampSelectMember => ({ cellId: 5 + i, team: 200, riotId: '', championKey, completed: true, position, spells: [] });
  const cs = (theirTeam: ChampSelectMember[], over: Partial<ChampSelectState> = {}): ChampSelectState => ({ isCustom: false, phase: 'FINALIZATION', timeLeftSec: 15, localCellId: 0, myTeam: [], theirTeam, bans: { myTeam: [], theirTeam: [] }, ...over });
  const meta = { recsByChampKey: recs };

  it('el rol que enseña LoL manda sobre la posición habitual', () => {
    const swapped = [enemy(2, 'top'), enemy(1, 'jungle'), enemy(0, 'middle'), enemy(3, 'bottom'), enemy(4, 'utility')];
    expect(selectOpponent(cs(swapped), meta, 'TOP')).toEqual({ championKey: '2', confirmed: true });
  });
  it('sin roles solo estima con los cinco campeones a la vista', () => {
    const all = lanes.map((_, i) => enemy(i));
    expect(selectOpponent(cs(all), meta, 'MIDDLE')).toEqual({ championKey: '2', confirmed: false });
    expect(selectOpponent(cs(all.slice(0, 4)), meta, 'MIDDLE')).toBeNull();
    expect(selectOpponent(cs(all, { benchEnabled: true }), meta, 'MIDDLE')).toBeNull();
    expect(selectOpponent(cs(all), meta, null)).toBeNull();
  });
});

describe('plan de partida', () => {
  const adc = champ('Tiradora', ['Marksman'], 550);
  const tank = champ('Muro', ['Tank']);
  const mage = champ('Maga', ['Mage'], 525);
  const zed = champ('Sombra', ['Assassin']);
  const base = { allies: [adc, tank], enemies: [zed, mage, tank], lane: 'BOTTOM' as const, mapId: 11, advice: null };

  it('nombra al asesino rival y usa los datos del enfrentamiento cuando los hay', () => {
    const plan = buildGamePlan({ ...base, champ: adc, opponent: tank, firstItem: { name: 'Filo', gold: 3400 } });
    expect(plan.map((s) => s.id)).toEqual(['early', 'power', 'fights']);
    expect(plan[0].detail).toContain('más lejos que Muro');
    expect(plan[2].detail).toContain('Sombra: irá');
    expect(buildGamePlan({ ...base, champ: adc, opponent: tank, advice: 'Consejo' })[0].detail).toBe('Consejo');
  });
  it('el tanque cubre a su tirador y en ARAM no hay fase de línea', () => {
    const plan = buildGamePlan({ ...base, champ: tank, mapId: 12 });
    expect(plan.map((s) => s.id)).toEqual(['fights']);
    expect(plan[0].detail).toBe('Entra tú primero hacia Maga y vuelve a cubrir a Tiradora si se le echan encima.');
  });
});

describe('resumen de la partida', () => {
  const player = (over: Partial<PostPlayer>): PostPlayer => ({ teamId: 100, isMe: false, role: 'MIDDLE', championKey: '1', k: 5, d: 5, a: 5, cs: 200, gold: 12000, damage: 20000, vision: 20, ...over });
  const game: ProgressGame = { at: 0, durationSec: 1800, queueId: 420, mode: 'CLASSIC', championKey: '1', win: true, k: 5, d: 9, a: 5, cs: 200, damage: 40000 };

  it('da como mucho tres frases con cifras', () => {
    const report = analyzeGame([player({ isMe: true, damage: 40000, d: 9 }), player({ teamId: 200 })], 1800)!;
    const goals = buildGoals([game], { cs: 6, deaths: 5, damage: 1000 });
    const points = keyPoints(report, goals, game);
    expect(points.map((p) => p.tone)).toEqual(['good', 'bad', 'goal']);
    expect(points[0].text).toContain('Daño a campeones');
    expect(points[1].text).toContain('Muertes: 9 frente a 5');
    expect(points[2].text).toBe('Objetivos cumplidos: 2 de 3 · Por mejorar: muertes por partida 9 (máx. 5)');
  });
  it('sin rival de línea no compara con nadie', () => {
    const report = analyzeGame([player({ isMe: true })], 1800)!;
    expect(keyPoints(report, [], game)).toEqual([]);
  });
});

describe('diagnóstico', () => {
  it('resume errores y datos del equipo en texto', () => {
    expect(describeError(new TypeError('x is undefined'))).toMatch(/^TypeError: x is undefined/);
    expect(describeError('suelto')).toBe('suelto');
    const text = diagnosticsText(
      { version: '1.0.0', windows: '10.0.1', lolConnected: true, phase: 'Lobby', queueId: 420, hudMeasured: false, cacheFiles: 2, cacheKb: 10, errors: ['[a] uno'], errorCount: 4 },
      { width: 1920, height: 1080, scale: 1.25, userAgent: 'Chrome/1 Edg/140.0.1' },
    );
    expect(text).toContain('WebView2 140.0.1');
    expect(text).toContain('Errores (1 de 4):\n[a] uno');
  });
});
