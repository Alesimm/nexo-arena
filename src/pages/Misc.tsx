import { useMemo } from 'react';
import { resolveBracket, tournamentChampion } from '../core/bracket';
import { computeStats } from '../core/stats';
import { FORMAT_LABEL } from '../core/types';
import { img, useChampions } from '../data/ddragon';
import { loadDemoPlayers, useApp } from '../store/store';
import { Avatar, playerName, WinBar } from '../ui/bits';
import { Btn, fmtDate, navigate, Panel, plural } from '../ui/kit';
import { LiveBanner } from '../ui/LiveBanner';

// ───────────────────────── Inicio ─────────────────────────

const ACTIONS: { path: string; title: string; text: string; main?: boolean; icon: string }[] = [
  { path: 'partida', title: 'Nueva partida', text: 'Arma equipos y sortea roles', main: true, icon: 'M5 4l10 10m-2 4 4-4m-1 6 4-4M19 4 9 14m2 4-4-4m1 6-4-4' },
  { path: 'torneos/nuevo', title: 'Crear torneo', text: 'Cuadro, liga o doble eliminación', icon: 'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.5 5 4 5m8-5h4c0 3-1.5 5-4 5m-4 3v4m-4 2h8' },
  { path: 'ruletas', title: 'Ruletas y sorteos', text: 'Campeones, roles y retos al azar', icon: 'M12 3v18m9-9H3M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z' },
  { path: 'minijuegos', title: 'Minijuegos', text: 'Trivia y retos entre partidas', icon: 'M7 8h10a5 5 0 0 1 5 5v2a3 3 0 0 1-5.5 1.7L15.5 15h-7l-1 1.7A3 3 0 0 1 2 15v-2a5 5 0 0 1 5-5z' },
];

export function HomePage() {
  const app = useApp();
  const { data: champs } = useChampions();
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);
  const top = app.players.slice().sort((a, b) => b.rating - a.rating).slice(0, 5);
  const recent = app.games.slice().sort((a, b) => b.playedAt - a.playedAt).slice(0, 5);
  const active = app.tournaments.filter((t) => !tournamentChampion(t));
  const pending = app.pending;
  const leader = top[0];
  const art = leader?.avatar.kind === 'champion' ? leader.avatar.championId : leader?.favoriteChampions[0];
  const steps = [
    { done: app.players.length >= 2, title: 'Añade a tus amigos', text: 'Con nombre basta; el Riot ID y los roles se pueden completar después.', go: 'jugadores', cta: 'Añadir jugadores' },
    { done: app.games.length > 0, title: 'Juega la primera partida', text: 'Elige quién juega y la app reparte equipos parejos y roles.', go: 'partida', cta: 'Nueva partida' },
    { done: app.tournaments.length > 0, title: 'Organiza un torneo', text: 'De 1v1 a 5v5, con series BO1, BO3 o BO5.', go: 'torneos/nuevo', cta: 'Crear torneo' },
  ];
  const onboarding = steps.some((s) => !s.done);
  const next = steps.findIndex((s) => !s.done);

  return (
    <>
      <section className="hero">
        {art && champs?.byId[art] && <div className="hero-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
        <span className="hero-kicker">Partidas personalizadas y torneos entre amigos</span>
        <h1>{app.settings.groupName}</h1>
        <p>{app.players.length ? `${plural(app.players.length, 'jugador', 'jugadores')} · ${plural(app.games.length, 'partida')} · ${plural(app.tournaments.length, 'torneo')}` : 'Equipos equilibrados, roles sorteados, torneos con cuadro en vivo y las estadísticas de todo el grupo.'}</p>
      </section>

      <div className="action-grid">
        {ACTIONS.map((a) => (
          <button key={a.path} type="button" className={a.main ? 'action-card main' : 'action-card'} onClick={() => navigate(a.path)}>
            <span className="action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={a.icon} />
              </svg>
            </span>
            <strong>{a.main && pending ? 'Continuar la partida' : a.title}</strong>
            <small>{a.main && pending ? 'Hay equipos esperando resultado' : a.text}</small>
          </button>
        ))}
      </div>

      <LiveBanner action />

      {onboarding && (
        <Panel title="Primeros pasos" actions={app.players.length === 0 && <Btn small onClick={loadDemoPlayers}>Probar con 10 jugadores de ejemplo</Btn>}>
          <ol className="steps">
            {steps.map((s, i) => (
              <li key={s.title} className={s.done ? 'done' : undefined}>
                <i>{s.done ? '✓' : i + 1}</i>
                <span>
                  <strong>{s.title}</strong>
                  <small>{s.text}</small>
                </span>
                {!s.done && (
                  <Btn small kind={i === next ? 'primary' : 'default'} onClick={() => navigate(s.go)}>
                    {s.cta}
                  </Btn>
                )}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {app.players.length > 0 && (
        <>
          <div className="grid-2">
            <Panel title="Clasificación" actions={<Btn small kind="ghost" onClick={() => navigate('clasificacion')}>Ver todo</Btn>}>
              <table className="table">
                <tbody>
                  {top.map((p, i) => {
                    const s = stats.get(p.id)!;
                    return (
                      <tr key={p.id} className="clickable" onClick={() => navigate(`jugadores/${p.id}`)}>
                        <td className="num muted">{i + 1}</td>
                        <td>
                          <span className="row gap-s center-y">
                            <Avatar player={p} size={26} /> {playerName(p)}
                          </span>
                        </td>
                        <td className="num strong">{p.rating} pts</td>
                        <td>
                          <WinBar wins={s.wins} games={s.games} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Panel>
            <Panel title="Últimas partidas">
              {recent.length === 0 ? (
                <p className="muted">Aún no se ha jugado ninguna. La primera está a un clic.</p>
              ) : (
                <ul className="history games compact">
                  {recent.map((g) => (
                    <li key={g.id}>
                      <span className="history-main">
                        <strong>
                          <span className={g.winner === 0 ? 'blue-t won' : 'blue-t'}>{g.sides[0].name}</span>
                          <span className="muted"> vs </span>
                          <span className={g.winner === 1 ? 'red-t won' : 'red-t'}>{g.sides[1].name}</span>
                        </strong>
                        <small>
                          {g.teamSize}v{g.teamSize} · {fmtDate(g.playedAt)}
                          {g.mvpId ? ` · MVP ${playerName(byId.get(g.mvpId))}` : ''}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          {active.length > 0 && (
            <Panel title="Torneos en juego">
              <div className="card-grid">
                {active.map((t) => {
                  const states = resolveBracket(t.matches);
                  const ready = t.matches.filter((m) => states[m.id].playable).length;
                  return (
                    <button key={t.id} type="button" className="tournament-card" onClick={() => navigate(`torneos/${t.id}`)}>
                      <h3>{t.name}</h3>
                      <p>
                        {FORMAT_LABEL[t.format]} · {t.teamSize}v{t.teamSize}
                      </p>
                      <p className="muted">{plural(ready, 'serie lista', 'series listas')} para jugar</p>
                    </button>
                  );
                })}
              </div>
            </Panel>
          )}
        </>
      )}
    </>
  );
}

// ───────────────────────── Avisos legales ─────────────────────────

export const LEGAL_LJJ = `Nexo Arena was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.`;
export const LEGAL_API =
  "Nexo Arena isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";
