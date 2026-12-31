import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  fetchLaneMatchup,
  fetchOpggBuild,
  importItemsToLcu,
  importRunesToLcu,
  importSpellsToLcu,
  useBridgeValue,
  type LaneMatchupGuide,
  type OpggBuildData,
} from '../bridge/client';
import { saveActiveBuild, useActiveBuild, type ActiveBuild } from '../core/activeBuild';
import { analyzeMatchup, csBenchmark, HEAVY_HEALERS, pickRuneRecommendation, teamComposition } from '../core/builds';
import { computeBuyPlan, ownsItem, rankSituational } from '../core/buy';
import { advantageOf, isEven, laneAdvice } from '../core/laneAdvice';
import { classifyQueueMode, LANE_ROLE } from '../core/live';
import { savedDay } from '../core/matchFormat';
import { buildSlots, isSupportUpgrade, LANE_POS_LABEL, LANE_POSITIONS, toLanePos, WORLD_ATLAS } from '../core/roles';
import { buildVariants, isFinished, variantForKeystone } from '../core/variants';
import { img, loadAbilities, useChampions, type Champ, type ChampAbility } from '../data/ddragon';
import { orderSpells } from '../core/autoImport';
import { buildGamePlan } from '../core/gamePlan';
import { buildRuneOptions, runePerks, type RuneOption } from '../core/runes';
import { SPELL_BY_KEY, useMetaData } from '../data/meta';
import { useApp } from '../store/store';
import { NotesCard, PartnersCard } from './BuildExtras';
import { cx, RoleIcon, tierBadge } from './kit';
import { RunePicker } from './RunePicker';

export { tierBadge };

/** «Rostro Espiritual (curación y RM)» → «Curación y RM»: el nombre del objeto ya se ve al lado. */
function shortReason(text: string): string {
  const inner = /\(([^)]+)\)$/.exec(text)?.[1] ?? text;
  return inner.charAt(0).toUpperCase() + inner.slice(1);
}

function fmtProAgo(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(1, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `hace ${diffH} h`;
  const diffD = Math.floor(diffH / 24);
  return `hace ${diffD} d`;
}

/** Conserva la misma lista mientras sus elementos no cambien. */
function useSameList<T>(list: T[]): T[] {
  const [kept, setKept] = useState(list);
  if (kept !== list && (kept.length !== list.length || list.some((x, i) => x !== kept[i]))) {
    setKept(list);
    return list;
  }
  return kept;
}

/**
 * Build completa de un campeón, en el orden en que se decide: runas, salida, ruta de compra y habilidades.
 * Con `live` la elección se comparte con el HUD y se puede corregir el rol detectado.
 */
export function BlitzBuildBoard({
  champ,
  enemyChamps: enemies = [],
  allyChamps: allies = [],
  laneOpponent,
  mapId = 11,
  queueName,
  position,
  gameTime,
  currentCs,
  compact = false,
  live = false,
  keystone,
  ownedIds,
  loading = false,
  headerRight,
  onSelectCounter,
}: {
  champ: Champ;
  enemyChamps?: Champ[];
  allyChamps?: Champ[];
  laneOpponent?: Champ;
  mapId?: number;
  queueName?: string | null;
  position?: string | null;
  gameTime?: number;
  currentCs?: number;
  compact?: boolean;
  live?: boolean;
  /** Piedra angular que llevas en la partida en curso. */
  keystone?: number | null;
  ownedIds?: number[];
  /** Pantalla de carga: el plan de partida pasa arriba, que es cuando da tiempo a leerlo. */
  loading?: boolean;
  headerRight?: ReactNode;
  onSelectCounter?: (champ: Champ) => void;
}) {
  // En partida llegan listas nuevas cada segundo con los mismos campeones: sin esto se recalcularía todo.
  const enemyChamps = useSameList(enemies);
  const allyChamps = useSameList(allies);
  const { data: champs } = useChampions();
  const { data: meta, error } = useMetaData(champs?.version ?? null);
  const liveMode = useBridgeValue((s) => s?.live?.gameMode ?? s?.champSelect?.gameMode ?? null);
  const canImport = useBridgeValue((s) => Boolean(s?.lcu.connected));
  const selecting = useBridgeValue((s) => Boolean(s?.champSelect));
  const shared = useActiveBuild(live ? champ.id : undefined, mapId);
  const [local, setLocal] = useState<Partial<ActiveBuild>>({});
  const choice: Partial<ActiveBuild> = (live ? shared : local) ?? {};
  const choose = (change: Partial<Pick<ActiveBuild, 'position' | 'variantId' | 'runeId' | 'keystone'>>) =>
    live ? saveActiveBuild(champ.id, mapId, change) : setLocal((cur) => ({ ...cur, ...change }));
  const detectedLane = toLanePos(position);
  // La fuente no publica Arena ni URF: ahí se enseña la build de clasificatoria y se dice.
  const kind = mapId === 11 ? classifyQueueMode({ queueName, gameMode: live ? liveMode : null }).kind : null;
  const borrowed = kind === 'arena' ? 'Arena' : kind === 'urf' ? 'URF' : null;
  const lane = mapId === 11 ? ((live ? choice.position : null) ?? detectedLane ?? 'MIDDLE') : 'MIDDLE';
  const [sortTab, setSortTab] = useState<'best' | 'wr' | 'common'>('best');
  const [opgg, setOpgg] = useState<OpggBuildData | null>(null);
  const [loadingOpgg, setLoadingOpgg] = useState(true);
  const [matchup, setMatchup] = useState<LaneMatchupGuide | null>(null);
  const [abilities, setAbilities] = useState<ChampAbility[] | null>(null);
  const [exportMsg, setExportMsg] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [exporting, setExporting] = useState<'items' | 'spells' | null>(null);
  const [runeBusy, setRuneBusy] = useState<string | null>(null);
  const [runeImported, setRuneImported] = useState<string | null>(null);
  const flashKey = useApp().settings.autoImport?.flashKey ?? 'F';
  const version = champs?.version ?? null;

  useEffect(() => {
    setLocal({});
    setRuneImported(null);
  }, [champ.id, mapId]);

  useEffect(() => {
    if (!laneOpponent || mapId === 12) {
      setMatchup(null);
      return;
    }
    let alive = true;
    fetchLaneMatchup(champ.id, laneOpponent.id, lane).then((m) => {
      if (alive) setMatchup(m);
    });
    return () => {
      alive = false;
    };
  }, [champ.id, laneOpponent, lane, mapId]);

  const showExportNote = (text: string, tone: 'ok' | 'warn') => {
    setExportMsg({ text, tone });
    window.setTimeout(() => setExportMsg((cur) => (cur?.text === text ? null : cur)), 3200);
  };

  useEffect(() => {
    let alive = true;
    let retry = 0;
    setOpgg(null);
    setLoadingOpgg(true);
    const mode = queueName ?? (mapId === 12 ? 'ARAM' : 'Solo/Dúo');
    const load = (left: number) =>
      void fetchOpggBuild(champ.id, lane, mode, champ.key).then((data) => {
        if (!alive) return;
        setOpgg(data);
        setLoadingOpgg(false);
        if (!data && left > 0) retry = window.setTimeout(() => load(left - 1), 15_000);
      });
    load(3);
    return () => {
      alive = false;
      window.clearTimeout(retry);
    };
  }, [champ.id, champ.key, lane, queueName, mapId]);

  useEffect(() => {
    if (!version) return;
    let alive = true;
    let retry = 0;
    const load = () =>
      void loadAbilities(version)
        .then((all) => alive && setAbilities(all[champ.id] ?? null))
        .catch(() => {
          if (alive) retry = window.setTimeout(load, 15_000);
        });
    load();
    return () => {
      alive = false;
      window.clearTimeout(retry);
    };
  }, [version, champ.id]);

  const variants = useMemo(
    () => (meta ? buildVariants({ champ, meta, build: opgg, enemies: enemyChamps, opponent: laneOpponent, mapId, queueName, position: lane }) : []),
    [champ, meta, opgg, enemyChamps, laneOpponent, mapId, queueName, lane],
  );
  const metaKeystone = opgg?.runes?.primaryIds[0];
  const activeId = choice.variantId ?? variantForKeystone(variants, keystone ?? choice.keystone, metaKeystone);
  const active = variants.find((v) => v.id === activeId) ?? variants[0] ?? null;
  const plan = active?.plan ?? null;
  // Lo que ya está en la ruta no es una alternativa. Lo que responde a los rivales va primero y dice por qué.
  const situational = useMemo(() => {
    if (!plan || !meta) return [];
    const reasons = new Map(plan.situational.map((x) => [x.item.id, x.reason]));
    const own = new Set(reasons.keys());
    // Si la ruta ya incluye casi todas las alternativas, se completa con piezas de los otros estilos.
    for (const v of variants) {
      for (const c of v.plan.core) if (!reasons.has(c.item.id)) reasons.set(c.item.id, v.id.startsWith('pro-') ? 'Usado por jugadores pro' : v.label);
    }
    const ids = [...reasons.keys()].filter((id) => meta.itemsById[id] && !meta.itemsById[id].tags.includes('Boots') && !plan.completed.some((c) => c.id === id));
    const threats = enemyChamps.map((c) => ({ tags: c.tags, magic: c.info.magic, attack: c.info.attack, kills: 0, healer: HEAVY_HEALERS.has(c.id) }));
    // Primero lo que encaja con esta build; lo de otros estilos solo rellena.
    return [...rankSituational(ids.filter((id) => own.has(id)), threats, meta.itemsById), ...rankSituational(ids.filter((id) => !own.has(id)), threats, meta.itemsById)]
      .slice(0, 6)
      .map((x) => ({ item: meta.itemsById[x.id], counter: x.score >= 1, reason: x.score >= 1 ? x.reason : shortReason(reasons.get(x.id) ?? x.reason) }));
  }, [plan, meta, variants, enemyChamps]);
  const tips = useMemo(() => analyzeMatchup(champ, laneOpponent, enemyChamps, mapId), [champ, laneOpponent, enemyChamps, mapId]);
  const runeRec = useMemo(() => (meta ? pickRuneRecommendation(meta.recsByChampKey[champ.key], mapId, lane) : null), [meta, champ.key, mapId, lane]);
  const enemyComp = useMemo(() => teamComposition(enemyChamps), [enemyChamps]);
  const allyComp = useMemo(() => teamComposition(allyChamps), [allyChamps]);
  const visibleVariants = useMemo(() => {
    const main = variants.filter((v) => !v.id.startsWith('pro-'));
    if (sortTab === 'wr') return main.slice().sort((a, b) => (b.wr ?? 0) - (a.wr ?? 0));
    if (sortTab === 'common') return main.slice().sort((a, b) => (b.games ?? 0) - (a.games ?? 0));
    return main;
  }, [variants, sortTab]);
  const runeOptions = useMemo(
    () => buildRuneOptions({ matchup: mapId === 12 ? null : matchup, opponentName: laneOpponent?.name, build: opgg, meta, champKey: champ.key, mapId, position: lane }),
    [matchup, laneOpponent?.name, opgg, meta, champ.key, mapId, lane],
  );
  const csGoal = gameTime != null && mapId === 11 ? csBenchmark(lane, gameTime, currentCs) : null;

  const laneMine = advantageOf(matchup?.laneAdvantage ?? null, champ);
  const duelMine = advantageOf(matchup?.soloKillAdvantage ?? null, champ);
  const advice = matchup && laneOpponent ? laneAdvice({ lane: laneMine, duel: duelMine, winRate: matchup.matchupWinRate, games: matchup.matchupGames }, laneOpponent.name) : null;

  const firstItem = plan?.core[0]?.item;
  const steps = useMemo(
    () => (live && gameTime == null && !borrowed ? buildGamePlan({ champ, opponent: laneOpponent, allies: allyChamps, enemies: enemyChamps, lane, mapId, advice, firstItem }) : []),
    [live, gameTime, borrowed, champ, laneOpponent, allyChamps, enemyChamps, lane, mapId, advice, firstItem],
  );
  const planCard = steps.length > 0 && (
    <section className="game-plan" aria-label="Plan de partida">
      {steps.map((s) => (
        <div key={s.id}>
          <h4>{s.title}</h4>
          <p>{s.detail}</p>
        </div>
      ))}
    </section>
  );

  if (!meta || !plan || !version) {
    return <p className="muted">{error ? `No se pudieron cargar los datos de builds (${error}).` : 'Cargando objetos, runas y habilidades del parche actual…'}</p>;
  }

  const rawSpellIds = opgg?.spells.length ? opgg.spells : (runeRec?.summonerSpellIds ?? []);
  const spells = rawSpellIds.map((id) => SPELL_BY_KEY[id]).filter(Boolean);
  const abilityBySlot = (slot: 'Q' | 'W' | 'E' | 'R') => abilities?.find((a) => a.slot === slot);
  const sumTier = opgg?.summary ? tierBadge(opgg.summary.tier) : null;

  const runeId = (runeOptions.find((o) => o.id === choice.runeId) ?? (keystone ? runeOptions.find((o) => o.primaryIds[0] === keystone) : undefined))?.id ?? null;
  // Mismo cálculo que el HUD: si ya llevas piezas de otro objeto de la ruta, se termina ese antes.
  const buy = ownedIds?.length
    ? computeBuyPlan({
        gold: 0,
        gameTime: gameTime ?? 0,
        mapId,
        ownedIds,
        starterIds: plan.starting.map((it) => it.id),
        coreIds: plan.core.map((c) => c.item.id),
        pathIds: plan.completed.map((it) => it.id),
        slots: mapId === 11 ? buildSlots(lane) : 6,
        itemsById: meta.itemsById,
      })
    : null;
  const nextStep = buy?.kind === 'item' ? plan.completed.findIndex((it) => it.id === buy.target.id) : -1;

  const pickRunes = async (option: RuneOption) => {
    const stone = option.primaryIds[0];
    choose({ runeId: option.id, keystone: stone, variantId: variantForKeystone(variants, stone, metaKeystone) });
    if (!canImport) {
      showExportNote('Abre League of Legends para importar las runas.', 'warn');
      return;
    }
    setRuneBusy(option.id);
    try {
      await importRunesToLcu({
        name: `VeyraLoL · ${champ.name}`,
        primaryStyleId: option.primaryStyleId,
        subStyleId: option.secondaryStyleId,
        selectedPerkIds: runePerks(option),
      });
      setRuneImported(option.id);
    } catch (e) {
      showExportNote((e as Error).message, 'warn');
    } finally {
      setRuneBusy(null);
    }
  };

  const handleExportItems = async () => {
    setExporting('items');
    try {
      const blocks = [
        { type: 'Iniciales', items: plan.starting.map((i) => i.id) },
        { type: 'Orden principal', items: plan.completed.map((i) => i.id) },
        { type: 'Situacionales', items: plan.situational.slice(0, 8).map((s) => s.item.id) },
      ].filter((b) => b.items.length > 0);
      await importItemsToLcu({
        title: `VeyraLoL · ${champ.name}`,
        championId: Number(champ.key) || 0,
        mapId,
        blocks,
      });
      showExportNote(`✓ Objetos de ${champ.name} guardados en LoL`, 'ok');
    } catch (e) {
      showExportNote((e as Error).message, 'warn');
    } finally {
      setExporting(null);
    }
  };

  const handleExportSpells = async () => {
    const pair = orderSpells(rawSpellIds, flashKey);
    if (!pair) return;
    setExporting('spells');
    try {
      await importSpellsToLcu(pair[0], pair[1]);
      showExportNote('✓ Hechizos aplicados en selección', 'ok');
    } catch (e) {
      showExportNote((e as Error).message, 'warn');
    } finally {
      setExporting(null);
    }
  };

  return (
    <section
      className={cx('blitz-shell', compact && 'compact')}
      style={{
        backgroundImage: `linear-gradient(90deg, #111218 28%, #111218f2 60%, #111218d6 100%), url(${img.splash(champ.id)})`,
      }}
    >
      <header className="blitz-top">
        <div className="row gap center-y">
          <span className="csug-thumb">
            <img src={img.square(version, champ.id)} width={34} height={34} alt={champ.name} style={{ borderRadius: 10 }} />
            {sumTier && <b className={cx('csug-tbadge', sumTier.cls)}>{sumTier.label}</b>}
          </span>
          <div>
            <div className="row gap-s center-y wrap">
              <strong style={{ fontSize: 16 }}>{champ.name}</strong>
              <span className="tag">{plan.archetype}</span>
              {opgg?.summary && (
                <span className={cx('wr-pill', opgg.summary.winRate >= 0.51 ? 'good' : opgg.summary.winRate < 0.48 ? 'warn' : '')}>
                  {(opgg.summary.winRate * 100).toFixed(1)}% de victorias
                </span>
              )}
              <span className="muted" style={{ fontSize: 12 }}>
                Parche {version}{mapId === 12 ? ` · ${queueName ?? 'ARAM'}` : ` · ${LANE_POS_LABEL[lane]}`}
                {opgg?.summary ? ` · ${(opgg.summary.pickRate * 100).toFixed(1)}% de elección` : ''}
                {opgg?.summary?.banRate ? ` · ${(opgg.summary.banRate * 100).toFixed(1)}% de bloqueo` : ''}
                {loadingOpgg ? ' · Actualizando meta…' : ''}
              </span>
            </div>
            <small className="muted">{active?.subtitle}</small>
          </div>
        </div>
        <div className="row gap-s wrap center-y">
          {live && mapId === 11 && (
            <div className="lane-pick" role="group" aria-label="Rol de esta partida">
              {LANE_POSITIONS.map((pos) => (
                <button
                  key={pos}
                  type="button"
                  className={cx(pos === lane && 'on')}
                  aria-pressed={pos === lane}
                  title={`${LANE_POS_LABEL[pos]}${pos === detectedLane ? ' (detectado)' : ''}`}
                  onClick={() => choose({ position: pos === detectedLane ? null : pos, variantId: null, runeId: null })}
                >
                  <RoleIcon role={LANE_ROLE[pos]} size={16} />
                  {pos === lane && LANE_POS_LABEL[pos]}
                </button>
              ))}
            </div>
          )}
          {headerRight}
        </div>
      </header>
      {exportMsg && (
        <div className={cx('notice', exportMsg.tone === 'ok' ? 'ok' : 'warn')} style={{ padding: '8px 12px', fontSize: 12.5 }}>
          {exportMsg.text}
        </div>
      )}

      {opgg?.staleSince && (
        <div className="notice warn" role="status">
          La fuente de builds no responde. Estos datos son del {savedDay(opgg.staleSince)}.
        </div>
      )}

      {borrowed && (
        <div className="notice" role="note">
          No hay estadísticas públicas de {borrowed}. Esta build es de clasificatoria: úsala solo como orientación{kind === 'arena' ? ' y elige según tus aumentos' : ''}.
        </div>
      )}

      {loading && planCard}

      <div className="blitz-body">
        <aside className="blitz-left">
          <div className="segmented">
            <button type="button" className={cx(sortTab === 'best' && 'on')} onClick={() => setSortTab('best')}>
              Mejor
            </button>
            <button type="button" className={cx(sortTab === 'wr' && 'on')} onClick={() => setSortTab('wr')}>
              Victorias
            </button>
            <button type="button" className={cx(sortTab === 'common' && 'on')} onClick={() => setSortTab('common')}>
              Popular
            </button>
          </div>
          <div className="blitz-sec-label">Estilos de build</div>
          <div className="blitz-variants">
            {visibleVariants.map((v) => (
              <button key={v.id} type="button" className={cx('blitz-var', v.id === active?.id && 'on')} onClick={() => choose({ variantId: v.id })}>
                <span>
                  <strong>{v.label}</strong>
                  <small>{v.subtitle}</small>
                </span>
                <span className="blitz-var-icons">
                  {v.plan.core.slice(0, 2).map((c) => (
                    <img key={c.item.id} src={img.item(version, c.item.id)} width={26} height={26} alt={c.item.name} title={c.item.name} />
                  ))}
                  {v.wr != null && <span className={cx('wr-pill', v.wr >= 51 ? 'good' : 'warn')}>{v.wr}%</span>}
                </span>
              </button>
            ))}
          </div>

          {opgg?.proBuilds && opgg.proBuilds.length > 0 && (
            <div className="blitz-box">
              <div className="row between center-y">
                <div className="blitz-sec-label">{mapId === 12 ? 'Pros en la Grieta' : 'Partidas de pros'}</div>
              </div>
              <div className="pro-builds">
                {opgg.proBuilds.map((pro, idx) => {
                  const ago = fmtProAgo(pro.createdAt);
                  return (
                    <button
                      key={`${pro.name}-${idx}`}
                      type="button"
                      className={cx('pro-row', active?.id === `pro-${idx}` && 'on')}
                      onClick={() => choose({ variantId: `pro-${idx}` })}
                      title={`Ver build exacta de ${pro.name} (${pro.k}/${pro.d}/${pro.a} · ${pro.win ? 'Victoria' : 'Derrota'})`}
                    >
                      <span className="pro-ava">
                        {pro.profileImageUrl ? <img src={pro.profileImageUrl} width={32} height={32} alt="" loading="lazy" /> : <i />}
                        <em>{pro.region}</em>
                      </span>
                      <span className="pro-info">
                        <strong>{pro.name}</strong>
                        <small>
                          {ago ? `${ago} · ` : ''}{pro.tier} {pro.lp} PL · <b className={pro.win ? 'v-win' : 'v-loss'}>{pro.k}/{pro.d}/{pro.a}</b>
                        </small>
                      </span>
                      <span className="pro-items">
                        {pro.items.filter((id) => isFinished(meta.itemsById[id])).slice(0, 2).map((id, i) => (
                          <img key={`${id}-${i}`} src={img.item(version, id)} width={26} height={26} alt="" />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

        </aside>

        <div className="blitz-main">
          <section className="blitz-card">
            <div className="blitz-head">
              <h3>Runas</h3>
              <small className="muted">{canImport ? 'Clic para importar' : 'Abre LoL para importarlas'}</small>
            </div>
            {runeOptions.length > 0 ? (
              <RunePicker options={runeOptions} selectedId={runeId} busyId={runeBusy} importedId={runeImported} canImport={canImport} meta={meta} onPick={(o) => void pickRunes(o)} />
            ) : (
              <p className="muted">{loadingOpgg ? 'Buscando las mejores páginas…' : 'Sin páginas de runas para esta combinación.'}</p>
            )}
          </section>

          <section className="blitz-card">
            <div className="blitz-head">
              <h3>Objetos</h3>
              <button type="button" className="btn ghost sm" disabled={exporting !== null || !canImport} onClick={() => void handleExportItems()} title="Guarda este conjunto en la tienda de LoL">
                {exporting === 'items' ? 'Guardando…' : 'Importar'}
              </button>
            </div>
            <div className="build-start">
              <div className="blitz-row">
                <span className="blitz-sec-label">Salida</span>
                <div className="blitz-icons">
                  {plan.starting.map((it, i) => (
                    <span key={`${it.id}-${i}`} className="blitz-icon" title={`${it.name} (${it.gold} oro)`}>
                      <img src={img.item(version, it.id)} width={46} height={46} alt={it.name} />
                    </span>
                  ))}
                </div>
              </div>
              {spells.length > 0 && (
                <div className="blitz-row">
                  <span className="blitz-sec-label">Hechizos</span>
                  <div className="blitz-icons center-y">
                    {spells.map((sp) => (
                      <span key={sp.id} className="blitz-icon" title={sp.name}>
                        <img src={img.spell(version, sp.id)} width={46} height={46} alt={sp.name} />
                      </span>
                    ))}
                    {selecting && (
                      <button type="button" className="btn ghost sm" disabled={exporting !== null} onClick={() => void handleExportSpells()}>
                        {exporting === 'spells' ? 'Aplicando…' : 'Aplicar'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="blitz-row">
              <span className="blitz-sec-label">Ruta de compra</span>
              <ol className={cx('build-route', plan.completed.length > 6 && 'seven')}>
                {plan.completed.map((it, i) => {
                  // El de soporte no es una compra: mejora solo desde el objeto de salida.
                  const free = isSupportUpgrade(it.id);
                  const step = i + 1 - Number(isSupportUpgrade(plan.completed[0].id));
                  const parts = free ? [WORLD_ATLAS] : it.from.map(Number);
                  const done = Boolean(ownedIds?.length) && ownsItem(meta.itemsById, ownedIds!, it.id);
                  return (
                    <li key={it.id} className={cx(done && 'done', i === nextStep && 'next')} title={free ? `${it.name}: mejora gratis al completar la misión de soporte` : `${it.name} (${it.gold} oro)`}>
                      <span className="route-icon">
                        <img src={img.item(version, it.id)} width={66} height={66} alt="" />
                        {(done || !free) && <b>{done ? '✓' : step}</b>}
                      </span>
                      <strong>{it.name}</strong>
                      <small>{free ? 'Gratis' : it.gold}</small>
                      <span className="route-parts">
                        {parts
                          .map((id) => meta.itemsById[id])
                          .filter(Boolean)
                          .slice(0, 3)
                          .map((part, k) => (
                            <img key={`${part.id}-${k}`} src={img.item(version, part.id)} width={24} height={24} alt={part.name} title={`${part.name} (${part.gold} oro)`} />
                          ))}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>

            {situational.length > 0 && (
              <div className="blitz-row">
                <span className="blitz-sec-label">Según la partida</span>
                <div className="build-situ">
                  {situational.map(({ item, reason, counter }) => (
                    <span key={item.id} className={cx(counter && 'counter')} title={`${item.name} (${item.gold} oro) · ${reason}`}>
                      <img src={img.item(version, item.id)} width={44} height={44} alt="" />
                      <span>
                        <strong>{item.name}</strong>
                        <small>{reason}</small>
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="blitz-card wide">
            <div className="blitz-head">
              <h3>Habilidades</h3>
            </div>
            <div className="blitz-ab-layout">
              <div className="blitz-ab-summary">
                {opgg?.skills && opgg.skills.play > 0 && (
                  <div className="row gap-s center-y">
                    <span className={cx('wr-pill', opgg.skills.win / opgg.skills.play >= 0.5 ? 'good' : 'warn')} style={{ marginLeft: 0 }}>
                      {Math.round((opgg.skills.win / opgg.skills.play) * 100)}% de victorias
                    </span>
                    <small className="muted">{opgg.skills.play.toLocaleString('es')} partidas</small>
                  </div>
                )}
                <div className="blitz-prio">
                  {plan.abilityOrder.priority.map((slot, i) => {
                    const ab = abilityBySlot(slot);
                    return (
                      <span key={slot} className="row gap-s center-y">
                        <span className={cx('ab-badge', slot.toLowerCase())} title={ab?.name ?? slot}>
                          {ab ? <img src={ab.icon} width={36} height={36} alt={ab.name} /> : <b>{slot}</b>}
                          <em>{slot}</em>
                        </span>
                        {i < 2 && <span className="muted">›</span>}
                      </span>
                    );
                  })}
                </div>
              </div>

              {(
                <div className="ab-grid" role="table" aria-label="Orden de subida de habilidades del nivel 1 al 18">
                  <div className="ab-grid-head">
                    <span />
                    {Array.from({ length: 18 }, (_, i) => (
                      <span key={i}>{i + 1}</span>
                    ))}
                  </div>
                  {(['Q', 'W', 'E', 'R'] as const).map((slot) => {
                    const ab = abilityBySlot(slot);
                    return (
                      <div key={slot} className="ab-grid-row">
                        <span className="ab-row-icon" title={ab?.name ?? slot}>
                          {ab ? <img src={ab.icon} width={22} height={22} alt={ab.name} /> : slot}
                        </span>
                        {plan.abilityOrder.levels.map((lvlSlot, idx) => (
                          <span key={idx} className={cx('ab-cell', lvlSlot === slot && `on ${slot.toLowerCase()}`)}>
                            {lvlSlot === slot ? slot : ''}
                          </span>
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="blitz-wide">
          {!loading && planCard}
          {mapId === 12 && opgg?.augments && opgg.augments.length > 0 && (
            <div className="blitz-row">
              <span className="blitz-sec-label">Aumentos a tener en cuenta (ARAM Caos)</span>
              <div className="aug-grid">
                {opgg.augments.slice(0, 6).map((aug) => {
                  const tb = tierBadge(aug.tier);
                  return (
                    <div key={aug.id} className="aug-card" title={aug.desc}>
                      <div className="row between center-y gap-s">
                        <strong>{aug.name}</strong>
                        <span className={cx('tier-pill', tb.cls)}>{tb.label}</span>
                      </div>
                      <small className="muted">{aug.desc}</small>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {matchup && laneOpponent && mapId !== 12 && (
            <div className="blitz-box matchup-guide-card">
              <div className="row between center-y wrap gap-s">
                <div className="row gap-s center-y">
                  <img src={img.square(version, laneOpponent.id)} width={26} height={26} alt={laneOpponent.name} style={{ borderRadius: 6 }} />
                  <strong>{champ.name} contra {laneOpponent.name}</strong>
                </div>
                {matchup.matchupWinRate != null && (
                  <span className={cx('wr-pill', matchup.matchupWinRate >= 0.5 ? 'good' : 'warn')} style={{ marginLeft: 0 }}>
                    {(matchup.matchupWinRate * 100).toFixed(1)}% de victorias{matchup.matchupGames > 0 ? ` en ${matchup.matchupGames.toLocaleString('es')} partidas` : ''}
                  </span>
                )}
              </div>
              <div className="row gap-s wrap">
                {matchup.laneAdvantage && (
                  <span className={cx('scout-tag', laneMine == null ? 'info' : laneMine ? 'good' : 'warn')}>
                    Ventaja de línea: {isEven(matchup.laneAdvantage) ? 'igualada' : matchup.laneAdvantage}
                  </span>
                )}
                {matchup.soloKillAdvantage && (
                  <span className={cx('scout-tag', duelMine == null ? 'info' : duelMine ? 'good' : 'warn')}>
                    Duelo: {isEven(matchup.soloKillAdvantage) ? 'igualado' : matchup.soloKillAdvantage}
                  </span>
                )}
                {matchup.coreItems.length > 0 && (
                  <span className="row gap-s center-y" style={{ marginLeft: 'auto' }}>
                    <small className="muted">Objetos que funcionan</small>
                    {matchup.coreItems.slice(0, 3).map((id) => (
                      <img key={id} src={img.item(version, id)} width={24} height={24} alt="" style={{ borderRadius: 5, border: '1px solid var(--border-strong)' }} />
                    ))}
                  </span>
                )}
              </div>
              {advice && <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.45 }}>{advice}</p>}
            </div>
          )}

          <div className="blitz-insights-grid extras">
            <NotesCard champ={champ} rival={mapId === 11 ? laneOpponent : undefined} />
            {!live && mapId === 11 && !borrowed && <PartnersCard champ={champ} lane={lane} />}
          </div>

          {((opgg?.counters?.length ?? 0) > 0 || tips.length > 0 || csGoal || enemyChamps.length > 0 || allyChamps.length >= 2) && (
            <div className="blitz-insights-grid">
              {((opgg?.counters?.length ?? 0) > 0 || tips.length > 0) && (
                <div className="blitz-box">
                  <div className="blitz-sec-label">Enfrentamientos difíciles</div>
                  {opgg?.counters && opgg.counters.length > 0 && (
                    <div className="row gap-s wrap">
                      {opgg.counters.slice(0, 4).map((c) => {
                        const ch = champs?.byKey[c.championId];
                        return (
                          <button
                            key={c.championId}
                            type="button"
                            className="meta-pill clickable"
                            title={`${c.play} partidas · ${Math.round(c.winRate * 100)}% de victorias · Clic para ver la guía contra ${c.name}`}
                            onClick={() => ch && onSelectCounter?.(ch)}
                          >
                            {ch && <img src={img.square(version, ch.id)} width={20} height={20} alt={c.name} />}
                            <small>{c.name}</small>
                            <b style={{ fontSize: 11, color: 'var(--red)' }}>{Math.round(c.winRate * 100)}%</b>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {tips.length > 0 && (
                    <ul className="assist-tips">
                      {tips.map((t) => (
                        <li key={t.label}>
                          <span className={cx('scout-tag', t.tone)}>{t.label}</span>
                          <small className="muted">{t.detail}</small>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {(csGoal || enemyChamps.length > 0 || allyChamps.length >= 2) && (
                <div className="blitz-box">
                  <div className="blitz-sec-label">Ritmo y composición</div>
                  {csGoal && (
                    <div className="row between center-y" style={{ gap: 10 }}>
                      <span className="muted">Objetivo CS/min:</span>
                      <span className="row gap-s center-y">
                        <strong>
                          {csGoal.current.toFixed(1)} / {csGoal.target.toFixed(1)}
                        </strong>
                        <span className={cx('scout-tag', csGoal.status === 'ahead' ? 'good' : csGoal.status === 'behind' ? 'warn' : 'info')}>
                          {csGoal.diff >= 0 ? `+${csGoal.diff.toFixed(1)}` : csGoal.diff.toFixed(1)}/min
                        </span>
                      </span>
                    </div>
                  )}
                  {allyChamps.length >= 2 && (
                    <small className="muted">
                      <strong>Tu equipo:</strong> {allyComp.adPct}% AD · {allyComp.apPct}% AP
                    </small>
                  )}
                  {enemyChamps.length > 0 && (
                    <small className="muted">
                      <strong>Rivales:</strong> {enemyComp.label} ({enemyComp.adPct}% AD · {enemyComp.apPct}% AP · {enemyComp.tankCount} tanque{enemyComp.tankCount === 1 ? '' : 's'})
                    </small>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
