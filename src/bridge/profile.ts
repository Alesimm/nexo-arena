import { useCallback, useEffect, useRef, useState } from 'react';
import { forgetHistory, HISTORY_EVENT, loadHistory, recordProfile, type AccountHistory } from '../core/history';
import { clearDetails, hasDetail } from '../core/matchArchive';
import { clearLastProfile, loadLastProfile, mergePublicProfile, profileFromPublic, saveLastProfile, type SavedLcuProfile } from '../core/profileCache';
import { clearFriends, saveFriends } from '../core/recent';
import { fetchLcuFriends, fetchLcuMe, fetchTrackerSummoner, useBridgeValue, type LcuMatchItem } from './client';
import { loadMatchDetail } from './matchDetail';

const REFRESH_MS = 5 * 60_000;

/** Con LoL abierto se guarda el detalle de las últimas partidas: así se pueden abrir después sin el cliente. */
const KEEP_DETAILS = 20;
let archiving = false;

async function archiveRecent(matches: LcuMatchItem[], riotId: string, region: string): Promise<void> {
  if (archiving) return;
  archiving = true;
  // Tres fallos seguidos: el cliente se cerró a medias y ya seguirá la próxima vez.
  let failed = 0;
  for (const m of matches.slice(0, KEEP_DETAILS)) {
    if (failed >= 3) break;
    if (hasDetail(m.id)) continue;
    await loadMatchDetail(m, { riotId, region, online: true }).then(
      () => (failed = 0),
      () => failed++,
    );
    await new Promise((r) => window.setTimeout(r, 250));
  }
  archiving = false;
}

/**
 * Mi cuenta de LoL. Con el cliente abierto lee de él; con el cliente cerrado actualiza la última
 * cuenta conocida con datos públicos, así el perfil y el tracker no dependen de tener el juego abierto.
 */
export function useMyProfile(region: string) {
  const available = useBridgeValue((s) => s !== null);
  const online = useBridgeValue((s) => Boolean(s?.lcu.connected));
  const inGame = useBridgeValue((s) => Boolean(s?.live));
  const resultId = useBridgeValue((s) => s?.result?.gameId ?? null);
  const [profile, setProfile] = useState<SavedLcuProfile | null>(() => loadLastProfile());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const refresh = useCallback(
    async (manual = false) => {
      const mine = ++request.current;
      const saved = loadLastProfile();
      if (!online && !saved?.riotId.includes('#')) return;
      setLoading(true);
      setError(null);
      try {
        const next = online ? await fetchLcuMe() : mergePublicProfile(saved!, await fetchTrackerSummoner(saved!.riotId, region, manual));
        if (mine !== request.current) return;
        // Conserva lo que ya se sabía si la fuente no devuelve historial en este momento.
        recordProfile(next);
        const known = saved?.riotId === next.riotId ? saved.matches : [];
        setProfile(saveLastProfile(next.matches.length ? next : { ...next, matches: known }));
        if (online) {
          void fetchLcuFriends().then((names) => names && saveFriends(next.riotId, names));
          void archiveRecent(next.matches, next.riotId, region);
        }
      } catch (e) {
        if (mine === request.current) setError((e as Error).message);
      } finally {
        if (mine === request.current) setLoading(false);
      }
    },
    [online, region],
  );

  // Al abrir la pantalla, al conectar o cerrar LoL y al terminar una partida; después, cada 5 minutos.
  useEffect(() => {
    if (!available || inGame) return;
    void refresh();
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [available, inGame, resultId, refresh]);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  // Al recuperar una copia aparece la cuenta vinculada sin reiniciar la app.
  useEffect(() => {
    const sync = () => setProfile((cur) => cur ?? loadLastProfile());
    window.addEventListener(HISTORY_EVENT, sync);
    return () => window.removeEventListener(HISTORY_EVENT, sync);
  }, []);

  const forget = useCallback(() => {
    request.current++;
    const old = loadLastProfile();
    if (old) forgetHistory(old.riotId);
    clearDetails();
    clearFriends();
    clearLastProfile();
    setProfile(null);
    setLoading(false);
  }, []);

  /** Vincula una cuenta con su Riot ID y datos públicos, sin necesidad de abrir LoL. */
  const link = useCallback(async (riotId: string, inRegion: string) => {
    const mine = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const next = profileFromPublic(await fetchTrackerSummoner(riotId, inRegion, true));
      if (mine !== request.current) return false;
      recordProfile(next);
      setProfile(saveLastProfile(next));
      return true;
    } catch (e) {
      if (mine === request.current) setError((e as Error).message);
      return false;
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);

  return { profile, loading, error, online, refresh, forget, link };
}

/** Historial acumulado de una cuenta; se actualiza cuando entra una partida o cambia un objetivo. */
export function useHistory(riotId: string | null | undefined): AccountHistory {
  const [data, setData] = useState(() => loadHistory(riotId));
  useEffect(() => {
    const sync = () => setData(loadHistory(riotId));
    sync();
    window.addEventListener(HISTORY_EVENT, sync);
    return () => window.removeEventListener(HISTORY_EVENT, sync);
  }, [riotId]);
  return data;
}
