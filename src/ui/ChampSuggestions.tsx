import { useEffect, useMemo, useState } from 'react';
import { fetchLcuMe, fetchOpggPicks, type ChampSelectState, type LcuMeProfile, type OpggPicksData } from '../bridge/client';
import { teamComposition } from '../core/builds';
import { LANE_ROLE } from '../core/live';
import { ROLES, ROLE_LABEL } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { cx } from './kit';
import { BlitzBuildBoard } from '../pages/Builds';

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const TIER_META = (tier: number): { label: string; cls: string } => {
  if (tier <= 0) return { label: 'S+', cls: 's' };
  if (tier === 1) return { label: 'S', cls: 's' };
  if (tier === 2) return { label: 'A', cls: 'a' };
  if (tier === 3) return { label: 'B', cls: 'b' };
  return { label: 'C', cls: 'c' };
};

interface ScoredPick {
  champ: Champ;
  score: number;
  tier: number;
  winRate: number;
  games: number;
  masteryLevel?: number;
  reasons: string[];
}

/**
 * Vista de Selección de campeones estilo Blitz:
 * - Izquierda: Tier List de Picks por rol (OP.GG real) + Sinergias con aliados elegidos.
 * - Derecha: Tus Picks Favoritos (maestrías/historial) + Grid 3x2 de Sugerencias Personalizadas.
 */
export function ChampSuggestions({ cs }: { cs: ChampSelectState }) {
  const { data: champs } = useChampions();
  const version = champs?.version ?? null;
  const meSlot = cs.myTeam.find((m) => cs.localCellId != null && m.cellId === cs.localCellId);
  const autoRole = meSlot?.position ? (LANE_ROLE[meSlot.position] ?? 'MID') : 'MID';

  const [role, setRole] = useState<string>(autoRole);
  const [vsKey, setVsKey] = useState<string>('');
  const [mode, setMode] = useState<'balanced' | 'meta' | 'mains'>('balanced');
  const [showAllTier, setShowAllTier] = useState(false);
  const [showAllSyn, setShowAllSyn] = useState(false);
  const [picks, setPicks] = useState<OpggPicksData | null>(null);
  const [lcuMe, setLcuMe] = useState<LcuMeProfile | null>(null);
  const [previewChamp, setPreviewChamp] = useState<Champ | null>(null);

  useEffect(() => {
    if (meSlot?.position && LANE_ROLE[meSlot.position]) setRole(LANE_ROLE[meSlot.position]);
  }, [meSlot?.position]);

  // Carga maestrías del usuario (sin API key, vía LCU).
  useEffect(() => {
    let alive = true;
    fetchLcuMe()
      .then((me) => alive && setLcuMe(me))
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, []);

  // Índice rápido por nombre normalizado e ID para cruzar OP.GG <-> Data Dragon.
  const champByNorm = useMemo(() => {
    const map = new Map<string, Champ>();
    if (!champs) return map;
    for (const c of champs.list) {
      map.set(normName(c.name), c);
      map.set(normName(c.id), c);
    }
    return map;
  }, [champs]);

  // Aliado principal para consultar sinergias reales (prioriza rol distinto al nuestro con campeón ya elegido).
  const anchorAlly = useMemo(() => {
    if (!champs) return null;
    const candidate = cs.myTeam.find((m) => m.cellId !== cs.localCellId && m.championKey && LANE_ROLE[m.position ?? ''] && LANE_ROLE[m.position ?? ''] !== role);
    if (!candidate?.championKey) return null;
    const ch = champs.byKey[candidate.championKey];
    if (!ch) return null;
    return { champ: ch, role: LANE_ROLE[candidate.position ?? ''] };
  }, [cs.myTeam, cs.localCellId, champs, role]);

  useEffect(() => {
    let alive = true;
    fetchOpggPicks(role, anchorAlly?.champ.id, anchorAlly?.role).then((res) => {
      if (alive) setPicks(res);
    });
    return () => {
      alive = false;
    };
  }, [role, anchorAlly?.champ.id, anchorAlly?.role]);

  const enemyPicks = useMemo(() => {
    if (!champs) return [];
    return cs.theirTeam.map((m) => (m.championKey ? champs.byKey[m.championKey] : undefined)).filter((c): c is Champ => Boolean(c));
  }, [cs.theirTeam, champs]);

  const allyPicks = useMemo(() => {
    if (!champs) return [];
    return cs.myTeam
      .filter((m) => m.cellId !== cs.localCellId)
      .map((m) => (m.championKey ? champs.byKey[m.championKey] : undefined))
      .filter((c): c is Champ => Boolean(c));
  }, [cs.myTeam, cs.localCellId, champs]);

  const vsChamp = useMemo(() => {
    if (!champs) return undefined;
    if (vsKey) return champs.byKey[vsKey];
    const matchingEnemy = cs.theirTeam.find((m) => m.championKey && LANE_ROLE[m.position ?? ''] === role);
    return matchingEnemy?.championKey ? champs.byKey[matchingEnemy.championKey] : enemyPicks[0];
  }, [champs, vsKey, cs.theirTeam, role, enemyPicks]);

  const unavailableKeys = useMemo(() => {
    const s = new Set<string>([...cs.bans.myTeam, ...cs.bans.theirTeam]);
    for (const m of [...cs.myTeam, ...cs.theirTeam]) {
      if (m.cellId !== cs.localCellId && m.championKey) s.add(m.championKey);
    }
    return s;
  }, [cs]);

  const masteryByKey = useMemo(() => {
    const map = new Map<string, { level: number; points: number }>();
    for (const m of lcuMe?.mastery ?? []) map.set(m.championKey, { level: m.level, points: m.points });
    return map;
  }, [lcuMe]);

  const favoriteChamps = useMemo(() => {
    if (!champs || !lcuMe?.mastery.length) return [];
    return lcuMe.mastery
      .slice(0, 6)
      .map((m) => ({ champ: champs.byKey[m.championKey], level: m.level, points: m.points }))
      .filter((x): x is { champ: Champ; level: number; points: number } => Boolean(x.champ));
  }, [champs, lcuMe]);

  const tierEntries = useMemo(() => {
    if (!picks?.tierList.length) return [];
    return picks.tierList
      .map((entry) => ({ entry, champ: champByNorm.get(normName(entry.name)) }))
      .filter((x): x is { entry: NonNullable<typeof picks>['tierList'][number]; champ: Champ } => Boolean(x.champ));
  }, [picks, champByNorm]);

  const synEntries = useMemo(() => {
    if (!picks?.synergies.length || !champs) return [];
    return picks.synergies
      .map((s) => ({ syn: s, champ: champs.byKey[s.championId] ?? champByNorm.get(normName(s.name)) }))
      .filter((x): x is { syn: NonNullable<typeof picks>['synergies'][number]; champ: Champ } => Boolean(x.champ))
      .sort((a, b) => b.syn.winRate - a.syn.winRate);
  }, [picks, champs, champByNorm]);

  const suggestions = useMemo<ScoredPick[]>(() => {
    if (!tierEntries.length) return [];
    const comp = teamComposition(allyPicks);
    const synMap = new Map<string, number>();
    for (const s of synEntries) synMap.set(s.champ.id, s.syn.winRate);

    const out: ScoredPick[] = [];
    for (const { entry, champ } of tierEntries) {
      if (unavailableKeys.has(champ.key)) continue;
      const reasons: string[] = [];
      // Puntuación base desde el meta real OP.GG (winRate + tier)
      let score = 50 + (entry.winRate - 0.48) * 180 + Math.max(0, 4 - entry.tier) * 4;
      if (entry.tier <= 1) reasons.push('Tier S del parche');

      const mast = masteryByKey.get(champ.key);
      if (mast) {
        const bonus = mode === 'mains' ? 20 : mode === 'balanced' ? 8 : 2;
        score += Math.min(bonus, 3 + mast.level * 1.1);
        reasons.push(`Maestría ${mast.level}`);
      }

      const synWr = synMap.get(champ.id);
      if (synWr && synWr >= 0.51 && mode !== 'mains') {
        score += (synWr - 0.5) * 90;
        if (anchorAlly) reasons.push(`Sinergia c/ ${anchorAlly.champ.name}`);
      }

      if (allyPicks.length >= 2 && mode === 'balanced') {
        const isAp = champ.tags.includes('Mage') || champ.tags.includes('Support');
        const isTank = champ.tags.includes('Tank');
        if (comp.apPct < 25 && isAp) {
          score += 5;
          reasons.push('Aporta daño mágico');
        }
        if (comp.tankCount === 0 && isTank) {
          score += 5;
          reasons.push('Falta frontline');
        }
      }

      out.push({
        champ,
        score: Math.min(96, Math.max(45, Math.round(score))),
        tier: entry.tier,
        winRate: entry.winRate,
        games: entry.play,
        masteryLevel: mast?.level,
        reasons,
      });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 6);
  }, [tierEntries, synEntries, allyPicks, unavailableKeys, masteryByKey, mode, anchorAlly]);

  if (!champs || !version) return <p className="muted">Cargando campeones y tier list del meta…</p>;

  if (previewChamp) {
    const posMap: Record<string, string> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', ADC: 'BOTTOM', SUPPORT: 'UTILITY' };
    return (
      <div className="csug-preview">
        <div className="row between center-y" style={{ marginBottom: 10 }}>
          <button type="button" className="btn ghost small" onClick={() => setPreviewChamp(null)}>
            ← Volver a Sugerencias de pick
          </button>
          <small className="muted">
            {ROLE_LABEL[role]} {vsChamp ? `vs ${vsChamp.name}` : ''}
          </small>
        </div>
        <BlitzBuildBoard
          champ={previewChamp}
          allyChamps={[...allyPicks, previewChamp]}
          enemyChamps={enemyPicks}
          laneOpponent={vsChamp}
          position={posMap[role]}
          compact
        />
      </div>
    );
  }

  const visibleTier = tierEntries.slice(0, showAllTier ? 14 : 6);
  const visibleSyn = synEntries.slice(0, showAllSyn ? 10 : 3);

  return (
    <section className="csug-shell">
      <header className="csug-top">
        <span className="csug-pill">✨ Sugerencias</span>
        <div className="csug-filters">
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Rol">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          <span className="muted" style={{ fontSize: 11, fontWeight: 700 }}>
            VS
          </span>
          <select value={vsKey} onChange={(e) => setVsKey(e.target.value)} aria-label="Rival de línea">
            <option value="">{vsChamp ? `${vsChamp.name} (detectado)` : 'Sin rival'}</option>
            {enemyPicks.map((c) => (
              <option key={c.key} value={c.key}>
                {c.name} (rival)
              </option>
            ))}
            {champs.list.map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className="csug-layout">
        <aside className="csug-side">
          <div className="csug-card">
            <div className="csug-card-head">
              <span className="csug-shield">★</span>
              <strong>Tier List de Picks</strong>
            </div>
            {!tierEntries.length ? (
              <p className="muted" style={{ fontSize: 12 }}>
                Cargando tier list real…
              </p>
            ) : (
              <div className="csug-list">
                {visibleTier.map(({ entry, champ }) => {
                  const tm = TIER_META(entry.tier);
                  const taken = unavailableKeys.has(champ.key);
                  return (
                    <button key={champ.id} type="button" className={cx('csug-tier-row', taken && 'taken')} onClick={() => setPreviewChamp(champ)} title={`Ver build de ${champ.name}`}>
                      <span className="csug-thumb">
                        <img src={img.square(version, champ.id)} width={34} height={34} alt={champ.name} />
                        <b className={cx('csug-tbadge', tm.cls)}>{tm.label}</b>
                      </span>
                      <span className="csug-tname">
                        <strong>{champ.name}</strong>
                        <small>{entry.play.toLocaleString('es')} PARTIDAS</small>
                      </span>
                      <span className="csug-twr">
                        <small>WR</small>
                        <b className={entry.winRate >= 0.51 ? 'good' : ''}>{(entry.winRate * 100).toFixed(1)}%</b>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {tierEntries.length > 6 && (
              <button type="button" className="csug-more" onClick={() => setShowAllTier((v) => !v)}>
                {showAllTier ? 'Ver menos ▴' : 'Ver más ▾'}
              </button>
            )}
          </div>

          {anchorAlly && (
            <div className="csug-card">
              <div className="csug-card-head">
                <img src={img.square(version, anchorAlly.champ.id)} width={20} height={20} alt={anchorAlly.champ.name} style={{ borderRadius: 5 }} />
                <strong>
                  Sinergias con {anchorAlly.champ.name} ({synEntries.length})
                </strong>
              </div>
              {!synEntries.length ? (
                <p className="muted" style={{ fontSize: 12 }}>
                  Sin suficientes duplas registradas aún.
                </p>
              ) : (
                <div className="csug-list">
                  {visibleSyn.map(({ syn, champ }) => (
                    <button key={champ.id} type="button" className="csug-tier-row" onClick={() => setPreviewChamp(champ)}>
                      <span className="csug-thumb">
                        <img src={img.square(version, champ.id)} width={32} height={32} alt={champ.name} />
                      </span>
                      <span className="csug-tname">
                        <strong>{champ.name}</strong>
                        <small>{syn.play.toLocaleString('es')} PARTIDAS</small>
                      </span>
                      <span className="csug-twr">
                        <small>WR</small>
                        <b className={syn.winRate >= 0.52 ? 'good' : ''}>{(syn.winRate * 100).toFixed(1)}%</b>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {synEntries.length > 3 && (
                <button type="button" className="csug-more" onClick={() => setShowAllSyn((v) => !v)}>
                  {showAllSyn ? 'Ver menos ▴' : 'Ver más ▾'}
                </button>
              )}
            </div>
          )}
        </aside>

        <div className="csug-main">
          <div className="csug-favs">
            <div>
              <strong>Tus Picks Favoritos</strong>
              <p className="muted">Tus campeones con mayor maestría para consultar su build con un clic.</p>
            </div>
            <div className="csug-fav-strip">
              {favoriteChamps.length > 0 ? (
                favoriteChamps.map(({ champ, level, points }) => (
                  <button key={champ.id} type="button" className="csug-fav-btn" onClick={() => setPreviewChamp(champ)} title={`${champ.name} · Maestría ${level} (${points.toLocaleString('es')} pts)`}>
                    <img src={img.square(version, champ.id)} width={44} height={44} alt={champ.name} />
                  </button>
                ))
              ) : (
                <small className="muted">Abre LoL para ver tus maestrías</small>
              )}
            </div>
          </div>

          <div className="csug-sugs-head">
            <div>
              <h3>Sugerencias Personalizadas</h3>
              <p className="muted">Se actualiza según el meta de OP.GG, tus maestrías, aliados y rival de línea.</p>
            </div>
            <div className="segmented">
              <button type="button" className={cx(mode === 'balanced' && 'on')} onClick={() => setMode('balanced')}>
                Equilibrado
              </button>
              <button type="button" className={cx(mode === 'meta' && 'on')} onClick={() => setMode('meta')}>
                Solo Meta
              </button>
              <button type="button" className={cx(mode === 'mains' && 'on')} onClick={() => setMode('mains')}>
                Tus Mains
              </button>
            </div>
          </div>

          <div className="csug-grid">
            {suggestions.map((s, idx) => {
              const tm = TIER_META(s.tier);
              const dash = 44;
              const off = dash - (dash * s.score) / 100;
              return (
                <button key={s.champ.id} type="button" className="csug-pick-card" onClick={() => setPreviewChamp(s.champ)}>
                  <span className="csug-score" title={`Puntuación ${s.score}/100 · ${(s.winRate * 100).toFixed(1)}% WR`}>
                    {s.score}
                    <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                      <circle cx="9" cy="9" r="7" fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="2.2" />
                      <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeDasharray={dash} strokeDashoffset={off} transform="rotate(-90 9 9)" />
                    </svg>
                  </span>
                  <span className="csug-pick-avatar">
                    <img src={img.square(version, s.champ.id)} width={60} height={60} alt={s.champ.name} />
                    {s.masteryLevel != null && s.masteryLevel >= 5 && <em className="csug-mast">M{s.masteryLevel}</em>}
                    <b className={cx('csug-tbadge', tm.cls)}>{tm.label}</b>
                  </span>
                  <strong>{s.champ.name}</strong>
                  <small className="csug-rank">#{idx + 1} Sugerencia · {(s.winRate * 100).toFixed(1)}% WR</small>
                  <span className="csug-hint">{s.reasons.slice(0, 2).join(' · ') || 'Click para ver build'}</span>
                </button>
              );
            })}
          </div>
          <div className="csug-patch">Parche {version} · Datos OP.GG</div>
        </div>
      </div>
    </section>
  );
}
