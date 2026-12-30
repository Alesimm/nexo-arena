import { apiFetch, isTauri } from '../bridge/api';
import type { Diagnostics } from '../desktop';

const MAX_PER_SESSION = 20;
const sent = new Set<string>();

/** Mensaje y primeras líneas de la pila, en una sola línea. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, 600);
  const stack = (error.stack ?? '').split('\n').filter((l) => /^\s*at /.test(l)).slice(0, 4).map((l) => l.trim());
  return [`${error.name}: ${error.message}`, ...stack].join(' | ').slice(0, 1000);
}

/** Apunta un fallo de la interfaz en el registro local. Cada mensaje se guarda una vez por sesión. */
export function logError(error: unknown): void {
  const message = describeError(error);
  if (!isTauri() || sent.has(message) || sent.size >= MAX_PER_SESSION) return;
  sent.add(message);
  void apiFetch('/desktop/log', { method: 'POST', body: JSON.stringify({ message }) }).catch(() => null);
}

export function watchErrors(): void {
  window.addEventListener('error', (e) => logError(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => logError(e.reason));
}

/** Informe en texto para pegar al pedir ayuda. */
export function diagnosticsText(d: Diagnostics, view: { width: number; height: number; scale: number; userAgent: string }): string {
  const yes = (v: boolean) => (v ? 'sí' : 'no');
  return [
    `VeyraLoL ${d.version}`,
    `Windows ${d.windows || 'desconocido'} · WebView2 ${/Edg\/([\d.]+)/.exec(view.userAgent)?.[1] ?? 'desconocido'}`,
    `Pantalla ${view.width}×${view.height} · escala ${Math.round(view.scale * 100)} %`,
    `LoL conectado: ${yes(d.lolConnected)} · fase ${d.phase}${d.queueId ? ` · cola ${d.queueId}` : ''} · HUD medido: ${yes(d.hudMeasured)}`,
    `Caché: ${d.cacheFiles} archivos (${d.cacheKb} KB)`,
    '',
    d.errors.length ? `Errores (${d.errors.length} de ${d.errorCount}):` : 'Sin errores registrados.',
    ...d.errors,
  ].join('\n');
}
