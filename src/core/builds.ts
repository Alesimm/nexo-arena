import type { Champ } from '../data/ddragon';
import type { MetaItem, RuneRec } from '../data/meta';

export interface CompSummary {
  adPct: number;
  apPct: number;
  tankCount: number;
  label: string;
}

/** Analiza el balance de daño físico (AD) frente a mágico (AP) y aguante de un equipo. */
export function teamComposition(champs: Champ[]): CompSummary {
  if (!champs.length) return { adPct: 50, apPct: 50, tankCount: 0, label: 'Sin datos' };
  let ad = 0;
  let ap = 0;
  let tankCount = 0;
  for (const c of champs) {
    ad += c.info.attack;
    ap += c.info.magic;
    if (c.tags.includes('Tank') || c.info.defense >= 7) tankCount++;
  }
  const total = ad + ap || 1;
  const adPct = Math.round((ad / total) * 100);
  const apPct = 100 - adPct;
  let label = 'Composición equilibrada';
  if (adPct >= 66) label = 'Mucho daño físico (AD)';
  else if (apPct >= 66) label = 'Mucho daño mágico (AP)';
  else if (tankCount >= 2) label = 'Fuerte línea frontal';
  return { adPct, apPct, tankCount, label };
}

export interface ItemRec {
  item: MetaItem;
  reason: string;
}

export interface BuildPlan {
  archetype: string;
  starting: MetaItem[];
  buildOrder: MetaItem[];
  boots: ItemRec | null;
  core: ItemRec[];
  completed: MetaItem[];
  situational: ItemRec[];
  abilityOrder: { priority: ('Q' | 'W' | 'E')[]; levels: ('Q' | 'W' | 'E' | 'R')[] };
}

export function archetypeOf(c: Champ): 'marksman' | 'mage' | 'assassin-ap' | 'assassin-ad' | 'tank' | 'enchanter' | 'fighter' {
  const [primary, secondary] = c.tags;
  if (primary === 'Marksman') return 'marksman';
  if (primary === 'Mage') return 'mage';
  if (primary === 'Tank') return 'tank';
  if (primary === 'Support') return secondary === 'Tank' ? 'tank' : 'enchanter';
  if (primary === 'Assassin') return c.info.magic > c.info.attack ? 'assassin-ap' : 'assassin-ad';
  return 'fighter';
}

const ARCHETYPE_LABEL: Record<ReturnType<typeof archetypeOf>, string> = {
  marksman: 'Tirador (AD / Crítico)',
  mage: 'Mago (AP / Poder de Habilidad)',
  'assassin-ap': 'Asesino AP',
  'assassin-ad': 'Asesino AD / Letalidad',
  tank: 'Tanque / Vanguardia',
  enchanter: 'Soporte Encantador',
  fighter: 'Luchador / Bruiser',
};

const hasTag = (it: MetaItem, tag: string) => it.tags.includes(tag);
const isCompleted = (it: MetaItem, mapId: number) =>
  it.purchasable && it.maps[String(mapId)] !== false && it.into.length === 0 && it.gold >= 2100 && !hasTag(it, 'Boots') && !hasTag(it, 'Consumable') && !hasTag(it, 'Jungle');

function pickByIdsOrScore(
  pool: MetaItem[],
  preferredIds: number[],
  scoreFn: (it: MetaItem) => number,
  count: number,
  used: Set<number>,
): MetaItem[] {
  const out: MetaItem[] = [];
  for (const id of preferredIds) {
    if (out.length >= count) break;
    const hit = pool.find((it) => it.id === id && !used.has(it.id));
    if (hit) {
      used.add(hit.id);
      out.push(hit);
    }
  }
  if (out.length < count) {
    const rest = pool
      .filter((it) => !used.has(it.id))
      .map((it) => ({ it, s: scoreFn(it) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || b.it.gold - a.it.gold);
    for (const { it } of rest) {
      if (out.length >= count) break;
      used.add(it.id);
      out.push(it);
    }
  }
  return out;
}

/**
 * Genera una build recomendada (botas + 3 core + situacionales) usando exclusivamente objetos
 * reales y comprables del parche actual, adaptada al daño y tanques del equipo rival.
 */
export function recommendItems(champ: Champ, allItems: MetaItem[], enemyChamps: Champ[], mapId = 11): BuildPlan {
  const arch = archetypeOf(champ);
  const enemyComp = teamComposition(enemyChamps);
  const completed = allItems.filter((it) => isCompleted(it, mapId));
  // Las de nivel 3 son un premio de misión, no una compra: se descartan las que salen de otras botas terminadas.
  const finishedBoots = allItems.filter((it) => it.purchasable && it.maps[String(mapId)] !== false && hasTag(it, 'Boots') && it.gold >= 900);
  const bootsPool = finishedBoots.filter((it) => !it.from.some((id) => finishedBoots.some((b) => b.id === Number(id))));
  const used = new Set<number>();

  // 1) Botas adaptadas al rival o al arquetipo
  let bootPref: number[] = [3047, 3111];
  let bootReason = 'Botas estándar del rol';
  if (enemyComp.adPct >= 66) {
    bootPref = [3047, 3006, 3020];
    bootReason = 'Rivales con mucho daño físico (AD)';
  } else if (enemyComp.apPct >= 66) {
    bootPref = [3111, 3020, 3158];
    bootReason = 'Rivales con mucho daño mágico / CC';
  } else if (arch === 'marksman') {
    bootPref = [3006, 3047, 3111];
    bootReason = 'Velocidad de ataque para DPS';
  } else if (arch === 'mage' || arch === 'assassin-ap') {
    bootPref = [3020, 3158, 3111];
    bootReason = 'Penetración mágica';
  } else if (arch === 'enchanter') {
    bootPref = [3158, 3111, 3047];
    bootReason = 'Velocidad de habilidades para utilidad';
  } else if (arch === 'tank') {
    bootPref = [3047, 3111, 3009];
    bootReason = 'Aguante en línea frontal';
  } else {
    bootPref = [3047, 3111, 3158];
    bootReason = 'Defensa versátil en peleas';
  }
  const bootItem = pickByIdsOrScore(bootsPool, bootPref, () => 1, 1, used)[0] ?? null;

  // 2) Core de 3 objetos (prioriza objetos clásicos del arquetipo si existen en el parche, con respaldo por tags/stats)
  const coreSpecs: Record<ReturnType<typeof archetypeOf>, { ids: number[]; score: (it: MetaItem) => number; reason: string }> = {
    marksman: {
      ids: [6672, 3031, 3094, 3036, 3085, 3072],
      score: (it) => (hasTag(it, 'Damage') ? 2 : 0) + (hasTag(it, 'CriticalStrike') ? 3 : 0) + (hasTag(it, 'AttackSpeed') ? 2 : 0),
      reason: 'Núcleo de daño sostenido y crítico',
    },
    mage: {
      ids: [6655, 4645, 3089, 3157, 3135, 6653],
      score: (it) => (hasTag(it, 'SpellDamage') ? 3 : 0) + (hasTag(it, 'Mana') || hasTag(it, 'AbilityHaste') ? 2 : 0) + (hasTag(it, 'MagicPenetration') ? 1 : 0),
      reason: 'Núcleo de poder de habilidad y explosión',
    },
    'assassin-ap': {
      ids: [4645, 3100, 3089, 3157, 3152],
      score: (it) => (hasTag(it, 'SpellDamage') ? 3 : 0) + (hasTag(it, 'MagicPenetration') ? 2 : 0),
      reason: 'Daño explosivo AP',
    },
    'assassin-ad': {
      ids: [3142, 6692, 6694, 3814, 3179],
      score: (it) => (hasTag(it, 'Damage') ? 3 : 0) + (hasTag(it, 'ArmorPenetration') ? 3 : 0) + (hasTag(it, 'AbilityHaste') ? 1 : 0),
      reason: 'Letalidad y daño explosivo AD',
    },
    tank: {
      ids: [3068, 3075, 3742, 3065, 3143, 3110],
      score: (it) => (hasTag(it, 'Health') ? 2 : 0) + (hasTag(it, 'Armor') ? 2 : 0) + (hasTag(it, 'SpellBlock') ? 2 : 0),
      reason: 'Aguante y control de peleas',
    },
    enchanter: {
      ids: [6617, 3504, 3107, 6616, 3222],
      score: (it) => (hasTag(it, 'ManaRegen') ? 3 : 0) + (hasTag(it, 'AbilityHaste') ? 2 : 0) + (hasTag(it, 'SpellDamage') ? 1 : 0),
      reason: 'Curaciones, escudos y utilidad',
    },
    fighter: {
      ids: [3078, 3071, 3053, 6333, 6610, 3748],
      score: (it) => (hasTag(it, 'Damage') ? 2 : 0) + (hasTag(it, 'Health') ? 2 : 0) + (hasTag(it, 'AbilityHaste') ? 1 : 0),
      reason: 'Daño y supervivencia en peleas largas',
    },
  };
  const spec = coreSpecs[arch];
  const core = pickByIdsOrScore(completed, spec.ids, spec.score, 3, used).map((item) => ({ item, reason: spec.reason }));

  // 3) Situacionales adaptados al rival
  const situational: ItemRec[] = [];
  const addSit = (ids: number[], score: (it: MetaItem) => number, reason: string) => {
    if (situational.length >= 3) return;
    const item = pickByIdsOrScore(completed, ids, score, 1, used)[0];
    if (item) situational.push({ item, reason });
  };

  if (enemyComp.tankCount >= 2) {
    if (arch === 'mage' || arch === 'assassin-ap') {
      addSit([3135, 3137, 6653], (it) => (hasTag(it, 'MagicPenetration') ? 3 : 0), 'Penetración mágica contra tanques');
    } else if (arch === 'marksman' || arch === 'assassin-ad' || arch === 'fighter') {
      addSit([3036, 3033, 3071], (it) => (hasTag(it, 'ArmorPenetration') ? 3 : 0), 'Penetración de armadura contra tanques');
    }
  }
  if (enemyComp.apPct >= 60) {
    addSit(
      arch === 'enchanter' ? [3190, 3222] : arch === 'tank' ? [2504, 3065, 4401] : arch === 'mage' ? [3102, 3157] : [3156, 3091, 3139],
      (it) => (arch !== 'enchanter' && hasTag(it, 'SpellBlock') ? 3 : 0),
      'Resistencia mágica contra daño AP rival',
    );
  }
  if (enemyComp.adPct >= 60) {
    addSit(
      arch === 'enchanter' ? [3190, 3109] : arch === 'mage' || arch === 'assassin-ap' ? [3157] : arch === 'tank' ? [3075, 3143, 3110] : arch === 'marksman' ? [3026] : [6333, 3026],
      (it) => (arch !== 'enchanter' && hasTag(it, 'Armor') ? 3 : 0),
      'Armadura contra exceso de daño físico',
    );
  }
  // Anti-curación siempre útil como alternativa
  addSit(
    arch === 'mage' || arch === 'assassin-ap' || arch === 'enchanter' ? [3165] : arch === 'tank' ? [3075] : [3033, 6609],
    (it) => (it.description.toLowerCase().includes('heridas graves') || it.description.toLowerCase().includes('grievous') ? 3 : 0),
    'Heridas Graves (anti-curación)',
  );
  // Completar la tira situacional (estilo Blitz) con opciones útiles del parche
  const extraSitIds: Record<ReturnType<typeof archetypeOf>, [number, string][]> = {
    marksman: [[3026, 'Ángel Guardián (supervivencia)'], [3139, 'Cimitarra Mercurial (contra CC)'], [3156, 'Fauces de Malmortius (contra AP)'], [3072, 'Sanguinaria (robo de vida)'], [3036, 'Recuerdos de Lord Dominik (tanques)']],
    mage: [[3157, 'Reloj de Arena de Zhonya (contra burst)'], [3102, 'Velo de la Banshee (contra AP/CC)'], [3135, 'Bastón del Vacío (penetración)'], [3116, 'Cetro de Cristal de Rylai (control)'], [6653, 'Tormento de Liandry (vida alta)']],
    'assassin-ap': [[3157, 'Zhonya (supervivencia)'], [3102, 'Velo de la Banshee (contra AP)'], [3135, 'Bastón del Vacío (penetración)'], [3100, 'Perdición del Liche (burst)']],
    'assassin-ad': [[3814, 'Filo de la Noche (escudo de hechizos)'], [3026, 'Ángel Guardián (supervivencia)'], [3156, 'Fauces de Malmortius (contra AP)'], [6694, 'Rencor de Serylda (penetración)'], [3179, 'Guja Sombría (visión)']],
    tank: [[3065, 'Rostro Espiritual (curación y RM)'], [3143, 'Presagio de Randuin (contra críticos)'], [3110, 'Corazón de Hielo (contra velocidad de ataque)'], [3083, 'Armadura de Warmog (regeneración)'], [3742, 'Coraza del Muerto (movilidad)']],
    enchanter: [[3222, 'Bendición de Mikael (limpiar CC)'], [3107, 'Redención (curación en área)'], [3190, 'Medallón de los Solari (escudo grupal)'], [3504, 'Incensario Ardiente (velocidad de ataque)']],
    fighter: [[6333, 'Baile de la Muerte (contra AD)'], [3053, 'Calibrador de Sterak (contra burst)'], [3156, 'Fauces de Malmortius (contra AP)'], [3026, 'Ángel Guardián (supervivencia)'], [3071, 'Cuchilla Negra (armadura)']],
  };
  for (const [id, reason] of extraSitIds[arch]) {
    if (situational.length >= 8) break;
    const hit = completed.find((it) => it.id === id && !used.has(it.id));
    if (hit) {
      used.add(hit.id);
      situational.push({ item: hit, reason });
    }
  }

  const byId = new Map(allItems.map((it) => [it.id, it]));
  // 4) Objetos iniciales
  const startIds =
    mapId === 12
      ? arch === 'mage' || arch === 'assassin-ap'
        ? [3112, 2003]
        : arch === 'tank'
          ? [2051, 2003]
          : [3184, 2003]
      : arch === 'enchanter'
        ? [3865, 2003]
        : arch === 'mage' || arch === 'assassin-ap'
          ? [1056, 2003]
          : arch === 'tank'
            ? [1054, 2003]
            : [1055, 2003];
  const starting = startIds.map((id) => byId.get(id)).filter((x): x is MetaItem => Boolean(x));

  // 5) Build Order paso a paso (componentes reales del 1.º objeto + botas + componentes del 2.º objeto)
  const buildOrder: MetaItem[] = [];
  const pushComps = (it: MetaItem | undefined) => {
    if (!it) return;
    for (const cid of it.from.slice(0, 3)) {
      const comp = byId.get(Number(cid));
      if (comp) buildOrder.push(comp);
    }
    buildOrder.push(it);
  };
  pushComps(core[0]?.item);
  if (bootItem) {
    const basicBoot = byId.get(1001);
    if (basicBoot) buildOrder.push(basicBoot);
    buildOrder.push(bootItem);
  }
  pushComps(core[1]?.item);

  // 6) 6 objetos completos (Core + Botas + 2 situacionales principales)
  const completedSix: MetaItem[] = [
    ...(core[0] ? [core[0].item] : []),
    ...(bootItem ? [bootItem] : []),
    ...core.slice(1).map((c) => c.item),
    ...situational.slice(0, 2).map((s) => s.item),
  ].slice(0, 6);

  // 7) Orden de habilidades 1–18 (estilo Blitz)
  const priority: ('Q' | 'W' | 'E')[] =
    arch === 'enchanter' ? ['E', 'W', 'Q'] : arch === 'tank' ? ['Q', 'W', 'E'] : ['Q', 'E', 'W'];
  const [p1, p2, p3] = priority;
  const levels: ('Q' | 'W' | 'E' | 'R')[] = [
    p1, p2, p3, p1, p1, 'R', p1, p2, p1, p2, 'R', p2, p2, p3, p3, 'R', p3, p3,
  ];

  return {
    archetype: ARCHETYPE_LABEL[arch],
    starting,
    buildOrder: buildOrder.slice(0, 10),
    boots: bootItem ? { item: bootItem, reason: bootReason } : null,
    core,
    completed: completedSix,
    situational,
    abilityOrder: { priority, levels },
  };
}

/** Campeones con curación o robo de vida elevados frente a los que conviene Heridas Graves. */
export const HEAVY_HEALERS = new Set([
  'Aatrox', 'Briar', 'DrMundo', 'Fiora', 'Irelia', 'Kayn', 'Maokai', 'Milio', 'Nami', 'Nasus',
  'Olaf', 'RedKayn', 'Renekton', 'Senna', 'Sona', 'Soraka', 'Swain', 'Sylas', 'Trundle',
  'Vladimir', 'Volibear', 'Warwick', 'Yuumi', 'Zac',
]);

export interface MatchupTip {
  label: string;
  detail: string;
  tone: 'good' | 'warn' | 'info';
}

/** Analiza al rival directo y al equipo enemigo para ofrecer consejos de counter (estilo Blitz). */
export function analyzeMatchup(myChamp: Champ, laneOpponent: Champ | undefined, enemyChamps: Champ[], mapId = 11): MatchupTip[] {
  const tips: MatchupTip[] = [];
  const enemyComp = teamComposition(enemyChamps);
  const healers = enemyChamps.filter((c) => HEAVY_HEALERS.has(c.id));
  const assassins = enemyChamps.filter((c) => c.tags.includes('Assassin'));

  if (laneOpponent && mapId === 11) {
    const myRange = myChamp.stats.attackrange ?? 150;
    const oppRange = laneOpponent.stats.attackrange ?? 150;
    if (myRange >= 400 && oppRange <= 225) {
      tips.push({ label: `Ventaja de rango vs ${laneOpponent.name}`, detail: 'Castiga con básicos cuando se acerque a farmear y mantén distancia.', tone: 'good' });
    } else if (myRange <= 225 && oppRange >= 400) {
      tips.push({ label: `Rival a distancia (${laneOpponent.name})`, detail: 'Evita perder vida gratis en niveles 1–2; busca all-in cuando gaste sus habilidades.', tone: 'warn' });
    }
    if (laneOpponent.info.magic >= 7 && laneOpponent.info.attack <= 4) {
      tips.push({ label: `Línea AP vs ${laneOpponent.name}`, detail: 'Una capa de Resistencia Mágica temprana reduce mucho su presión.', tone: 'info' });
    } else if (laneOpponent.info.attack >= 7 && laneOpponent.info.magic <= 4) {
      tips.push({ label: `Línea AD vs ${laneOpponent.name}`, detail: 'Botas Blindadas o armadura temprana mitigan sus intercambios.', tone: 'info' });
    }
  }

  if (healers.length > 0) {
    tips.push({
      label: 'Alta curación rival',
      detail: `${healers.map((h) => h.name).join(', ')}: prioriza Heridas Graves (800 oro) antes del 2.º objeto.`,
      tone: 'warn',
    });
  }
  if (enemyComp.tankCount >= 2) {
    tips.push({
      label: `${enemyComp.tankCount} tanques rivales`,
      detail: 'Necesitarás penetración porcentual (Dominik / Vacío / Cuchilla Negra) en 3.º objeto.',
      tone: 'warn',
    });
  }
  if (assassins.length >= 2) {
    tips.push({
      label: 'Mucho burst / asesinos',
      detail: `Cuidado con ${assassins.map((a) => a.name).join(', ')}: prioriza Zhonya, Ángel Guardián o Sterak.`,
      tone: 'warn',
    });
  }
  if (enemyComp.apPct >= 66) {
    tips.push({ label: `Exceso de AP (${enemyComp.apPct}%)`, detail: 'Botas de Mercurio y un objeto de RM rinden el doble esta partida.', tone: 'info' });
  } else if (enemyComp.adPct >= 66) {
    tips.push({ label: `Exceso de AD (${enemyComp.adPct}%)`, detail: 'Botas Blindadas y armadura temprana frenan a todo el equipo rival.', tone: 'info' });
  }
  return tips.slice(0, 4);
}

export interface BuildVariant {
  id: string;
  label: string;
  subtitle: string;
  tag?: string;
  plan: BuildPlan;
}

/**
 * Genera 4+ variantes de build (Meta por cola, Letalidad/Explosión, Tanque/Supervivencia,
 * Counter para esta partida y estilos alternativos) usando objetos reales del parche actual.
 */
export function recommendBuildVariants(
  champ: Champ,
  allItems: MetaItem[],
  enemyChamps: Champ[],
  mapId = 11,
  laneOpponent?: Champ,
  queueName?: string | null,
): BuildVariant[] {
  const base = recommendItems(champ, allItems, enemyChamps, mapId);
  const arch = archetypeOf(champ);
  const completed = allItems.filter((it) => isCompleted(it, mapId));
  const healers = enemyChamps.filter((c) => HEAVY_HEALERS.has(c.id));
  const enemyComp = teamComposition(enemyChamps);

  const rebuildForCore = (plan: BuildPlan, nextCore: ItemRec[], bootOverrideId?: number): BuildPlan => {
    const byId = new Map(allItems.map((it) => [it.id, it]));
    const bootItem = bootOverrideId && byId.get(bootOverrideId) ? { item: byId.get(bootOverrideId)!, reason: plan.boots?.reason ?? 'Botas del estilo' } : plan.boots;
    const order: MetaItem[] = [];
    const pushComps = (it: MetaItem | undefined) => {
      if (!it) return;
      for (const cid of it.from.slice(0, 3)) {
        const comp = byId.get(Number(cid));
        if (comp) order.push(comp);
      }
      order.push(it);
    };
    pushComps(nextCore[0]?.item);
    if (bootItem) {
      const basic = byId.get(1001);
      if (basic) order.push(basic);
      order.push(bootItem.item);
    }
    pushComps(nextCore[1]?.item);
    const placed = new Set(nextCore.map((c) => c.item.id));
    const compSix = [
      ...(nextCore[0] ? [nextCore[0].item] : []),
      ...(bootItem ? [bootItem.item] : []),
      ...nextCore.slice(1).map((c) => c.item),
      ...plan.situational.filter((s) => !placed.has(s.item.id)).slice(0, 5 - nextCore.length).map((s) => s.item),
    ].slice(0, 6);
    return { ...plan, boots: bootItem, core: nextCore, buildOrder: order.slice(0, 10), completed: compSix };
  };

  const makeStyle = (id: string, label: string, subtitle: string, ids: number[], tag?: string, bootId?: number): BuildVariant | null => {
    const usedStyle = new Set<number>();
    const items = pickByIdsOrScore(completed, ids, () => 0, 3, usedStyle).map((item) => ({ item, reason: subtitle }));
    if (items.length < 2) return null;
    return { id, label, subtitle, tag, plan: rebuildForCore(base, items, bootId) };
  };

  // Variante 1: Meta según cola/modo detectado (Solo/Dúo, Flexible, ARAM)
  const queueTag = queueName || (mapId === 12 ? 'ARAM' : 'Solo/Dúo');
  let metaPlan = base;
  if (mapId === 12) {
    const usedAram = new Set<number>();
    const aramIds: Record<ReturnType<typeof archetypeOf>, number[]> = {
      marksman: [6672, 3031, 3072, 3094],
      mage: [3118, 6653, 3089, 4645],
      'assassin-ap': [3118, 4645, 3157, 3089],
      'assassin-ad': [6697, 6692, 3142, 6694],
      tank: [3084, 3083, 3068, 3075],
      enchanter: [6617, 3107, 3504, 3222],
      fighter: [6610, 3071, 3053, 6333],
    };
    const coreAram = pickByIdsOrScore(completed, aramIds[arch], () => 0, 3, usedAram).map((item) => ({ item, reason: 'Óptimo en peleas constantes de ARAM' }));
    if (coreAram.length) metaPlan = rebuildForCore(base, coreAram);
  }

  // Variante 2: Counter específica para los rivales de esta partida
  const counterUsed = new Set<number>();
  const counterCore: ItemRec[] = [];
  if (base.core[0]) {
    counterUsed.add(base.core[0].item.id);
    counterCore.push(base.core[0]);
  }
  const pushCounter = (ids: number[], reason: string) => {
    if (counterCore.length >= 3) return;
    // Solo lo que de verdad responde al rival: sin respaldo, para no colar el objeto más caro de la tienda.
    const hit = pickByIdsOrScore(completed, ids, () => 0, 1, counterUsed)[0];
    if (hit) counterCore.push({ item: hit, reason });
  };
  if (healers.length > 0) {
    pushCounter(
      arch === 'mage' || arch === 'assassin-ap' || arch === 'enchanter' ? [3165] : arch === 'tank' ? [3075] : [3033, 6609],
      `Counter a curación (${healers[0].name})`,
    );
  }
  if (enemyComp.tankCount >= 2 || laneOpponent?.tags.includes('Tank')) {
    pushCounter(
      arch === 'enchanter' ? [] : arch === 'mage' || arch === 'assassin-ap' ? [6653, 3135, 3137] : arch === 'marksman' ? [3036, 3153, 3033] : [3071, 3153, 3036],
      'Counter a tanques y vida alta',
    );
  }
  if (enemyComp.apPct >= 60 || (laneOpponent && laneOpponent.info.magic >= 7)) {
    pushCounter(
      arch === 'enchanter' ? [3190, 3222] : arch === 'tank' ? [2504, 3065] : arch === 'mage' ? [3102, 3157] : [3156, 3091, 3139],
      'Counter a daño mágico (AP)',
    );
  }
  if (enemyComp.adPct >= 60 || (laneOpponent && laneOpponent.info.attack >= 7)) {
    pushCounter(
      arch === 'enchanter' ? [3190, 3109] : arch === 'mage' || arch === 'assassin-ap' ? [3157] : arch === 'tank' ? [3075, 3143, 3110] : arch === 'marksman' ? [3026] : [6333, 3026],
      'Counter a daño físico (AD)',
    );
  }
  for (const c of base.core) {
    if (counterCore.length >= 3) break;
    if (!counterUsed.has(c.item.id)) {
      counterUsed.add(c.item.id);
      counterCore.push(c);
    }
  }
  const counterPlan: BuildPlan = rebuildForCore(base, counterCore);

  // Variantes por estilo de juego (Letalidad, Tanque, Bruiser, Crítico, Efecto de impacto, DPS AP…)
  const stylePresets: Record<ReturnType<typeof archetypeOf>, [string, string, string, number[], string, number?][]> = {
    fighter: [
      ['lethality', 'Letalidad / Explosión', 'Máximo burst contra objetivos blandos', [6692, 3142, 6694, 3814], 'Ofensiva', 3158],
      ['tank', 'Tanque / Vanguardia', 'Aguante máximo para iniciar peleas', [3084, 3068, 3075, 3742, 3065], 'Tanque', 3047],
      ['duelist', 'Duelo / Empuje dividido', 'Velocidad de ataque y robo de vida 1v1', [3153, 3078, 3748, 6333], '1v1', 3006],
    ],
    'assassin-ad': [
      ['bruiser', 'Bruiser / Luchador', 'Más vida y aguante en peleas largas', [6692, 3071, 6333, 3053], 'Equilibrada', 3047],
      ['crit', 'Crítico / Letalidad', 'Escala fuerte en late game', [6676, 3031, 3036, 3142], 'Late', 3006],
      ['tank', 'Antibursts / Defensiva', 'Sobrevive iniciaciones enemigas', [3814, 6333, 3026, 3156], 'Segura', 3111],
    ],
    marksman: [
      ['onhit', 'Efecto de impacto / Anti-Tanque', 'Derrite línea frontal y vida alta', [3153, 3124, 3091, 6672], 'Anti-Tanque', 3006],
      ['lethality', 'Letalidad / Poke', 'Daño masivo con habilidades a distancia', [3142, 6676, 6694, 3814], 'Poke', 3158],
      ['sustain', 'Supervivencia / Robo de vida', 'Aguante en peleas con asesinos', [3072, 3026, 3139, 3031], 'Segura', 3047],
    ],
    mage: [
      ['dps', 'DPS / Anti-Tanques', 'Quemadura continua contra mucha vida', [6653, 3116, 3135, 3157], 'Anti-Tanque', 3020],
      ['burst', 'Burst / Penetración', 'Borra objetivos blandos en un combo', [6655, 4645, 3089, 3135], 'Explosiva', 3020],
      ['battlemage', 'Mago de batalla / Tanque AP', 'Vida extra y supervivencia en pelea', [6657, 3157, 3102, 3116], 'Defensiva', 3111],
    ],
    'assassin-ap': [
      ['burst', 'AP Explosivo', 'Combo letal a objetivos sin RM', [4645, 3100, 3089, 3135], 'Burst', 3020],
      ['bruiser-ap', 'Luchador AP / Vida', 'Sobrevive tras entrar en pelea', [6653, 3157, 3152, 3102], 'Supervivencia', 3111],
    ],
    tank: [
      ['heartsteel', 'Vida máxima / Bruiser', 'Escala vida infinita y daño en área', [3084, 3083, 3748, 3068], 'Escala', 3047],
      ['anti-ad', 'Full Armadura (Anti-AD)', 'Muro contra composiciones físicas', [3075, 3143, 3110, 3068], 'Anti-AD', 3047],
      ['anti-ap', 'Full Resistencia Mágica (Anti-AP)', 'Anula magos y daño mágico', [2504, 3065, 4401, 3111], 'Anti-AP', 3111],
    ],
    enchanter: [
      ['ap-poke', 'AP Daño / Poke', 'Presión agresiva en línea y daño extra', [6655, 4645, 3157, 3165], 'Agresiva', 3020],
      ['tank-util', 'Utilidad / Tanque', 'Aguante para proteger al carry', [3190, 3107, 3222, 3075], 'Protección', 3158],
    ],
  };

  // En clasificatoria solo se ofrecen rutas con respaldo; lo experimental queda para ARAM y modos especiales.
  const casual = mapId === 12 || /arena|urf|aram|caos|rápida|personalizada|rotativ/i.test(queueTag);
  const out: BuildVariant[] = [
    { id: 'meta', label: mapId === 12 ? 'Meta ARAM' : `Meta ${queueTag}`, subtitle: `Ruta principal recomendada en ${queueTag}`, tag: 'Meta', plan: metaPlan },
  ];
  if (enemyChamps.length || laneOpponent) {
    out.push({ id: 'counter', label: 'Contra estos rivales', subtitle: 'Adaptada a la composición enemiga', tag: 'Counter', plan: counterPlan });
  }
  for (const [id, label, sub, ids, tag, bootId] of casual ? stylePresets[arch] : []) {
    const v = makeStyle(id, label, sub, ids, tag, bootId);
    if (v) out.push(v);
  }
  return out;
}

/** Selecciona la página oficial de runas y hechizos de Riot que mejor encaja con mapa y posición. */
export function pickRuneRecommendation(recs: RuneRec[] | undefined, mapId = 11, position?: string | null): RuneRec | null {
  if (!recs?.length) return null;
  const byMap = recs.filter((r) => r.mapId === mapId);
  const pool = byMap.length ? byMap : recs;
  if (position) {
    const exact = pool.find((r) => r.position.toUpperCase() === position.toUpperCase());
    if (exact) return exact;
  }
  return pool.find((r) => r.isDefaultPosition) ?? pool[0] ?? null;
}

export interface MetaChampRec {
  champ: Champ;
  reason: string;
}

const ROLE_TO_POS: Record<string, string> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', ADC: 'BOTTOM', SUPPORT: 'UTILITY' };

/**
 * Recomienda campeones del meta actual para un rol concreto usando los roles oficiales de
 * CommunityDragon y compensando carencias de daño/aguante del equipo aliado en ChampSelect.
 */
export function recommendMetaChampions(
  allChamps: Champ[],
  recsByChampKey: Record<string, RuneRec[]>,
  role: string,
  allyChamps: Champ[],
  bannedIds: string[] = [],
): MetaChampRec[] {
  const pos = ROLE_TO_POS[role.toUpperCase()] ?? role.toUpperCase();
  const banned = new Set(bannedIds);
  const picked = new Set(allyChamps.map((c) => c.id));
  const comp = teamComposition(allyChamps);
  const needAp = allyChamps.length >= 2 && comp.adPct >= 62;
  const needAd = allyChamps.length >= 2 && comp.apPct >= 62;
  const needTank = allyChamps.length >= 2 && comp.tankCount === 0 && (pos === 'TOP' || pos === 'JUNGLE' || pos === 'UTILITY');

  const scored: { champ: Champ; score: number; reason: string }[] = [];
  for (const c of allChamps) {
    if (banned.has(c.id) || picked.has(c.id)) continue;
    const recs = recsByChampKey[c.key] ?? [];
    const matchPos = recs.find((r) => r.mapId === 11 && r.position.toUpperCase() === pos);
    if (!matchPos) continue;
    let score = matchPos.isDefaultPosition ? 10 : 6;
    let reason = `Meta oficial en ${role}`;
    if (needAp && c.info.magic >= 7) {
      score += 6;
      reason = 'Aporta daño mágico (AP) al equipo';
    } else if (needAd && c.info.attack >= 7) {
      score += 6;
      reason = 'Aporta daño físico (AD) al equipo';
    } else if (needTank && (c.tags.includes('Tank') || c.info.defense >= 7)) {
      score += 5;
      reason = 'Aporta línea frontal y aguante';
    } else if (c.info.difficulty <= 5) {
      score += 1;
    }
    scored.push({ champ: c, score, reason });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.champ.name.localeCompare(b.champ.name, 'es'))
    .slice(0, 6)
    .map(({ champ, reason }) => ({ champ, reason }));
}

const ROLE_CS_TARGET: Record<string, number> = { TOP: 7.5, JUNGLE: 5.8, MID: 7.8, MIDDLE: 7.8, ADC: 8.0, BOTTOM: 8.0, SUPPORT: 1.2, UTILITY: 1.2 };

export interface CsBenchmark {
  target: number;
  current: number;
  diff: number;
  status: 'ahead' | 'on-track' | 'behind';
}

/** Referencia estilo Blitz de súbditos por minuto según el rol y el reloj de partida. */
export function csBenchmark(role: string | null | undefined, gameTimeSec: number, currentCs: number | undefined): CsBenchmark | null {
  if (currentCs == null || gameTimeSec < 120) return null;
  const target = (role && ROLE_CS_TARGET[role.toUpperCase()]) || 6.5;
  const current = currentCs / (gameTimeSec / 60);
  const diff = current - target;
  const status = diff >= 0.4 ? 'ahead' : diff >= -0.6 ? 'on-track' : 'behind';
  return { target, current, diff, status };
}
