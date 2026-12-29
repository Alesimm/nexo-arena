import type { RuneRec } from '../data/meta';

/** Posición con los nombres del juego. */
export type LanePos = 'TOP' | 'JUNGLE' | 'MIDDLE' | 'BOTTOM' | 'UTILITY';
export const LANE_POSITIONS: LanePos[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
export const LANE_POS_LABEL: Record<LanePos, string> = { TOP: 'Superior', JUNGLE: 'Jungla', MIDDLE: 'Medio', BOTTOM: 'Tirador', UTILITY: 'Soporte' };

const ALIAS: Record<string, LanePos> = {
  TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', MIDDLE: 'MIDDLE', ADC: 'BOTTOM', BOT: 'BOTTOM', BOTTOM: 'BOTTOM', SUPPORT: 'UTILITY', UTILITY: 'UTILITY',
};
export const toLanePos = (raw?: string | null): LanePos | null => ALIAS[String(raw ?? '').toUpperCase()] ?? null;

const SMITE = 11;
export const JUNGLE_PETS = [1101, 1102, 1103];
/** Atlas del Mundo y todas sus mejoras. */
const SUPPORT_ITEMS = new Set([3865, 3866, 3867, 3869, 3870, 3871, 3876, 3877]);

export interface RoleClue {
  position?: string | null;
  championKey?: string | null;
  /** Identificadores numéricos (selección) o nombres internos (partida). */
  spells?: (number | string)[];
  itemIds?: number[];
}

const hasSmite = (p: RoleClue) => Boolean(p.spells?.some((s) => s === SMITE || /smite/i.test(String(s))));

/**
 * Reparte las posiciones de un equipo cuando el juego no las informa (personalizadas, práctica, normales).
 * Manda lo que dice el juego; después Aplastar, los objetos de jungla o soporte y la posición habitual del campeón.
 */
export function inferTeamPositions(team: RoleClue[], recsByChampKey?: Record<string, RuneRec[]> | null): (LanePos | null)[] {
  if (!team.length || team.length > 5) return team.map((p) => toLanePos(p.position));
  const someoneSmites = team.some(hasSmite);
  const scores = team.map((p) => {
    const told = toLanePos(p.position);
    const recs = (p.championKey ? recsByChampKey?.[p.championKey] : undefined) ?? [];
    return LANE_POSITIONS.map((pos) => {
      let s = 0;
      if (told === pos) s += 100;
      if (pos === 'JUNGLE') {
        if (hasSmite(p)) s += 160;
        else if (someoneSmites) s -= 60;
        if (p.itemIds?.some((id) => JUNGLE_PETS.includes(id))) s += 60;
      }
      if (pos === 'UTILITY' && p.itemIds?.some((id) => SUPPORT_ITEMS.has(id))) s += 60;
      const rec = recs.find((r) => r.mapId === 11 && toLanePos(r.position) === pos);
      if (rec) s += rec.isDefaultPosition ? 10 : 6;
      return s;
    });
  });

  let best = -Infinity;
  let bestPick: number[] = [];
  const pick: number[] = [];
  const walk = (i: number, used: number, sum: number) => {
    if (i === team.length) {
      if (sum > best) {
        best = sum;
        bestPick = [...pick];
      }
      return;
    }
    for (let j = 0; j < LANE_POSITIONS.length; j++) {
      if (used & (1 << j)) continue;
      pick[i] = j;
      walk(i + 1, used | (1 << j), sum + scores[i][j]);
    }
  };
  walk(0, 0, 0);
  // Sin ninguna pista a favor es mejor no afirmar nada, salvo que sea el único hueco de un equipo completo.
  return team.map((_, i) => (scores[i][bestPick[i]] > 0 || (team.length === 5 && recsByChampKey) ? LANE_POSITIONS[bestPick[i]] : null));
}
