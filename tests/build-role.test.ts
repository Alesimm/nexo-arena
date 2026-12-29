import { describe, expect, it } from 'vitest';
import { matchBuild, parseActiveBuild } from '../src/core/activeBuild';
import { computeBuyPlan } from '../src/core/buy';
import { inferTeamPositions } from '../src/core/roles';
import { computeMapTimers, computeNextSkillKey } from '../src/core/timers';
import { isFinished, startersForRole, variantForKeystone, type LiveVariant } from '../src/core/variants';
import type { Champ } from '../src/data/ddragon';
import type { MetaItem, RuneRec } from '../src/data/meta';

const rec = (position: string, isDefaultPosition = true) => ({ position, isDefaultPosition, mapId: 11 }) as RuneRec;
const recs = {
  '64': [rec('JUNGLE')],
  '103': [rec('MIDDLE')],
  '99': [rec('MIDDLE', false), rec('UTILITY')],
  '222': [rec('BOTTOM')],
  '86': [rec('TOP')],
};

describe('rol de la partida', () => {
  it('deduce la jungla en personalizadas, aunque el juego no diga la posición', () => {
    expect(inferTeamPositions([{ championKey: '64', spells: ['SummonerFlash', 'SummonerDot'] }], recs)).toEqual(['JUNGLE']);
    // Aplastar manda sobre el rol habitual del campeón y sobre una posición mal informada.
    expect(inferTeamPositions([{ championKey: '103', spells: [4, 11], position: 'MIDDLE' }], recs)).toEqual(['JUNGLE']);
    expect(inferTeamPositions([{ championKey: '103', spells: ['S5_SummonerSmiteDuel'] }], recs)).toEqual(['JUNGLE']);
  });

  it('reparte un equipo completo sin repetir posición', () => {
    const team = [
      { championKey: '103', spells: ['SummonerFlash'] },
      { championKey: '99', spells: ['SummonerFlash'], itemIds: [3865] },
      { championKey: '64', spells: ['SummonerFlash'] },
      { championKey: '86', spells: ['SummonerSmite'] },
      { championKey: '222', spells: ['SummonerHeal'] },
    ];
    expect(inferTeamPositions(team, recs)).toEqual(['MIDDLE', 'UTILITY', 'TOP', 'JUNGLE', 'BOTTOM']);
  });

  it('respeta lo que dice el juego y no inventa sin pistas', () => {
    expect(inferTeamPositions([{ championKey: '64', position: 'TOP', spells: ['SummonerFlash'] }], recs)).toEqual(['TOP']);
    expect(inferTeamPositions([{ championKey: '999' }], recs)).toEqual([null]);
  });
});

const item = (id: number, extra: Partial<MetaItem> = {}) => ({ id, name: String(id), gold: 450, tags: [], from: [], into: [], maps: {}, ...extra }) as unknown as MetaItem;
const byId = Object.fromEntries([1055, 1101, 1102, 1103, 2003, 3865].map((id) => [id, item(id)]));
const champ = (tags: string[]) => ({ tags }) as Champ;
const ids = (list: MetaItem[]) => list.map((x) => x.id);

describe('salida y build por rol', () => {
  it('pone la mascota en jungla, el Atlas en soporte y ninguno en línea', () => {
    const doran = [byId[1055], byId[2003]];
    expect(ids(startersForRole(doran, 'JUNGLE', champ(['Fighter']), byId))).toEqual([1101, 2003]);
    expect(ids(startersForRole(doran, 'JUNGLE', champ(['Tank']), byId))).toEqual([1103, 2003]);
    expect(ids(startersForRole([byId[1102]], 'JUNGLE', champ(['Tank']), byId))).toEqual([1102]);
    expect(ids(startersForRole(doran, 'UTILITY', champ(['Support']), byId))).toEqual([3865, 2003, 2003]);
    expect(ids(startersForRole([byId[1101], byId[1055]], 'TOP', champ(['Fighter']), byId))).toEqual([1055]);
  });

  it('la ruta solo admite objetos terminados', () => {
    const ok = (extra: Partial<MetaItem>, id = 9000) => isFinished(item(id, extra));
    expect(ok({ gold: 3000 })).toBe(true);
    expect(ok({ gold: 1100, tags: ['Boots'] })).toBe(true);
    // Mejora gratuita del Atlas, guardián de control, botas básicas y mascota de jungla.
    expect([ok({ gold: 400 }, 3877), ok({ gold: 75, tags: ['Consumable'] }), ok({ gold: 300, tags: ['Boots'] }), ok({ gold: 450 }, 1101)]).toEqual([false, false, false, false]);
    expect(isFinished(undefined)).toBe(false);
  });

  it('cambia de estilo solo si las runas elegidas son de otro estilo', () => {
    const v = (id: string) => ({ id }) as LiveVariant;
    const all = [v('opgg'), v('lethality'), v('tank')];
    expect(variantForKeystone(all, 8010, 8010)).toBe('opgg');
    expect(variantForKeystone(all, 8112, 8010)).toBe('lethality');
    expect(variantForKeystone(all, 8437, 8010)).toBe('tank');
    expect(variantForKeystone(all, 8112, 8128)).toBe('opgg');
    expect(variantForKeystone([v('opgg')], 8112, 8010)).toBe('opgg');
  });

  it('el HUD sigue la ruta elegida en su orden exacto, sin colar objetos', () => {
    const map = Object.fromEntries(
      [item(1, { gold: 3000 }), item(2, { gold: 1100, tags: ['Boots'] }), item(3, { gold: 3000 }), item(4, { gold: 2900 }), item(5, { gold: 2500, tags: ['SpellBlock'] })].map((x) => [x.id, x]),
    );
    const mage = { tags: ['Mage'], magic: 9, attack: 1, kills: 12 };
    const next = (ownedIds: number[]) =>
      computeBuyPlan({ gold: 0, gameTime: 500, ownedIds, coreIds: [], pathIds: [1, 2, 3, 4], situationalIds: [5], enemies: [mage], itemsById: map })?.target.id;
    expect([next([]), next([1]), next([1, 2]), next([1, 2, 3]), next([1, 2, 3, 4])]).toEqual([1, 2, 3, 4, 5]);
  });

  it('una pieza suelta no altera el orden elegido; un objeto casi hecho sí', () => {
    const map = Object.fromEntries(
      [item(1, { gold: 3000 }), item(2, { gold: 3000, from: ['20', '21'] }), item(20, { gold: 900, into: ['2'] }), item(21, { gold: 900, into: ['2'] })].map((x) => [x.id, x]),
    );
    const next = (ownedIds: number[]) => computeBuyPlan({ gold: 0, gameTime: 500, ownedIds, coreIds: [], pathIds: [1, 2], itemsById: map })?.target.id;
    expect(next([20])).toBe(1);
    expect(next([20, 21])).toBe(2);
  });

  it('la elección caduca y no vale para otro campeón o mapa', () => {
    const b = parseActiveBuild('{"champId":"LeeSin","mapId":11,"position":"TOP","at":1000}');
    expect(matchBuild(b, 'LeeSin', 11, 2000)?.position).toBe('TOP');
    expect(matchBuild(b, 'LeeSin', 12, 2000)).toBeNull();
    expect(matchBuild(b, 'Vi', 11, 2000)).toBeNull();
    expect(matchBuild(b, 'LeeSin', 11, 1000 + 4 * 3600_000)).toBeNull();
    expect(parseActiveBuild('{roto')).toBeNull();
  });
});

describe('habilidad recomendada', () => {
  const order = ['Q', 'E', 'W', 'Q', 'Q', 'R', 'Q', 'E', 'Q', 'E', 'R', 'E', 'E', 'W', 'W'];
  const next = (lv: number, a: { Q: number; W: number; E: number; R: number }) => computeNextSkillKey(lv, order, ['Q', 'E', 'W'], a)?.key ?? null;

  it('propone lo que falta si te desviaste del orden', () => {
    expect(next(3, { Q: 1, W: 0, E: 1, R: 0 })).toBe('W');
    expect(next(3, { Q: 1, W: 1, E: 0, R: 0 })).toBe('E');
    expect(next(8, { Q: 4, W: 1, E: 1, R: 1 })).toBe('E');
  });

  it('nunca marca una habilidad que el juego no deja subir', () => {
    for (let lv = 1; lv <= 18; lv++) {
      const a = { Q: 0, W: 0, E: 0, R: 0 };
      for (let l = 1; l <= lv; l++) {
        const k = next(l, a)!;
        expect(k, `nivel ${l}`).not.toBeNull();
        expect(a[k] + 1).toBeLessThanOrEqual(k === 'R' ? (l >= 16 ? 3 : l >= 11 ? 2 : l >= 6 ? 1 : 0) : Math.ceil(l / 2));
        a[k]++;
      }
      expect(next(lv, a)).toBeNull();
    }
  });
});

it('el anillo del objetivo se llena durante los cinco minutos previos', () => {
  const dragon = (gameTime: number, last: number | null) => computeMapTimers({ gameTime, mapId: 11, lastDragonKillAt: last }).find((t) => t.id === 'dragon')!;
  expect(dragon(1000, 1000).progress).toBe(0);
  expect(dragon(1150, 1000).progress).toBeCloseTo(0.5);
  expect(dragon(1300, 1000)).toMatchObject({ progress: 1, status: 'ready' });
});
