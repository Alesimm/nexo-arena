import { useEffect, useRef, useState } from 'react';
import { fetchOpggPicks, type OpggSynergyPick } from '../bridge/client';
import { LANE_ROLE } from '../core/live';
import { NOTE_MAX, noteKey } from '../core/notes';
import { PARTNER_LANE, rankPartners } from '../core/partners';
import { LANE_POS_LABEL, LANE_POSITIONS, type LanePos } from '../core/roles';
import { img, useChampions, type Champ } from '../data/ddragon';
import { saveNote, useApp } from '../store/store';
import { cx, RoleIcon } from './kit';

/** Con quién gana más este campeón, según la línea del compañero. */
export function PartnersCard({ champ, lane }: { champ: Champ; lane: LanePos }) {
  const { data: champs } = useChampions();
  const [partner, setPartner] = useState<LanePos>(PARTNER_LANE[lane]);
  const [rows, setRows] = useState<OpggSynergyPick[] | null>(null);

  useEffect(() => setPartner(PARTNER_LANE[lane]), [lane]);
  useEffect(() => {
    if (partner === lane) return;
    let alive = true;
    setRows(null);
    void fetchOpggPicks(LANE_ROLE[partner], champ.id, LANE_ROLE[lane]).then((d) => alive && setRows(rankPartners(d?.synergies ?? [])));
    return () => {
      alive = false;
    };
  }, [champ.id, lane, partner]);

  return (
    <div className="blitz-box partners">
      <div className="row between center-y gap-s">
        <div className="blitz-sec-label">Mejores compañeros</div>
        <div className="lane-pick" role="group" aria-label="Línea del compañero">
          {LANE_POSITIONS.filter((p) => p !== lane).map((p) => (
            <button key={p} type="button" className={cx(p === partner && 'on')} aria-pressed={p === partner} title={LANE_POS_LABEL[p]} onClick={() => setPartner(p)}>
              <RoleIcon role={LANE_ROLE[p]} size={15} />
              {p === partner && LANE_POS_LABEL[p]}
            </button>
          ))}
        </div>
      </div>
      {rows === null ? (
        <p className="muted">Buscando compañeros…</p>
      ) : !rows.length ? (
        <p className="muted">Sin partidas suficientes para esta pareja de líneas.</p>
      ) : (
        <ol>
          {rows.map((r) => {
            const c = champs?.byKey[r.championId];
            return (
              <li key={r.championId}>
                {c && champs ? <img src={img.square(champs.version, c.id)} width={30} height={30} alt="" /> : <i />}
                <strong>{c?.name ?? r.name}</strong>
                <small>{r.play.toLocaleString('es')} partidas</small>
                <em>{(r.winRate * 100).toFixed(1)}%</em>
              </li>
            );
          })}
        </ol>
      )}
      {rows && rows.length > 0 && <small className="muted">Ordenados por victorias, dando más peso a las parejas con más partidas.</small>}
    </div>
  );
}

function NoteField({ id, label, placeholder }: { id: string; label: string; placeholder: string }) {
  const saved = useApp().notes[id] ?? '';
  const [text, setText] = useState(saved);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  // Si la nota cambia por fuera (otra ventana, copia restaurada) y no se está escribiendo, se actualiza.
  useEffect(() => {
    if (pending.current === null) setText(saved);
  }, [saved]);
  const flush = () => {
    window.clearTimeout(timer.current);
    if (pending.current !== null) saveNote(id, pending.current);
    pending.current = null;
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);

  return (
    <label className="note">
      <span>{label}</span>
      <textarea
        rows={3}
        value={text}
        maxLength={NOTE_MAX}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          pending.current = e.target.value;
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(flush, 600);
        }}
        onBlur={flush}
      />
    </label>
  );
}

/** Notas que escribes tú. En el overlay solo se leen: ahí el teclado pertenece al juego. */
export function NotesCard({ champ, rival }: { champ: Champ; rival?: Champ }) {
  const notes = useApp().notes;
  const readOnly = window.location.hash.startsWith('#/overlay');
  const own = noteKey(champ.id);
  const vs = rival ? noteKey(champ.id, rival.id) : null;
  if (readOnly) {
    const list = [vs && notes[vs] ? { title: `Contra ${rival!.name}`, text: notes[vs] } : null, notes[own] ? { title: champ.name, text: notes[own] } : null].filter((x) => x !== null);
    if (!list.length) return null;
    return (
      <div className="blitz-box notes">
        <div className="blitz-sec-label">Tus notas</div>
        {list.map((n) => (
          <p key={n.title}>
            <strong>{n.title}</strong>
            {n.text}
          </p>
        ))}
      </div>
    );
  }
  return (
    <div className="blitz-box notes">
      <div className="blitz-sec-label">Tus notas</div>
      {vs && rival && <NoteField key={vs} id={vs} label={`Contra ${rival.name}`} placeholder="Qué te funcionó, cuándo pelear, qué evitar…" />}
      <NoteField key={own} id={own} label={`Con ${champ.name}`} placeholder="Combos, objetivos de línea, recordatorios…" />
      <small className="muted">Se guardan solas y también se ven en el panel dentro de la partida.</small>
    </div>
  );
}
