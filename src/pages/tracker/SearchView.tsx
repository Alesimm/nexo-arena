import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  fetchTrackerMatchDetail,
  fetchTrackerSummoner,
  fetchTrackerTrending,
  type TrackerMatchItem,
  type TrackerSummonerData,
  type TrackerTrendingPlayer,
} from '../../bridge/client';
import { completeRiotId } from '../../core/riotId';
import { REGIONS } from '../../core/types';
import { buildLcuTrackerSummary } from '../../core/tracker';
import { img, type ChampData } from '../../data/ddragon';
import { Btn, cx, Empty, Panel, pct, Segmented } from '../../ui/kit';
import { MatchList } from '../../ui/MatchList';
import { fmtAgo } from '../../core/matchFormat';
import { TIER_COLOR } from '../../core/ranks';
import { type RecentEntry, loadRecent, saveRecent, formatTier, TrackerChart, RankCard } from './shared';

export function SearchTrackerView({
  champs,
  defaultRiotId,
  myRegion,
  defaultRegion,
  pendingSearch,
  onClearPending,
}: {
  champs: ChampData | null;
  defaultRiotId?: string | null;
  /** Región de mi cuenta: no cambia aunque se esté mirando a un jugador de otra. */
  myRegion: string;
  defaultRegion: string;
  pendingSearch?: { riotId: string; region: string } | null;
  onClearPending?: () => void;
}) {
  const [recent, setRecent] = useState<RecentEntry[]>(() => loadRecent());
  // El buscador siempre arranca vacío para escribir una nueva consulta de inmediato.
  const [query, setQuery] = useState<string>('');
  const [region, setRegion] = useState<string>(() => recent[0]?.region ?? defaultRegion);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<TrackerSummonerData | null>(null);
  const [queueFilter, setQueueFilter] = useState<'all' | '420' | '440' | '450' | '400'>('all');
  const [champFilter, setChampFilter] = useState<string>('ALL');
  const [trendRegion, setTrendRegion] = useState<string>(() => defaultRegion);
  const [trending, setTrending] = useState<TrackerTrendingPlayer[]>([]);
  const [loadingTrend, setLoadingTrend] = useState(false);
  const searchReqIdRef = useRef(0);

  useEffect(() => {
    if (data) return;
    let alive = true;
    setLoadingTrend(true);
    fetchTrackerTrending(trendRegion)
      .then((list) => {
        if (alive) setTrending(list);
      })
      .finally(() => {
        if (alive) setLoadingTrend(false);
      });
    return () => {
      alive = false;
    };
  }, [trendRegion, data]);

  const runSearch = useCallback(
    async (rawId: string, reg: string, refresh = false) => {
      const wanted = completeRiotId(rawId, reg);
      if (!wanted) {
        setError('Escribe el nombre del jugador, por ejemplo Nombre#LAS.');
        return;
      }
      const reqId = ++searchReqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchTrackerSummoner(wanted.riotId, reg, refresh);
        if (reqId !== searchReqIdRef.current) return;
        setData(res);
        setQuery('');
        setRegion(res.region);
        setQueueFilter('all');
        setChampFilter('ALL');
        setRecent((prev) => {
          const next = [
            { riotId: res.riotId, region: res.region, at: Date.now() },
            ...prev.filter((e) => !(e.riotId.toLowerCase() === res.riotId.toLowerCase() && e.region === res.region)),
          ].slice(0, 8);
          saveRecent(next);
          return next;
        });
      } catch (e) {
        if (reqId !== searchReqIdRef.current) return;
        const message = (e as Error).message || 'No se pudo consultar este jugador.';
        setError(wanted.guessed && message.startsWith('No se encontró') ? `${message} Si su etiqueta no es la habitual de la región, escríbela completa: Nombre#TAG.` : message);
      } finally {
        if (reqId === searchReqIdRef.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!pendingSearch?.riotId) return;
    setRegion(pendingSearch.region || defaultRegion);
    // Si no aparece, lo escrito sigue en la casilla para corregirlo.
    setQuery(pendingSearch.riotId);
    void runSearch(pendingSearch.riotId, pendingSearch.region || defaultRegion, false);
    onClearPending?.();
  }, [pendingSearch, defaultRegion, runSearch, onClearPending]);

  const clearAllRecent = () => {
    setRecent([]);
    saveRecent([]);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query, region, false);
  };

  const removeRecent = (entry: RecentEntry) => {
    setRecent((prev) => {
      const next = prev.filter((x) => !(x.riotId === entry.riotId && x.region === entry.region));
      saveRecent(next);
      return next;
    });
  };

  const resolveChamp = useCallback(
    (keyOrId: string) => {
      if (!champs || !keyOrId) return undefined;
      return champs.byKey[keyOrId] ?? champs.list.find((c) => c.id.toLowerCase() === keyOrId.toLowerCase());
    },
    [champs],
  );

  const champOptions = useMemo(() => {
    const keys = new Set<string>();
    for (const m of data?.matches ?? []) {
      if (m.championKey) keys.add(m.championKey);
    }
    return Array.from(keys)
      .map((k) => ({ key: k, name: resolveChamp(k)?.name ?? k }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [data, resolveChamp]);

  const filteredMatches = useMemo(() => {
    const list = data?.matches ?? [];
    return list.filter((m) => {
      if (champFilter !== 'ALL' && m.championKey !== champFilter) return false;
      if (queueFilter === 'all') return true;
      if (queueFilter === '400') {
        return m.queueId === 400 || m.queueId === 430 || m.queueId === 480 || m.queueId === 490;
      }
      return m.queueId === Number(queueFilter);
    });
  }, [data, queueFilter, champFilter]);

  const summary = useMemo(() => {
    if (!filteredMatches.length) return null;
    return buildLcuTrackerSummary(filteredMatches, { mode: 'all', range: 'all' });
  }, [filteredMatches]);

  const avgCsMin = useMemo(() => {
    if (!filteredMatches.length) return 0;
    const total = filteredMatches.reduce((acc, m) => acc + m.cs / Math.max(1, m.durationSec / 60), 0);
    return total / filteredMatches.length;
  }, [filteredMatches]);

  const queueCounts = useMemo(() => {
    const list = data?.matches ?? [];
    const c = { all: list.length, '420': 0, '440': 0, '450': 0, '400': 0 };
    for (const m of list) {
      if (m.queueId === 420) c['420']++;
      else if (m.queueId === 440) c['440']++;
      else if (m.queueId === 450) c['450']++;
      else if (m.queueId === 400 || m.queueId === 430 || m.queueId === 480 || m.queueId === 490) c['400']++;
    }
    return c;
  }, [data]);

  const version = champs?.version ?? null;

  const profileTags = useMemo(() => {
    if (!data) return [];
    const tags: { label: string; tone: 'good' | 'info' | 'warn' }[] = [];
    const q = data.solo ?? data.flex;
    if (q?.hotStreak) tags.push({ label: 'En racha', tone: 'good' });
    if (q && q.wins + q.losses >= 10 && q.winrate >= 0.56) tags.push({ label: 'Gana más de lo normal', tone: 'good' });
    if (data.topChamps[0] && data.totalSeasonGames >= 12 && data.topChamps[0].play / data.totalSeasonGames >= 0.35) {
      const ch = resolveChamp(data.topChamps[0].championKey);
      tags.push({ label: `Especialista ${ch?.name ?? data.topChamps[0].championKey}`, tone: 'info' });
    }
    if (data.totalSeasonGames >= 120) tags.push({ label: 'Veterano de temporada', tone: 'info' });
    return tags;
  }, [data, resolveChamp]);

  return (
    <div className="trk-search-page">
      <form className="trk-search-card" onSubmit={onSubmit}>
        <div className="trk-search-row">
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
              aria-label="Riot ID del jugador"
              autoComplete="off"
              spellCheck={false}
            />
            {query && (
              <button type="button" className="trk-clear-btn" onClick={() => setQuery('')} aria-label="Limpiar búsqueda">
                ×
              </button>
            )}
          </div>
          <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Región" className="trk-region-sel">
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <Btn kind="primary" type="submit" disabled={loading}>
            {loading ? 'Buscando…' : 'Buscar'}
          </Btn>
        </div>

        {(recent.length > 0 || defaultRiotId) && data && (
          <div className="trk-recent-bar">
            <button type="button" className="trk-recent-chip" onClick={() => { setData(null); setError(null); }}>
              <span>← Inicio del Tracker</span>
            </button>
            {defaultRiotId && (
              <button
                type="button"
                className="trk-recent-chip mine"
                onClick={() => void runSearch(defaultRiotId, myRegion, false)}
                disabled={loading}
              >
                <span>Mi cuenta: {defaultRiotId}</span>
              </button>
            )}
            {recent.slice(0, 5).map((entry) => (
              <span key={`${entry.region}:${entry.riotId}`} className="trk-recent-chip">
                <button
                  type="button"
                  onClick={() => {
                    setRegion(entry.region);
                    void runSearch(entry.riotId, entry.region, false);
                  }}
                >
                  <strong>{entry.riotId}</strong>
                  <small>{entry.region}</small>
                </button>
                <button
                  type="button"
                  className="trk-recent-x"
                  onClick={() => removeRecent(entry)}
                  aria-label={`Quitar ${entry.riotId}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </form>

      {error && (
        <div className="trk-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Cerrar aviso">
            ×
          </button>
        </div>
      )}

      {loading && !data && (
        <div className="trk-loading">
          <span className="spin" aria-hidden="true" />
          <div>
            <strong>Buscando perfil y últimas partidas…</strong>
            <small className="muted block">Consultando clasificatorias, campeones de temporada e historial reciente.</small>
          </div>
        </div>
      )}

      {!loading && !data && !error && (
        <div className="trk-hub">
          {(recent.length > 0 || defaultRiotId) && (
            <Panel
              title="Búsquedas recientes"
              actions={
                recent.length > 0 ? (
                  <Btn small kind="ghost" onClick={clearAllRecent}>
                    Limpiar historial
                  </Btn>
                ) : undefined
              }
            >
              <div className="trk-recent-grid">
                {defaultRiotId && (
                  <button
                    type="button"
                    className="trk-recent-card mine"
                    onClick={() => void runSearch(defaultRiotId, myRegion, false)}
                  >
                    <span className="trk-recent-ava mine">{defaultRiotId.slice(0, 2).toUpperCase()}</span>
                    <div className="trk-recent-meta">
                      <strong className="trk-ellipsis">{defaultRiotId}</strong>
                      <small>Mi cuenta local · {myRegion}</small>
                    </div>
                    <span className="trk-mc-cta">Abrir →</span>
                  </button>
                )}
                {recent.map((entry) => (
                  <div key={`${entry.region}:${entry.riotId}`} className="trk-recent-card">
                    <button
                      type="button"
                      className="trk-recent-open"
                      onClick={() => {
                        setRegion(entry.region);
                        void runSearch(entry.riotId, entry.region, false);
                      }}
                    >
                      <span className="trk-recent-ava">{entry.riotId.slice(0, 2).toUpperCase()}</span>
                      <div className="trk-recent-meta">
                        <strong className="trk-ellipsis">{entry.riotId}</strong>
                        <small className="muted">
                          {entry.region}
                          {entry.at ? ` · ${fmtAgo(entry.at)}` : ''}
                        </small>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="trk-recent-del"
                      onClick={() => removeRecent(entry)}
                      aria-label={`Quitar ${entry.riotId}`}
                      title="Quitar del historial"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </Panel>
          )}

          <Panel
            title="Jugadores destacados y más buscados"
            actions={
              <div className="trk-trend-regions" role="tablist" aria-label="Región de destacados">
                {['LAS', 'LAN', 'BR', 'NA', 'EUW', 'KR'].map((reg) => (
                  <button
                    key={reg}
                    type="button"
                    role="tab"
                    aria-selected={trendRegion === reg}
                    className={cx(trendRegion === reg && 'on')}
                    onClick={() => setTrendRegion(reg)}
                  >
                    {reg}
                  </button>
                ))}
              </div>
            }
          >
            {loadingTrend ? (
              <div className="trk-loading compact">
                <span className="spin" aria-hidden="true" />
                <small className="muted">Cargando top jugadores de {trendRegion}…</small>
              </div>
            ) : trending.length === 0 ? (
              <p className="muted">No se pudieron cargar los jugadores destacados de {trendRegion} ahora mismo.</p>
            ) : (
              <div className="trk-trend-grid">
                {trending.map((tp) => {
                  const tierLbl = formatTier(tp.tier, tp.division);
                  const wrPct = Math.round(tp.winrate * 100);
                  return (
                    <button
                      key={`${tp.region}:${tp.riotId}`}
                      type="button"
                      className="trk-trend-card"
                      onClick={() => {
                        setRegion(tp.region);
                        void runSearch(tp.riotId, tp.region, false);
                      }}
                    >
                      <div className="trk-trend-top">
                        <div className="row gap-s center-y" style={{ minWidth: 0 }}>
                          {tp.profileImageUrl ? (
                            <img src={tp.profileImageUrl} width={38} height={38} alt="" className="trk-avatar" style={{ borderRadius: 10 }} loading="lazy" />
                          ) : (
                            <span className="trk-champ-fallback" style={{ width: 38, height: 38, borderRadius: 10 }}>{tp.riotId.slice(0, 2).toUpperCase()}</span>
                          )}
                          <div style={{ minWidth: 0, textAlign: 'left' }}>
                            <strong className="trk-ellipsis">{tp.riotId}</strong>
                            <small className="muted block">
                              {tp.region} · Main {tp.champion}
                            </small>
                          </div>
                        </div>
                        <img src={img.rankCrest(tp.tier)} width={30} height={30} alt={tierLbl} loading="lazy" />
                      </div>
                      <div className="row between center-y">
                        <span style={{ fontSize: 12.5 }}>
                          <strong style={{ color: TIER_COLOR[tp.tier] ?? 'var(--text)' }}>{tierLbl}</strong>
                          <small className="muted"> · {tp.lp} PL</small>
                        </span>
                        <span className={cx('trk-wr', wrPct >= 52 ? 'good' : wrPct <= 47 ? 'bad' : '')}>
                          {wrPct}% de victorias
                        </span>
                      </div>
                      <div className="row between center-y">
                        <small className="muted">{tp.wins}V – {tp.losses}D</small>
                        {tp.hotStreak ? <span className="trk-streak-pill">En racha</span> : <span className="trk-mc-cta">Ver perfil →</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {data && (
        <>
          <section className={cx('trk-profile-card', loading && 'is-loading')}>
            <div className="trk-profile-top">
              <div className="trk-avatar-wrap">
                {data.profileImageUrl ? (
                  <img src={data.profileImageUrl} width={68} height={68} alt={data.riotId} className="trk-avatar" />
                ) : (
                  <span className="trk-avatar-fallback">{data.riotId.slice(0, 2).toUpperCase()}</span>
                )}
                {data.level != null && <span className="trk-lvl-badge">{data.level}</span>}
              </div>
              <div className="trk-profile-id">
                <div className="row center-y gap-s wrap">
                  <h2>{data.riotId}</h2>
                  <span className="chip">{data.region}</span>
                  {loading && (
                    <span className="chip" role="status">
                      Actualizando…
                    </span>
                  )}
                  {data.totalSeasonGames > 0 && <span className="chip">{data.totalSeasonGames} partidas en temporada</span>}
                  {profileTags.map((t) => (
                    <span key={t.label} className={cx('scout-tag', t.tone)}>
                      {t.label}
                    </span>
                  ))}
                </div>
                <small className="muted">
                  Actualizado {(fmtAgo(data.fetchedAt) || 'ahora mismo').toLowerCase()} · {data.matches.length} partidas cargadas
                </small>
              </div>
              <Btn onClick={() => void runSearch(data.riotId, data.region, true)} disabled={loading}>
                {loading ? 'Actualizando…' : 'Actualizar'}
              </Btn>
            </div>

            <div className="trk-ranks-grid">
              <RankCard title="Clasificatoria Solo / Dúo" info={data.solo} />
              <RankCard title="Clasificatoria Flexible" info={data.flex} />
            </div>
          </section>

          <div className="trk-layout">
            <aside className="trk-side">
              <Panel title="Resumen reciente">
                {!summary || summary.games === 0 ? (
                  <p className="muted">No hay partidas en este filtro.</p>
                ) : (
                  <div className="trk-kpi-stack">
                    <div className="trk-kpi-grid">
                      <div>
                        <small className="muted">Récord</small>
                        <strong>
                          {summary.wins}V · {summary.losses}D
                        </strong>
                      </div>
                      <div>
                        <small className="muted">Victorias</small>
                        <strong className={summary.winrate >= 0.5 ? 'trk-wr good' : 'trk-wr bad'}>{pct(summary.winrate)}</strong>
                      </div>
                      <div>
                        <small className="muted">KDA medio</small>
                        <strong>{summary.avgKda ?? '—'}</strong>
                      </div>
                      <div>
                        <small className="muted">CS / min</small>
                        <strong>{avgCsMin.toFixed(1)}</strong>
                      </div>
                    </div>
                    {summary.form.length > 0 && (
                      <div className="trk-form" aria-label="Últimos resultados">
                        {summary.form.map((won, i) => (
                          <i key={i} className={won ? 'win' : 'loss'} title={won ? 'Victoria' : 'Derrota'}>
                            {won ? 'V' : 'D'}
                          </i>
                        ))}
                      </div>
                    )}
                    <TrackerChart points={summary.curve} isElo={false} compact />
                  </div>
                )}
              </Panel>

              <Panel title="Campeones de temporada">
                {data.topChamps.length === 0 ? (
                  <p className="muted">Sin datos de campeones en esta temporada.</p>
                ) : (
                  <div className="trk-list">
                    {data.topChamps.slice(0, 8).map((c) => {
                      const ch = resolveChamp(c.championKey);
                      return (
                        <div key={c.championKey} className="trk-row">
                          <div className="row gap-s center-y" style={{ minWidth: 0 }}>
                            {version && ch ? (
                              <img src={img.square(version, ch.id)} width={30} height={30} alt={ch.name} className="trk-champ-img" />
                            ) : (
                              <span className="trk-champ-fallback">{c.championKey.slice(0, 2)}</span>
                            )}
                            <div style={{ minWidth: 0 }}>
                              <strong className="trk-ellipsis">{ch?.name ?? c.championKey}</strong>
                              <small className="muted block">
                                {c.play} partidas · {c.win}V-{Math.max(0, c.play - c.win)}D
                              </small>
                            </div>
                          </div>
                          <div className="trk-bar-col compact">
                            <span className={cx('trk-wr', c.winRate >= 0.55 ? 'good' : c.winRate <= 0.45 ? 'bad' : '')}>
                              {Math.round(c.winRate * 100)}%
                            </span>
                            <div className="trk-bar">
                              <i style={{ width: `${Math.round(c.winRate * 100)}%` }} className={c.winRate >= 0.5 ? 'good' : 'bad'} />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Panel>
            </aside>

            <section className="trk-main">
              <div className="trk-queue-bar">
                <Segmented
                  value={queueFilter}
                  onChange={(v) => setQueueFilter(v as 'all' | '420' | '440' | '450' | '400')}
                  options={[
                    { value: 'all', label: `Todas (${queueCounts.all})` },
                    { value: '420', label: `Solo/Dúo (${queueCounts['420']})` },
                    { value: '440', label: `Flexible (${queueCounts['440']})` },
                    { value: '450', label: `ARAM (${queueCounts['450']})` },
                    { value: '400', label: `Normal (${queueCounts['400']})` },
                  ]}
                />
                {champOptions.length > 1 && (
                  <select value={champFilter} onChange={(e) => setChampFilter(e.target.value)} aria-label="Filtrar por campeón" className="trk-champ-filter">
                    <option value="ALL">Todos los campeones</option>
                    {champOptions.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {filteredMatches.length === 0 ? (
                <Empty title="Sin partidas en esta cola">
                  {data.matches.length === 0
                    ? 'Este jugador no tiene partidas recientes públicas.'
                    : 'Prueba cambiar el filtro de cola para ver otras partidas.'}
                </Empty>
              ) : (
                  <MatchList<TrackerMatchItem>
                    key={data.riotId}
                    region={data.region}
                    matches={filteredMatches}
                    champs={champs}
                    byDay
                    focusLabel="Jugador"
                    load={(m) => fetchTrackerMatchDetail(m.id, (m as TrackerMatchItem).createdAt, data.region, data.riotId)}
                    onSelectPlayer={(rid) => {
                      // Se queda en esta misma página: sin esto, la partida compartida se reabriría en el perfil del otro.
                      window.history.replaceState(null, '');
                      window.scrollTo(0, 0);
                      void runSearch(rid, data.region, false);
                    }}
                    extra={(m) => formatTier(m.avgTier, m.avgRank) || null}
                  />
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
