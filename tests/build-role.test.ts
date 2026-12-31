import { describe, expect, it } from 'vitest';
import { matchBuild, parseActiveBuild } from '../src/core/activeBuild';
import { itemBlocks } from '../src/core/autoImport';
import { computeBuyPlan, ownsItem } from '../src/core/buy';
import { clash, compatible } from '../src/core/itemGroups';
import { isLoading, liveClock } from '../src/core/live';
import { buildSlots, inferTeamPositions } from '../src/core/roles';
import { computeMapTimers, computeNextSkillKey } from '../src/core/timers';
import { completedForRole, isFinished, startersForRole, supportUpgradeFor, variantForKeystone, type LiveVariant } from '../src/core/variants';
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

describe('objeto de soporte y huecos por rol', () => {
  const shop = Object.fromEntries(
    [
      ...[3865, 3866, 3867, 3869, 3870, 3871, 3876, 3877].map((id) => item(id, { gold: 400, from: id >= 3869 ? ['3867'] : [], into: id === 3867 ? ['3869', '3870'] : [] })),
      ...[1, 2, 3, 4, 5, 6, 7].map((id) => item(id, { gold: 3000 })),
      item(1001, { gold: 300, tags: ['Boots'], into: ['3006'] }),
      item(3006, { gold: 1100, tags: ['Boots'], from: ['1001'] }),
      item(2422, { gold: 300, tags: ['Boots'], into: ['3006'] }),
      item(2003, { gold: 50, tags: ['Consumable'] }),
    ].map((x) => [x.id, x]),
  );
  const list = (...n: number[]) => n.map((id) => shop[id]);
  const fighter = { tags: ['Fighter'], info: { attack: 8, magic: 2, defense: 5 } } as unknown as Champ;
  const as = (...tags: string[]) => ({ ...fighter, tags }) as Champ;

  it('usa la mejora que se lleva de verdad y, sin datos, la del estilo del campeón', () => {
    expect(supportUpgradeFor([1, 3876, 3869], as('Mage'), shop)?.id).toBe(3876);
    expect([as('Support', 'Mage'), as('Support', 'Tank'), as('Tank'), as('Mage'), as('Marksman')].map((c) => supportUpgradeFor([1, 2], c, shop)?.id)).toEqual([3870, 3869, 3869, 3871, 3877]);
    expect(supportUpgradeFor([], as('Mage'), {})).toBeNull();
  });

  it('el soporte lleva su objeto y cinco más; el tirador, siete; el resto, seis', () => {
    const plan = { completed: list(1, 3006, 2, 3, 4, 5), situational: list(5, 6, 7).map((x) => ({ item: x, reason: '' })) };
    expect(ids(completedForRole(plan, 'UTILITY', shop[3870]))).toEqual([3870, 1, 3006, 2, 3, 4]);
    expect(ids(completedForRole(plan, 'BOTTOM', null))).toEqual([1, 3006, 2, 3, 4, 5, 6]);
    expect(ids(completedForRole(plan, 'TOP', null))).toEqual([1, 3006, 2, 3, 4, 5]);
    expect([buildSlots('BOTTOM'), buildSlots('UTILITY'), buildSlots(null)]).toEqual([7, 6, 6]);
  });

  const buy = (ownedIds: number[], slots = 6, pathIds = [3870, 1, 3006, 2, 3, 4]) => computeBuyPlan({ gold: 0, gameTime: 500, ownedIds, coreIds: [], pathIds, situationalIds: [6, 7], slots, itemsById: shop });

  it('nunca manda comprar el objeto de soporte, pero avisa cuando la mejora está lista', () => {
    expect(buy([3865])).toMatchObject({ target: { id: 1 } });
    expect(buy([3865])?.upgrade).toBeUndefined();
    expect(buy([3867])).toMatchObject({ target: { id: 1 }, upgrade: { id: 3870 } });
    expect(buy([3869, 1])?.upgrade).toBeUndefined();
    expect(ownsItem(shop, [3869], 3870)).toBe(true);
    expect(ownsItem(shop, [3867], 3870)).toBe(false);
  });

  it('con los huecos llenos no recomienda un objeto que no cabe', () => {
    expect(buy([3870, 1, 3006, 2, 3])?.target.id).toBe(4);
    expect(buy([3870, 1, 3006, 2, 3, 4, 2003])).toBeNull();
    expect(buy([1, 3006, 2, 3, 4, 5], 7, [1, 3006, 2, 3, 4, 5, 6])?.target.id).toBe(6);
  });

  it('nunca junta objetos que el juego no deja llevar a la vez', () => {
    const adc = Object.fromEntries([1, 2, 3036, 3033, 3026].map((id) => [id, item(id, { gold: 3000 })]));
    const pick = (...n: number[]) => n.map((id) => adc[id]);
    expect(ids(compatible(pick(1, 3036, 3033, 1, 3026)))).toEqual([1, 3036, 3026]);
    expect(clash(3036, 3036)).toBe(false);
    const next = computeBuyPlan({ gold: 0, gameTime: 900, ownedIds: [1, 3033, 3006], coreIds: [], pathIds: [1, 3036, 3026], itemsById: { ...adc, 3006: shop[3006] } });
    expect(next?.target.id).toBe(3026);
  });

  it('descuenta las botas regaladas por la runa', () => {
    expect(buy([1, 2422])).toMatchObject({ target: { id: 3006 }, remaining: 800 });
  });

  it('exporta la salida y la mejora de soporte sin repetir objetos', () => {
    const build = { starter: { ids: [2003, 2003] }, core: { ids: [1, 2, 3] }, boots: { ids: [3006] }, extraItems: [3871, 1, 2, 5] };
    expect(itemBlocks(build, [3865, 2003, 2003])).toEqual([
      { type: 'Inicio', items: [3865, 2003, 2003] },
      { type: 'Mejora de soporte', items: [3871] },
      { type: 'Núcleo', items: [1, 2, 3] },
      { type: 'Botas', items: [3006] },
      { type: 'Situacionales', items: [5] },
    ]);
  });
});

it('distingue la pantalla de carga de la partida en marcha', () => {
  expect(isLoading({ stage: 'loading' })).toBe(true);
  expect(isLoading({ stage: 'playing' })).toBe(false);
  expect(isLoading(null)).toBe(false);
  expect(liveClock({ stage: 'loading', gameTime: 0 })).toBe('Cargando');
  expect(liveClock({ stage: 'playing', gameTime: 65 })).toBe('1:05');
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
