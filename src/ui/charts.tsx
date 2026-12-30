import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/** Línea mínima sin ejes, para acompañar una cifra. */
export function Sparkline({ values, width = 96, height = 28 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 3) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const x = (i: number) => 4 + (i / (values.length - 1)) * (width - 8);
  const y = (v: number) => height - 4 - ((v - min) / span) * (height - 8);
  return (
    <svg className="spark" viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      <polyline points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />
      <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r="3" />
    </svg>
  );
}

export interface LinePoint {
  value: number;
  title: string;
  detail: string;
}

const W = 640;
const H = 150;
const PAD = { l: 8, r: 14, t: 14, b: 12 };

/** Evolución de una sola medida, con lectura al pasar el ratón o con las flechas. */
export function TrendLine({ points, label, tickLabel }: { points: LinePoint[]; label: string; tickLabel?: (value: number) => string }) {
  const [active, setActive] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const fill = useId();
  if (points.length < 2) return null;
  const values = points.map((p) => p.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const margin = Math.max(5, (rawMax - rawMin) * 0.15);
  const min = rawMin - margin;
  const max = rawMax + margin;
  const x = (i: number) => PAD.l + (i / (points.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => H - PAD.b - ((v - min) / (max - min)) * (H - PAD.t - PAD.b);
  // Pocas referencias y siempre en cifras redondas: con un rango amplio se salta de división en división o de liga en liga.
  const step = [100, 200, 400, 800, 1600].find((n) => (max - min) / n <= 4) ?? 3200;
  const ticks = tickLabel ? Array.from({ length: 5 }, (_, i) => (Math.ceil(min / step) + i) * step).filter((v) => v < max && y(v) > 16) : [];
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join('');
  const shown = active ?? points.length - 1;
  const move = (e: PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const at = (((e.clientX - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r);
    setActive(Math.max(0, Math.min(points.length - 1, Math.round(at * (points.length - 1)))));
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setActive(Math.max(0, Math.min(points.length - 1, shown + (e.key === 'ArrowLeft' ? -1 : 1))));
  };
  const left = (x(shown) / W) * 100;
  return (
    <div ref={box} className="trend" tabIndex={0} role="img" aria-label={`${label}. ${points[shown].title}, ${points[shown].detail}`} onPointerMove={move} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={key}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity=".2" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((v) => <line key={v} className="trend-grid" x1="0" x2={W} y1={y(v)} y2={y(v)} />)}
        <path d={`${line}L${x(points.length - 1)},${H}L${x(0)},${H}Z`} fill={`url(#${fill})`} />
        <path className="trend-line" d={line} />
        {active != null && <line className="trend-cross" x1={x(active)} x2={x(active)} y1="0" y2={H} />}
      </svg>
      {tickLabel &&
        ticks.map((v) => (
          <span key={v} className="trend-tick" style={{ top: `${(y(v) / H) * 100}%` }}>
            {tickLabel(v)}
          </span>
        ))}
      <i className="trend-dot" style={{ left: `${left}%`, top: `${(y(points[shown].value) / H) * 100}%` }} />
      {active != null && (
        <div className="trend-tip" style={{ left: `${Math.max(14, Math.min(86, left))}%` }}>
          <strong>{points[active].title}</strong>
          <small>{points[active].detail}</small>
        </div>
      )}
    </div>
  );
}
