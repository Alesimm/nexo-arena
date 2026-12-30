import { useEffect, useRef, useState } from 'react';
import type { LcuMatchDetail, LcuMatchDetailPlayer, LcuMatchItem } from '../bridge/client';
import { queueName } from '../core/matchFormat';
import { countsWards } from '../core/postGame';
import { copyMatchSummaryPng, downloadMatchSummaryPng } from '../core/matchExport';
import { img, type ChampData } from '../data/ddragon';
import { SPELL_BY_KEY } from '../data/meta';
import { Btn, cx, pct, plural, Segmented } from './kit';

type Tab = 'score' | 'econ';

const hide = (e: { currentTarget: HTMLImageElement }) => {
  e.currentTarget.style.visibility = 'hidden';
};

/** Una fila de seis objetos, siempre en las mismas casillas. El talismán va aparte: no todas las fuentes lo dan. */
export function ItemRow({ items, trinket, version, size = 26 }: { items: number[]; trinket?: number; version: string | null; size?: number }) {
  const last = trinket ?? items[6];
  const cells = [...Array.from({ length: 6 }, (_, i) => items[i] ?? 0), ...(last === undefined ? [] : [last])];
  return (
    <span className={cx('item-row', last !== undefined && 'trinket')}>
      {cells.map((id, i) => (id > 0 && version ? <img key={i} src={img.item(version, id)} width={size} height={size} alt="" loading="lazy" onError={hide} /> : <i key={i} style={{ width: size, height: size }} />))}
    </span>
  );
}

function Bar({ value, max, tone }: { value: number; max: number; tone: string }) {
  return (
    <span className="md-bar">
      <b>{value.toLocaleString('es')}</b>
      <i>
        <u className={tone} style={{ width: `${Math.max(2, Math.round((value / Math.max(1, max)) * 100))}%` }} />
      </i>
    </span>
  );
}

/** Lo que pasó en una partida: los diez jugadores, sus objetos y los objetivos de cada equipo. */
export function MatchDetail({
  match,
  champs,
  load,
  focusLabel = 'Tú',
  onSelectPlayer,
}: {
  match: LcuMatchItem;
  champs: ChampData | null;
  load: (match: LcuMatchItem) => Promise<LcuMatchDetail>;
  focusLabel?: string;
  onSelectPlayer?: (riotId: string) => void;
}) {
  const [state, setState] = useState<{ detail: LcuMatchDetail | null; error: string | null }>({ detail: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('score');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let alive = true;
    setState({ detail: null, error: null });
    loadRef.current(match)
      .then((detail) => alive && setState({ detail, error: null }))
      .catch((e: Error) => alive && setState({ detail: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [match.id, attempt]);

  useEffect(() => {
    if (!note) return;
    const id = window.setTimeout(() => setNote(null), 3200);
    return () => window.clearTimeout(id);
  }, [note]);

  const { detail, error } = state;
  if (error) {
    return (
      <div className="md md-msg">
        <p>{error}</p>
        <Btn small onClick={() => setAttempt((n) => n + 1)}>
          Reintentar
        </Btn>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="md md-msg" role="status">
        <span className="btn-spin" aria-hidden="true" />
        <p>Cargando los diez jugadores…</p>
      </div>
    );
  }

  const version = champs?.version ?? null;
  const top = (pick: (p: LcuMatchDetailPlayer) => number) => Math.max(1, ...detail.players.map(pick));
  const max = { damage: top((p) => p.damage), taken: top((p) => p.damageTaken), heal: top((p) => p.heal), gold: top((p) => p.gold) };
  const mins = Math.max(1, detail.durationSec / 60);
  const trinkets = detail.players.some((p) => p.trinket > 0);
  const wardsOnly = countsWards(detail.players);
  const mine = detail.players.find((p) => p.isMe)?.teamId ?? 100;
  const { blue, red } = detail.teams;

  const share = async (how: 'copy' | 'save') => {
    if (busy) return;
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

  const team = (id: 100 | 200) => {
    const t = id === 100 ? blue : red;
    const rows = detail.players.filter((p) => p.teamId === id);
    const objectives = [
      plural(t.towers, 'torre'),
      t.dragons > 0 && plural(t.dragons, 'dragón', 'dragones'),
      t.barons > 0 && plural(t.barons, 'barón', 'barones'),
      t.heralds > 0 && plural(t.heralds, 'heraldo'),
      t.inhibs > 0 && plural(t.inhibs, 'inhibidor', 'inhibidores'),
    ].filter(Boolean);
    const bans = t.bans.map((key) => champs?.byKey[key]).filter((c) => c !== undefined);
    return (
      <section key={id} className={cx('md-team', id === 200 && 'red', trinkets && 'trinkets')}>
        <header className={cx('md-row', tab, 'md-head')}>
          <span className="md-title">
            <strong>{id === 100 ? 'Equipo azul' : 'Equipo rojo'}</strong>
            <em className={t.win ? 'up' : 'down'}>{t.win ? 'Victoria' : 'Derrota'}</em>
          </span>
          {tab === 'score' ? (
            <>
              <span>KDA</span>
              <span>Daño</span>
              <span>Súbditos</span>
              <span className="md-vis">Visión</span>
              <span>Objetos</span>
            </>
          ) : (
            <>
              <span>Daño</span>
              <span>Recibido</span>
              <span>Curación</span>
              <span>Oro</span>
            </>
          )}
        </header>
        {rows.map((p) => {
          const ch = champs?.byKey[p.championKey];
          const spells = p.spells.map((s) => SPELL_BY_KEY[s]).filter(Boolean);
          const part = t.kills > 0 ? (p.k + p.a) / t.kills : 0;
          const openable = Boolean(onSelectPlayer && !p.isMe && p.riotId.includes('#'));
          return (
            <div key={p.participantId} className={cx('md-row', tab, p.isMe && 'me')}>
              <span className="md-who">
                <span className="lvl-pic">
                  {ch && version ? <img src={img.square(version, ch.id)} width={36} height={36} alt="" /> : <i />}
                  <b>{p.level}</b>
                </span>
                {version && (
                  <span className="spell-col">
                    {spells.slice(0, 2).map((s) => (
                      <img key={s.id} src={img.spell(version, s.id)} width={17} height={17} alt={s.name} title={s.name} />
                    ))}
                  </span>
                )}
                <span className="md-name">
                  {openable ? (
                    <button type="button" onClick={() => onSelectPlayer!(p.riotId)} title={`Ver el perfil de ${p.riotId}`}>
                      {p.riotId.split('#')[0]}
                    </button>
                  ) : (
                    <strong>{p.riotId.split('#')[0] || 'Oculto'}</strong>
                  )}
                  <small>
                    {ch?.name ?? 'Campeón'}
                    {p.isMe && <em> · {focusLabel}</em>}
                  </small>
                </span>
              </span>
              {tab === 'score' ? (
                <>
                  <span className="md-num">
                    <strong>
                      {p.k}/{p.d}/{p.a}
                    </strong>
                    <small>
                      {((p.k + p.a) / Math.max(1, p.d)).toFixed(1)} · {pct(part)}
                    </small>
                  </span>
                  <Bar value={p.damage} max={max.damage} tone={id === 100 ? 'blue' : 'red'} />
                  <span className="md-num">
                    <strong>{p.cs}</strong>
                    <small>{(p.cs / mins).toFixed(1)}/min</small>
                  </span>
                  <span className="md-num md-vis">
                    <strong>{p.vision}</strong>
                    <small>{wardsOnly ? 'guardianes' : 'puntos'}</small>
                  </span>
                  <ItemRow items={p.items} trinket={trinkets ? p.trinket : undefined} version={version} size={24} />
                </>
              ) : (
                <>
                  <Bar value={p.damage} max={max.damage} tone={id === 100 ? 'blue' : 'red'} />
                  <Bar value={p.damageTaken} max={max.taken} tone="muted" />
                  <Bar value={p.heal} max={max.heal} tone="ok" />
                  <Bar value={p.gold} max={max.gold} tone="gold" />
                </>
              )}
            </div>
          );
        })}
        <footer className="md-foot">
          <span>{objectives.join(' · ')}</span>
          {bans.length > 0 && version && (
            <span className="md-bans">
              Bloqueos
              {bans.map((c, i) => (
                <img key={i} src={img.square(version, c.id)} width={20} height={20} alt={c.name} title={c.name} />
              ))}
            </span>
          )}
        </footer>
      </section>
    );
  };

  const versus = (label: string, a: number, b: number, fmt: (n: number) => string = String) => (
    <div className="md-versus">
      <b>{fmt(a)}</b>
      <span>
        <small>{label}</small>
        <i>
          <u style={{ width: `${a + b > 0 ? (a / (a + b)) * 100 : 50}%` }} />
        </i>
      </span>
      <b>{fmt(b)}</b>
    </div>
  );

  return (
    <div className="md">
      <div className="md-tools">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'score', label: 'Marcador' },
            { value: 'econ', label: 'Daño y economía' },
          ]}
        />
        <div className="md-versus-row">
          {versus('Asesinatos', blue.kills, red.kills)}
          {versus('Oro', blue.gold, red.gold, (n) => `${(n / 1000).toFixed(1)} k`)}
        </div>
        <div className="row gap-s">
          {note && (
            <small className="muted" role="status">
              {note}
            </small>
          )}
          <Btn small kind="ghost" disabled={busy} onClick={() => void share('copy')} title="Copia un resumen en imagen, listo para pegar en un chat">
            Copiar imagen
          </Btn>
          <Btn small kind="ghost" disabled={busy} onClick={() => void share('save')}>
            Guardar
          </Btn>
        </div>
      </div>
      {team(mine)}
      {team(mine === 100 ? 200 : 100)}
    </div>
  );
}
