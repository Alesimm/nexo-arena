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
  boots: ItemRec | null;
  core: ItemRec[];
  situational: ItemRec[];
}

function archetypeOf(c: Champ): 'marksman' | 'mage' | 'assassin-ap' | 'assassin-ad' | 'tank' | 'enchanter' | 'fighter' {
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
  const bootsPool = allItems.filter((it) => it.purchasable && it.maps[String(mapId)] !== false && hasTag(it, 'Boots') && it.gold >= 900 && it.into.length === 0);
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
      arch === 'tank' ? [2504, 3065, 4401] : arch === 'mage' ? [3102, 3157] : [3156, 3091, 3139],
      (it) => (hasTag(it, 'SpellBlock') ? 3 : 0),
      'Resistencia mágica contra daño AP rival',
    );
  }
  if (enemyComp.adPct >= 60) {
    addSit(
      arch === 'mage' || arch === 'assassin-ap' ? [3157] : arch === 'tank' ? [3075, 3143, 3110] : [6333, 3026],
      (it) => (hasTag(it, 'Armor') ? 3 : 0),
      'Armadura contra exceso de daño físico',
    );
  }
  // Anti-curación siempre útil como alternativa
  addSit(
    arch === 'mage' || arch === 'assassin-ap' || arch === 'enchanter' ? [3165] : arch === 'tank' ? [3075] : [3033, 6609],
    (it) => (it.description.toLowerCase().includes('heridas graves') || it.description.toLowerCase().includes('grievous') ? 3 : 0),
    'Heridas Graves (anti-curación)',
  );

  return {
    archetype: ARCHETYPE_LABEL[arch],
    boots: bootItem ? { item: bootItem, reason: bootReason } : null,
    core,
    situational,
  };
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
