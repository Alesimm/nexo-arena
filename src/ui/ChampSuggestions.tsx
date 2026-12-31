import { useEffect, useMemo, useState } from 'react';
import {
  fetchCounters,
  fetchLcuMe,
  fetchModeEvals,
  fetchOpggPicks,
  scoutRiotAccounts,
  type ChampSelectState,
  type LcuMeProfile,
  type ModeChampEval,
  type OpggPicksData,
  type RiotAccountScout,
} from '../bridge/client';
import { teamComposition } from '../core/builds';
import { selectPosition } from '../core/selectRole';
import { compositionFit, counterEdge, guessLaneOpponent, recommendBans, type CounterMap } from '../core/picks';
import { classifyQueueMode, LANE_ROLE } from '../core/live';
import { loadLastProfile, rememberProfile } from '../core/profileCache';
import { isRealGame } from '../core/progress';
import { ROLES, ROLE_LABEL } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useMetaData } from '../data/meta';
import { useApp } from '../store/store';
import { BlitzBuildBoard } from './BlitzBuildBoard';
import { cx, Segmented, tierBadge } from './kit';

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const EMPTY_CS: ChampSelectState = {
  isCustom: false,
  phase: 'PLANNING',
  timeLeftSec: 0,
  localCellId: null,
  myTeam: [],
  theirTeam: [],
  bans: { myTeam: [], theirTeam: [] },
};

interface PersonalChampStat {
  games: number;
  wins: number;
  winRate: number;
  kda?: number;
  masteryLevel?: number;
  masteryPoints?: number;
}

interface ScoredPick {
  champ: Champ;
  score: number;
  tier: number;
  winRate: number;
  games: number;
  masteryLevel?: number;
  myWr?: number;
  myGames?: number;
  reasons: string[];
}

/**
 * Vista de Selección de campeones:
 * - Detecta el modo exacto (Solo/Dúo, Flexible, Normal, ARAM, ARAM Caos, Arena, URF, Personalizada).
 * - Combina tu línea asignada, la Tier List y sinergias del parche y tus estadísticas personales.
 */
export function ChampSuggestions({ cs: rawCs }: { cs?: ChampSelectState | null }) {
  const cs = rawCs ?? EMPTY_CS;
  const app = useApp();
  const { data: champs } = useChampions();
  const version = champs?.version ?? null;
  const { data: meta } = useMetaData(version);
  const [counters, setCounters] = useState<{ key: string; map: CounterMap } | null>(null);
  const meSlot = cs.myTeam.find((m) => cs.localCellId != null && m.cellId === cs.localCellId);
  const myPos = selectPosition(cs, meta);
  const autoRole = myPos ? LANE_ROLE[myPos] : 'MID';
  const modeInfo = useMemo(
    () =>
      classifyQueueMode({
        queueId: cs.queueId,
        gameMode: cs.gameMode,
        queueName: cs.queueName,
        isCustom: cs.isCustom,
        benchEnabled: cs.benchEnabled,
      }),
    [cs.queueId, cs.gameMode, cs.queueName, cs.isCustom, cs.benchEnabled],
  );
  const detectedAram = modeInfo.isAram;

  const [viewMode, setViewMode] = useState<'rift' | 'aram'>(detectedAram ? 'aram' : 'rift');
  const [role, setRole] = useState<string>(autoRole);
  const [vsKey, setVsKey] = useState<string>('');
  const [mode, setMode] = useState<'balanced' | 'meta' | 'mains'>('balanced');
  const [showAllTier, setShowAllTier] = useState(false);
  const [showAllSyn, setShowAllSyn] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string; data: OpggPicksData | null } | null>(null);
  const [aramEvals, setAramEvals] = useState<Record<string, ModeChampEval>>({});
  const [lcuMe, setLcuMe] = useState<LcuMeProfile | null>(() => loadLastProfile());
  const [myOpgg, setMyOpgg] = useState<RiotAccountScout | null>(null);
  const [previewChamp, setPreviewChamp] = useState<Champ | null>(null);

  useEffect(() => {
    setViewMode(detectedAram ? 'aram' : 'rift');
  }, [detectedAram]);

  useEffect(() => {
    if (myPos) setRole(LANE_ROLE[myPos]);
  }, [myPos]);

  // 1) Carga perfil personal del cliente (maestrías + últimas 20 partidas) con respaldo local si LoL está cerrado.
  useEffect(() => {
    let alive = true;
    fetchLcuMe()
      .then((me) => {
        const known = rememberProfile(me);
        if (!alive) return;
        setLcuMe(known);
        if (me.riotId && me.riotId.includes('#')) {
          scoutRiotAccounts([{ riotId: me.riotId, puuid: me.puuid ?? undefined }], app.settings.region)
            .then((res) => {
              if (!alive) return;
              const entry = res.results[me.riotId.toLowerCase()];
              if (entry) setMyOpgg(entry);
            })
            .catch(() => null);
        }
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [app.settings.region]);

  // Estadísticas personales consolidadas por championKey (historial LCU + temporada OP.GG + maestría).
  const personalByKey = useMemo(() => {
    const map = new Map<string, PersonalChampStat>();
    for (const m of lcuMe?.mastery ?? []) {
      map.set(m.championKey, { games: 0, wins: 0, winRate: 0, masteryLevel: m.level, masteryPoints: m.points });
    }
    const recentAgg = new Map<string, { games: number; wins: number; k: number; d: number; a: number }>();
    for (const g of lcuMe?.matches ?? []) {
      if (!g.championKey || !isRealGame(g)) continue;
      const cur = recentAgg.get(g.championKey) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0 };
      cur.games++;
      if (g.win) cur.wins++;
      cur.k += g.k;
      cur.d += g.d;
      cur.a += g.a;
      recentAgg.set(g.championKey, cur);
    }
    for (const [key, r] of recentAgg) {
      const prev = map.get(key);
      map.set(key, {
        games: r.games,
        wins: r.wins,
        winRate: r.wins / r.games,
        kda: (r.k + r.a) / Math.max(1, r.d),
        masteryLevel: prev?.masteryLevel,
        masteryPoints: prev?.masteryPoints,
      });
    }
    for (const sc of myOpgg?.topChamps ?? []) {
      const prev = map.get(sc.championKey);
      if (!prev || sc.play > prev.games) {
        map.set(sc.championKey, {
          games: sc.play,
          wins: sc.win,
          winRate: sc.winRate,
          kda: prev?.kda,
          masteryLevel: prev?.masteryLevel,
          masteryPoints: prev?.masteryPoints,
        });
      }
    }
    return map;
  }, [lcuMe, myOpgg]);

  const champByNorm = useMemo(() => {
    const map = new Map<string, Champ>();
    if (!champs) return map;
    for (const c of champs.list) {
      map.set(normName(c.name), c);
      map.set(normName(c.id), c);
    }
    return map;
  }, [champs]);

  // En ARAM / ARAM Caos: evaluamos tu campeón, la banca, tu equipo y tus favoritos personales.
  const aramPool = useMemo(() => {
    if (!champs) return { mine: undefined as Champ | undefined, bench: [] as Champ[], team: [] as Champ[], favs: [] as Champ[] };
    const mine = meSlot?.championKey ? champs.byKey[meSlot.championKey] : undefined;
    const bench = (cs.benchChampions ?? []).map((k) => champs.byKey[k]).filter((c): c is Champ => Boolean(c));
    const team = cs.myTeam
      .filter((m) => m.cellId !== cs.localCellId && m.championKey)
      .map((m) => champs.byKey[m.championKey!])
      .filter((c): c is Champ => Boolean(c));
    const favs = (lcuMe?.mastery ?? [])
      .slice(0, 6)
      .map((m) => champs.byKey[m.championKey])
      .filter((c): c is Champ => Boolean(c));
    return { mine, bench, team, favs };
  }, [champs, meSlot?.championKey, cs.benchChampions, cs.myTeam, cs.localCellId, lcuMe]);

  const aramIdsKey = useMemo(() => {
    const base = [aramPool.mine?.id, ...aramPool.bench.map((c) => c.id), ...aramPool.team.map((c) => c.id)].filter((x): x is string => Boolean(x));
    const list = base.length ? base : aramPool.favs.map((c) => c.id);
    return [...new Set(list)].slice(0, 12).join(',');
  }, [aramPool]);

  useEffect(() => {
    if (viewMode !== 'aram' || !aramIdsKey) return;
    let alive = true;
    fetchModeEvals(aramIdsKey.split(','), 'ARAM').then((res) => {
      if (alive) setAramEvals((prev) => ({ ...prev, ...res }));
    });
    return () => {
      alive = false;
    };
  }, [viewMode, aramIdsKey]);

  const anchorAlly = useMemo(() => {
    if (!champs) return null;
    const candidate = cs.myTeam.find((m) => m.cellId !== cs.localCellId && m.championKey && LANE_ROLE[m.position ?? ''] && LANE_ROLE[m.position ?? ''] !== role);
    if (!candidate?.championKey) return null;
    const ch = champs.byKey[candidate.championKey];
    if (!ch) return null;
    return { champ: ch, role: LANE_ROLE[candidate.position ?? ''] };
  }, [cs.myTeam, cs.localCellId, champs, role]);

  // Al cambiar de línea no se enseña la lista de la anterior mientras llega la nueva.
  const picksKey = `${role}:${anchorAlly?.champ.id ?? ''}:${anchorAlly?.role ?? ''}`;
  useEffect(() => {
    if (viewMode !== 'rift') return;
    let alive = true;
    let retry = 0;
    const load = () =>
      void fetchOpggPicks(role, anchorAlly?.champ.id, anchorAlly?.role).then((data) => {
        if (!alive) return;
        setLoaded({ key: picksKey, data });
        if (!data) retry = window.setTimeout(load, 15_000);
      });
    load();
    return () => {
      alive = false;
      window.clearTimeout(retry);
    };
  }, [viewMode, picksKey]);
  const picks = loaded?.key.startsWith(`${role}:`) ? loaded.data : null;
  const picksFailed = loaded?.key === picksKey && !loaded.data;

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
    return matchingEnemy?.championKey ? champs.byKey[matchingEnemy.championKey] : guessLaneOpponent(enemyPicks, role, meta?.recsByChampKey);
  }, [champs, vsKey, cs.theirTeam, role, enemyPicks, meta]);

  const vsCounterKey = viewMode === 'rift' && vsChamp ? `${vsChamp.id}:${role}` : null;
  useEffect(() => {
    if (!vsCounterKey) return;
    let alive = true;
    const [id, pos] = vsCounterKey.split(':');
    void fetchCounters(id, pos).then((map) => {
      if (alive && map) setCounters({ key: vsCounterKey, map });
    });
    return () => {
      alive = false;
    };
  }, [vsCounterKey]);
  const vsCounters = counters && counters.key === vsCounterKey ? counters.map : null;

  const unavailableKeys = useMemo(() => {
    const s = new Set<string>([...cs.bans.myTeam, ...cs.bans.theirTeam]);
    for (const m of [...cs.myTeam, ...cs.theirTeam]) {
      if (m.cellId !== cs.localCellId && m.championKey) s.add(m.championKey);
    }
    return s;
  }, [cs]);

  const favoriteChamps = useMemo(() => {
    if (!champs) return [];
    const items: { champ: Champ; stat: PersonalChampStat }[] = [];
    for (const [key, stat] of personalByKey) {
      const ch = champs.byKey[key];
      if (ch) items.push({ champ: ch, stat });
    }
    return items
      .sort((a, b) => b.stat.games - a.stat.games || (b.stat.masteryPoints ?? 0) - (a.stat.masteryPoints ?? 0))
      .slice(0, 6);
  }, [champs, personalByKey]);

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
      let score = 50 + (entry.winRate - 0.48) * 175 + Math.max(0, 4 - entry.tier) * 4;
      if (entry.tier <= 1) reasons.push(`Tier S en ${ROLE_LABEL[role] ?? role}`);

      const myStat = personalByKey.get(champ.key);
      if (myStat) {
        if (myStat.games >= 2) {
          const wrPct = Math.round(myStat.winRate * 100);
          const mult = mode === 'mains' ? 2.2 : mode === 'balanced' ? 1.3 : 0.4;
          score += ((myStat.winRate - 0.48) * 45 + Math.min(10, myStat.games * 0.9)) * mult;
          reasons.unshift(`Ganas el ${wrPct}% (${myStat.games}P)`);
        } else if (myStat.masteryLevel) {
          const bonus = mode === 'mains' ? 18 : mode === 'balanced' ? 8 : 2;
          score += Math.min(bonus, 3 + myStat.masteryLevel * 1.1);
          reasons.push(`Maestría ${myStat.masteryLevel}`);
        }
      }

      const edge = counterEdge(vsCounters, champ.key);
      if (edge && vsChamp) {
        score += edge.edge * 320;
        if (edge.edge >= 0.008) reasons.unshift(`${(edge.winRate * 100).toFixed(1)}% contra ${vsChamp.name}`);
        else if (edge.edge <= -0.012) reasons.push(`Sufre contra ${vsChamp.name}`);
      }
      const fit = compositionFit(champ, enemyPicks);
      if (fit) {
        score += fit.points;
        reasons.push(fit.reason);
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
          reasons.push('Falta primera línea');
        }
      }

      out.push({
        champ,
        score,
        tier: entry.tier,
        winRate: entry.winRate,
        games: entry.play,
        masteryLevel: myStat?.masteryLevel,
        myWr: myStat && myStat.games >= 1 ? Math.round(myStat.winRate * 100) : undefined,
        myGames: myStat?.games,
        reasons,
      });
    }
    // Se ordena con la puntuación exacta y solo se redondea lo que se enseña.
    return out
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((p) => ({ ...p, score: Math.min(98, Math.max(30, Math.round(p.score))) }));
  }, [tierEntries, synEntries, allyPicks, unavailableKeys, personalByKey, mode, anchorAlly, role, vsCounters, vsChamp, enemyPicks]);

  // Bloqueos: protegen a tu campeón más jugado en esta línea o, si no hay historial, al mejor recomendado.
  const mainInRole = useMemo(
    () => favoriteChamps.find((f) => f.stat.games >= 3 && tierEntries.some((t) => t.champ.key === f.champ.key))?.champ ?? suggestions[0]?.champ ?? null,
    [favoriteChamps, tierEntries, suggestions],
  );
  const [mainCounters, setMainCounters] = useState<{ key: string; map: CounterMap } | null>(null);
  const mainKey = viewMode === 'rift' && mainInRole ? `${mainInRole.id}:${role}` : null;
  useEffect(() => {
    if (!mainKey) return;
    let alive = true;
    const [id, pos] = mainKey.split(':');
    void fetchCounters(id, pos).then((map) => {
      if (alive && map) setMainCounters({ key: mainKey, map });
    });
    return () => {
      alive = false;
    };
  }, [mainKey]);
  const bans = useMemo(
    () =>
      recommendBans(
        tierEntries.map(({ entry, champ }) => ({ champ, tier: entry.tier, winRate: entry.winRate, pickRate: entry.pickRate })),
        { exclude: unavailableKeys, main: mainInRole, mainCounters: mainCounters?.key === mainKey ? mainCounters?.map : null },
      ),
    [tierEntries, unavailableKeys, mainInRole, mainCounters, mainKey],
  );

  if (!champs || !version) return <p className="muted">Cargando campeones y estadísticas del parche…</p>;

  if (previewChamp) {
    const posMap: Record<string, string> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', ADC: 'BOTTOM', SUPPORT: 'UTILITY' };
    return (
      <div className="csug-preview">
        <div className="row between center-y" style={{ marginBottom: 10 }}>
          <button type="button" className="btn ghost sm" onClick={() => setPreviewChamp(null)}>
            ← Volver a Sugerencias de pick
          </button>
          <small className="muted">
            {viewMode === 'aram' ? cs.queueName ?? 'ARAM / ARAM Caos' : `${ROLE_LABEL[role]}${vsChamp ? ` vs ${vsChamp.name}` : ''}`}
          </small>
        </div>
        <BlitzBuildBoard
          champ={previewChamp}
          allyChamps={[...allyPicks, previewChamp]}
          enemyChamps={enemyPicks}
          laneOpponent={viewMode === 'aram' ? undefined : vsChamp}
          mapId={viewMode === 'aram' ? 12 : modeInfo.mapId}
          queueName={viewMode === 'aram' ? (modeInfo.isAram ? modeInfo.queueName : 'ARAM') : modeInfo.queueName}
          position={viewMode === 'aram' ? 'MIDDLE' : posMap[role]}
          compact
        />
      </div>
    );
  }

  // Vista dedicada para ARAM / ARAM Caos / Modos especiales
  if (viewMode === 'aram') {
    const hasRoomPicks = Boolean(aramPool.mine || aramPool.bench.length);
    const selectable = hasRoomPicks ? [...(aramPool.mine ? [aramPool.mine] : []), ...aramPool.bench] : aramPool.favs;
    const rankedSelectable = selectable
      .map((c) => ({ champ: c, ev: aramEvals[c.id], isMine: c.id === aramPool.mine?.id, myStat: personalByKey.get(c.key) }))
      .sort((a, b) => (a.ev?.tier ?? 9) - (b.ev?.tier ?? 9) || (b.ev?.winRate ?? 0) - (a.ev?.winRate ?? 0));
    const bestId = rankedSelectable[0]?.champ.id;
    const comp = teamComposition([...(aramPool.mine ? [aramPool.mine] : []), ...aramPool.team]);

    return (
      <section className="csug-shell">
        <header className="csug-top">
          <div className="row gap-s center-y wrap">
            <span className="csug-pill">{modeInfo.isAram ? modeInfo.label : 'ARAM / Caos'}</span>
            <span className="muted" style={{ fontSize: 12 }}>
              {modeInfo.strategy}
              {hasRoomPicks ? ` · Equipo: ${comp.adPct}% AD / ${comp.apPct}% AP` : ''}
            </span>
          </div>
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'aram', label: 'ARAM / Caos' },
              { value: 'rift', label: 'Grieta' },
            ]}
          />
        </header>

        <div className="csug-aram-block">
          <div className="csug-sugs-head">
            <div>
              <h3>{hasRoomPicks ? `Tus opciones en sala (${selectable.length})` : 'Tus mejores campeones evaluados para ARAM'}</h3>
              <p className="muted">
                {hasRoomPicks
                  ? 'Tu campeón asignado y toda la banca, ordenados de Tier S+ a D con tu maestría y win rate.'
                  : 'Vista previa de tus campeones favoritos con su Tier actual de ARAM. Al entrar a sala evaluará tu banca en vivo.'}
              </p>
            </div>
          </div>

          {rankedSelectable.length === 0 ? (
            <p className="muted">Abre League of Legends para evaluar tus campeones y la banca de ARAM.</p>
          ) : (
            <div className="csug-grid">
              {rankedSelectable.map(({ champ, ev, isMine, myStat }) => {
                const tb = tierBadge(ev?.tier);
                const isBest = champ.id === bestId && rankedSelectable.length > 1;
                return (
                  <button key={champ.id} type="button" className={cx('csug-pick-card', isBest && 'best-pick')} onClick={() => setPreviewChamp(champ)}>
                    <span className="csug-score">
                      {isMine ? <em className="tag">Actual</em> : isBest ? <em className="scout-tag good">Mejor opción</em> : <em className="muted">{hasRoomPicks ? 'Banca' : 'Tu cuenta'}</em>}
                    </span>
                    <span className="csug-pick-avatar">
                      <img src={img.square(version, champ.id)} width={60} height={60} alt={champ.name} />
                      {myStat?.masteryLevel != null && myStat.masteryLevel >= 5 && <em className="csug-mast">M{myStat.masteryLevel}</em>}
                      <b className={cx('csug-tbadge', tb.cls)}>{tb.label}</b>
                    </span>
                    <strong>{champ.name}</strong>
                    <small className="csug-rank">
                      {ev ? `Tier ${tb.label} · ${(ev.winRate * 100).toFixed(1)}% de victorias en ARAM` : 'Evaluando estadísticas…'}
                    </small>
                    <span className="csug-hint">
                      {myStat && myStat.games >= 1
                        ? `Tu cuenta: ${Math.round(myStat.winRate * 100)}% de victorias (${myStat.games}P) · Ver build`
                        : 'Clic para ver build y aumentos'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {aramPool.team.length > 0 && (
          <div className="csug-card">
            <div className="csug-card-head">
              <strong>Tu equipo en sala ({aramPool.team.length + (aramPool.mine ? 1 : 0)})</strong>
            </div>
            <div className="row gap wrap">
              {aramPool.team.map((c) => {
                const ev = aramEvals[c.id];
                const tb = tierBadge(ev?.tier);
                return (
                  <button key={c.id} type="button" className="meta-pill" onClick={() => setPreviewChamp(c)}>
                    <img src={img.square(version, c.id)} width={24} height={24} alt={c.name} />
                    <strong>{c.name}</strong>
                    <span className={cx('tier-pill', tb.cls)}>{tb.label}</span>
                    {ev && <small>{(ev.winRate * 100).toFixed(1)}%</small>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="csug-patch">Parche {version} · Estadísticas reales de ARAM + Tu cuenta</div>
      </section>
    );
  }

  const visibleTier = tierEntries.slice(0, showAllTier ? 14 : 6);
  const visibleSyn = synEntries.slice(0, showAllSyn ? 10 : 3);

  return (
    <section className="csug-shell">
      <header className="csug-top">
        <div className="col gap-s" style={{ minWidth: 0 }}>
          <div className="row gap-s center-y wrap">
            <span className="csug-pill">Picks para {ROLE_LABEL[role] ?? role}</span>
            <span className={cx('queue-pill', modeInfo.kind === 'ranked_solo' ? 'solo' : modeInfo.kind === 'ranked_flex' ? 'flex' : modeInfo.isAram ? 'aram' : '')}>
              {modeInfo.label}
            </span>
          </div>
          <small className="muted">{modeInfo.strategy}</small>
        </div>
        <div className="csug-filters">
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'rift', label: 'Grieta' },
              { value: 'aram', label: 'ARAM / Caos' },
            ]}
          />
          <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Línea">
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
              <strong>Tier List · {ROLE_LABEL[role]}</strong>
            </div>
            {!tierEntries.length ? (
              <p className="muted" style={{ fontSize: 12 }}>
                {picksFailed ? 'La fuente no responde. Se vuelve a intentar en unos segundos.' : 'Cargando tier list actual…'}
              </p>
            ) : (
              <div className="csug-list">
                {visibleTier.map(({ entry, champ }) => {
                  const tm = tierBadge(entry.tier);
                  const taken = unavailableKeys.has(champ.key);
                  return (
                    <button key={champ.id} type="button" className={cx('csug-tier-row', taken && 'taken')} onClick={() => setPreviewChamp(champ)} title={`Ver build de ${champ.name}`}>
                      <span className="csug-thumb">
                        <img src={img.square(version, champ.id)} width={34} height={34} alt={champ.name} />
                        <b className={cx('csug-tbadge', tm.cls)}>{tm.label}</b>
                      </span>
                      <span className="csug-tname">
                        <strong>{champ.name}</strong>
                        <small>{entry.play.toLocaleString('es')} partidas</small>
                      </span>
                      <span className="csug-twr">
                        <small>Victorias</small>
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

          {bans.length > 0 && (
            <div className="csug-card">
              <div className="csug-card-head">
                <strong>A quién bloquear</strong>
              </div>
              <div className="csug-list">
                {bans.map((b) => (
                  <button key={b.champ.id} type="button" className="csug-tier-row" onClick={() => setPreviewChamp(b.champ)} title={`Ver build de ${b.champ.name}`}>
                    <span className="csug-thumb">
                      <img src={img.square(version, b.champ.id)} width={34} height={34} alt="" />
                    </span>
                    <span className="csug-tname">
                      <strong>{b.champ.name}</strong>
                      <small className="csug-ban-why">{b.reason}</small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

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
                        <small>{syn.play.toLocaleString('es')} partidas</small>
                      </span>
                      <span className="csug-twr">
                        <small>Victorias</small>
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
              <strong>Tus mejores campeones{lcuMe?.riotId ? ` · ${lcuMe.riotId}` : ''}</strong>
              <p className="muted">Según tu historial reciente, win rate de temporada y maestrías en tu cuenta.</p>
            </div>
            <div className="csug-fav-strip">
              {favoriteChamps.length > 0 ? (
                favoriteChamps.map(({ champ, stat }) => (
                  <button
                    key={champ.id}
                    type="button"
                    className="csug-fav-btn"
                    onClick={() => setPreviewChamp(champ)}
                    title={`${champ.name}${stat.games ? ` · ${Math.round(stat.winRate * 100)}% de victorias (${stat.games}P)` : ''}${stat.masteryLevel ? ` · Maestría ${stat.masteryLevel}` : ''}`}
                  >
                    <img src={img.square(version, champ.id)} width={44} height={44} alt={champ.name} />
                    {stat.games > 0 && <em className={cx('csug-fav-wr', stat.winRate >= 0.52 && 'good')}>{Math.round(stat.winRate * 100)}%</em>}
                  </button>
                ))
              ) : (
                <small className="muted">Abre League of Legends para sincronizar tus estadísticas</small>
              )}
            </div>
          </div>

          <div className="csug-sugs-head">
            <div>
              <h3>{vsChamp ? `Mejores picks contra ${vsChamp.name}` : `Recomendados para ti (${ROLE_LABEL[role]})`}</h3>
              <p className="muted">
                {enemyPicks.length
                  ? 'Se recalcula con cada pick rival: enfrentamiento directo, composición enemiga, meta y tu historial.'
                  : 'Meta de tu línea, tu historial y sinergias. Se ajustará cuando los rivales empiecen a elegir.'}
              </p>
              {enemyPicks.length > 0 && (
                <div className="csug-enemies">
                  {enemyPicks.map((c) => (
                    <button key={c.key} type="button" className={cx(vsChamp?.key === c.key && 'on')} onClick={() => setVsKey(c.key)} title={`Marcar a ${c.name} como tu rival de línea`}>
                      <img src={img.square(version, c.id)} width={30} height={30} alt={c.name} />
                    </button>
                  ))}
                  <small className="muted">{vsChamp ? `Rival de línea: ${vsChamp.name}` : 'Toca a tu rival de línea'}</small>
                </div>
              )}
            </div>
            <div className="segmented">
              <button type="button" className={cx(mode === 'balanced' && 'on')} onClick={() => setMode('balanced')}>
                Para mi cuenta
              </button>
              <button type="button" className={cx(mode === 'meta' && 'on')} onClick={() => setMode('meta')}>
                Solo meta
              </button>
              <button type="button" className={cx(mode === 'mains' && 'on')} onClick={() => setMode('mains')}>
                Mis campeones
              </button>
            </div>
          </div>

          <div className="csug-grid">
            {suggestions.map((s, idx) => {
              const tm = tierBadge(s.tier);
              const dash = 44;
              const off = dash - (dash * s.score) / 100;
              return (
                <button key={s.champ.id} type="button" className="csug-pick-card" onClick={() => setPreviewChamp(s.champ)}>
                  <span className="csug-score" title={`Afinidad ${s.score}/100 · ${(s.winRate * 100).toFixed(1)}% de victorias en el parche`}>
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
                  <small className="csug-rank">
                    #{idx + 1} · Meta {(s.winRate * 100).toFixed(1)}% de victorias
                    {s.myWr != null ? ` · Tú ${s.myWr}%` : ''}
                  </small>
                  <span className="csug-hint">{s.reasons.slice(0, 2).join(' · ') || 'Clic para ver build'}</span>
                </button>
              );
            })}
          </div>
          <div className="csug-patch">Parche {version} · Fuentes públicas y estadísticas de tu cuenta</div>
        </div>
      </div>
    </section>
  );
}
