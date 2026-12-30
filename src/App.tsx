import { lazy, memo, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { startWindowDrag } from './bridge/api';
import { PHASE_LABEL, useBridge, useBridgeValue } from './bridge/client';
import { HISTORY_EVENT } from './core/history';
import { clock } from './core/live';
import { loadLastProfile } from './core/profileCache';
import { rankLabel } from './core/ranks';
import { img, useChampions } from './data/ddragon';
import { closeWindow, minimizeWindow, pushOverlayConfig, pushTrayConfig, pushUpdateConfig, toggleMaximizeWindow, useDesktop } from './desktop';
import { LEGAL_API_SHORT } from './core/types';
import { saveSettings, useApp } from './store/store';
import { applyTheme } from './theme';
import { hideSplash } from './splash';
import { useRoom } from './net/p2pRoom';
import { AutoImport } from './ui/AutoImport';
import { ChampDatalist } from './ui/bits';
import { CommandPalette } from './ui/CommandPalette';
import { ConfirmHost, cx, navigate, useRoute } from './ui/kit';
import { UpdateBanner } from './ui/UpdateBanner';

// Cada sección es un archivo aparte: el arranque solo carga la primera y el resto llega en segundo plano.
const HomePage = lazy(() => import('./pages/Misc').then((m) => ({ default: m.HomePage })));
const LivePage = lazy(() => import('./pages/Live').then((m) => ({ default: m.LivePage })));
const QuickMatchPage = lazy(() => import('./pages/QuickMatch').then((m) => ({ default: m.QuickMatchPage })));
const MyProfilePage = lazy(() => import('./pages/MyProfile').then((m) => ({ default: m.MyProfilePage })));
const BuildsPage = lazy(() => import('./pages/Builds').then((m) => ({ default: m.BuildsPage })));
const TournamentsPage = lazy(() => import('./pages/Tournaments').then((m) => ({ default: m.TournamentsPage })));
const TournamentWizard = lazy(() => import('./pages/Tournaments').then((m) => ({ default: m.TournamentWizard })));
const TournamentPage = lazy(() => import('./pages/Tournaments').then((m) => ({ default: m.TournamentPage })));
const RankingsPage = lazy(() => import('./pages/Rankings').then((m) => ({ default: m.RankingsPage })));
const PlayersPage = lazy(() => import('./pages/Players').then((m) => ({ default: m.PlayersPage })));
const PlayerProfilePage = lazy(() => import('./pages/Players').then((m) => ({ default: m.PlayerProfilePage })));
const RoulettesPage = lazy(() => import('./pages/Roulettes').then((m) => ({ default: m.RoulettesPage })));
const RoomPage = lazy(() => import('./pages/Room').then((m) => ({ default: m.RoomPage })));
const TrackerPage = lazy(() => import('./pages/Tracker').then((m) => ({ default: m.TrackerPage })));
const AnalysisPage = lazy(() => import('./pages/Analysis').then((m) => ({ default: m.AnalysisPage })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })));

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const COMPANION_NAV: { path: string; label: string; icon: ReactNode }[] = [
  { path: '', label: 'Inicio', icon: icon(<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />) },
  { path: 'vivo', label: 'En vivo', icon: icon(<path d="M3 12h4l3-8 4 16 3-8h4" />) },
  { path: 'analisis', label: 'Análisis', icon: icon(<path d="M4 19h16M7 16v-5m5 5V6m5 10v-8" />) },
  { path: 'tracker', label: 'Tracker', icon: icon(<path d="M4 17l5-5 4 4 7-8M20 8h-5M20 8v5" />) },
  { path: 'builds', label: 'Builds', icon: icon(<path d="M12 2l2.6 6.2 6.4.6-4.8 4.2 1.4 6.4L12 16l-5.6 3.4 1.4-6.4L3 8.8l6.4-.6z" />) },
  { path: 'perfil', label: 'Mi perfil', icon: icon(<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9c0-3.5 3.1-6 7-6s7 2.5 7 6" />) },
];

const ARENA_NAV: { path: string; label: string; icon: ReactNode }[] = [
  { path: '', label: 'Resumen', icon: icon(<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />) },
  { path: 'partida', label: 'Partida', icon: icon(<path d="M4 4l10 10M20 4 10 14M6 16l2 2M18 16l-2 2M4 20l3-3M20 20l-3-3" />) },
  { path: 'torneos', label: 'Torneos', icon: icon(<path d="M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.5 5 4 5m8-5h4c0 3-1.5 5-4 5m-4 3v4m-4 2h8" />) },
  { path: 'salas', label: 'Salas', icon: icon(<path d="M16 11a3 3 0 1 0-3-3m3 13v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m19 0v-2a3.5 3.5 0 0 0-2.5-3.4M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z" />) },
  { path: 'jugadores', label: 'Jugadores', icon: icon(<path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm-6 9c0-3.3 2.7-6 6-6s6 2.7 6 6m1-9a3 3 0 1 0-1-5.8M21 20c0-2.8-1.7-5-4-5.7" />) },
  { path: 'clasificacion', label: 'Ranking', icon: icon(<path d="M5 20V11m7 9V4m7 16v-6" />) },
  { path: 'ruletas', label: 'Ruletas', icon: icon(<path d="M12 3v18m9-9H3m15.4-6.4L5.6 18.4m12.8 0L5.6 5.6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />) },
];

const COMPANION_ROUTES = new Set(['vivo', 'analisis', 'tracker', 'builds', 'perfil']);
const ARENA_ROUTES = new Set(['partida', 'torneos', 'salas', 'jugadores', 'clasificacion', 'ruletas']);

function page(route: string[]): ReactNode {
  const [a, b] = route;
  switch (a) {
    case 'vivo':
      return <LivePage />;
    case 'builds':
      return <BuildsPage />;
    case 'perfil':
      return <MyProfilePage />;
    case 'analisis':
      return <AnalysisPage />;
    case 'tracker':
      return <TrackerPage />;
    case 'partida':
      return <QuickMatchPage />;
    case 'torneos':
      return b === 'nuevo' ? <TournamentWizard /> : b ? <TournamentPage key={b} id={b} /> : <TournamentsPage />;
    case 'clasificacion':
      return <RankingsPage />;
    case 'jugadores':
      return b ? <PlayerProfilePage key={b} id={b} /> : <PlayersPage />;
    case 'ruletas':
      return <RoulettesPage />;
    case 'salas':
      return <RoomPage />;
    case 'riot':
      return <SettingsPage section="conexion" />;
    case 'ajustes':
      return <SettingsPage section={b} />;
    default:
      return <HomePage />;
  }
}

/** Estado compacto del cliente de LoL en la barra superior. */
function ClientStatus() {
  const bridge = useBridge();
  if (!bridge) return null;
  const { lcu, live, champSelect } = bridge;
  const label = live
    ? `${bridge.demo ? 'Simulación' : 'En partida'} · ${clock(live.gameTime)}`
    : champSelect
      ? `Selección · ${champSelect.timeLeftSec}s`
      : lcu.connected
        ? lcu.me || PHASE_LABEL[lcu.phase] || 'LoL conectado'
        : 'LoL cerrado';
  return (
    <a href="#/vivo" className={cx('top-status', (live || champSelect) ? 'live' : lcu.connected && 'on')} title={lcu.connected ? `Cliente conectado · ${PHASE_LABEL[lcu.phase] ?? lcu.phase}` : 'Se detecta al abrir LoL'}>
      <i aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}

/** Descarga las demás secciones cuando la app está en reposo: así cambiar de pestaña es inmediato. */
const PRELOAD = [
  () => import('./pages/Live'),
  () => import('./pages/Builds'),
  () => import('./pages/Tracker'),
  () => import('./pages/MyProfile'),
  () => import('./pages/Analysis'),
  () => import('./pages/Settings'),
  () => import('./pages/Misc'),
  () => import('./ui/MatchDetailModal'),
];

function preloadPages(): () => void {
  let stop = false;
  let id = 0;
  const next = (i: number) => {
    if (stop || i >= PRELOAD.length) return;
    id = window.requestIdleCallback(() => void PRELOAD[i]().catch(() => null).then(() => next(i + 1)), { timeout: 2000 });
  };
  const start = window.setTimeout(() => next(0), 600);
  return () => {
    stop = true;
    window.clearTimeout(start);
    window.cancelIdleCallback(id);
  };
}

/** Al montarse la primera sección se retira la pantalla de bienvenida. */
function Ready() {
  useEffect(() => hideSplash(), []);
  return null;
}

/** La sección abierta: no se vuelve a dibujar cuando solo cambia la barra superior. */
const PageView = memo(function PageView({ path }: { path: string }) {
  return (
    <Suspense fallback={null}>
      {page(path.split('/').filter(Boolean).map(decodeURIComponent))}
      <Ready />
    </Suspense>
  );
});

/** Aviso flotante para volver a la partida. Va aparte porque su reloj cambia cada segundo. */
function FloatingReturn({ inChampSelect }: { inChampSelect: boolean }) {
  const seconds = useBridgeValue((s) => (inChampSelect ? s?.champSelect?.timeLeftSec : s?.live?.gameTime) ?? 0);
  const queue = useBridgeValue((s) => s?.champSelect?.queueName ?? null);
  return (
    <div className={cx('floating-return', inChampSelect ? 'cs' : 'live')} role="status">
      <span className="floating-dot" aria-hidden="true" />
      <div className="floating-copy">
        <strong>{inChampSelect ? `Selección de campeones · ${seconds}s` : `Partida en curso · ${clock(seconds)}`}</strong>
        <small>{inChampSelect ? (queue ?? 'En sala de selección') : 'Marcador, builds y seguimiento en tiempo real'}</small>
      </div>
      <button type="button" className="btn primary sm" onClick={() => navigate('vivo')}>
        {inChampSelect ? 'Volver a Selección' : 'Volver a En vivo'}
      </button>
    </div>
  );
}

/** La cuenta vinculada, para tenerla a mano en el menú. Se relee cuando cambia el historial. */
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

function SideBar({ appMode, current, onMode, inGame, inChampSelect }: { appMode: 'companion' | 'arena'; current: string; onMode: (m: 'companion' | 'arena') => void; inGame: boolean; inChampSelect: boolean }) {
  const pending = Boolean(useApp().pending);
  const inRoom = useRoom().status === 'connected';
  const me = useSavedAccount();
  const { data: champs } = useChampions();
  const items = appMode === 'arena' ? ARENA_NAV : COMPANION_NAV;
  const busy = inGame || inChampSelect;
  const dotOf = (path: string) =>
    path === 'vivo' && busy ? 'live' : (path === 'partida' && pending) || (path === 'salas' && inRoom) ? '' : null;
  return (
    <aside className="side">
      <button
        type="button"
        className="brand"
        onClick={() => navigate('')}
        onMouseDown={(e) => {
          if (e.button === 0 && e.target === e.currentTarget) startWindowDrag();
        }}
      >
        <img className="brand-logo" src="./logo-64.webp" width={26} height={26} alt="" />
        <strong>VeyraLoL</strong>
      </button>
      <div className="mode-switch" role="tablist" aria-label="Modo de la aplicación">
        <button type="button" role="tab" aria-selected={appMode === 'companion'} className={cx(appMode === 'companion' && 'on')} onClick={() => onMode('companion')} title="Partidas en vivo, builds, historial y perfil">
          <span data-short="C">Companion</span>
          {appMode !== 'companion' && busy && <i className="nav-dot live" />}
        </button>
        <button type="button" role="tab" aria-selected={appMode === 'arena'} className={cx(appMode === 'arena' && 'on')} onClick={() => onMode('arena')} title="Partidas personalizadas, torneos y ranking con amigos">
          <span data-short="A">Arena</span>
          {appMode !== 'arena' && (inRoom || pending) && <i className="nav-dot" />}
        </button>
      </div>
      <nav className="side-nav" aria-label="Secciones">
        {items.map((n) => {
          const dot = dotOf(n.path);
          return (
            <a key={`${appMode}-${n.path}`} href={`#/${n.path}`} className={cx(current === n.path && 'on')} aria-current={current === n.path ? 'page' : undefined} title={n.label}>
              {n.icon}
              <span>{n.label}</span>
              {dot != null && <i className={cx('nav-dot', dot)} />}
            </a>
          );
        })}
      </nav>
      <div className="side-foot">
        <a href="#/ajustes" className={cx((current === 'ajustes' || current === 'riot') && 'on')} title="Ajustes">
          {icon(<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4.5v5M10 14.5v5" />)}
          <span>Ajustes</span>
        </a>
        <a href="#/perfil" className="side-me" title={me?.riotId ?? 'Vincular cuenta'}>
          {me?.profileIconId != null && champs ? <img src={img.profileIcon(champs.version, me.profileIconId)} width={32} height={32} alt="" /> : <i aria-hidden="true">{me ? me.riotId.slice(0, 1).toUpperCase() : '+'}</i>}
          <span>
            <strong>{me ? me.riotId.split('#')[0] : 'Vincular cuenta'}</strong>
            <small>{me ? rankLabel(me.solo ?? me.flex) : 'Solo con tu Riot ID'}</small>
          </span>
        </a>
      </div>
    </aside>
  );
}

export function App() {
  const route = useRoute();
  const { accent, density, fontSize, uiScale, motion } = useApp().settings;
  useEffect(() => applyTheme({ accent, density, fontSize, uiScale, motion }), [accent, density, fontSize, uiScale, motion]);
  useEffect(() => preloadPages(), []);
  return <Shell route={route} />;
}

function Shell({ route }: { route: string[] }) {
  const app = useApp();
  const desktop = useDesktop();
  const current = route[0] ?? '';
  const { overlay, autoOpenLive, closeToTray, autoCheckUpdates, uiScale } = app.settings;
  const appMode = app.settings.appMode ?? 'companion';
  const [zoomToast, setZoomToast] = useState<number | null>(null);
  const zoomTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (ARENA_ROUTES.has(current) && appMode !== 'arena') {
      saveSettings({ appMode: 'arena' });
    } else if (COMPANION_ROUTES.has(current) && appMode !== 'companion') {
      saveSettings({ appMode: 'companion' });
    }
  }, [current, appMode]);

  const switchMode = (next: 'companion' | 'arena') => {
    if (next === appMode && current === '') return;
    saveSettings({ appMode: next });
    navigate('');
  };

  // Zoom global con Ctrl+/Ctrl-/Ctrl+0 y Ctrl+rueda del ratón sincronizado con Ajustes.
  useEffect(() => {
    const applyScale = (nextRaw: number) => {
      const next = Math.round(Math.max(0.8, Math.min(1.25, nextRaw)) * 100) / 100;
      saveSettings({ uiScale: next });
      setZoomToast(Math.round(next * 100));
      window.clearTimeout(zoomTimer.current);
      zoomTimer.current = window.setTimeout(() => setZoomToast(null), 900);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
        e.preventDefault();
        applyScale((uiScale ?? 0.96) + 0.04);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        applyScale((uiScale ?? 0.96) - 0.04);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        applyScale(0.96);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      applyScale((uiScale ?? 0.96) + (e.deltaY < 0 ? 0.04 : -0.04));
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
      window.clearTimeout(zoomTimer.current);
    };
  }, [uiScale]);

  // La ventana principal es la que le dice a la app de escritorio cómo debe comportarse el overlay, bandeja y actualizaciones.
  const hasDesktop = Boolean(desktop);
  useEffect(() => {
    if (hasDesktop) void pushOverlayConfig(overlay);
  }, [hasDesktop, overlay]);
  useEffect(() => {
    if (hasDesktop) void pushTrayConfig(closeToTray);
  }, [hasDesktop, closeToTray]);
  useEffect(() => {
    if (hasDesktop) void pushUpdateConfig(autoCheckUpdates !== false);
  }, [hasDesktop, autoCheckUpdates]);

  // Al entrar a selección de campeones o al cargar partida real, se pasa solo a En vivo.
  const inGame = useBridgeValue((s) => Boolean(s?.live) && !s?.demo);
  const inChampSelect = useBridgeValue((s) => Boolean(s?.champSelect)) && !inGame;
  const wasInGame = useRef(inGame);
  const wasInCs = useRef(inChampSelect);
  useEffect(() => {
    const enteredGame = inGame && !wasInGame.current;
    const enteredCs = inChampSelect && !wasInCs.current;
    if ((enteredGame || enteredCs) && autoOpenLive) navigate('vivo');
    wasInGame.current = inGame;
    wasInCs.current = inChampSelect;
  }, [inGame, inChampSelect, autoOpenLive]);

  // Al llegar el resultado de una partida recién jugada se ofrece su análisis.
  const resultId = useBridgeValue((s) => s?.result?.gameId ?? null);
  const wasResult = useRef(resultId);
  useEffect(() => {
    if (resultId && resultId !== wasResult.current && autoOpenLive && appMode === 'companion' && current === 'vivo') navigate('analisis');
    wasResult.current = resultId;
  }, [resultId, autoOpenLive, appMode, current]);

  return (
    <div className="shell">
      <SideBar appMode={appMode} current={current} onMode={switchMode} inGame={inGame} inChampSelect={inChampSelect} />
      <header
        className="topbar"
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target as HTMLElement).closest('a, button, input, .win-controls')) {
            startWindowDrag();
          }
        }}
        onDoubleClick={(e) => {
          if (desktop && !(e.target as HTMLElement).closest('a, button, input, .win-controls')) {
            void toggleMaximizeWindow();
          }
        }}
      >
        <button type="button" className="search-hint" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))}>
          {icon(<path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9 2-4-4" />)}
          <span>Buscar campeón, sección o Nombre#TAG</span>
          <kbd>Ctrl K</kbd>
        </button>
        <div className="topbar-right">
          <ClientStatus />
          {desktop && (
            <button
              type="button"
              className={cx('ov-subtle-toggle', overlay.enabled && 'on')}
              aria-pressed={overlay.enabled}
              onClick={() => saveSettings({ overlay: { ...overlay, enabled: !overlay.enabled } })}
              title={overlay.enabled ? 'Overlay activo dentro de partida (clic para desactivar)' : 'Overlay apagado (clic para activar)'}
            >
              Overlay {overlay.enabled ? 'activo' : 'apagado'}
            </button>
          )}
          {desktop && (
            <div className="win-controls" aria-label="Controles de ventana">
              <button type="button" className="win-btn" aria-label="Minimizar" title="Minimizar" onClick={() => void minimizeWindow()}>
                <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                  <path d="M2 6h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
                </svg>
              </button>
              <button
                type="button"
                className="win-btn"
                aria-label={desktop.maximized ? 'Restaurar' : 'Maximizar'}
                title={desktop.maximized ? 'Restaurar' : 'Maximizar'}
                onClick={() => void toggleMaximizeWindow()}
              >
                {desktop.maximized ? (
                  <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden="true">
                    <rect x="2" y="3.5" width="6.5" height="6.5" rx="1" />
                    <path d="M3.8 3.5V2.6A.6.6 0 0 1 4.4 2h5a.6.6 0 0 1 .6.6v5a.6.6 0 0 1-.6.6h-.9" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.1" aria-hidden="true">
                    <rect x="2" y="2" width="8" height="8" rx="1" />
                  </svg>
                )}
              </button>
              <button type="button" className="win-btn close" aria-label="Cerrar" title={closeToTray ? 'Minimizar a la bandeja' : 'Cerrar'} onClick={() => void closeWindow()}>
                <svg viewBox="0 0 12 12" width="11" height="11" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
                </svg>
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="main">
        <div key={`${appMode}:${route.slice(0, 2).join('/')}`} className="page">
          <PageView path={route.map(encodeURIComponent).join('/')} />
        </div>
        <footer className="foot">{LEGAL_API_SHORT}</footer>
      </main>
      <ChampDatalist />
      <CommandPalette />
      <AutoImport />
      <ConfirmHost />
      <UpdateBanner />
      {zoomToast != null && (
        <div className="zoom-toast" role="status" aria-live="polite">
          Escala {zoomToast}%
        </div>
      )}
      {current !== 'vivo' && (inChampSelect || inGame) && <FloatingReturn inChampSelect={inChampSelect} />}
    </div>
  );
}
