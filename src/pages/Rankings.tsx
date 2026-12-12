import { useMemo, useState } from 'react';
import { computeStats, duoStats, headToHead, type PlayerStats } from '../core/stats';
import type { GameRecord, Player } from '../core/types';
import { deleteGame, updateGame, useApp } from '../store/store';
import { Avatar, ChampIcon, playerName, WinBar } from '../ui/bits';
import { askConfirm, Btn, cx, Empty, Field, fmtDate, navigate, Panel, pct, plural, Stat, Tabs } from '../ui/kit';
import { ResultDialog } from '../ui/ResultDialog';

type TabId = 'tabla' | 'comparar' | 'duos' | 'historial';

function Compare({ players, stats }: { players: Player[]; stats: Map<string, PlayerStats> }) {
  const app = useApp();
  const [a, setA] = useState(players[0]?.id ?? '');
  const [b, setB] = useState(players[1]?.id ?? '');
  const pa = players.find((p) => p.id === a);
  const pb = players.find((p) => p.id === b);
  const h2h = useMemo(() => headToHead(app.games, a, b), [app.games, a, b]);
  if (players.length < 2) return <p className="muted">Hacen falta al menos dos jugadores para comparar.</p>;
  const sa = stats.get(a);
  const sb = stats.get(b);
  const rows: [string, (s: PlayerStats, p: Player) => string | number, (s: PlayerStats, p: Player) => number][] = [
    ['Puntos internos', (_, p) => p.rating, (_, p) => p.rating],
    ['Partidas', (s) => s.games, (s) => s.games],
    ['Victorias', (s) => (s.games ? pct(s.winrate) : '—'), (s) => s.winrate],
    ['KDA', (s) => (s.kda != null ? s.kda.toFixed(2) : '—'), (s) => s.kda ?? 0],
    ['Mejor racha', (s) => s.bestStreak, (s) => s.bestStreak],
    ['MVP', (s) => s.mvps, (s) => s.mvps],
  ];
  const select = (value: string, onChange: (v: string) => void, label: string) => (
    <Field label={label}>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {players.map((p) => (
          <option key={p.id} value={p.id}>
            {playerName(p)}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <Panel>
      <div className="grid-2">
        {select(a, setA, 'Jugador A')}
        {select(b, setB, 'Jugador B')}
      </div>
      {pa && pb && sa && sb && a !== b ? (
        <>
          <table className="table compare">
            <thead>
              <tr>
                <th className="num">
                  <span className="row gap-s center-y end">
                    {playerName(pa)} <Avatar player={pa} size={28} />
                  </span>
                </th>
                <th className="mid" />
                <th>
                  <span className="row gap-s center-y">
                    <Avatar player={pb} size={28} /> {playerName(pb)}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, show, val]) => {
                const va = val(sa, pa);
                const vb = val(sb, pb);
                return (
                  <tr key={label}>
                    <td className={cx('num', va > vb && 'best')}>{show(sa, pa)}</td>
                    <td className="mid muted">{label}</td>
                    <td className={cx(vb > va && 'best')}>{show(sb, pb)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="stat-row">
            <Stat label="Cara a cara" value={h2h.versus.games ? `${h2h.versus.wins} – ${h2h.versus.games - h2h.versus.wins}` : '—'} sub={h2h.versus.games ? `${plural(h2h.versus.games, 'partida')} enfrentados` : 'Nunca se han enfrentado'} />
            <Stat label="Juntos en el mismo equipo" value={h2h.together.games ? pct(h2h.together.wins / h2h.together.games) : '—'} sub={h2h.together.games ? `${plural(h2h.together.wins, 'victoria')} de ${h2h.together.games}` : 'Nunca han jugado juntos'} />
          </div>
        </>
      ) : (
        <p className="muted">Elige dos jugadores distintos.</p>
      )}
    </Panel>
  );
}

export function RankingsPage() {
  const app = useApp();
  const [tab, setTab] = useState<TabId>('tabla');
  const [editGame, setEditGame] = useState<GameRecord | null>(null);
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);
  const ranked = app.players.slice().sort((a, b) => b.rating - a.rating);
  const duos = useMemo(() => duoStats(app.games).filter((d) => byId.has(d.a) && byId.has(d.b)), [app.games, byId]);
  const games = app.games.slice().sort((a, b) => b.playedAt - a.playedAt);

  if (app.players.length === 0) {
    return <Empty title="Sin datos todavía">La clasificación aparece cuando haya jugadores y partidas registradas.</Empty>;
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Clasificación y estadísticas</h1>
          <p className="muted">Puntos internos del grupo, calculados solo con nuestras partidas. No es un rango oficial de Riot.</p>
        </div>
      </header>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'tabla', label: 'Clasificación' },
          { id: 'comparar', label: 'Comparar amigos' },
          { id: 'duos', label: 'Dúos' },
          { id: 'historial', label: `Historial (${games.length})` },
        ]}
      />

      {tab === 'tabla' && (
        <Panel>
          <table className="table rank-table">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Jugador</th>
                <th className="num">Puntos</th>
                <th className="num">PJ</th>
                <th className="num">V</th>
                <th className="num">D</th>
                <th>Victorias</th>
                <th>Forma</th>
                <th className="num">KDA</th>
                <th className="num">MVP</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((p, i) => {
                const s = stats.get(p.id)!;
                return (
                  <tr key={p.id} className={cx('clickable', i === 0 && s.games > 0 && 'first')} onClick={() => navigate(`jugadores/${p.id}`)}>
                    <td className="num">{i + 1}</td>
                    <td>
                      <span className="row gap-s center-y">
                        <Avatar player={p} size={28} /> {playerName(p)}
                      </span>
                    </td>
                    <td className="num strong">{p.rating}</td>
                    <td className="num">{s.games}</td>
                    <td className="num">{s.wins}</td>
                    <td className="num">{s.losses}</td>
                    <td>
                      <WinBar wins={s.wins} games={s.games} />
                    </td>
                    <td>
                      <span className="form" aria-label={`Últimos resultados: ${s.form.slice(0, 5).map((w) => (w ? 'victoria' : 'derrota')).join(', ') || 'ninguno'}`}>
                        {s.form.slice(0, 5).map((w, j) => (
                          <i key={j} className={w ? 'w' : 'l'}>
                            {w ? 'V' : 'D'}
                          </i>
                        ))}
                      </span>
                    </td>
                    <td className="num">{s.kda != null ? s.kda.toFixed(2) : '—'}</td>
                    <td className="num">{s.mvps}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'comparar' && <Compare players={app.players} stats={stats} />}

      {tab === 'duos' && (
        <Panel title="Parejas con más química">
          {duos.length === 0 ? (
            <p className="muted">Aparecerán cuando dos jugadores compartan equipo al menos dos veces.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Dúo</th>
                  <th className="num">Partidas juntos</th>
                  <th>Victorias</th>
                </tr>
              </thead>
              <tbody>
                {duos.slice(0, 20).map((d) => (
                  <tr key={`${d.a}${d.b}`}>
                    <td>
                      <span className="row gap-s center-y">
                        <Avatar player={byId.get(d.a)} size={24} />
                        <Avatar player={byId.get(d.b)} size={24} />
                        {playerName(byId.get(d.a))} + {playerName(byId.get(d.b))}
                      </span>
                    </td>
                    <td className="num">{d.games}</td>
                    <td>
                      <WinBar wins={d.wins} games={d.games} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}

      {tab === 'historial' && (
        <Panel>
          {games.length === 0 ? (
            <p className="muted">Todavía no se ha registrado ninguna partida.</p>
          ) : (
            <ul className="history games">
              {games.map((g) => {
                const tour = g.tournamentId ? app.tournaments.find((t) => t.id === g.tournamentId) : null;
                return (
                  <li key={g.id}>
                    <span className="history-main">
                      <strong>
                        <span className={g.winner === 0 ? 'blue-t won' : 'blue-t'}>{g.sides[0].name}</span>
                        <span className="muted"> vs </span>
                        <span className={g.winner === 1 ? 'red-t won' : 'red-t'}>{g.sides[1].name}</span>
                      </strong>
                      <small>
                        {g.teamSize}v{g.teamSize} · {g.gameMode}
                        {tour ? ` · ${tour.name}` : ''}
                        {g.durationMin ? ` · ${g.durationMin} min` : ''}
                        {g.source === 'live' ? ' · importada del cliente' : ''}
                        {g.notes ? ` · «${g.notes}»` : ''}
                      </small>
                    </span>
                    <span className="row gap-s">
                      {g.sides.flatMap((s) => s.players).filter((sp) => sp.championId).slice(0, 10).map((sp) => (
                        <ChampIcon key={sp.playerId} id={sp.championId} size={22} title={playerName(byId.get(sp.playerId))} />
                      ))}
                    </span>
                    <span className="muted">Ganó {g.sides[g.winner].name}</span>
                    <span className="muted">{fmtDate(g.playedAt)}</span>
                    <Btn small kind="ghost" onClick={() => setEditGame(g)}>
                      Editar
                    </Btn>
                    <button type="button" className="icon-btn" title="Eliminar partida" aria-label="Eliminar partida" onClick={() => void askConfirm('¿Eliminar esta partida? Se revertirán los puntos y, si es de un torneo, el marcador de la serie.', { title: 'Eliminar partida', confirmLabel: 'Eliminar' }).then((ok) => ok && deleteGame(g.id))}>
                      ✕
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}
      {editGame && (
        <ResultDialog
          title="Editar partida"
          sides={editGame.sides}
          players={app.players}
          submitLabel="Guardar cambios"
          initial={{ winner: editGame.winner, durationMin: editGame.durationMin, mvpId: editGame.mvpId, notes: editGame.notes, source: editGame.source, externalId: editGame.externalId, editing: true }}
          onClose={() => setEditGame(null)}
          onSubmit={(r) => {
            updateGame(editGame.id, { sides: r.sides, winner: r.winner, durationMin: r.durationMin, mvpId: r.mvpId, notes: r.notes });
            setEditGame(null);
          }}
        />
      )}
    </>
  );
}
