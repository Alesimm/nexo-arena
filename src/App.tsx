import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { PHASE_LABEL, useBridge } from './bridge/client';
import { clock } from './core/live';
import { pushOverlayConfig, useDesktop } from './desktop';
import { LivePage, OverlayPage } from './pages/Live';
import { HomePage, LEGAL_API } from './pages/Misc';
import { useApp } from './store/store';
import { applyTheme } from './theme';
import { ChampDatalist } from './ui/bits';
import { cx, navigate, useRoute } from './ui/kit';

// Cada sección se descarga al abrirla: la ventana del overlay solo carga lo que necesita.
const QuickMatchPage = lazy(() => import('./pages/QuickMatch').then((m) => ({ default: m.QuickMatchPage })));
const MyProfilePage = lazy(() => import('./pages/MyProfile').then((m) => ({ default: m.MyProfilePage })));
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

const NAV: { label: string; items: { path: string; label: string; icon: ReactNode }[] }[] = [
  {
    label: 'Jugar',
    items: [
      { path: '', label: 'Inicio', icon: icon(<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />) },
      { path: 'vivo', label: 'En vivo', icon: icon(<path d="M3 12h4l3-8 4 16 3-8h4" />) },
      { path: 'perfil', label: 'Mi perfil', icon: icon(<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9c0-3.5 3.1-6 7-6s7 2.5 7 6" />) },
      { path: 'partida', label: 'Partida', icon: icon(<path d="M4 4l10 10M20 4 10 14M6 16l2 2M18 16l-2 2M4 20l3-3M20 20l-3-3" />) },
      { path: 'torneos', label: 'Torneos', icon: icon(<path d="M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.5 5 4 5m8-5h4c0 3-1.5 5-4 5m-4 3v4m-4 2h8" />) },
    ],
  },
  {
    label: 'Grupo',
    items: [
      { path: 'jugadores', label: 'Jugadores', icon: icon(<path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm-6 9c0-3.3 2.7-6 6-6s6 2.7 6 6m1-9a3 3 0 1 0-1-5.8M21 20c0-2.8-1.7-5-4-5.7" />) },
      { path: 'clasificacion', label: 'Clasificación', icon: icon(<path d="M5 20V11m7 9V4m7 16v-6" />) },
    ],
  },
  {
    label: 'Extras',
    items: [
      { path: 'ruletas', label: 'Ruletas', icon: icon(<path d="M12 3v18m9-9H3m15.4-6.4L5.6 18.4m12.8 0L5.6 5.6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />) },
      { path: 'minijuegos', label: 'Minijuegos', icon: icon(<path d="M7 8h10a5 5 0 0 1 5 5v2a3 3 0 0 1-5.5 1.7L15.5 15h-7l-1 1.7A3 3 0 0 1 2 15v-2a5 5 0 0 1 5-5zm0 3v3m-1.5-1.5h3M16 11.5h.01M18 13.5h.01" />) },
    ],
  },
];

function page(route: string[]): ReactNode {
  const [a, b] = route;
  switch (a) {
    case 'vivo':
      return <LivePage />;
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

/** Estado del cliente de LoL, siempre a la vista al pie del menú. */
function ClientStatus() {
  const bridge = useBridge();
  if (!bridge) return null;
  const { lcu, live } = bridge;
  const title = live ? `${bridge.demo ? 'Simulación' : 'En partida'} · ${clock(live.gameTime)}` : lcu.connected ? 'Cliente conectado' : 'Cliente cerrado';
  const text = live ? 'Ver el marcador' : lcu.connected ? (PHASE_LABEL[lcu.phase] ?? lcu.phase) : 'Se detecta al abrir LoL';
  return (
    <a href="#/vivo" className={cx('side-status', live ? 'live' : lcu.connected && 'on')}>
      <i aria-hidden="true" />
      <span>
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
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
    <div className="shell">
      <nav className="side" aria-label="Secciones">
        <button type="button" className="brand" onClick={() => navigate('')}>
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16">
              <path d="M12 3 20 12 12 21 4 12z" fill="#fff" />
            </svg>
          </span>
          <span>
            <strong>Nexo Arena</strong>
            <small>{app.settings.groupName}</small>
          </span>
        </button>
        {NAV.map((group) => (
          <div key={group.label}>
            <div className="side-label">{group.label}</div>
            <ul>
              {group.items.map((n) => (
                <li key={n.path}>
                  <a href={`#/${n.path}`} className={cx(current === n.path && 'on')} aria-current={current === n.path ? 'page' : undefined}>
                    {n.icon}
                    <span>{n.label}</span>
                    {n.path === 'partida' && app.pending && <i className="nav-dot" title="Partida en preparación" />}
                    {n.path === 'vivo' && inGame && <i className="nav-dot live" title="Partida en curso" />}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className="side-foot">
          <ClientStatus />
          <ul>
            <li>
              <a href="#/ajustes" className={cx((current === 'ajustes' || current === 'riot') && 'on')}>
                {icon(<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4.5v5M10 14.5v5" />)}
                <span>Ajustes</span>
              </a>
            </li>
          </ul>
        </div>
      </nav>
      <main className="main">
        <div key={route.slice(0, 2).join('/')} className="page">
          <Suspense fallback={null}>{page(route)}</Suspense>
        </div>
        <footer className="foot">{LEGAL_API}</footer>
      </main>
      <ChampDatalist />
    </div>
  );
}
