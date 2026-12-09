import type { ReactNode } from 'react';
import { MinigamesPage } from './pages/Minigames';
import { HomePage, LEGAL_API, RiotPage, SettingsPage } from './pages/Misc';
import { PlayerProfilePage, PlayersPage } from './pages/Players';
import { QuickMatchPage } from './pages/QuickMatch';
import { RankingsPage } from './pages/Rankings';
import { RoulettesPage } from './pages/Roulettes';
import { TournamentPage, TournamentsPage, TournamentWizard } from './pages/Tournaments';
import { useApp } from './store/store';
import { ChampDatalist } from './ui/bits';
import { cx, navigate, useRoute } from './ui/kit';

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
      { path: 'partida', label: 'Partida', icon: icon(<path d="M5 4l10 10m-2 4 4-4m-1 6 4-4M19 4 9 14m2 4-4-4m1 6-4-4" />) },
      { path: 'torneos', label: 'Torneos', icon: icon(<path d="M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.5 5 4 5m8-5h4c0 3-1.5 5-4 5m-4 3v4m-4 2h8" />) },
    ],
  },
  {
    label: 'Grupo',
    items: [
      { path: 'clasificacion', label: 'Clasificación', icon: icon(<path d="M5 20V11m7 9V4m7 16v-6" />) },
      { path: 'jugadores', label: 'Jugadores', icon: icon(<path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm-6 9c0-3.3 2.7-6 6-6s6 2.7 6 6m1-9a3 3 0 1 0-1-5.8M21 20c0-2.8-1.7-5-4-5.7" />) },
    ],
  },
  {
    label: 'Diversión',
    items: [
      { path: 'ruletas', label: 'Ruletas', icon: icon(<path d="M12 3v18m9-9H3m15.4-6.4L5.6 18.4m12.8 0L5.6 5.6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />) },
      { path: 'minijuegos', label: 'Minijuegos', icon: icon(<path d="M7 8h10a5 5 0 0 1 5 5v2a3 3 0 0 1-5.5 1.7L15.5 15h-7l-1 1.7A3 3 0 0 1 2 15v-2a5 5 0 0 1 5-5zm0 3v3m-1.5-1.5h3M16 11.5h.01M18 13.5h.01" />) },
    ],
  },
  {
    label: 'Sistema',
    items: [
      { path: 'riot', label: 'Riot y cliente', icon: icon(<path d="M9 3v5m6-5v5M7 8h10v4a5 5 0 0 1-10 0zm5 9v4" />) },
      { path: 'ajustes', label: 'Ajustes', icon: icon(<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4.5v5M10 14.5v5" />) },
    ],
  },
];

function page(route: string[]): ReactNode {
  const [a, b] = route;
  switch (a) {
    case undefined:
      return <HomePage />;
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
      return <RiotPage />;
    case 'ajustes':
      return <SettingsPage />;
    default:
      return <HomePage />;
  }
}

export function App() {
  const route = useRoute();
  const app = useApp();
  const current = route[0] ?? '';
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
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <main className="main">
        <div key={route.slice(0, 2).join("/")} className="page">{page(route)}</div>
        <footer className="foot">{LEGAL_API}</footer>
      </main>
      <ChampDatalist />
    </div>
  );
}
