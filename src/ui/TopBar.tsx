import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { startWindowDrag } from '../bridge/api';
import { PHASE_LABEL, useBridge } from '../bridge/client';
import { HISTORY_EVENT } from '../core/history';
import { clock, isLoading } from '../core/live';
import { loadLastProfile } from '../core/profileCache';
import { rankLabel } from '../core/ranks';
import type { AppMode } from '../core/types';
import { useChampions } from '../data/ddragon';
import { closeWindow, minimizeWindow, toggleMaximizeWindow, useDesktop } from '../desktop';
import { useRoom } from '../net/p2pRoom';
import { saveSettings, useApp } from '../store/store';
import { ProfilePicture } from './Account';
import { cx } from './kit';

const icon = (d: ReactNode, size = 15.5) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const NAV: Record<AppMode, { path: string; label: string; icon: ReactNode }[]> = {
  companion: [
    { path: '', label: 'Inicio', icon: icon(<path d="M4 10.5 12 4l8 6.5V20h-5.2v-5.5H9.2V20H4z" />) },
    { path: 'vivo', label: 'En vivo', icon: icon(<path d="M3 12h4l2.8-7.5 4.4 15L17 12h4" />) },
    { path: 'builds', label: 'Builds', icon: icon(<path d="M12 2.5 19.5 8 16.5 20.5h-9L4.5 8 12 2.5zm0 0v18M4.5 8h15" />) },
    { path: 'perfil', label: 'Mi perfil', icon: icon(<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8.5c0-3.4 3.1-5.8 7-5.8s7 2.4 7 5.8" />) },
    { path: 'analisis', label: 'Análisis', icon: icon(<path d="M4 19.5h16M7.5 16v-5m4.5 5V6.5m4.5 9.5V9.5" />) },
    { path: 'tracker', label: 'Tracker', icon: icon(<><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 20 20" /></>) },
  ],
  arena: [
    { path: '', label: 'Resumen', icon: icon(<path d="M4 10.5 12 4l8 6.5V20h-5.2v-5.5H9.2V20H4z" />) },
    { path: 'partida', label: 'Partida', icon: icon(<path d="M4.5 4.5 14 14m5.5-9.5L10 14M6 16l2 2m10-2-2 2M4 20l3-3m13 3-3-3" />) },
    { path: 'salas', label: 'Salas', icon: icon(<path d="M16 11a3 3 0 1 0-3-3m3 12v-1.8a3.8 3.8 0 0 0-3.8-3.8H6.3a3.8 3.8 0 0 0-3.8 3.8V20m19 0v-1.8a3.4 3.4 0 0 0-2.5-3.3M9.2 11a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6z" />) },
    { path: 'ruletas', label: 'Ruletas', icon: icon(<><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17M3.5 12h17m-14.5-6 12 12m0-12-12 12" /></>) },
    { path: 'torneos', label: 'Torneos', icon: icon(<path d="M8 4h8v5.5a4 4 0 0 1-8 0zM8 6H4.5c0 2.8 1.4 4.6 3.5 4.8M16 6h3.5c0 2.8-1.4 4.6-3.5 4.8M12 13.5V18m-3.8 2h7.6" />) },
    { path: 'clasificacion', label: 'Ranking', icon: icon(<path d="M5.5 20v-8.5M12 20V4.5M18.5 20v-5.5" />) },
    { path: 'jugadores', label: 'Jugadores', icon: icon(<path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm-5.8 9c0-3.2 2.6-5.8 5.8-5.8s5.8 2.6 5.8 5.8m1.2-9a3 3 0 1 0-1-5.8M20.8 20c0-2.7-1.6-4.9-3.8-5.6" />) },
  ],
};

/** Estado compacto del cliente de LoL. */
function ClientStatus() {
  const bridge = useBridge();
  if (!bridge) return null;
  const { lcu, live, champSelect } = bridge;
  const label = live
    ? isLoading(live)
      ? 'Cargando partida'
      : `${bridge.demo ? 'Simulación' : 'En partida'} · ${clock(live.gameTime)}`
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
        {icon(<path d="M15 5l-7 7 7 7" />, 16)}
      </button>
      <button type="button" className="top-icon" disabled={!forward} onClick={() => window.history.forward()} aria-label="Adelante" title="Adelante">
        {icon(<path d="M9 5l7 7-7 7" />, 16)}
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

/** Barra superior en dos filas: arriba la app y la búsqueda; abajo tu cuenta, las secciones con iconos y el modo. */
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

  return (
    <header
      className="topbar"
      onMouseDown={(e) => {
        if (e.button === 0 && !(e.target as HTMLElement).closest(INTERACTIVE)) startWindowDrag();
      }}
      onClick={(e) => {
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
            <span className="brand-copy">
              <strong>VeyraLoL</strong>
              <small>{mode === 'arena' ? 'Arena Amigos' : 'Companion'}</small>
            </span>
          </a>
          <HistoryButtons />
        </div>
        <button type="button" className="search-hint" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}>
          {icon(<path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 2-4-4" />, 15)}
          <span>Buscar campeón, sección o jugador…</span>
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
              {icon(<path d="M12 3 3.5 8 12 13l8.5-5L12 3zM3.5 12.5 12 17.5l8.5-5M3.5 16.8 12 21.5l8.5-4.7" />, 14.5)}
              <span>Overlay</span>
              <i aria-hidden="true" />
            </button>
          )}
          <a href="#/ajustes" className={cx('top-icon', inSettings && 'on')} aria-label="Ajustes" title="Ajustes">
            {icon(<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4.5v5M10 14.5v5" />, 17)}
          </a>
          {desktop && <WindowControls maximized={Boolean(desktop.maximized)} closeToTray={closeToTray} />}
        </div>
      </div>
      <div className="top-row top-nav">
        <a href="#/perfil" className="top-me" title={me?.riotId ?? 'Vincular cuenta'}>
          <ProfilePicture me={me} champs={champs} size={28} />
          <span>
            <strong>{me ? me.riotId.split('#')[0] : 'Vincular cuenta'}</strong>
            <small>{me ? rankLabel(rank) : 'Solo con tu Riot ID'}</small>
          </span>
        </a>
        <nav aria-label="Secciones">
          {NAV[mode].map((item) => (
            <a
              key={`${mode}-${item.path}`}
              href={`#/${item.path}`}
              className={cx(current === item.path && 'on')}
              aria-current={current === item.path ? 'page' : undefined}
            >
              {item.icon}
              <span>{item.label}</span>
              {dot[item.path] && <i className={cx('nav-dot', dot[item.path])} />}
            </a>
          ))}
        </nav>
        <div className="mode-switch" role="tablist" aria-label="Modo de la aplicación">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'companion'}
            className={cx(mode === 'companion' && 'on')}
            onClick={() => onMode('companion')}
            title="Partidas en vivo, builds, historial y perfil"
          >
            {icon(<path d="M12 2.5 18.5 8 15.8 20.5H8.2L5.5 8 12 2.5z" />, 14)}
            <span>Companion</span>
            {mode !== 'companion' && busy && <i className="nav-dot live" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'arena'}
            className={cx(mode === 'arena' && 'on')}
            onClick={() => onMode('arena')}
            title="Partidas personalizadas, torneos y ranking con amigos"
          >
            {icon(<path d="M8 4h8v5a4 4 0 0 1-8 0zM12 13v5m-3.5 2h7" />, 14)}
            <span>Arena</span>
            {mode !== 'arena' && (inRoom || pending) && <i className="nav-dot" />}
          </button>
        </div>
      </div>
    </header>
  );
}
