import { describe, expect, it } from 'vitest';
import type { TrackerSummonerData } from '../src/bridge/client';
import { computeBuyPlan, rankSituational, type BuyItem } from '../src/core/buy';
import { counterEdge, guessLaneOpponent } from '../src/core/picks';
import { mergePublicProfile } from '../src/core/profileCache';
import { buildRuneOptions } from '../src/core/runes';
import { mergeSettings } from '../src/core/types';
import type { Champ } from '../src/data/ddragon';

const list: BuyItem[] = [
  { id: 1001, name: 'Botas', gold: 300, tags: ['Boots'], into: ['3111'] },
  { id: 3111, name: 'Botas de mercurio', gold: 1250, tags: ['Boots'], from: ['1001'] },
  { id: 10, name: 'Espada', gold: 350, into: ['20'] },
  { id: 20, name: 'Martillo', gold: 1100, from: ['10', '10'], into: ['100'] },
  { id: 100, name: 'Núcleo 1', gold: 3000, from: ['20', '10'], tags: ['Damage'] },
  { id: 30, name: 'Capa', gold: 900, into: ['200'] },
  { id: 200, name: 'Núcleo 2', gold: 2900, from: ['30'], tags: ['Damage'] },
  { id: 300, name: 'Núcleo 3', gold: 3000 },
  { id: 400, name: 'Antimagia', gold: 2800, tags: ['SpellBlock'] },
  { id: 500, name: 'Antiheridas', gold: 2500, description: 'Aplica Heridas graves' },
  { id: 40, name: 'Arco', gold: 1300, into: ['600'] },
  { id: 600, name: 'Fuera de la build', gold: 3100, from: ['40'], into: [], purchasable: true },
  { id: 3340, name: 'Tótem', gold: 0, tags: ['Trinket'] },
  { id: 1055, name: 'Hoja de Doran', gold: 450 },
  { id: 2003, name: 'Poción', gold: 50, tags: ['Consumable'] },
];
const itemsById = Object.fromEntries(list.map((it) => [it.id, it]));
const base = { itemsById, coreIds: [100, 200, 300], bootsId: 3111, situationalIds: [400, 500], gameTime: 400, starterIds: [1055, 2003] };

describe('compra inteligente', () => {
  it('propone la compra inicial solo al empezar y sin objetos', () => {
    expect(computeBuyPlan({ ...base, gameTime: 10, gold: 500, ownedIds: [3340] })).toMatchObject({ kind: 'starter' });
    expect(computeBuyPlan({ ...base, gold: 500, ownedIds: [3340] })?.kind).toBe('item');
  });

  it('empieza por el primer objeto, no por las botas, y dice qué piezas alcanzan', () => {
    const plan = computeBuyPlan({ ...base, gold: 1200, ownedIds: [1055] })!;
    expect(plan.target.id).toBe(100);
    expect(plan.buyNow.map((b) => b.id)).toEqual(['20'].map(Number));
    expect(plan.remaining).toBe(1800);
  });

  it('no recomienda dos veces una pieza ya comprada', () => {
    const plan = computeBuyPlan({ ...base, gold: 400, ownedIds: [20] })!;
    expect(plan.buyNow.map((b) => b.id)).toEqual([10]);
    expect(plan.remaining).toBe(1500);
  });

  it('termina antes lo que ya se está armando', () => {
    expect(computeBuyPlan({ ...base, gold: 0, ownedIds: [30] })).toMatchObject({ target: { id: 200 }, reason: 'Ya llevas sus componentes' });
    expect(computeBuyPlan({ ...base, gold: 0, ownedIds: [40] })).toMatchObject({ target: { id: 600 }, reason: 'Según lo que estás armando' });
  });

  it('coloca las botas tras el primer objeto y las adelanta si el jugador va tarde', () => {
    expect(computeBuyPlan({ ...base, gold: 0, ownedIds: [100] })?.target.id).toBe(3111);
    expect(computeBuyPlan({ ...base, gameTime: 900, gold: 0, ownedIds: [] })?.target.id).toBe(3111);
  });

  it('ordena los situacionales por la amenaza real', () => {
    const mage = { tags: ['Mage'], magic: 9, attack: 2, kills: 8 };
    const fighter = { tags: ['Fighter'], magic: 2, attack: 8, kills: 0 };
    expect(rankSituational([500, 400], [mage, fighter], itemsById)[0]).toMatchObject({ id: 400, reason: 'Contra su daño mágico' });
    expect(rankSituational([400, 500], [{ ...fighter, healer: true, kills: 5 }], itemsById)[0].id).toBe(500);
  });
});

const champ = (id: string, key: string) => ({ id, key, name: id, tags: ['Fighter'], info: { attack: 8, defense: 5, magic: 2 } }) as unknown as Champ;
const rec = (position: string, isDefaultPosition: boolean) => ({ position, isDefaultPosition, mapId: 11, perkIds: [8005, 1, 2, 3, 4, 5, 5008, 5008, 5001], primaryPerkStyleId: 8000, secondaryPerkStyleId: 8400, summonerSpellIds: [4, 14] });

describe('picks y runas', () => {
  it('deduce el rival de línea por su posición habitual', () => {
    const recs = { '1': [rec('JUNGLE', true)], '2': [rec('TOP', true)] };
    const enemies = [champ('A', '1'), champ('B', '2')];
    expect(guessLaneOpponent(enemies, 'TOP', recs)?.id).toBe('B');
    expect(guessLaneOpponent(enemies, 'SUPPORT', recs)).toBeUndefined();
  });

  it('invierte la tasa del rival y descarta muestras pequeñas', () => {
    expect(counterEdge({ '9': { play: 4000, winRate: 0.45 } }, '9')?.winRate).toBeCloseTo(0.55);
    expect(counterEdge({ '9': { play: 4000, winRate: 0.45 } }, '9')!.edge).toBeGreaterThan(0.04);
    expect(counterEdge({ '9': { play: 10, winRate: 0 } }, '9')).toBeNull();
  });

  it('solo antepone las runas del duelo cuando la muestra es fiable', () => {
    const page = (keystone: number, play: number) => ({ primaryStyleId: 8000, primaryIds: [keystone, 1, 2, 3], secondaryStyleId: 8400, secondaryIds: [4, 5], statModIds: [5008, 5008, 5001], play, win: play / 2 });
    const run = (play: number) =>
      buildRuneOptions({
        matchup: { runes: null, runePages: [page(8010, play)] } as never,
        opponentName: 'B',
        build: { runes: page(8112, 9000) } as never,
        meta: null,
        champKey: '1',
        mapId: 11,
      }).map((o) => o.primaryIds[0]);
    expect(run(500)).toEqual([8010, 8112]);
    expect(run(60)).toEqual([8112, 8010]);
    expect(run(5)).toEqual([8112]);
  });

  it('contra un rival antepone la página que más gana, no la más jugada', () => {
    const page = (keystone: number, play: number, wr: number) => ({ primaryStyleId: 8000, primaryIds: [keystone, 1, 2, 3], secondaryStyleId: 8400, secondaryIds: [4, 5], play, win: play * wr });
    const order = buildRuneOptions({
      matchup: { runes: null, runePages: [page(8010, 452, 0.427), page(8230, 161, 0.534), page(8437, 45, 0.6)] } as never,
      build: null,
      meta: null,
      champKey: '1',
      mapId: 11,
    }).map((o) => o.primaryIds[0]);
    expect(order).toEqual([8437, 8230, 8010]);
  });
});

describe('perfil con LoL cerrado y migración del HUD', () => {
  it('añade las partidas nuevas sin duplicar las que ya venían del cliente', () => {
    const m = (id: string, at: number, k: number) => ({ id, at, championKey: '1', k, d: 1, a: 1 });
    const saved = { source: 'lcu', riotId: 'Jugador#TST', level: 10, solo: null, flex: null, matches: [m('100', 1_000_000, 5)] };
    const fresh = { level: 11, solo: null, flex: null, matches: [m('x', 1_600_000, 5), m('y', 99_000_000, 7)] };
    const merged = mergePublicProfile(saved as never, fresh as unknown as TrackerSummonerData);
    expect(merged.matches.map((x) => x.id)).toEqual(['y', '100']);
    expect(merged.level).toBe(11);
  });

  it('descarta una sola vez los desvíos hechos para la geometría anterior', () => {
    const old = mergeSettings({ overlay: { skillOffsetX: 40 } } as never);
    expect(old.overlay.skillOffsetX).toBe(0);
    const next = mergeSettings({ overlay: { ...old.overlay, skillOffsetX: 12, hudPos: { buy: { x: 0.1, y: 0.2 } } } } as never);
    expect(next.overlay).toMatchObject({ skillOffsetX: 12, hudPos: { buy: { x: 0.1, y: 0.2 } } });
  });
});
