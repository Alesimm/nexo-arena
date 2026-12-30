import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { scoutRiotAccounts, type LcuMatchDetail, type LcuMatchDetailPlayer, type LcuMatchItem, type RiotRankInfo } from '../bridge/client';
import { copyMatchSummaryPng, downloadMatchSummaryPng } from '../core/matchExport';
import { dayLabel, fmtDur, queueName } from '../core/matchFormat';
import { placeLabel, placePlayers } from '../core/matchScore';
import { countsWards } from '../core/postGame';
import { isRealGame } from '../core/progress';
import { rankLabel, shortRank } from '../core/ranks';
import { signed } from '../core/recent';
import { img, type ChampData } from '../data/ddragon';
import { SPELL_BY_KEY } from '../data/meta';
import { Btn, cx, pct, plural } from './kit';

type Tab = 'resumen' | 'stats';

const hide = (e: { currentTarget: HTMLImageElement }) => {
  e.currentTarget.style.visibility = 'hidden';
};

/** Seis objetos siempre en las mismas casillas. El talismán va aparte: no todas las fuentes lo dan. */
export function ItemCells({ items, trinket, version, size = 28, row }: { items: number[]; trinket?: number; version: string | null; size?: number; row?: boolean }) {
  const last = trinket ?? items[6];
  const cells = [...Array.from({ length: 6 }, (_, i) => items[i] ?? 0), ...(last ? [last] : [])];
  return (
    <span className={cx('items', row && 'row-of')}>
      {cells.map((id, i) => (id > 0 && version ? <img key={i} src={img.item(version, id)} width={size} height={size} alt="" loading="lazy" onError={hide} /> : <i key={i} style={{ width: size, height: size }} />))}
    </span>
  );
}

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  return (
    <span className="mv-bar">
      <b>{(value || 0).toLocaleString('es')}</b>
      <i>
        <u className={tone} style={{ width: `${Math.max(2, Math.round(((value || 0) / Math.max(1, max)) * 100))}%` }} />
      </i>
    </span>
  );
}

/** Rango actual de quienes jugaron. Se guarda mientras la app está abierta: al pasar de partida no se vuelve a pedir. */
const rankCache = new Map<string, RiotRankInfo | null>();

function useRanks(detail: LcuMatchDetail | null, region: string) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!detail) return;
    const missing = detail.players.filter((p) => p.riotId.includes('#') && !rankCache.has(`${region}:${p.riotId.toLowerCase()}`));
    if (!missing.length) return;
    let alive = true;
    scoutRiotAccounts(missing.map((p) => ({ riotId: p.riotId, championKey: p.championKey })), region)
      .then(({ results }) => {
        for (const p of missing) {
          const r = results[p.riotId] ?? results[p.riotId.toLowerCase()];
          if (r) rankCache.set(`${region}:${p.riotId.toLowerCase()}`, r.solo ?? r.flex);
        }
        if (rankCache.size > 400) for (const key of [...rankCache.keys()].slice(0, 200)) rankCache.delete(key);
        if (alive) bump((n) => n + 1);
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [detail, region]);
  return (riotId: string) => rankCache.get(`${region}:${riotId.toLowerCase()}`);
}

/** Una partida a pantalla completa bajo la barra superior: tu actuación, los diez jugadores y sus estadísticas. */
export function MatchView({
  match,
  champs,
  load,
  region,
  lp,
  focusLabel = 'Tú',
  onSelectPlayer,
  onClose,
  onPrev,
  onNext,
}: {
  match: LcuMatchItem;
  champs: ChampData | null;
  load: (match: LcuMatchItem) => Promise<LcuMatchDetail>;
  region: string;
  lp?: number;
  focusLabel?: string;
  onSelectPlayer?: (riotId: string) => void;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const [state, setState] = useState<{ id: string; detail: LcuMatchDetail | null; error: string | null }>({ id: match.id, detail: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('resumen');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const act = useRef({ load, onClose, onPrev, onNext });
  act.current = { load, onClose, onPrev, onNext };

  useEffect(() => {
    let alive = true;
    setState({ id: match.id, detail: null, error: null });
    act.current
      .load(match)
      .then((detail) => alive && setState({ id: match.id, detail, error: null }))
      .catch((e: Error) => alive && setState({ id: match.id, detail: null, error: e.message }));
    box.current?.scrollTo(0, 0);
    return () => {
      alive = false;
    };
  }, [match.id, attempt]);

  // Mientras está abierta, la página de debajo no se desplaza y el teclado mueve entre partidas.
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    document.documentElement.classList.add('viewing');
    box.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.palette, .modal') || e.altKey || e.ctrlKey) return;
      if (e.key === 'Escape') act.current.onClose();
      else if (e.key === 'ArrowLeft') act.current.onPrev?.();
      else if (e.key === 'ArrowRight') act.current.onNext?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.documentElement.classList.remove('viewing');
      from?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), 3200);
    return () => window.clearTimeout(id);
  }, [note]);

  const detail = state.id === match.id ? state.detail : null;
  const error = state.id === match.id ? state.error : null;
  const rankOf = useRanks(detail, region);
  const version = champs?.version ?? null;
  const champ = champs?.byKey[match.championKey] ?? champs?.byId[match.championKey];
  const mins = Math.max(1, match.durationSec / 60);
  const real = isRealGame(match);
  const me = detail?.players.find((p) => p.isMe);
  const places = detail && real ? placePlayers(detail) : null;
  const myPlace = me && places?.get(me.participantId);
  const myTeam = me && (me.teamId === 100 ? detail!.teams.blue : detail!.teams.red);
  const spells = (match.spells ?? me?.spells ?? []).map((s) => SPELL_BY_KEY[s]).filter(Boolean);
  const kda = (match.k + match.a) / Math.max(1, match.d);

  const share = async (how: 'copy' | 'save') => {
    if (busy || !detail) return;
    setBusy(true);
    try {
      const data = { detail, match, queueLabel: queueName(match), champs, focusLabel };
      const copied = how === 'copy' && (await copyMatchSummaryPng(data)) === 'copied';
      if (how === 'save') await downloadMatchSummaryPng(data);
      setNote(copied ? 'Imagen copiada' : 'Imagen guardada');
    } catch {
      setNote('No se pudo crear la imagen');
    } finally {
      setBusy(false);
    }
  };

  const figures: [string, string, string?][] = [
    ['KDA', kda.toFixed(1), `${match.k} / ${match.d} / ${match.a}`],
    ...(myTeam ? [['Participación', pct(Math.min(1, (match.k + match.a) / Math.max(1, myTeam.kills))), 'de los asesinatos'] as [string, string, string]] : []),
    ['Súbditos', String(match.cs), `${(match.cs / mins).toFixed(1)} por minuto`],
    ['Oro', match.gold.toLocaleString('es'), `${Math.round(match.gold / mins)} por minuto`],
  ];

  return createPortal(
    <div className="mv" ref={box} tabIndex={-1} role="dialog" aria-label={`Partida con ${champ?.name ?? 'tu campeón'}`}>
      <div className="mv-in">
        <nav className="mv-nav">
          <Btn small onClick={onClose}>
            <Arrow d="M15 5l-7 7 7 7" /> Volver
          </Btn>
          <span>
            {note && (
              <small className="muted" role="status">
                {note}
              </small>
            )}
            <Btn small disabled={!onPrev} onClick={onPrev}>
              <Arrow d="M15 5l-7 7 7 7" /> Más reciente
            </Btn>
            <Btn small disabled={!onNext} onClick={onNext}>
              Más antigua <Arrow d="M9 5l7 7-7 7" />
            </Btn>
          </span>
        </nav>

        <header className={cx('mv-hero', !real ? 'void' : match.win ? 'win' : 'loss')}>
          {champ && <div key={champ.id} className="mv-art" style={{ backgroundImage: `url(${img.splash(champ.id)})` }} aria-hidden="true" />}
          <div className="mv-id">
            <span className="lvl-pic">
              {champ && version ? <img src={img.square(version, champ.id)} width={64} height={64} alt="" /> : <i style={{ width: 64, height: 64 }} />}
              {me && <b>{me.level}</b>}
            </span>
            <div>
              <h1>{champ?.name ?? 'Partida'}</h1>
              <p>
                <em>{!real ? 'Rehecha' : match.win ? 'Victoria' : 'Derrota'}</em>
                {lp != null && <em> {signed(lp)} PL</em>} · {queueName(match)} · {fmtDur(match.durationSec)} · {dayLabel(match.at)}, {new Date(match.at).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
            {myPlace && (
              <span className="mv-badge" title="Puesto entre los diez jugadores, calculado por VeyraLoL">
                <b className={cx('place', myPlace.badge?.toLowerCase())}>{placeLabel(myPlace)}</b>
                <small>{myPlace.score.toFixed(1)} de 10</small>
              </span>
            )}
          </div>
          <div className="mv-figs">
            <div className="big">
              <strong>{match.damage.toLocaleString('es')}</strong>
              <small>Daño a campeones · {Math.round(match.damage / mins).toLocaleString('es')} por minuto</small>
            </div>
            {figures.map(([label, value, hint]) => (
              <div key={label}>
                <small>{label}</small>
                <strong>{value}</strong>
                <small>{hint}</small>
              </div>
            ))}
          </div>
          <div className="mv-foot">
            <span className="spell-col side-by">{version && spells.slice(0, 2).map((s) => <img key={s.id} src={img.spell(version, s.id)} width={34} height={34} alt={s.name} title={s.name} />)}</span>
            <ItemCells items={match.items} trinket={me?.trinket || undefined} version={version} size={34} row />
            <span className="mv-share">
              <Btn disabled={busy || !detail} onClick={() => void share('copy')} title="Copia un resumen en imagen, listo para pegar en un chat">
                Copiar imagen
              </Btn>
              <Btn disabled={busy || !detail} onClick={() => void share('save')}>
                Guardar
              </Btn>
            </span>
          </div>
        </header>

        {error ? (
          <div className="mv-msg">
            <p>{error}</p>
            <Btn small onClick={() => setAttempt((n) => n + 1)}>
              Reintentar
            </Btn>
          </div>
        ) : !detail ? (
          <div className="mv-msg" role="status">
            <span className="btn-spin" aria-hidden="true" />
            <p>Cargando los diez jugadores…</p>
          </div>
        ) : (
          <>
            <div className="sub-tabs" role="tablist" aria-label="Partes de la partida">
              {(['resumen', 'stats'] as const).map((t) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={cx(tab === t && 'on')} onClick={() => setTab(t)}>
                  {t === 'resumen' ? 'Resumen' : 'Estadísticas'}
                </button>
              ))}
            </div>
            {tab === 'stats' && <Versus detail={detail} />}
            {(me?.teamId === 200 ? ([200, 100] as const) : ([100, 200] as const)).map((id) => (
              <TeamTable key={id} id={id} detail={detail} tab={tab} champs={champs} focusLabel={focusLabel} rankOf={rankOf} onSelectPlayer={onSelectPlayer} />
            ))}
            <p className="mv-note">
              {tab === 'resumen' ? 'El puesto lo calcula VeyraLoL comparando a los diez jugadores. El rango es el actual, no el del día de la partida.' : countsWards(detail.players) ? 'La fuente pública da los guardianes colocados, no la puntuación de visión.' : ''}
            </p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

const Arrow = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** Los dos equipos frente a frente, dato por dato. */
function Versus({ detail }: { detail: LcuMatchDetail }) {
  const { blue, red } = detail.teams;
  const damage = (team: number) => detail.players.filter((p) => p.teamId === team).reduce((s, p) => s + p.damage, 0);
  const k = (n: number) => `${(n / 1000).toFixed(1)} k`;
  const rows: [string, number, number, ((n: number) => string)?][] = [
    ['Asesinatos', blue.kills, red.kills],
    ['Oro', blue.gold, red.gold, k],
    ['Daño a campeones', damage(100), damage(200), k],
    ['Torres', blue.towers, red.towers],
    ['Dragones', blue.dragons, red.dragons],
    ['Barones', blue.barons, red.barons],
  ];
  return (
    <section className="mv-versus" aria-label="Equipo azul frente a equipo rojo">
      {rows.map(([label, a, b, fmt = String]) => (
        <div key={label}>
          <b>{fmt(a)}</b>
          <span>
            <small>{label}</small>
            <i>
              <u style={{ width: `${a + b > 0 ? (a / (a + b)) * 100 : 50}%` }} />
            </i>
          </span>
          <b>{fmt(b)}</b>
        </div>
      ))}
    </section>
  );
}

function TeamTable({
  id,
  detail,
  tab,
  champs,
  focusLabel,
  rankOf,
  onSelectPlayer,
}: {
  id: 100 | 200;
  detail: LcuMatchDetail;
  tab: Tab;
  champs: ChampData | null;
  focusLabel: string;
  rankOf: (riotId: string) => RiotRankInfo | null | undefined;
  onSelectPlayer?: (riotId: string) => void;
}) {
  const t = id === 100 ? detail.teams.blue : detail.teams.red;
  const version = champs?.version ?? null;
  const rows = detail.players.filter((p) => p.teamId === id);
  const top = (pick: (p: LcuMatchDetailPlayer) => number) => Math.max(1, ...detail.players.map((p) => pick(p) || 0));
  const total = (pick: (p: LcuMatchDetailPlayer) => number) => rows.reduce((s, p) => s + pick(p), 0);
  const mins = Math.max(1, detail.durationSec / 60);
  const places = placePlayers(detail);
  const real = isRealGame(detail);
  const tone = id === 100 ? 'blue' : 'red';
  const wards = countsWards(detail.players);
  const bans = t.bans.map((key) => champs?.byKey[key]).filter((c) => c !== undefined);
  const objectives = [
    plural(t.towers, 'torre'),
    t.inhibs > 0 && plural(t.inhibs, 'inhibidor', 'inhibidores'),
    t.dragons > 0 && plural(t.dragons, 'dragón', 'dragones'),
    t.barons > 0 && plural(t.barons, 'barón', 'barones'),
    t.heralds > 0 && plural(t.heralds, 'heraldo'),
  ].filter(Boolean);
  return (
    <section className={cx('mv-team', tone, tab)}>
      <header className="mv-team-head">
        <strong>{id === 100 ? 'Equipo azul' : 'Equipo rojo'}</strong>
        <em className={t.win ? 'up' : 'down'}>{t.win ? 'Victoria' : 'Derrota'}</em>
        <span>
          {total((p) => p.k)} / {total((p) => p.d)} / {total((p) => p.a)}
        </span>
        <span>{(total((p) => p.gold) / 1000).toFixed(1)} k de oro</span>
        <span>{objectives.join(' · ')}</span>
        {bans.length > 0 && version && (
          <span className="mv-bans">
            Bloqueos
            {bans.map((c, i) => (
              <img key={i} src={img.square(version, c.id)} width={22} height={22} alt={c.name} title={c.name} />
            ))}
          </span>
        )}
      </header>
      <div className="mv-row mv-cols" aria-hidden="true">
        <span>Jugador</span>
        {tab === 'resumen' ? (
          <>
            <span>Puesto</span>
            <span className="mv-rank">Rango</span>
            <span>Objetos</span>
            <span>KDA</span>
            <span className="mv-cs">Súbditos</span>
            <span>Daño</span>
          </>
        ) : (
          <>
            <span>Daño</span>
            <span>Recibido</span>
            <span>Curación</span>
            <span>Oro</span>
            <span>{wards ? 'Guardianes' : 'Visión'}</span>
          </>
        )}
      </div>
      {rows.map((p) => {
        const ch = champs?.byKey[p.championKey];
        const spells = p.spells.map((s) => SPELL_BY_KEY[s]).filter(Boolean);
        const place = places.get(p.participantId)!;
        const rank = rankOf(p.riotId);
        const name = p.riotId.split('#')[0] || 'Oculto';
        const openable = Boolean(onSelectPlayer && !p.isMe && p.riotId.includes('#'));
        return (
          <div key={p.participantId} className={cx('mv-row', p.isMe && 'me')}>
            <span className="mv-who">
              <span className="lvl-pic">
                {ch && version ? <img src={img.square(version, ch.id)} width={42} height={42} alt="" /> : <i style={{ width: 42, height: 42 }} />}
                <b>{p.level}</b>
              </span>
              {version && (
                <span className="spell-col">
                  {spells.slice(0, 2).map((s) => (
                    <img key={s.id} src={img.spell(version, s.id)} width={20} height={20} alt={s.name} title={s.name} />
                  ))}
                </span>
              )}
              <span className="mv-name">
                {openable ? (
                  <button type="button" onClick={() => onSelectPlayer!(p.riotId)} title={`Ver el perfil de ${p.riotId}`}>
                    {name}
                  </button>
                ) : (
                  <strong>{name}</strong>
                )}
                <small>
                  {ch?.name ?? 'Campeón'}
                  {p.isMe && <em> · {focusLabel}</em>}
                </small>
              </span>
            </span>
            {tab === 'resumen' ? (
              <>
                <span>{real && <b className={cx('place', place.badge?.toLowerCase())} title={`${place.score.toFixed(1)} de 10`}>{placeLabel(place)}</b>}</span>
                <span className="mv-rank" title={rank === undefined ? undefined : rankLabel(rank)}>
                  {rank ? (
                    <>
                      <img src={img.rankCrest(rank.tier)} width={28} height={28} alt="" />
                      {shortRank(rank)}
                    </>
                  ) : rank === null ? (
                    <small>Sin rango</small>
                  ) : null}
                </span>
                <ItemCells items={p.items} trinket={p.trinket || undefined} version={version} size={26} row />
                <span className="mv-num">
                  <strong>
                    {p.k} / {p.d} / {p.a}
                  </strong>
                  <small>
                    {((p.k + p.a) / Math.max(1, p.d)).toFixed(1)} · {pct(t.kills > 0 ? Math.min(1, (p.k + p.a) / t.kills) : 0)}
                  </small>
                </span>
                <span className="mv-num mv-cs">
                  <strong>{p.cs}</strong>
                  <small>{(p.cs / mins).toFixed(1)}/min</small>
                </span>
                <Bar value={p.damage} max={top((x) => x.damage)} tone={tone} />
              </>
            ) : (
              <>
                <Bar value={p.damage} max={top((x) => x.damage)} tone={tone} />
                <Bar value={p.damageTaken} max={top((x) => x.damageTaken)} tone="muted" />
                <Bar value={p.heal} max={top((x) => x.heal)} tone="ok" />
                <Bar value={p.gold} max={top((x) => x.gold)} tone="gold" />
                <span className="mv-num">
                  <strong>{p.vision}</strong>
                </span>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
