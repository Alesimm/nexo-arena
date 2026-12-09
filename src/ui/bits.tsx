import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { cryptoRng, weightedIndex } from '../core/rng';
import { ROLE_LABEL, type GameSide, type Player } from '../core/types';
import { img, useChampions } from '../data/ddragon';
import { Btn, cx, RoleIcon } from './kit';

export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ───────── Campeones ─────────

export function ChampIcon({ id, size = 32, title }: { id?: string; size?: number; title?: string }) {
  const { data } = useChampions();
  const champ = id ? data?.byId[id] : undefined;
  if (!data || !champ) {
    return (
      <span className="champ-icon blank" style={{ width: size, height: size }} title={title ?? id}>
        ?
      </span>
    );
  }
  return <img className="champ-icon" src={img.square(data.version, champ.id)} width={size} height={size} alt={champ.name} title={title ?? champ.name} loading="lazy" />;
}

/** Lista global para autocompletar campeones; se monta una sola vez en la app. */
export function ChampDatalist() {
  const { data } = useChampions();
  return <datalist id="champ-names">{data?.list.map((c) => <option key={c.id} value={c.name} />)}</datalist>;
}

export function ChampSelect({ value, onChange, placeholder = 'Campeón…', compact }: { value?: string; onChange: (id: string | undefined) => void; placeholder?: string; compact?: boolean }) {
  const { data, error } = useChampions();
  const [text, setText] = useState('');
  const current = value ? data?.byId[value] : undefined;
  useEffect(() => {
    setText(current?.name ?? '');
  }, [current?.name]);
  const commit = (raw: string) => {
    const q = raw.trim().toLowerCase();
    if (!q) return onChange(undefined);
    const hit = data?.list.find((c) => c.name.toLowerCase() === q) ?? data?.list.find((c) => c.name.toLowerCase().startsWith(q));
    if (hit) {
      onChange(hit.id);
      setText(hit.name);
    } else {
      setText(current?.name ?? '');
    }
  };
  return (
    <span className={cx('champ-select', compact && 'compact')}>
      <ChampIcon id={value} size={compact ? 24 : 30} />
      <input
        list="champ-names"
        value={text}
        placeholder={error ? 'Sin conexión con Data Dragon' : placeholder}
        disabled={!data}
        onChange={(e) => {
          setText(e.target.value);
          const exact = data?.list.find((c) => c.name === e.target.value);
          if (exact) onChange(exact.id);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)}
      />
    </span>
  );
}

export function ChampMulti({ value, onChange, max = 99 }: { value: string[]; onChange: (ids: string[]) => void; max?: number }) {
  const { data } = useChampions();
  return (
    <div className="champ-multi">
      {value.map((id) => (
        <span key={id} className="champ-pill">
          <ChampIcon id={id} size={22} />
          {data?.byId[id]?.name ?? id}
          <button type="button" aria-label="Quitar" onClick={() => onChange(value.filter((x) => x !== id))}>
            ✕
          </button>
        </span>
      ))}
      {value.length < max && <ChampSelect key={value.length} compact placeholder="Añadir campeón…" onChange={(id) => id && !value.includes(id) && onChange([...value, id])} />}
    </div>
  );
}

// ───────── Jugadores ─────────

export function Avatar({ player, size = 40 }: { player?: Player; size?: number }) {
  const { data } = useChampions();
  if (player?.avatar.kind === 'champion' && data?.byId[player.avatar.championId]) {
    return <img className="avatar" src={img.square(data.version, player.avatar.championId)} width={size} height={size} alt="" loading="lazy" />;
  }
  const hue = player?.avatar.kind === 'emblem' ? player.avatar.hue : 210;
  const initials = (player?.nickname || player?.username || '?').slice(0, 2).toUpperCase();
  return (
    <span className="avatar emblem" style={{ width: size, height: size, fontSize: size * 0.38, background: `linear-gradient(135deg, hsl(${hue} 55% 34%), hsl(${(hue + 40) % 360} 60% 20%))` }}>
      {initials}
    </span>
  );
}

export const playerName = (p?: Player) => p?.nickname || p?.username || 'Jugador eliminado';

export function PlayerPicker({ players, selected, onChange }: { players: Player[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="player-picker">
      {players.map((p) => (
        <button key={p.id} type="button" className={cx('pick', selected.includes(p.id) && 'on')} aria-pressed={selected.includes(p.id)} onClick={() => toggle(p.id)}>
          <Avatar player={p} size={30} />
          <span className="pick-name">{playerName(p)}</span>
          <span className="pick-pts">{p.rating}</span>
        </button>
      ))}
    </div>
  );
}

// ───────── Pantalla de enfrentamiento ─────────

export function VsBoard({
  sides,
  players,
  selected,
  onPlayerClick,
  scores,
}: {
  sides: [GameSide, GameSide];
  players: Player[];
  selected?: string | null;
  onPlayerClick?: (playerId: string) => void;
  scores?: [number, number];
}) {
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const avg = (s: GameSide) => (s.players.length ? Math.round(s.players.reduce((t, sp) => t + (byId.get(sp.playerId)?.rating ?? 1000), 0) / s.players.length) : 0);
  const column = (side: GameSide, tone: 'blue' | 'red') => (
    <div className={cx('vs-side', tone)}>
      <div className="vs-side-head">
        <span className="vs-tag">{tone === 'blue' ? 'Lado azul' : 'Lado rojo'}</span>
        <h3>{side.name}</h3>
        <span className="muted">Media {avg(side)} pts</span>
      </div>
      <ul>
        {side.players.map((sp) => {
          const p = byId.get(sp.playerId);
          const inner = (
            <>
              <Avatar player={p} size={44} />
              <span className="vs-name">
                <strong>{playerName(p)}</strong>
                <small>{p?.riotId || '—'}</small>
              </span>
              {sp.role && (
                <span className="vs-role" title={ROLE_LABEL[sp.role] ?? sp.role}>
                  <RoleIcon role={sp.role} size={20} />
                  <small>{ROLE_LABEL[sp.role] ?? sp.role}</small>
                </span>
              )}
            </>
          );
          return (
            <li key={sp.playerId}>
              {onPlayerClick ? (
                <button type="button" className={cx('vs-player', selected === sp.playerId && 'sel')} onClick={() => onPlayerClick(sp.playerId)}>
                  {inner}
                </button>
              ) : (
                <div className="vs-player">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
  return (
    <div className="vs-board">
      {column(sides[0], 'blue')}
      <div className="vs-mid" aria-hidden="true">
        {scores ? (
          <span className="vs-score">
            {scores[0]}
            <i>–</i>
            {scores[1]}
          </span>
        ) : (
          <span className="vs-vs">VS</span>
        )}
      </div>
      {column(sides[1], 'red')}
    </div>
  );
}

// ───────── Celebraciones ─────────

export function Celebration({
  tone,
  kicker,
  title,
  children,
  onClose,
  trophy,
  actions,
}: {
  tone: 'blue' | 'red' | 'accent';
  kicker: string;
  title: string;
  children?: ReactNode;
  onClose: () => void;
  trophy?: boolean;
  actions?: ReactNode;
}) {
  const sparks = useMemo(() => Array.from({ length: 28 }, (_, i) => ({ left: (i * 37) % 100, delay: (i % 9) * 0.22, dur: 2.6 + (i % 5) * 0.5, size: 4 + (i % 4) * 2 })), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={cx('celebration', tone)} role="dialog" aria-modal="true">
      <div className="sparks" aria-hidden="true">
        {sparks.map((s, i) => (
          <i key={i} style={{ left: `${s.left}%`, animationDelay: `${s.delay}s`, animationDuration: `${s.dur}s`, width: s.size, height: s.size }} />
        ))}
      </div>
      <div className="celebration-card">
        {trophy && (
          <svg className="trophy" viewBox="0 0 120 120" width="120" height="120" aria-hidden="true">
            <path d="M38 18h44v26c0 14-9 25-22 25S38 58 38 44z" fill="currentColor" />
            <path d="M38 24H20c0 16 7 26 20 28M82 24h18c0 16-7 26-20 28" fill="none" stroke="currentColor" strokeWidth="6" />
            <path d="M54 68h12v16H54zM40 84h40l6 14H34z" fill="currentColor" />
            <path d="M60 28 64 38h10l-8 6 3 10-9-6-9 6 3-10-8-6h10z" fill="#0a0a0c" opacity=".45" />
          </svg>
        )}
        <span className="celebration-kicker">{kicker}</span>
        <h1>{title}</h1>
        {children}
        <div className="row gap center">{actions ?? <Btn kind="primary" onClick={onClose}>Continuar</Btn>}</div>
      </div>
    </div>
  );
}

// ───────── Ruleta ─────────

const WHEEL_TONES = ['#6a58f5', '#26262f', '#4b3fc4', '#1b1b22', '#8577ff', '#2e2e39', '#3a309c', '#202028'];

export function Wheel({ entries, onResult, size = 340 }: { entries: { label: string; weight?: number }[]; onResult: (index: number) => void; size?: number }) {
  const [angle, setAngle] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const pendingRef = useRef<number | null>(null);
  const n = entries.length;
  const slice = 360 / Math.max(1, n);
  const r = 100;

  const spin = () => {
    if (spinning || n < 2) return;
    const index = weightedIndex(entries.map((e) => e.weight ?? 1), cryptoRng);
    pendingRef.current = index;
    // El puntero está arriba: se gira hasta que el centro del sector elegido quede en 0°.
    const jitter = (cryptoRng() - 0.5) * slice * 0.7;
    const target = 360 - (index * slice + slice / 2) + jitter;
    const base = Math.ceil(angle / 360) * 360;
    const next = base + 360 * 5 + target;
    if (reducedMotion()) {
      setAngle(next);
      onResult(index);
      return;
    }
    setSpinning(true);
    setAngle(next);
  };

  const done = () => {
    if (!spinning) return;
    setSpinning(false);
    if (pendingRef.current != null) onResult(pendingRef.current);
  };

  const point = (deg: number, radius: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [radius * Math.cos(rad), radius * Math.sin(rad)];
  };

  return (
    <div className="wheel-wrap" style={{ width: size }}>
      <div className="wheel-pointer" aria-hidden="true" />
      <svg viewBox="-104 -104 208 208" width={size} height={size} className="wheel" style={{ transform: `rotate(${angle}deg)`, transition: spinning ? 'transform 4.2s cubic-bezier(.12,.72,.1,1)' : 'none' }} onTransitionEnd={done} role="img" aria-label="Ruleta">
        <circle r="103" fill="#121215" stroke="#363640" strokeWidth="1.5" />
        {entries.map((e, i) => {
          const [x1, y1] = point(i * slice, r);
          const [x2, y2] = point((i + 1) * slice, r);
          const [tx, ty] = point(i * slice + slice / 2, r * 0.62);
          const rot = i * slice + slice / 2 - 90;
          const label = e.label.length > 22 ? `${e.label.slice(0, 21)}…` : e.label;
          return (
            <g key={i}>
              {n === 1 ? <circle r={r} fill={WHEEL_TONES[0]} /> : <path d={`M0 0 L${x1} ${y1} A${r} ${r} 0 ${slice > 180 ? 1 : 0} 1 ${x2} ${y2} Z`} fill={WHEEL_TONES[i % WHEEL_TONES.length]} stroke="#121215" strokeWidth="1.5" />}
              <text x={tx} y={ty} transform={`rotate(${rot} ${tx} ${ty})`} textAnchor="middle" dominantBaseline="middle" fontSize={n > 14 ? 5 : n > 8 ? 6.5 : 8} fill="#f4f4f5">
                {label}
              </text>
            </g>
          );
        })}
        <circle r="12" fill="#f4f4f5" />
      </svg>
      <Btn kind="primary" large onClick={spin} disabled={spinning || n < 2}>
        {spinning ? 'Girando…' : 'Girar'}
      </Btn>
    </div>
  );
}

/** Sorteo con efecto de tragaperras: pasa por opciones al azar y se detiene en la elegida. */
export function useReel<T>(): { showing: T | null; rolling: boolean; roll: (pool: T[], final: T, onDone?: () => void) => void } {
  const [showing, setShowing] = useState<T | null>(null);
  const [rolling, setRolling] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearInterval(timer.current), []);
  const roll = (pool: T[], final: T, onDone?: () => void) => {
    window.clearInterval(timer.current);
    if (reducedMotion() || pool.length < 2) {
      setShowing(final);
      onDone?.();
      return;
    }
    setRolling(true);
    let ticks = 0;
    timer.current = window.setInterval(() => {
      ticks++;
      if (ticks >= 22) {
        window.clearInterval(timer.current);
        setShowing(final);
        setRolling(false);
        onDone?.();
      } else {
        setShowing(pool[Math.floor(Math.random() * pool.length)]);
      }
    }, 70);
  };
  return { showing, rolling, roll };
}

// ───────── Gráficos mínimos ─────────

/** Barra de porcentaje de victorias con su valor en texto (la barra nunca va sola). */
export function WinBar({ wins, games }: { wins: number; games: number }) {
  const ratio = games ? wins / games : 0;
  return (
    <span className="winbar" title={`${wins} victorias de ${games}`}>
      <span className="winbar-track">
        <span className="winbar-fill" style={{ width: `${ratio * 100}%` }} />
      </span>
      <span className="winbar-text">{games ? `${Math.round(ratio * 100)} %` : '—'}</span>
    </span>
  );
}

/** Evolución de la puntuación interna: una sola serie, línea de 2 px y lectura al pasar el ratón. */
export function RatingLine({ points }: { points: { t: number; rating: number }[] }) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return <p className="muted">Aún no hay partidas suficientes para dibujar la evolución.</p>;
  const W = 560;
  const H = 150;
  const pad = { l: 40, r: 16, t: 22, b: 22 };
  const values = points.map((p) => p.rating);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(20, hi - lo);
  const x = (i: number) => pad.l + (i / (points.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / span) * (H - pad.t - pad.b);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.rating).toFixed(1)}`).join(' ');
  const last = points.length - 1;
  const h = hover ?? last;
  return (
    <figure className="rating-line">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={id}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * last);
          setHover(Math.max(0, Math.min(last, i)));
        }}
        onMouseLeave={() => setHover(null)}
      >
        <title id={id}>{`Puntuación interna: de ${points[0].rating} a ${points[last].rating} en ${last} partidas`}</title>
        {[lo, hi].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={pad.l - 6} y={y(v)} textAnchor="end" dominantBaseline="middle" className="axis">
              {v}
            </text>
          </g>
        ))}
        <path d={path} className="line" />
        <line x1={x(h)} x2={x(h)} y1={pad.t} y2={H - pad.b} className="cross" opacity={hover == null ? 0 : 1} />
        <circle cx={x(h)} cy={y(points[h].rating)} r="4.5" className="dot" />
        <text x={x(h) > W - 150 ? x(h) - 8 : x(h) + 8} y={y(points[h].rating) < 30 ? y(points[h].rating) + 18 : y(points[h].rating) - 9} className="value" textAnchor={x(h) > W - 150 ? 'end' : 'start'}>
          {points[h].rating} pts{h > 0 ? ` · partida ${h}` : ' · inicio'}
        </text>
      </svg>
    </figure>
  );
}
