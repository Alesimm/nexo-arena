import { listen } from '@tauri-apps/api/event';
import { isTauri } from './api';

interface TauriMeta {
  __TAURI_INTERNALS__?: { metadata?: { currentWebview?: { label?: string } } };
}

/** Nombre de esta ventana en la app de escritorio («main», «panel», «hud»…). */
export const windowLabel = (): string => (typeof window === 'undefined' ? 'main' : (window as unknown as TauriMeta).__TAURI_INTERNALS__?.metadata?.currentWebview?.label ?? 'main');

/** Escucha un aviso de la app de escritorio dirigido a esta ventana. En el navegador no hace nada. */
export function onHost<T>(event: string, cb: (payload: T) => void): () => void {
  if (!isTauri()) return () => {};
  let off: (() => void) | null = null;
  let done = false;
  listen<T>(event, (e) => cb(e.payload), { target: { kind: 'AnyLabel', label: windowLabel() } })
    .then((un) => {
      if (done) un();
      else off = un;
    })
    .catch(() => null);
  return () => {
    done = true;
    off?.();
  };
}
