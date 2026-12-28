import { useCallback, useEffect, useRef, useState } from 'react';
import { clearLastProfile, loadLastProfile, mergePublicProfile, saveLastProfile, type SavedLcuProfile } from '../core/profileCache';
import { fetchLcuMe, fetchTrackerSummoner, useBridge } from './client';

const REFRESH_MS = 5 * 60_000;

/**
 * Mi cuenta de LoL. Con el cliente abierto lee de él; con el cliente cerrado actualiza la última
 * cuenta conocida con datos públicos, así el perfil y el tracker no dependen de tener el juego abierto.
 */
export function useMyProfile(region: string) {
  const bridge = useBridge();
  const available = bridge !== null;
  const online = Boolean(bridge?.lcu.connected);
  const inGame = Boolean(bridge?.live);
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
  }, [available, inGame, refresh]);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );

  const forget = useCallback(() => {
    request.current++;
    clearLastProfile();
    setProfile(null);
    setLoading(false);
  }, []);

  return { profile, loading, error, online, refresh, forget };
}
