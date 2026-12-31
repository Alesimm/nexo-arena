import { useMemo } from 'react';
import { resolveBracket, tournamentChampion } from '../core/bracket';
import { computeStats } from '../core/stats';
import { FORMAT_LABEL } from '../core/types';
import { img, useChampions } from '../data/ddragon';
import { loadDemoPlayers, useApp } from '../store/store';
import { Avatar, playerName } from '../ui/bits';
import { Btn, fmtDate, navigate, Panel, pct, plural } from '../ui/kit';
import { CompanionHome } from './CompanionHome';

// ───────────────────────── Inicio: Modo Arena Amigos ─────────────────────────

function ArenaHome() {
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

  const maxRating = Math.max(1000, ...top.map((p) => p.rating));
  const minRating = Math.min(800, ...top.map((p) => p.rating)) - 80;

  return (
    <div className={app.players.length > 0 ? 'home-layout' : 'home-layout single'}>
      <div className="home-main">
        <section className="hero">
          {art && champs?.byId[art] && <div className="hero-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
          <h1>{app.settings.groupName}</h1>
          <p className="hero-sub">
            {app.players.length
              ? `${plural(app.players.length, 'jugador', 'jugadores')} · ${plural(app.games.length, 'partida')} · ${plural(app.tournaments.length, 'torneo')}`
              : 'Equipos equilibrados, roles sorteados, torneos en vivo y salas en línea con tu grupo.'}
          </p>
          <div className="hero-ctas">
            <Btn kind="primary" onClick={() => navigate('partida')}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4.5 4.5 14 14m5.5-9.5L10 14M6 16l2 2m10-2-2 2M4 20l3-3m13 3-3-3" />
              </svg>
              <span>{pending ? 'Continuar partida' : 'Nueva partida'}</span>
            </Btn>
            <Btn onClick={() => navigate('torneos/nuevo')}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 4h8v5.5a4 4 0 0 1-8 0zM12 13.5V18m-3.8 2h7.6" />
              </svg>
              <span>Crear torneo</span>
            </Btn>
            <Btn onClick={() => navigate('salas')}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M16 11a3 3 0 1 0-3-3m3 12v-1.8a3.8 3.8 0 0 0-3.8-3.8H6.3a3.8 3.8 0 0 0-3.8 3.8V20M9.2 11a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6z" />
              </svg>
              <span>Salas en línea</span>
            </Btn>
          </div>
        </section>

        {onboarding && (
          <Panel
            title="Primeros pasos"
            actions={
              <span className="row gap-s center-y">
                <small className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {steps.filter((s) => s.done).length} de {steps.length}
                </small>
                {app.players.length === 0 && (
                  <Btn small onClick={loadDemoPlayers}>
                    Cargar 10 de ejemplo
                  </Btn>
                )}
              </span>
            }
          >
            <ol className="steps">
              {steps.map((s, i) => (
                <li key={s.title} className={s.done ? 'done' : i === next ? 'next' : undefined}>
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
          <Panel
            title="Últimas partidas"
            actions={
              <Btn small onClick={() => navigate('partida')}>
                Nueva partida
              </Btn>
            }
          >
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
        )}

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
      </div>

      {app.players.length > 0 && (
        <aside className="home-rail">
          <Panel
            title="Clasificación"
            actions={
              <Btn small kind="ghost" onClick={() => navigate('clasificacion')}>
                Ver todo
              </Btn>
            }
          >
            <div className="home-kpi-strip">
              <div>
                <strong>{app.players.length}</strong>
                <small>jugadores</small>
              </div>
              <div>
                <strong>{app.games.length}</strong>
                <small>partidas</small>
              </div>
              <div>
                <strong>{app.tournaments.length}</strong>
                <small>torneos</small>
              </div>
            </div>
            <ul className="home-rank-list">
              {top.map((p, i) => {
                const s = stats.get(p.id)!;
                const pctBar = Math.max(12, Math.min(100, Math.round(((p.rating - minRating) / Math.max(1, maxRating - minRating)) * 100)));
                return (
                  <li key={p.id}>
                    <button type="button" className="home-rank-btn" onClick={() => navigate(`jugadores/${p.id}`)}>
                      <Avatar player={p} size={30} />
                      <div className="home-rank-body">
                        <div className="home-rank-top">
                          <span className="home-rank-name">
                            {playerName(p)}
                            {i === 0 && <em className="home-crown" title="Líder del grupo">♛</em>}
                          </span>
                          <b className="home-rank-pts">{p.rating}</b>
                        </div>
                        <div className="home-rank-track" title={s.games > 0 ? `${s.wins}V ${s.games - s.wins}D (${pct(s.wins / s.games)})` : 'Sin partidas aún'}>
                          <i style={{ width: `${pctBar}%` }} />
                        </div>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </aside>
      )}
    </div>
  );
}

export function HomePage() {
  const mode = useApp().settings.appMode ?? 'companion';
  return mode === 'arena' ? <ArenaHome /> : <CompanionHome />;
}

// ───────────────────────── Avisos legales ─────────────────────────

export const LEGAL_LJJ = `VeyraLoL was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.`;
export const LEGAL_API =
  "VeyraLoL isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";
