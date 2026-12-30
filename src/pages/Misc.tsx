import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { fetchOpggPicks, type OpggTierPick } from '../bridge/client';
import { useHistory, useMyProfile } from '../bridge/profile';
import { resolveBracket, tournamentChampion } from '../core/bracket';
import { isRealGame, lastSession, sessionAdvice } from '../core/progress';
import { rankLabel } from '../core/ranks';
import { computeStats } from '../core/stats';
import { FORMAT_LABEL, REGIONS, ROLE_LABEL } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useDesktop } from '../desktop';
import { loadDemoPlayers, saveSettings, useApp } from '../store/store';
import { Avatar, playerName } from '../ui/bits';
import { Btn, cx, fmtDate, navigate, Panel, pct, plural, RoleIcon, tierBadge } from '../ui/kit';
import { LinkAccount } from '../ui/LinkAccount';
import { LiveBanner } from '../ui/LiveBanner';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

const ARENA_ACTIONS: { path: string; title: string; text: string; icon: string }[] = [
  { path: 'partida', title: 'Partida personalizada', text: 'Reparte equipos equilibrados y roles', icon: 'M4 4l10 10M20 4 10 14M6 16l2 2M18 16l-2 2M4 20l3-3M20 20l-3-3' },
  { path: 'torneos', title: 'Torneos', text: 'Cuadros BO1, BO3 o BO5 en vivo', icon: 'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.5 5 4 5m8-5h4c0 3-1.5 5-4 5m-4 3v4m-4 2h8' },
  { path: 'salas', title: 'Salas en línea', text: 'Conecta con amigos P2P gratis', icon: 'M16 11a3 3 0 1 0-3-3m3 13v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m19 0v-2a3.5 3.5 0 0 0-2.5-3.4M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z' },
  { path: 'ruletas', title: 'Ruletas', text: 'Equipos, roles y dado de primer pick', icon: 'M12 3v18m9-9H3m15.4-6.4L5.6 18.4m12.8 0L5.6 5.6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z' },
];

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

  const topMeta = useMemo(() => {
    const seen = new Set<string>();
    const out: { pick: OpggTierPick; champ: Champ }[] = [];
    for (const pick of tierList) {
      const champ = champByNorm.get(norm(pick.name));
      if (!champ || seen.has(champ.id)) continue;
      seen.add(champ.id);
      out.push({ pick, champ });
    }
    return out.sort((a, b) => a.pick.tier - b.pick.tier || b.pick.winRate - a.pick.winRate).slice(0, 6);
  }, [tierList, champByNorm]);

  const games = history.matches.length ? history.matches : (me?.matches ?? []);
  const session = useMemo(() => lastSession(games), [games]);
  const advice = sessionAdvice(session);
  const last = games.filter(isRealGame).slice(0, 10);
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
      .slice(0, 5);
  }, [games, champs]);
  const art = mains[0]?.champ.id ?? topMeta[0]?.champ.id;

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

  return (
    <div className="comp-home">
      <section className="comp-hero">
        {art && <div key={art} className="comp-hero-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
        <h1>{me ? `Hola, ${me.riotId.split('#')[0]}` : 'Tu ventaja en cada partida'}</h1>
        <p className="hero-sub">
          {me ? 'Busca a un jugador o sigue donde lo dejaste.' : 'Builds, runas en un clic, historial de cualquier jugador y ayuda dentro de la partida. Gratis.'}
        </p>

        <form className="comp-search-bar" onSubmit={submitSearch}>
          <div className="trk-search-input-wrap">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.35-4.35" />
            </svg>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar jugador por Riot ID (ej. Nombre#LAS)"
              aria-label="Buscar jugador por Riot ID"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Región" className="trk-region-sel">
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <Btn kind="primary" type="submit">
            Buscar jugador
          </Btn>
          <Btn type="button" onClick={openMulti}>
            Multibúsqueda
          </Btn>
        </form>
      </section>

      <LiveBanner action />

      {!me ? (
        <LinkAccount onLink={link} loading={loading} error={error} />
      ) : (
        <div className="home-cards">
          <section className="home-card">
            <header>
              <h2>Tu cuenta</h2>
              <a href="#/perfil">Ver perfil</a>
            </header>
            <div className="home-me">
              {me.profileIconId != null && champs?.version && <img src={img.profileIcon(champs.version, me.profileIconId)} width={48} height={48} alt="" />}
              <div>
                <strong>{me.riotId}</strong>
                <small>Nivel {me.level ?? '—'}</small>
              </div>
            </div>
            {[
              ['Solo / Dúo', me.solo] as const,
              ['Flexible', me.flex] as const,
            ].map(([label, q]) => (
              <div key={label} className="home-rank">
                <img src={img.rankCrest(q?.tier)} width={30} height={30} alt="" />
                <span>
                  <small>{label}</small>
                  <strong>{rankLabel(q)}</strong>
                </span>
                {q && <em>{pct(q.wins / Math.max(1, q.wins + q.losses))}</em>}
              </div>
            ))}
          </section>

          <section className="home-card">
            <header>
              <h2>Tu progreso</h2>
              <a href="#/analisis">Ver análisis</a>
            </header>
            {session ? (
              <>
                <div className="home-session">
                  <strong>
                    {session.wins}V {session.losses}D
                  </strong>
                  <small>
                    {session.active ? 'en la sesión de ahora' : 'en tu última sesión'} · {session.kda.toFixed(1)} KDA
                  </small>
                </div>
                <div className="home-form" aria-label={`Últimas ${last.length} partidas`}>
                  {last.map((g) => {
                    const c = champs?.byKey[g.championKey];
                    return (
                      <span key={g.id} className={g.win ? 'win' : 'loss'} title={`${c?.name ?? 'Campeón'} · ${g.win ? 'Victoria' : 'Derrota'} · ${g.k}/${g.d}/${g.a}`}>
                        {c && champs ? <img src={img.square(champs.version, c.id)} width={30} height={30} alt="" /> : <i />}
                      </span>
                    );
                  })}
                </div>
                <p>{advice ?? `${pct(last.filter((g) => g.win).length / last.length)} de victorias en las últimas ${last.length}, de la más reciente a la más antigua.`}</p>
              </>
            ) : (
              <p>Tu próxima partida aparecerá aquí con su análisis.</p>
            )}
          </section>

          <section className="home-card">
            <header>
              <h2>Tus campeones</h2>
              <a href="#/builds">Todas las builds</a>
            </header>
            {mains.length ? (
              <ul className="home-mains">
                {mains.map((m) => (
                  <li key={m.champ.id}>
                    <button type="button" onClick={() => openBuild(m.champ)} title={`Ver la build de ${m.champ.name}`}>
                      {champs && <img src={img.square(champs.version, m.champ.id)} width={30} height={30} alt="" />}
                      <strong>{m.champ.name}</strong>
                      <small>{plural(m.games, 'partida')}</small>
                      <em>{pct(m.wins / m.games)}</em>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Aquí verás los campeones que más juegas y su build a un clic.</p>
            )}
          </section>
        </div>
      )}

      {desktop && (
        <section className="home-overlay">
          <span className={cx('home-overlay-dot', overlay.enabled && 'on')} aria-hidden="true" />
          <div>
            <strong>{overlay.enabled ? 'El overlay está listo para tu próxima partida' : 'El overlay está apagado'}</strong>
            <small>Habilidad que toca subir, tiempos del minimapa y próxima compra, sobre el juego.</small>
          </div>
          <Btn small kind="ghost" onClick={() => navigate('ajustes/overlay')}>
            Configurar
          </Btn>
          {!overlay.enabled && (
            <Btn small kind="primary" onClick={() => saveSettings({ overlay: { ...overlay, enabled: true } })}>
              Activar
            </Btn>
          )}
        </section>
      )}

      {topMeta.length > 0 && champs?.version && (
        <Panel
          title="Los más fuertes del parche"
          actions={
            <Btn small kind="ghost" onClick={() => navigate('builds')}>
              Ver la lista completa
            </Btn>
          }
        >
          <div className="builds-featured">
            {topMeta.map(({ pick, champ }) => {
              const tb = tierBadge(pick.tier);
              const pos = pick.position ?? 'MID';
              return (
                <button
                  key={`${champ.id}-${pos}`}
                  type="button"
                  className="builds-feat-card"
                  onClick={() => openBuild(champ, pos)}
                >
                  <span
                    className="builds-feat-bg"
                    style={{ backgroundImage: `url(${img.splash(champ.id)})` }}
                    aria-hidden="true"
                  />
                  <span className="builds-feat-scrim" aria-hidden="true" />
                  <div className="builds-feat-top">
                    <span className={cx('tier-pill', tb.cls)}>Tier {tb.label}</span>
                    <span className="builds-feat-role">
                      <RoleIcon role={pos} size={12} /> {ROLE_LABEL[pos] ?? pos}
                    </span>
                  </div>
                  <div className="builds-feat-foot">
                    <img src={img.square(champs.version, champ.id)} width={42} height={42} alt={champ.name} />
                    <div>
                      <strong>{champ.name}</strong>
                      <small>
                        <b className="v-win">{(pick.winRate * 100).toFixed(1)}% WR</b> · {(pick.pickRate * 100).toFixed(1)}% de elección · {pick.kda.toFixed(1)} KDA
                      </small>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </Panel>
      )}

      <button
        type="button"
        className="mode-cta-banner"
        onClick={() => {
          saveSettings({ appMode: 'arena' });
          navigate('');
        }}
      >
        <div>
          <strong>¿Juegas con amigos?</strong>
          <small className="muted block">Arena reparte equipos parejos, organiza torneos y lleva el ranking del grupo.</small>
        </div>
        <span className="btn sm">Abrir Arena</span>
      </button>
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
          <span className="hero-kicker">Arena Amigos · Personalizadas y torneos</span>
          <h1>
            {app.settings.groupName}
            <span className="hero-dot" aria-hidden="true">.</span>
          </h1>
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

        <div className="action-grid">
          {ARENA_ACTIONS.map((a) => (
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

export function HomePage() {
  const mode = useApp().settings.appMode ?? 'companion';
  return mode === 'arena' ? <ArenaHome /> : <CompanionHome />;
}

// ───────────────────────── Avisos legales ─────────────────────────

export const LEGAL_LJJ = `VeyraLoL was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.`;
export const LEGAL_API =
  "VeyraLoL isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";
