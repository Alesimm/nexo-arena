import type { ChampSelectState } from '../bridge/client';
import type { MetaData } from '../data/meta';
import { inferTeamPositions, toLanePos, type LanePos } from './roles';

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

/**
 * Tu rival de línea durante la selección. Desde el parche 27.1 LoL enseña los roles rivales al final:
 * si llega ese dato manda. Si no, solo se estima cuando ya se ven los cinco campeones.
 */
export function selectOpponent(
  cs: ChampSelectState | null | undefined,
  meta: Pick<MetaData, 'recsByChampKey'> | null,
  position: LanePos | null,
): { championKey: string; confirmed: boolean } | null {
  if (!cs || !position || cs.benchEnabled) return null;
  const told = cs.theirTeam.find((m) => m.championKey && toLanePos(m.position) === position);
  if (told?.championKey) return { championKey: told.championKey, confirmed: true };
  if (cs.theirTeam.length !== 5 || !cs.theirTeam.every((m) => m.championKey) || !meta) return null;
  const at = inferTeamPositions(cs.theirTeam, meta.recsByChampKey).indexOf(position);
  return at >= 0 ? { championKey: cs.theirTeam[at].championKey!, confirmed: false } : null;
}
