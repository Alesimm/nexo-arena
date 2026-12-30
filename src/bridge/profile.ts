import { useCallback, useEffect, useRef, useState } from 'react';
import { forgetHistory, HISTORY_EVENT, loadHistory, recordProfile, type AccountHistory } from '../core/history';
import { clearLastProfile, loadLastProfile, mergePublicProfile, profileFromPublic, saveLastProfile, type SavedLcuProfile } from '../core/profileCache';
import { fetchLcuMe, fetchTrackerSummoner, useBridgeValue } from './client';

const REFRESH_MS = 5 * 60_000;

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
