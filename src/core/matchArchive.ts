import type { LcuMatchDetail } from '../bridge/client';

/**
 * Detalles de partida guardados en este equipo. Una partida terminada no cambia:
 * leída una vez, se puede volver a abrir con LoL cerrado y sin conexión.
 */

const PREFIX = 'veyralol/match/';
/** Sale al guardar una partida nueva. */
export const MATCH_EVENT = 'veyralol:match';
export const MAX_DETAILS = 150;

const keys = (): string[] => {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(PREFIX)) out.push(key);
  }
  return out;
};

export function savedDetail(id: string): LcuMatchDetail | null {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null') as LcuMatchDetail | null;
    return raw && Array.isArray(raw.players) && raw.players.length > 0 && raw.teams ? raw : null;
  } catch {
    return null;
  }
}

/** Todos los detalles guardados, sin orden. */
export function allDetails(): LcuMatchDetail[] {
  try {
    return keys().flatMap((key) => savedDetail(key.slice(PREFIX.length)) ?? []);
  } catch {
    return [];
  }
}

export function hasDetail(id: string): boolean {
  try {
    return localStorage.getItem(PREFIX + id) !== null;
  } catch {
    return false;
  }
}

const atOf = (key: string) => savedDetail(key.slice(PREFIX.length))?.at ?? 0;

/** Guarda el detalle y suelta los más antiguos cuando hay demasiados. */
export function saveDetail(id: string, detail: LcuMatchDetail): void {
  if (!detail.players?.length) return;
  try {
    localStorage.setItem(PREFIX + id, JSON.stringify(detail));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(MATCH_EVENT));
    const all = keys();
    if (all.length <= MAX_DETAILS) return;
    const oldest = all.map((key) => ({ key, at: atOf(key) })).sort((a, b) => a.at - b.at);
    for (const { key } of oldest.slice(0, all.length - MAX_DETAILS)) localStorage.removeItem(key);
  } catch {
    /* sin espacio: se vuelve a pedir la próxima vez */
  }
}

/** Al olvidar una cuenta también se borran las partidas abiertas. */
export function clearDetails(): void {
  try {
    for (const key of keys()) localStorage.removeItem(key);
  } catch {
    /* ignorar */
  }
}
