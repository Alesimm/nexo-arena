import { useMemo, useState } from 'react';
import { matchPlayer, useBridgeValue, type LcuMatchItem } from '../bridge/client';
import { loadMatchDetail } from '../bridge/matchDetail';
import { useHistory, useMyProfile } from '../bridge/profile';
import { fmtAgo } from '../core/matchFormat';
import { isRealGame } from '../core/progress';
import { ladderPoints, rankLabel } from '../core/ranks';
import { img, useChampions } from '../data/ddragon';
import { savePlayer, useApp } from '../store/store';
import { AccountHero, RecentBand } from '../ui/Account';
import { ChampIcon, WinBar } from '../ui/bits';
import { TrendLine } from '../ui/charts';
import { openBuild, openPlayer } from '../ui/jump';
import { askConfirm, Btn, cx, Empty, navigate, Panel, pct, plural, Segmented } from '../ui/kit';
import { LinkAccount } from '../ui/LinkAccount';
import { MatchList } from '../ui/MatchList';

type QueueKind = 'all' | 'solo' | 'flex' | 'aram' | 'other';
type SubTab = 'partidas' | 'campeones' | 'maestrias';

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
  const tab: SubTab = section === 'campeones' || section === 'maestrias' ? section : 'partidas';

  const all = history.matches.length ? history.matches : (profile?.matches ?? []);
  const inQueue = useMemo(() => (kind === 'all' ? all : all.filter((m) => kindOf(m) === kind)), [all, kind]);
  const filtered = useMemo(() => (champKey ? inQueue.filter((m) => m.championKey === champKey) : inQueue), [inQueue, champKey]);
  const champions = useMemo(() => totalsByChampion(inQueue), [inQueue]);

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
  const tabs: { id: SubTab; label: string; count: number }[] = [
    { id: 'partidas', label: 'Partidas', count: all.length },
    { id: 'campeones', label: 'Campeones', count: champions.length },
    { id: 'maestrias', label: 'Maestrías', count: profile.mastery.length },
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
      />
      {note && <div className="notice ok">{note}</div>}

      <div className="profile-bar">
        <nav className="profile-tabs" aria-label="Partes del perfil">
          {tabs.map((t) => (
            <button key={t.id} type="button" className={cx(tab === t.id && 'on')} aria-current={tab === t.id ? 'page' : undefined} onClick={() => navigate(t.id === 'partidas' ? 'perfil' : `perfil/${t.id}`)}>
              {t.label} <small>{t.count}</small>
            </button>
          ))}
        </nav>
        {tab !== 'maestrias' && filters}
      </div>

      {tab === 'partidas' && (
        <>
          <RecentBand matches={filtered} />
          <div className="home-cols">
            <Panel
              title={champKey ? `Partidas con ${champs?.byKey[champKey]?.name ?? 'este campeón'}` : 'Historial'}
              actions={
                champKey ? (
                  <Btn small kind="ghost" onClick={() => pickChamp(champKey)}>
                    Quitar filtro
                  </Btn>
                ) : (
                  <small className="muted">Pulsa una partida para ver a los diez jugadores</small>
                )
              }
            >
              {filtered.length ? (
                <>
                  <MatchList matches={filtered.slice(0, shown)} champs={champs} load={load} byDay onSelectPlayer={(id) => openPlayer(id, region)} />
                  {filtered.length > shown && (
                    <Btn onClick={() => setShown((n) => n + PAGE)}>Ver más ({filtered.length - shown})</Btn>
                  )}
                </>
              ) : (
                <p className="muted">{loading ? 'Buscando tus partidas…' : 'No hay partidas recientes con este filtro.'}</p>
              )}
            </Panel>

            <div className="home-side">
              <Panel title="Campeones">
                {champions.length ? (
                  <ul className="champ-list">
                    {champions.slice(0, 8).map(([key, c]) => {
                      const ch = champs?.byKey[key];
                      return (
                        <li key={key}>
                          <button type="button" className={cx(champKey === key && 'on')} aria-pressed={champKey === key} onClick={() => pickChamp(key)} title={`Ver solo tus partidas con ${ch?.name ?? 'este campeón'}`}>
                            {ch && version ? <img src={img.square(version, ch.id)} width={40} height={40} alt="" /> : <i />}
                            <span>
                              <strong>{ch?.name ?? key}</strong>
                              <small>
                                {plural(c.games, 'partida')} · {((c.k + c.a) / Math.max(1, c.d)).toFixed(1)} KDA
                              </small>
                            </span>
                            <em className={c.games < 3 ? undefined : c.wins / c.games >= 0.5 ? 'up' : 'down'}>{pct(c.wins / c.games)}</em>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted">Sin partidas con este filtro.</p>
                )}
              </Panel>
              {lp.length > 1 && (
                <Panel title="Puntos de liga">
                  <TrendLine label="Evolución de los puntos de liga en Solo/Dúo" points={lp.map((p) => ({ value: ladderPoints(p), title: rankLabel(p), detail: day(p.at) }))} />
                </Panel>
              )}
            </div>
          </div>
        </>
      )}

      {tab === 'campeones' && (
        <Panel title="Rendimiento por campeón">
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
