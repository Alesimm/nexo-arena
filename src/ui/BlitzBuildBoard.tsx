import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  fetchLaneMatchup,
  fetchOpggBuild,
  importItemsToLcu,
  importRunesToLcu,
  importSpellsToLcu,
  useBridge,
  type LaneMatchupGuide,
  type OpggBuildData,
} from '../bridge/client';
import { analyzeMatchup, csBenchmark, pickRuneRecommendation, recommendBuildVariants, teamComposition, type BuildPlan, type BuildVariant } from '../core/builds';
import { img, loadAbilities, useChampions, type Champ, type ChampAbility } from '../data/ddragon';
import { RUNE_ICON, SPELL_BY_KEY, useMetaData, type MetaItem } from '../data/meta';
import { cx, tierBadge } from './kit';

export { tierBadge };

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

/**
 * Vista detallada de Builds:
 * - Izquierda: estilos de juego (meta real, alto elo, variante experimental), Pro / Alto Elo Builds y runas.
 * - Derecha: iniciales, orden de compra con progresión, objetos completos, situacionales, aumentos ARAM y matriz 1–18.
 */
export function BlitzBuildBoard({
  champ,
  enemyChamps = [],
  allyChamps = [],
  laneOpponent,
  mapId = 11,
  queueName,
  position,
  gameTime,
  currentCs,
  compact = false,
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
  headerRight?: ReactNode;
  onSelectCounter?: (champ: Champ) => void;
}) {
  const { data: champs } = useChampions();
  const { data: meta, error } = useMetaData(champs?.version ?? null);
  const bridge = useBridge();
  const [variantId, setVariantId] = useState<string>('opgg');
  const [sortTab, setSortTab] = useState<'best' | 'wr' | 'common'>('best');
  const [opgg, setOpgg] = useState<OpggBuildData | null>(null);
  const [loadingOpgg, setLoadingOpgg] = useState(true);
  const [matchup, setMatchup] = useState<LaneMatchupGuide | null>(null);
  const [abilities, setAbilities] = useState<ChampAbility[] | null>(null);
  const [exportMsg, setExportMsg] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const [exporting, setExporting] = useState<'runes' | 'items' | 'spells' | null>(null);
  const version = champs?.version ?? null;

  useEffect(() => {
    if (!laneOpponent || mapId === 12) {
      setMatchup(null);
      return;
    }
    let alive = true;
    fetchLaneMatchup(champ.id, laneOpponent.id, position ?? 'MID').then((m) => {
      if (alive) setMatchup(m);
    });
    return () => {
      alive = false;
    };
  }, [champ.id, laneOpponent, position, mapId]);

  const showExportNote = (text: string, tone: 'ok' | 'warn') => {
    setExportMsg({ text, tone });
    window.setTimeout(() => setExportMsg((cur) => (cur?.text === text ? null : cur)), 3200);
  };

  useEffect(() => {
    let alive = true;
    setOpgg(null);
    setLoadingOpgg(true);
    const mode = queueName ?? (mapId === 12 ? 'ARAM' : 'Solo/Dúo');
    fetchOpggBuild(champ.id, position ?? 'MID', mode, champ.key).then((data) => {
      if (!alive) return;
      setOpgg(data);
      setLoadingOpgg(false);
      if (data?.core) setVariantId('opgg');
      else setVariantId((prev) => (prev === 'opgg' ? 'meta' : prev));
    });
    return () => {
      alive = false;
    };
  }, [champ.id, champ.key, position, queueName, mapId]);

  useEffect(() => {
    if (!version) return;
    let alive = true;
    loadAbilities(version)
      .then((all) => alive && setAbilities(all[champ.id] ?? null))
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [version, champ.id]);

  const baseVariants = useMemo(
    () => (meta ? recommendBuildVariants(champ, meta.items, enemyChamps, mapId, laneOpponent, queueName) : []),
    [champ, meta, enemyChamps, mapId, laneOpponent, queueName],
  );

  const variants = useMemo<(BuildVariant & { wr?: number; games?: number })[]>(() => {
    if (!meta || !baseVariants.length) return baseVariants;
    const list: (BuildVariant & { wr?: number; games?: number })[] = [];
    if (opgg?.core?.ids.length) {
      const byId = meta.itemsById;
      const base = baseVariants[0].plan;
      const onMap = (it: MetaItem | undefined): it is MetaItem => Boolean(it && it.maps[String(mapId)] !== false);
      const buildFromCore = (coreIds: number[], bootId: number | undefined, id: string, label: string, subtitle: string, wr?: number, games?: number) => {
        const coreItems = coreIds.map((cid) => byId[cid]).filter(onMap);
        const bootItem = bootId && onMap(byId[bootId]) ? byId[bootId] : base.boots?.item ?? null;
        const startItems = opgg.starter?.ids.length ? opgg.starter.ids.map((cid) => byId[cid]).filter(onMap) : base.starting;
        const extras = opgg.extraItems.map((cid) => byId[cid]).filter(onMap);
        const buildOrder: MetaItem[] = [];
        const pushComps = (it: MetaItem | undefined) => {
          if (!it) return;
          for (const cid of it.from.slice(0, 3)) {
            const c = byId[Number(cid)];
            if (onMap(c)) buildOrder.push(c);
          }
          buildOrder.push(it);
        };
        pushComps(coreItems[0]);
        if (bootItem) {
          if (onMap(byId[1001])) buildOrder.push(byId[1001]);
          buildOrder.push(bootItem);
        }
        pushComps(coreItems[1]);
        const completed = [
          ...(coreItems[0] ? [coreItems[0]] : []),
          ...(bootItem ? [bootItem] : []),
          ...coreItems.slice(1),
          ...extras.filter((e) => !coreItems.some((c) => c.id === e.id) && e.id !== bootItem?.id),
          ...base.situational.map((s) => s.item),
        ].slice(0, 6);
        const situ = [
          ...extras.map((item) => ({ item, reason: mapId === 12 ? 'Recomendado en ARAM en el parche actual' : 'Popular en el parche actual' })),
          ...base.situational.filter((s) => !extras.some((e) => e.id === s.item.id)),
        ].slice(0, 12);
        let levels = base.abilityOrder.levels;
        if (opgg.skills?.order.length) {
          const padded = opgg.skills.order.slice(0, 18);
          while (padded.length < 18) padded.push(base.abilityOrder.levels[padded.length] ?? 'W');
          levels = padded;
        }
        const planObj: BuildPlan = {
          archetype: base.archetype,
          starting: startItems.length ? startItems : base.starting,
          buildOrder: buildOrder.length ? buildOrder.slice(0, 10) : base.buildOrder,
          boots: bootItem ? { item: bootItem, reason: 'Botas más usadas en el parche' } : base.boots,
          core: coreItems.length ? coreItems.map((item) => ({ item, reason: 'Core real del parche' })) : base.core,
          completed,
          situational: situ,
          abilityOrder: { priority: opgg.skills?.priority ?? base.abilityOrder.priority, levels },
        };
        return { id, label, subtitle, tag: 'META', wr, games, plan: planObj };
      };

      list.push(
        buildFromCore(
          opgg.core.ids,
          opgg.boots?.ids[0],
          'opgg',
          `Meta actual (${queueName ?? (mapId === 12 ? 'ARAM' : 'Solo/Dúo')})`,
          `${opgg.core.play.toLocaleString('es')} partidas · parche actual`,
          Math.round(opgg.core.winRate * 100),
          opgg.core.play,
        ),
      );
      if (opgg.altCore?.core?.ids.length) {
        list.push(
          buildFromCore(
            opgg.altCore.core.ids,
            opgg.altCore.boots?.ids[0] ?? opgg.boots?.ids[0],
            'opgg-master',
            'Alto Elo (Master+)',
            `${opgg.altCore.core.play.toLocaleString('es')} partidas · Master+`,
            Math.round(opgg.altCore.core.winRate * 100),
            opgg.altCore.core.play,
          ),
        );
      }
      // Variante alternativa / experimental combinando el core con objetos secundarios del parche.
      const altExtras = opgg.extraItems.filter((cid) => !opgg.core!.ids.includes(cid) && cid !== opgg.boots?.ids[0]);
      if (altExtras.length >= 2) {
        const expIds = [opgg.core.ids[0], altExtras[0], altExtras[1]].filter((x): x is number => Boolean(x));
        list.push(
          buildFromCore(
            expIds,
            opgg.boots?.ids[0],
            'experimental',
            'Alternativa / Experimental',
            'Combinación menos popular probada en el parche actual',
            undefined,
            undefined,
          ),
        );
      }
      for (const [idx, pro] of (opgg.proBuilds ?? []).entries()) {
        const proItems = pro.items.map((cid) => byId[cid]).filter((x): x is MetaItem => Boolean(x));
        if (proItems.length < 2) continue;
        list.push(
          buildFromCore(
            pro.items,
            undefined,
            `pro-${idx}`,
            `Pro · ${pro.name}`,
            `${pro.tier} ${pro.lp} PL · ${pro.k}/${pro.d}/${pro.a} (${pro.win ? 'Victoria' : 'Derrota'})`,
            pro.win ? 100 : undefined,
            undefined,
          ),
        );
      }
    }
    const hasLiveCore = Boolean(opgg?.core?.ids.length);
    const seenCoreKeys = new Set<string>();
    const coreKeyOf = (v: BuildVariant) =>
      v.plan.core
        .map((c) => c.item.id)
        .filter((id) => id > 0)
        .slice(0, 3)
        .sort((a, b) => a - b)
        .join(',');

    const out: (BuildVariant & { wr?: number; games?: number })[] = [];
    for (const v of list) {
      if (v.id.startsWith('pro-')) {
        out.push(v);
        continue;
      }
      const k = coreKeyOf(v);
      if (k && seenCoreKeys.has(k)) continue;
      if (k) seenCoreKeys.add(k);
      out.push(v);
    }
    for (const v of baseVariants) {
      // Si ya tenemos el meta real del parche, no repetimos el fallback heurístico «Meta».
      if (hasLiveCore && v.id === 'meta') continue;
      const k = coreKeyOf(v);
      if (k && seenCoreKeys.has(k)) continue;
      if (k) seenCoreKeys.add(k);
      out.push(v);
    }
    return out;
  }, [meta, baseVariants, opgg, queueName, mapId]);

  const active = variants.find((v) => v.id === variantId) ?? variants[0] ?? null;
  const plan = active?.plan ?? null;
  const tips = useMemo(() => analyzeMatchup(champ, laneOpponent, enemyChamps, mapId), [champ, laneOpponent, enemyChamps, mapId]);
  const runeRec = useMemo(() => (meta ? pickRuneRecommendation(meta.recsByChampKey[champ.key], mapId, position) : null), [meta, champ.key, mapId, position]);
  const enemyComp = useMemo(() => teamComposition(enemyChamps), [enemyChamps]);
  const allyComp = useMemo(() => teamComposition(allyChamps), [allyChamps]);
  const visibleVariants = useMemo(() => {
    const main = variants.filter((v) => !v.id.startsWith('pro-'));
    if (sortTab === 'wr') return main.slice().sort((a, b) => (b.wr ?? 0) - (a.wr ?? 0));
    if (sortTab === 'common') return main.slice().sort((a, b) => (b.games ?? 0) - (a.games ?? 0));
    return main;
  }, [variants, sortTab]);
  const csGoal = gameTime != null && mapId === 11 ? csBenchmark(position, gameTime, currentCs) : null;

  if (!meta || !plan || !version) {
    return <p className="muted">{error ? `No se pudieron cargar los datos de builds (${error}).` : 'Cargando objetos, runas y habilidades del parche actual…'}</p>;
  }

  const useMatchupRunes = Boolean(matchup?.runes?.primaryIds?.length);
  const useOpggRunes = !useMatchupRunes && active?.id === 'opgg' && Boolean(opgg?.runes);
  const primaryStyle = useMatchupRunes
    ? meta.stylesById[matchup!.runes!.primaryStyleId]
    : useOpggRunes
      ? meta.stylesById[opgg!.runes!.primaryStyleId]
      : runeRec
        ? meta.stylesById[runeRec.primaryPerkStyleId]
        : null;
  const secondaryStyle = useMatchupRunes
    ? meta.stylesById[matchup!.runes!.secondaryStyleId]
    : useOpggRunes
      ? meta.stylesById[opgg!.runes!.secondaryStyleId]
      : runeRec
        ? meta.stylesById[runeRec.secondaryPerkStyleId]
        : null;
  const primaryRunes = useMatchupRunes
    ? matchup!.runes!.primaryIds.map((id) => meta.runesById[id]).filter(Boolean)
    : useOpggRunes
      ? opgg!.runes!.primaryIds.map((id) => meta.runesById[id]).filter(Boolean)
      : runeRec
        ? runeRec.perkIds.slice(0, 4).map((id) => meta.runesById[id]).filter(Boolean)
        : [];
  const secondaryRunes = useMatchupRunes
    ? matchup!.runes!.secondaryIds.map((id) => meta.runesById[id]).filter(Boolean)
    : useOpggRunes
      ? opgg!.runes!.secondaryIds.map((id) => meta.runesById[id]).filter(Boolean)
      : runeRec
        ? runeRec.perkIds.slice(4, 6).map((id) => meta.runesById[id]).filter(Boolean)
        : [];
  const keystone = primaryRunes[0] ?? null;
  const rawSpellIds = useMatchupRunes && matchup?.spells?.length ? matchup.spells : active?.id === 'opgg' && opgg?.spells.length ? opgg.spells : runeRec?.summonerSpellIds ?? [];
  const spells = rawSpellIds.map((id) => SPELL_BY_KEY[id]).filter(Boolean);
  const abilityBySlot = (slot: 'Q' | 'W' | 'E' | 'R') => abilities?.find((a) => a.slot === slot);
  const sumTier = opgg?.summary ? tierBadge(opgg.summary.tier) : null;

  const canExportRunes = Boolean(primaryStyle && secondaryStyle && primaryRunes.length >= 4 && secondaryRunes.length >= 2);
  const handleExportRunes = async () => {
    if (!primaryStyle || !secondaryStyle) return;
    setExporting('runes');
    try {
      const selectedPerkIds = useMatchupRunes
        ? [...matchup!.runes!.primaryIds, ...matchup!.runes!.secondaryIds, ...(matchup!.runes!.statModIds?.length === 3 ? matchup!.runes!.statModIds : [5008, 5008, 5001])]
        : useOpggRunes
          ? [...opgg!.runes!.primaryIds, ...opgg!.runes!.secondaryIds, ...(opgg!.runes!.statModIds?.length === 3 ? opgg!.runes!.statModIds : [5008, 5008, 5001])]
          : runeRec
            ? runeRec.perkIds.slice(0, 9)
            : [];
      await importRunesToLcu({
        name: `VeyraLoL · ${champ.name}`,
        primaryStyleId: primaryStyle.id,
        subStyleId: secondaryStyle.id,
        selectedPerkIds,
      });
      showExportNote(`✓ Runas de ${champ.name} aplicadas en LoL`, 'ok');
    } catch (e) {
      showExportNote((e as Error).message, 'warn');
    } finally {
      setExporting(null);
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
    if (rawSpellIds.length < 2) return;
    setExporting('spells');
    try {
      await importSpellsToLcu(rawSpellIds[0], rawSpellIds[1]);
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
        backgroundImage: `linear-gradient(90deg, #111218 28%, #111218e8 56%, #111218b5 100%), url(${img.splash(champ.id)})`,
      }}
    >
      <header className="blitz-top">
        <div className="row gap center-y">
          <span className="csug-thumb">
            <img src={img.square(version, champ.id)} width={44} height={44} alt={champ.name} style={{ borderRadius: 10 }} />
            {sumTier && <b className={cx('csug-tbadge', sumTier.cls)}>{sumTier.label}</b>}
          </span>
          <div>
            <div className="row gap-s center-y wrap">
              <strong style={{ fontSize: 16 }}>{champ.name}</strong>
              <span className="tag">{plan.archetype}</span>
              {opgg?.summary && (
                <span className={cx('wr-pill', opgg.summary.winRate >= 0.51 ? 'good' : opgg.summary.winRate < 0.48 ? 'warn' : '')}>
                  {(opgg.summary.winRate * 100).toFixed(1)}% WR
                </span>
              )}
              <span className="muted" style={{ fontSize: 12 }}>
                Parche {version} · {queueName ?? (mapId === 12 ? 'ARAM' : 'Solo/Dúo')}
                {opgg?.summary ? ` · ${(opgg.summary.pickRate * 100).toFixed(1)}% Pick` : ''}
                {opgg?.summary?.banRate ? ` · ${(opgg.summary.banRate * 100).toFixed(1)}% Ban` : ''}
                {loadingOpgg ? ' · Actualizando meta…' : ''}
              </span>
            </div>
            <small className="muted">{active?.subtitle}</small>
          </div>
        </div>
        <div className="row gap-s wrap center-y">
          <button type="button" className="btn sm" disabled={!canExportRunes || exporting !== null} onClick={() => void handleExportRunes()} title="Crea y activa esta página de runas en tu cliente de LoL">
            {exporting === 'runes' ? 'Exportando…' : 'Exportar Runas'}
          </button>
          <button type="button" className="btn sm" disabled={exporting !== null} onClick={() => void handleExportItems()} title="Guarda este conjunto de objetos en la tienda de tu cliente de LoL">
            {exporting === 'items' ? 'Guardando…' : 'Exportar Objetos'}
          </button>
          {bridge?.champSelect && rawSpellIds.length >= 2 && (
            <button type="button" className="btn sm primary" disabled={exporting !== null} onClick={() => void handleExportSpells()} title="Aplica los hechizos recomendados en selección de campeones">
              {exporting === 'spells' ? 'Aplicando…' : 'Hechizos'}
            </button>
          )}
          {headerRight}
        </div>
      </header>
      {exportMsg && (
        <div className={cx('notice', exportMsg.tone === 'ok' ? 'ok' : 'warn')} style={{ padding: '8px 12px', fontSize: 12.5 }}>
          {exportMsg.text}
        </div>
      )}

      <div className="blitz-body">
        <aside className="blitz-left">
          <div className="segmented">
            <button type="button" className={cx(sortTab === 'best' && 'on')} onClick={() => setSortTab('best')}>
              Mejor
            </button>
            <button type="button" className={cx(sortTab === 'wr' && 'on')} onClick={() => setSortTab('wr')}>
              Win Rate
            </button>
            <button type="button" className={cx(sortTab === 'common' && 'on')} onClick={() => setSortTab('common')}>
              Popular
            </button>
          </div>
          <div className="blitz-sec-label">Estilos de build</div>
          <div className="blitz-variants">
            {visibleVariants.map((v) => (
              <button key={v.id} type="button" className={cx('blitz-var', v.id === active?.id && 'on')} onClick={() => setVariantId(v.id)}>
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
                <div className="blitz-sec-label">{mapId === 12 ? 'Referencia Alto Elo (Grieta)' : 'Builds Pro / Alto Elo'}</div>
                <small className="muted" style={{ fontSize: 10.5 }}>{opgg.proBuilds.length} partidas</small>
              </div>
              <div className="pro-builds">
                {opgg.proBuilds.map((pro, idx) => {
                  const ago = fmtProAgo(pro.createdAt);
                  return (
                    <button
                      key={`${pro.name}-${idx}`}
                      type="button"
                      className={cx('pro-row', active?.id === `pro-${idx}` && 'on')}
                      onClick={() => setVariantId(`pro-${idx}`)}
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
                        {pro.items.slice(0, 2).map((id, i) => (
                          <img key={`${id}-${i}`} src={img.item(version, id)} width={26} height={26} alt="" />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {(runeRec || useOpggRunes || useMatchupRunes) && (
            <div className="blitz-box">
              <div className="row between center-y">
                <div className="blitz-sec-label">Runas y hechizos</div>
                {useMatchupRunes && laneOpponent && <small className="scout-tag info">vs {laneOpponent.name}</small>}
              </div>
              <div className="rune-tree-visual">
                <div className="rune-tree-col">
                  {primaryStyle && (
                    <span className="rune-style-head" title={primaryStyle.name}>
                      <img src={RUNE_ICON(primaryStyle.icon)} width={18} height={18} alt={primaryStyle.name} />
                      <small>{primaryStyle.name}</small>
                    </span>
                  )}
                  <div className="rune-icon-row">
                    {primaryRunes.map((r, i) => (
                      <span key={r.id} className={cx('rune-node', i === 0 && 'keystone')} title={r.name}>
                        <img src={RUNE_ICON(r.icon)} width={i === 0 ? 34 : 24} height={i === 0 ? 34 : 24} alt={r.name} />
                      </span>
                    ))}
                  </div>
                </div>
                <div className="rune-tree-col">
                  {secondaryStyle && (
                    <span className="rune-style-head" title={secondaryStyle.name}>
                      <img src={RUNE_ICON(secondaryStyle.icon)} width={18} height={18} alt={secondaryStyle.name} />
                      <small>{secondaryStyle.name}</small>
                    </span>
                  )}
                  <div className="rune-icon-row">
                    {secondaryRunes.map((r) => (
                      <span key={r.id} className="rune-node" title={r.name}>
                        <img src={RUNE_ICON(r.icon)} width={24} height={24} alt={r.name} />
                      </span>
                    ))}
                    {spells.map((sp) => (
                      <img key={sp.id} src={img.spell(version, sp.id)} width={24} height={24} alt={sp.name} title={sp.name} className="rune-spell-img" />
                    ))}
                  </div>
                </div>
              </div>
              {keystone && <small className="muted">Clave: <strong style={{ color: 'var(--text)' }}>{keystone.name}</strong></small>}
            </div>
          )}
        </aside>

        <div className="blitz-right">
          <div className="blitz-row">
            <div className="row between center-y">
              <span className="blitz-sec-label">Objetos iniciales</span>
              {mapId === 12 && <span className="scout-tag info">Filtrado para ARAM</span>}
            </div>
            <div className="blitz-icons">
              {plan.starting.map((it, i) => (
                <span key={`${it.id}-${i}`} className="blitz-icon" title={`${it.name} (${it.gold} oro)`}>
                  <img src={img.item(version, it.id)} width={40} height={40} alt={it.name} />
                </span>
              ))}
            </div>
          </div>

          {plan.buildOrder.length > 0 && (
            <div className="blitz-row">
              <span className="blitz-sec-label">Orden de compra</span>
              <div className="blitz-icons ordered">
                {plan.buildOrder.map((it, i) => (
                  <span key={`${it.id}-${i}`} className="blitz-order-step">
                    <span className="blitz-icon" title={`${it.name} (${it.gold} oro)`}>
                      <img src={img.item(version, it.id)} width={38} height={38} alt={it.name} />
                    </span>
                    {i < plan.buildOrder.length - 1 && <span className="blitz-arrow" aria-hidden="true">›</span>}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="blitz-row">
            <span className="blitz-sec-label">Objetos completos</span>
            <div className="blitz-icons">
              {plan.completed.map((it, i) => (
                <span key={`${it.id}-${i}`} className="blitz-icon lg" title={`${it.name} (${it.gold} oro)`}>
                  <img src={img.item(version, it.id)} width={44} height={44} alt={it.name} />
                  <small>{it.gold}</small>
                </span>
              ))}
            </div>
          </div>

          {plan.situational.length > 0 && (
            <div className="blitz-row">
              <span className="blitz-sec-label">Objetos situacionales (pasa el ratón para ver cuándo comprarlos)</span>
              <div className="blitz-icons">
                {plan.situational.map(({ item, reason }) => (
                  <span key={item.id} className="blitz-icon" title={`${item.name} (${item.gold} oro) — ${reason}`}>
                    <img src={img.item(version, item.id)} width={38} height={38} alt={item.name} />
                  </span>
                ))}
              </div>
            </div>
          )}

          {mapId === 12 && opgg?.augments && opgg.augments.length > 0 && (
            <div className="blitz-row">
              <span className="blitz-sec-label">Aumentos recomendados (ARAM Caos)</span>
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

          <div className="blitz-row">
            <span className="blitz-sec-label">Orden de habilidades</span>
            <div className="blitz-ab-layout">
              <div className="blitz-ab-summary">
                {opgg?.skills && opgg.skills.play > 0 && (
                  <div className="row gap-s center-y">
                    <span className={cx('wr-pill', opgg.skills.win / opgg.skills.play >= 0.5 ? 'good' : 'warn')} style={{ marginLeft: 0 }}>
                      {Math.round((opgg.skills.win / opgg.skills.play) * 100)}% WR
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

              {!compact && (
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
          </div>

          {matchup && laneOpponent && mapId !== 12 && (
            <div className="blitz-box matchup-guide-card">
              <div className="row between center-y wrap gap-s">
                <div className="row gap-s center-y">
                  <img src={img.square(version, laneOpponent.id)} width={26} height={26} alt={laneOpponent.name} style={{ borderRadius: 6 }} />
                  <strong>Guía de línea: {champ.name} vs {laneOpponent.name}</strong>
                </div>
                {matchup.matchupWinRate != null && (
                  <span className={cx('wr-pill', matchup.matchupWinRate >= 0.5 ? 'good' : 'warn')} style={{ marginLeft: 0 }}>
                    {(matchup.matchupWinRate * 100).toFixed(1)}% WR {matchup.matchupGames > 0 ? `(${matchup.matchupGames.toLocaleString('es')})` : ''}
                  </span>
                )}
              </div>
              <div className="row gap-s wrap">
                {matchup.laneAdvantage && (
                  <span className={cx('scout-tag', matchup.laneAdvantage.toLowerCase() === champ.name.toLowerCase() ? 'good' : 'warn')}>
                    Ventaja de línea: {matchup.laneAdvantage}
                  </span>
                )}
                {matchup.soloKillAdvantage && (
                  <span className={cx('scout-tag', matchup.soloKillAdvantage.toLowerCase() === champ.name.toLowerCase() ? 'good' : 'warn')}>
                    1v1 letal: {matchup.soloKillAdvantage}
                  </span>
                )}
                {matchup.coreItems.length > 0 && (
                  <span className="row gap-s center-y" style={{ marginLeft: 'auto' }}>
                    <small className="muted">Core vs rival:</small>
                    {matchup.coreItems.slice(0, 3).map((id) => (
                      <img key={id} src={img.item(version, id)} width={24} height={24} alt="" style={{ borderRadius: 5, border: '1px solid var(--border-strong)' }} />
                    ))}
                  </span>
                )}
              </div>
              {matchup.tip && <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.45 }}>{matchup.tip}</p>}
            </div>
          )}

          {((opgg?.counters?.length ?? 0) > 0 || tips.length > 0 || csGoal || enemyChamps.length > 0 || allyChamps.length >= 2) && (
            <div className="blitz-insights-grid">
              {((opgg?.counters?.length ?? 0) > 0 || tips.length > 0) && (
                <div className="blitz-box">
                  <div className="blitz-sec-label">Counters y lectura de partida</div>
                  {opgg?.counters && opgg.counters.length > 0 && (
                    <div className="row gap-s wrap">
                      {opgg.counters.slice(0, 4).map((c) => {
                        const ch = champs?.byKey[c.championId];
                        return (
                          <button
                            key={c.championId}
                            type="button"
                            className="meta-pill clickable"
                            title={`${c.play} partidas · ${Math.round(c.winRate * 100)}% WR · Clic para ver guía vs ${c.name}`}
                            onClick={() => ch && onSelectCounter?.(ch)}
                          >
                            {ch && <img src={img.square(version, ch.id)} width={20} height={20} alt={c.name} />}
                            <small>{c.name}</small>
                            <b style={{ fontSize: 11, color: '#fca5a5' }}>{Math.round(c.winRate * 100)}%</b>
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
