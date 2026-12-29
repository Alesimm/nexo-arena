// Utilidades puras de información pública para el overlay táctico:
// tiempos estándar de objetivos del mapa, reliquias de curación en ARAM,
// oleadas de cañón, ruta inicial de jungla, timing de base y prioridad de habilidades.
// Solo usa tiempos públicos conocidos y datos propios del jugador (100 % permitido por Riot).

export interface MapTimerItem {
  id: string;
  label: string;
  /** Segundos restantes hasta la próxima aparición (0 = ya disponible). */
  remainingSec: number;
  /** Progreso 0..1 hacia la aparición. */
  progress: number;
  status: 'ready' | 'soon' | 'upcoming';
  detail: string;
}

export interface BackAdvice {
  tone: 'good' | 'warn' | 'info';
  headline: string;
  detail: string;
  targetGold: number;
  cannonInSec: number | null;
}

export interface JunglePathPlan {
  title: string;
  steps: string[];
  note: string;
}

/**
 * Determina el mapa real (`12` = ARAM / ARAM Caos / Abismo; `11` = Grieta / Ranked / Normal).
 * Evita mostrar timers de Dragón/Jungla/CS en ARAM Caos o curas de ARAM en Ranked.
 */
export function detectMapId(gameMode?: string | null, queueName?: string | null): 11 | 12 {
  const gm = String(gameMode ?? '').toUpperCase();
  const qn = String(queueName ?? '').toUpperCase();
  // Arena (CHERRY) no es ARAM: solo marcamos 12 para modos reales del Abismo de los Lamentos / ARAM Caos.
  if (gm === 'CHERRY' || qn.includes('ARENA')) {
    return 11;
  }
  if (gm === 'ARAM' || gm === 'KIWI' || qn.includes('ARAM') || qn.includes('CAOS') || qn.includes('ABISMO')) {
    return 12;
  }
  return 11;
}

/**
 * Tiempos oficiales de la Grieta (parche 26.1, temporada 2026). Todo en segundos.
 * Si Riot cambia un valor en una temporada nueva, se ajusta solo aquí.
 */
export const RIFT = {
  firstWave: 30,
  waveEvery: 30,
  firstCannonWave: 3,
  /** A partir de aquí cambia el ritmo de oleadas y dejamos de predecir el cañón. */
  cannonPredictUntil: 840,
  scuttle: 175,
  dragon: 300,
  dragonRespawn: 300,
  elderRespawn: 360,
  grubs: 480,
  grubsGone: 885,
  herald: 900,
  heraldGone: 1185,
  baron: 1200,
  baronRespawn: 360,
  inhibRespawn: 300,
} as const;

/** Segundos hasta que salga de base la próxima oleada con cañón (null cuando ya no es predecible). */
export function nextCannonWaveSec(gameTime: number): number | null {
  if (gameTime < 0 || gameTime >= RIFT.cannonPredictUntil) return null;
  const every = RIFT.waveEvery * RIFT.firstCannonWave;
  const first = RIFT.firstWave + RIFT.waveEvery * (RIFT.firstCannonWave - 1);
  if (gameTime <= first) return Math.ceil(first - gameTime);
  const elapsed = (gameTime - first) % every;
  return elapsed === 0 ? 0 : Math.ceil(every - elapsed);
}

/** Formatea una cuenta regresiva en `m:ss`. */
export function fmtTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function makeSpawnTimer(id: string, label: string, gameTime: number, spawnAt: number, detail: string): MapTimerItem {
  const remainingSec = Math.max(0, spawnAt - gameTime);
  // Cinco minutos es lo que tarda en volver un objetivo: el anillo se llena durante ese tramo.
  const progress = Math.max(0, Math.min(1, 1 - remainingSec / Math.max(1, Math.min(spawnAt, 300))));
  const status = remainingSec <= 0 ? 'ready' : remainingSec <= 45 ? 'soon' : 'upcoming';
  return { id, label, remainingSec, progress, status, detail };
}

/**
 * Calcula los temporizadores públicos del mapa según el modo (`mapId === 12` para ARAM).
 * En Grieta usa tiempos estándar oficiales de aparición inicial / referencia.
 */
export function computeMapTimers(input: {
  gameTime: number;
  mapId: number;
  dragonsTaken?: number;
  baronsTaken?: number;
  heraldsTaken?: number;
  grubsTaken?: number;
  /** true cuando algún equipo ya tiene el alma del dragón (cuatro elementales). */
  soulTaken?: boolean;
  lastDragonKillAt?: number | null;
  lastBaronKillAt?: number | null;
}): MapTimerItem[] {
  const t = Math.max(0, input.gameTime);
  if (input.mapId === 12) {
    // ARAM: primera reliquia de curación a los 2:00 (120 s), respawn cada 1:30 (90 s).
    const firstHeal = 120;
    const cycle = 90;
    let remaining = 0;
    let progress = 1;
    let detail = 'Primera aparición a las 2:00';
    if (t < firstHeal) {
      remaining = firstHeal - t;
      progress = t / firstHeal;
    } else {
      const mod = (t - firstHeal) % cycle;
      remaining = mod === 0 ? 0 : cycle - mod;
      progress = mod / cycle;
      detail = 'Respawn cada 1:30 (referencia)';
    }
    const status = remaining <= 2 ? 'ready' : remaining <= 18 ? 'soon' : 'upcoming';
    return [{ id: 'aram-heal', label: 'Cura de ARAM', remainingSec: remaining, progress, status, detail }];
  }

  const timers: MapTimerItem[] = [];
  if (t < 240) {
    timers.push(makeSpawnTimer('scuttle', 'Escurridizo', t, RIFT.scuttle, 'Aparición inicial en el río (2:55)'));
  }

  // Dragón: elemental hasta que un equipo consigue el alma; después, Dragón Ancestral.
  const elder = Boolean(input.soulTaken);
  const dragonLabel = elder ? 'Dragón Ancestral' : 'Dragón';
  if (input.lastDragonKillAt != null && input.lastDragonKillAt > 0) {
    const wait = elder ? RIFT.elderRespawn : RIFT.dragonRespawn;
    timers.push(makeSpawnTimer('dragon', dragonLabel, t, input.lastDragonKillAt + wait, `Reaparece ${fmtTimer(wait)} después de la última caída`));
  } else {
    timers.push(makeSpawnTimer('dragon', 'Primer Dragón', t, RIFT.dragon, 'Controla la visión antes de las 5:00'));
  }

  // Foso superior: un único objetivo vigente en cada momento (Larvas → Heraldo → Barón).
  const grubsDone = (input.grubsTaken ?? 0) >= 3;
  const heraldDone = (input.heraldsTaken ?? 0) > 0;
  if (t < RIFT.grubsGone && !grubsDone) {
    timers.push(makeSpawnTimer('grubs', 'Larvas del Vacío', t, RIFT.grubs, 'Aparecen una sola vez (8:00)'));
  } else if (t < RIFT.heraldGone && !heraldDone) {
    timers.push(makeSpawnTimer('herald', 'Heraldo', t, RIFT.herald, 'Aparece una sola vez (15:00)'));
  } else if (input.lastBaronKillAt != null && input.lastBaronKillAt > 0) {
    timers.push(makeSpawnTimer('baron', 'Barón Nashor', t, input.lastBaronKillAt + RIFT.baronRespawn, 'Reaparece 6:00 después de la última caída'));
  } else {
    timers.push(makeSpawnTimer('baron', 'Barón Nashor', t, RIFT.baron, 'Objetivo clave para cerrar partidas (20:00)'));
  }
  return timers;
}

export interface InhibTimerPin {
  id: string;
  team: 100 | 200;
  lane: 'TOP' | 'MID' | 'BOT';
  remainingSec: number;
  x: number;
  y: number;
}

const INHIB_COORDS: Record<'100' | '200', Record<'TOP' | 'MID' | 'BOT', { x: number; y: number }>> = {
  '100': {
    TOP: { x: 0.08, y: 0.76 },
    MID: { x: 0.22, y: 0.78 },
    BOT: { x: 0.24, y: 0.91 },
  },
  '200': {
    TOP: { x: 0.76, y: 0.08 },
    MID: { x: 0.78, y: 0.22 },
    BOT: { x: 0.92, y: 0.24 },
  },
};

/** Calcula los inhibidores caídos activos (respawn oficial de 5:00 / 300 s). */
export function computeInhibTimers(
  gameTime: number,
  inhibsDown?: { structure: string; team: 100 | 200; lane: 'TOP' | 'MID' | 'BOT'; killedAt: number }[],
): InhibTimerPin[] {
  if (!inhibsDown?.length) return [];
  const out: InhibTimerPin[] = [];
  for (const inh of inhibsDown) {
    const remainingSec = inh.killedAt + RIFT.inhibRespawn - gameTime;
    if (remainingSec <= 0) continue;
    const teamKey = inh.team === 200 ? '200' : '100';
    const pt = INHIB_COORDS[teamKey][inh.lane] ?? INHIB_COORDS[teamKey].MID;
    out.push({ id: inh.structure, team: inh.team, lane: inh.lane, remainingSec, x: pt.x, y: pt.y });
  }
  return out;
}

/**
 * Aconseja cuándo volver a base según el oro disponible en mano, modo y rol.
 * En ARAM recuerda el oro acumulado (ya que solo se compra al morir).
 */
export function computeBackAdvice(input: {
  gameTime: number;
  gold: number | null | undefined;
  mapId: number;
  role?: string | null;
}): BackAdvice {
  const g = Math.max(0, Math.round(input.gold ?? 0));
  const cannon = input.mapId === 11 ? nextCannonWaveSec(input.gameTime) : null;

  if (input.mapId === 12) {
    if (g >= 2800) {
      return { tone: 'warn', headline: `Reset recomendado (${g} oro)`, detail: 'Llevas oro para un objeto completo. Busca una pelea favorable para morir y comprar.', targetGold: 2800, cannonInSec: null };
    }
    if (g >= 1400) {
      return { tone: 'info', headline: `Buen oro acumulado (${g} oro)`, detail: 'Si quedas bajo de vida, es buen momento para reiniciar y completar componentes.', targetGold: 2800, cannonInSec: null };
    }
    return { tone: 'good', headline: `Sigue peleando (${g} oro)`, detail: 'Aún no compensa forzar muerte; aprovecha las curas y el poke.', targetGold: 1400, cannonInSec: null };
  }

  const r = String(input.role ?? '').toUpperCase();
  const earlyTarget = r === 'BOTTOM' || r === 'ADC' ? 1300 : r === 'UTILITY' || r === 'SUPPORT' ? 800 : 1200;
  const targetGold = input.gameTime < 480 ? earlyTarget : g >= 2400 ? 2900 : 1800;

  if (g >= 2900) {
    return {
      tone: 'warn',
      headline: `Back urgente · ${g} oro`,
      detail: 'Puedes cerrar un objeto completo. Empuja la oleada y vuelve a base antes del próximo objetivo.',
      targetGold: 2900,
      cannonInSec: cannon,
    };
  }
  if (g >= earlyTarget && input.gameTime >= 210) {
    const waveTip = cannon != null && cannon <= 25 ? `Sale oleada de cañón en ${cannon} s: empújala y vuelve.` : 'Buen pico de poder (componente clave + botas).';
    return {
      tone: 'good',
      headline: `Buen momento para volver · ${g} oro`,
      detail: waveTip,
      targetGold: Math.max(targetGold, 2800),
      cannonInSec: cannon,
    };
  }
  const missing = Math.max(0, earlyTarget - g);
  return {
    tone: 'info',
    headline: `Quédate en línea · faltan ${missing} oro`,
    detail: cannon != null ? `Próxima oleada de cañón sale en ${fmtTimer(cannon)}. Mantén farm y visión.` : 'Sigue farmeando hasta tu próximo pico de oro.',
    targetGold: earlyTarget,
    cannonInSec: cannon,
  };
}

/** Ruta inicial sugerida de jungla según el arquetipo del campeón. */
export function computeJunglePath(tags: string[] = []): JunglePathPlan {
  const isAssassin = tags.includes('Assassin');
  const isTank = tags.includes('Tank');
  if (isAssassin) {
    return {
      title: 'Ruta agresiva (Nivel 3 rápido)',
      steps: ['Mejora Roja', 'Krugs', 'Rapaces', 'Escurridizo / Gank 2:55–3:15'],
      note: 'Busca presión temprana o invasión ligera si tu línea cercana tiene empuje.',
    };
  }
  if (isTank) {
    return {
      title: 'Full Clear seguro (Escudo / Engage)',
      steps: ['Mejora Azul', 'Sapo', 'Lobos', 'Rapaces', 'Mejora Roja', 'Krugs', 'Escurridizo 2:55'],
      note: 'Prioriza nivel 4 sin forzar peleas tempranas antes de disputar el escurridizo.',
    };
  }
  return {
    title: 'Full Clear estándar (Nivel 4)',
    steps: ['Mejora Roja', 'Krugs', 'Rapaces', 'Lobos', 'Mejora Azul', 'Sapo', 'Escurridizo 2:55'],
    note: 'Ten presente las 2:55 para disputar el escurridizo con vida y smite.',
  };
}

export type SkillKey = 'Q' | 'W' | 'E' | 'R';

export interface NextSkillRecommendation {
  key: SkillKey;
  urgentR: boolean;
  reason: string;
}

export interface AbilityLevels {
  Q: number;
  W: number;
  E: number;
  R: number;
}

/** Campeones cuyos rangos no siguen el esquema 5/5/5/3 (según Data Dragon). `freeR`: la R viene dada al nivel 1. */
const SKILL_RULES: Record<string, { basicMax: number; rMax: number; freeR: boolean; ultR: boolean }> = {
  karma: { basicMax: 5, rMax: 4, freeR: true, ultR: true },
  elise: { basicMax: 5, rMax: 4, freeR: true, ultR: true },
  nidalee: { basicMax: 5, rMax: 4, freeR: true, ultR: true },
  jayce: { basicMax: 6, rMax: 1, freeR: true, ultR: false },
  udyr: { basicMax: 6, rMax: 6, freeR: false, ultR: false },
};
const STANDARD_RULES = { basicMax: 5, rMax: 3, freeR: false, ultR: true };

/**
 * Determina exactamente qué tecla (Q/W/E/R) conviene subir en el nivel actual.
 * Cuando recibe `abilities` desde Live Client API, **devuelve `null` si no hay puntos
 * de habilidad sin gastar** (oculta el brillo al instante al subir la habilidad).
 */
export function computeNextSkillKey(
  level: number | null | undefined,
  order?: string[] | null,
  priority: ('Q' | 'W' | 'E')[] = ['Q', 'W', 'E'],
  abilities?: AbilityLevels | null,
  champId?: string | null,
): NextSkillRecommendation | null {
  const lv = Math.max(1, Math.min(18, Math.floor(level ?? 1)));
  const id = champId?.toLowerCase() ?? '';
  // Aphelios no sube habilidades sino estadísticas: marcarle una tecla solo confundiría.
  if (id === 'aphelios') return null;
  const rules = SKILL_RULES[id] ?? STANDARD_RULES;

  if (abilities) {
    let spent = (abilities.Q || 0) + (abilities.W || 0) + (abilities.E || 0) + (abilities.R || 0);
    const freeR = rules.freeR && abilities.R >= 1 ? 1 : 0;
    if (freeR) {
      spent = Math.max(0, spent - 1);
    }
    const unspent = lv - spent;
    if (unspent <= 0) {
      return null;
    }
    const isMaxed = (k: SkillKey) => (k === 'R' ? abilities.R >= rules.rMax : abilities[k] >= rules.basicMax);
    const expectedR = rules.ultR ? freeR + (lv >= 16 ? 3 : lv >= 11 ? 2 : lv >= 6 ? 1 : 0) : 0;
    if (abilities.R < expectedR && !isMaxed('R')) {
      return { key: 'R', urgentR: true, reason: `Definitiva · Niv. ${lv}` };
    }
    // El juego no deja subir una básica por encima de la mitad del nivel (rango 2 al 3, rango 3 al 5…).
    const canLevel = (k: SkillKey) => !isMaxed(k) && (k === 'R' && rules.ultR ? abilities.R < expectedR : abilities[k] < Math.ceil(lv / 2));
    // Se compara el orden de la build con lo que ya has subido: si te desviaste, propone lo primero que falta.
    const seen: AbilityLevels = { Q: 0, W: 0, E: 0, R: freeR };
    for (const step of order ?? []) {
      const k = step.toUpperCase();
      if (k !== 'Q' && k !== 'W' && k !== 'E' && k !== 'R') continue;
      seen[k] += 1;
      if (seen[k] > abilities[k] && canLevel(k)) {
        return { key: k, urgentR: k === 'R', reason: `Niv. ${lv}` };
      }
    }
    for (const k of priority) {
      if (canLevel(k)) {
        return { key: k, urgentR: false, reason: `Niv. ${lv}` };
      }
    }
    return null;
  }

  if (rules.ultR && (lv === 6 || lv === 11 || lv === 16)) {
    return { key: 'R', urgentR: true, reason: `Definitiva · Niv. ${lv}` };
  }
  const fromOrder = order?.[lv - 1]?.toUpperCase();
  if (fromOrder === 'Q' || fromOrder === 'W' || fromOrder === 'E' || fromOrder === 'R') {
    return { key: fromOrder, urgentR: fromOrder === 'R', reason: `Orden meta · Niv. ${lv}` };
  }
  const fallback = lv <= 9 ? priority[0] : lv <= 13 ? priority[1] : priority[2];
  return { key: fallback ?? 'Q', urgentR: false, reason: `Prioridad ${priority.join(' › ')}` };
}

export interface LolHudConfigInput {
  globalScale?: number;
  minimapScale?: number;
  minimapFlip?: boolean;
}

/** Posiciones medidas en pantalla, en fracciones del alto de la ventana de LoL. */
export interface DetectedHud {
  aspect: number;
  skills: { cx: number; cy: number; step: number; size: number } | null;
  minimap: { left: number; top: number; size: number; flip: boolean } | null;
}

export interface LolHudGeometry {
  skillSlots: Record<SkillKey, { left: number; top: number; size: number }>;
  /** Área jugable del minimapa, sin el marco. */
  minimap: { left: number; top: number; size: number; flip: boolean };
}

/**
 * Coordenadas de Q/W/E/R (centro) y del minimapa. Usa lo medido en pantalla cuando existe y,
 * si no, lo calcula con la escala guardada por LoL (constantes medidas a 1080p, escala 7 % y mapa 156 %).
 */
export function computeLolHudGeometry(vw: number, vh: number, cfg?: LolHudConfigInput | null, detected?: DetectedHud | null): LolHudGeometry {
  const gs = Math.max(0, Math.min(1, cfg?.globalScale ?? 0.5));
  const ms = Math.max(0, Math.min(3, cfg?.minimapScale ?? 1));
  const hr = vh / 1080;
  const valid = detected && Math.abs(detected.aspect - vw / vh) < 0.01 ? detected : null;

  const f = (0.667 + 0.333 * gs) * hr;
  const sk = valid?.skills;
  const cx = sk ? sk.cx * vh : vw / 2 - 100.6 * f;
  const top = sk ? sk.cy * vh : vh - 102 * f;
  const step = sk ? sk.step * vh : 66 * f;
  const size = sk ? sk.size * vh : 58 * f;
  const slot = (i: number) => ({ left: cx + (i - 1.5) * step, top, size });

  const flip = Boolean(cfg?.minimapFlip);
  const mm = valid?.minimap && valid.minimap.flip === flip ? valid.minimap : null;
  const mmSize = mm ? mm.size * vh : vh * (0.1038 + 0.105 * ms);
  return {
    skillSlots: { Q: slot(0), W: slot(1), E: slot(2), R: slot(3) },
    minimap: {
      left: mm ? mm.left * vh : flip ? 14 * hr : vw - 14 * hr - mmSize,
      top: mm ? mm.top * vh : vh - 15 * hr - mmSize,
      size: mmSize,
      flip,
    },
  };
}
