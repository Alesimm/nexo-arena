import { useMemo, useState } from 'react';
import { dismissDetectedResult, sidesFromDetection, useBridge } from '../bridge/client';
import { classifyMatchWorth } from '../core/live';
import { sample } from '../core/rng';
import { assignRoles, generateTeams, sortByRole, type GenPlayer } from '../core/teams';
import type { GameSide, PendingMatch, Player } from '../core/types';
import { TEAM_NAMES } from '../data/content';
import { useChampions } from '../data/ddragon';
import { recordGame, setPending, useApp } from '../store/store';
import { Avatar, Celebration, PlayerPicker, playerName, VsBoard } from '../ui/bits';
import { Btn, Empty, navigate, Panel } from '../ui/kit';
import { ResultDialog, type ResultInitial } from '../ui/ResultDialog';
import { defaultSetup, TeamSetup, type SetupOptions } from '../ui/TeamSetup';

const CLOSERS = ['Bien jugado.', 'GG WP.', 'Así se cierra una partida.', 'El Nexo no se defendió solo.'];

export const toGen = (p: Player): GenPlayer => ({ id: p.id, rating: p.rating, roles: p.roles });

function build(players: Player[], o: SetupOptions): { pending: PendingMatch; bench: string[]; spread: number } {
  const res = generateTeams(players.map(toGen), { teamCount: 2, teamSize: o.teamSize, balance: o.balance, roleSet: o.roleSet, roleMode: o.roleMode });
  const names = o.teamSize === 1 ? res.teams.map((t) => playerName(players.find((p) => p.id === t.playerIds[0]))) : sample(TEAM_NAMES, 2);
  const sides = res.teams.map((t, i) => ({ name: names[i], players: t.playerIds.map((playerId) => ({ playerId, role: t.roles[playerId] })) })) as [GameSide, GameSide];
  return { pending: { teamSize: o.teamSize, gameMode: o.gameMode, sides, startedAt: Date.now() }, bench: res.bench, spread: res.spread };
}

export function QuickMatchPage() {
  const app = useApp();
  const bridge = useBridge();
  const { data: champs } = useChampions();
  const [setup, setSetup] = useState<SetupOptions>(defaultSetup);
  const [selected, setSelected] = useState<string[]>(() => app.players.map((p) => p.id));
  const [bench, setBench] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [swap, setSwap] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [detectedReport, setDetectedReport] = useState<{ sides: [GameSide, GameSide]; teamSize: number; initial: ResultInitial } | null>(null);
  const [finishedId, setFinishedId] = useState<string | null>(null);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);
  const pending = app.pending && !app.pending.tournamentId ? app.pending : null;
  const need = setup.teamSize * 2;
  const freshResult =
    bridge?.result && Date.now() - bridge.result.at < 6 * 3600_000 && !app.games.some((g) => g.externalId && g.externalId === bridge.result!.gameId)
      ? bridge.result
      : null;
  const resultClass = freshResult ? classifyMatchWorth(freshResult, app.players) : null;
  const liveClass = bridge?.live && !bridge.demo
    ? classifyMatchWorth({ isCustom: bridge.lcu.isCustom, queueId: bridge.lcu.queueId, queueName: bridge.lcu.queueName, players: bridge.live.players }, app.players)
    : null;
  const lobbyClass = bridge?.lobby
    ? classifyMatchWorth({ isCustom: bridge.lobby.isCustom, queueId: bridge.lobby.queueId, queueName: bridge.lobby.queueName, players: bridge.lobby.players }, app.players)
    : null;

  const generate = () => {
    try {
      const out = build(app.players.filter((p) => selected.includes(p.id)), setup);
      setPending(out.pending);
      setBench(out.bench);
      setError(null);
      setSwap(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const fromClient = () => {
    if (!bridge?.live) return;
    const out = sidesFromDetection(bridge.live.players, app.players, champs);
    const size = Math.max(out.sides[0].players.length, out.sides[1].players.length);
    if (!size) {
      setError('Ningún jugador de la partida en curso coincide con los Riot ID registrados.');
      return;
    }
    setPending({ teamSize: size, gameMode: setup.gameMode, sides: out.sides, startedAt: Date.now() });
    setError(out.unmatched.length ? `En la partida hay jugadores sin registrar en la app: ${out.unmatched.join(', ')}.` : null);
  };

  const fromLobby = () => {
    if (!bridge?.lobby) return;
    const out = sidesFromDetection(bridge.lobby.players, app.players, champs);
    const size = Math.max(out.sides[0].players.length, out.sides[1].players.length);
    if (!size) {
      setError('Ningún jugador de la sala coincide con los Riot ID registrados. Puedes importarlos primero desde Jugadores.');
      return;
    }
    setPending({ teamSize: size, gameMode: setup.gameMode, sides: out.sides, startedAt: Date.now() });
    setError(out.unmatched.length ? `En la sala hay jugadores sin registrar en la app: ${out.unmatched.join(', ')}.` : null);
  };

  const fromResult = () => {
    if (!freshResult) return;
    const out = sidesFromDetection(freshResult.players, app.players, champs);
    const size = Math.max(out.sides[0].players.length, out.sides[1].players.length);
    if (!size) {
      setError('Ningún jugador de la partida terminada coincide con los Riot ID registrados.');
      return;
    }
    setError(null);
    setDetectedReport({
      sides: out.sides,
      teamSize: size,
      initial: {
        winner: freshResult.winnerTeam === 200 ? 1 : 0,
        durationMin: freshResult.durationSec ? Math.round(freshResult.durationSec / 60) : undefined,
        source: 'live',
        externalId: freshResult.gameId ?? undefined,
        openDetails: true,
        note: out.unmatched.length ? `Datos importados del cliente. Sin registrar en la app: ${out.unmatched.join(', ')}.` : 'Datos importados directamente del cliente de LoL.',
      },
    });
  };

  if (app.players.length < 2) {
    return (
      <Empty title="Faltan jugadores" action={<Btn kind="primary" onClick={() => navigate('jugadores')}>Ir a jugadores</Btn>}>
        Hacen falta al menos dos jugadores para montar una partida.
      </Empty>
    );
  }

  if (pending) {
    const clickPlayer = (id: string) => {
      if (!swap) return setSwap(id);
      if (swap !== id) {
        // Se intercambian las posiciones: cada hueco conserva su rol.
        const sides = pending.sides.map((s) => ({ ...s, players: s.players.map((sp) => (sp.playerId === swap ? { ...sp, playerId: id } : sp.playerId === id ? { ...sp, playerId: swap } : sp)) })) as [GameSide, GameSide];
        setPending({ ...pending, sides });
      }
      setSwap(null);
    };
    const rerollRoles = () => {
      const roleSet = [...new Set(pending.sides.flatMap((s) => s.players.map((sp) => sp.role).filter(Boolean) as string[]))];
      const used = roleSet.length ? roleSet : setup.roleSet;
      const sides = pending.sides.map((s) => {
        const { roles } = assignRoles(s.players.map((sp) => toGen(byId.get(sp.playerId) ?? ({ id: sp.playerId, rating: 1000, roles: [] } as unknown as Player))), used, 'random');
        const order = sortByRole(s.players.map((sp) => sp.playerId), roles, used);
        return { ...s, players: order.map((playerId) => ({ playerId, role: roles[playerId] })) };
      }) as [GameSide, GameSide];
      setPending({ ...pending, sides });
    };
    const totals = pending.sides.map((s) => s.players.reduce((t, sp) => t + (byId.get(sp.playerId)?.rating ?? 1000), 0));

    return (
      <>
        <header className="page-head">
          <div>
            <h1>
              Partida {pending.teamSize}v{pending.teamSize}
            </h1>
            <p className="muted">
              {pending.gameMode} · Diferencia de puntos entre equipos: {Math.abs(totals[0] - totals[1])}
            </p>
          </div>
          <div className="row gap wrap">
            <Btn onClick={() => setPending({ ...pending, sides: [pending.sides[1], pending.sides[0]] })}>Cambiar lados</Btn>
            <Btn onClick={rerollRoles}>Sortear roles</Btn>
            <Btn onClick={generate} disabled={selected.length < pending.teamSize * 2}>
              Volver a sortear equipos
            </Btn>
          </div>
        </header>
        {error && <div className="notice warn">{error}</div>}
        <VsBoard sides={pending.sides} players={app.players} selected={swap} onPlayerClick={clickPlayer} />
        <p className="muted center-text">{swap ? 'Ahora pulsa al jugador con el que quieres intercambiarlo.' : 'Pulsa dos jugadores para intercambiarlos de sitio.'}</p>
        {bench.length > 0 && (
          <p className="muted center-text">
            En el banquillo: {bench.map((id) => playerName(byId.get(id))).join(', ')}
          </p>
        )}
        <div className="row gap center">
          <Btn kind="ghost" onClick={() => setPending(null)}>
            Cancelar partida
          </Btn>
          <Btn kind="primary" onClick={() => setReporting(true)}>
            Registrar resultado
          </Btn>
        </div>
        {reporting && (
          <ResultDialog
            title="Resultado de la partida"
            sides={pending.sides}
            players={app.players}
            onClose={() => setReporting(false)}
            onSubmit={(r) => {
              const id = recordGame({ teamSize: pending.teamSize, gameMode: pending.gameMode, sides: r.sides, winner: r.winner, durationMin: r.durationMin, mvpId: r.mvpId, notes: r.notes, source: r.source, externalId: r.externalId });
              setReporting(false);
              setFinishedId(id);
            }}
          />
        )}
      </>
    );
  }

  const last = finishedId ? app.games.find((g) => g.id === finishedId) : null;
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Partida personalizada</h1>
          <p className="muted">Solo partidas privadas entre amigos · Elige quién juega y la plataforma arma equipos y roles.</p>
        </div>
      </header>
      {bridge?.live && !bridge.demo && liveClass && (
        <div className={liveClass.worthRecording ? 'notice live' : 'notice'}>
          <div>
            <strong>{liveClass.worthRecording ? 'Partida privada entre amigos en curso' : liveClass.label}</strong>
            <span>{liveClass.worthRecording ? liveClass.reason : liveClass.reason}</span>
          </div>
          {liveClass.visibility === 'private' ? (
            <Btn kind="primary" small onClick={fromClient}>
              Crear desde el cliente
            </Btn>
          ) : (
            <Btn small kind="ghost" onClick={() => navigate('vivo')}>
              Ir a En vivo
            </Btn>
          )}
        </div>
      )}
      {!bridge?.live && freshResult && resultClass && (
        <div className={resultClass.worthRecording ? 'notice live' : 'notice'}>
          <div>
            <strong>
              {resultClass.worthRecording ? 'Partida privada entre amigos lista para registrar' : `Última partida omitida · ${resultClass.label}`}
            </strong>
            <span>
              Ganó el lado {freshResult.winnerTeam === 100 ? 'azul' : 'rojo'}
              {freshResult.durationSec ? ` · ${Math.round(freshResult.durationSec / 60)} min` : ''}
              {resultClass.worthRecording ? ` · ${resultClass.matchedFriends} jugadores del grupo.` : ` — ${resultClass.reason}`}
            </span>
          </div>
          <div className="row gap-s">
            {resultClass.worthRecording && (
              <Btn kind="primary" small onClick={fromResult}>
                Registrar partida privada
              </Btn>
            )}
            <Btn kind="ghost" small onClick={() => void dismissDetectedResult()}>
              {resultClass.worthRecording ? 'Descartar' : 'Ocultar'}
            </Btn>
          </div>
        </div>
      )}
      {!bridge?.live && !freshResult && bridge?.lobby && lobbyClass && lobbyClass.visibility === 'private' && bridge.lobby.players.length >= 2 && (
        <div className="notice live">
          <div>
            <strong>{lobbyClass.label} ({bridge.lobby.players.length} en sala)</strong>
            <span>Puedes montar los equipos tal como están colocados en tu sala privada de LoL.</span>
          </div>
          <Btn kind="primary" small onClick={fromLobby}>
            Importar equipos de la sala
          </Btn>
        </div>
      )}
      <div className="grid-2 wide-left">
        <Panel
          title={`¿Quién juega? · ${selected.length} de ${app.players.length}`}
          actions={
            <>
              <Btn small kind="ghost" onClick={() => setSelected(app.players.map((p) => p.id))}>
                Todos
              </Btn>
              <Btn small kind="ghost" onClick={() => setSelected([])}>
                Ninguno
              </Btn>
            </>
          }
        >
          <PlayerPicker players={app.players} selected={selected} onChange={setSelected} />
        </Panel>
        <Panel title="Configuración">
          <TeamSetup value={setup} onChange={setSetup} />
          {error && <div className="notice warn">{error}</div>}
          <p className="muted">
            {selected.length < need
              ? `Faltan ${need - selected.length} jugadores para un ${setup.teamSize}v${setup.teamSize}.`
              : selected.length > need
                ? `Sobran ${selected.length - need}: irán al banquillo por sorteo.`
                : 'Jugadores justos para la modalidad.'}
          </p>
          <Btn kind="primary" disabled={selected.length < need} onClick={generate}>
            Generar equipos
          </Btn>
        </Panel>
      </div>

      {detectedReport && (
        <ResultDialog
          title={`Registrar partida detectada (${detectedReport.teamSize}v${detectedReport.teamSize})`}
          sides={detectedReport.sides}
          players={app.players}
          initial={detectedReport.initial}
          onClose={() => setDetectedReport(null)}
          onSubmit={(r) => {
            const id = recordGame({ teamSize: detectedReport.teamSize, gameMode: setup.gameMode, sides: r.sides, winner: r.winner, durationMin: r.durationMin, mvpId: r.mvpId, notes: r.notes, source: r.source, externalId: r.externalId });
            setDetectedReport(null);
            setFinishedId(id);
          }}
        />
      )}

      {last && (
        <Celebration
          tone={last.winner === 0 ? 'blue' : 'red'}
          kicker="Victoria"
          title={last.sides[last.winner].name}
          onClose={() => setFinishedId(null)}
          actions={
            <>
              <Btn onClick={() => setFinishedId(null)}>Nuevos equipos</Btn>
              <Btn
                kind="primary"
                onClick={() => {
                  setPending({ teamSize: last.teamSize, gameMode: last.gameMode, startedAt: Date.now(), sides: last.sides.map((s) => ({ name: s.name, players: s.players.map((sp) => ({ playerId: sp.playerId, role: sp.role })) })) as [GameSide, GameSide] });
                  setFinishedId(null);
                }}
              >
                Revancha
              </Btn>
            </>
          }
        >
          <div className="celebration-players">
            {last.sides[last.winner].players.map((sp) => (
              <span key={sp.playerId}>
                <Avatar player={byId.get(sp.playerId)} size={48} />
                <strong>{playerName(byId.get(sp.playerId))}</strong>
                <small className="up">+{last.ratingDelta[sp.playerId] ?? 0} pts</small>
              </span>
            ))}
          </div>
          {last.mvpId && <p className="mvp-line">MVP: {playerName(byId.get(last.mvpId))}</p>}
          <p className="muted">{CLOSERS[last.playedAt % CLOSERS.length]}</p>
        </Celebration>
      )}
    </>
  );
}
