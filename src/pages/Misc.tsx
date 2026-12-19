import { useEffect, useMemo, useState } from 'react';
import { fetchLcuMe, useBridge, type LcuMeProfile } from '../bridge/client';
import { resolveBracket, tournamentChampion } from '../core/bracket';
import { loadLastProfile, saveLastProfile } from '../core/profileCache';
import { computeStats } from '../core/stats';
import { FORMAT_LABEL } from '../core/types';
import { img, useChampions } from '../data/ddragon';
import { loadDemoPlayers, useApp } from '../store/store';
import { Avatar, playerName } from '../ui/bits';
import { Btn, fmtDate, navigate, Panel, pct, plural } from '../ui/kit';
import { LiveBanner } from '../ui/LiveBanner';

const TIER_ES: Record<string, string> = {
  IRON: 'Hierro',
  BRONZE: 'Bronce',
  SILVER: 'Plata',
  GOLD: 'Oro',
  PLATINUM: 'Platino',
  EMERALD: 'Esmeralda',
  DIAMOND: 'Diamante',
  MASTER: 'Maestro',
  GRANDMASTER: 'Gran Maestro',
  CHALLENGER: 'Retador',
};

// ───────────────────────── Inicio ─────────────────────────

const ACTIONS: { path: string; title: string; text: string; icon: string }[] = [
  { path: 'vivo', title: 'En vivo', text: 'Selección, marcador y scouting 5v5', icon: 'M3 12h4l3-8 4 16 3-8h4' },
  { path: 'builds', title: 'Builds y meta', text: 'Estilos, counters y orden de habilidades', icon: 'M12 2l3 7h7l-5.5 4.2 2 7-6.5-4.4-6.5 4.4 2-7L2 9h7z' },
  { path: 'ruletas', title: 'Ruleta principal', text: 'Equipos, roles y dado de primer pick', icon: 'M12 3v18m9-9H3M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z' },
  { path: 'perfil', title: 'Mi perfil', text: 'Rango, maestrías e historial real', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9c0-3.5 3.1-6 7-6s7 2.5 7 6' },
];

export function HomePage() {
  const app = useApp();
  const bridge = useBridge();
  const { data: champs } = useChampions();
  const [meProfile, setMeProfile] = useState<LcuMeProfile | null>(() => loadLastProfile());
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);
  const top = app.players.slice().sort((a, b) => b.rating - a.rating).slice(0, 5);
  const recent = app.games.slice().sort((a, b) => b.playedAt - a.playedAt).slice(0, 5);
  const active = app.tournaments.filter((t) => !tournamentChampion(t));
  const pending = app.pending;
  const leader = top[0];
  const art = leader?.avatar.kind === 'champion' ? leader.avatar.championId : leader?.favoriteChampions[0];

  useEffect(() => {
    if (!bridge?.lcu.connected) return;
    let alive = true;
    fetchLcuMe()
      .then((p) => {
        saveLastProfile(p);
        if (alive) setMeProfile(p);
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [bridge?.lcu.connected]);

  const recentMe = useMemo(() => {
    if (!meProfile?.matches.length) return null;
    const list = meProfile.matches;
    const wins = list.filter((m) => m.win).length;
    const k = list.reduce((s, m) => s + m.k, 0);
    const d = list.reduce((s, m) => s + m.d, 0);
    const a = list.reduce((s, m) => s + m.a, 0);
    return { games: list.length, wins, wr: wins / list.length, kda: (k + a) / Math.max(1, d) };
  }, [meProfile]);

  const fmtRank = (q: LcuMeProfile['solo']) => {
    if (!q) return 'Sin clasificar';
    const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(q.tier);
    return `${TIER_ES[q.tier] ?? q.tier}${apex ? '' : ` ${q.rank}`} · ${q.lp} PL`;
  };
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
          <span className="hero-kicker">Partidas personalizadas y torneos entre amigos</span>
          <h1>
            {app.settings.groupName}
            <span className="hero-dot" aria-hidden="true">.</span>
          </h1>
          <p className="hero-sub">
            {app.players.length
              ? `${plural(app.players.length, 'jugador', 'jugadores')} · ${plural(app.games.length, 'partida')} · ${plural(app.tournaments.length, 'torneo')}`
              : 'Equipos equilibrados, roles sorteados, torneos en vivo y estadísticas del grupo.'}
          </p>
          <div className="hero-ctas">
            <Btn kind="primary" onClick={() => navigate('partida')}>
              {pending ? 'Continuar partida' : 'Nueva partida'}
            </Btn>
            <Btn onClick={() => navigate('torneos/nuevo')}>Crear torneo</Btn>
          </div>
        </section>

        <div className="action-grid">
          {ACTIONS.map((a) => (
            <button key={a.path} type="button" className="action-card" onClick={() => navigate(a.path)}>
              <span className="action-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={a.icon} />
                </svg>
              </span>
              <span className="action-copy">
                <strong>{a.title}</strong>
                <small>{a.text}</small>
              </span>
              <span className="action-arrow" aria-hidden="true">→</span>
            </button>
          ))}
        </div>

        <LiveBanner action />

        {meProfile && (
          <section className="home-lol-card">
            <div className="row gap center-y">
              {meProfile.profileIconId != null && champs?.version ? (
                <img src={img.profileIcon(champs.version, meProfile.profileIconId)} width={52} height={52} alt="" style={{ borderRadius: 4, border: '1px solid var(--border-strong)' }} />
              ) : (
                <span className="brand-mark sq" style={{ width: 22, height: 22 }} />
              )}
              <div>
                <span className="muted" style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '.08em' }}>
                  {bridge?.lcu.connected ? 'Tu cuenta conectada' : 'Última cuenta guardada'}
                </span>
                <h2 style={{ margin: '2px 0' }}>{meProfile.riotId || 'Invocador'}</h2>
                <small className="muted">Nivel {meProfile.level ?? '—'}</small>
              </div>
            </div>
            <div className="home-lol-stats">
              <div className="home-rank-item">
                <img src={img.rankCrest(meProfile.solo?.tier)} width={28} height={28} alt="" />
                <div>
                  <small className="muted">Solo / Dúo</small>
                  <strong>{fmtRank(meProfile.solo)}</strong>
                </div>
              </div>
              <div className="home-rank-item">
                <img src={img.rankCrest(meProfile.flex?.tier)} width={28} height={28} alt="" />
                <div>
                  <small className="muted">Flexible</small>
                  <strong>{fmtRank(meProfile.flex)}</strong>
                </div>
              </div>
              {recentMe && (
                <div>
                  <small className="muted">Últimas {recentMe.games} partidas</small>
                  <strong>
                    {pct(recentMe.wr)} WR · {recentMe.kda.toFixed(2)} KDA
                  </strong>
                </div>
              )}
            </div>
            <div className="row gap-s">
              <Btn small onClick={() => navigate('perfil')}>
                Ver mi perfil
              </Btn>
              <Btn small kind="primary" onClick={() => navigate('builds')}>
                Ver builds
              </Btn>
            </div>
          </section>
        )}

        {onboarding && (
          <Panel
            title={
              <span className="panel-title-mark">
                <i aria-hidden="true" />
                Primeros pasos
              </span>
            }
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
            <ol className="steps timeline">
              {steps.map((s, i) => (
                <li key={s.title} className={s.done ? 'done' : i === next ? 'next' : undefined}>
                  <i>{s.done ? '✓' : i + 1}</i>
                  <strong>{s.title}</strong>
                  <small>{s.text}</small>
                  {s.done ? (
                    <span className="step-done-txt">✓ Listo</span>
                  ) : (
                    <Btn small kind={i === next ? 'primary' : 'default'} onClick={() => navigate(s.go)}>
                      → {s.cta}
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
                + Jugar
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
            title={
              <span className="panel-title-mark">
                <i aria-hidden="true" />
                Clasificación
              </span>
            }
            actions={
              <Btn small kind="ghost" onClick={() => navigate('clasificacion')}>
                Ver todo →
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

// ───────────────────────── Avisos legales ─────────────────────────

export const LEGAL_LJJ = `Nexo Arena was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.`;
export const LEGAL_API =
  "Nexo Arena isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";
