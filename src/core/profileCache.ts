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

/** Guarda lo recién leído sin perder las partidas conocidas si la fuente no devolvió historial esta vez. */
export function rememberProfile(next: LcuMeProfile): SavedLcuProfile {
  const last = loadLastProfile();
  return saveLastProfile(next.matches.length || last?.riotId !== next.riotId ? next : { ...next, matches: last.matches });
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
export const sameMatch = (a: LcuMatchItem, b: LcuMatchItem) =>
  a.championKey === b.championKey && a.k === b.k && a.d === b.d && a.a === b.a && Math.abs(a.at - b.at) < 90 * 60_000;

const iconOf = (fresh: TrackerSummonerData): number | null => {
  const icon = /(\d+)\.(?:jpg|jpeg|png|webp)/i.exec(fresh.profileImageUrl ?? '')?.[1];
  return icon ? Number(icon) : null;
};

const newest = (matches: LcuMatchItem[]) => matches.reduce<LcuMatchItem | null>((top, m) => (!top || m.at > top.at ? m : top), null);

/**
 * La fuente pública tarda en enterarse de las partidas recientes. Si aún no tiene la última que ya se leyó del
 * cliente, su rango también es anterior y no debe pisar al guardado.
 */
export function publicIsBehind(saved: LcuMatchItem[], fresh: LcuMatchItem[]): boolean {
  const mine = newest(saved);
  if (!mine) return false;
  const theirs = newest(fresh);
  return !theirs || (mine.at > theirs.at && !fresh.some((m) => sameMatch(m, mine)));
}

/** Pone al día la copia local con datos públicos cuando el cliente de LoL está cerrado. */
export function mergePublicProfile(saved: LcuMeProfile, fresh: TrackerSummonerData): LcuMeProfile {
  const added = fresh.matches.filter((m) => !saved.matches.some((old) => sameMatch(old, m)));
  const [first, second] = publicIsBehind(saved.matches, fresh.matches) ? [saved, fresh] : [fresh, saved];
  return {
    ...saved,
    source: added.length || fresh.solo || fresh.flex ? 'public' : saved.source,
    level: fresh.level ?? saved.level,
    profileIconId: iconOf(fresh) ?? saved.profileIconId ?? null,
    solo: first.solo ?? second.solo,
    flex: first.flex ?? second.flex,
    matches: [...added, ...saved.matches].sort((a, b) => b.at - a.at).slice(0, 40),
  };
}

/** Perfil creado solo con el Riot ID, sin haber abierto el cliente de LoL. */
export function profileFromPublic(fresh: TrackerSummonerData): LcuMeProfile {
  const blank: LcuMeProfile = {
    source: 'public',
    riotId: fresh.riotId,
    puuid: null,
    level: null,
    profileIconId: null,
    solo: null,
    flex: null,
    mastery: [],
    matches: [],
  };
  return mergePublicProfile(blank, fresh);
}
