import { useEffect, useMemo, useRef, useState } from 'react';
import { sample, shuffle, uid } from '../core/rng';
import { assignRoles, sortByRole } from '../core/teams';
import { ROLE_LABEL, type Player, type Team } from '../core/types';
import { TEAM_NAMES } from '../data/content';
import { Avatar, playerName, Wheel } from './bits';
import { Btn, cx, RoleIcon } from './kit';

interface Bucket {
  id: string;
  name: string;
  hue: number;
  playerIds: string[];
}

function makeBuckets(teamCount: number, customNames?: string[]): Bucket[] {
  const names = customNames?.length === teamCount ? customNames : teamCount === 2 ? ['Equipo Azul', 'Equipo Rojo'] : sample(TEAM_NAMES, teamCount);
  return Array.from({ length: teamCount }, (_, i) => ({
    id: uid(),
    name: names[i] ?? `Equipo ${i + 1}`,
    hue: teamCount === 2 ? (i === 0 ? 215 : 352) : Math.round((360 / teamCount) * i + 18) % 360,
    playerIds: [],
  }));
}

/**
 * Ruleta visual e interactiva para sortear jugadores uno a uno en equipos (5v5, 1v1–5v5, torneos).
 */
export function TeamWheelDrawer({
  players,
  teamCount,
  teamSize,
  roleSet,
  roleMode,
  onComplete,
}: {
  players: Player[];
  teamCount: number;
  teamSize: number;
  roleSet: string[];
  roleMode: 'none' | 'random' | 'preference';
  onComplete: (teams: Team[]) => void;
}) {
  const totalSlots = teamCount * teamSize;
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const [pool, setPool] = useState<string[]>(() => players.map((p) => p.id));
  const [buckets, setBuckets] = useState<Bucket[]>(() => makeBuckets(teamCount));
  const [lastPick, setLastPick] = useState<{ player: Player; teamName: string; hue: number } | null>(null);
  const [fast, setFast] = useState(true);
  const [sound, setSound] = useState(true);
  const [autoRunning, setAutoRunning] = useState(false);
  const autoRef = useRef<number | undefined>(undefined);

  // Reinicia si cambia la cantidad de equipos, tamaño o lista base de jugadores.
  const sig = `${teamCount}-${teamSize}-${players.map((p) => p.id).join(',')}`;
  const prevSig = useRef(sig);
  useEffect(() => {
    if (prevSig.current === sig) return;
    prevSig.current = sig;
    window.clearInterval(autoRef.current);
    setAutoRunning(false);
    setPool(players.map((p) => p.id));
    setBuckets(makeBuckets(teamCount));
    setLastPick(null);
  }, [sig, players, teamCount]);

  useEffect(() => () => window.clearInterval(autoRef.current), []);

  const assignedCount = buckets.reduce((s, b) => s + b.playerIds.length, 0);
  const done = assignedCount >= totalSlots || pool.length === 0;
  // Reparto en ronda: Equipo 1 -> Equipo 2 -> ... para que todos se llenen parejos.
  const nextTeamIdx = buckets.reduce((best, b, i) => (b.playerIds.length < buckets[best].playerIds.length ? i : best), 0);
  const nextTeam = buckets[nextTeamIdx];

  const finalize = (filled: Bucket[]) => {
    const out: Team[] = filled.map((b) => {
      const gen = b.playerIds.map((id) => {
        const p = byId.get(id);
        return { id, rating: p?.rating ?? 1000, roles: p?.roles ?? [] };
      });
      const roles = assignRoles(gen, roleSet, roleMode).roles;
      const ordered = sortByRole(b.playerIds, roles, roleSet);
      return {
        id: b.id,
        name: teamSize === 1 ? playerName(byId.get(ordered[0])) : b.name,
        hue: b.hue,
        playerIds: ordered,
        roles,
      };
    });
    onComplete(out);
  };

  const assignIndex = (poolIndex: number) => {
    const pickedId = pool[poolIndex];
    if (!pickedId || done) return;
    const pickedPlayer = byId.get(pickedId);
    const nextPool = pool.filter((_, i) => i !== poolIndex);
    const nextBuckets = buckets.map((b, i) => (i === nextTeamIdx ? { ...b, playerIds: [...b.playerIds, pickedId] } : b));
    setPool(nextPool);
    setBuckets(nextBuckets);
    if (pickedPlayer) setLastPick({ player: pickedPlayer, teamName: nextTeam.name, hue: nextTeam.hue });
    if (assignedCount + 1 >= totalSlots || nextPool.length === 0) {
      finalize(nextBuckets);
    }
  };

  const startAutoDraw = () => {
    if (done || autoRunning) return;
    setAutoRunning(true);
    let curPool = shuffle(pool);
    let curBuckets = buckets.map((b) => ({ ...b, playerIds: [...b.playerIds] }));
    let count = assignedCount;
    window.clearInterval(autoRef.current);
    autoRef.current = window.setInterval(() => {
      if (count >= totalSlots || curPool.length === 0) {
        window.clearInterval(autoRef.current);
        setAutoRunning(false);
        finalize(curBuckets);
        return;
      }
      const tidx = curBuckets.reduce((best, b, i) => (b.playerIds.length < curBuckets[best].playerIds.length ? i : best), 0);
      const pid = curPool[0];
      curPool = curPool.slice(1);
      curBuckets = curBuckets.map((b, i) => (i === tidx ? { ...b, playerIds: [...b.playerIds, pid] } : b));
      count++;
      const p = byId.get(pid);
      setPool(curPool);
      setBuckets(curBuckets);
      if (p) setLastPick({ player: p, teamName: curBuckets[tidx].name, hue: curBuckets[tidx].hue });
      if (count >= totalSlots || curPool.length === 0) {
        window.clearInterval(autoRef.current);
        setAutoRunning(false);
        finalize(curBuckets);
      }
    }, 340);
  };

  const reset = () => {
    window.clearInterval(autoRef.current);
    setAutoRunning(false);
    setPool(players.map((p) => p.id));
    setBuckets(makeBuckets(teamCount));
    setLastPick(null);
  };

  return (
    <div className="tw-layout">
      <div className="tw-stage">
        <div className="tw-banner">
          {done ? (
            <strong>¡Equipos completos! ({totalSlots} jugadores sorteados)</strong>
          ) : (
            <>
              <span className="tw-dot" style={{ background: `hsl(${nextTeam.hue} 70% 56%)` }} />
              <span>
                Siguiente hueco: <strong>{nextTeam.name}</strong> ({nextTeam.playerIds.length + 1}/{teamSize})
              </span>
            </>
          )}
        </div>

        {!done && (
          <Wheel
            key={pool.join(',')}
            size={300}
            fast={fast}
            sound={sound}
            actionLabel={`Girar para ${nextTeam.name}`}
            entries={pool.map((id) => ({ label: playerName(byId.get(id)), weight: 1 }))}
            onResult={assignIndex}
          />
        )}

        {lastPick && (
          <div className="tw-pick" style={{ borderColor: `hsl(${lastPick.hue} 65% 55%)` }}>
            <Avatar player={lastPick.player} size={36} />
            <div>
              <strong>{playerName(lastPick.player)}</strong>
              <small>entra en {lastPick.teamName}</small>
            </div>
          </div>
        )}

        <div className="row gap wrap center">
          {!done && (
            <Btn kind="primary" small onClick={startAutoDraw} disabled={autoRunning}>
              {autoRunning ? 'Sorteando…' : 'Sortear todos rápido'}
            </Btn>
          )}
          <Btn small kind="ghost" onClick={() => setFast((f) => !f)}>
            {fast ? 'Velocidad: rápida' : 'Velocidad: clásica'}
          </Btn>
          <Btn small kind="ghost" onClick={() => setSound((s) => !s)}>
            {sound ? 'Sonido: sí' : 'Sonido: no'}
          </Btn>
          {assignedCount > 0 && (
            <Btn small kind="ghost" onClick={reset}>
              Reiniciar ruleta
            </Btn>
          )}
        </div>
        {done && pool.length > 0 && (
          <p className="muted center-text">En el banquillo: {pool.map((id) => playerName(byId.get(id))).join(', ')}</p>
        )}
      </div>

      <div className="tw-teams">
        {buckets.map((b, bi) => {
          const avg = b.playerIds.length ? Math.round(b.playerIds.reduce((s, id) => s + (byId.get(id)?.rating ?? 1000), 0) / b.playerIds.length) : 0;
          const active = !done && bi === nextTeamIdx;
          return (
            <div key={b.id} className={cx('team-card tw-card', active && 'tw-next')} style={{ '--hue': b.hue } as React.CSSProperties}>
              <div className="team-card-head">
                <span className="seed">{bi + 1}</span>
                <strong>{b.name}</strong>
                <small>{avg ? `${avg} pts` : `${b.playerIds.length}/${teamSize}`}</small>
              </div>
              {Array.from({ length: teamSize }, (_, slotIdx) => {
                const pid = b.playerIds[slotIdx];
                const p = pid ? byId.get(pid) : undefined;
                const role = roleMode !== 'none' ? roleSet[slotIdx] : undefined;
                return p ? (
                  <div key={pid} className="team-player tw-filled">
                    <Avatar player={p} size={28} />
                    <span>{playerName(p)}</span>
                    {role && (
                      <small>
                        <RoleIcon role={role} size={14} /> {ROLE_LABEL[role] ?? role}
                      </small>
                    )}
                  </div>
                ) : (
                  <div key={`empty-${slotIdx}`} className={cx('tw-slot', active && slotIdx === b.playerIds.length && 'next')}>
                    <span>{active && slotIdx === b.playerIds.length ? 'Girando para este hueco…' : `Hueco ${slotIdx + 1}`}</span>
                    {role && <small>{ROLE_LABEL[role] ?? role}</small>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
