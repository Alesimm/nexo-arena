import { savedDetail, saveDetail } from '../core/matchArchive';
import { sameMatch } from '../core/profileCache';
import { fetchLcuMatchDetail, fetchTrackerMatchDetail, fetchTrackerSummoner, type LcuMatchDetail, type LcuMatchItem, type TrackerMatchItem } from './client';

export interface DetailSource {
  riotId: string;
  region: string;
  /** Con el cliente de LoL abierto se le puede preguntar a él. */
  online: boolean;
}

export const NO_DETAIL = 'Esta partida ya no está en la fuente pública, que solo conserva las más recientes. Se puede recuperar abriendo LoL si sigue en el historial del cliente.';

/**
 * Detalle completo de una partida, con LoL abierto o cerrado. Orden: copia de este equipo, fuente pública,
 * cliente de LoL y, si la partida se guardó desde el cliente, su gemela en la fuente pública.
 */
export async function loadMatchDetail(match: LcuMatchItem, { riotId, region, online }: DetailSource): Promise<LcuMatchDetail> {
  const saved = savedDetail(match.id);
  if (saved) return saved;
  const createdAt = (match as Partial<TrackerMatchItem>).createdAt;
  const tries: (() => Promise<LcuMatchDetail | null>)[] = [];
  if (createdAt) tries.push(() => fetchTrackerMatchDetail(match.id, createdAt, region, riotId));
  else if (online) tries.push(() => fetchLcuMatchDetail(match.id));
  if (!createdAt && riotId.includes('#')) {
    tries.push(async () => {
      const twin = (await fetchTrackerSummoner(riotId, region)).matches.find((m) => sameMatch(m, match));
      return twin ? fetchTrackerMatchDetail(twin.id, twin.createdAt, region, riotId) : null;
    });
  }
  let failure: Error | null = null;
  for (const attempt of tries) {
    try {
      const detail = await attempt();
      if (detail) {
        saveDetail(match.id, detail);
        return detail;
      }
    } catch (e) {
      failure = e as Error;
    }
  }
  throw failure ?? new Error(NO_DETAIL);
}
