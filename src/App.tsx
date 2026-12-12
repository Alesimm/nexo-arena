import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { PHASE_LABEL, useBridge } from './bridge/client';
import { clock } from './core/live';
import { pushOverlayConfig, useDesktop } from './desktop';
import { LivePage, OverlayPage } from './pages/Live';
import { HomePage, LEGAL_API } from './pages/Misc';
import { useApp } from './store/store';
import { applyTheme } from './theme';
import { ChampDatalist } from './ui/bits';
import { ConfirmHost, cx, navigate, useRoute } from './ui/kit';

// Cada sección se descarga al abrirla: la ventana del overlay solo carga lo que necesita.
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
const MinigamesPage = lazy(() => import('./pages/Minigames').then((m) => ({ default: m.MinigamesPage })));
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })));

const icon = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const NAV_ITEMS: { path: string; label: string }[] = [
  { path: '', label: 'Inicio' },
  { path: 'vivo', label: 'En vivo' },
  { path: 'builds', label: 'Builds' },
  { path: 'perfil', label: 'Mi perfil' },
  { path: 'partida', label: 'Partida' },
  { path: 'torneos', label: 'Torneos' },
  { path: 'jugadores', label: 'Jugadores' },
  { path: 'clasificacion', label: 'Clasificación' },
  { path: 'ruletas', label: 'Ruletas' },
  { path: 'minijuegos', label: 'Minijuegos' },
];

function page(route: string[]): ReactNode {
  const [a, b] = route;
  switch (a) {
    case 'vivo':
      return <LivePage />;
    case 'builds':
      return <BuildsPage />;
    case 'perfil':
      return <MyProfilePage />;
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
    case 'minijuegos':
      return <MinigamesPage />;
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
  const { lcu, live } = bridge;
  const label = live ? `${bridge.demo ? 'Simulación' : 'En partida'} · ${clock(live.gameTime)}` : lcu.connected ? (lcu.me || PHASE_LABEL[lcu.phase] || 'LoL conectado') : 'LoL cerrado';
  return (
    <a href="#/vivo" className={cx('top-status', live ? 'live' : lcu.connected && 'on')} title={lcu.connected ? `Cliente conectado · ${PHASE_LABEL[lcu.phase] ?? lcu.phase}` : 'Se detecta al abrir LoL'}>
      <i aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}

export function App() {
  const route = useRoute();
  const { accent, density, motion } = useApp().settings;
  useEffect(() => applyTheme({ accent, density, motion }), [accent, density, motion]);
  // La ventana del overlay no monta el resto de la app; oculta («idle») no hace nada de nada.
  if (route[0] === 'overlay') return route[1] === 'idle' ? null : <OverlayPage mode={route[1] ?? 'compact'} />;
  return <Shell route={route} />;
}

function Shell({ route }: { route: string[] }) {
  const app = useApp();
  const bridge = useBridge();
  const desktop = useDesktop();
  const current = route[0] ?? '';
  const { overlay, autoOpenLive } = app.settings;

  // La ventana principal es la que le dice a la app de escritorio cómo debe comportarse el overlay.
  const hasDesktop = Boolean(desktop);
  useEffect(() => {
    if (hasDesktop) void pushOverlayConfig(overlay);
  }, [hasDesktop, overlay]);

  // Al cargar una partida real, se pasa solo al marcador en vivo.
  const inGame = Boolean(bridge?.live) && !bridge?.demo;
  const wasInGame = useRef(inGame);
  useEffect(() => {
    if (inGame && !wasInGame.current && autoOpenLive) navigate('vivo');
    wasInGame.current = inGame;
  }, [inGame, autoOpenLive]);

  return (
    <div className="shell top-layout">
      <header className="topbar">
        <div className="topbar-left">
          <button type="button" className="brand compact" onClick={() => navigate('')}>
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="15" height="15">
                <path d="M12 3 20 12 12 21 4 12z" fill="#fff" />
              </svg>
            </span>
            <strong>Nexo Arena</strong>
          </button>
          <ClientStatus />
        </div>
        <nav className="topnav" aria-label="Secciones">
          {NAV_ITEMS.map((n) => (
            <a key={n.path} href={`#/${n.path}`} className={cx(current === n.path && 'on')} aria-current={current === n.path ? 'page' : undefined}>
              <span>{n.label}</span>
              {n.path === 'partida' && app.pending && <i className="nav-dot" title="Partida en preparación" />}
              {n.path === 'vivo' && inGame && <i className="nav-dot live" title="Partida en curso" />}
            </a>
          ))}
        </nav>
        <div className="topbar-right">
          <a href="#/ajustes" className={cx('top-settings', (current === 'ajustes' || current === 'riot') && 'on')} title="Ajustes">
            {icon(<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4.5v5M10 14.5v5" />)}
            <span>Ajustes</span>
          </a>
        </div>
      </header>
      <main className="main">
        <div key={route.slice(0, 2).join('/')} className="page">
          <Suspense fallback={null}>{page(route)}</Suspense>
        </div>
        <footer className="foot">{LEGAL_API}</footer>
      </main>
      <ChampDatalist />
      <ConfirmHost />
    </div>
  );
}
