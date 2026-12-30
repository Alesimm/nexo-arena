import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { fetchOpggPicks, type OpggTierPick } from '../bridge/client';
import { useHistory, useMyProfile } from '../bridge/profile';
import { resolveBracket, tournamentChampion } from '../core/bracket';
import { isRealGame, lastSession, sessionAdvice } from '../core/progress';
import { fmtAgo, QUEUE_NAME } from '../core/matchFormat';
import { rankLabel } from '../core/ranks';
import { computeStats } from '../core/stats';
import { FORMAT_LABEL, REGIONS, ROLE_LABEL, ROLES } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useDesktop } from '../desktop';
import { loadDemoPlayers, saveSettings, useApp } from '../store/store';
import { Avatar, playerName } from '../ui/bits';
import { Btn, cx, fmtDate, navigate, Panel, pct, plural, RoleIcon } from '../ui/kit';
import { LinkAccount } from '../ui/LinkAccount';
import { LiveBanner } from '../ui/LiveBanner';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

// ───────────────────────── Inicio: Modo Companion LoL ─────────────────────────

function CompanionHome() {
  const app = useApp();
  const desktop = useDesktop();
  const { data: champs } = useChampions();
  const { profile: me, loading, error, link } = useMyProfile(app.settings.region);
  const history = useHistory(me?.riotId);
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState(app.settings.region || 'LAS');
  const [tierList, setTierList] = useState<OpggTierPick[]>([]);
  const overlay = app.settings.overlay;

  useEffect(() => {
    let alive = true;
    fetchOpggPicks('ALL').then((res) => {
      if (alive && res?.tierList) setTierList(res.tierList);
    });
    return () => {
      alive = false;
    };
  }, []);

  const champByNorm = useMemo(() => {
    const map = new Map<string, Champ>();
    if (!champs) return map;
    for (const c of champs.list) {
      map.set(norm(c.name), c);
      map.set(norm(c.id), c);
    }
    return map;
  }, [champs]);

  /** Los cuatro mejores de cada línea. */
  const byRole = useMemo(
    () =>
      ROLES.map((role) => ({
        role,
        picks: tierList
          .filter((t) => t.position === role)
          .flatMap((pick) => {
            const champ = champByNorm.get(norm(pick.name));
            return champ ? [{ pick, champ }] : [];
          })
          .sort((a, b) => a.pick.tier - b.pick.tier || b.pick.winRate - a.pick.winRate)
          .slice(0, 4),
      })).filter((r) => r.picks.length > 0),
    [tierList, champByNorm],
  );

  const games = history.matches.length ? history.matches : (me?.matches ?? []);
  const session = useMemo(() => lastSession(games), [games]);
  const advice = sessionAdvice(session);
  const last = games.filter(isRealGame).slice(0, 8);
  const mains = useMemo(() => {
    const by = new Map<string, { games: number; wins: number }>();
    for (const g of games.slice(0, 60).filter(isRealGame)) {
      const c = by.get(g.championKey) ?? { games: 0, wins: 0 };
      by.set(g.championKey, { games: c.games + 1, wins: c.wins + (g.win ? 1 : 0) });
    }
    return [...by]
      .map(([key, v]) => ({ champ: champs?.byKey[key], ...v }))
      .filter((m): m is { champ: Champ; games: number; wins: number } => Boolean(m.champ))
      .sort((a, b) => b.games - a.games)
      .slice(0, 8);
  }, [games, champs]);
  const art = mains[0]?.champ.id ?? byRole[0]?.picks[0]?.champ.id;

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = query.trim();
    if (!cleaned) {
      navigate('tracker');
      return;
    }
    try {
      sessionStorage.setItem('veyralol/pending-search', JSON.stringify({ riotId: cleaned, region }));
    } catch {
      /* ignore */
    }
    navigate('tracker');
  };

  const openMulti = () => {
    try {
      sessionStorage.setItem('veyralol/pending-search', JSON.stringify({ multi: true }));
    } catch {
      /* ignore */
    }
    navigate('tracker');
  };

  const openBuild = (champ: Champ, pos?: string) => {
    try {
      sessionStorage.setItem('veyralol/pending-build', JSON.stringify({ id: champ.id, pos }));
    } catch {
      /* ignore */
    }
    navigate('builds');
  };

  const search = (
    <form className="comp-search-bar" onSubmit={submitSearch}>
      <div className="trk-search-input-wrap">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M21 21l-4.35-4.35" />
        </svg>
        <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar jugador: Nombre#TAG" aria-label="Buscar jugador por Riot ID" autoComplete="off" spellCheck={false} />
      </div>
      <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Región" className="trk-region-sel">
        {REGIONS.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
      <Btn kind="primary" type="submit">
        Buscar
      </Btn>
      <Btn type="button" kind="ghost" onClick={openMulti}>
        Varios a la vez
      </Btn>
    </form>
  );
  const wins = last.filter((g) => g.win).length;

  return (
    <div className="comp-home">
      <section className={cx('comp-hero', me && 'known')}>
        {art && <div key={art} className="comp-hero-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
        {me ? (
          <>
            <a href="#/perfil" className="hero-me">
              {me.profileIconId != null && champs?.version && <img src={img.profileIcon(champs.version, me.profileIconId)} width={64} height={64} alt="" />}
              <span>
                <h1>
                  {me.riotId.split('#')[0]}
                  <small>#{me.riotId.split('#')[1] ?? ''}</small>
                </h1>
                <small>Nivel {me.level ?? '—'}</small>
              </span>
            </a>
            <div className="hero-ranks">
              {[
                ['Solo / Dúo', me.solo] as const,
                ['Flexible', me.flex] as const,
              ].map(([label, q]) => (
                <div key={label}>
                  <img src={img.rankCrest(q?.tier)} width={46} height={46} alt="" />
                  <span>
                    <small>{label}</small>
                    <strong>{rankLabel(q)}</strong>
                    {q && (
                      <small>
                        {q.wins}V {q.losses}D · {pct(q.wins / Math.max(1, q.wins + q.losses))}
                      </small>
                    )}
                  </span>
                </div>
              ))}
              {session && (
                <div className="hero-session">
                  <span>
                    <small>{session.active ? 'Sesión en curso' : 'Última sesión'}</small>
                    <strong>
                      {session.wins}V {session.losses}D
                    </strong>
                    <small>{session.kda.toFixed(1)} KDA</small>
                  </span>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <h1>Todo lo que necesitas para jugar mejor</h1>
            <p className="hero-sub">Builds y runas en un clic, el historial de cualquier jugador y ayuda dentro de la partida.</p>
          </>
        )}
        {search}
      </section>

      <LiveBanner action />
      {advice && <div className="notice warn">{advice}</div>}

      {!me ? (
        <LinkAccount onLink={link} loading={loading} error={error} />
      ) : (
        <div className="home-cols">
          <Panel
            title="Últimas partidas"
            actions={
              <a href="#/analisis" className="more">
                {last.length ? `${wins}V ${last.length - wins}D · ` : ''}Ver análisis
              </a>
            }
          >
            {last.length ? (
              <ul className="mini-matches">
                {last.map((g) => {
                  const c = champs?.byKey[g.championKey];
                  return (
                    <li key={g.id}>
                      <a href="#/analisis" className={g.win ? 'win' : 'loss'}>
                        {c && champs ? <img src={img.square(champs.version, c.id)} width={36} height={36} alt="" /> : <i />}
                        <span>
                          <strong>{c?.name ?? 'Campeón'}</strong>
                          <small>
                            {QUEUE_NAME[g.queueId] ?? g.mode} · {fmtAgo(g.at).toLowerCase()}
                          </small>
                        </span>
                        <b className="res">{g.win ? 'Victoria' : 'Derrota'}</b>
                        <span className="nums">
                          <strong>
                            {g.k}/{g.d}/{g.a}
                          </strong>
                          <small>{((g.k + g.a) / Math.max(1, g.d)).toFixed(1)} KDA</small>
                        </span>
                        <span className="nums">
                          <strong>{(g.cs / Math.max(1, g.durationSec / 60)).toFixed(1)}</strong>
                          <small>CS/min</small>
                        </span>
                        <span className="items">
                          {champs && g.items.filter(Boolean).slice(0, 6).map((id, i) => <img key={i} src={img.item(champs.version, id)} width={24} height={24} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />)}
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted">Tu próxima partida aparecerá aquí con su análisis.</p>
            )}
          </Panel>

          <Panel
            title="Tus campeones"
            actions={
              <a href="#/perfil" className="more">
                Ver todos
              </a>
            }
          >
            {mains.length ? (
              <ul className="home-mains">
                {mains.map((m) => (
                  <li key={m.champ.id}>
                    <button type="button" onClick={() => openBuild(m.champ)} title={`Ver la build de ${m.champ.name}`}>
                      {champs && <img src={img.square(champs.version, m.champ.id)} width={32} height={32} alt="" />}
                      <strong>{m.champ.name}</strong>
                      <small>{plural(m.games, 'partida')}</small>
                      <em className={m.games < 3 ? undefined : m.wins / m.games >= 0.5 ? 'up' : 'down'}>{pct(m.wins / m.games)}</em>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Aquí verás los campeones que más juegas y su build a un clic.</p>
            )}
          </Panel>
        </div>
      )}

      {byRole.length > 0 && champs?.version && (
        <Panel
          title={`Mejores campeones del parche ${champs.version.split('.').slice(0, 2).join('.')}`}
          actions={
            <a href="#/builds" className="more">
              Lista completa
            </a>
          }
        >
          <div className="role-cols">
            {byRole.map(({ role, picks }) => (
              <section key={role}>
                <h3>
                  <RoleIcon role={role} size={15} /> {ROLE_LABEL[role] ?? role}
                </h3>
                {picks.map(({ pick, champ }) => (
                  <button key={champ.id} type="button" onClick={() => openBuild(champ, role)} title={`Ver la build de ${champ.name}`}>
                    <img src={img.square(champs.version, champ.id)} width={32} height={32} alt="" />
                    <strong>{champ.name}</strong>
                    <em>{(pick.winRate * 100).toFixed(1)} %</em>
                  </button>
                ))}
              </section>
            ))}
          </div>
        </Panel>
      )}

      {desktop && !overlay.enabled && (
        <div className="notice">
          <div>
            <strong>El overlay está apagado</strong>
            <span>Muestra sobre el juego la habilidad que toca, los tiempos del minimapa y la próxima compra.</span>
          </div>
          <Btn small kind="primary" onClick={() => saveSettings({ overlay: { ...overlay, enabled: true } })}>
            Activar
          </Btn>
        </div>
      )}
    </div>
  );
}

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
              {pending ? 'Continuar partida' : 'Nueva partida'}
            </Btn>
            <Btn onClick={() => navigate('torneos/nuevo')}>Crear torneo</Btn>
            <Btn onClick={() => navigate('salas')}>Salas en línea</Btn>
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
