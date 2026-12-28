import type { LcuMeProfile, LcuMatchItem, TrackerSummonerData } from '../bridge/client';

const KEY = 'nexo-arena/last-profile-v1';

export interface SavedLcuProfile extends LcuMeProfile {
  savedAt: number;
}

/** Guarda la última cuenta conectada del cliente de LoL para verla incluso con LoL cerrado. */
export function saveLastProfile(profile: LcuMeProfile): SavedLcuProfile {
  const saved: SavedLcuProfile = { ...profile, savedAt: Date.now() };
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    /* sin espacio o entorno sin localStorage */
  }
  return saved;
}

/** Recupera la última cuenta guardada localmente, o `null` si nunca se sincronizó ninguna. */
export function loadLastProfile(): SavedLcuProfile | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedLcuProfile;
    if (!parsed || typeof parsed.riotId !== 'string' || !Array.isArray(parsed.matches)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Olvida la última cuenta guardada localmente. */
export function clearLastProfile(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignorar */
  }
}

/** Una misma partida llega con distinto identificador según la fuente: se compara por campeón, KDA e inicio. */
const sameMatch = (a: LcuMatchItem, b: LcuMatchItem) =>
  a.championKey === b.championKey && a.k === b.k && a.d === b.d && a.a === b.a && Math.abs(a.at - b.at) < 90 * 60_000;

/** Pone al día la copia local con datos públicos cuando el cliente de LoL está cerrado. */
export function mergePublicProfile(saved: LcuMeProfile, fresh: TrackerSummonerData): LcuMeProfile {
  const added = fresh.matches.filter((m) => !saved.matches.some((old) => sameMatch(old, m)));
  return {
    ...saved,
    source: added.length || fresh.solo || fresh.flex ? 'public' : saved.source,
    level: fresh.level ?? saved.level,
    solo: fresh.solo ?? saved.solo,
    flex: fresh.flex ?? saved.flex,
    matches: [...added, ...saved.matches].sort((a, b) => b.at - a.at).slice(0, 40),
  };
}
