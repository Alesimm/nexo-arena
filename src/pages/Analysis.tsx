import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchLcuMatchDetail, fetchLcuMe, useBridge, type LcuMatchDetail, type LcuMatchItem, type LcuMeProfile } from '../bridge/client';
import { analyzeGame, mergeHistory, summarizeTrend } from '../core/postGame';
import { img, useChampions } from '../data/ddragon';
import { Btn, cx, Empty, Panel } from '../ui/kit';

const HISTORY_KEY = 'veyralol/match-history';
const LP_KEY = 'veyralol/lp-history';

interface LpPoint {
  at: number;
  tier: string;
  rank: string;
  lp: number;
}

function load<T>(key: string): T[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(raw) ? (raw as T[]) : [];
  } catch {
    return [];
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* sin espacio: el historial se vuelve a construir desde el cliente */
  }
}

/** Análisis de cada partida y tendencia personal, con historial acumulado en este equipo. */
export function AnalysisPage() {
  const bridge = useBridge();
  const { data: champs } = useChampions();
  const [profile, setProfile] = useState<LcuMeProfile | null>(null);
  const [history, setHistory] = useState<LcuMatchItem[]>(() => load<LcuMatchItem>(HISTORY_KEY));
  const [lpHistory, setLpHistory] = useState<LpPoint[]>(() => load<LpPoint>(LP_KEY));
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<LcuMatchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const connected = Boolean(bridge?.lcu.connected);
  const resultId = bridge?.result?.gameId ?? null;

  const refresh = useCallback(() => {
    setLoading(true);
    setError(null);
    fetchLcuMe()
      .then((me) => {
        setProfile(me);
        setHistory((prev) => {
          const merged = mergeHistory(prev, me.matches);
          save(HISTORY_KEY, merged);
          return merged;
        });
        const solo = me.solo;
        if (solo) {
          setLpHistory((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.tier === solo.tier && last.rank === solo.rank && last.lp === solo.lp) return prev;
            const next = [...prev, { at: Date.now(), tier: solo.tier, rank: solo.rank, lp: solo.lp }].slice(-200);
            save(LP_KEY, next);
            return next;
          });
        }
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (connected) refresh();
  }, [connected, resultId, refresh]);

  const activeId = selected ?? history[0]?.id ?? null;

  useEffect(() => {
    if (!activeId || !connected) return;
    let alive = true;
    setDetail(null);
    fetchLcuMatchDetail(activeId)
      .then((d) => alive && setDetail(d))
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [activeId, connected]);

  const trend = useMemo(() => summarizeTrend(history.slice(0, 20)), [history]);
  const report = useMemo(() => (detail ? analyzeGame(detail.players, detail.durationSec) : null), [detail]);
  const champ = (key: string) => champs?.byKey[key];

  if (!history.length) {
    return (
      <>
        <header className="page-head">
          <div>
            <h1>Análisis</h1>
            <p className="muted">Revisa cada partida y sigue tu progreso.</p>
          </div>
          {connected && <Btn onClick={refresh} disabled={loading}>{loading ? 'Cargando…' : 'Actualizar'}</Btn>}
        </header>
        <Empty title={connected ? 'Todavía no hay partidas' : 'Abre League of Legends'}>
          {error ?? 'El historial se lee del cliente de LoL y se guarda solo en este equipo.'}
        </Empty>
      </>
    );
  }

  const lpMax = Math.max(100, ...lpHistory.map((p) => p.lp));

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Análisis</h1>
          <p className="muted">
            {history.length} partidas guardadas en este equipo{profile ? ` · ${profile.riotId}` : ''}
          </p>
        </div>
        <Btn onClick={refresh} disabled={loading || !connected}>{loading ? 'Cargando…' : 'Actualizar'}</Btn>
      </header>
      {error && <div className="notice">{error}</div>}

      <div className="an-tiles">
        {[
          ['Victorias', `${Math.round(trend.winRate * 100)}%`, `Últimas ${trend.games} partidas`],
          ['KDA', trend.kda.toFixed(2), 'Promedio reciente'],
          ['Súbditos/min', trend.csPerMin.toFixed(1), 'Promedio reciente'],
          ['Muertes', trend.deaths.toFixed(1), 'Por partida'],
        ].map(([label, value, hint]) => (
          <div key={label} className="an-tile">
            <small>{label}</small>
            <strong>{value}</strong>
            <span>{hint}</span>
          </div>
        ))}
      </div>

      <div className="an-grid">
        <Panel title="Partidas">
          <ul className="an-list">
            {history.slice(0, 20).map((m) => {
              const c = champ(m.championKey);
              return (
                <li key={m.id}>
                  <button type="button" className={cx(m.win ? 'win' : 'loss', m.id === activeId && 'on')} onClick={() => setSelected(m.id)}>
                    {c && champs ? <img src={img.square(champs.version, c.id)} width={32} height={32} alt="" /> : <i />}
                    <span>
                      <strong>{c?.name ?? 'Campeón'}</strong>
                      <small>{new Date(m.at).toLocaleDateString('es')} · {Math.round(m.durationSec / 60)} min</small>
                    </span>
                    <em>
                      {m.k}/{m.d}/{m.a}
                    </em>
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>

        <div className="col gap">
          <Panel title="Comparación de la partida">
            {!detail ? (
              <p className="muted">{connected ? 'Cargando el detalle…' : 'Abre LoL para cargar el detalle.'}</p>
            ) : !report ? (
              <p className="muted">Esta partida es demasiado corta para analizarla.</p>
            ) : (
              <>
                <table className="an-metrics">
                  <thead>
                    <tr>
                      <th>Métrica</th>
                      <th>Tú</th>
                      <th>Rival de línea</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.metrics.map((m) => (
                      <tr key={m.id}>
                        <td>{m.label}</td>
                        <td className={cx('v', m.verdict)}>{m.mineText}</td>
                        <td className="muted">{m.rivalText ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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

          <Panel title="Campeones recientes">
            <div className="an-champs">
              {trend.champions.map((t) => {
                const c = champ(t.championKey);
                return (
                  <div key={t.championKey}>
                    {c && champs && <img src={img.square(champs.version, c.id)} width={30} height={30} alt="" />}
                    <span>
                      <strong>{c?.name ?? t.championKey}</strong>
                      <small>
                        {t.games} {t.games === 1 ? 'partida' : 'partidas'} · {Math.round((t.wins / t.games) * 100)}%
                      </small>
                    </span>
                  </div>
                );
              })}
            </div>
          </Panel>

          {lpHistory.length > 0 && (
            <Panel title="Puntos de liga (Solo/Dúo)">
              {lpHistory.length > 1 && (
              <div className="an-lp" role="img" aria-label="Historial de puntos de liga">
                {lpHistory.slice(-30).map((p) => (
                  <i key={p.at} style={{ height: `${Math.max(6, (p.lp / lpMax) * 100)}%` }} title={`${p.tier} ${p.rank} · ${p.lp} PL · ${new Date(p.at).toLocaleDateString('es')}`} />
                ))}
              </div>
              )}
              <p className="muted">
                Actual: {lpHistory[lpHistory.length - 1].tier} {lpHistory[lpHistory.length - 1].rank} · {lpHistory[lpHistory.length - 1].lp} PL
              </p>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
