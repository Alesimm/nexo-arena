import { useEffect, useState } from 'react';
import { onHost } from '../bridge/events';
import { fmtGold, laneLead, type LanePair } from '../core/live';
import type { Champ } from '../data/ddragon';
import { img } from '../data/ddragon';
import { cx } from './kit';

/** Filas del marcador de LoL medidas en pantalla, en fracciones de su alto. */
export interface BoardRows {
  cx: number;
  first: number;
  step: number;
}

export interface BoardState {
  held: boolean;
  rows: BoardRows | null;
  /** No se ha podido medir: se enseña la tira, que no depende de dónde esté la tabla. */
  miss: boolean;
}

const CLOSED: BoardState = { held: false, rows: null, miss: false };

/** ¿Se está manteniendo la tecla del marcador de LoL? Lo avisa Rust en cuanto se pulsa o se suelta. */
export function useBoard(): BoardState {
  const [board, setBoard] = useState<BoardState>(CLOSED);
  useEffect(() => onHost<BoardState>('board', setBoard), []);
  return board;
}

interface Side {
  champ?: Champ;
}

interface Props {
  pairs: LanePair<Side>[];
  ally: number;
  enemy: number;
  version: string;
  /** Con las líneas conocidas se compara a cada jugador con su rival; si no, solo los equipos. */
  lanes: boolean;
}

const exact = (n: number) => Math.abs(n).toLocaleString('es', { useGrouping: 'always' } as Intl.NumberFormatOptions);
const Arrow = ({ lead }: { lead: 'ally' | 'enemy' }) => (
  <svg viewBox="0 0 8 10" width="7" height="9" aria-hidden="true">
    <path d={lead === 'ally' ? 'M7 0v10L0 5z' : 'M1 0v10l7-5z'} fill="currentColor" />
  </svg>
);

function Total({ ally, enemy }: { ally: number; enemy: number }) {
  const lead = laneLead(ally - enemy);
  return (
    <span className="board-total">
      <b className="ally">{exact(ally)}</b>
      <span className={cx('board-diff', lead)}>
        {lead === 'ally' && <Arrow lead="ally" />}
        {lead ? exact(ally - enemy) : 'Igualados'}
        {lead === 'enemy' && <Arrow lead="enemy" />}
      </span>
      <b className="enemy">{exact(enemy)}</b>
    </span>
  );
}

/** Marcas sobre la propia tabla de LoL: una por fila en la línea central y el total encima. */
export function BoardMarks({ pairs, ally, enemy, lanes, rows, height }: Omit<Props, 'version'> & { rows: BoardRows; height: number }) {
  const step = rows.step * height;
  const left = rows.cx * height;
  const first = rows.first * height;
  return (
    <div className="board-marks" style={{ fontSize: Math.max(10, Math.min(17, step * 0.18)) }}>
      <div className="board-top" style={{ left, top: first - step * 1.5 }}>
        <Total ally={ally} enemy={enemy} />
      </div>
      {lanes &&
        pairs.map((pair, i) => {
          const lead = laneLead(pair.goldDiff);
          return (
            <span key={i} className={cx('board-mark', lead)} style={{ left, top: first + i * step }}>
              {lead ? <Arrow lead={lead} /> : null}
              {lead ? Math.abs(pair.goldDiff) : '='}
            </span>
          );
        })}
    </div>
  );
}

/** Tira con los dos campeones de cada línea: se entiende sola, sin apoyarse en la tabla. */
export function BoardStrip({ pairs, ally, enemy, version, lanes }: Props) {
  const face = (side?: Side) => (side?.champ ? <img src={img.square(version, side.champ.id)} width={24} height={24} alt={side.champ.name} /> : <i />);
  return (
    <div className="board-strip">
      <Total ally={ally} enemy={enemy} />
      {lanes && (
        <div className="board-lanes">
          {pairs.map((pair, i) => {
            const lead = laneLead(pair.goldDiff);
            return (
              <span key={i}>
                {face(pair.blue)}
                <span className={cx('board-diff', lead)}>
                  {lead === 'ally' && <Arrow lead="ally" />}
                  {lead ? fmtGold(pair.goldDiff) : '='}
                  {lead === 'enemy' && <Arrow lead="enemy" />}
                </span>
                {face(pair.red)}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
