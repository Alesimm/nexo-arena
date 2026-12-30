import { useState, type ReactNode } from 'react';
import type { LcuMatchDetail, LcuMatchItem } from '../bridge/client';
import { fmtAgo, fmtDur, groupByDay, queueName } from '../core/matchFormat';
import { isRealGame } from '../core/progress';
import { img, type ChampData } from '../data/ddragon';
import { SPELL_BY_KEY } from '../data/meta';
import { cx } from './kit';
import { ItemRow, MatchDetail } from './MatchDetail';

/** Lo más destacado de una partida en una palabra, si hubo algo. */
export function highlight(m: LcuMatchItem): string | null {
  const mins = Math.max(1, m.durationSec / 60);
  if (m.multiKill && m.multiKill >= 5) return 'Pentakill';
  if (m.multiKill === 4) return 'Cuádruple';
  if (m.win && (m.k + m.a) / Math.max(1, m.d) >= 6) return 'Gran KDA';
  if (m.multiKill === 3) return 'Triple';
  if (m.damage / mins >= 1100) return 'Mucho daño';
  if (m.spree && m.spree >= 8) return `Racha de ${m.spree}`;
  if (m.a >= 18) return 'Gran apoyo';
  return null;
}

/** Historial de partidas en filas alineadas. Al pulsar una se abre su detalle debajo. */
export function MatchList<T extends LcuMatchItem>({
  matches,
  champs,
  load,
  byDay,
  focusLabel,
  onSelectPlayer,
  extra,
}: {
  matches: T[];
  champs: ChampData | null;
  load: (match: LcuMatchItem) => Promise<LcuMatchDetail>;
  byDay?: boolean;
  focusLabel?: string;
  onSelectPlayer?: (riotId: string) => void;
  /** Dato propio de quien usa la lista; si no, se enseña lo más destacado. */
  extra?: (match: T) => ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const version = champs?.version ?? null;

  const row = (m: T) => {
    const c = champs?.byKey[m.championKey] ?? champs?.byId[m.championKey];
    const mins = Math.max(1, m.durationSec / 60);
    const real = isRealGame(m);
    const spells = (m.spells ?? []).map((id) => SPELL_BY_KEY[id]).filter(Boolean);
    const isOpen = open === m.id;
    const level = (m as { level?: number }).level;
    const note = extra ? extra(m) : highlight(m);
    return (
      <li key={m.id} className={cx('ml-item', !real ? 'void' : m.win ? 'win' : 'loss', isOpen && 'open')}>
        <button type="button" className="ml-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : m.id)}>
          <span className="lvl-pic">
            {c && version ? <img src={img.square(version, c.id)} width={48} height={48} alt="" loading="lazy" /> : <i />}
            {level != null && <b>{level}</b>}
          </span>
          <span className="spell-col">
            {version && spells.slice(0, 2).map((s) => <img key={s.id} src={img.spell(version, s.id)} width={23} height={23} alt={s.name} title={s.name} loading="lazy" />)}
          </span>
          <span className="ml-main">
            <strong>{c?.name ?? 'Campeón'}</strong>
            <small>
              <em>{!real ? 'Rehecha' : m.win ? 'Victoria' : 'Derrota'}</em> · {queueName(m)}
            </small>
          </span>
          <span className="ml-num">
            <strong>
              {m.k} / {m.d} / {m.a}
            </strong>
            <small>{((m.k + m.a) / Math.max(1, m.d)).toFixed(1)} KDA</small>
          </span>
          <span className="ml-num ml-cs">
            <strong>{m.cs}</strong>
            <small>{(m.cs / mins).toFixed(1)} CS/min</small>
          </span>
          <span className="ml-num ml-dmg">
            <strong>{m.damage.toLocaleString('es')}</strong>
            <small>{Math.round(m.damage / mins)} daño/min</small>
          </span>
          <ItemRow items={m.items} version={version} />
          <span className="ml-note">{note}</span>
          <span className="ml-num ml-when">
            <strong>{fmtDur(m.durationSec)}</strong>
            <small>{byDay ? new Date(m.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : fmtAgo(m.at)}</small>
          </span>
          <svg className="ml-chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        {isOpen && <MatchDetail match={m} champs={champs} load={load} focusLabel={focusLabel} onSelectPlayer={onSelectPlayer} />}
      </li>
    );
  };

  if (!byDay) return <ul className="ml">{matches.map(row)}</ul>;
  return (
    <div className="ml-days">
      {groupByDay(matches).map((g) => {
        const real = g.items.filter(isRealGame);
        const wins = real.filter((m) => m.win).length;
        return (
          <section key={g.label}>
            <h3>
              {g.label}
              <small>
                {wins}V {real.length - wins}D
              </small>
            </h3>
            <ul className="ml">{g.items.map(row)}</ul>
          </section>
        );
      })}
    </div>
  );
}

/** Últimos resultados en casillas iguales, del más antiguo al más reciente. */
export function FormStrip({ matches }: { matches: LcuMatchItem[] }) {
  const list = matches.filter(isRealGame).slice(0, 20).reverse();
  const wins = list.filter((m) => m.win).length;
  return (
    <span className="form-strip" role="img" aria-label={`${wins} victorias en las últimas ${list.length} partidas`}>
      {list.map((m) => (
        <i key={m.id} className={m.win ? 'win' : undefined} />
      ))}
    </span>
  );
}
