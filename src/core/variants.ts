import type { OpggBuildData } from '../bridge/client';
import type { Champ } from '../data/ddragon';
import type { MetaData, MetaItem } from '../data/meta';
import { archetypeOf, recommendBuildVariants, type BuildPlan, type BuildVariant } from './builds';
import { compatible } from './itemGroups';
import { buildSlots, isSupportUpgrade, JUNGLE_PETS, toLanePos, WORLD_ATLAS, type LanePos } from './roles';

export type LiveVariant = BuildVariant & { wr?: number; games?: number };

/** Objeto terminado: descarta guardianes, pociones, totems y componentes sueltos de las partidas de pros. */
export const isFinished = (it: MetaItem | undefined): it is MetaItem =>
  Boolean(it) && !it!.tags.some((t) => t === 'Consumable' || t === 'Trinket') && (it!.tags.includes('Boots') ? it!.gold > 500 : it!.gold >= 1600 && !JUNGLE_PETS.includes(it!.id));

const POTION = 2003;

/** Garantiza que la salida incluya lo que el rol exige: mascota en jungla, Atlas en soporte y ninguno de ellos en línea. */
export function startersForRole(items: MetaItem[], position: LanePos | null, champ: Champ, byId: Record<number, MetaItem>): MetaItem[] {
  const isPet = (it: MetaItem) => JUNGLE_PETS.includes(it.id);
  const potion = byId[POTION];
  if (position === 'JUNGLE') {
    if (items.some(isPet)) return items;
    const [ember, gust, moss] = JUNGLE_PETS;
    const tags = champ.tags;
    const pet = byId[tags[0] === 'Tank' ? moss : tags.includes('Marksman') || tags[0] === 'Assassin' ? gust : ember] ?? JUNGLE_PETS.map((id) => byId[id]).find(Boolean);
    return pet ? [pet, ...(potion ? [potion] : [])] : items;
  }
  if (position === 'UTILITY') {
    if (items.some((it) => it.id === WORLD_ATLAS) || !byId[WORLD_ATLAS]) return items;
    return [byId[WORLD_ATLAS], ...(potion ? [potion, potion] : [])];
  }
  const lane = items.filter((it) => !isPet(it) && it.id !== WORLD_ATLAS);
  return lane.length ? lane : items;
}

/** Por debajo, un porcentaje de victorias es azar y una build no representa al alto elo. */
const MIN_GAMES_FOR_RATE = 30;
const MIN_GAMES_FOR_ALT = 20;

/** Forma final del objeto de soporte: la que de verdad se usa con el campeón o, sin ese dato, la que encaja con su estilo. */
export function supportUpgradeFor(used: number[], champ: Champ, byId: Record<number, MetaItem>): MetaItem | null {
  const known = used.find((id) => isSupportUpgrade(id) && byId[id]);
  if (known) return byId[known];
  const [tag] = champ.tags;
  // Protector: Tejesueños. Tanque: Oposición Celestial. Mago: Zaz'Zak. Quien pega con básicos: Canción de Sangre.
  const style = archetypeOf(champ) === 'tank' ? 3869 : tag === 'Support' ? 3870 : tag === 'Mage' ? 3871 : 3877;
  return byId[style] ?? null;
}

const isBoot = (it: MetaItem) => it.tags.includes('Boots');

/** Las botas de nivel 3 son un premio de misión: en la ruta van las que se compran. */
const buyableBoots = (it: MetaItem, byId: Record<number, MetaItem>): MetaItem =>
  it.from.map((id) => byId[Number(id)]).find((p) => p && isBoot(p) && p.gold > 500) ?? it;

/**
 * Objetos finales según el rol: el de soporte ocupa un hueco y el tirador tiene uno más. Descarta los que el juego
 * no deja llevar juntos y rellena con las alternativas (`filler` va al final).
 */
export function completedForRole(plan: Pick<BuildPlan, 'completed' | 'situational'>, position: LanePos | null, support: MetaItem | null, filler: MetaItem[] = []): MetaItem[] {
  const first = position === 'UTILITY' && support ? [support] : [];
  const rest = plan.completed.filter((it) => !isSupportUpgrade(it.id));
  const extra = [...plan.situational.map((s) => s.item), ...filler].filter((it) => !isBoot(it) && !isSupportUpgrade(it.id));
  return compatible([...first, ...rest, ...extra]).slice(0, buildSlots(position));
}

/** Estilos de build disponibles: los datos reales del parche primero y, en modos informales, rutas alternativas. */
export function buildVariants(input: {
  champ: Champ;
  meta: MetaData;
  build: OpggBuildData | null;
  enemies: Champ[];
  opponent?: Champ;
  mapId: number;
  queueName?: string | null;
  position?: string | null;
}): LiveVariant[] {
  const { champ, meta, build, enemies, opponent, mapId, queueName } = input;
  const byId = meta.itemsById;
  const lane = mapId === 11 ? toLanePos(input.position) : null;
  /** `used`: objetos de esa build en concreto, por si llevaba otra mejora de soporte que la habitual. */
  const forRole = (v: LiveVariant, used: number[] = []): LiveVariant => {
    const support = lane === 'UTILITY' ? supportUpgradeFor([...used, ...(build?.extraItems ?? [])], champ, byId) : null;
    const starting = mapId === 11 ? startersForRole(v.plan.starting, lane, champ, byId) : v.plan.starting;
    return { ...v, plan: { ...v.plan, starting, completed: completedForRole(v.plan, lane, support, list[0]?.plan.completed ?? base.completed) } };
  };
  const baseVariants = recommendBuildVariants(champ, meta.items, enemies, mapId, opponent, queueName);
  if (!baseVariants.length) return [];
  const base = baseVariants[0].plan;
  const onMap = (it: MetaItem | undefined): it is MetaItem => Boolean(it && it.maps[String(mapId)] !== false);
  const list: LiveVariant[] = [];

  if (build?.core?.ids.length) {
    const starters = (build.starter?.ids ?? []).map((id) => byId[id]).filter(onMap);
    const extras = build.extraItems.map((id) => byId[id]).filter(onMap).filter(isFinished);
    const fromCore = (coreIds: number[], bootId: number | undefined, id: string, label: string, subtitle: string, wr?: number, games?: number): LiveVariant => {
      const all = coreIds.map((cid) => byId[cid]).filter(onMap).filter(isFinished);
      const core = all.filter((it) => !isBoot(it));
      const worn = (bootId && onMap(byId[bootId]) ? byId[bootId] : all.find(isBoot)) ?? base.boots?.item ?? null;
      const boots = worn && buyableBoots(worn, byId);
      const completed = [
        ...core.slice(0, 1),
        ...(boots ? [boots] : []),
        ...core.slice(1),
        ...extras.filter((e) => !isBoot(e) && !core.includes(e)),
        ...base.situational.map((s) => s.item),
      ];
      const situational = [
        ...extras.map((item) => ({ item, reason: mapId === 12 ? 'Recomendado en ARAM' : 'Popular en el parche' })),
        ...base.situational.filter((s) => !extras.some((e) => e.id === s.item.id)),
      ].slice(0, 12);
      let levels = base.abilityOrder.levels;
      if (build.skills?.order.length) {
        levels = build.skills.order.slice(0, 18);
        while (levels.length < 18) levels.push(base.abilityOrder.levels[levels.length] ?? 'W');
      }
      const plan: BuildPlan = {
        archetype: base.archetype,
        starting: starters.length ? starters : base.starting,
        buildOrder: base.buildOrder,
        boots: boots ? { item: boots, reason: 'Botas más usadas en el parche' } : base.boots,
        core: core.length ? core.map((item) => ({ item, reason: 'Núcleo del parche' })) : base.core,
        completed: compatible(completed).slice(0, 6),
        situational,
        abilityOrder: { priority: build.skills?.priority ?? base.abilityOrder.priority, levels },
      };
      const rate = games != null && games < MIN_GAMES_FOR_RATE ? undefined : wr;
      return forRole({ id, label, subtitle, tag: 'META', wr: rate, games, plan }, coreIds);
    };
    const games = (n: number) => `${n.toLocaleString('es')} partidas`;
    list.push(fromCore(build.core.ids, build.boots?.ids[0], 'opgg', 'Más jugada', games(build.core.play), Math.round(build.core.winRate * 100), build.core.play));
    const alt = build.altCore;
    if (alt?.core?.ids.length && alt.core.play >= MIN_GAMES_FOR_ALT) {
      list.push(fromCore(alt.core.ids, alt.boots?.ids[0] ?? build.boots?.ids[0], 'opgg-master', 'Alto elo', `${games(alt.core.play)} · Maestro+`, Math.round(alt.core.winRate * 100), alt.core.play));
    }
    for (const [idx, pro] of (build.proBuilds ?? []).entries()) {
      if (pro.items.filter((id) => isFinished(byId[id])).length < 2) continue;
      list.push(fromCore(pro.items, undefined, `pro-${idx}`, `Pro · ${pro.name}`, `${pro.tier} ${pro.lp} PL · ${pro.k}/${pro.d}/${pro.a} (${pro.win ? 'Victoria' : 'Derrota'})`));
    }
  }

  const seen = new Set<string>();
  const out: LiveVariant[] = [];
  for (const v of [...list, ...baseVariants]) {
    if (!v.id.startsWith('pro-')) {
      if (list.length && v.id === 'meta') continue;
      const key = v.plan.core.map((c) => c.item.id).slice(0, 3).sort((a, b) => a - b).join(',');
      if (key && seen.has(key)) continue;
      seen.add(key);
    }
    // Las rutas alternativas conservan el orden de habilidades y la salida reales del rol.
    const real = list[0]?.plan;
    out.push(list.includes(v) ? v : forRole(real ? { ...v, plan: { ...v.plan, abilityOrder: real.abilityOrder, starting: real.starting } } : v));
  }
  return out;
}

type RuneStyle = 'burst' | 'sustain' | 'tank' | 'poke';
const KEYSTONE_GROUP: Record<number, RuneStyle> = {
  8112: 'burst', 8128: 'burst', 9923: 'burst', 8369: 'burst',
  8005: 'sustain', 8008: 'sustain', 8010: 'sustain', 8021: 'sustain',
  8437: 'tank', 8439: 'tank', 8465: 'tank',
  8214: 'poke', 8229: 'poke', 8230: 'poke',
};
const GROUP_VARIANTS: Record<RuneStyle, string[]> = {
  burst: ['lethality', 'burst', 'crit'],
  sustain: ['bruiser', 'duelist', 'onhit', 'dps', 'bruiser-ap'],
  tank: ['tank', 'heartsteel', 'tank-util', 'battlemage'],
  poke: ['ap-poke', 'lethality'],
};

/**
 * Build que acompaña a la piedra angular elegida. Mientras las runas sean del mismo estilo que las más usadas
 * manda la build con datos reales; solo cambia si eliges otro estilo y existe una ruta para él.
 */
export function variantForKeystone(variants: LiveVariant[], keystone: number | null | undefined, metaKeystone: number | null | undefined): string | null {
  const first = variants[0]?.id ?? null;
  const want = keystone ? KEYSTONE_GROUP[keystone] : undefined;
  if (!want || !metaKeystone || KEYSTONE_GROUP[metaKeystone] === want) return first;
  return GROUP_VARIANTS[want].find((id) => variants.some((v) => v.id === id)) ?? first;
}
