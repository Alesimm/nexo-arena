import { describe, expect, it } from 'vitest';
import { clock, csPerMin, fmtGold, goldLead, killShare, lanePairs, winChance } from '../src/core/live';
import { defaultSettings, mergeSettings } from '../src/core/types';

const p = (team: number, position: string | null, itemGold: number, name: string) => ({ team, position, itemGold, name });

describe('panel en vivo', () => {
  it('empareja línea contra línea cuando el juego informa las posiciones', () => {
    const pairs = lanePairs([p(100, 'UTILITY', 800, 'b-sup'), p(100, 'TOP', 3000, 'b-top'), p(200, 'TOP', 2400, 'r-top'), p(200, 'UTILITY', 900, 'r-sup')]);
    expect(pairs.map((x) => [x.blue?.name, x.red?.name, x.role, x.goldDiff])).toEqual([
      ['b-top', 'r-top', 'TOP', 600],
      ['b-sup', 'r-sup', 'SUPPORT', -100],
    ]);
  });

  it('sin posiciones respeta el orden de la sala y admite equipos desiguales', () => {
    const pairs = lanePairs([p(100, null, 500, 'a'), p(200, null, 700, 'x'), p(100, null, 900, 'b')]);
    expect(pairs.map((x) => [x.blue?.name, x.red?.name, x.role])).toEqual([
      ['a', 'x', null],
      ['b', undefined, null],
    ]);
    expect(pairs[1].goldDiff).toBe(900);
    // Posiciones repetidas tampoco son fiables.
    expect(lanePairs([p(100, 'TOP', 0, 'a'), p(100, 'TOP', 0, 'b'), p(200, 'TOP', 0, 'x'), p(200, 'JUNGLE', 0, 'y')])[0].role).toBeNull();
  });

  it('formatea reloj, oro y ritmos', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(754.9)).toBe('12:34');
    expect(fmtGold(950)).toBe('950');
    expect(fmtGold(-1240)).toBe('1.2k');
    expect(csPerMin(150, 1200)).toBeCloseTo(7.5);
    expect(csPerMin(4, 60)).toBeNull();
    expect(killShare(3, 5, 16)).toBe(0.5);
    expect(killShare(0, 0, 0)).toBeNull();
    expect(goldLead(6000, 4000)).toEqual({ share: 0.6, diff: 2000 });
    expect(goldLead(0, 0).share).toBe(0.5);
  });

  it('el pronóstico usa la media de puntos internos y exige datos de ambos lados', () => {
    expect(winChance([1000, 1000], [1000])).toBe(0.5);
    expect(winChance([1200], [1000])!).toBeCloseTo(0.76, 2);
    expect(winChance([], [1000])).toBeNull();
  });
});

describe('ajustes', () => {
  it('completa los guardados por versiones anteriores sin perder lo que ya había', () => {
    const merged = mergeSettings({ groupName: 'Los de siempre', region: 'EUW', locale: 'es_ES', overlay: { hotkey: 'F9' } } as never);
    expect(merged.groupName).toBe('Los de siempre');
    expect(merged.overlay).toEqual({ ...defaultSettings().overlay, hotkey: 'F9' });
    expect(merged.match).toEqual(defaultSettings().match);
    expect(mergeSettings(undefined)).toEqual(defaultSettings());
  });
});
