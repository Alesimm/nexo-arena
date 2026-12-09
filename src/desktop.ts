import { useSyncExternalStore } from 'react';
import type { OverlaySettings } from './core/types';

/** Lo que la app de escritorio sabe hacer además de la web: el overlay y su atajo global. */
export interface DesktopState {
  version: string;
  overlay: { mode: OverlayMode };
  /** false si otro programa ya tiene ocupado el atajo elegido. */
  hotkeyOk: boolean;
}

export type OverlayMode = 'hidden' | 'compact' | 'panel';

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
export const setOverlayMode = (mode: OverlayMode | 'auto') => call('overlay/mode', { mode }).then(set);
export const focusMainWindow = (route?: string) => call('focus', { route: route ?? null });
