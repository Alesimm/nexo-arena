import { lazy, memo, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { useBridgeValue } from './bridge/client';
import { onHost } from './bridge/events';
import { clock } from './core/live';
import { pushOverlayConfig, pushTrayConfig, pushUpdateConfig, useDesktop } from './desktop';
import { DEFAULT_UI_SCALE, LEGAL_API_SHORT } from './core/types';
import { saveSettings, useApp } from './store/store';
import { applyTheme } from './theme';
import { hideSplash, splashStep } from './splash';
import { AutoImport } from './ui/AutoImport';
import { ChampDatalist } from './ui/bits';
import { CommandPalette } from './ui/CommandPalette';
import { ConfirmHost, cx, navigate, useRoute } from './ui/kit';
import { TopBar } from './ui/TopBar';
import { UpdateBanner } from './ui/UpdateBanner';

splashStep(0.75);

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
      return <MyProfilePage section={b} />;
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

/** Descarga las demás secciones cuando la app está en reposo: así cambiar de pestaña es inmediato. */
const PRELOAD = [
  () => import('./pages/Live'),
  () => import('./pages/Builds'),
  () => import('./pages/Tracker'),
  () => import('./pages/MyProfile'),
  () => import('./pages/Analysis'),
  () => import('./pages/Settings'),
  () => import('./pages/Misc'),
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
  const loading = useBridgeValue((s) => s?.live?.stage === 'loading');
  const queue = useBridgeValue((s) => s?.champSelect?.queueName ?? null);
  return (
    <div className={cx('floating-return', inChampSelect ? 'cs' : 'live')} role="status">
      <span className="floating-dot" aria-hidden="true" />
      <div className="floating-copy">
        <strong>{inChampSelect ? `Selección de campeones · ${seconds}s` : loading ? 'Cargando partida' : `Partida en curso · ${clock(seconds)}`}</strong>
        <small>{inChampSelect ? (queue ?? 'En sala de selección') : 'Marcador, builds y seguimiento en tiempo real'}</small>
      </div>
      <button type="button" className="btn primary sm" onClick={() => navigate('vivo')}>
        {inChampSelect ? 'Volver a Selección' : 'Volver a En vivo'}
      </button>
    </div>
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
        applyScale((uiScale ?? DEFAULT_UI_SCALE) + 0.04);
      } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        applyScale((uiScale ?? DEFAULT_UI_SCALE) - 0.04);
      } else if (e.key === '0' || e.code === 'Numpad0') {
        e.preventDefault();
        applyScale(DEFAULT_UI_SCALE);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      applyScale((uiScale ?? DEFAULT_UI_SCALE) + (e.deltaY < 0 ? 0.04 : -0.04));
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

  // El menú de la bandeja enciende y apaga el overlay; el ajuste se guarda aquí, como si se hubiera pulsado en la app.
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  useEffect(() => onHost<string>('tray', (what) => what === 'overlay' && saveSettings({ overlay: { ...overlayRef.current, enabled: !overlayRef.current.enabled } })), []);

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
      <TopBar mode={appMode} current={current} busy={inGame || inChampSelect} onMode={switchMode} />
      <main className="main">
        <div key={`${appMode}:${route.slice(0, current === 'perfil' ? 1 : 2).join('/')}`} className="page">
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
