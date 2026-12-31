import type { MetaItem } from '../data/meta';
import { clash } from './itemGroups';
import { isSupportItem, isSupportUpgrade, SUPPORT_READY } from './roles';

/**
 * Decide qué comprar ahora: sigue la ruta del meta, pero se adapta a lo que ya llevas,
 * al minuto de partida, a tu oro y a los rivales que van por delante.
 */

export type BuyItem = Pick<MetaItem, 'id' | 'name' | 'gold'> & Partial<MetaItem>;
type ItemMap = Record<number, BuyItem>;

export interface EnemyThreat {
  tags: string[];
  magic: number;
  attack: number;
  kills: number;
  healer?: boolean;
}

export interface BuyInput {
  gold: number;
  gameTime: number;
  ownedIds: number[];
  starterIds?: number[];
  coreIds: number[];
  bootsId?: number | null;
  situationalIds?: number[];
  /** Build elegida, en orden y con las botas incluidas: se sigue tal cual. */
  pathIds?: number[];
  enemies?: EnemyThreat[];
  mapId?: number;
  /** Objetos que caben en la build final (`buildSlots`). */
  slots?: number;
  itemsById: ItemMap | undefined;
}

export interface BuyPlan {
  kind: 'starter' | 'item';
  /** Objeto que se está construyendo (el primero del lote en la compra inicial). */
  target: BuyItem;
  /** Lo que alcanza a comprar con el oro actual. */
  buyNow: BuyItem[];
  /** Oro que falta para terminar el objeto, descontando lo que ya llevas. */
  remaining: number;
  /** Parte del objeto ya pagada o cubierta por tu oro, de 0 a 1. */
  progress: number;
  ready: boolean;
  reason: string;
  /** Mejora gratuita del objeto de soporte que ya se puede elegir en la tienda. */
  upgrade?: BuyItem;
}

/** Las botas que regala la runa Calzado Mágico valen lo mismo que las básicas al mejorarlas. */
const MAGIC_BOOTS = 2422;
const BASIC_BOOTS = 1001;

const isBoots = (it: BuyItem | undefined) => Boolean(it?.tags?.includes('Boots'));
const isMinor = (it: BuyItem | undefined) => !it || Boolean(it.tags?.some((t) => t === 'Trinket' || t === 'Consumable'));
const children = (map: ItemMap, id: number) => (map[id]?.from ?? []).map(Number).filter((c) => map[c]);

/** `true` si `owned` es el objeto o una mejora construida a partir de él. */
function includes(map: ItemMap, owned: number, target: number, depth = 0): boolean {
  return owned === target || (depth < 5 && children(map, owned).some((c) => includes(map, c, target, depth + 1)));
}

/** Ya tienes el objeto (o una mejora suya) en el inventario. */
export const ownsItem = (map: ItemMap, owned: number[], id: number): boolean =>
  // Cualquier forma final del objeto de soporte cierra ese hueco, aunque no sea la recomendada.
  isSupportUpgrade(id) ? owned.some(isSupportUpgrade) : owned.some((o) => includes(map, o, id));

/** Objeto que ya no deja su hueco: terminado, botas mejoradas o el de soporte en cualquiera de sus fases. */
const fillsSlot = (map: ItemMap, id: number) =>
  isSupportItem(id) || (!isMinor(map[id]) && (isBoots(map[id]) ? map[id].gold > 500 : map[id].gold >= 1600));

/** Oro que falta por pagar y componentes pendientes; cada pieza del inventario se descuenta una sola vez. */
function remainingFor(map: ItemMap, id: number, owned: number[]): { cost: number; missing: { item: BuyItem; cost: number }[] } {
  const pool = [...owned];
  const missing: { item: BuyItem; cost: number }[] = [];
  const walk = (node: number, depth: number): number => {
    let covered = 0;
    for (const c of children(map, node)) {
      const at = pool.indexOf(c);
      if (at >= 0) {
        pool.splice(at, 1);
        covered += map[c].gold;
      } else if (depth < 5) {
        const inner = walk(c, depth + 1);
        missing.push({ item: map[c], cost: map[c].gold - inner });
        covered += inner;
      }
    }
    return covered;
  };
  return { cost: Math.max(0, map[id].gold - walk(id, 0)), missing };
}

/** Puntúa los situacionales según quién amenaza más en esta partida. */
export function rankSituational(ids: number[], enemies: EnemyThreat[], map: ItemMap): { id: number; score: number; reason: string }[] {
  let ap = 0;
  let ad = 0;
  let tanks = 0;
  let healing = 0;
  for (const e of enemies) {
    const weight = 1 + Math.min(e.kills, 12) * 0.18;
    if (e.magic > e.attack) ap += weight;
    else ad += weight;
    if (e.tags.includes('Tank')) tanks++;
    if (e.healer) healing += weight;
  }
  const total = ap + ad || 1;
  return ids
    .filter((id) => map[id])
    .map((id, i) => {
      const it = map[id];
      const tags = it.tags ?? [];
      const text = `${it.description ?? ''} ${it.plaintext ?? ''}`;
      let score = -i * 0.05;
      let reason = 'Situacional más usado';
      const add = (points: number, why: string) => {
        if (points > score) reason = why;
        score = Math.max(score, points);
      };
      if (enemies.length) {
        if (healing > 0 && /heridas graves|grievous/i.test(text)) add(1.6 + healing * 0.2, 'Corta su curación');
        if (tags.includes('SpellBlock') && ap / total >= 0.5) add(1 + ap / total, 'Contra su daño mágico');
        if (tags.includes('Armor') && ad / total >= 0.6) add(0.9 + ad / total, 'Contra su daño físico');
        if (tanks >= 2 && (tags.includes('ArmorPenetration') || tags.includes('MagicPenetration'))) add(1.5 + tanks * 0.1, 'Contra sus tanques');
      }
      return { id, score, reason };
    })
    .sort((a, b) => b.score - a.score);
}

export function computeBuyPlan(input: BuyInput): BuyPlan | null {
  const map = input.itemsById;
  if (!map) return null;
  const gold = Math.max(0, Math.floor(input.gold));
  const mapId = String(input.mapId ?? 11);
  const owned = input.ownedIds.filter((id) => id > 0).map((id) => (id === MAGIC_BOOTS && map[BASIC_BOOTS] ? BASIC_BOOTS : id));
  const real = owned.filter((id) => !isMinor(map[id]));
  const has = (id: number) => owned.some((o) => includes(map, o, id));

  const starter = (input.starterIds ?? []).map((id) => map[id]).filter(Boolean);
  if (!real.length && input.gameTime < 100 && starter.length) {
    const cost = starter.reduce((s, it) => s + it.gold, 0);
    return { kind: 'starter', target: starter[0], buyNow: starter, remaining: Math.max(0, cost - gold), progress: 1, ready: true, reason: 'Compra inicial' };
  }

  // El objeto de soporte no se compra: sube solo y la forma final se elige gratis al completar la misión.
  const supportId = (input.pathIds ?? []).find((id) => isSupportUpgrade(id) && map[id]);
  const upgrade = supportId && owned.includes(SUPPORT_READY) ? map[supportId] : undefined;
  // Con todos los huecos ocupados no queda nada que comprar.
  if (owned.filter((id) => fillsSlot(map, id)).length >= (input.slots ?? 6)) return null;

  const chosen = (input.pathIds ?? []).filter((id) => map[id] && !isSupportUpgrade(id));
  const ownsBoots = owned.some((id) => isBoots(map[id]) && map[id].gold > 500);
  const bootsId = chosen.find((id) => isBoots(map[id])) ?? input.bootsId;
  const boots = bootsId && map[bootsId] && !ownsBoots ? bootsId : null;
  const core = (chosen.length ? chosen : input.coreIds).filter((id) => map[id] && !isBoots(map[id]));
  const situational = rankSituational((input.situationalIds ?? []).filter((id) => !core.includes(id) && !isBoots(map[id]) && !isSupportUpgrade(id)), input.enemies ?? [], map);
  const why = new Map(situational.map((s) => [s.id, s.reason]));

  const path = [...core];
  if (boots) {
    // Botas tras el primer objeto; antes si la partida avanza y todavía no hay ninguna.
    const late = input.gameTime > 600 && !owned.some((id) => isBoots(map[id]));
    path.splice(late ? 0 : 1, 0, boots);
    if (late) why.set(boots, 'Vas tarde con las botas');
  }
  const threat = situational[0];
  if (!chosen.length && threat && threat.score >= 1.5 && core.length > 2) path.splice(path.indexOf(core[2]), 0, threat.id);
  for (const s of situational) if (!path.includes(s.id)) path.push(s.id);

  // El juego no deja comprar un objeto que choca con otro que ya llevas.
  const blocked = (id: number) => owned.some((o) => clash(o, id));
  const pending = path.filter((id) => !has(id) && !blocked(id) && map[id].gold >= 250);
  const invested = (id: number) => map[id].gold - remainingFor(map, id, real).cost;
  let targetId: number | undefined = pending[0];
  let reason = targetId ? (why.get(targetId) ?? (isBoots(map[targetId]) ? 'Botas de la build' : 'Siguiente de tu build')) : '';

  // Si ya llevas piezas de otro objeto de la build, se termina ese primero.
  const base = targetId ? invested(targetId) : 0;
  const started = pending.map((id) => ({ id, paid: invested(id) })).sort((a, b) => b.paid - a.paid)[0];
  // Con una build elegida hace falta llevarlo bastante avanzado: una pieza suelta no cambia el orden.
  const enough = chosen.length && started ? started.paid >= map[started.id].gold * 0.4 : true;
  if (started && enough && started.id !== targetId && started.paid >= base + 300) {
    targetId = started.id;
    reason = 'Ya llevas sus componentes';
  } else if (!started || started.paid === 0) {
    // Build propia: busca qué objeto completo encaja con los componentes que has comprado.
    const parts = real.filter((id) => (map[id].into?.length ?? 0) > 0 && !isBoots(map[id]));
    if (parts.length) {
      const own = Object.values(map)
        .filter((it) => it.gold >= 2000 && !it.into?.length && it.purchasable !== false && it.maps?.[mapId] !== false && !has(it.id) && !blocked(it.id))
        .map((it) => ({ id: it.id, paid: invested(it.id) }))
        .filter((x) => x.paid >= 800 && x.paid / map[x.id].gold >= 0.35)
        .sort((a, b) => b.paid / map[b.id].gold - a.paid / map[a.id].gold)[0];
      if (own) {
        targetId = own.id;
        reason = 'Según lo que estás armando';
      }
    }
  }
  if (!targetId) return null;

  const target = map[targetId];
  const { cost, missing } = remainingFor(map, targetId, real);
  const ready = cost <= gold;
  const buyNow: BuyItem[] = [];
  if (ready) {
    buyNow.push(target);
  } else {
    // Mayor pieza que alcance y luego lo que quepa. No se repite una pieza que ya incluye a otra elegida.
    let left = gold;
    const queue = [...missing].sort((a, b) => b.cost - a.cost);
    for (const part of queue) {
      if (part.cost > left || part.cost <= 0 || buyNow.length >= 3) continue;
      const taken = buyNow.filter((b) => includes(map, b.id, part.item.id)).length;
      const needed = queue.filter((q) => q.item.id === part.item.id).length;
      if (taken >= needed) continue;
      if (taken > 0 && buyNow.some((b) => b.id !== part.item.id && includes(map, b.id, part.item.id))) continue;
      buyNow.push(part.item);
      left -= part.cost;
    }
  }
  return {
    kind: 'item',
    target,
    buyNow,
    remaining: Math.max(0, cost - gold),
    progress: Math.min(1, (target.gold - cost + Math.min(gold, cost)) / target.gold),
    ready,
    reason,
    ...(upgrade && { upgrade }),
  };
}
