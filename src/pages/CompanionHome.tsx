import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { fetchOpggPicks, type LcuMatchItem, type OpggTierPick } from '../bridge/client';
import { loadMatchDetail } from '../bridge/matchDetail';
import { useHistory, useMyProfile } from '../bridge/profile';
import { fmtAgo } from '../core/matchFormat';
import { lpChanges } from '../core/recent';
import { buildGoals, isRealGame, lastSession, sessionAdvice } from '../core/progress';
import { REGIONS, ROLE_LABEL, ROLES } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useDesktop } from '../desktop';
import { saveSettings, useApp } from '../store/store';
import { AccountHero, Rank, RecentBand } from '../ui/Account';
import { openBuild, openMultiSearch, openPlayer } from '../ui/jump';
import { Btn, navigate, Panel, pct, plural, RoleIcon } from '../ui/kit';
import { LinkAccount } from '../ui/LinkAccount';
import { LiveBanner } from '../ui/LiveBanner';
import { MatchList } from '../ui/MatchList';

const HISTORY_ROWS = 10;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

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
    <form className="player-search" onSubmit={submit}>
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
      <Btn kind="ghost" onClick={openMultiSearch}>
        Varios a la vez
      </Btn>
    </form>
  );
}

/** Inicio del modo Companion: tu cuenta, tus partidas y lo mejor del parche. */
export function CompanionHome() {
  const app = useApp();
  const desktop = useDesktop();
  const { data: champs } = useChampions();
  const region = app.settings.region || 'LAS';
  const { profile: me, loading, error, online, refresh, link } = useMyProfile(region);
  const history = useHistory(me?.riotId);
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

  /** Los cuatro mejores de cada línea. */
  const byRole = useMemo(() => {
    const byName = new Map<string, Champ>();
    for (const c of champs?.list ?? []) {
      byName.set(norm(c.name), c);
      byName.set(norm(c.id), c);
    }
    return ROLES.map((role) => ({
      role,
      picks: tierList
        .filter((t) => t.position === role)
        .flatMap((pick) => {
          const champ = byName.get(norm(pick.name));
          return champ ? [{ pick, champ }] : [];
        })
        .sort((a, b) => a.pick.tier - b.pick.tier || b.pick.winRate - a.pick.winRate)
        .slice(0, 4),
    })).filter((r) => r.picks.length > 0);
  }, [tierList, champs]);

  const games = history.matches.length ? history.matches : (me?.matches ?? []);
  const session = useMemo(() => lastSession(games), [games]);
  const lp = useMemo(() => lpChanges(games, history.lp), [games, history.lp]);
  const advice = sessionAdvice(session);
  const goals = useMemo(() => buildGoals(games, history.goals), [games, history.goals]);
  const mains = useMemo(() => {
    const by = new Map<string, { games: number; wins: number }>();
    for (const g of games.slice(0, 60).filter(isRealGame)) {
      const c = by.get(g.championKey) ?? { games: 0, wins: 0 };
      by.set(g.championKey, { games: c.games + 1, wins: c.wins + (g.win ? 1 : 0) });
    }
    return [...by]
      .flatMap(([key, v]) => {
        const champ = champs?.byKey[key];
        return champ ? [{ champ, ...v }] : [];
      })
      .sort((a, b) => b.games - a.games)
      .slice(0, 8);
  }, [games, champs]);
  const art = mains[0]?.champ.id ?? byRole[0]?.picks[0]?.champ.id;
  const load = (m: LcuMatchItem) => loadMatchDetail(m, { riotId: me?.riotId ?? '', region, online });

  return (
    <div className="home">
      {me ? (
        <AccountHero
          me={me}
          champs={champs}
          art={art}
          meta={`${region} · ${online ? 'LoL abierto' : 'LoL cerrado'} · Actualizado ${fmtAgo(me.savedAt).toLowerCase()}`}
          actions={
            <>
              <Btn onClick={() => void refresh(true)} disabled={loading}>
                {loading ? 'Actualizando…' : 'Actualizar'}
              </Btn>
              <Btn onClick={() => navigate('perfil')}>
                Ver mi perfil
              </Btn>
            </>
          }
        >
          <Rank label="Solo / Dúo" info={me.solo} />
          <Rank label="Flexible" info={me.flex} />
          <PlayerSearch defaultRegion={region} />
        </AccountHero>
      ) : (
        <section className="acc intro">
          {art && <div key={art} className="acc-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
          <h1>Todo lo que necesitas para jugar mejor</h1>
          <p>Builds y runas en un clic, el historial de cualquier jugador y ayuda dentro de la partida.</p>
          <PlayerSearch defaultRegion={region} />
        </section>
      )}

      <LiveBanner action />
      {advice && <div className="notice warn">{advice}</div>}

      {!me ? (
        <LinkAccount onLink={link} loading={loading} error={error} />
      ) : (
        <>
          <RecentBand matches={games} />
          <div className="home-cols">
            <section className="games-col">
              <header className="sec-head">
                <h2>Últimas partidas</h2>
                <a href="#/perfil" className="more">
                  Ver todas
                </a>
              </header>
              {games.length ? (
                <MatchList matches={games.slice(0, HISTORY_ROWS)} champs={champs} load={load} region={region} lp={lp} byDay onSelectPlayer={(id) => openPlayer(id, region)} />
              ) : (
                <p className="muted">Tu próxima partida aparecerá aquí con su detalle.</p>
              )}
            </section>

            <div className="home-side">
              <Panel
                title="Tus campeones"
                actions={
                  <a href="#/perfil/campeones" className="more">
                    Ver todos
                  </a>
                }
              >
                {mains.length ? (
                  <ul className="champ-list">
                    {mains.map((m) => (
                      <li key={m.champ.id}>
                        <button type="button" onClick={() => openBuild(m.champ.id)} title={`Ver la build de ${m.champ.name}`}>
                          {champs && <img src={img.square(champs.version, m.champ.id)} width={40} height={40} alt="" />}
                          <span>
                            <strong>{m.champ.name}</strong>
                            <small>{plural(m.games, 'partida')}</small>
                          </span>
                          <em className={m.games < 3 ? undefined : m.wins / m.games >= 0.5 ? 'up' : 'down'}>{pct(m.wins / m.games)}</em>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">Aquí verás los campeones que más juegas y su build a un clic.</p>
                )}
              </Panel>
              {goals.length > 0 && (
                <Panel
                  title="Tus objetivos"
                  actions={
                    <a href="#/analisis" className="more">
                      Cambiar
                    </a>
                  }
                >
                  <div className="goals">
                    {goals.map((g) => (
                      <div key={g.id} className="goal plain">
                        <div className="goal-head">
                          <strong>{g.label}</strong>
                          <span>
                            <b>{g.current.toFixed(g.digits)}</b> {g.lowerIsBetter ? 'de máx.' : 'de'} {g.target.toFixed(g.digits)}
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
                </Panel>
              )}
            </div>
          </div>
        </>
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
                <ul className="champ-list">
                  {picks.map(({ pick, champ }) => (
                    <li key={champ.id}>
                      <button type="button" onClick={() => openBuild(champ.id, role)} title={`Ver la build de ${champ.name}`}>
                        <img src={img.square(champs.version, champ.id)} width={40} height={40} alt="" />
                        <span>
                          <strong>{champ.name}</strong>
                          <small>{(pick.winRate * 100).toFixed(1)} %</small>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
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
