import { useEffect, useMemo, useState } from 'react';
import { fetchLcuMe, matchPlayer, useBridge, type LcuMatchItem, type LcuMeProfile, type RiotRankInfo } from '../bridge/client';
import { img, useChampions } from '../data/ddragon';
import { SPELL_BY_KEY } from '../data/meta';
import { savePlayer, useApp } from '../store/store';
import { ChampIcon, WinBar } from '../ui/bits';
import { Btn, cx, Empty, navigate, Panel, pct, Segmented } from '../ui/kit';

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

const TIER_COLOR: Record<string, string> = {
  IRON: '#9ca3af',
  BRONZE: '#cd7f32',
  SILVER: '#cbd5e1',
  GOLD: '#f59e0b',
  PLATINUM: '#38bdf8',
  EMERALD: '#10b981',
  DIAMOND: '#60a5fa',
  MASTER: '#c084fc',
  GRANDMASTER: '#f87171',
  CHALLENGER: '#fde047',
};

const QUEUE_NAME: Record<number, string> = {
  400: 'Normal reclutamiento',
  420: 'Solo / Dúo',
  430: 'Selección a ciegas',
  440: 'Flexible',
  450: 'ARAM',
  480: 'Partida rápida',
  490: 'Partida rápida',
  1700: 'Arena',
  0: 'Personalizada',
};

function fmtAgo(at: number): string {
  const diff = Math.max(0, Date.now() - at);
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `Hace ${Math.max(1, mins)} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Hace ${hrs} h`;
  return `Hace ${Math.floor(hrs / 24)} d`;
}

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function matchBadges(m: LcuMatchItem): { label: string; tone: 'gold' | 'good' | 'info' }[] {
  const out: { label: string; tone: 'gold' | 'good' | 'info' }[] = [];
  const mins = Math.max(1, m.durationSec / 60);
  const kda = (m.k + m.a) / Math.max(1, m.d);
  const dpm = m.damage / mins;
  const gpm = m.gold / mins;
  if (m.win && kda >= 5) out.push({ label: '🏆 MVP', tone: 'gold' });
  if (m.multiKill && m.multiKill >= 5) out.push({ label: '⚡ Pentakill', tone: 'gold' });
  else if (m.multiKill === 4) out.push({ label: '⚡ Cuádruple', tone: 'gold' });
  else if (m.multiKill === 3) out.push({ label: '⚡ Triple', tone: 'info' });
  if (m.firstBlood) out.push({ label: '🩸 Primera Sangre', tone: 'gold' });
  if (dpm >= 1100) out.push({ label: '💥 Daño masivo', tone: 'good' });
  if (gpm >= 520) out.push({ label: '💰 Rico en oro', tone: 'gold' });
  if (m.spree && m.spree >= 6) out.push({ label: `🔥 Racha ×${m.spree}`, tone: 'good' });
  if (m.a >= 18) out.push({ label: '🤝 Gran soporte', tone: 'info' });
  return out.slice(0, 4);
}

function TierEmblem({ tier }: { tier?: string | null }) {
  const color = (tier && TIER_COLOR[tier]) || '#64748b';
  return (
    <span className="tier-crest" style={{ '--crest': color } as React.CSSProperties} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
        <path d="M12 2 20 6v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z" fill="currentColor" opacity=".22" stroke="currentColor" strokeWidth="1.8" />
        <path d="M12 6.5 16 11l-4 5.5L8 11l4-4.5z" fill="currentColor" />
      </svg>
    </span>
  );
}

function RankRow({ title, info }: { title: string; info: RiotRankInfo | null }) {
  const color = info?.tier ? TIER_COLOR[info.tier] ?? '#cbd5e1' : 'var(--muted)';
  const apex = info && ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(info.tier);
  const label = info ? `${TIER_ES[info.tier] ?? info.tier}${apex ? '' : ` ${info.rank}`} · ${info.lp} PL` : 'Sin clasificar';
  const games = info ? info.wins + info.losses : 0;
  return (
    <div className="bp-rank-row">
      <TierEmblem tier={info?.tier} />
      <div className="bp-rank-info">
        <div className="row between center-y">
          <span>{title}</span>
          <strong style={{ color }}>{label}</strong>
        </div>
        {info ? (
          <>
            <WinBar wins={info.wins} games={games} />
            <small className="muted">
              {info.wins}V – {info.losses}D{info.hotStreak ? ' · 🔥 En racha' : ''}
            </small>
          </>
        ) : (
          <small className="muted">Sin partidas clasificatorias</small>
        )}
      </div>
    </div>
  );
}

type FilterMode = 'all' | 'ranked' | 'aram' | 'other';
type SubTab = 'overview' | 'champions' | 'mastery';

export function MyProfilePage() {
  const app = useApp();
  const bridge = useBridge();
  const { data: champs } = useChampions();
  const [profile, setProfile] = useState<LcuMeProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [linkedMsg, setLinkedMsg] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    fetchLcuMe()
      .then(setProfile)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (bridge?.lcu.connected) load();
  }, [bridge?.lcu.connected]);

  const filtered = useMemo(() => {
    if (!profile) return [];
    return profile.matches.filter((m) => {
      if (filter === 'ranked') return m.queueId === 420 || m.queueId === 440;
      if (filter === 'aram') return m.queueId === 450 || m.mode === 'ARAM';
      if (filter === 'other') return m.queueId !== 420 && m.queueId !== 440 && m.queueId !== 450 && m.mode !== 'ARAM';
      return true;
    });
  }, [profile, filter]);

  const summary = useMemo(() => {
    const list = filtered;
    if (!list.length) return null;
    const wins = list.filter((m) => m.win).length;
    const k = list.reduce((s, m) => s + m.k, 0);
    const d = list.reduce((s, m) => s + m.d, 0);
    const a = list.reduce((s, m) => s + m.a, 0);
    const byChamp = new Map<string, { games: number; wins: number; k: number; d: number; a: number }>();
    for (const m of list) {
      if (!m.championKey) continue;
      const c = byChamp.get(m.championKey) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0 };
      c.games++;
      if (m.win) c.wins++;
      c.k += m.k;
      c.d += m.d;
      c.a += m.a;
      byChamp.set(m.championKey, c);
    }
    const topChamps = [...byChamp.entries()].sort((x, y) => y[1].games - x[1].games);
    return { games: list.length, wins, losses: list.length - wins, wr: wins / list.length, kda: (k + a) / Math.max(1, d), topChamps };
  }, [filtered]);

  if (!bridge) {
    return (
      <Empty title="Disponible en la app de escritorio">
        Abre Nexo Arena en el mismo PC donde juegas League of Legends para ver tu perfil, rango e historial automáticamente sin clave de API.
      </Empty>
    );
  }

  if (!profile) {
    return (
      <>
        {error && <div className="notice warn">{error}</div>}
        <Empty
          title={bridge.lcu.connected ? 'Cargando tu cuenta de LoL…' : 'Abre el cliente de League of Legends'}
          action={
            bridge.lcu.connected ? (
              <Btn kind="primary" onClick={load} disabled={loading}>
                {loading ? 'Cargando…' : 'Cargar mi perfil'}
              </Btn>
            ) : undefined
          }
        >
          Al tener League of Legends abierto, Nexo Arena lee tu rango, maestrías e historial directamente desde el cliente sin pedir clave de API.
        </Empty>
      </>
    );
  }

  const version = champs?.version ?? null;
  const [gameName, tagLine] = (profile.riotId || 'Invocador').split('#');
  const alreadyInGroup = Boolean(profile.riotId && matchPlayer({ riotId: profile.riotId, team: 100 }, app.players));

  const addMeToGroup = () => {
    const name = gameName.trim().slice(0, 24) || 'Jugador';
    const topChampId = profile.mastery[0] ? champs?.byKey[profile.mastery[0].championKey]?.id : undefined;
    savePlayer({
      username: name,
      nickname: name,
      riotId: profile.riotId,
      region: app.settings.region,
      avatar: topChampId ? { kind: 'champion', championId: topChampId } : { kind: 'emblem', hue: 220 },
      favoriteChampions: profile.mastery.slice(0, 3).map((m) => champs?.byKey[m.championKey]?.id).filter((x): x is string => Boolean(x)),
      roles: [],
      skill: 5,
    });
    setLinkedMsg('Tu cuenta se añadió a la lista de Jugadores del grupo.');
  };

  return (
    <div className="bp-page">
      <header className="bp-header">
        <div className="row gap center-y">
          <div className="bp-avatar">
            {profile.profileIconId != null && version ? (
              <img src={img.profileIcon(version, profile.profileIconId)} width={68} height={68} alt="" />
            ) : (
              <div className="bp-avatar-empty" />
            )}
            {profile.level != null && <b>{profile.level}</b>}
          </div>
          <div>
            <h1 className="bp-name">
              {gameName}
              {tagLine && <span>#{tagLine}</span>}
            </h1>
            <small className="muted">Conectado vía cliente de LoL (sin clave de API)</small>
          </div>
        </div>
        <div className="row gap-s wrap">
          {!alreadyInGroup && profile.riotId && (
            <Btn small onClick={addMeToGroup}>
              Añadirme al grupo
            </Btn>
          )}
          <Btn small kind="primary" onClick={load} disabled={loading}>
            {loading ? 'Actualizando…' : 'Actualizar'}
          </Btn>
        </div>
      </header>

      <div className="bp-tabs">
        <button type="button" className={cx(subTab === 'overview' && 'on')} onClick={() => setSubTab('overview')}>
          Resumen
        </button>
        <button type="button" className={cx(subTab === 'champions' && 'on')} onClick={() => setSubTab('champions')}>
          Campeones ({summary?.topChamps.length ?? 0})
        </button>
        <button type="button" className={cx(subTab === 'mastery' && 'on')} onClick={() => setSubTab('mastery')}>
          Maestrías ({profile.mastery.length})
        </button>
      </div>

      {linkedMsg && <div className="notice ok">{linkedMsg}</div>}

      {subTab === 'overview' && (
        <div className="bp-layout">
          <aside className="bp-side">
            <div className="bp-card">
              <div className="blitz-sec-label">Rangos actuales</div>
              <RankRow title="Solo / Dúo" info={profile.solo} />
              <RankRow title="Flexible" info={profile.flex} />
            </div>

            <div className="bp-card">
              <div className="blitz-sec-label">Campeones recientes</div>
              {!summary?.topChamps.length ? (
                <p className="muted">Sin partidas en este filtro.</p>
              ) : (
                <div className="bp-champ-list">
                  {summary.topChamps.slice(0, 6).map(([key, c]) => {
                    const ch = champs?.byKey[key];
                    const wr = Math.round((c.wins / c.games) * 100);
                    return (
                      <div key={key} className="bp-champ-row">
                        <ChampIcon id={ch?.id} size={30} />
                        <span className="bp-champ-name">
                          <strong>{ch?.name ?? key}</strong>
                          <small className="muted">{c.games} partidas</small>
                        </span>
                        <span className="bp-champ-stat">
                          <b className={wr >= 50 ? 'up' : 'down'}>{wr}%</b>
                          <small className="muted">{((c.k + c.a) / Math.max(1, c.d)).toFixed(1)} KDA</small>
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          <section className="bp-feed">
            <div className="bp-session-bar">
              <div className="row gap center-y wrap">
                <span className="muted">Sesión reciente:</span>
                {summary ? (
                  <>
                    <strong>
                      {summary.wins}V {summary.losses}D ({pct(summary.wr)})
                    </strong>
                    <span className="muted">· {summary.kda.toFixed(1)} KDA</span>
                  </>
                ) : (
                  <span className="muted">Sin partidas</span>
                )}
              </div>
              <div className="row gap-s center-y wrap">
                {summary?.topChamps.slice(0, 5).map(([key, c]) => {
                  const ch = champs?.byKey[key];
                  return (
                    <span key={key} className="bp-mini-champ" title={`${ch?.name ?? key}: ${c.wins}V ${c.games - c.wins}D`}>
                      <ChampIcon id={ch?.id} size={26} />
                      <em>
                        {c.wins}V {c.games - c.wins}D
                      </em>
                    </span>
                  );
                })}
                <Segmented
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: 'all', label: 'Todas' },
                    { value: 'ranked', label: 'Ranked' },
                    { value: 'aram', label: 'ARAM' },
                    { value: 'other', label: 'Otras' },
                  ]}
                />
              </div>
            </div>

            {filtered.length === 0 ? (
              <Panel>
                <p className="muted">No hay partidas recientes en este filtro.</p>
              </Panel>
            ) : (
              <div className="bp-matches">
                {filtered.map((m) => {
                  const ch = champs?.byKey[m.championKey];
                  const mins = Math.max(1, m.durationSec / 60);
                  const kda = (m.k + m.a) / Math.max(1, m.d);
                  const dpm = Math.round(m.damage / mins);
                  const gpm = Math.round(m.gold / mins);
                  const badges = matchBadges(m);
                  const spells = (m.spells ?? []).map((id) => SPELL_BY_KEY[id]).filter(Boolean);
                  return (
                    <article key={m.id} className={cx('bp-match', m.win ? 'win' : 'loss')}>
                      <div className="bp-match-top">
                        <div className="bp-match-champ">
                          {ch && version ? <img src={img.square(version, ch.id)} width={50} height={50} alt={ch.name} /> : <i />}
                        </div>
                        <div className="bp-match-main">
                          <div className="bp-match-head">
                            <strong className={m.win ? 'v-win' : 'v-loss'}>{m.win ? 'Victoria' : 'Derrota'}</strong>
                            <span>· {QUEUE_NAME[m.queueId] ?? m.mode}</span>
                            <span>· {fmtDur(m.durationSec)}</span>
                            <span>· {fmtAgo(m.at)}</span>
                          </div>
                          <div className="bp-match-metrics">
                            <div>
                              <strong className={kda >= 3 ? 'v-win' : undefined}>{kda.toFixed(1)} KDA</strong>
                              <small>
                                {m.k} / {m.d} / {m.a}
                              </small>
                            </div>
                            <div>
                              <strong>{dpm.toLocaleString('es')} DPM</strong>
                              <small>{m.damage.toLocaleString('es')} daño</small>
                            </div>
                            <div>
                              <strong>{gpm.toLocaleString('es')} GPM</strong>
                              <small>
                                {m.cs} CS ({(m.cs / mins).toFixed(1)}/m)
                              </small>
                            </div>
                          </div>
                        </div>

                        <div className="bp-match-gear">
                          {spells.length > 0 && version && (
                            <div className="bp-spells">
                              {spells.slice(0, 2).map((sp) => (
                                <img key={sp.id} src={img.spell(version, sp.id)} width={22} height={22} alt={sp.name} title={sp.name} />
                              ))}
                            </div>
                          )}
                          <div className="bp-items-grid">
                            {Array.from({ length: 6 }, (_, i) => {
                              const id = m.items[i];
                              return id && version ? (
                                <img key={`${id}-${i}`} src={img.item(version, id)} width={24} height={24} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
                              ) : (
                                <i key={`empty-${i}`} />
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {badges.length > 0 && (
                        <div className="bp-badges">
                          {badges.map((b) => (
                            <span key={b.label} className={cx('bp-badge', b.tone)}>
                              {b.label}
                            </span>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'champions' && (
        <Panel title="Rendimiento por campeón (últimas 20 partidas)">
          {!summary?.topChamps.length ? (
            <p className="muted">Sin datos de campeones recientes.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Campeón</th>
                  <th className="num">Partidas</th>
                  <th className="num">KDA</th>
                  <th>Victorias</th>
                </tr>
              </thead>
              <tbody>
                {summary.topChamps.map(([key, c]) => {
                  const ch = champs?.byKey[key];
                  return (
                    <tr key={key}>
                      <td>
                        <span className="row gap-s center-y">
                          <ChampIcon id={ch?.id} size={28} /> {ch?.name ?? key}
                        </span>
                      </td>
                      <td className="num">{c.games}</td>
                      <td className="num">{((c.k + c.a) / Math.max(1, c.d)).toFixed(2)}</td>
                      <td>
                        <WinBar wins={c.wins} games={c.games} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panel>
      )}

      {subTab === 'mastery' && (
        <Panel title="Tus mayores maestrías">
          <div className="bp-mastery-grid">
            {profile.mastery.map((m) => {
              const ch = champs?.byKey[m.championKey];
              return (
                <div
                  key={m.championKey}
                  className="bp-mastery-card"
                  style={ch ? { backgroundImage: `linear-gradient(180deg, rgba(14,15,20,.6), rgba(14,15,20,.95)), url(${img.splash(ch.id)})` } : undefined}
                >
                  <ChampIcon id={ch?.id} size={42} />
                  <strong>{ch?.name ?? m.championKey}</strong>
                  <span className="scout-tag good">Maestría {m.level}</span>
                  <small className="muted">{m.points.toLocaleString('es')} puntos</small>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {bridge.live && (
        <div className="bp-live-float">
          <div>
            <strong>Partida en curso</strong>
            <small className="muted">Vuelve al marcador en vivo para ver equipos, skins y builds.</small>
          </div>
          <Btn kind="primary" small onClick={() => navigate('vivo')}>
            Volver a la partida
          </Btn>
        </div>
      )}
    </div>
  );
}
