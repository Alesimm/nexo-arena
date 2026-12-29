import type { ChampSelectState } from '../bridge/client';
import type { MetaData } from '../data/meta';
import { inferTeamPositions, type LanePos } from './roles';

/** Tu posición en la selección: la que asigna el juego o, si no la dice, la que indican tus hechizos y campeón. */
export function selectPosition(cs: ChampSelectState | null | undefined, meta: Pick<MetaData, 'recsByChampKey'> | null): LanePos | null {
  if (!cs || cs.localCellId == null) return null;
  const at = cs.myTeam.findIndex((m) => m.cellId === cs.localCellId);
  if (at < 0) return null;
  const me = cs.myTeam[at];
  // Sin campeón ni posición no hay nada que deducir todavía.
  if (!me.position && !me.championKey) return null;
  return inferTeamPositions(cs.myTeam, meta?.recsByChampKey)[at];
}
