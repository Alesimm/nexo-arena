import type { LcuMeProfile } from '../bridge/client';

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
