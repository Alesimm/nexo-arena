import { useEffect, useRef, useState } from 'react';
import { isAwake, onAwakeChange } from '../core/awake';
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
export function loadMatchDetail(match: LcuMatchItem, source: DetailSource): Promise<LcuMatchDetail> {
  const saved = savedDetail(match.id);
  if (saved) return Promise.resolve(saved);
  // Abrir una partida mientras se está leyendo en segundo plano no la pide dos veces.
  const key = `${source.riotId}:${source.online}:${match.id}`;
  const running = inFlight.get(key);
  if (running) return running;
  const job = readDetail(match, source).finally(() => inFlight.delete(key));
  inFlight.set(key, job);
  return job;
}

const inFlight = new Map<string, Promise<LcuMatchDetail>>();

async function readDetail(match: LcuMatchItem, { riotId, region, online }: DetailSource): Promise<LcuMatchDetail> {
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

/**
 * Los diez jugadores de las partidas que se están viendo. Lo guardado sale al momento; lo que falta se pide
 * de una en una y se deja al segundo fallo seguido: a partir de ahí la fuente ya no las conserva.
 */
export function useDetails(matches: LcuMatchItem[], load: (m: LcuMatchItem) => Promise<LcuMatchDetail>, limit = 20): { details: Record<string, LcuMatchDetail>; waiting: Set<string> } {
  const [details, setDetails] = useState<Record<string, LcuMatchDetail>>(() => fromDisk(matches, {}));
  /** Las que aún están en camino; una partida que la fuente ya no tiene deja de esperarse. */
  const [waiting, setWaiting] = useState<Set<string>>(() => new Set());
  const known = useRef(details);
  known.current = details;
  const loadRef = useRef(load);
  loadRef.current = load;
  // Con la ventana oculta no se pide nada: se sigue al volver a verla.
  const [awake, setAwake] = useState(isAwake);
  useEffect(() => onAwakeChange(() => setAwake(isAwake())), []);
  const ids = matches.map((m) => m.id).join();

  useEffect(() => {
    let alive = true;
    const add = (more: Record<string, LcuMatchDetail>) => {
      if (Object.keys(more).length) setDetails((cur) => ({ ...cur, ...more }));
    };
    const saved = fromDisk(matches, known.current);
    add(saved);
    const missing = awake ? matches.filter((m) => !known.current[m.id] && !saved[m.id]).slice(0, limit) : [];
    setWaiting((cur) => (cur.size || missing.length ? new Set(missing.map((m) => m.id)) : cur));
    void (async () => {
      let failed = 0;
      for (const m of missing) {
        await loadRef.current(m).then(
          (d) => {
            failed = 0;
            if (alive) add({ [m.id]: d });
          },
          () => failed++,
        );
        if (!alive) return;
        if (failed >= 2) return setWaiting(new Set());
        setWaiting((cur) => {
          const next = new Set(cur);
          next.delete(m.id);
          return next;
        });
      }
    })();
    return () => {
      alive = false;
    };
  }, [ids, awake]);
  return { details, waiting };
}

function fromDisk(matches: LcuMatchItem[], known: Record<string, LcuMatchDetail>): Record<string, LcuMatchDetail> {
  const out: Record<string, LcuMatchDetail> = {};
  for (const m of matches) {
    const saved = known[m.id] ? null : savedDetail(m.id);
    if (saved) out[m.id] = saved;
  }
  return out;
}
