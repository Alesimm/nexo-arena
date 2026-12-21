import { useMemo, useState } from 'react';
import { loadLastProfile } from '../core/profileCache';
import { ROLE_LABEL, ROLES } from '../core/types';
import {
  buildGroupTrackerSummary,
  buildLcuTrackerSummary,
  type TrackerEloPoint,
  type TrackerModeFilter,
  type TrackerRangeFilter,
} from '../core/tracker';
import { img, useChampions } from '../data/ddragon';
import { useApp } from '../store/store';
import { playerName } from '../ui/bits';
import { Btn, cx, Empty, navigate, Panel, pct, Segmented, Stat } from '../ui/kit';

function TrackerChart({ points, isElo }: { points: TrackerEloPoint[]; isElo: boolean }) {
  if (points.length < 2) {
    return (
      <div className="trk-chart-empty">
        <span className="muted">Juega al menos 2 partidas en este filtro para dibujar la curva de {isElo ? 'Elo' : 'balance neto'}.</span>
      </div>
    );
  }
  const W = 720;
  const H = 190;
  const padX = 28;
  const padY = 20;
  const values = points.map((p) => p.rating);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(isElo ? 20 : 2, maxVal - minVal);
  const lo = minVal - span * 0.12;
  const hi = maxVal + span * 0.12;

  const toX = (i: number) => padX + (i / Math.max(1, points.length - 1)) * (W - padX * 2);
  const toY = (v: number) => padY + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - padY * 2);

  const coords = points.map((p, i) => ({ x: toX(i), y: toY(p.rating), p }));
  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${coords[coords.length - 1].x.toFixed(1)},${H - padY} L${coords[0].x.toFixed(1)},${H - padY} Z`;
  const baseline = isElo ? 1000 : 0;
  const showBase = baseline >= lo && baseline <= hi;
  const baseY = toY(baseline);

  return (
    <div className="trk-chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="trk-chart" role="img" aria-label={isElo ? 'Evolución de Elo interno' : 'Balance neto de victorias y derrotas'}>
        <defs>
          <linearGradient id="trkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {showBase && (
          <line x1={padX} y1={baseY} x2={W - padX} y2={baseY} stroke="rgba(255,255,255,0.16)" strokeDasharray="4 4" strokeWidth="1" />
        )}
        <path d={areaD} fill="url(#trkGrad)" />
        <path d={lineD} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        {coords.map((c) => (
          <circle
            key={c.p.idx}
            cx={c.x}
            cy={c.y}
            r={points.length <= 24 ? 3.6 : 2.2}
            fill={c.p.won ? '#34d399' : '#f87171'}
            stroke="#0d0e11"
            strokeWidth="1.2"
          >
            <title>
              {`${c.p.label} · ${c.p.won ? 'Victoria' : 'Derrota'} · ${isElo ? `${c.p.rating} pts (${c.p.delta >= 0 ? '+' : ''}${c.p.delta})` : `${c.p.rating >= 0 ? '+' : ''}${c.p.rating}`}`}
            </title>
          </circle>
        ))}
      </svg>
      <div className="trk-chart-legend">
        <span>Mín: {isElo ? `${Math.round(minVal)} pts` : `${minVal >= 0 ? '+' : ''}${minVal}`}</span>
        <span>Máx: {isElo ? `${Math.round(maxVal)} pts` : `${maxVal >= 0 ? '+' : ''}${maxVal}`}</span>
        <span>Última: {points[points.length - 1].label}</span>
      </div>
    </div>
  );
}

export function TrackerPage() {
  const app = useApp();
  const { data: champs } = useChampions();
  const cachedProfile = useMemo(() => loadLastProfile(), []);
  const hasGroupGames = app.games.length > 0 && app.players.length > 0;
  const hasLcuMatches = Boolean(cachedProfile?.matches?.length);

  const [source, setSource] = useState<'group' | 'lcu'>(() => (hasGroupGames ? 'group' : hasLcuMatches ? 'lcu' : 'group'));
  const [playerId, setPlayerId] = useState<string>(() => app.players[0]?.id ?? '');
  const [mode, setMode] = useState<TrackerModeFilter>('all');
  const [role, setRole] = useState<string>('ALL');
  const [range, setRange] = useState<TrackerRangeFilter>('all');

  const activePlayerId = app.players.some((p) => p.id === playerId) ? playerId : app.players[0]?.id ?? '';
  const activePlayer = app.players.find((p) => p.id === activePlayerId);

  const summary = useMemo(() => {
    if (source === 'lcu' && cachedProfile?.matches?.length) {
      return buildLcuTrackerSummary(cachedProfile.matches, { mode, range });
    }
    if (!activePlayerId) return null;
    return buildGroupTrackerSummary(app.games, app.players, activePlayerId, { mode, role, range });
  }, [source, cachedProfile, activePlayerId, app.games, app.players, mode, role, range]);

  const resolveChamp = (keyOrId: string) => {
    if (!champs || !keyOrId) return undefined;
    return champs.list.find((c) => c.id === keyOrId || c.key === keyOrId);
  };

  if (!hasGroupGames && !hasLcuMatches) {
    return (
      <>
        <header className="page-head">
          <div>
            <h1>Tracker propio</h1>
            <p className="muted">Seguimiento local gratuito de tus partidas, evolución de Elo, rachas y campeones.</p>
          </div>
        </header>
        <Empty title="Aún no hay partidas registradas">
          <p className="muted">Registra una partida del grupo o abre tu perfil con League of Legends abierto para sincronizar tu historial local.</p>
          <div className="row gap wrap" style={{ justifyContent: 'center' }}>
            <Btn kind="primary" onClick={() => navigate('partida')}>
              Registrar partida
            </Btn>
            <Btn onClick={() => navigate('perfil')}>Ir a Mi perfil</Btn>
          </div>
        </Empty>
      </>
    );
  }

  const isElo = source === 'group';
  const streakTxt = !summary || summary.streak === 0 ? '—' : summary.streak > 0 ? `+${summary.streak} V` : `${summary.streak} D`;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Tracker propio</h1>
          <p className="muted">
            {source === 'lcu' && cachedProfile
              ? `Cuenta local sincronizada: ${cachedProfile.riotId} · 100 % en tu PC`
              : activePlayer
                ? `Rendimiento local de ${playerName(activePlayer)} · sin servidores ni APIs pagas`
                : 'Rendimiento local y evolución de Elo'}
          </p>
        </div>
        <div className="row gap-s wrap center-y">
          {hasGroupGames && hasLcuMatches && (
            <Segmented
              value={source}
              onChange={(v) => setSource(v as 'group' | 'lcu')}
              options={[
                { value: 'group', label: 'Grupo' },
                { value: 'lcu', label: 'Mi cuenta LoL' },
              ]}
            />
          )}
          {source === 'group' && app.players.length > 1 && (
            <select value={activePlayerId} onChange={(e) => setPlayerId(e.target.value)} aria-label="Jugador">
              {app.players.map((p) => (
                <option key={p.id} value={p.id}>
                  {playerName(p)}
                </option>
              ))}
            </select>
          )}
        </div>
      </header>

      <div className="trk-filters">
        <Segmented
          value={mode}
          onChange={(v) => setMode(v as TrackerModeFilter)}
          options={[
            { value: 'all', label: 'Todos' },
            { value: 'grieta', label: 'Grieta' },
            { value: 'aram', label: 'ARAM' },
            { value: 'custom', label: 'Personalizado' },
          ]}
        />
        <Segmented
          value={range}
          onChange={(v) => setRange(v as TrackerRangeFilter)}
          options={[
            { value: '7d', label: '7 días' },
            { value: '30d', label: '30 días' },
            { value: 'all', label: 'Todo' },
          ]}
        />
        {source === 'group' && (
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Rol">
            <option value="ALL">Todos los roles</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        )}
      </div>

      {!summary || summary.games === 0 ? (
        <Empty title="Sin partidas con este filtro">Prueba cambiar el modo, el rol o el rango de fechas.</Empty>
      ) : (
        <>
          <div className="stat-row">
            <Stat label="Partidas" value={summary.games} sub={`${summary.wins}V · ${summary.losses}D`} />
            <Stat label="Win Rate" value={pct(summary.winrate)} sub={summary.form.length ? `Últimas ${summary.form.length}` : undefined} />
            <Stat label="KDA medio" value={summary.avgKda ?? '—'} sub={isElo ? `${summary.mvps} MVP` : 'Promedio del filtro'} />
            <Stat label="Racha actual" value={streakTxt} sub={`Mejor racha: ${summary.bestStreak}V`} />
            <Stat
              label={isElo ? 'Elo actual' : 'Balance neto'}
              value={isElo ? `${summary.currentRating ?? 1000}` : `${summary.ratingDeltaPeriod >= 0 ? '+' : ''}${summary.ratingDeltaPeriod}`}
              sub={isElo ? `${summary.ratingDeltaPeriod >= 0 ? '+' : ''}${summary.ratingDeltaPeriod} pts en el filtro` : 'Victorias menos derrotas'}
            />
          </div>

          {summary.session && (
            <div className="trk-session">
              <div className="row gap-s center-y wrap">
                <strong>Sesión ({summary.session.label})</strong>
                <span className="chip">{summary.session.games} partidas</span>
                <span className="chip">{summary.session.wins}V · {summary.session.losses}D</span>
                {isElo && (
                  <span className={cx('chip', summary.session.delta >= 0 ? 'good' : 'bad')}>
                    {summary.session.delta >= 0 ? '+' : ''}{summary.session.delta} pts
                  </span>
                )}
              </div>
              <div className="trk-form" aria-label="Últimos resultados">
                {summary.form.map((won, i) => (
                  <i key={i} className={won ? 'win' : 'loss'} title={won ? 'Victoria' : 'Derrota'}>
                    {won ? 'V' : 'D'}
                  </i>
                ))}
              </div>
            </div>
          )}

          <Panel title={isElo ? 'Evolución de Elo interno' : 'Balance acumulado de victorias / derrotas'}>
            <TrackerChart points={summary.curve} isElo={isElo} />
          </Panel>

          <div className="grid-2">
            <Panel title="Top campeones">
              {summary.byChampion.length === 0 ? (
                <p className="muted">Sin datos de campeones en este filtro.</p>
              ) : (
                <div className="trk-list">
                  {summary.byChampion.map((c) => {
                    const ch = resolveChamp(c.key);
                    return (
                      <div key={c.key} className="trk-row">
                        <div className="row gap-s center-y">
                          {champs && ch ? (
                            <img src={img.square(champs.version, ch.id)} width={28} height={28} alt="" className="trk-champ-img" />
                          ) : (
                            <span className="trk-champ-fallback">{c.key.slice(0, 2)}</span>
                          )}
                          <div>
                            <strong>{ch?.name ?? c.key}</strong>
                            <small className="muted block">{c.games} partidas · {c.kda} KDA</small>
                          </div>
                        </div>
                        <div className="trk-bar-col">
                          <span className={cx('trk-wr', c.winrate >= 0.55 ? 'good' : c.winrate <= 0.45 ? 'bad' : '')}>{pct(c.winrate)}</span>
                          <div className="trk-bar">
                            <i style={{ width: `${Math.round(c.winrate * 100)}%` }} className={c.winrate >= 0.5 ? 'good' : 'bad'} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Panel>

            <Panel title="Por modo y rol">
              <div className="trk-list">
                {summary.byMode.map((m) => (
                  <div key={m.key} className="trk-row">
                    <div>
                      <strong>{m.label}</strong>
                      <small className="muted block">{m.wins}V · {m.games - m.wins}D</small>
                    </div>
                    <div className="trk-bar-col">
                      <span className={cx('trk-wr', m.winrate >= 0.5 ? 'good' : 'bad')}>{pct(m.winrate)}</span>
                      <div className="trk-bar">
                        <i style={{ width: `${Math.round(m.winrate * 100)}%` }} className={m.winrate >= 0.5 ? 'good' : 'bad'} />
                      </div>
                    </div>
                  </div>
                ))}
                {summary.byRole.length > 0 && <hr className="trk-sep" />}
                {summary.byRole.map((r) => (
                  <div key={r.key} className="trk-row">
                    <div>
                      <strong>{ROLE_LABEL[r.key] ?? r.label}</strong>
                      <small className="muted block">{r.wins}V · {r.games - r.wins}D</small>
                    </div>
                    <div className="trk-bar-col">
                      <span className={cx('trk-wr', r.winrate >= 0.5 ? 'good' : 'bad')}>{pct(r.winrate)}</span>
                      <div className="trk-bar">
                        <i style={{ width: `${Math.round(r.winrate * 100)}%` }} className={r.winrate >= 0.5 ? 'good' : 'bad'} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          <Panel title="Últimas partidas">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Resultado</th>
                    <th>Campeón</th>
                    <th>Modo</th>
                    <th className="num">K / D / A</th>
                    {isElo && <th className="num">Δ Elo</th>}
                    <th className="num">Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.recent.map((m) => {
                    const ch = resolveChamp(m.championKey);
                    return (
                      <tr key={m.id}>
                        <td>
                          <span className={cx('trk-res', m.won ? 'win' : 'loss')}>{m.won ? 'Victoria' : 'Derrota'}</span>
                        </td>
                        <td>
                          <span className="row gap-s center-y">
                            {champs && ch && <img src={img.square(champs.version, ch.id)} width={22} height={22} alt="" className="trk-champ-img" />}
                            <span>{ch?.name ?? (m.championKey || '—')}</span>
                            {m.role && <small className="muted">{ROLE_LABEL[m.role] ?? m.role}</small>}
                          </span>
                        </td>
                        <td className="muted">{m.mode}</td>
                        <td className="num">
                          {m.k} / {m.d} / {m.a}
                        </td>
                        {isElo && (
                          <td className={cx('num strong', (m.delta ?? 0) >= 0 ? 'trk-wr good' : 'trk-wr bad')}>
                            {(m.delta ?? 0) >= 0 ? '+' : ''}
                            {m.delta ?? 0}
                          </td>
                        )}
                        <td className="num muted">{new Date(m.playedAt).toLocaleDateString('es', { day: 'numeric', month: 'short' })}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}
