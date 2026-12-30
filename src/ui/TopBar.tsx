import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { startWindowDrag } from '../bridge/api';
import { PHASE_LABEL, useBridge } from '../bridge/client';
import { HISTORY_EVENT } from '../core/history';
import { clock } from '../core/live';
import { loadLastProfile } from '../core/profileCache';
import { rankLabel } from '../core/ranks';
import type { AppMode } from '../core/types';
import { useChampions } from '../data/ddragon';
import { closeWindow, minimizeWindow, toggleMaximizeWindow, useDesktop } from '../desktop';
import { useRoom } from '../net/p2pRoom';
import { saveSettings, useApp } from '../store/store';
import { ProfilePicture } from './Account';
import { cx } from './kit';

const icon = (d: ReactNode, size = 17) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const NAV: Record<AppMode, [path: string, label: string][]> = {
  companion: [
    ['', 'Inicio'],
    ['vivo', 'En vivo'],
    ['builds', 'Builds'],
    ['perfil', 'Mi perfil'],
    ['analisis', 'Análisis'],
    ['tracker', 'Tracker'],
  ],
  arena: [
    ['', 'Resumen'],
    ['partida', 'Partida'],
    ['salas', 'Salas'],
    ['ruletas', 'Ruletas'],
    ['torneos', 'Torneos'],
    ['clasificacion', 'Ranking'],
    ['jugadores', 'Jugadores'],
  ],
};

/** Estado compacto del cliente de LoL. */
function ClientStatus() {
  const bridge = useBridge();
  if (!bridge) return null;
  const { lcu, live, champSelect } = bridge;
  const label = live
    ? `${bridge.demo ? 'Simulación' : 'En partida'} · ${clock(live.gameTime)}`
    : champSelect
      ? `Selección · ${champSelect.timeLeftSec}s`
      : lcu.connected
        ? PHASE_LABEL[lcu.phase] || 'LoL conectado'
        : 'LoL cerrado';
  return (
    <a href="#/vivo" className={cx('top-status', live || champSelect ? 'live' : lcu.connected && 'on')} title={lcu.connected ? `Cliente conectado · ${PHASE_LABEL[lcu.phase] ?? lcu.phase}` : 'Se detecta al abrir LoL'}>
      <i aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}

/** La cuenta vinculada. Se relee cuando cambia el historial. */
function useSavedAccount() {
  const [me, setMe] = useState(loadLastProfile);
  useEffect(() => {
    // El aviso sale justo antes de guardar el perfil: se lee en la vuelta siguiente.
    const sync = () => window.setTimeout(() => setMe(loadLastProfile()), 0);
    window.addEventListener(HISTORY_EVENT, sync);
    return () => window.removeEventListener(HISTORY_EVENT, sync);
  }, []);
  return me;
}

interface NavigationLike extends EventTarget {
  canGoBack: boolean;
  canGoForward: boolean;
}
const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
const onNav = (cb: () => void) => {
  nav?.addEventListener('currententrychange', cb);
  return () => nav?.removeEventListener('currententrychange', cb);
};

/** Atrás y adelante, como en un navegador. */
function HistoryButtons() {
  const back = useSyncExternalStore(onNav, () => nav?.canGoBack ?? true);
  const forward = useSyncExternalStore(onNav, () => nav?.canGoForward ?? true);
  return (
    <span className="top-hist">
      <button type="button" className="top-icon" disabled={!back} onClick={() => window.history.back()} aria-label="Atrás" title="Atrás">
        {icon(<path d="M15 5l-7 7 7 7" />)}
      </button>
      <button type="button" className="top-icon" disabled={!forward} onClick={() => window.history.forward()} aria-label="Adelante" title="Adelante">
        {icon(<path d="M9 5l7 7-7 7" />)}
      </button>
    </span>
  );
}

function WindowControls({ maximized, closeToTray }: { maximized: boolean; closeToTray: boolean }) {
  const btn = (label: string, run: () => unknown, path: ReactNode, extra?: string, title = label) => (
    <button type="button" className={cx('win-btn', extra)} aria-label={label} title={title} onClick={() => void run()}>
      <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" aria-hidden="true">
        {path}
      </svg>
    </button>
  );
  return (
    <div className="win-controls" aria-label="Controles de ventana">
      {btn('Minimizar', minimizeWindow, <path d="M2 6h8" />)}
      {btn(
        maximized ? 'Restaurar' : 'Maximizar',
        toggleMaximizeWindow,
        maximized ? <path d="M2 3.5h6.5V10H2zM3.8 3.5V2H10v6.2H8.5" /> : <path d="M2 2h8v8H2z" />,
      )}
      {btn('Cerrar', closeWindow, <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />, 'close', closeToTray ? 'Cerrar (sigue en segundo plano)' : 'Cerrar')}
    </div>
  );
}

const INTERACTIVE = 'a, button, input';

/** Barra superior en dos filas: arriba la app y la búsqueda; abajo tu cuenta, las secciones y el modo. */
export function TopBar({ mode, current, busy, onMode }: { mode: AppMode; current: string; busy: boolean; onMode: (m: AppMode) => void }) {
  const { pending, settings } = useApp();
  const desktop = useDesktop();
  const inRoom = useRoom().status === 'connected';
  const me = useSavedAccount();
  const { data: champs } = useChampions();
  const { overlay, closeToTray } = settings;
  const rank = me?.solo ?? me?.flex;
  const dot: Record<string, string | false> = { vivo: busy && 'live', partida: Boolean(pending) && 'wait', salas: inRoom && 'wait' };
  const inSettings = current === 'ajustes' || current === 'riot';
  const link = (path: string, label: string) => (
    <a key={`${mode}-${path}`} href={`#/${path}`} className={cx(current === path && 'on')} aria-current={current === path ? 'page' : undefined}>
      {label}
      {dot[path] && <i className={cx('nav-dot', dot[path])} />}
    </a>
  );
  return (
    <header
      className="topbar"
      onMouseDown={(e) => {
        if (e.button === 0 && !(e.target as HTMLElement).closest(INTERACTIVE)) startWindowDrag();
      }}
      onClick={(e) => {
        // Pulsar la sección en la que ya se está cierra la partida abierta encima.
        const href = (e.target as HTMLElement).closest('a')?.getAttribute('href');
        if (href && href === (window.location.hash || '#/') && (window.history.state as { match?: string } | null)?.match) {
          e.preventDefault();
          window.history.back();
        }
      }}
      onDoubleClick={(e) => {
        if (desktop && !(e.target as HTMLElement).closest(INTERACTIVE)) void toggleMaximizeWindow();
      }}
    >
      <div className="top-row">
        <div className="top-left">
          <a href="#/" className="brand" title="Ir al inicio">
            <img src="./logo-64.webp" width={28} height={28} alt="" />
            <strong>VeyraLoL</strong>
          </a>
          <HistoryButtons />
        </div>
        <button type="button" className="search-hint" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}>
          {icon(<path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 2-4-4" />, 16)}
          <span>Buscar campeón, sección o Nombre#TAG</span>
          <kbd>Ctrl K</kbd>
        </button>
        <div className="top-right">
          <ClientStatus />
          {desktop && (
            <button
              type="button"
              className={cx('top-overlay', overlay.enabled && 'on')}
              aria-pressed={overlay.enabled}
              onClick={() => saveSettings({ overlay: { ...overlay, enabled: !overlay.enabled } })}
              title={overlay.enabled ? 'Overlay activo dentro de la partida (clic para apagarlo)' : 'Overlay apagado (clic para activarlo)'}
            >
              Overlay
              <i aria-hidden="true" />
            </button>
          )}
          <a href="#/ajustes" className={cx('top-icon', inSettings && 'on')} aria-label="Ajustes" title="Ajustes">
            {icon(<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4.5v5M10 14.5v5" />, 19)}
          </a>
          {desktop && <WindowControls maximized={Boolean(desktop.maximized)} closeToTray={closeToTray} />}
        </div>
      </div>
      <div className="top-row top-nav">
        <a href="#/perfil" className="top-me" title={me?.riotId ?? 'Vincular cuenta'}>
          <ProfilePicture me={me} champs={champs} size={30} />
          <span>
            <strong>{me ? me.riotId.split('#')[0] : 'Vincular cuenta'}</strong>
            <small>{me ? rankLabel(rank) : 'Solo con tu Riot ID'}</small>
          </span>
        </a>
        <nav aria-label="Secciones">{NAV[mode].map(([path, label]) => link(path, label))}</nav>
        <div className="mode-switch" role="tablist" aria-label="Modo de la aplicación">
          <button type="button" role="tab" aria-selected={mode === 'companion'} className={cx(mode === 'companion' && 'on')} onClick={() => onMode('companion')} title="Partidas en vivo, builds, historial y perfil">
            Companion
            {mode !== 'companion' && busy && <i className="nav-dot live" />}
          </button>
          <button type="button" role="tab" aria-selected={mode === 'arena'} className={cx(mode === 'arena' && 'on')} onClick={() => onMode('arena')} title="Partidas personalizadas, torneos y ranking con amigos">
            Arena
            {mode !== 'arena' && (inRoom || pending) && <i className="nav-dot" />}
          </button>
        </div>
      </div>
    </header>
  );
}
