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

export interface SkillHint {
  headline: string;
  detail: string;
  urgentR: boolean;
}

/**
 * Determina el mapa real (`12` = ARAM / ARAM Caos / Abismo; `11` = Grieta / Ranked / Normal).
 * Evita mostrar timers de Dragón/Jungla/CS en ARAM Caos o curas de ARAM en Ranked.
 */
export function detectMapId(gameMode?: string | null, queueName?: string | null): 11 | 12 {
  const gm = String(gameMode ?? '').toUpperCase();
  const qn = String(queueName ?? '').toUpperCase();
  if (gm === 'ARAM' || gm === 'KIWI' || gm === 'CHERRY' || qn.includes('ARAM') || qn.includes('CAOS') || qn.includes('ABISMO') || qn.includes('ARENA')) {
    return 12;
  }
  return 11;
}

/** Calcula segundos hasta la próxima oleada de cañón en Grieta (cada 90 s desde ~2:05). */
export function nextCannonWaveSec(gameTime: number): number | null {
  if (gameTime < 0) return null;
  if (gameTime < 125) return Math.ceil(125 - gameTime);
  const elapsed = (gameTime - 125) % 90;
  return elapsed === 0 ? 0 : Math.ceil(90 - elapsed);
}

/** Formatea una cuenta regresiva en `m:ss`. */
export function fmtTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function makeSpawnTimer(id: string, label: string, gameTime: number, spawnAt: number, detail: string): MapTimerItem {
  const remainingSec = Math.max(0, spawnAt - gameTime);
  const progress = Math.max(0, Math.min(1, gameTime / Math.max(1, spawnAt)));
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
    timers.push(makeSpawnTimer('scuttle', 'Escurridizo', t, 210, 'Aparición inicial en el río (3:30)'));
  }
  if ((input.dragonsTaken ?? 0) === 0 || t < 360) {
    timers.push(makeSpawnTimer('dragon', 'Primer Dragón', t, 300, 'Controla visión 45 s antes (5:00)'));
  } else {
    timers.push({
      id: 'dragon-ref',
      label: 'Dragones',
      remainingSec: 0,
      progress: 1,
      status: 'upcoming',
      detail: `${input.dragonsTaken} eliminados · Respawn 5:00 tras caída`,
    });
  }
  if (t < 960) {
    timers.push(makeSpawnTimer('grubs', 'Larvas del Vacío', t, 360, 'Objetivo temprano de placas (6:00)'));
    timers.push(makeSpawnTimer('herald', 'Heraldo', t, 960, 'Presión de torres medias (16:00)'));
  }
  if (t < 1500) {
    timers.push(makeSpawnTimer('atakhan', 'Atakhan', t, 1200, 'Objetivo mayor de mitad de partida (20:00)'));
  }
  timers.push(
    (input.baronsTaken ?? 0) === 0
      ? makeSpawnTimer('baron', 'Barón Nashor', t, 1500, 'Objetivo clave para cerrar partidas (25:00)')
      : { id: 'baron-ref', label: 'Barón Nashor', remainingSec: 0, progress: 1, status: 'upcoming', detail: `${input.baronsTaken} eliminados · Respawn 6:00` },
  );
  return timers;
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
    const waveTip = cannon != null && cannon <= 25 ? `Llega oleada de cañón en ${cannon} s: pícala y backea.` : 'Buen pico de poder (componente clave + botas).';
    return {
      tone: 'good',
      headline: `Buen back · ${g} oro`,
      detail: waveTip,
      targetGold: Math.max(targetGold, 2800),
      cannonInSec: cannon,
    };
  }
  const missing = Math.max(0, earlyTarget - g);
  return {
    tone: 'info',
    headline: `Quédate en línea · faltan ${missing} oro`,
    detail: cannon != null ? `Próxima oleada de cañón en ${fmtTimer(cannon)}. Mantén farm y visión.` : 'Sigue farmeando hasta tu próximo pico de oro.',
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
      steps: ['Mejora Roja', 'Krugs', 'Rapaces', 'Escurridizo / Gank 3:00–3:30'],
      note: 'Busca presión temprana o invasión ligera si tu línea cercana tiene empuje.',
    };
  }
  if (isTank) {
    return {
      title: 'Full Clear seguro (Escudo / Engage)',
      steps: ['Mejora Azul', 'Sapo', 'Lobos', 'Rapaces', 'Mejora Roja', 'Krugs', 'Escurridizo 3:30'],
      note: 'Prioriza nivel 4 sin forzar peleas tempranas antes del escurridizo.',
    };
  }
  return {
    title: 'Full Clear estándar (Nivel 4)',
    steps: ['Mejora Roja', 'Krugs', 'Rapaces', 'Lobos', 'Mejora Azul', 'Sapo', 'Escurridizo 3:30'],
    note: 'Termina antes de las 3:30 para disputar el escurridizo con vida y smite.',
  };
}

export type SkillKey = 'Q' | 'W' | 'E' | 'R';

export interface NextSkillRecommendation {
  key: SkillKey;
  urgentR: boolean;
  reason: string;
}

/**
 * Determina exactamente qué tecla (Q/W/E/R) conviene subir en el nivel actual.
 * Prioriza el orden exacto de la build (1–18) cuando está disponible, con respaldo en la
 * prioridad general y siempre avisando R en los niveles 6, 11 y 16.
 */
export function computeNextSkillKey(
  level: number | null | undefined,
  order?: string[] | null,
  priority: ('Q' | 'W' | 'E')[] = ['Q', 'W', 'E'],
): NextSkillRecommendation {
  const lv = Math.max(1, Math.min(18, Math.floor(level ?? 1)));
  if (lv === 6 || lv === 11 || lv === 16) {
    return { key: 'R', urgentR: true, reason: `Definitiva · Niv. ${lv}` };
  }
  const fromOrder = order?.[lv - 1]?.toUpperCase();
  if (fromOrder === 'Q' || fromOrder === 'W' || fromOrder === 'E' || fromOrder === 'R') {
    return { key: fromOrder, urgentR: fromOrder === 'R', reason: `Orden meta · Niv. ${lv}` };
  }
  const fallback = lv <= 9 ? priority[0] : lv <= 13 ? priority[1] : priority[2];
  return { key: fallback ?? 'Q', urgentR: false, reason: `Prioridad ${priority.join(' › ')}` };
}

/** Recordatorio de qué habilidad subir según nivel actual y prioridad del campeón. */
export function computeSkillHint(level: number | null | undefined, priority: ('Q' | 'W' | 'E')[] = ['Q', 'W', 'E']): SkillHint {
  const lv = Math.max(1, level ?? 1);
  const urgentR = lv === 6 || lv === 11 || lv === 16;
  const maxOrder = priority.join(' › ');
  if (urgentR) {
    return {
      headline: `¡Sube tu R (Definitiva) · Nivel ${lv}!`,
      detail: `Luego continúa maximizando: ${maxOrder}`,
      urgentR: true,
    };
  }
  const focus = lv <= 9 ? priority[0] : lv <= 13 ? priority[1] : priority[2];
  return {
    headline: `Prioridad ahora: ${focus} (${maxOrder})`,
    detail: lv < 6 ? `Próximo pico fuerte: R en nivel 6 (faltan ${6 - lv}).` : `Maximiza ${maxOrder} y sube R en 6 / 11 / 16.`,
    urgentR: false,
  };
}
