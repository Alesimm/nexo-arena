import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { fetchOpggPicks, type OpggTierPick } from '../bridge/client';
import { useHistory, useMyProfile } from '../bridge/profile';
import { fmtAgo, savedDay } from '../core/matchFormat';
import { buildGoals, isRealGame, lastSession, sessionAdvice } from '../core/progress';
import { rankLabel } from '../core/ranks';
import { REGIONS, ROLE_LABEL, ROLES } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useDesktop } from '../desktop';
import { saveSettings, useApp } from '../store/store';
import { ProfilePicture } from '../ui/Account';
import { openBuild, openMultiSearch, openMyMatch, openPlayer } from '../ui/jump';
import { Btn, cx, navigate, Panel, pct, plural, RoleIcon, tierBadge } from '../ui/kit';
import { LinkAccount } from '../ui/LinkAccount';
import { LiveBanner } from '../ui/LiveBanner';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

const svg = (d: ReactNode, size = 16) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const QUICK_ACTIONS: { path: string; title: string; text: string; icon: ReactNode }[] = [
  {
    path: 'vivo',
    title: 'En vivo y Selección',
    text: 'Scouting 5v5, plan de partida, rival de línea y runas a un clic.',
    icon: svg(<path d="M3 12h4l2.8-7.5 4.4 15L17 12h4" />, 18),
  },
  {
    path: 'builds',
    title: 'Builds y Tier List',
    text: 'Rutas de objetos, runas, counters y mejores compañeros del parche.',
    icon: svg(<path d="M12 2.5 19.5 8 16.5 20.5h-9L4.5 8 12 2.5zm0 0v18M4.5 8h15" />, 18),
  },
  {
    path: 'tracker',
    title: 'Tracker y Sala',
    text: 'Investiga cualquier Riot ID o pega toda tu sala de selección.',
    icon: svg(<><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 20 20" /></>, 18),
  },
  {
    path: 'analisis',
    title: 'Análisis y Objetivos',
    text: 'Evolución de PL, sesiones, franjas del día y resumen post-partida.',
    icon: svg(<path d="M4 19.5h16M7.5 16v-5m4.5 5V6.5m4.5 9.5V9.5" />, 18),
  },
];

function PlayerSearch({ defaultRegion }: { defaultRegion: string }) {
  const [query, setQuery] = useState('');
  const [region, setRegion] = useState(defaultRegion);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const riotId = query.trim();
    if (riotId) openPlayer(riotId, region);
    else navigate('tracker');
  };
  return (
    <form className="comp-search-bar" onSubmit={submit}>
      <div className="trk-search-input-wrap">
        {svg(<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></>, 15.5)}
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
        {svg(<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></>, 14.5)}
        <span>Buscar jugador</span>
      </Btn>
      <Btn type="button" onClick={openMultiSearch}>
        {svg(<path d="M16 11a3 3 0 1 0-3-3m3 12v-1.8a3.8 3.8 0 0 0-3.8-3.8H6.3a3.8 3.8 0 0 0-3.8 3.8V20M9.2 11a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6z" />, 14.5)}
        <span>Multibúsqueda</span>
      </Btn>
    </form>
  );
}

/** Inicio general del modo Companion: buscador rápido, accesos, resumen de cuenta/sesión y meta visual del parche. */
export function CompanionHome() {
  const app = useApp();
  const desktop = useDesktop();
  const { data: champs } = useChampions();
  const region = app.settings.region || 'LAS';
  const { profile: me, loading, error, online, refresh, link } = useMyProfile(region);
  const history = useHistory(me?.riotId);
  const [tierList, setTierList] = useState<OpggTierPick[]>([]);
  const [staleSince, setStaleSince] = useState<number | undefined>();
  const [metaRole, setMetaRole] = useState<string>('ALL');
  const overlay = app.settings.overlay;

  useEffect(() => {
    let alive = true;
    fetchOpggPicks('ALL').then((res) => {
      if (!alive || !res?.tierList) return;
      setTierList(res.tierList);
      setStaleSince(res.staleSince);
    });
    return () => {
      alive = false;
    };
  }, []);

  const champByNorm = useMemo(() => {
    const map = new Map<string, Champ>();
    for (const c of champs?.list ?? []) {
      map.set(norm(c.name), c);
      map.set(norm(c.id), c);
    }
    return map;
  }, [champs]);

  const featuredMeta = useMemo(() => {
    const seen = new Set<string>();
    const out: { pick: OpggTierPick; champ: Champ }[] = [];
    const source = metaRole === 'ALL' ? tierList : tierList.filter((t) => t.position === metaRole);
    for (const pick of source) {
      const champ = champByNorm.get(norm(pick.name));
      const key = metaRole === 'ALL' ? champ?.id : `${champ?.id}:${pick.position}`;
      if (!champ || !key || seen.has(key)) continue;
      seen.add(key);
      out.push({ pick, champ });
    }
    return out.sort((a, b) => a.pick.tier - b.pick.tier || b.pick.winRate - a.pick.winRate).slice(0, 6);
  }, [tierList, champByNorm, metaRole]);

  const games = history.matches.length ? history.matches : (me?.matches ?? []);
  const realGames = useMemo(() => games.filter(isRealGame), [games]);
  const recentTen = useMemo(() => realGames.slice(0, 10), [realGames]);
  const session = useMemo(() => lastSession(games), [games]);
  const advice = sessionAdvice(session);
  const goals = useMemo(() => buildGoals(games, history.goals).slice(0, 2), [games, history.goals]);

  const mains = useMemo(() => {
    const by = new Map<string, { games: number; wins: number }>();
    for (const g of realGames.slice(0, 60)) {
      const c = by.get(g.championKey) ?? { games: 0, wins: 0 };
      by.set(g.championKey, { games: c.games + 1, wins: c.wins + (g.win ? 1 : 0) });
    }
    return [...by]
      .flatMap(([key, v]) => {
        const champ = champs?.byKey[key];
        return champ ? [{ champ, ...v }] : [];
      })
      .sort((a, b) => b.games - a.games)
      .slice(0, 5);
  }, [realGames, champs]);

  const art = mains[0]?.champ.id ?? featuredMeta[0]?.champ.id;
  const patchLabel = champs?.version ? champs.version.split('.').slice(0, 2).join('.') : null;

  return (
    <div className="comp-home">
      <section className="comp-hero">
        {art && <div key={art} className="comp-hero-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
        <div className="comp-hero-top">
          <span className="hero-kicker">
            <i className={cx(online && 'on')} aria-hidden="true" />
            {patchLabel ? `Parche ${patchLabel}` : 'Companion en tiempo real'} · {online ? 'Cliente de LoL conectado' : 'Modo sin cliente'}
          </span>
        </div>
        <h1>
          {me ? `Hola, ${me.riotId.split('#')[0]}` : 'Tu ventaja en cada partida'}
          <span className="hero-dot" aria-hidden="true">.</span>
        </h1>
        <p className="hero-sub">
          {me
            ? 'Consulta cualquier jugador, prepara tus builds y runas en un clic o revisa el resumen rápido de tu sesión.'
            : 'Busca cualquier jugador, consulta builds y guías de línea, importa runas en un clic y usa el overlay sobre la partida.'}
        </p>
        <PlayerSearch defaultRegion={region} />
      </section>

      <LiveBanner action />
      {me && error && <div className="notice warn">{error}</div>}
      {advice && <div className="notice warn">{advice}</div>}

      <div className="action-grid">
        {QUICK_ACTIONS.map((a) => (
          <button key={a.path} type="button" className="action-card" onClick={() => navigate(a.path)}>
            <span className="action-icon" aria-hidden="true">
              {a.icon}
            </span>
            <span className="action-copy">
              <strong>{a.title}</strong>
              <small>{a.text}</small>
            </span>
            <span className="action-arrow" aria-hidden="true">
              {svg(<path d="M5 12h14m-6-6 6 6-6 6" />, 15)}
            </span>
          </button>
        ))}
      </div>

      {!me ? (
        <div className="home-unlinked-grid">
          <LinkAccount onLink={link} loading={loading} error={error} />
          {desktop && (
            <section className="home-card home-overlay-box">
              <header>
                <h2>Overlay dentro del juego</h2>
                <span className={cx('scout-tag', overlay.enabled ? 'good' : 'info')}>{overlay.enabled ? 'Activo' : 'Apagado'}</span>
              </header>
              <p className="muted">
                Muestra sobre League of Legends la habilidad que toca subir, los tiempos del minimapa, el oro para tu próxima compra y el panel 5v5.
              </p>
              <div className="row gap-s wrap" style={{ marginTop: 'auto' }}>
                <Btn
                  small
                  kind={overlay.enabled ? 'default' : 'primary'}
                  onClick={() => saveSettings({ overlay: { ...overlay, enabled: !overlay.enabled } })}
                >
                  {svg(<path d="M12 3 3.5 8 12 13l8.5-5L12 3zM3.5 12.5 12 17.5l8.5-5M3.5 16.8 12 21.5l8.5-4.7" />, 14)}
                  <span>{overlay.enabled ? 'Apagar overlay' : 'Activar overlay'}</span>
                </Btn>
                <Btn small kind="ghost" onClick={() => navigate('ajustes/overlay')}>
                  {svg(<path d="M4 7h10m4 0h2M4 17h2m4 0h10M14 4.5v5M10 14.5v5" />, 14)}
                  <span>Configurar</span>
                </Btn>
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="home-cards">
          <section className="home-card">
            <header>
              <h2>Tu cuenta</h2>
              <span className="muted" style={{ fontSize: 12 }}>
                {fmtAgo(me.savedAt)}
              </span>
            </header>
            <div className="home-me">
              <ProfilePicture me={me} champs={champs} size={46} />
              <div className="home-me-copy">
                <strong>{me.riotId}</strong>
                <small>
                  {region} · Nivel {me.level ?? '—'}
                </small>
              </div>
            </div>
            <div className="home-ranks">
              {(
                [
                  ['Solo / Dúo', me.solo],
                  ['Flexible', me.flex],
                ] as const
              ).map(([label, q]) => (
                <div key={label} className="home-rank">
                  <img src={img.rankCrest(q?.tier)} width={34} height={34} alt="" />
                  <span>
                    <small>{label}</small>
                    <strong>{rankLabel(q)}</strong>
                  </span>
                  {q && <em className={q.wins >= q.losses ? 'up' : 'down'}>{pct(q.wins / Math.max(1, q.wins + q.losses))}</em>}
                </div>
              ))}
            </div>
            <div className="row gap-s wrap" style={{ marginTop: 'auto' }}>
              <Btn small kind="primary" onClick={() => navigate('perfil')}>
                {svg(<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 8.5c0-3.4 3.1-5.8 7-5.8s7 2.4 7 5.8" />, 14)}
                <span>Mi perfil</span>
              </Btn>
              <Btn small onClick={() => void refresh(true)} disabled={loading}>
                {svg(<path d="M20 11a8 8 0 1 0 2 5.3M20 4v7h-7" />, 14)}
                <span>{loading ? 'Actualizando…' : 'Actualizar'}</span>
              </Btn>
            </div>
          </section>

          <section className="home-card">
            <header>
              <h2>Sesión y progreso</h2>
              <a href="#/analisis" className="more">
                Ver análisis →
              </a>
            </header>
            {session ? (
              <>
                <div className="home-session">
                  <strong>
                    {session.wins}V {session.losses}D
                  </strong>
                  <small>
                    {session.active ? 'sesión actual' : 'última sesión'} · <b>{session.kda.toFixed(2)} KDA</b>
                  </small>
                </div>
                <div className="home-form" aria-label={`Últimas ${recentTen.length} partidas`}>
                  {recentTen.map((g) => {
                    const c = champs?.byKey[g.championKey];
                    return (
                      <button
                        key={g.id}
                        type="button"
                        className={cx('home-form-item', g.win ? 'win' : 'loss')}
                        onClick={() => openMyMatch(g.id)}
                        title={`${c?.name ?? 'Campeón'} · ${g.win ? 'Victoria' : 'Derrota'} · ${g.k}/${g.d}/${g.a} · Ver la partida`}
                      >
                        {c && champs ? <img src={img.square(champs.version, c.id)} width={30} height={30} alt="" /> : <i />}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="muted">Juega una partida para ver aquí tu racha y rendimiento reciente.</p>
            )}
            {goals.length > 0 && (
              <div className="home-goals">
                {goals.map((g) => (
                  <div key={g.id} className="goal plain">
                    <div className="goal-head">
                      <strong>{g.label}</strong>
                      <span>
                        <b>{g.current.toFixed(g.digits)}</b> / {g.target.toFixed(g.digits)}
                      </span>
                    </div>
                    <div className="goal-hits" role="img" aria-label={`Cumplido en ${g.hits.filter(Boolean).length} de ${g.hits.length} partidas`}>
                      {g.hits.map((h, i) => (
                        <i key={i} className={h ? 'on' : undefined} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="home-card">
            <header>
              <h2>Tus campeones</h2>
              <a href="#/builds" className="more">
                Ver builds →
              </a>
            </header>
            {mains.length ? (
              <ul className="home-mains">
                {mains.slice(0, 4).map((m) => (
                  <li key={m.champ.id}>
                    <button type="button" onClick={() => openBuild(m.champ.id)} title={`Ver la build de ${m.champ.name}`}>
                      {champs && <img src={img.square(champs.version, m.champ.id)} width={32} height={32} alt="" />}
                      <span className="home-main-copy">
                        <strong>{m.champ.name}</strong>
                        <small>{plural(m.games, 'partida')}</small>
                      </span>
                      <em className={m.games < 3 ? undefined : m.wins / m.games >= 0.5 ? 'up' : 'down'}>{pct(m.wins / m.games)}</em>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Tus campeones más jugados aparecerán aquí con su build directa.</p>
            )}
            {desktop && (
              <div className="home-overlay-inline">
                <span className={cx('home-overlay-dot', overlay.enabled && 'on')} aria-hidden="true" />
                <div className="home-overlay-copy">
                  <strong>Overlay {overlay.enabled ? 'activo' : 'apagado'}</strong>
                  <small>HUD, minimapa y compra</small>
                </div>
                <Btn small kind="ghost" onClick={() => navigate('ajustes/overlay')}>
                  Ajustar
                </Btn>
                <Btn
                  small
                  kind={overlay.enabled ? 'default' : 'primary'}
                  onClick={() => saveSettings({ overlay: { ...overlay, enabled: !overlay.enabled } })}
                >
                  {overlay.enabled ? 'Apagar' : 'Activar'}
                </Btn>
              </div>
            )}
          </section>
        </div>
      )}

      {tierList.length > 0 && champs?.version && (
        <Panel
          title={`Meta dominante${patchLabel && !staleSince ? ` · Parche ${patchLabel}` : ''}`}
          actions={
            <div className="row gap-s wrap center-y">
              <div className="segmented" role="tablist" aria-label="Filtrar meta por línea">
                <button type="button" role="tab" aria-selected={metaRole === 'ALL'} className={cx(metaRole === 'ALL' && 'on')} onClick={() => setMetaRole('ALL')}>
                  Todos
                </button>
                {ROLES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-selected={metaRole === r}
                    className={cx('row gap-s center-y', metaRole === r && 'on')}
                    onClick={() => setMetaRole(r)}
                    title={ROLE_LABEL[r] ?? r}
                  >
                    <RoleIcon role={r} size={13} />
                    <span>{ROLE_LABEL[r] ?? r}</span>
                  </button>
                ))}
              </div>
              <Btn small kind="ghost" onClick={() => navigate('builds')}>
                <span>Tier list completa</span>
                {svg(<path d="M5 12h14m-6-6 6 6-6 6" />, 13.5)}
              </Btn>
            </div>
          }
        >
          {staleSince && (
            <div className="notice warn" role="status">
              La fuente de builds no responde. Esta lista es del {savedDay(staleSince)}.
            </div>
          )}
          <div className="builds-featured">
            {featuredMeta.map(({ pick, champ }) => {
              const tb = tierBadge(pick.tier);
              const pos = pick.position ?? 'MID';
              return (
                <button
                  key={`${champ.id}-${pos}`}
                  type="button"
                  className="builds-feat-card"
                  onClick={() => openBuild(champ.id, pos)}
                >
                  <span className="builds-feat-bg" style={{ backgroundImage: `url(${img.splash(champ.id)})` }} aria-hidden="true" />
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
                        <b className="v-win">{(pick.winRate * 100).toFixed(1)}% WR</b> · {(pick.pickRate * 100).toFixed(1)}% pick · {(pick.kda ?? 0).toFixed(1)} KDA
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
        <span className="action-icon" aria-hidden="true">
          {svg(<path d="M8 4h8v5a4 4 0 0 1-8 0zM12 13v5m-3.5 2h7" />, 18)}
        </span>
        <div className="mode-cta-copy">
          <strong>¿Juegas personalizadas o torneos con amigos?</strong>
          <small>Arena Amigos reparte equipos equilibrados, sortea roles, crea salas P2P y lleva el ranking del grupo.</small>
        </div>
        <span className="mode-cta-go">
          <span>Abrir Arena</span>
          {svg(<path d="M5 12h14m-6-6 6 6-6 6" />, 14)}
        </span>
      </button>
    </div>
  );
}
