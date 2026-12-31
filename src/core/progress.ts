/** Progreso personal: sesiones, objetivos, tendencia y momentos del día, a partir del historial propio. */

export interface ProgressGame {
  at: number;
  durationSec: number;
  queueId: number;
  mode: string;
  championKey: string;
  win: boolean;
  k: number;
  d: number;
  a: number;
  cs: number;
  damage: number;
}

export type QueueFilter = 'all' | 'ranked' | 'normal' | 'aram';

const isPractice = (g: { queueId?: number; mode?: string }) => g.mode === 'PRACTICETOOL' || g.queueId === 3140;

/** Ni las prácticas ni las partidas rehechas (menos de 5 minutos) cuentan para ningún promedio. */
export const isRealGame = (g: { durationSec: number; queueId?: number; mode?: string }) => g.durationSec >= 300 && !isPractice(g);

/** Cómo acabó, en una palabra. */
export const outcome = (g: { durationSec: number; queueId?: number; mode?: string; win: boolean }): string =>
  isPractice(g) ? 'No cuenta' : !isRealGame(g) ? 'Rehecha' : g.win ? 'Victoria' : 'Derrota';

const isAram = (g: ProgressGame) => g.queueId === 450 || g.mode === 'ARAM' || g.mode === 'KIWI';

export function filterGames<T extends ProgressGame>(games: T[], queue: QueueFilter, championKey = ''): T[] {
  return games.filter((g) => {
    if (championKey && g.championKey !== championKey) return false;
    if (queue === 'ranked') return g.queueId === 420 || g.queueId === 440;
    if (queue === 'normal') return [400, 430, 480, 490].includes(g.queueId);
    if (queue === 'aram') return isAram(g);
    return true;
  });
}

const SESSION_GAP_MS = 2 * 60 * 60_000;
const endOf = (g: ProgressGame) => g.at + g.durationSec * 1000;

export interface PlaySession {
  games: number;
  wins: number;
  losses: number;
  kda: number;
  minutes: number;
  /** Positiva si vas ganando seguido, negativa si vas perdiendo. */
  streak: number;
  /** La última partida terminó hace menos de dos horas. */
  active: boolean;
  endedAt: number;
}

/** Partidas seguidas, sin dos horas de pausa entre medias. `games` va de reciente a antigua. */
export function lastSession(games: ProgressGame[], now = Date.now()): PlaySession | null {
  const real = games.filter(isRealGame);
  if (!real.length) return null;
  const list = [real[0]];
  for (const g of real.slice(1)) {
    if (list[list.length - 1].at - endOf(g) > SESSION_GAP_MS) break;
    list.push(g);
  }
  const wins = list.filter((g) => g.win).length;
  const run = list.findIndex((g) => g.win !== list[0].win);
  const length = run < 0 ? list.length : run;
  const sum = (pick: (g: ProgressGame) => number) => list.reduce((s, g) => s + pick(g), 0);
  return {
    games: list.length,
    wins,
    losses: list.length - wins,
    kda: (sum((g) => g.k) + sum((g) => g.a)) / Math.max(1, sum((g) => g.d)),
    minutes: Math.round(sum((g) => g.durationSec) / 60),
    streak: list[0].win ? length : -length,
    active: now - endOf(real[0]) < SESSION_GAP_MS,
    endedAt: endOf(real[0]),
  };
}

/** Un aviso corto solo cuando aporta algo. */
export function sessionAdvice(s: PlaySession | null): string | null {
  if (!s?.active) return null;
  if (s.streak <= -3) return `Llevas ${-s.streak} derrotas seguidas. Buen momento para descansar un rato antes de la próxima.`;
  if (s.minutes >= 240) return `Llevas ${Math.floor(s.minutes / 60)} horas de juego seguidas. Una pausa ayuda a mantener el nivel.`;
  return null;
}

export type GoalId = 'cs' | 'deaths' | 'damage';

export interface Goal {
  id: GoalId;
  label: string;
  target: number;
  /** Promedio de las últimas partidas. */
  current: number;
  /** Partidas recientes en las que se cumplió, de antigua a reciente. */
  hits: boolean[];
  lowerIsBetter: boolean;
  step: number;
  digits: number;
}

const GOALS: { id: GoalId; label: string; lowerIsBetter: boolean; step: number; digits: number; min: number; of: (g: ProgressGame) => number }[] = [
  { id: 'cs', label: 'Súbditos por minuto', lowerIsBetter: false, step: 0.5, digits: 1, min: 0.5, of: (g) => g.cs / (g.durationSec / 60) },
  { id: 'deaths', label: 'Muertes por partida', lowerIsBetter: true, step: 1, digits: 0, min: 1, of: (g) => g.d },
  { id: 'damage', label: 'Daño por minuto', lowerIsBetter: false, step: 50, digits: 0, min: 50, of: (g) => g.damage / (g.durationSec / 60) },
];

/** Lo que hiciste en una partida concreta respecto a un objetivo. */
export const goalValue = (id: GoalId, g: ProgressGame): number => GOALS.find((d) => d.id === id)!.of(g);

/** Objetivos sobre las últimas 10 partidas. Sin meta elegida se propone una algo mejor que tu media. */
export function buildGoals(games: ProgressGame[], targets: Partial<Record<GoalId, number>> = {}): Goal[] {
  const real = games.filter(isRealGame);
  if (!real.length) return [];
  const recent = real.slice(0, 10);
  const avg = (list: ProgressGame[], of: (g: ProgressGame) => number) => list.reduce((s, g) => s + of(g), 0) / list.length;
  return GOALS.map((def) => {
    const base = avg(real.slice(0, 20), def.of);
    const raw = (base * (def.lowerIsBetter ? 0.88 : 1.08)) / def.step;
    const suggested = Math.max(def.min, (def.lowerIsBetter ? Math.floor(raw) : Math.ceil(raw)) * def.step);
    const chosen = targets[def.id];
    const target = typeof chosen === 'number' && Number.isFinite(chosen) && chosen >= def.min ? chosen : suggested;
    return {
      id: def.id,
      label: def.label,
      target,
      current: avg(recent, def.of),
      hits: recent.map((g) => (def.lowerIsBetter ? def.of(g) <= target : def.of(g) >= target)).reverse(),
      lowerIsBetter: def.lowerIsBetter,
      step: def.step,
      digits: def.digits,
    };
  });
}

const BANDS = [
  { id: 'dawn', label: 'Madrugada', hint: '0 a 6 h', from: 0 },
  { id: 'morning', label: 'Mañana', hint: '6 a 12 h', from: 6 },
  { id: 'afternoon', label: 'Tarde', hint: '12 a 18 h', from: 12 },
  { id: 'night', label: 'Noche', hint: '18 a 24 h', from: 18 },
];

/** Resultados según la hora local a la que empezó cada partida. */
export function timeBands(games: ProgressGame[]) {
  const real = games.filter(isRealGame);
  return BANDS.map((b) => {
    const list = real.filter((g) => {
      const h = new Date(g.at).getHours();
      return h >= b.from && h < b.from + 6;
    });
    return { id: b.id, label: b.label, hint: b.hint, games: list.length, wins: list.filter((g) => g.win).length };
  });
}

/** Valor de cada partida, de antigua a reciente, para dibujar su evolución. */
export function series(games: ProgressGame[], of: (g: ProgressGame) => number, limit = 20): number[] {
  return games.filter(isRealGame).slice(0, limit).map(of).reverse();
}
