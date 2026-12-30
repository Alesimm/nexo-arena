/** Nombres, colores y orden de los rangos clasificatorios. */
export const TIER_ES: Record<string, string> = {
  IRON: 'Hierro',
  BRONZE: 'Bronce',
  SILVER: 'Plata',
  GOLD: 'Oro',
  PLATINUM: 'Platino',
  EMERALD: 'Esmeralda',
  DIAMOND: 'Diamante',
  MASTER: 'Maestro',
  GRANDMASTER: 'Gran Maestro',
  CHALLENGER: 'Retador',
};

export const TIER_COLOR: Record<string, string> = {
  IRON: '#9ca3af',
  BRONZE: '#cd7f32',
  SILVER: '#cbd5e1',
  GOLD: '#f59e0b',
  PLATINUM: '#38bdf8',
  EMERALD: '#10b981',
  DIAMOND: '#60a5fa',
  MASTER: '#c084fc',
  GRANDMASTER: '#f87171',
  CHALLENGER: '#fde047',
};

const LADDER = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND'];
const DIVISION: Record<string, number> = { IV: 0, III: 1, II: 2, I: 3 };
const APEX = new Set(['MASTER', 'GRANDMASTER', 'CHALLENGER']);

export interface RankLike {
  tier: string;
  rank: string;
  lp: number;
}

export function rankLabel(q: RankLike | null | undefined): string {
  if (!q) return 'Sin clasificar';
  return `${TIER_ES[q.tier] ?? q.tier}${APEX.has(q.tier) ? '' : ` ${q.rank}`} · ${q.lp} PL`;
}

/**
 * PL acumulados desde Hierro IV. Los PL vuelven a cero en cada división, así que sin esta escala
 * un ascenso se vería como una caída.
 */
export function ladderPoints(q: RankLike): number {
  if (APEX.has(q.tier)) return LADDER.length * 400 + q.lp;
  const tier = LADDER.indexOf(q.tier);
  return tier < 0 ? q.lp : tier * 400 + (DIVISION[q.rank] ?? 0) * 100 + q.lp;
}

/** Rango sin los puntos: «Oro II», «Maestro». */
export const shortRank = (q: RankLike): string => `${TIER_ES[q.tier] ?? q.tier}${APEX.has(q.tier) ? '' : ` ${q.rank}`}`;
