import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LcuMatchDetail, LcuMatchItem } from '../bridge/client';
import { useDetails } from '../bridge/matchDetail';
import { fmtAgo, fmtDur, groupByDay, queueName } from '../core/matchFormat';
import { placeLabel, placePlayers } from '../core/matchScore';
import { isRealGame, outcome } from '../core/progress';
import { signed } from '../core/recent';
import { img, type ChampData } from '../data/ddragon';
import { SPELL_BY_KEY } from '../data/meta';
import { cx, pct } from './kit';
import { ItemCells, MatchView } from './MatchView';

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

/** Hueco de los diez jugadores mientras llegan, con las mismas medidas para que nada se mueva después. */
const GHOSTS = [0, 1, 2, 3, 4].map((i) => (
  <span key={i}>
    <i />
    <span className="ghost" />
  </span>
));

/** La partida abierta vive en el historial de navegación: «Atrás» la cierra y, al volver a la página, reaparece. */
const openInHistory = (): string | null => (window.history.state as { match?: string } | null)?.match ?? null;

/** Historial de partidas en tarjetas. Al pulsar una se abre su vista completa. */
export function MatchList<T extends LcuMatchItem>({
  matches,
  champs,
  load,
  region,
  byDay,
  lp,
  focusLabel,
  onSelectPlayer,
  extra,
}: {
  matches: T[];
  champs: ChampData | null;
  load: (match: LcuMatchItem) => Promise<LcuMatchDetail>;
  region: string;
  byDay?: boolean;
  /** PL ganados o perdidos en cada partida, cuando se saben. */
  lp?: Map<string, number>;
  focusLabel?: string;
  onSelectPlayer?: (riotId: string) => void;
  /** Dato propio de quien usa la lista; si no, se enseña lo más destacado. */
  extra?: (match: T) => ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(openInHistory);
  const { details, waiting } = useDetails(matches, load);
  const version = champs?.version ?? null;
  const at = open ? matches.findIndex((m) => m.id === open) : -1;

  useEffect(() => {
    const sync = () => setOpen(openInHistory());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  const show = (id: string) => {
    window.history.pushState({ match: id }, '');
    setOpen(id);
  };
  const move = (step: number) => {
    const next = matches[at + step];
    if (!next) return;
    window.history.replaceState({ match: next.id }, '');
    setOpen(next.id);
  };

  const card = (m: T) => {
    const c = champs?.byKey[m.championKey] ?? champs?.byId[m.championKey];
    const mins = Math.max(1, m.durationSec / 60);
    const real = isRealGame(m);
    const spells = (m.spells ?? []).map((id) => SPELL_BY_KEY[id]).filter(Boolean);
    const detail = details[m.id];
    const me = detail?.players.find((p) => p.isMe);
    const level = me?.level ?? (m as { level?: number }).level;
    const place = me && real ? placePlayers(detail).get(me.participantId) : undefined;
    const note = extra?.(m) ?? highlight(m);
    const change = lp?.get(m.id);
    return (
      <li key={m.id}>
        <button type="button" className={cx('mc', !real ? 'void' : m.win ? 'win' : 'loss')} onClick={() => show(m.id)} aria-label={`${c?.name ?? 'Partida'}, ${outcome(m).toLowerCase()}, ver la partida`}>
          <span className="mc-pic">
            <span className="lvl-pic">
              {c && version ? <img src={img.square(version, c.id)} width={60} height={60} alt="" loading="lazy" /> : <i />}
              {level != null && <b>{level}</b>}
            </span>
            <span className="spell-col">
              {version && spells.slice(0, 2).map((s) => <img key={s.id} src={img.spell(version, s.id)} width={29} height={29} alt={s.name} title={s.name} loading="lazy" />)}
            </span>
          </span>
          <span className="mc-main">
            <strong>
              {c?.name ?? 'Campeón'}
              {note && <em>{note}</em>}
            </strong>
            <small>
              <b>{outcome(m)}</b>
              {change != null && <b> {signed(change)} PL</b>} · {queueName(m)}
            </small>
            <small>
              {fmtDur(m.durationSec)} · {byDay ? new Date(m.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : fmtAgo(m.at)}
            </small>
          </span>
          <span className="mc-num">
            <strong>{((m.k + m.a) / Math.max(1, m.d)).toFixed(1)}</strong>
            <small>KDA</small>
            <small>
              {m.k} / {m.d} / {m.a}
            </small>
          </span>
          <span className="mc-num mc-dmg">
            <strong>{Math.round(m.damage / mins).toLocaleString('es')}</strong>
            <small>Daño/min</small>
            <small>{m.damage.toLocaleString('es')}</small>
          </span>
          <span className="mc-num mc-cs">
            <strong>{(m.cs / mins).toFixed(1)}</strong>
            <small>CS/min</small>
            <small>{m.cs} CS</small>
          </span>
          <span className="mc-items">
            <ItemCells items={m.items} trinket={me?.trinket || undefined} version={version} />
          </span>
          <span className="mc-place">{place && <b className={cx('place', place.badge?.toLowerCase())}>{placeLabel(place)}</b>}</span>
          <span className="mc-players">
            {!detail && waiting.has(m.id) && [0, 1].map((side) => <span key={side}>{GHOSTS}</span>)}
            {detail &&
              [100, 200].map((team) => (
                <span key={team}>
                  {detail.players
                    .filter((p) => p.teamId === team)
                    .slice(0, 5)
                    .map((p) => {
                      const pc = champs?.byKey[p.championKey];
                      return (
                        <span key={p.participantId} className={cx(p.isMe && 'me')}>
                          {pc && version ? <img src={img.square(version, pc.id)} width={16} height={16} alt="" loading="lazy" /> : <i />}
                          <span>{p.riotId.split('#')[0]}</span>
                        </span>
                      );
                    })}
                </span>
              ))}
          </span>
        </button>
      </li>
    );
  };

  return (
    <>
      {byDay ? (
        <div className="ml-days">
          {groupByDay(matches).map((g) => (
            <section key={g.label}>
              <DayHead label={g.label} items={g.items} champs={champs} lp={lp} />
              <ul className="ml">{g.items.map(card)}</ul>
            </section>
          ))}
        </div>
      ) : (
        <ul className="ml">{matches.map(card)}</ul>
      )}
      {at >= 0 && (
        <MatchView
          match={matches[at]}
          champs={champs}
          load={load}
          region={region}
          lp={lp?.get(matches[at].id)}
          focusLabel={focusLabel}
          onClose={() => window.history.back()}
          onPrev={at > 0 ? () => move(-1) : undefined}
          onNext={at < matches.length - 1 ? () => move(1) : undefined}
          onSelectPlayer={
            onSelectPlayer &&
            ((id) => {
              setOpen(null);
              onSelectPlayer(id);
            })
          }
        />
      )}
    </>
  );
}

/** Cabecera de un día: resultado, KDA y PL, con los campeones jugados a la derecha. */
function DayHead({ label, items, champs, lp }: { label: string; items: LcuMatchItem[]; champs: ChampData | null; lp?: Map<string, number> }) {
  const real = useMemo(() => items.filter(isRealGame), [items]);
  const wins = real.filter((m) => m.win).length;
  const sum = (pick: (m: LcuMatchItem) => number) => real.reduce((s, m) => s + pick(m), 0);
  // El total del día solo se da si se sabe el de cada clasificatoria: a medias engañaría.
  const solo = real.filter((m) => m.queueId === 420);
  const total = solo.length && solo.every((m) => lp?.has(m.id)) ? solo.reduce((s, m) => s + lp!.get(m.id)!, 0) : null;
  return (
    <h3 className="day-head">
      <strong>{label}</strong>
      {real.length > 0 && (
        <span>
          {wins}V {real.length - wins}D <em className={wins * 2 >= real.length ? 'up' : 'down'}>{pct(wins / real.length)}</em>
          <i>{((sum((m) => m.k) + sum((m) => m.a)) / Math.max(1, sum((m) => m.d))).toFixed(1)} KDA</i>
          {total != null && total !== 0 && <i className={total > 0 ? 'up' : 'down'}>{signed(total)} PL</i>}
        </span>
      )}
      <span className="day-champs" aria-hidden="true">
        {champs &&
          items.slice(0, 10).map((m) => {
            const c = champs.byKey[m.championKey] ?? champs.byId[m.championKey];
            return c && <img key={m.id} className={!isRealGame(m) ? undefined : m.win ? 'win' : 'loss'} src={img.square(champs.version, c.id)} width={24} height={24} alt="" loading="lazy" />;
          })}
      </span>
    </h3>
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
