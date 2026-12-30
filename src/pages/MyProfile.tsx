import { useEffect, useMemo, useState } from 'react';
import { matchPlayer, useBridgeValue, type LcuMatchItem, type LcuMeProfile } from '../bridge/client';
import { loadMatchDetail } from '../bridge/matchDetail';
import { useHistory, useMyProfile } from '../bridge/profile';
import { HISTORY_EVENT } from '../core/history';
import { allDetails, MATCH_EVENT } from '../core/matchArchive';
import { fmtAgo, queueName } from '../core/matchFormat';
import { isRealGame } from '../core/progress';
import { ladderPoints, rankLabel } from '../core/ranks';
import { loadFriends, lpChanges, recentMates, signed } from '../core/recent';
import { img, useChampions, type ChampData } from '../data/ddragon';
import { savePlayer, useApp } from '../store/store';
import { AccountHero, Rank, RecentBand } from '../ui/Account';
import { ChampIcon, WinBar } from '../ui/bits';
import { TrendLine } from '../ui/charts';
import { openBuild, openPlayer } from '../ui/jump';
import { askConfirm, Btn, cx, Empty, navigate, Panel, pct, plural, Segmented } from '../ui/kit';
import { LinkAccount } from '../ui/LinkAccount';
import { MatchList } from '../ui/MatchList';

type QueueKind = 'all' | 'solo' | 'flex' | 'aram' | 'other';
type SubTab = 'resumen' | 'campeones' | 'maestrias' | 'pl';

const PAGE = 20;
const day = (t: number) => new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short' });
const isAram = (m: LcuMatchItem) => m.queueId === 450 || m.mode === 'ARAM' || m.mode === 'KIWI';
const kindOf = (m: LcuMatchItem): QueueKind => (m.queueId === 420 ? 'solo' : m.queueId === 440 ? 'flex' : isAram(m) ? 'aram' : 'other');

interface ChampTotals {
  games: number;
  wins: number;
  k: number;
  d: number;
  a: number;
  cs: number;
  damage: number;
  mins: number;
}

function totalsByChampion(matches: LcuMatchItem[]): [string, ChampTotals][] {
  const by = new Map<string, ChampTotals>();
  for (const m of matches.filter(isRealGame)) {
    if (!m.championKey) continue;
    const c = by.get(m.championKey) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0, cs: 0, damage: 0, mins: 0 };
    c.games++;
    if (m.win) c.wins++;
    c.k += m.k;
    c.d += m.d;
    c.a += m.a;
    c.cs += m.cs;
    c.damage += m.damage;
    c.mins += m.durationSec / 60;
    by.set(m.championKey, c);
  }
  return [...by.entries()].sort((x, y) => y[1].games - x[1].games);
}

/** Rangos de la temporada y, debajo, lo jugado en las demás colas según el historial guardado. */
function Queues({ matches, me }: { matches: LcuMatchItem[]; me: Pick<LcuMeProfile, 'solo' | 'flex'> }) {
  const others = useMemo(() => {
    const by = new Map<string, { games: number; wins: number }>();
    for (const m of matches) {
      if (!isRealGame(m) || m.queueId === 420 || m.queueId === 440) continue;
      const q = by.get(queueName(m)) ?? { games: 0, wins: 0 };
      by.set(queueName(m), { games: q.games + 1, wins: q.wins + (m.win ? 1 : 0) });
    }
    return [...by].sort((a, b) => b[1].games - a[1].games).slice(0, 4);
  }, [matches]);
  return (
    <Panel title="Rangos">
      <div className="ranks">
        <Rank label="Solo / Dúo" info={me.solo} />
        <Rank label="Flexible" info={me.flex} />
      </div>
      {others.length > 0 && (
        <ul className="queues" title="Según las partidas guardadas en este equipo">
          {others.map(([name, q]) => (
            <li key={name}>
              <span>{name}</span>
              <small>
                {q.wins}V {q.games - q.wins}D
              </small>
              <b className={q.games < 3 ? undefined : q.wins * 2 >= q.games ? 'up' : 'down'}>{pct(q.wins / q.games)}</b>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Gente con la que has coincidido en tu equipo, sacada de las partidas guardadas. */
function Mates({ riotId, region, champs }: { riotId: string; region: string; champs: ChampData | null }) {
  const read = () => recentMates(allDetails(), riotId, loadFriends(riotId));
  const [mates, setMates] = useState(read);
  useEffect(() => {
    // Los detalles se van guardando mientras se ve el historial.
    const sync = () => setMates(read());
    sync();
    const events = [MATCH_EVENT, HISTORY_EVENT];
    events.forEach((e) => window.addEventListener(e, sync));
    return () => events.forEach((e) => window.removeEventListener(e, sync));
  }, [riotId]);
  return (
    <Panel title="Jugaste recientemente con">
      {mates.length ? (
        <ul className="champ-list">
          {mates.map((m) => {
            const c = champs?.byKey[m.championKey];
            const [name, tag] = m.riotId.split('#');
            return (
              <li key={m.riotId}>
                <button type="button" onClick={() => openPlayer(m.riotId, region)} title={`Ver el perfil de ${m.riotId}`}>
                  {c && champs ? <img src={img.square(champs.version, c.id)} width={40} height={40} alt="" /> : <i />}
                  <span>
                    <strong>{name}</strong>
                    <small>{m.friend ? <em className="friend">Amigo</em> : `#${tag}`} · {plural(m.games, 'partida')}</small>
                  </span>
                  <em className={m.games < 3 ? undefined : m.wins * 2 >= m.games ? 'up' : 'down'}>
                    {m.wins}V {m.games - m.wins}D
                  </em>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">Aquí verás a quienes repiten equipo contigo cuando haya varias partidas guardadas.</p>
      )}
    </Panel>
  );
}

export function MyProfilePage({ section }: { section?: string }) {
  const app = useApp();
  const region = app.settings.region;
  const available = useBridgeValue((s) => s !== null);
  const { data: champs } = useChampions();
  const { profile, loading, error, online, refresh, forget, link } = useMyProfile(region);
  const history = useHistory(profile?.riotId);
  const [kind, setKind] = useState<QueueKind>('all');
  const [champKey, setChampKey] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [note, setNote] = useState<string | null>(null);
  const tab: SubTab = section === 'campeones' || section === 'maestrias' || section === 'pl' ? section : 'resumen';

  const all = history.matches.length ? history.matches : (profile?.matches ?? []);
  const inQueue = useMemo(() => (kind === 'all' ? all : all.filter((m) => kindOf(m) === kind)), [all, kind]);
  const filtered = useMemo(() => (champKey ? inQueue.filter((m) => m.championKey === champKey) : inQueue), [inQueue, champKey]);
  const champions = useMemo(() => totalsByChampion(inQueue), [inQueue]);
  const changes = useMemo(() => lpChanges(all, history.lp), [all, history.lp]);

  if (!profile) {
    if (!available) {
      return (
        <Empty title="Disponible en la app de escritorio">
          Abre VeyraLoL en el mismo PC donde juegas League of Legends para consultar tu perfil, rangos e historial automáticamente.
        </Empty>
      );
    }
    return (
      <>
        <header className="page-head">
          <div>
            <h1>Mi perfil</h1>
            <p className="muted">Rango, campeones e historial de tu cuenta.</p>
          </div>
        </header>
        <LinkAccount onLink={link} loading={loading} error={error} />
      </>
    );
  }

  const version = champs?.version ?? null;
  const name = profile.riotId.split('#')[0];
  const art = champs?.byKey[profile.mastery[0]?.championKey ?? champions[0]?.[0] ?? '']?.id;
  const inGroup = Boolean(profile.riotId && matchPlayer({ riotId: profile.riotId, team: 100 }, app.players));
  const lp = history.lp.slice(-40);
  const load = (m: LcuMatchItem) => loadMatchDetail(m, { riotId: profile.riotId, region, online });

  const pickKind = (next: QueueKind) => {
    setKind(next);
    setChampKey('');
    setShown(PAGE);
  };
  const pickChamp = (key: string) => {
    setChampKey((cur) => (cur === key ? '' : key));
    setShown(PAGE);
  };

  const confirmForget = async () => {
    const ok = await askConfirm(`Se borrarán de este equipo el perfil, el historial y los objetivos de ${profile.riotId}. Tu cuenta de LoL no cambia.`, { title: 'Olvidar esta cuenta', confirmLabel: 'Olvidar' });
    if (ok) forget();
  };

  const addMeToGroup = () => {
    const nick = name.trim().slice(0, 24) || 'Jugador';
    const main = profile.mastery[0] ? champs?.byKey[profile.mastery[0].championKey]?.id : undefined;
    savePlayer({
      username: nick,
      nickname: nick,
      riotId: profile.riotId,
      region,
      avatar: main ? { kind: 'champion', championId: main } : { kind: 'emblem', hue: 220 },
      favoriteChampions: profile.mastery.slice(0, 3).flatMap((m) => champs?.byKey[m.championKey]?.id ?? []),
      roles: [],
      skill: 5,
    });
    setNote('Tu cuenta se añadió a los jugadores del grupo.');
  };

  const filters = (
    <Segmented
      value={kind}
      onChange={pickKind}
      options={[
        { value: 'all', label: 'Todas' },
        { value: 'solo', label: 'Solo/Dúo' },
        { value: 'flex', label: 'Flexible' },
        { value: 'aram', label: 'ARAM' },
        { value: 'other', label: 'Otras' },
      ]}
    />
  );
  const tabs: { id: SubTab; label: string }[] = [
    { id: 'resumen', label: 'Resumen' },
    { id: 'campeones', label: 'Campeones' },
    { id: 'maestrias', label: 'Maestrías' },
    { id: 'pl', label: 'Puntos de liga' },
  ];

  return (
    <div className="home">
      {error && <div className="notice warn">{error}</div>}
      <AccountHero
        me={profile}
        champs={champs}
        art={art}
        meta={`${region} · ${online ? 'LoL abierto' : 'LoL cerrado'} · Actualizado ${fmtAgo(profile.savedAt).toLowerCase()}`}
        actions={
          <>
            {!inGroup && profile.riotId && <Btn onClick={addMeToGroup}>Añadirme al grupo</Btn>}
            {!online && (
              <Btn onClick={() => void confirmForget()} title="Borra de este equipo el perfil y el historial de esta cuenta">
                Olvidar cuenta
              </Btn>
            )}
            <Btn kind="primary" onClick={() => void refresh(true)} disabled={loading}>
              {loading ? 'Actualizando…' : 'Actualizar'}
            </Btn>
          </>
        }
      >
        <nav className="sub-tabs" aria-label="Partes del perfil">
          {tabs.map((t) => (
            <button key={t.id} type="button" className={cx(tab === t.id && 'on')} aria-current={tab === t.id ? 'page' : undefined} onClick={() => navigate(t.id === 'resumen' ? 'perfil' : `perfil/${t.id}`)}>
              {t.label}
            </button>
          ))}
        </nav>
      </AccountHero>
      {note && <div className="notice ok">{note}</div>}

      {tab === 'resumen' && (
        <div className="home-cols side-first">
          <div className="home-side">
            <Queues matches={all} me={profile} />
            <Panel
              title="Rendimiento por campeón"
              actions={
                <a href="#/perfil/campeones" className="more">
                  Ver todos
                </a>
              }
            >
              {champions.length ? (
                <ul className="champ-list">
                  {champions.slice(0, 7).map(([key, c]) => {
                    const ch = champs?.byKey[key];
                    return (
                      <li key={key}>
                        <button type="button" className={cx(champKey === key && 'on')} aria-pressed={champKey === key} onClick={() => pickChamp(key)} title={`Ver solo tus partidas con ${ch?.name ?? 'este campeón'}`}>
                          {ch && version ? <img src={img.square(version, ch.id)} width={40} height={40} alt="" /> : <i />}
                          <span>
                            <strong>{ch?.name ?? key}</strong>
                            <small>
                              {((c.k + c.a) / Math.max(1, c.d)).toFixed(1)} KDA · {(c.cs / c.mins).toFixed(1)} CS/min
                            </small>
                          </span>
                          <em className={c.games < 3 ? undefined : c.wins / c.games >= 0.5 ? 'up' : 'down'}>
                            {pct(c.wins / c.games)}
                            <small>{plural(c.games, 'partida')}</small>
                          </em>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted">Sin partidas con este filtro.</p>
              )}
            </Panel>
            <Mates riotId={profile.riotId} region={region} champs={champs} />
          </div>

          <section className="games-col">
            <header className="sec-head">
              <h2>{champKey ? `Partidas con ${champs?.byKey[champKey]?.name ?? 'este campeón'}` : 'Historial'}</h2>
              {champKey && (
                <Btn small onClick={() => pickChamp(champKey)}>
                  Quitar filtro
                </Btn>
              )}
              {filters}
            </header>
            <RecentBand matches={filtered} />
            {filtered.length ? (
              <>
                <MatchList matches={filtered.slice(0, shown)} champs={champs} load={load} region={region} lp={changes} byDay onSelectPlayer={(id) => openPlayer(id, region)} />
                {filtered.length > shown && <Btn onClick={() => setShown((n) => n + PAGE)}>Ver más ({filtered.length - shown})</Btn>}
              </>
            ) : (
              <p className="muted">{loading ? 'Buscando tus partidas…' : 'No hay partidas recientes con este filtro.'}</p>
            )}
          </section>
        </div>
      )}

      {tab === 'pl' && (
        <Panel title="Puntos de liga en Solo / Dúo">
          {lp.length > 1 ? (
            <>
              <div className="lp-chart">
                <TrendLine label="Evolución de los puntos de liga en Solo/Dúo" points={lp.map((p) => ({ value: ladderPoints(p), title: rankLabel(p), detail: day(p.at) }))} />
              </div>
              <ul className="lp-list">
                {all
                  .filter((m) => changes.has(m.id))
                  .slice(0, 12)
                  .map((m) => {
                    const c = champs?.byKey[m.championKey];
                    const n = changes.get(m.id)!;
                    return (
                      <li key={m.id}>
                        <ChampIcon id={c?.id} size={32} />
                        <span>{c?.name ?? 'Campeón'}</span>
                        <small>{fmtAgo(m.at)}</small>
                        <b className={n > 0 ? 'up' : 'down'}>{signed(n)} PL</b>
                      </li>
                    );
                  })}
              </ul>
            </>
          ) : (
            <p className="muted">VeyraLoL anota tus PL cada vez que cambian. Con dos lecturas empieza la gráfica.</p>
          )}
        </Panel>
      )}

      {tab === 'campeones' && (
        <Panel title="Rendimiento por campeón" actions={filters}>
          {!champions.length ? (
            <p className="muted">Sin partidas con este filtro.</p>
          ) : (
            <table className="table champs-table">
              <thead>
                <tr>
                  <th>Campeón</th>
                  <th>Victorias</th>
                  <th className="num">Partidas</th>
                  <th className="num">KDA</th>
                  <th className="num">CS/min</th>
                  <th className="num">Daño/min</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {champions.map(([key, c]) => {
                  const ch = champs?.byKey[key];
                  return (
                    <tr key={key}>
                      <td>
                        <span className="row gap center-y">
                          <ChampIcon id={ch?.id} size={40} /> <strong>{ch?.name ?? key}</strong>
                        </span>
                      </td>
                      <td>
                        <WinBar wins={c.wins} games={c.games} />
                      </td>
                      <td className="num">{c.games}</td>
                      <td className="num">{((c.k + c.a) / Math.max(1, c.d)).toFixed(1)}</td>
                      <td className="num">{(c.cs / c.mins).toFixed(1)}</td>
                      <td className="num">{Math.round(c.damage / c.mins).toLocaleString('es')}</td>
                      <td className="num">
                        {ch && (
                          <Btn small onClick={() => openBuild(ch.id)}>
                            Ver build
                          </Btn>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panel>
      )}

      {tab === 'maestrias' && (
        <Panel title="Tus mayores maestrías">
          {!profile.mastery.length && <p className="muted">Las maestrías solo se leen del cliente de LoL. Ábrelo una vez y quedarán guardadas.</p>}
          <ul className="mastery-grid">
            {profile.mastery.map((m) => {
              const ch = champs?.byKey[m.championKey];
              return (
                <li key={m.championKey}>
                  {ch && version ? <img src={img.square(version, ch.id)} width={64} height={64} alt="" loading="lazy" /> : <i />}
                  <span>
                    <strong>{ch?.name ?? m.championKey}</strong>
                    <small>Maestría {m.level}</small>
                    <small>{m.points.toLocaleString('es')} puntos</small>
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </div>
  );
}
