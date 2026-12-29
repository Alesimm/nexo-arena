import { useSyncExternalStore } from 'react';
import type { LanePos } from './roles';

/** Lo que el jugador eligió en el tablero. Lo comparten la app, el panel y el HUD, que son ventanas distintas. */
export interface ActiveBuild {
  champId: string;
  mapId: number;
  /** Rol corregido a mano; sin él se usa el detectado. */
  position?: LanePos | null;
  variantId?: string | null;
  runeId?: string | null;
  keystone?: number | null;
  at: number;
}

const KEY = 'veyralol/active-build';
/** Pasado este tiempo la elección pertenece a otra partida. */
const MAX_AGE_MS = 3 * 60 * 60_000;

const listeners = new Set<() => void>();
let raw: string | null | undefined;
let value: ActiveBuild | null = null;

export function parseActiveBuild(text: string | null): ActiveBuild | null {
  if (!text) return null;
  try {
    const b = JSON.parse(text) as ActiveBuild;
    return b && typeof b.champId === 'string' && typeof b.mapId === 'number' && typeof b.at === 'number' ? b : null;
  } catch {
    return null;
  }
}

function read(): ActiveBuild | null {
  let next: string | null = null;
  try {
    next = localStorage.getItem(KEY);
  } catch {
    /* sin almacenamiento */
  }
  if (next !== raw) {
    raw = next;
    value = parseActiveBuild(next);
  }
  return value;
}

/** La elección vale para el mismo campeón y mapa, y solo durante unas horas. */
export function matchBuild(b: ActiveBuild | null, champId: string | undefined, mapId: number, now = Date.now()): ActiveBuild | null {
  return b && b.champId === champId && b.mapId === mapId && now - b.at < MAX_AGE_MS ? b : null;
}

export function saveActiveBuild(champId: string, mapId: number, change: Partial<Omit<ActiveBuild, 'champId' | 'mapId' | 'at'>>): void {
  const prev = matchBuild(read(), champId, mapId);
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...prev, ...change, champId, mapId, at: Date.now() }));
  } catch {
    /* sin almacenamiento */
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  const onStorage = (e: StorageEvent) => e.key === KEY && listener();
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useActiveBuild(champId: string | undefined, mapId: number): ActiveBuild | null {
  return matchBuild(useSyncExternalStore(subscribe, read), champId, mapId);
}
