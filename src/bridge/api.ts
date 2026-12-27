import { invoke } from '@tauri-apps/api/core';

export const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Adaptador transparente de transporte:
 * - En la app de escritorio Tauri v2, enruta `/bridge/*` y `/desktop/*` vía IPC nativo (`api_request`)
 *   sin abrir ningún puerto HTTP.
 * - En navegador o tests (Vitest), usa `window.fetch` estándar.
 */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  if (!isTauri() || (!input.startsWith('/bridge/') && !input.startsWith('/desktop/'))) {
    return window.fetch(input, init);
  }
  const url = new URL(input, 'http://localhost');
  const method = (init?.method ?? 'GET').toUpperCase();
  const query = url.search.startsWith('?') ? url.search.slice(1) : url.search;
  let body: unknown = null;
  if (typeof init?.body === 'string' && init.body.length > 0) {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = null;
    }
  }
  const res = await invoke<{ status: number; body: unknown }>('api_request', {
    method,
    pathname: url.pathname,
    query,
    body,
  });
  return new Response(JSON.stringify(res.body), {
    status: res.status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/** Inicia el arrastre nativo de una ventana sin marco en Tauri v2. */
export function startWindowDrag(): void {
  if (!isTauri()) return;
  void apiFetch('/desktop/window/drag', { method: 'POST', body: '{}' }).catch(() => null);
}
