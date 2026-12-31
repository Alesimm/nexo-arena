import { useSyncExternalStore } from 'react';
import { apiFetch } from './bridge/api';
import { onHost, windowLabel } from './bridge/events';
import { isAwake, onAwakeChange, setCovered } from './core/awake';
import type { DetectedHud } from './core/timers';
import type { HistoryBackup } from './core/history';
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

export type UpdateStatus = 'idle' | 'checking' | 'available' | 'up-to-date' | 'downloading' | 'ready' | 'error';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  publishedAt: string | null;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number;
  downloadProgress: number;
  downloadedPath: string | null;
  checkedAt: number | null;
  message: string | null;
  error: string | null;
  dismissedVersion: string | null;
  autoCheck: boolean;
}

export interface DesktopState {
  version: string;
  maximized?: boolean;
  overlay: { mode: OverlayMode };
  /** Cartas de aumentos detectadas en pantalla (solo en ARAM Caos / Arena cuando aparecen). */
  augments?: DetectedAugmentsState | null;
  /** true cuando la vista previa del HUD click-through (habilidad y minimapa) está activa. */
  hudPreview?: boolean;
  /** true mientras el usuario está arrastrando el chip de CS/oro en pantalla. */
  hudMoving?: boolean;
  /** Escala y posición reales leídas desde PersistedSettings.json de League of Legends. */
  lolHud?: {
    found: boolean;
    globalScale: number;
    minimapScale: number;
    minimapFlip: boolean;
    /** Posiciones medidas sobre la propia partida, si ya se encontraron. */
    detected?: DetectedHud | null;
  } | null;
  /** Estado del comprobador de actualizaciones en GitHub Releases. */
  updates?: UpdateState | null;
  /** true si el vigilante de respaldo Win32 está activo (funciona incluso dentro de LoL). */
  win32Hook?: boolean;
  /** true si League of Legends está en primer plano ahora mismo. */
  lolFocused?: boolean;
  /** true si VeyraLoL arranca automáticamente con Windows en la bandeja. */
  autostart?: boolean;
  /** Qué ventanas se están viendo. Las demás no deben gastar en dibujarse. */
  awake?: Record<string, boolean>;
  /** Timestamp de la última vez que el atajo llegó al proceso principal. */
  lastHotkeyAt?: number | null;
}

export type OverlayMode = 'hidden' | 'compact' | 'panel' | 'augments' | 'hud';

// undefined = todavía no se ha preguntado; null = no es la app de escritorio.
let desk: DesktopState | null | undefined;
const subs = new Set<() => void>();

async function call(path: string, body?: unknown): Promise<DesktopState | null> {
  try {
    const res = await apiFetch(`/desktop/${path}`, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    return (await res.json()) as DesktopState;
  } catch {
    return null;
  }
}

let deskJson = '';

function set(next: DesktopState | null) {
  const json = JSON.stringify(next);
  if (json === deskJson) return;
  deskJson = json;
  desk = next;
  if (next?.awake) setCovered(!(next.awake[windowLabel()] ?? windowLabel() === 'main'));
  subs.forEach((s) => s());
}

let pushed = false;
let pushes = 0;

/** La app de escritorio avisa cuando algo cambia: no hace falta preguntar cada segundo. */
function startPush() {
  if (pushed) return;
  pushed = true;
  onHost<DesktopState>('desktop', (next) => {
    pushes++;
    set(next);
  });
  onAwakeChange(() => {
    if (isAwake()) void refreshDesktopState();
  });
}

const subscribe = (cb: () => void) => {
  subs.add(cb);
  startPush();
  if (desk === undefined) {
    desk = null;
    void refreshDesktopState();
  }
  return () => subs.delete(cb);
};

/** Estado de la app de escritorio, o `null` cuando se usa desde el navegador. */
export function useDesktop(): DesktopState | null {
  return useSyncExternalStore(subscribe, () => desk ?? null);
}

export const pushOverlayConfig = (config: OverlaySettings) => call('overlay/config', config).then(set);
export const pushTrayConfig = (closeToTray: boolean) => call('tray/config', { closeToTray }).then(set);
export const setAutostart = (enabled: boolean) => call('autostart', { enabled }).then(set);
export const openExternalUrl = (url: string) => call('open-url', { url });
export const quitApp = () => call('quit', {});
export const playAlertSound = () => call('sound', {});
export const setOverlayMode = (mode: OverlayMode | 'auto') => call('overlay/mode', { mode }).then(set);
export const setCompactMove = (on: boolean) => call('overlay/move-compact', { on }).then(set);
export const resetOverlayPos = () => call('overlay/reset-pos', {}).then(set);
export const focusMainWindow = (route?: string) => call('focus', { route: route ?? null });
/** Pide el estado actual. Si mientras tanto llegó un aviso, ese es más reciente y manda. */
export const refreshDesktopState = () => {
  const before = pushes;
  return call('state').then((next) => {
    if (before === pushes) set(next);
  });
};
export const previewAugmentOverlay = (on: boolean) => call('augments/preview', { on }).then(set);
export const previewHudOverlay = (on: boolean) => call('hud/preview', { on }).then(set);
export const setHudMove = (on: boolean) => call('hud/move-rift', { on }).then(set);
export const minimizeWindow = () => call('window/minimize', {}).then(set);
export const toggleMaximizeWindow = () => call('window/maximize', {}).then(set);
export const closeWindow = () => call('window/close', {}).then(set);
export const setWindowZoom = (scale: number) =>
  apiFetch('/desktop/window/zoom', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scale }),
  }).catch(() => null);
export const checkUpdates = (manual = true) => call('updates/check', { manual }).then(set);
export const downloadUpdate = () => call('updates/download', {}).then(set);
export const installUpdate = () => call('updates/install', {}).then(set);
export const dismissUpdate = (version: string) => call('updates/dismiss', { version }).then(set);
export const pushUpdateConfig = (autoCheck: boolean) => call('updates/config', { autoCheck }).then(set);

export interface Diagnostics {
  version: string;
  windows: string;
  lolConnected: boolean;
  phase: string;
  queueId: number | null;
  hudMeasured: boolean;
  cacheFiles: number;
  cacheKb: number;
  /** Últimas entradas del registro, ya sin carpetas de usuario ni Riot ID. */
  errors: string[];
  errorCount: number;
}

export async function fetchDiagnostics(clear = false): Promise<Diagnostics | null> {
  try {
    const res = await apiFetch('/desktop/diagnostics', clear ? { method: 'POST', body: '{"clear":true}' } : { cache: 'no-store' });
    return res.ok && res.headers.get('content-type')?.includes('json') ? ((await res.json()) as Diagnostics) : null;
  } catch {
    return null;
  }
}

/** Guarda una copia automática en disco (%APPDATA%/VeyraLoL/app-state.json) en escritorio. */
export type FullBackup = AppState & { history?: HistoryBackup };

export async function saveDesktopBackup(state: FullBackup): Promise<void> {
  try {
    await apiFetch('/desktop/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
  } catch {
    // En modo navegador no existe /desktop/backup: se ignora sin ruido.
  }
}

/** Recupera el respaldo en disco si localStorage está vacío en la app de escritorio. */
export async function loadDesktopBackup(): Promise<FullBackup | null> {
  try {
    const res = await apiFetch('/desktop/backup', { cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
    const body = (await res.json()) as { state?: FullBackup | null };
    return body?.state && body.state.version === 1 && Array.isArray(body.state.players) ? body.state : null;
  } catch {
    return null;
  }
}
