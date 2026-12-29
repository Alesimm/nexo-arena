import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { fetchLcuMe, fetchOpggPicks, useBridge, type LcuMeProfile, type OpggTierPick } from '../bridge/client';
import { resolveBracket, tournamentChampion } from '../core/bracket';
import { loadLastProfile, saveLastProfile } from '../core/profileCache';
import { computeStats } from '../core/stats';
import { FORMAT_LABEL, REGIONS, ROLE_LABEL } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useDesktop } from '../desktop';
import { loadDemoPlayers, saveSettings, useApp } from '../store/store';
import { Avatar, playerName } from '../ui/bits';
import { Btn, cx, fmtDate, navigate, Panel, pct, plural, RoleIcon, tierBadge } from '../ui/kit';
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

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

const COMPANION_ACTIONS: { path: string; title: string; text: string; icon: string }[] = [
  { path: 'vivo', title: 'En vivo', text: 'Selección, jugadores y HUD', icon: 'M3 12h4l3-8 4 16 3-8h4' },
  { path: 'tracker', title: 'Tracker', text: 'Jugadores, historial y multibúsqueda', icon: 'M4 17l5-5 4 4 7-8M20 8h-5M20 8v5' },
  { path: 'builds', title: 'Builds y meta', text: 'Tier list, runas y duelos', icon: 'M12 2l3 7h7l-5.5 4.2 2 7-6.5-4.4-6.5 4.4 2-7L2 9h7z' },
  { path: 'perfil', title: 'Mi perfil', text: 'Rango, maestrías e historial real', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9c0-3.5 3.1-6 7-6s7 2.5 7 6' },
];

const ARENA_ACTIONS: { path: string; title: string; text: string; icon: string }[] = [
  { path: 'partida', title: 'Partida personalizada', text: 'Reparte equipos equilibrados y roles', icon: 'M4 4l10 10M20 4 10 14M6 16l2 2M18 16l-2 2M4 20l3-3M20 20l-3-3' },
  { path: 'torneos', title: 'Torneos', text: 'Cuadros BO1, BO3 o BO5 en vivo', icon: 'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.5 5 4 5m8-5h4c0 3-1.5 5-4 5m-4 3v4m-4 2h8' },
  { path: 'salas', title: 'Salas en línea', text: 'Conecta con amigos P2P gratis', icon: 'M16 11a3 3 0 1 0-3-3m3 13v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m19 0v-2a3.5 3.5 0 0 0-2.5-3.4M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z' },
  { path: 'ruletas', title: 'Ruletas', text: 'Equipos, roles y dado de primer pick', icon: 'M12 3v18m9-9H3m15.4-6.4L5.6 18.4m12.8 0L5.6 5.6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z' },
];

function fmtRank(q: LcuMeProfile['solo']) {
  if (!q) return 'Sin clasificar';
  const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(q.tier);
  return `${TIER_ES[q.tier] ?? q.tier}${apex ? '' : ` ${q.rank}`} · ${q.lp} PL`;
}

// ───────────────────────── Inicio: Modo Companion LoL ─────────────────────────

function CompanionHome() {
  const app = useApp();
  const bridge = useBridge();
  const desktop = useDesktop();
  const { data: champs } = useChampions();
  const [meProfile, setMeProfile] = useState<LcuMeProfile | null>(() => loadLastProfile());
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState(app.settings.region || 'LAS');
  const [tierList, setTierList] = useState<OpggTierPick[]>([]);
  const overlay = app.settings.overlay;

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

  const recentMe = useMemo(() => {
    if (!meProfile?.matches.length) return null;
    const list = meProfile.matches;
    const wins = list.filter((m) => m.win).length;
    const k = list.reduce((s, m) => s + m.k, 0);
    const d = list.reduce((s, m) => s + m.d, 0);
    const a = list.reduce((s, m) => s + m.a, 0);
    return { games: list.length, wins, wr: wins / list.length, kda: (k + a) / Math.max(1, d) };
  }, [meProfile]);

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
        <span className="hero-kicker">Compañero de League of Legends en tiempo real</span>
        <h1>
          Tu ventaja en cada partida<span className="hero-dot" aria-hidden="true">.</span>
        </h1>
        <p className="hero-sub">
          Busca cualquier jugador, consulta builds y guías de línea, exporta runas en un clic y usa el overlay nativo sin pagar nada.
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

      <div className="action-grid">
        {COMPANION_ACTIONS.map((a) => (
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

      <div className="comp-mid-grid">
        {meProfile ? (
          <section className="home-lol-card">
            <div className="row gap center-y">
              {meProfile.profileIconId != null && champs?.version ? (
                <img src={img.profileIcon(champs.version, meProfile.profileIconId)} width={52} height={52} alt="" style={{ borderRadius: 10, border: '1px solid var(--border-strong)' }} />
              ) : (
                <span className="trk-champ-fallback" style={{ width: 52, height: 52, borderRadius: 10 }}>VL</span>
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
        ) : (
          <section className="home-lol-card">
            <div>
              <h2>Sincroniza tu cuenta automáticamente</h2>
              <p className="muted" style={{ marginTop: 4 }}>
                Abre League of Legends una vez con VeyraLoL abierto y guardaremos tu perfil, rango e historial para consultarlo incluso con el juego cerrado.
              </p>
            </div>
            <Btn small onClick={() => navigate('perfil')}>
              Ir a Mi perfil
            </Btn>
          </section>
        )}

        {desktop && (
          <section className="comp-overlay-card">
            <div className="row between center-y">
              <strong>Overlay en partida</strong>
              <span className={cx('scout-tag', overlay.enabled ? 'good' : 'info')}>{overlay.enabled ? 'Activo' : 'Apagado'}</span>
            </div>
            <small className="muted">
              Jugadores, habilidad que toca subir, tiempos del minimapa, próxima compra y calificación de aumentos.
            </small>
            <div className="row gap-s wrap">
              <Btn
                small
                kind={overlay.enabled ? 'default' : 'primary'}
                onClick={() => saveSettings({ overlay: { ...overlay, enabled: !overlay.enabled } })}
              >
                {overlay.enabled ? 'Desactivar' : 'Activar overlay'}
              </Btn>
              <Btn small kind="ghost" onClick={() => navigate('ajustes/overlay')}>
                Configurar / Probar →
              </Btn>
            </div>
          </section>
        )}
      </div>

      {topMeta.length > 0 && champs?.version && (
        <Panel
          title="Meta dominante del parche (Tier S)"
          actions={
            <Btn small kind="ghost" onClick={() => navigate('builds')}>
              Ver tier list completa →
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
          <strong>¿Vas a armar personalizadas, torneos o salas online con tu grupo?</strong>
          <small className="muted block">Cambia al modo Arena Amigos para gestionar equipos equilibrados, cuadros, ranking interno y ruletas.</small>
        </div>
        <span className="btn sm primary">Abrir Arena Amigos →</span>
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
