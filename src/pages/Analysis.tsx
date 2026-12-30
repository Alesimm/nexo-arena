import { useEffect, useMemo, useState } from 'react';
import { fetchLcuMatchDetail, fetchTrackerMatchDetail, type LcuMatchDetail, type TrackerMatchItem } from '../bridge/client';
import { useHistory, useMyProfile } from '../bridge/profile';
import { saveGoal } from '../core/history';
import { analyzeGame, keyPoints, summarizeTrend } from '../core/postGame';
import { buildGoals, filterGames, isRealGame, lastSession, series, sessionAdvice, timeBands, type Goal, type ProgressGame, type QueueFilter } from '../core/progress';
import { ladderPoints, rankLabel } from '../core/ranks';
import { img, useChampions } from '../data/ddragon';
import { useApp } from '../store/store';
import { Sparkline, TrendLine } from '../ui/charts';
import { Btn, cx, Panel, pct, plural, Segmented } from '../ui/kit';
import { LinkAccount } from '../ui/LinkAccount';

const PAGE = 12;
const day = (t: number) => new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short' });
const perMin = (pick: (g: ProgressGame) => number) => (g: ProgressGame) => pick(g) / (g.durationSec / 60);

function GoalRow({ goal, onChange }: { goal: Goal; onChange: (target: number) => void }) {
  const done = goal.lowerIsBetter ? goal.current <= goal.target : goal.current >= goal.target;
  const fmt = (n: number) => n.toFixed(goal.digits);
  const met = goal.hits.filter(Boolean).length;
  const set = (dir: 1 | -1) => onChange(Math.max(goal.step, Math.round((goal.target + dir * goal.step) * 10) / 10));
  return (
    <div className="goal">
      <div className="goal-head">
        <strong>{goal.label}</strong>
        <div className="goal-step">
          <button type="button" onClick={() => set(-1)} disabled={goal.target <= goal.step} aria-label={`Bajar la meta de ${goal.label.toLowerCase()}`}>−</button>
          <span>
            {goal.lowerIsBetter ? 'máx.' : 'mín.'} {fmt(goal.target)}
          </span>
          <button type="button" onClick={() => set(1)} aria-label={`Subir la meta de ${goal.label.toLowerCase()}`}>+</button>
        </div>
      </div>
      <div className="goal-hits" role="img" aria-label={`Cumplido en ${met} de ${goal.hits.length} partidas`}>
        {goal.hits.map((h, i) => (
          <i key={i} className={cx(h && 'on')} />
        ))}
      </div>
      <small>
        Media actual {goal.current.toFixed(goal.id === 'damage' ? 0 : 1)} · {done ? 'objetivo cumplido' : `cumplido en ${met} de ${goal.hits.length}`}
      </small>
    </div>
  );
}

/** Análisis de cada partida y progreso personal, con historial acumulado en este equipo. */
export function AnalysisPage() {
  const app = useApp();
  const { data: champs } = useChampions();
  const { profile, loading, error, online, refresh, link } = useMyProfile(app.settings.region);
  const history = useHistory(profile?.riotId);
  const [queue, setQueue] = useState<QueueFilter>('all');
  const [champKey, setChampKey] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [detail, setDetail] = useState<{ id: string; data: LcuMatchDetail | null; error: string | null } | null>(null);
  const all = history.matches.length ? history.matches : (profile?.matches ?? []);
  const games = useMemo(() => filterGames(all, queue, champKey), [all, queue, champKey]);
  const riotId = profile?.riotId ?? '';
  const region = app.settings.region;

  const active = games.find((g) => g.id === selected) ?? games[0] ?? null;
  const activeId = active?.id ?? null;
  const createdAt = active && 'createdAt' in active ? (active as TrackerMatchItem).createdAt : null;
  const canLoad = Boolean(createdAt) || online;

  useEffect(() => {
    if (!activeId || !canLoad) return;
    let alive = true;
    (createdAt ? fetchTrackerMatchDetail(activeId, createdAt, region, riotId) : fetchLcuMatchDetail(activeId))
      .then((data) => alive && setDetail({ id: activeId, data, error: null }))
      .catch((e: Error) => alive && setDetail({ id: activeId, data: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [activeId, createdAt, canLoad, region, riotId]);

  const trend = useMemo(() => summarizeTrend(games.slice(0, 20)), [games]);
  const before = useMemo(() => summarizeTrend(games.slice(20, 40)), [games]);
  const session = useMemo(() => lastSession(all), [all]);
  const goals = useMemo(() => buildGoals(games, history.goals), [games, history.goals]);
  const bands = useMemo(() => timeBands(games), [games]);
  const champOptions = useMemo(() => {
    const count = new Map<string, number>();
    for (const g of all) count.set(g.championKey, (count.get(g.championKey) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]);
  }, [all]);
  const current = detail && detail.id === activeId ? detail : null;
  const report = useMemo(() => (current?.data ? analyzeGame(current.data.players, current.data.durationSec) : null), [current]);
  const points = useMemo(() => (report && active ? keyPoints(report, goals, active) : []), [report, goals, active]);
  const champ = (key: string) => champs?.byKey[key];

  if (!all.length) {
    return (
      <>
        <header className="page-head">
          <div>
            <h1>Análisis</h1>
            <p className="muted">Revisa cada partida, fija objetivos y sigue tu progreso.</p>
          </div>
        </header>
        {profile ? (
          <section className="link-card">
            <div className="link-copy">
              <h2>{loading ? 'Buscando tus partidas…' : 'Todavía no hay partidas'}</h2>
              <p>{error ?? 'En cuanto termines una partida aparecerá aquí con su análisis.'}</p>
            </div>
            <Btn onClick={() => void refresh(true)} disabled={loading}>Volver a buscar</Btn>
          </section>
        ) : (
          <LinkAccount onLink={link} loading={loading} error={error} />
        )}
      </>
    );
  }

  const advice = sessionAdvice(session);
  const enough = before.games >= 10;
  const tiles = [
    { label: 'Victorias', value: pct(trend.winRate), diff: (trend.winRate - before.winRate) * 100, digits: 0, unit: ' pts', better: 1, line: [] as number[] },
    { label: 'KDA', value: trend.kda.toFixed(2), diff: trend.kda - before.kda, digits: 2, unit: '', better: 1, line: series(games, (g) => (g.k + g.a) / Math.max(1, g.d)) },
    { label: 'Súbditos/min', value: trend.csPerMin.toFixed(1), diff: trend.csPerMin - before.csPerMin, digits: 1, unit: '', better: 1, line: series(games, perMin((g) => g.cs)) },
    { label: 'Muertes', value: trend.deaths.toFixed(1), diff: trend.deaths - before.deaths, digits: 1, unit: '', better: -1, line: series(games, (g) => g.d) },
  ];
  const lp = history.lp.slice(-40);
  const bestBand = bands.filter((b) => b.games >= 5).sort((a, b) => b.wins / b.games - a.wins / a.games)[0];

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Análisis</h1>
          <p className="muted">
            {plural(all.length, 'partida')} de {riotId}, guardadas solo en este equipo
          </p>
        </div>
        <Btn onClick={() => void refresh(true)} disabled={loading}>
          {loading && <span className="btn-spin" aria-hidden="true" />}
          {loading ? 'Actualizando…' : 'Actualizar'}
        </Btn>
      </header>
      {error && <div className="notice warn">{error}</div>}

      {session && (
        <section className={cx('session', advice && 'rest')}>
          <div>
            <small>{session.active ? 'Sesión en curso' : `Última sesión · ${day(session.endedAt)}`}</small>
            <strong>
              {plural(session.wins, 'victoria')} y {plural(session.losses, 'derrota')}
            </strong>
          </div>
          <dl>
            <div>
              <dt>KDA</dt>
              <dd>{session.kda.toFixed(2)}</dd>
            </div>
            <div>
              <dt>Tiempo</dt>
              <dd>{session.minutes >= 60 ? `${Math.floor(session.minutes / 60)} h ${session.minutes % 60} min` : `${session.minutes} min`}</dd>
            </div>
            <div>
              <dt>Racha</dt>
              <dd>{Math.abs(session.streak)} {session.streak > 0 ? (session.streak === 1 ? 'ganada' : 'ganadas') : session.streak === -1 ? 'perdida' : 'perdidas'}</dd>
            </div>
          </dl>
          {advice && <p>{advice}</p>}
        </section>
      )}

      <div className="an-filters">
        <Segmented
          value={queue}
          onChange={(v) => {
            setQueue(v);
            setShown(PAGE);
          }}
          options={[
            { value: 'all', label: 'Todas' },
            { value: 'ranked', label: 'Clasificatoria' },
            { value: 'normal', label: 'Normales' },
            { value: 'aram', label: 'ARAM' },
          ]}
        />
        <select value={champKey} onChange={(e) => setChampKey(e.target.value)} aria-label="Campeón">
          <option value="">Todos los campeones</option>
          {champOptions.map(([key, n]) => (
            <option key={key} value={key}>
              {champ(key)?.name ?? key} ({n})
            </option>
          ))}
        </select>
      </div>

      {!games.length ? (
        <Panel>
          <p className="muted">No hay partidas con este filtro.</p>
        </Panel>
      ) : (
        <>
          <div className="an-tiles">
            {tiles.map((t) => {
              const flat = Math.abs(t.diff) < 0.5 * 10 ** -t.digits;
              return (
                <div key={t.label} className="an-tile">
                  <small>{t.label}</small>
                  <div className="an-tile-row">
                    <strong>{t.value}</strong>
                    <Sparkline values={t.line} />
                  </div>
                  <span className={cx(enough && !flat && (t.diff * t.better > 0 ? 'up' : 'down'))}>
                    {!enough ? `Últimas ${trend.games} partidas` : flat ? 'Igual que antes' : `${t.diff > 0 ? '+' : '−'}${Math.abs(t.diff).toFixed(t.digits)}${t.unit} frente a las ${before.games} anteriores`}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="an-two">
            <Panel title="Tus objetivos" actions={<small className="muted">Últimas {Math.min(10, games.filter(isRealGame).length)} partidas</small>}>
              <div className="goals">
                {goals.map((g) => (
                  <GoalRow key={g.id} goal={g} onChange={(target) => saveGoal(riotId, g.id, target)} />
                ))}
              </div>
            </Panel>
            <Panel title="Puntos de liga · Solo/Dúo" actions={profile?.solo && <small className="muted">{rankLabel(profile.solo)}</small>}>
              {lp.length > 1 ? (
                <TrendLine
                  label="Evolución de los puntos de liga"
                  points={lp.map((p) => ({ value: ladderPoints(p), title: rankLabel(p), detail: day(p.at) }))}
                  tickLabel={divisionName}
                />
              ) : (
                <p className="muted an-empty">{profile?.solo ? 'El gráfico empieza con tu próximo cambio de PL.' : 'Aparecerá cuando tengas rango en Solo/Dúo.'}</p>
              )}
            </Panel>
          </div>

          <div className="an-grid">
            <Panel title="Partidas">
              <ul className="an-list">
                {games.slice(0, shown).map((m) => {
                  const c = champ(m.championKey);
                  return (
                    <li key={m.id}>
                      <button type="button" className={cx(!isRealGame(m) ? 'void' : m.win ? 'win' : 'loss', m.id === activeId && 'on')} aria-pressed={m.id === activeId} onClick={() => setSelected(m.id)}>
                        {c && champs ? <img src={img.square(champs.version, c.id)} width={34} height={34} alt="" /> : <i />}
                        <span>
                          <strong>{c?.name ?? 'Campeón'}</strong>
                          <small>
                            {!isRealGame(m) ? 'Rehecha' : m.win ? 'Victoria' : 'Derrota'} · {day(m.at)} · {Math.round(m.durationSec / 60)} min
                          </small>
                        </span>
                        <em>
                          {m.k}/{m.d}/{m.a}
                        </em>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {games.length > shown && (
                <Btn small kind="ghost" onClick={() => setShown((n) => n + PAGE * 2)}>
                  Ver más ({games.length - shown})
                </Btn>
              )}
            </Panel>

            <div className="col gap">
              <Panel title={active ? `${champ(active.championKey)?.name ?? 'Partida'} · ${isRealGame(active) ? (active.win ? 'Victoria' : 'Derrota') : 'Rehecha'}` : 'Partida'} actions={active && <small className="muted">{day(active.at)}</small>}>
                {!canLoad ? (
                  <p className="muted an-empty">Esta partida se leyó del cliente de LoL. Ábrelo para comparar con tu rival.</p>
                ) : !current ? (
                  <p className="muted an-empty">Cargando el detalle…</p>
                ) : current.error ? (
                  <p className="muted an-empty">{current.error}</p>
                ) : !report ? (
                  <p className="muted an-empty">Esta partida es demasiado corta para analizarla.</p>
                ) : (
                  <>
                    {points.length > 0 && (
                      <ul className="key-points">
                        {points.map((p) => (
                          <li key={p.tone} className={p.tone}>{p.text}</li>
                        ))}
                      </ul>
                    )}
                    <div className="duel" role="table" aria-label="Comparación con tu rival">
                      <div className="duel-row head" role="row">
                        <span role="columnheader">Tú</span>
                        <span role="columnheader" />
                        <span role="columnheader">Rival de línea</span>
                      </div>
                      {report.metrics.map((m) => {
                        const total = m.mine + (m.rival ?? 0);
                        return (
                          <div key={m.id} className="duel-row" role="row">
                            <strong role="cell" className={m.verdict}>{m.mineText}</strong>
                            <span role="cell">
                              <small>{m.label}</small>
                              {m.rival != null && (
                                <i aria-hidden="true">
                                  <b className={m.verdict} style={{ width: `${total > 0 ? (m.mine / total) * 100 : 50}%` }} />
                                </i>
                              )}
                            </span>
                            <span role="cell">{m.rivalText ?? '—'}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="an-notes">
                      <div>
                        <h4>Lo que hiciste bien</h4>
                        <ul>{report.strengths.length ? report.strengths.map((s) => <li key={s}>{s}</li>) : <li className="muted">Nada destacó sobre la referencia.</li>}</ul>
                      </div>
                      <div>
                        <h4>Para la próxima</h4>
                        <ul>{report.improvements.length ? report.improvements.map((s) => <li key={s}>{s}</li>) : <li className="muted">Sin puntos débiles claros.</li>}</ul>
                      </div>
                    </div>
                  </>
                )}
              </Panel>

              <Panel title="Cuándo juegas mejor" actions={bestBand && <small className="muted">Tu mejor momento: {bestBand.label.toLowerCase()}</small>}>
                <div className="bands">
                  {bands.map((b) => (
                    <div key={b.id} className={cx(!b.games && 'off', b.id === bestBand?.id && 'best')}>
                      <small>{b.label}</small>
                      <strong>{b.games ? pct(b.wins / b.games) : '—'}</strong>
                      <i aria-hidden="true">
                        <b style={{ width: `${b.games ? (b.wins / b.games) * 100 : 0}%` }} />
                      </i>
                      <span>{b.games ? plural(b.games, 'partida') : b.hint}</span>
                    </div>
                  ))}
                </div>
              </Panel>

              {!champKey && (
                <Panel title="Campeones recientes">
                  <div className="an-champs">
                    {trend.champions.map((t) => {
                      const c = champ(t.championKey);
                      return (
                        <button key={t.championKey} type="button" onClick={() => setChampKey(t.championKey)} title={`Ver solo tus partidas con ${c?.name ?? 'este campeón'}`}>
                          {c && champs && <img src={img.square(champs.version, c.id)} width={32} height={32} alt="" />}
                          <span>
                            <strong>{c?.name ?? t.championKey}</strong>
                            <small>
                              {plural(t.games, 'partida')} · {pct(t.wins / t.games)}
                            </small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </Panel>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}

const LADDER_ES = ['Hierro', 'Bronce', 'Plata', 'Oro', 'Platino', 'Esmeralda', 'Diamante'];

/** Nombre de la división que empieza en ese punto de la escala. */
function divisionName(points: number): string {
  const tier = Math.floor(points / 400);
  if (tier >= LADDER_ES.length) return points === LADDER_ES.length * 400 ? 'Maestro' : `Maestro ${points - LADDER_ES.length * 400} PL`;
  return `${LADDER_ES[tier]} ${['IV', 'III', 'II', 'I'][(points % 400) / 100]}`;
}
