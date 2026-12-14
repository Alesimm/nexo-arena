import { useSyncExternalStore } from 'react';
import type { AppState, OverlaySettings } from './core/types';

/** Lo que la app de escritorio sabe hacer además de la web: el overlay y su atajo global. */
export interface DetectedAugmentCard {
  slot: number;
  cx: number;
  cy: number;
  id: number;
  name: string;
  nameEn: string;
  tier: number;
  tierLabel: string;
  score: number;
  lowSample: boolean;
  bestPick: boolean;
}

export interface DetectedAugmentsState {
  championName: string;
  championId: string | null;
  avgCy: number;
  cards: DetectedAugmentCard[];
}

export interface DesktopState {
  version: string;
  overlay: { mode: OverlayMode };
  /** Cartas de aumentos detectadas en pantalla (solo en ARAM Caos / Arena cuando aparecen). */
  augments?: DetectedAugmentsState | null;
  /** true si el atajo está activo (por Electron o por respaldo Win32). */
  hotkeyOk: boolean;
  /** true si Electron registró el acelerador sin conflicto con otros programas. */
  shortcutOk?: boolean;
  /** true si el vigilante de respaldo Win32 está activo (funciona incluso dentro de LoL). */
  win32Hook?: boolean;
  /** true si League of Legends está en primer plano ahora mismo. */
  lolFocused?: boolean;
  /** Timestamp de la última vez que el atajo llegó al proceso principal. */
  lastHotkeyAt?: number | null;
}

export type OverlayMode = 'hidden' | 'compact' | 'panel' | 'augments';

// undefined = todavía no se ha preguntado; null = no es la app de escritorio.
let desk: DesktopState | null | undefined;
const subs = new Set<() => void>();

async function call(path: string, body?: unknown): Promise<DesktopState | null> {
  try {
    const res = await fetch(`/desktop/${path}`, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    return (await res.json()) as DesktopState;
  } catch {
    return null;
  }
}

function set(next: DesktopState | null) {
  desk = next;
  subs.forEach((s) => s());
}

const subscribe = (cb: () => void) => {
  subs.add(cb);
  if (desk === undefined) {
    desk = null;
    void call('state').then(set);
  }
  return () => subs.delete(cb);
};

/** Estado de la app de escritorio, o `null` cuando se usa desde el navegador. */
export function useDesktop(): DesktopState | null {
  return useSyncExternalStore(subscribe, () => desk ?? null);
}

export const pushOverlayConfig = (config: OverlaySettings) => call('overlay/config', config).then(set);
export const pushTrayConfig = (closeToTray: boolean) => call('tray/config', { closeToTray }).then(set);
export const quitApp = () => call('quit', {});
export const setOverlayMode = (mode: OverlayMode | 'auto') => call('overlay/mode', { mode }).then(set);
export const setCompactMove = (on: boolean) => call('overlay/move-compact', { on }).then(set);
export const resetOverlayPos = () => call('overlay/reset-pos', {}).then(set);
export const focusMainWindow = (route?: string) => call('focus', { route: route ?? null });
export const refreshDesktopState = () => call('state').then(set);
export const previewAugmentOverlay = (on: boolean) => call('augments/preview', { on }).then(set);

/** Guarda una copia automática en disco (%APPDATA%/Nexo Arena/app-state.json) en Electron. */
export async function saveDesktopBackup(state: AppState): Promise<void> {
  try {
    await fetch('/desktop/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
  } catch {
    // En modo navegador no existe /desktop/backup: se ignora sin ruido.
  }
}

/** Recupera el respaldo en disco si localStorage está vacío en la app de escritorio. */
export async function loadDesktopBackup(): Promise<AppState | null> {
  try {
    const res = await fetch('/desktop/backup', { cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    const body = (await res.json()) as { state?: AppState | null };
    return body?.state && body.state.version === 1 && Array.isArray(body.state.players) ? body.state : null;
  } catch {
    return null;
  }
}
