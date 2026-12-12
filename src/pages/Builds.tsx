import { useEffect, useMemo, useState } from 'react';
import { analyzeMatchup, csBenchmark, pickRuneRecommendation, recommendBuildVariants, teamComposition } from '../core/builds';
import { ROLES, ROLE_LABEL } from '../core/types';
import { img, loadAbilities, useChampions, type Champ, type ChampAbility } from '../data/ddragon';
import { RUNE_ICON, SPELL_BY_KEY, useMetaData } from '../data/meta';
import { ChampSelect } from '../ui/bits';
import { cx, Segmented } from '../ui/kit';

const POS_FOR_ROLE: Record<string, string> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', ADC: 'BOTTOM', SUPPORT: 'UTILITY' };

/**
 * Vista de Builds estilo Blitz:
 * - Izquierda: lista de estilos de juego (Playstyle Builds) + runas oficiales de Riot.
 * - Derecha: Objetos iniciales, Orden de compra, Objetos completos, Situacionales y Matriz 1–18 de habilidades.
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
  headerRight?: React.ReactNode;
}) {
  const { data: champs } = useChampions();
  const { data: meta, error } = useMetaData(champs?.version ?? null);
  const [variantId, setVariantId] = useState<string>('meta');
  const [abilities, setAbilities] = useState<ChampAbility[] | null>(null);
  const version = champs?.version ?? null;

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

  const variants = useMemo(
    () => (meta ? recommendBuildVariants(champ, meta.items, enemyChamps, mapId, laneOpponent, queueName) : []),
    [champ, meta, enemyChamps, mapId, laneOpponent, queueName],
  );
  const active = variants.find((v) => v.id === variantId) ?? variants[0] ?? null;
  const plan = active?.plan ?? null;
  const tips = useMemo(() => analyzeMatchup(champ, laneOpponent, enemyChamps, mapId), [champ, laneOpponent, enemyChamps, mapId]);
  const runeRec = useMemo(() => (meta ? pickRuneRecommendation(meta.recsByChampKey[champ.key], mapId, position) : null), [meta, champ.key, mapId, position]);
  const enemyComp = useMemo(() => teamComposition(enemyChamps), [enemyChamps]);
  const allyComp = useMemo(() => teamComposition(allyChamps), [allyChamps]);
  const csGoal = gameTime != null && mapId === 11 ? csBenchmark(position, gameTime, currentCs) : null;

  if (!meta || !plan || !version) {
    return <p className="muted">{error ? `No se pudieron cargar los datos de builds (${error}).` : 'Cargando objetos, runas y habilidades del parche actual…'}</p>;
  }

  const primaryStyle = runeRec ? meta.stylesById[runeRec.primaryPerkStyleId] : null;
  const secondaryStyle = runeRec ? meta.stylesById[runeRec.secondaryPerkStyleId] : null;
  const keystone = runeRec ? meta.runesById[runeRec.perkIds[0]] : null;
  const otherRunes = runeRec ? runeRec.perkIds.slice(1, 6).map((id) => meta.runesById[id]).filter(Boolean) : [];
  const spells = runeRec ? runeRec.summonerSpellIds.map((id) => SPELL_BY_KEY[id]).filter(Boolean) : [];
  const abilityBySlot = (slot: 'Q' | 'W' | 'E' | 'R') => abilities?.find((a) => a.slot === slot);

  return (
    <section
      className={cx('blitz-shell', compact && 'compact')}
      style={{
        backgroundImage: `linear-gradient(90deg, #111218 28%, #111218e8 56%, #111218b5 100%), url(${img.splash(champ.id)})`,
      }}
    >
      <header className="blitz-top">
        <div className="row gap center-y">
          <img src={img.square(version, champ.id)} width={40} height={40} alt={champ.name} style={{ borderRadius: 10 }} />
          <div>
            <div className="row gap-s center-y">
              <strong>{champ.name}</strong>
              <span className="tag">{plan.archetype}</span>
              <span className="muted" style={{ fontSize: 12 }}>
                Parche {version} · {queueName ?? (mapId === 12 ? 'ARAM' : 'Solo/Dúo')}
              </span>
            </div>
            <small className="muted">{active?.subtitle}</small>
          </div>
        </div>
        {headerRight && <div className="row gap-s wrap center-y">{headerRight}</div>}
      </header>

      <div className="blitz-body">
        <aside className="blitz-left">
          <div className="blitz-sec-label">Estilos de build</div>
          <div className="blitz-variants">
            {variants.map((v) => (
              <button key={v.id} type="button" className={cx('blitz-var', v.id === active?.id && 'on')} onClick={() => setVariantId(v.id)}>
                <span>
                  <strong>{v.label}</strong>
                  <small>{v.subtitle}</small>
                </span>
                <span className="blitz-var-icons">
                  {v.plan.core.slice(0, 2).map((c) => (
                    <img key={c.item.id} src={img.item(version, c.item.id)} width={26} height={26} alt={c.item.name} title={c.item.name} />
                  ))}
                </span>
              </button>
            ))}
          </div>

          {runeRec && (
            <div className="blitz-box">
              <div className="blitz-sec-label">Runas y hechizos (Riot)</div>
              <div className="row gap-s wrap center-y">
                {keystone && (
                  <span className="meta-pill" title={primaryStyle?.name}>
                    <img src={RUNE_ICON(keystone.icon)} width={24} height={24} alt={keystone.name} />
                    <strong>{keystone.name}</strong>
                  </span>
                )}
                {secondaryStyle && (
                  <span className="meta-pill">
                    <img src={RUNE_ICON(secondaryStyle.icon)} width={18} height={18} alt={secondaryStyle.name} />
                    <small>{secondaryStyle.name}</small>
                  </span>
                )}
                {spells.map((sp) => (
                  <img key={sp.id} src={img.spell(version, sp.id)} width={26} height={26} alt={sp.name} title={sp.name} style={{ borderRadius: 6 }} />
                ))}
              </div>
              {otherRunes.length > 0 && (
                <div className="row gap-s wrap">
                  {otherRunes.map((r) => (
                    <span key={r.id} className="scout-tag info">
                      {r.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {csGoal && (
            <div className="blitz-box">
              <div className="blitz-sec-label">Objetivo de CS / min</div>
              <div className="row between center-y">
                <strong>
                  {csGoal.current.toFixed(1)} / {csGoal.target.toFixed(1)}
                </strong>
                <span className={cx('scout-tag', csGoal.status === 'ahead' ? 'good' : csGoal.status === 'behind' ? 'warn' : 'info')}>
                  {csGoal.diff >= 0 ? `+${csGoal.diff.toFixed(1)}` : csGoal.diff.toFixed(1)}/min
                </span>
              </div>
            </div>
          )}

          {tips.length > 0 && (
            <div className="blitz-box">
              <div className="blitz-sec-label">Counters y amenazas</div>
              <ul className="assist-tips">
                {tips.map((t) => (
                  <li key={t.label}>
                    <span className={cx('scout-tag', t.tone)}>{t.label}</span>
                    <small className="muted">{t.detail}</small>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(enemyChamps.length > 0 || allyChamps.length >= 2) && (
            <div className="blitz-box">
              <div className="blitz-sec-label">Balance AD / AP</div>
              {allyChamps.length >= 2 && (
                <small className="muted">
                  Tu equipo: {allyComp.adPct}% AD · {allyComp.apPct}% AP
                </small>
              )}
              {enemyChamps.length > 0 && (
                <small className="muted">
                  Rivales: {enemyComp.label} ({enemyComp.adPct}% AD · {enemyComp.apPct}% AP · {enemyComp.tankCount} tanque{enemyComp.tankCount === 1 ? '' : 's'})
                </small>
              )}
            </div>
          )}
        </aside>

        <div className="blitz-right">
          {plan.starting.length > 0 && (
            <div className="blitz-row">
              <span className="blitz-sec-label">Objetos iniciales</span>
              <div className="blitz-icons">
                {plan.starting.map((it, i) => (
                  <span key={`${it.id}-${i}`} className="blitz-icon" title={`${it.name} (${it.gold} oro)`}>
                    <img src={img.item(version, it.id)} width={40} height={40} alt={it.name} />
                  </span>
                ))}
              </div>
            </div>
          )}

          {plan.buildOrder.length > 0 && (
            <div className="blitz-row">
              <span className="blitz-sec-label">Orden de compra</span>
              <div className="blitz-icons">
                {plan.buildOrder.map((it, i) => (
                  <span key={`${it.id}-${i}`} className="blitz-icon" title={`${it.name} (${it.gold} oro)`}>
                    <img src={img.item(version, it.id)} width={38} height={38} alt={it.name} />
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

          <div className="blitz-row">
            <span className="blitz-sec-label">Orden de habilidades</span>
            <div className="blitz-abilities">
              <div className="blitz-prio">
                {plan.abilityOrder.priority.map((slot, i) => {
                  const ab = abilityBySlot(slot);
                  return (
                    <span key={slot} className="row gap-s center-y">
                      <span className={cx('ab-badge', slot.toLowerCase())} title={ab?.name ?? slot}>
                        {ab ? <img src={ab.icon} width={34} height={34} alt={ab.name} /> : <b>{slot}</b>}
                        <em>{slot}</em>
                      </span>
                      {i < 2 && <span className="muted">›</span>}
                    </span>
                  );
                })}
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
        </div>
      </div>
    </section>
  );
}

/** Página dedicada de Builds estilo Blitz, accesible directamente desde la barra superior. */
export function BuildsPage() {
  const { data: champs, error } = useChampions();
  const [champId, setChampId] = useState('LeeSin');
  const [rivalId, setRivalId] = useState<string>('');
  const [role, setRole] = useState<string>('JUNGLE');
  const [queueMode, setQueueMode] = useState<'Solo/Dúo' | 'Flexible' | 'ARAM'>('Solo/Dúo');
  const mapId = queueMode === 'ARAM' ? 12 : 11;

  const champ = champs?.byId[champId] ?? champs?.list[0];
  const rival = rivalId ? champs?.byId[rivalId] : undefined;

  if (!champ) {
    return <p className="muted">{error ? 'No se pudo cargar la lista de campeones.' : 'Cargando campeones…'}</p>;
  }

  return (
    <BlitzBuildBoard
      champ={champ}
      allyChamps={[champ]}
      enemyChamps={rival ? [rival] : []}
      laneOpponent={rival}
      mapId={mapId}
      queueName={queueMode}
      position={POS_FOR_ROLE[role]}
      headerRight={
        <>
          <ChampSelect compact value={champ.id} onChange={(id) => id && setChampId(id)} placeholder="Tu campeón" />
          <ChampSelect compact value={rivalId || undefined} onChange={(id) => setRivalId(id ?? '')} placeholder="Contra rival (opcional)" />
          <select value={role} aria-label="Rol" onChange={(e) => setRole(e.target.value)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          <Segmented
            value={queueMode}
            onChange={setQueueMode}
            options={[
              { value: 'Solo/Dúo', label: 'Solo/Dúo' },
              { value: 'Flexible', label: 'Flex' },
              { value: 'ARAM', label: 'ARAM' },
            ]}
          />
        </>
      }
    />
  );
}
