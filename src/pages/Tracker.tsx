import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  fetchTrackerMatchDetail,
  fetchTrackerSummoner,
  fetchTrackerTrending,
  scoutRiotAccounts,
  useBridgeValue,
  type RiotAccountScout,
  type RiotRankInfo,
  type TrackerMatchItem,
  type TrackerSummonerData,
  type TrackerTrendingPlayer,
} from '../bridge/client';
import { useMyProfile } from '../bridge/profile';
import { REGIONS, ROLE_LABEL, ROLES } from '../core/types';
import {
  buildGroupTrackerSummary,
  buildLcuTrackerSummary,
  type TrackerEloPoint,
  type TrackerModeFilter,
  type TrackerRangeFilter,
} from '../core/tracker';
import { img, useChampions, type ChampData } from '../data/ddragon';
import { SPELL_BY_KEY } from '../data/meta';
import { useApp } from '../store/store';
import { playerName, WinBar } from '../ui/bits';
import { Btn, cx, Empty, navigate, Panel, pct, Segmented, Stat } from '../ui/kit';
import { MatchDetailModal } from '../ui/MatchDetailModal';

const RECENT_KEY = 'veyralol/tracker-recent-v1';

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

const QUEUE_LABEL: Record<number, string> = {
  400: 'Normal',
  420: 'Solo / Dúo',
  430: 'Normal a ciegas',
  440: 'Flexible',
  450: 'ARAM',
  480: 'Rápida',
  490: 'Rápida',
  900: 'URF',
  1700: 'Arena',
  0: 'Personalizada',
};

interface RecentEntry {
  riotId: string;
  region: string;
  at?: number;
}

function loadRecent(): RecentEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? (JSON.parse(raw) as RecentEntry[]) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x) => x && typeof x.riotId === 'string' && typeof x.region === 'string').slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function saveRecent(list: RecentEntry[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    /* ignore */
  }
}

function fmtAgo(at: number): string {
  if (!at) return '';
  const diff = Math.max(0, Date.now() - at);
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `Hace ${Math.max(1, mins)} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Hace ${hrs} h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `Hace ${days} d`;
  return new Date(at).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatTier(tier?: string | null, rank?: string | null): string {
  if (!tier) return '';
  const up = tier.toUpperCase();
  const base = TIER_ES[up] ?? tier;
  if (['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(up)) return base;
  return rank ? `${base} ${rank}` : base;
}

function TrackerChart({ points, isElo, compact = false }: { points: TrackerEloPoint[]; isElo: boolean; compact?: boolean }) {
  if (points.length < 2) {
    return (
      <div className={cx('trk-chart-empty', compact && 'compact')}>
        <span className="muted">Se necesitan al menos 2 partidas para dibujar la curva.</span>
      </div>
    );
  }
  const W = compact ? 360 : 720;
  const H = compact ? 120 : 190;
  const padX = compact ? 16 : 28;
  const padY = compact ? 14 : 20;
  const values = points.map((p) => p.rating);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(isElo ? 20 : 2, maxVal - minVal);
  const lo = minVal - span * 0.12;
  const hi = maxVal + span * 0.12;

  const toX = (i: number) => padX + (i / Math.max(1, points.length - 1)) * (W - padX * 2);
  const toY = (v: number) => padY + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - padY * 2);

  const coords = points.map((p, i) => ({ x: toX(i), y: toY(p.rating), p }));
  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${H - padY} L${coords[0].x.toFixed(1)},${H - padY} Z`;
  const baseline = isElo ? 1000 : 0;
  const showBase = baseline >= lo && baseline <= hi;
  const baseY = toY(baseline);

  return (
    <div className="trk-chart-wrap">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="trk-chart"
        role="img"
        aria-label={isElo ? 'Evolución de Elo interno' : 'Balance neto de victorias y derrotas'}
      >
        <defs>
          <linearGradient id="trkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {showBase && (
          <line x1={padX} y1={baseY} x2={W - padX} y2={baseY} stroke="rgba(255,255,255,0.16)" strokeDasharray="4 4" strokeWidth="1" />
        )}
        <path d={areaD} fill="url(#trkGrad)" />
        <path d={lineD} fill="none" stroke="var(--accent)" strokeWidth={compact ? '2' : '2.4'} strokeLinecap="round" strokeLinejoin="round" />
        {coords.map((c) => (
          <circle
            key={c.p.idx}
            cx={c.x}
            cy={c.y}
            r={compact ? 2.6 : points.length <= 24 ? 3.6 : 2.2}
            fill={c.p.won ? '#34d399' : '#f87171'}
            stroke="#0d0e11"
            strokeWidth="1.2"
          >
            <title>
              {`${c.p.label} · ${c.p.won ? 'Victoria' : 'Derrota'} · ${isElo ? `${c.p.rating} pts (${c.p.delta >= 0 ? '+' : ''}${c.p.delta})` : `${c.p.rating >= 0 ? '+' : ''}${c.p.rating}`}`}
            </title>
          </circle>
        ))}
      </svg>
      <div className="trk-chart-legend">
        <span>Mín: {isElo ? `${Math.round(minVal)} pts` : `${minVal >= 0 ? '+' : ''}${minVal}`}</span>
        <span>Máx: {isElo ? `${Math.round(maxVal)} pts` : `${maxVal >= 0 ? '+' : ''}${maxVal}`}</span>
        <span>Última: {points[points.length - 1].label}</span>
      </div>
    </div>
  );
}

function RankCard({ title, info }: { title: string; info: RiotRankInfo | null }) {
  const color = info?.tier ? TIER_COLOR[info.tier.toUpperCase()] ?? '#cbd5e1' : 'var(--muted)';
  const apex = info && ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(info.tier.toUpperCase());
  const label = info ? `${TIER_ES[info.tier.toUpperCase()] ?? info.tier}${apex ? '' : ` ${info.rank}`}` : 'Sin clasificar';
  const games = info ? info.wins + info.losses : 0;

  return (
    <div className="trk-rank-card">
      <span className="tier-crest trk-rank-crest" style={{ '--crest': color } as React.CSSProperties}>
        <img src={img.rankCrest(info?.tier)} width={40} height={40} alt={label} />
      </span>
      <div className="trk-rank-body">
        <div className="row between center-y gap-s">
          <span className="trk-rank-queue">{title}</span>
          {info?.hotStreak && <span className="trk-streak-pill">En racha</span>}
        </div>
        <div className="row center-y gap-s wrap">
          <strong className="trk-rank-tier" style={{ color }}>
            {label}
          </strong>
          {info && <span className="trk-rank-lp">{info.lp} PL</span>}
        </div>
        {info ? (
          <>
            <WinBar wins={info.wins} games={games} />
            <small className="muted">
              {info.wins}V – {info.losses}D · {Math.round(info.winrate * 100)}% WR
            </small>
          </>
        ) : (
          <small className="muted">Sin partidas esta temporada</small>
        )}
      </div>
    </div>
  );
}

function extractRiotIds(raw: string): string[] {
  const cleaned = raw
    .replace(/\b(se unió a la sala|joined the lobby|abandonó la sala|left the lobby|entró a la sala)\b/gi, '\n')
    .replace(/:/g, '\n');
  const rx = /([^\s,#\n\r][^#\n\r]{1,24}#[A-Za-z0-9]{2,6})/g;
  const seen = new Set<string>();
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = rx.exec(cleaned)) !== null && out.length < 10) {
    const rid = m[1].trim().replace(/\s+/g, ' ');
    const key = rid.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(rid);
    }
  }
  return out;
}

function MultiSearchView({
  champs,
  defaultRegion,
  onOpenPlayer,
}: {
  champs: ChampData | null;
  defaultRegion: string;
  onOpenPlayer: (riotId: string, region: string) => void;
}) {
  const roomIds = useBridgeValue((s) => [...(s?.lobby?.players ?? []), ...(s?.champSelect?.myTeam ?? [])].map((p) => p.riotId ?? '').join('\n'));
  const [text, setText] = useState('');
  const [region, setRegion] = useState(defaultRegion);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queried, setQueried] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, RiotAccountScout>>({});
  const version = champs?.version ?? null;

  const lobbyIds = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    const push = (rid?: string | null) => {
      if (!rid || !rid.includes('#')) return;
      const k = rid.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        ids.push(rid);
      }
    };
    roomIds.split('\n').forEach(push);
    return ids.slice(0, 10);
  }, [roomIds]);

  const runMulti = async (ids: string[]) => {
    if (!ids.length) {
      setError('Pega al menos un Riot ID con formato Nombre#TAG (ej. Jugador1#LAS).');
      return;
    }
    setLoading(true);
    setError(null);
    setQueried(ids);
    try {
      const res = await scoutRiotAccounts(
        ids.map((riotId) => ({ riotId })),
        region,
      );
      setResults(res.results);
      if (res.warning) setError(res.warning);
    } catch (e) {
      setError((e as Error).message || 'No se pudo analizar la sala.');
    } finally {
      setLoading(false);
    }
  };

  const resolveChamp = (keyOrId: string) => {
    if (!champs || !keyOrId) return undefined;
    return champs.byKey[keyOrId] ?? champs.list.find((c) => c.id.toLowerCase() === keyOrId.toLowerCase());
  };

  return (
    <div className="trk-search-page">
      <div className="trk-search-card">
        <textarea
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Pega aquí el chat de sala o una lista de jugadores:\nJugador1#LAS se unió a la sala\nJugador2#LAS se unió a la sala\n...'}
          aria-label="Lista de jugadores o chat de sala"
        />
        <div className="row gap-s wrap between center-y">
          <div className="row gap-s wrap center-y">
            <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Región" className="trk-region-sel" style={{ width: 100 }}>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <Btn kind="primary" disabled={loading} onClick={() => void runMulti(extractRiotIds(text))}>
              {loading ? 'Analizando sala…' : 'Analizar sala'}
            </Btn>
            {lobbyIds.length > 0 && (
              <Btn
                disabled={loading}
                onClick={() => {
                  setText(lobbyIds.join('\n'));
                  void runMulti(lobbyIds);
                }}
              >
                Usar mi sala actual de LoL ({lobbyIds.length})
              </Btn>
            )}
          </div>
          {text && (
            <Btn small kind="ghost" onClick={() => { setText(''); setQueried([]); setResults({}); setError(null); }}>
              Limpiar
            </Btn>
          )}
        </div>
      </div>

      {error && (
        <div className="trk-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Cerrar aviso">×</button>
        </div>
      )}

      {loading && (
        <div className="trk-loading">
          <span className="spin" aria-hidden="true" />
          <div>
            <strong>Analizando {queried.length} jugadores…</strong>
            <small className="muted block">Consultando clasificatorias, rachas y campeones más jugados.</small>
          </div>
        </div>
      )}

      {!loading && queried.length === 0 && (
        <Empty title="Multibúsqueda de sala (hasta 10 jugadores)">
          <p className="muted">
            Copia y pega los mensajes de «se unió a la sala» del cliente de LoL o escribe varios Riot IDs para comparar sus rangos, winrates y campeones principales lado a lado.
          </p>
        </Empty>
      )}

      {!loading && queried.length > 0 && (
        <div className="trk-multi-grid">
          {queried.map((rid) => {
            const sc = results[rid.toLowerCase()];
            const q = sc?.solo ?? sc?.flex;
            const wr = q && q.wins + q.losses > 0 ? Math.round(q.winrate * 100) : null;
            const tierLbl = q ? formatTier(q.tier, q.rank) : 'Sin rango';
            const top = sc?.topChamps?.slice(0, 3) ?? [];
            const tags: { label: string; tone: 'good' | 'warn' | 'info' }[] = [];
            if (q?.hotStreak) tags.push({ label: 'En racha', tone: 'good' });
            if (wr != null && wr >= 56) tags.push({ label: 'WR alto', tone: 'good' });
            else if (wr != null && wr <= 44) tags.push({ label: 'WR bajo', tone: 'warn' });
            if (top[0] && sc?.totalSeasonGames && top[0].play / sc.totalSeasonGames >= 0.4) {
              const ch = resolveChamp(top[0].championKey);
              tags.push({ label: `OTP ${ch?.name ?? top[0].championKey}`, tone: 'info' });
            }
            if (!q) tags.push({ label: 'Sin clasificar', tone: 'info' });

            return (
              <article key={rid} className="trk-multi-card">
                <div className="row between center-y gap-s">
                  <div className="row gap-s center-y" style={{ minWidth: 0 }}>
                    {sc?.profileImageUrl ? (
                      <img src={sc.profileImageUrl} width={38} height={38} alt="" className="trk-avatar" style={{ borderRadius: 10 }} />
                    ) : (
                      <span className="trk-champ-fallback" style={{ width: 38, height: 38, borderRadius: 10 }}>{rid.slice(0, 2).toUpperCase()}</span>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <strong className="trk-ellipsis">{sc?.riotId ?? rid}</strong>
                      <small className="muted block">{sc?.level != null ? `Nivel ${sc.level} · ${region}` : region}</small>
                    </div>
                  </div>
                  <img src={img.rankCrest(q?.tier)} width={32} height={32} alt={tierLbl} />
                </div>

                <div className="row between center-y">
                  <div>
                    <strong style={{ color: q?.tier ? TIER_COLOR[q.tier.toUpperCase()] ?? 'var(--text)' : 'var(--muted)' }}>{tierLbl}</strong>
                    {q && <small className="muted"> · {q.lp} PL</small>}
                  </div>
                  {q && (
                    <small className={cx('trk-wr', wr != null && wr >= 50 ? 'good' : 'bad')}>
                      {wr}% ({q.wins}V-{q.losses}D)
                    </small>
                  )}
                </div>

                {tags.length > 0 && (
                  <div className="row gap-s wrap">
                    {tags.map((t) => (
                      <span key={t.label} className={cx('scout-tag', t.tone)}>
                        {t.label}
                      </span>
                    ))}
                  </div>
                )}

                {top.length > 0 && (
                  <div className="trk-multi-champs">
                    {top.map((c) => {
                      const ch = resolveChamp(c.championKey);
                      return (
                        <span key={c.championKey} className="trk-multi-champ" title={`${ch?.name ?? c.championKey}: ${c.play} partidas (${Math.round(c.winRate * 100)}% WR)`}>
                          {version && ch ? (
                            <img src={img.square(version, ch.id)} width={24} height={24} alt={ch.name} />
                          ) : (
                            <i />
                          )}
                          <small>{Math.round(c.winRate * 100)}%</small>
                        </span>
                      );
                    })}
                  </div>
                )}

                <Btn small kind="ghost" onClick={() => onOpenPlayer(sc?.riotId ?? rid, region)}>
                  Ver historial →
                </Btn>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SearchTrackerView({
  champs,
  defaultRiotId,
  defaultRegion,
  pendingSearch,
  onClearPending,
}: {
  champs: ChampData | null;
  defaultRiotId?: string | null;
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
  const [selectedMatch, setSelectedMatch] = useState<TrackerMatchItem | null>(null);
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
      const cleaned = rawId.trim();
      if (!cleaned.includes('#')) {
        setError('Escribe el Riot ID completo con formato Nombre#TAG (ej. Jugador#LAS).');
        return;
      }
      const reqId = ++searchReqIdRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchTrackerSummoner(cleaned, reg, refresh);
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
        setError((e as Error).message || 'No se pudo consultar este jugador.');
      } finally {
        if (reqId === searchReqIdRef.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!pendingSearch?.riotId) return;
    setRegion(pendingSearch.region || defaultRegion);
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
    if (q && q.wins + q.losses >= 10 && q.winrate >= 0.56) tags.push({ label: 'Winrate alto', tone: 'good' });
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
                onClick={() => void runSearch(defaultRiotId, region, false)}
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
                    onClick={() => void runSearch(defaultRiotId, defaultRegion, false)}
                  >
                    <span className="trk-recent-ava mine">{defaultRiotId.slice(0, 2).toUpperCase()}</span>
                    <div className="trk-recent-meta">
                      <strong className="trk-ellipsis">{defaultRiotId}</strong>
                      <small>Mi cuenta local · {defaultRegion}</small>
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
                          {wrPct}% WR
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
                <div className="trk-match-list">
                  {filteredMatches.map((m) => {
                    const ch = resolveChamp(m.championKey);
                    const kdaRatio = (m.k + m.a) / Math.max(1, m.d);
                    const csPerMin = m.cs / Math.max(1, m.durationSec / 60);
                    const spells = (m.spells ?? []).map((id) => SPELL_BY_KEY[id]).filter(Boolean);
                    const mainItems = Array.from({ length: 6 }, (_, i) => m.items[i] ?? 0);
                    const trinket = m.items[6] ?? 0;
                    const avgLbl = formatTier(m.avgTier, m.avgRank);
                    const qLabel = QUEUE_LABEL[m.queueId] ?? (m.mode === 'ARAM' ? 'ARAM' : 'Grieta');
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={cx('trk-match-card', m.win ? 'win' : 'loss')}
                        onClick={() => setSelectedMatch(m)}
                      >
                        <div className="trk-mc-meta">
                          <span className={cx('trk-mc-res', m.win ? 'win' : 'loss')}>{m.win ? 'Victoria' : 'Derrota'}</span>
                          <strong className="trk-mc-queue">{qLabel}</strong>
                          <small className="muted">{fmtAgo(m.at)}</small>
                          <small className="muted">{fmtDur(m.durationSec)}</small>
                        </div>

                        <div className="trk-mc-champ">
                          <div className="trk-mc-icon-wrap">
                            {version && ch ? (
                              <img src={img.square(version, ch.id)} width={44} height={44} alt={ch.name} className="trk-mc-icon" />
                            ) : (
                              <span className="trk-mc-icon fallback">{m.championKey.slice(0, 2)}</span>
                            )}
                            {m.level != null && <span className="trk-mc-lvl">{m.level}</span>}
                          </div>
                          {version && spells.length > 0 && (
                            <div className="trk-mc-spells">
                              {spells.slice(0, 2).map((sp) => (
                                <img key={sp.id} src={img.spell(version, sp.id)} width={20} height={20} alt={sp.name} title={sp.name} />
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="trk-mc-kda">
                          <div className="trk-mc-kda-nums">
                            <span>{m.k}</span>
                            <em>/</em>
                            <span className="trk-deaths">{m.d}</span>
                            <em>/</em>
                            <span>{m.a}</span>
                          </div>
                          <small className={cx('muted', kdaRatio >= 4 && 'trk-wr good')}>
                            {m.d === 0 ? 'Perfecto' : `${kdaRatio.toFixed(2)} KDA`}
                          </small>
                          <small className="muted">
                            {m.cs} CS ({csPerMin.toFixed(1)}/m)
                          </small>
                        </div>

                        <div className="trk-mc-items">
                          <div className="trk-mc-item-grid">
                            {mainItems.map((id, i) =>
                              id > 0 && version ? (
                                <img key={`${m.id}-i-${i}`} src={img.item(version, id)} width={24} height={24} alt="" loading="lazy" />
                              ) : (
                                <i key={`${m.id}-e-${i}`} className="trk-mc-slot" />
                              ),
                            )}
                          </div>
                          {trinket > 0 && version && (
                            <img src={img.item(version, trinket)} width={22} height={22} alt="" className="trk-mc-trinket" loading="lazy" />
                          )}
                        </div>

                        <div className="trk-mc-badges">
                          {avgLbl && <span className="trk-tier-pill">{avgLbl}</span>}
                          {m.opScore != null && (
                            <span className={cx('trk-op-pill', m.opScoreRank === 1 && 'mvp')}>
                              {m.opScoreRank === 1 ? 'MVP ' : ''}
                              {m.opScore.toFixed(1)}
                            </span>
                          )}
                          <span className="trk-mc-cta">Detalle →</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {selectedMatch && data && (
        <MatchDetailModal
          match={selectedMatch}
          queueLabel={QUEUE_LABEL[selectedMatch.queueId] ?? (selectedMatch.mode === 'ARAM' ? 'ARAM' : 'Grieta')}
          champs={champs}
          focusLabel="Jugador"
          onClose={() => setSelectedMatch(null)}
          loadDetail={() => fetchTrackerMatchDetail(selectedMatch.id, selectedMatch.createdAt, data.region, data.riotId)}
          onSelectPlayer={(rid) => {
            setSelectedMatch(null);
            void runSearch(rid, data.region, false);
          }}
        />
      )}
    </div>
  );
}

export function TrackerPage() {
  const app = useApp();
  const { data: champs } = useChampions();
  const { profile: cachedProfile } = useMyProfile(app.settings.region);
  const hasGroupGames = app.games.length > 0 && app.players.length > 0;
  const hasLcuMatches = Boolean(cachedProfile?.matches?.length);

  const [source, setSource] = useState<'search' | 'multi' | 'lcu' | 'group'>('search');
  const [pendingSearch, setPendingSearch] = useState<{ riotId: string; region: string } | null>(null);
  const [playerId, setPlayerId] = useState<string>(() => app.players[0]?.id ?? '');
  const [mode, setMode] = useState<TrackerModeFilter>('all');
  const [role, setRole] = useState<string>('ALL');
  const [range, setRange] = useState<TrackerRangeFilter>('all');

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('veyralol/pending-search');
      if (!raw) return;
      sessionStorage.removeItem('veyralol/pending-search');
      const parsed = JSON.parse(raw) as { riotId?: string; region?: string; multi?: boolean };
      if (parsed.multi) {
        setSource('multi');
      } else if (parsed.riotId) {
        setSource('search');
        setPendingSearch({ riotId: parsed.riotId, region: parsed.region || app.settings.region || 'LAS' });
      }
    } catch {
      /* ignore */
    }
  }, [app.settings.region]);

  const activePlayerId = app.players.some((p) => p.id === playerId) ? playerId : app.players[0]?.id ?? '';
  const activePlayer = app.players.find((p) => p.id === activePlayerId);
  const defaultRegion = activePlayer?.region || app.settings.region || 'LAS';

  const summary = useMemo(() => {
    if (source === 'lcu' && cachedProfile?.matches?.length) {
      return buildLcuTrackerSummary(cachedProfile.matches, { mode, range });
    }
    if (source === 'group' && activePlayerId) {
      return buildGroupTrackerSummary(app.games, app.players, activePlayerId, { mode, role, range });
    }
    return null;
  }, [source, cachedProfile, activePlayerId, app.games, app.players, mode, role, range]);

  const resolveChamp = (keyOrId: string) => {
    if (!champs || !keyOrId) return undefined;
    return champs.list.find((c) => c.id === keyOrId || c.key === keyOrId);
  };

  const isElo = source === 'group';
  const streakTxt = !summary || summary.streak === 0 ? '—' : summary.streak > 0 ? `+${summary.streak} V` : `${summary.streak} D`;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Tracker</h1>
          <p className="muted">
            {source === 'search'
              ? 'Buscador de jugadores en vivo: rangos, campeones e historial completo de partidas.'
              : source === 'multi'
                ? 'Analiza hasta 10 jugadores de tu sala al mismo tiempo.'
                : source === 'lcu' && cachedProfile
                  ? `Cuenta local sincronizada: ${cachedProfile.riotId} · se actualiza también con LoL cerrado`
                  : activePlayer
                    ? `Rendimiento local de ${playerName(activePlayer)} · sin servidores ni APIs pagas`
                    : 'Seguimiento de jugadores, partidas y evolución de Elo.'}
          </p>
        </div>
        <div className="row gap-s wrap center-y">
          <Segmented
            value={source}
            onChange={(v) => setSource(v as 'search' | 'multi' | 'lcu' | 'group')}
            options={[
              { value: 'search', label: 'Buscar jugador' },
              { value: 'multi', label: 'Multibúsqueda' },
              { value: 'lcu', label: 'Mi cuenta LoL' },
              { value: 'group', label: 'Grupo' },
            ]}
          />
          {source === 'group' && app.players.length > 1 && (
            <select value={activePlayerId} onChange={(e) => setPlayerId(e.target.value)} aria-label="Jugador">
              {app.players.map((p) => (
                <option key={p.id} value={p.id}>
                  {playerName(p)}
                </option>
              ))}
            </select>
          )}
        </div>
      </header>

      {source === 'search' ? (
        <SearchTrackerView
          champs={champs}
          defaultRiotId={cachedProfile?.riotId ?? null}
          defaultRegion={defaultRegion}
          pendingSearch={pendingSearch}
          onClearPending={() => setPendingSearch(null)}
        />
      ) : source === 'multi' ? (
        <MultiSearchView
          champs={champs}
          defaultRegion={defaultRegion}
          onOpenPlayer={(riotId, reg) => {
            setSource('search');
            setPendingSearch({ riotId, region: reg });
          }}
        />
      ) : (source === 'group' && !hasGroupGames) || (source === 'lcu' && !hasLcuMatches) ? (
        <Empty title={source === 'group' ? 'Aún no hay partidas del grupo' : 'Sin cuenta local sincronizada'}>
          <p className="muted">
            {source === 'group'
              ? 'Registra una partida del grupo para seguir la evolución de Elo interno.'
              : 'Abre tu perfil con League of Legends abierto para sincronizar tu historial local.'}
          </p>
          <div className="row gap wrap" style={{ justifyContent: 'center' }}>
            <Btn kind="primary" onClick={() => navigate(source === 'group' ? 'partida' : 'perfil')}>
              {source === 'group' ? 'Registrar partida' : 'Ir a Mi perfil'}
            </Btn>
            <Btn onClick={() => setSource('search')}>Buscar jugador</Btn>
          </div>
        </Empty>
      ) : (
        <>
          <div className="trk-filters">
            <Segmented
              value={mode}
              onChange={(v) => setMode(v as TrackerModeFilter)}
              options={[
                { value: 'all', label: 'Todos' },
                { value: 'grieta', label: 'Grieta' },
                { value: 'aram', label: 'ARAM' },
                { value: 'custom', label: 'Personalizado' },
              ]}
            />
            <Segmented
              value={range}
              onChange={(v) => setRange(v as TrackerRangeFilter)}
              options={[
                { value: '7d', label: '7 días' },
                { value: '30d', label: '30 días' },
                { value: 'all', label: 'Todo' },
              ]}
            />
            {source === 'group' && (
              <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Rol">
                <option value="ALL">Todos los roles</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            )}
          </div>

          {!summary || summary.games === 0 ? (
            <Empty title="Sin partidas con este filtro">Prueba cambiar el modo, el rol o el rango de fechas.</Empty>
          ) : (
            <>
              <div className="stat-row">
                <Stat label="Partidas" value={summary.games} sub={`${summary.wins}V · ${summary.losses}D`} />
                <Stat label="Victorias" value={pct(summary.winrate)} sub={summary.form.length ? `Últimas ${summary.form.length}` : undefined} />
                <Stat label="KDA medio" value={summary.avgKda ?? '—'} sub={isElo ? `${summary.mvps} MVP` : 'Promedio del filtro'} />
                <Stat label="Racha actual" value={streakTxt} sub={`Mejor racha: ${summary.bestStreak}V`} />
                <Stat
                  label={isElo ? 'Elo actual' : 'Balance neto'}
                  value={isElo ? `${summary.currentRating ?? 1000}` : `${summary.ratingDeltaPeriod >= 0 ? '+' : ''}${summary.ratingDeltaPeriod}`}
                  sub={isElo ? `${summary.ratingDeltaPeriod >= 0 ? '+' : ''}${summary.ratingDeltaPeriod} pts en el filtro` : 'Victorias menos derrotas'}
                />
              </div>

              {summary.session && (
                <div className="trk-session">
                  <div className="row gap-s center-y wrap">
                    <strong>Sesión ({summary.session.label})</strong>
                    <span className="chip">{summary.session.games} partidas</span>
                    <span className="chip">
                      {summary.session.wins}V · {summary.session.losses}D
                    </span>
                    {isElo && (
                      <span className={cx('chip', summary.session.delta >= 0 ? 'good' : 'bad')}>
                        {summary.session.delta >= 0 ? '+' : ''}
                        {summary.session.delta} pts
                      </span>
                    )}
                  </div>
                  <div className="trk-form" aria-label="Últimos resultados">
                    {summary.form.map((won, i) => (
                      <i key={i} className={won ? 'win' : 'loss'} title={won ? 'Victoria' : 'Derrota'}>
                        {won ? 'V' : 'D'}
                      </i>
                    ))}
                  </div>
                </div>
              )}

              <Panel title={isElo ? 'Evolución de Elo interno' : 'Balance acumulado de victorias / derrotas'}>
                <TrackerChart points={summary.curve} isElo={isElo} />
              </Panel>

              <div className="grid-2">
                <Panel title="Top campeones">
                  {summary.byChampion.length === 0 ? (
                    <p className="muted">Sin datos de campeones en este filtro.</p>
                  ) : (
                    <div className="trk-list">
                      {summary.byChampion.map((c) => {
                        const ch = resolveChamp(c.key);
                        return (
                          <div key={c.key} className="trk-row">
                            <div className="row gap-s center-y">
                              {champs && ch ? (
                                <img src={img.square(champs.version, ch.id)} width={28} height={28} alt="" className="trk-champ-img" />
                              ) : (
                                <span className="trk-champ-fallback">{c.key.slice(0, 2)}</span>
                              )}
                              <div>
                                <strong>{ch?.name ?? c.key}</strong>
                                <small className="muted block">
                                  {c.games} partidas · {c.kda} KDA
                                </small>
                              </div>
                            </div>
                            <div className="trk-bar-col">
                              <span className={cx('trk-wr', c.winrate >= 0.55 ? 'good' : c.winrate <= 0.45 ? 'bad' : '')}>{pct(c.winrate)}</span>
                              <div className="trk-bar">
                                <i style={{ width: `${Math.round(c.winrate * 100)}%` }} className={c.winrate >= 0.5 ? 'good' : 'bad'} />
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Panel>

                <Panel title="Por modo y rol">
                  <div className="trk-list">
                    {summary.byMode.map((m) => (
                      <div key={m.key} className="trk-row">
                        <div>
                          <strong>{m.label}</strong>
                          <small className="muted block">
                            {m.wins}V · {m.games - m.wins}D
                          </small>
                        </div>
                        <div className="trk-bar-col">
                          <span className={cx('trk-wr', m.winrate >= 0.5 ? 'good' : 'bad')}>{pct(m.winrate)}</span>
                          <div className="trk-bar">
                            <i style={{ width: `${Math.round(m.winrate * 100)}%` }} className={m.winrate >= 0.5 ? 'good' : 'bad'} />
                          </div>
                        </div>
                      </div>
                    ))}
                    {summary.byRole.length > 0 && <hr className="trk-sep" />}
                    {summary.byRole.map((r) => (
                      <div key={r.key} className="trk-row">
                        <div>
                          <strong>{ROLE_LABEL[r.key] ?? r.label}</strong>
                          <small className="muted block">
                            {r.wins}V · {r.games - r.wins}D
                          </small>
                        </div>
                        <div className="trk-bar-col">
                          <span className={cx('trk-wr', r.winrate >= 0.5 ? 'good' : 'bad')}>{pct(r.winrate)}</span>
                          <div className="trk-bar">
                            <i style={{ width: `${Math.round(r.winrate * 100)}%` }} className={r.winrate >= 0.5 ? 'good' : 'bad'} />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Panel>
              </div>

              <Panel title="Últimas partidas">
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Resultado</th>
                        <th>Campeón</th>
                        <th>Modo</th>
                        <th className="num">K / D / A</th>
                        {isElo && <th className="num">Δ Elo</th>}
                        <th className="num">Fecha</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.recent.map((m) => {
                        const ch = resolveChamp(m.championKey);
                        return (
                          <tr key={m.id}>
                            <td>
                              <span className={cx('trk-res', m.won ? 'win' : 'loss')}>{m.won ? 'Victoria' : 'Derrota'}</span>
                            </td>
                            <td>
                              <span className="row gap-s center-y">
                                {champs && ch && <img src={img.square(champs.version, ch.id)} width={22} height={22} alt="" className="trk-champ-img" />}
                                <span>{ch?.name ?? (m.championKey || '—')}</span>
                                {m.role && <small className="muted">{ROLE_LABEL[m.role] ?? m.role}</small>}
                              </span>
                            </td>
                            <td className="muted">{m.mode}</td>
                            <td className="num">
                              {m.k} / {m.d} / {m.a}
                            </td>
                            {isElo && (
                              <td className={cx('num strong', (m.delta ?? 0) >= 0 ? 'trk-wr good' : 'trk-wr bad')}>
                                {(m.delta ?? 0) >= 0 ? '+' : ''}
                                {m.delta ?? 0}
                              </td>
                            )}
                            <td className="num muted">{new Date(m.playedAt).toLocaleDateString('es', { day: 'numeric', month: 'short' })}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </>
          )}
        </>
      )}
    </>
  );
}
