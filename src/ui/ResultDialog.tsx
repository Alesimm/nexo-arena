import { useMemo, useState } from 'react';
import { applyDetection, useBridge } from '../bridge/client';
import { suggestMvp } from '../core/stats';
import { ROLE_LABEL, type GameSide, type Player, type SidePlayer } from '../core/types';
import { useChampions } from '../data/ddragon';
import { useApp } from '../store/store';
import { Avatar, ChampSelect, playerName } from './bits';
import { Btn, cx, Field, Modal, RoleIcon } from './kit';

export interface ResultOutput {
  winner: 0 | 1;
  sides: [GameSide, GameSide];
  durationMin?: number;
  mvpId?: string;
  notes?: string;
  source: 'manual' | 'live';
  externalId?: string;
}

export interface ResultInitial {
  winner?: 0 | 1;
  durationMin?: number;
  mvpId?: string;
  notes?: string;
  source?: 'manual' | 'live';
  externalId?: string;
  openDetails?: boolean;
  /** En modo edición no se ofrece importar otra partida detectada del cliente. */
  editing?: boolean;
  note?: string;
}

const numOrUndef = (v: string) => (v === '' ? undefined : Math.max(0, Math.round(Number(v)) || 0));

/** Registro o edición del resultado de una partida: ganador obligatorio, detalles opcionales. */
export function ResultDialog({
  title,
  sides: initialSides,
  players,
  banned = [],
  initial,
  submitLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  sides: [GameSide, GameSide];
  players: Player[];
  banned?: string[];
  initial?: ResultInitial;
  submitLabel?: string;
  onSubmit: (r: ResultOutput) => void;
  onClose: () => void;
}) {
  const app = useApp();
  const bridge = useBridge();
  const { data: champs } = useChampions();
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const [sides, setSides] = useState(initialSides);
  const [winner, setWinner] = useState<0 | 1 | null>(initial?.winner ?? null);
  const [duration, setDuration] = useState(initial?.durationMin != null ? String(initial.durationMin) : '');
  const [mvp, setMvp] = useState(() => initial?.mvpId ?? (initial?.editing ? '' : suggestMvp(initialSides, initial?.winner ?? null) ?? ''));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [details, setDetails] = useState(Boolean(initial?.openDetails || initial?.editing));
  const [imported, setImported] = useState<{ externalId?: string; note: string } | null>(
    initial?.note ? { externalId: initial.externalId, note: initial.note } : initial?.externalId ? { externalId: initial.externalId, note: '' } : null,
  );

  // Solo se ofrece una partida detectada reciente y que no se haya registrado ya.
  const det =
    !initial?.editing &&
    bridge?.result &&
    Date.now() - bridge.result.at < 6 * 3600_000 &&
    !app.games.some((g) => g.externalId && g.externalId === bridge.result!.gameId)
      ? bridge.result
      : null;

  const patch = (si: number, pi: number, change: Partial<SidePlayer>) =>
    setSides((prev) => prev.map((s, i) => (i === si ? { ...s, players: s.players.map((p, j) => (j === pi ? { ...p, ...change } : p)) } : s)) as [GameSide, GameSide]);

  const useDetected = () => {
    if (!det) return;
    const out = applyDetection(sides, det, players, champs);
    if (!out.matched) {
      setImported({ note: 'Ningún jugador de esta partida coincide con los Riot ID detectados. Revisa los Riot ID en los perfiles.' });
      return;
    }
    setSides(out.sides);
    if (out.winner != null) setWinner(out.winner);
    if (det.durationSec) setDuration(String(Math.round(det.durationSec / 60)));
    const suggested = suggestMvp(out.sides, out.winner ?? winner);
    if (suggested && !mvp) setMvp(suggested);
    setDetails(true);
    const total = sides[0].players.length + sides[1].players.length;
    setImported({
      externalId: det.gameId ?? undefined,
      note: `Datos importados de ${out.matched} de ${total} jugadores.${out.unmatched.length ? ` Sin registrar en la app: ${out.unmatched.join(', ')}.` : ''}${out.winner == null ? ' No se pudo deducir el ganador: márcalo a mano.' : ''}`,
    });
  };

  const suggestedMvp = useMemo(() => suggestMvp(sides, winner), [sides, winner]);
  const bannedPicked = sides.flatMap((s) => s.players).filter((p) => p.championId && banned.includes(p.championId));
  const allPlayers = sides.flatMap((s) => s.players);

  return (
    <Modal
      wide
      title={title}
      onClose={onClose}
      footer={
        <>
          <Btn kind="ghost" onClick={onClose}>
            Cancelar
          </Btn>
          <Btn
            kind="primary"
            disabled={winner == null}
            onClick={() =>
              winner != null &&
              onSubmit({
                winner,
                sides,
                durationMin: numOrUndef(duration),
                mvpId: mvp || undefined,
                notes: notes.trim() || undefined,
                source: imported?.externalId || initial?.source === 'live' ? 'live' : 'manual',
                externalId: imported?.externalId ?? initial?.externalId,
              })
            }
          >
            {submitLabel ?? 'Confirmar resultado'}
          </Btn>
        </>
      }
    >
      {det && !imported && (
        <div className="notice live">
          <div>
            <strong>Partida detectada en el cliente de LoL</strong>
            <span>
              Ganó el lado {det.winnerTeam === 100 ? 'azul' : 'rojo'}
              {det.durationSec ? ` · ${Math.round(det.durationSec / 60)} min` : ''}
              {det.isCustom ? ' · personalizada' : ''}
              {det.source === 'live' ? ' · solo KDA y súbditos' : ''}
            </span>
          </div>
          <Btn kind="primary" small onClick={useDetected}>
            Usar estos datos
          </Btn>
        </div>
      )}
      {imported?.note && <div className={cx('notice', imported.externalId ? 'ok' : 'warn')}>{imported.note}</div>}

      <p className="field-label">¿Quién ganó?</p>
      <div className="winner-pick">
        {sides.map((s, i) => (
          <button key={i} type="button" className={cx('winner-btn', i === 0 ? 'blue' : 'red', winner === i && 'on')} aria-pressed={winner === i} onClick={() => setWinner(i as 0 | 1)}>
            <small>{i === 0 ? 'Lado azul' : 'Lado rojo'}</small>
            <strong>{s.name}</strong>
            <span>{winner === i ? 'Victoria' : 'Marcar victoria'}</span>
          </button>
        ))}
      </div>

      <div className="row gap wrap result-meta">
        <label className="field inline">
          <span className="field-label">Duración (min)</span>
          <input type="number" min={0} inputMode="numeric" value={duration} onChange={(e) => setDuration(e.target.value)} style={{ width: 90 }} />
        </label>
        <label className="field inline">
          <span className="field-label">MVP</span>
          <select value={mvp} onChange={(e) => setMvp(e.target.value)}>
            <option value="">Sin MVP</option>
            {allPlayers.map((sp) => (
              <option key={sp.playerId} value={sp.playerId}>
                {playerName(byId.get(sp.playerId))}
              </option>
            ))}
          </select>
        </label>
        {suggestedMvp && suggestedMvp !== mvp && (
          <Btn kind="ghost" small onClick={() => setMvp(suggestedMvp)}>
            Sugerir MVP ({playerName(byId.get(suggestedMvp))})
          </Btn>
        )}
        <Btn kind="ghost" small onClick={() => setDetails((d) => !d)}>
          {details ? 'Ocultar campeones y KDA' : 'Añadir campeones y KDA'}
        </Btn>
      </div>

      <Field label="Notas de la partida (opcional)">
        <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={160} placeholder="Ej. Remontada tras Barón, sin tiradores, revancha…" />
      </Field>

      {details && (
        <div className="result-grid">
          {sides.map((s, si) => (
            <div key={si} className={cx('result-side', si === 0 ? 'blue' : 'red')}>
              <h4>{s.name}</h4>
              {s.players.map((sp, pi) => (
                <div key={sp.playerId} className="result-row">
                  <Avatar player={byId.get(sp.playerId)} size={28} />
                  <span className="result-name">
                    {playerName(byId.get(sp.playerId))}
                    {sp.role && (
                      <small>
                        <RoleIcon role={sp.role} size={12} /> {ROLE_LABEL[sp.role] ?? sp.role}
                      </small>
                    )}
                  </span>
                  <ChampSelect compact value={sp.championId} onChange={(id) => patch(si, pi, { championId: id })} />
                  <span className="kda-inputs">
                    {(['k', 'd', 'a'] as const).map((f) => (
                      <input key={f} type="number" min={0} inputMode="numeric" aria-label={f === 'k' ? 'Asesinatos' : f === 'd' ? 'Muertes' : 'Asistencias'} placeholder={f.toUpperCase()} value={sp[f] ?? ''} onChange={(e) => patch(si, pi, { [f]: numOrUndef(e.target.value) })} />
                    ))}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {bannedPicked.length > 0 && <div className="notice warn">Hay campeones vetados en este torneo entre los elegidos. Revisa antes de confirmar.</div>}
    </Modal>
  );
}
