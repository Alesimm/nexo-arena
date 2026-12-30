/** Piezas comunes de las vistas del Tracker. */
import { type RiotRankInfo } from '../../bridge/client';
import { type TrackerEloPoint } from '../../core/tracker';
import { img } from '../../data/ddragon';
import { WinBar } from '../../ui/bits';
import { cx } from '../../ui/kit';
import { TIER_COLOR, TIER_ES } from '../../core/ranks';

const RECENT_KEY = 'veyralol/tracker-recent-v1';

export const QUEUE_LABEL: Record<number, string> = {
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

export interface RecentEntry {
  riotId: string;
  region: string;
  at?: number;
}

export function loadRecent(): RecentEntry[] {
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

export function saveRecent(list: RecentEntry[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    /* ignore */
  }
}

export function fmtAgo(at: number): string {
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

export function formatTier(tier?: string | null, rank?: string | null): string {
  if (!tier) return '';
  const up = tier.toUpperCase();
  const base = TIER_ES[up] ?? tier;
  if (['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(up)) return base;
  return rank ? `${base} ${rank}` : base;
}

export function TrackerChart({ points, isElo, compact = false }: { points: TrackerEloPoint[]; isElo: boolean; compact?: boolean }) {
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

export function RankCard({ title, info }: { title: string; info: RiotRankInfo | null }) {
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
              {info.wins}V – {info.losses}D · {Math.round(info.winrate * 100)}% de victorias
            </small>
          </>
        ) : (
          <small className="muted">Sin partidas esta temporada</small>
        )}
      </div>
    </div>
  );
}
