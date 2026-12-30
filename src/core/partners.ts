import type { LanePos } from './roles';

export interface PartnerRow {
  championId: string;
  name: string;
  play: number;
  win: number;
  winRate: number;
}

/** Línea con la que más se coopera desde cada rol: la primera que se muestra. */
export const PARTNER_LANE: Record<LanePos, LanePos> = {
  TOP: 'JUNGLE',
  JUNGLE: 'MIDDLE',
  MIDDLE: 'JUNGLE',
  BOTTOM: 'UTILITY',
  UTILITY: 'BOTTOM',
};

/**
 * Ordena por victorias corregidas por muestra: con pocas partidas el porcentaje se acerca al 50 %,
 * para que un 56 % de 890 partidas no adelante por azar a un 54 % de 9.000.
 */
export function rankPartners<T extends PartnerRow>(rows: T[], limit = 5): T[] {
  const PRIOR = 1000;
  const score = (r: T) => (r.win + PRIOR * 0.5) / (r.play + PRIOR);
  return rows
    .filter((r) => r.play >= 100)
    .sort((a, b) => score(b) - score(a))
    .slice(0, limit);
}
