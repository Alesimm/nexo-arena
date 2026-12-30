import { useSyncExternalStore } from 'react';
import { windowLabel } from '../bridge/events';

/**
 * ¿Merece la pena dibujar esta ventana? No, si está oculta, minimizada o tapada por el juego.
 * Dormida conserva su último contenido, pero no repinta ni anima: así no le quita recursos a la partida.
 */
// Las ventanas del overlay se crean ocultas: duermen hasta que la app de escritorio diga lo contrario.
let covered = windowLabel() !== 'main';
let last = true;
const subs = new Set<() => void>();

export const isAwake = (): boolean => typeof document === 'undefined' || (!document.hidden && !covered);

function sync(): void {
  const now = isAwake();
  if (now === last) return;
  last = now;
  document.documentElement.classList.toggle('asleep', !now);
  subs.forEach((s) => s());
}

/** Lo dice la app de escritorio: la ventana está oculta o el juego la tapa por completo. */
export function setCovered(next: boolean): void {
  covered = next;
  sync();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', sync);
  sync();
}

export function onAwakeChange(cb: () => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}

export const useAwake = (): boolean => useSyncExternalStore(onAwakeChange, isAwake);
