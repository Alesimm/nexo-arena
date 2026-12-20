import { useMemo, useState, type ReactNode } from 'react';
import { matchPlayer, useBridge, type BridgeState, type ChampSelectState, type LiveGame, type LivePlayer, type RiotAccountScout, type TeamTotals } from '../bridge/client';
import { analyzeMatchup, csBenchmark, pickRuneRecommendation, recommendBuildVariants, recommendMetaChampions, teamComposition } from '../core/builds';
import { clock, csPerMin, fmtGold, goldLead, killShare, LANE_ROLE, lanePairs, winChance, type LanePair } from '../core/live';
import { scoutPlayer, type ScoutTag } from '../core/scouting';
import { computeMapTimers, detectMapId, fmtTimer } from '../core/timers';
import { computeStats } from '../core/stats';
import type { Player } from '../core/types';
import { champFromLive, img, useChampions, type Champ } from '../data/ddragon';
import { RUNE_ICON, SPELL_BY_KEY, useMetaData } from '../data/meta';
import { useApp } from '../store/store';
import { playerName } from './bits';
import { cx, pct, RoleIcon } from './kit';

// ───────── Modelo de la vista ─────────

export interface LiveRow {
  p: LivePlayer;
  /** Perfil del grupo, si su Riot ID está registrado. */
  player?: Player;
  champ?: Champ;
  /** Historial del jugador con este campeón dentro del grupo. */
  record?: { games: number; wins: number };
  /** Etiquetas estilo Porofessor calculadas desde el historial del grupo. */
  tags: ScoutTag[];
  isMe: boolean;
}

export interface LiveView {
  live: LiveGame;
  demo: boolean;
  custom: boolean;
  version: string | null;
  /** Equipo del jugador local (100 = lado izquierdo/azul del mapa, 200 = lado derecho/rojo). */
  myTeam: 100 | 200;
  mySide: 'left' | 'right';
  ally: TeamTotals;
  enemy: TeamTotals;
  /** Totales según el lado real del mapa: izquierda = Azul (ORDER), derecha = Rojo (CHAOS). */
  mapLeft: TeamTotals;
  mapRight: TeamTotals;
  pairs: LanePair<LiveRow>[];
  mapPairs: LanePair<LiveRow>[];
  me?: LiveRow;
  /** Probabilidad de victoria de tu equipo según los puntos internos del grupo. */
  chance: number | null;
  matched: number;
}

/** Une lo que dice el juego con lo que la plataforma sabe del grupo. */
export function useLive(): { bridge: BridgeState | null; view: LiveView | null } {
  const bridge = useBridge();
  const app = useApp();
  const { data: champs } = useChampions();
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const live = bridge?.live ?? null;
  const view = useMemo<LiveView | null>(() => {
    if (!live || !bridge) return null;
    const rows: (LiveRow & { team: number; position?: string | null; itemGold?: number })[] = live.players.map((p) => {
      const player = matchPlayer(p, app.players);
      const champ = champs ? champFromLive(champs, p.rawChampion, p.championName) : undefined;
      const pStats = player ? stats.get(player.id) : undefined;
      const tally = champ ? pStats?.byChampion[champ.id] : undefined;
      const role = p.position ? (LANE_ROLE[p.position] ?? p.position) : null;
      const tags = scoutPlayer(player, pStats, champ?.id, role);
      return { p, player, champ, record: tally && tally.games > 0 ? { games: tally.games, wins: tally.wins } : undefined, tags, isMe: Boolean(live.me && p.riotId === live.me), team: p.team, position: p.position, itemGold: p.itemGold };
    });
    const me = rows.find((r) => r.isMe);
    const myTeam: 100 | 200 = me?.p.team === 200 ? 200 : 100;
    const flip = myTeam === 200;
    const enemyTeam = flip ? 100 : 200;
    const rawPairs = lanePairs(rows);
    const pairs = flip
      ? rawPairs.map((pair) => ({ blue: pair.red, red: pair.blue, role: pair.role, goldDiff: -pair.goldDiff }))
      : rawPairs;
    const ally = flip ? live.teams.red : live.teams.blue;
    const enemy = flip ? live.teams.blue : live.teams.red;
    const ratings = (team: number) => rows.filter((r) => r.team === team && r.player).map((r) => r.player!.rating);
    const allyRatings = ratings(myTeam);
    const enemyRatings = ratings(enemyTeam);
    const enough = (side: number[], team: number) => side.length >= Math.ceil(rows.filter((r) => r.team === team).length / 2);
    return {
      live,
      demo: bridge.demo,
      custom: bridge.lcu.isCustom,
      version: champs?.version ?? null,
      myTeam,
      mySide: flip ? 'right' : 'left',
      ally,
      enemy,
      mapLeft: live.teams.blue,
      mapRight: live.teams.red,
      pairs,
      mapPairs: rawPairs,
      me,
      chance: enough(allyRatings, myTeam) && enough(enemyRatings, enemyTeam) ? winChance(allyRatings, enemyRatings) : null,
      matched: allyRatings.length + enemyRatings.length,
    };
  }, [live, bridge, app.players, champs, stats]);
  return { bridge, view };
}

// ───────── Piezas ─────────

const Glyph = ({ d, title }: { d: string; title: string }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" role="img" aria-label={title}>
    <title>{title}</title>
    <path d={d} />
  </svg>
);

// Glifos propios (no son los iconos del juego).
const GLYPH = {
  tower: 'M7 3h2v2h2V3h2v2h2V3h2v6l-2 2v8h2v2H7v-2h2v-8L7 9z',
  dragon: 'M12 2c1 4 6 5 6 11a6 6 0 0 1-12 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4 1-7 2-10z',
  baron: 'M3 8l4 4 5-7 5 7 4-4-2 11H5z',
  herald: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5a4 4 0 1 1 0 8 4 4 0 0 1 0-8z',
};

function Objectives({ team, dense, isAram = false }: { team: TeamTotals; dense?: boolean; isAram?: boolean }) {
  const items: [keyof typeof GLYPH, string, number][] = isAram
    ? [['tower', 'Torres', team.towers]]
    : [
        ['tower', 'Torres', team.towers],
        ['dragon', 'Dragones', team.dragons.length],
        ['baron', 'Barones', team.barons],
        ['herald', 'Heraldos', team.heralds],
      ];
  return (
    <span className="lb-objs">
      {items
        .filter(([kind, , n]) => !dense || kind === 'tower' || kind === 'dragon' || n > 0)
        .map(([kind, label, n]) => (
          <span key={kind} className={cx('lb-obj', n === 0 && 'zero')} title={`${label}: ${n}`}>
            <Glyph d={GLYPH[kind]} title={label} />
            {n}
          </span>
        ))}
    </span>
  );
}

/** Barra de oro: qué parte del oro gastado en objetos es de tu equipo frente al rival. */
function GoldMeter({ ally, enemy, hasMe }: { ally: TeamTotals; enemy: TeamTotals; hasMe: boolean }) {
  const { share, diff } = goldLead(ally.gold, enemy.gold);
  const even = Math.abs(diff) < 100;
  const blueLabel = hasMe ? 'tu equipo' : 'el lado azul';
  const redLabel = hasMe ? 'el rival' : 'el lado rojo';
  return (
    <div className="lb-gold">
      <span className="lb-gold-n">{fmtGold(ally.gold)}</span>
      <div className="lb-gold-track" role="img" aria-label={`Oro en objetos: ${blueLabel} ${fmtGold(ally.gold)}, ${redLabel} ${fmtGold(enemy.gold)}`}>
        <i className="blue" style={{ flexGrow: Math.max(0.05, share) }} />
        <i className="red" style={{ flexGrow: Math.max(0.05, 1 - share) }} />
      </div>
      <span className="lb-gold-n">{fmtGold(enemy.gold)}</span>
      <span className="lb-gold-lead">{even ? 'Oro igualado' : `+${fmtGold(diff)} de oro para ${diff > 0 ? blueLabel : redLabel}`}</span>
    </div>
  );
}

function Items({ row, version, max = 7 }: { row: LiveRow; version: string | null; max?: number }) {
  const items = (row.p.items ?? []).slice(0, max);
  return (
    <span className="lb-items">
      {items.map((it, i) =>
        version ? (
          <img key={`${it.id}-${i}`} src={img.item(version, it.id)} width={22} height={22} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
        ) : (
          <i key={`${it.id}-${i}`} />
        ),
      )}
    </span>
  );
}

const TIER_ES: Record<string, string> = {
  IRON: 'Hierro',
  BRONZE: 'Bronce',
  SILVER: 'Plata',
  GOLD: 'Oro',
  PLATINUM: 'Platino',
  EMERALD: 'Esmeralda',
  DIAMOND: 'Diamante',
  MASTER: 'Maestro',
  GRANDMASTER: 'Gran Maestro',
  CHALLENGER: 'Retador',
};

function RiotScoutBadges({ scout }: { scout?: RiotAccountScout }) {
  if (!scout) return null;
  const q = scout.solo ?? scout.flex;
  const tierLabel = q ? `${TIER_ES[q.tier] ?? q.tier}${['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(q.tier) ? '' : ` ${q.rank}`}` : 'Sin rango';
  const wr = q && q.wins + q.losses > 0 ? Math.round(q.winrate * 100) : null;
  return (
    <span className="scout-tags">
      <span className={cx('scout-tag', wr != null && wr >= 55 ? 'good' : wr != null && wr <= 44 ? 'warn' : 'info')} title={q ? `${scout.solo ? 'SoloQ' : 'Flex'}: ${q.lp} PL (${q.wins}V ${q.losses}D)` : 'Cuenta sin clasificar esta temporada'}>
        {tierLabel}
        {wr != null ? ` · ${wr}%` : ''}
      </span>
      {scout.champMastery && (
        <span className="scout-tag info" title={`Maestría ${scout.champMastery.level} (${scout.champMastery.points.toLocaleString('es')} pts)`}>
          M{scout.champMastery.level} · {Math.round(scout.champMastery.points / 1000)}k
        </span>
      )}
    </span>
  );
}

function Cell({ row, side, view, dense, scout }: { row?: LiveRow; side: 'blue' | 'red'; view: LiveView; dense?: boolean; scout?: RiotAccountScout }) {
  if (!row) return <div className={cx('lb-cell', side)} />;
  const { p } = row;
  const riotName = (p.riotId || '').split('#')[0] || 'Jugador';
  const rate = csPerMin(p.cs, view.live.gameTime);
  return (
    <div className={cx('lb-cell', side, p.dead && 'dead', row.isMe && 'me')}>
      <span className="lb-champ">
        {row.champ && view.version ? <img src={img.square(view.version, row.champ.id)} width={dense ? 32 : 40} height={dense ? 32 : 40} alt={row.champ.name} title={row.champ.name} /> : <i style={{ width: dense ? 32 : 40, height: dense ? 32 : 40 }} />}
        {p.level != null && <b>{p.level}</b>}
      </span>
      <span className="lb-who">
        <strong>
          {riotName}
          {row.isMe && <em>tú</em>}
        </strong>
        <small>
          {row.player ? `${playerName(row.player)} · ${row.player.rating} pts` : (row.champ?.name ?? p.championName ?? '')}
          {row.record ? ` · ${pct(row.record.wins / row.record.games)} con ${row.champ?.name} (${row.record.games})` : ''}
        </small>
        <RiotScoutBadges scout={scout} />
        {row.tags.length > 0 && (
          <span className="scout-tags">
            {row.tags.map((t) => (
              <span key={t.label} className={cx('scout-tag', t.tone)} title={t.title}>
                {t.label}
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="lb-kda" title="Asesinatos / muertes / asistencias">
        <strong>
          {p.k ?? 0}/{p.d ?? 0}/{p.a ?? 0}
        </strong>
        <small title="Súbditos y súbditos por minuto">
          {p.cs ?? 0} sub{rate != null ? ` · ${rate.toFixed(1)}/min` : ''}
        </small>
      </span>
      <Items row={row} version={view.version} max={dense ? 6 : 7} />
    </div>
  );
}

/** Marcador completo: cabecera con tu equipo siempre en azul y el rival en rojo. */
export function LiveBoard({ view, dense, scouts }: { view: LiveView; dense?: boolean; scouts?: Record<string, RiotAccountScout> }) {
  const { live, ally, enemy } = view;
  const hasMe = Boolean(view.me);
  return (
    <section className={cx('lb', dense && 'dense')}>
      <header className="lb-head">
        <div className="lb-team blue">
          <span className="lb-side">{hasMe ? 'Tu equipo' : 'Lado azul'}</span>
          <Objectives team={ally} />
        </div>
        <div className="lb-score">
          <b className="blue">{ally.kills}</b>
          <span className="lb-clock">
            {clock(live.gameTime)}
            <small>{view.demo ? 'Simulación' : view.custom ? 'Personalizada' : 'En vivo'}</small>
          </span>
          <b className="red">{enemy.kills}</b>
        </div>
        <div className="lb-team red">
          <Objectives team={enemy} />
          <span className="lb-side">{hasMe ? 'Enemigos' : 'Lado rojo'}</span>
        </div>
      </header>
      <GoldMeter ally={ally} enemy={enemy} hasMe={hasMe} />
      {view.chance != null && (
        <p className="lb-chance">
          Pronóstico del grupo antes de empezar: <strong>{pct(Math.max(view.chance, 1 - view.chance))}</strong> para {view.chance >= 0.5 ? (hasMe ? 'tu equipo' : 'el lado azul') : (hasMe ? 'el rival' : 'el lado rojo')}, según los puntos internos.
        </p>
      )}
      <div className="lb-rows">
        {view.pairs.map((pair, i) => {
          const lead = Math.abs(pair.goldDiff) >= 100 ? (pair.goldDiff > 0 ? 'blue' : 'red') : null;
          return (
            <div key={i} className="lb-row">
              <Cell row={pair.blue} side="blue" view={view} dense={dense} scout={pair.blue?.p.riotId ? scouts?.[pair.blue.p.riotId.toLowerCase()] : undefined} />
              <div className={cx('lb-mid', lead)} title="Diferencia de oro en objetos entre los dos rivales">
                {pair.role && <RoleIcon role={pair.role} size={14} />}
                <span>{lead ? `${lead === 'blue' ? '◂ ' : ''}${fmtGold(pair.goldDiff)}${lead === 'red' ? ' ▸' : ''}` : '='}</span>
              </div>
              <Cell row={pair.red} side="red" view={view} dense={dense} scout={pair.red?.p.riotId ? scouts?.[pair.red.p.riotId.toLowerCase()] : undefined} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Tarjetas de partida estilo Blitz con la skin real de cada jugador y barras de daño AD/AP (sin anuncios). */
export function BlitzMatchCards({ view, scouts }: { view: LiveView; scouts?: Record<string, RiotAccountScout> }) {
  const allies = view.pairs.map((p) => p.blue).filter((r): r is LiveRow => Boolean(r));
  const enemies = view.pairs.map((p) => p.red).filter((r): r is LiveRow => Boolean(r));
  const dmgSplit = (rows: LiveRow[]) => {
    let ad = 0;
    let ap = 0;
    let other = 0;
    for (const r of rows) {
      if (!r.champ) continue;
      ad += r.champ.info.attack;
      ap += r.champ.info.magic;
      other += Math.max(1, Math.round(r.champ.info.defense * 0.25));
    }
    const total = ad + ap + other || 1;
    const adP = Math.round((ad / total) * 100);
    const apP = Math.round((ap / total) * 100);
    return { ad: adP, ap: apP, other: Math.max(0, 100 - adP - apP) };
  };
  const allyDmg = dmgSplit(allies);
  const enemyDmg = dmgSplit(enemies);

  const renderCard = (row: LiveRow, side: 'blue' | 'red') => {
    const scout = row.p.riotId ? scouts?.[row.p.riotId.toLowerCase()] : undefined;
    const q = scout?.solo ?? scout?.flex;
    const rankText = q ? `${TIER_ES[q.tier] ?? q.tier}${['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(q.tier) ? '' : ` ${q.rank}`}` : row.player ? `${row.player.rating} pts` : 'Sin rango';
    const wlText = q ? `${q.wins}V – ${q.losses}D` : row.record ? `${row.record.wins}V – ${row.record.games - row.record.wins}D` : '';
    const skinUrl = row.champ ? img.loading(row.champ.id, row.p.skinId ?? 0) : null;
    const fallbackUrl = row.champ ? img.loading(row.champ.id, 0) : null;
    const ad = row.champ?.info.attack ?? 5;
    const ap = row.champ?.info.magic ?? 5;
    const tot = ad + ap || 1;
    const adPct = Math.round((ad / tot) * 100);
    const apPct = 100 - adPct;
    const rate = csPerMin(row.p.cs, view.live.gameTime);

    return (
      <div
        key={`${side}-${row.p.riotId}-${row.champ?.id ?? ''}`}
        className={cx('bcard', side, row.isMe && 'me')}
        style={skinUrl ? { backgroundImage: `linear-gradient(180deg, rgba(13,14,19,.82) 0%, rgba(13,14,19,.56) 46%, rgba(13,14,19,.92) 100%), url(${skinUrl}), url(${fallbackUrl})` } : undefined}
      >
        <div className="bcard-top">
          <strong>{rankText}</strong>
          {wlText && <small>{wlText}</small>}
        </div>
        <div className="bcard-mid">
          <div className="bcard-name">
            <strong>
              {(row.p.riotId || 'Jugador').split('#')[0]}
              {row.isMe && <em>tú</em>}
            </strong>
            <small>
              {row.champ?.name ?? row.p.championName ?? ''}
              {row.player ? ` · ${playerName(row.player)}` : ''}
            </small>
          </div>
          {row.champ && view.version && (
            <img className="bcard-avatar" src={img.square(view.version, row.champ.id)} width={44} height={44} alt={row.champ.name} />
          )}
          <div className="bcard-kda">
            <strong>
              {row.p.k ?? 0}/{row.p.d ?? 0}/{row.p.a ?? 0}
            </strong>
            <small>
              Nv.{row.p.level ?? 1} · {row.p.cs ?? 0} CS{rate != null ? ` (${rate.toFixed(1)}/m)` : ''}
            </small>
          </div>
          {scout?.champMastery && (
            <small className="muted">
              Maestría {scout.champMastery.level} · {Math.round(scout.champMastery.points / 1000)}k
            </small>
          )}
        </div>
        <div className="bcard-dmg" title={`Perfil de daño: ${adPct}% AD · ${apPct}% AP`}>
          <span className="ad" style={{ flexGrow: Math.max(12, adPct) }}>
            {adPct}%
          </span>
          <span className="ap" style={{ flexGrow: Math.max(12, apPct) }}>
            {apPct}%
          </span>
        </div>
      </div>
    );
  };

  return (
    <section className="bmatch">
      <div className="bmatch-bars">
        <div className="bmatch-bar-wrap">
          <small className="muted">Daño de tu equipo</small>
          <div className="bmatch-bar">
            <span className="ad" style={{ flexGrow: Math.max(10, allyDmg.ad) }}>
              {allyDmg.ad}% AD
            </span>
            <span className="ap" style={{ flexGrow: Math.max(10, allyDmg.ap) }}>
              {allyDmg.ap}% AP
            </span>
            {allyDmg.other > 0 && (
              <span className="oth" style={{ flexGrow: Math.max(6, allyDmg.other) }}>
                {allyDmg.other}%
              </span>
            )}
          </div>
        </div>
        <div className="bmatch-bar-wrap">
          <small className="muted">Daño del equipo enemigo</small>
          <div className="bmatch-bar">
            <span className="ad" style={{ flexGrow: Math.max(10, enemyDmg.ad) }}>
              {enemyDmg.ad}% AD
            </span>
            <span className="ap" style={{ flexGrow: Math.max(10, enemyDmg.ap) }}>
              {enemyDmg.ap}% AP
            </span>
            {enemyDmg.other > 0 && (
              <span className="oth" style={{ flexGrow: Math.max(6, enemyDmg.other) }}>
                {enemyDmg.other}%
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="bcard-grid">{allies.map((r) => renderCard(r, 'blue'))}</div>
      <div className="bcard-grid">{enemies.map((r) => renderCard(r, 'red'))}</div>
    </section>
  );
}

/** Cifras del jugador de este PC. */
export function MyTiles({ view }: { view: LiveView }) {
  const me = view.me;
  if (!me) return null;
  const team = me.p.team === 200 ? view.live.teams.red : view.live.teams.blue;
  const rate = csPerMin(me.p.cs, view.live.gameTime);
  const share = killShare(me.p.k, me.p.a, team.kills);
  const tiles: [string, ReactNode, string][] = [
    ['Tu oro disponible', view.live.active?.gold != null ? Math.round(view.live.active.gold).toLocaleString('es') : '—', 'Sin gastar'],
    ['Súbditos por minuto', rate != null ? rate.toFixed(1) : '—', `${me.p.cs ?? 0} en total`],
    ['Participación', share != null ? pct(share) : '—', 'En los asesinatos del equipo'],
    ['KDA', `${me.p.k ?? 0}/${me.p.d ?? 0}/${me.p.a ?? 0}`, me.champ?.name ?? ''],
  ];
  return (
    <div className="lb-tiles">
      {tiles.map(([label, value, sub]) => (
        <div key={label} className="stat">
          <div className="stat-label">{label}</div>
          <div className="stat-value">{value}</div>
          <div className="stat-sub">{sub}</div>
        </div>
      ))}
    </div>
  );
}

const FEED_LABEL: Record<string, string> = { tower: 'destruye una torre', inhib: 'destruye un inhibidor', dragon: 'se lleva el dragón', baron: 'se lleva el Barón', herald: 'se lleva el Heraldo' };

/** Últimos objetivos, del más reciente al más antiguo (azul = tu equipo, rojo = rival). */
export function ObjectiveFeed({ live, myTeam = 100, hasMe = false }: { live: LiveGame; myTeam?: 100 | 200; hasMe?: boolean }) {
  if (!live.feed.length) return <p className="muted">Todavía no ha caído ningún objetivo.</p>;
  return (
    <ul className="lb-feed">
      {live.feed
        .slice()
        .reverse()
        .map((e, i) => {
          const isAlly = e.team === myTeam;
          return (
            <li key={`${e.t}-${i}`}>
              <span className="lb-feed-t">{clock(e.t)}</span>
              <i className={isAlly ? 'blue' : 'red'} aria-hidden="true" />
              <span>
                {hasMe ? (isAlly ? 'Tu equipo' : 'El rival') : isAlly ? 'El lado azul' : 'El lado rojo'} {FEED_LABEL[e.kind]}
              </span>
            </li>
          );
        })}
    </ul>
  );
}

/**
 * Mini marcador del overlay: alineado con el lado real del mapa en el que juegas.
 * Izquierda = Lado Azul (ORDER / abajo-izquierda del mapa). Derecha = Lado Rojo (CHAOS / arriba-derecha).
 */
export function LiveBar({
  view,
  showGold,
  showObjectives,
  showTimers = true,
  showCsGold = true,
}: {
  view: LiveView;
  showGold: boolean;
  showObjectives: boolean;
  showTimers?: boolean;
  showCsGold?: boolean;
}) {
  const { live, mapLeft, mapRight, mySide } = view;
  const hasMe = Boolean(view.me);
  const { diff } = goldLead(mapLeft.gold, mapRight.gold);
  const leftMine = hasMe && mySide === 'left';
  const rightMine = hasMe && mySide === 'right';
  const even = Math.abs(diff) < 100;
  const myLead = hasMe ? (mySide === 'left' ? diff : -diff) : diff;
  const mapId = detectMapId(live.gameMode, useBridge()?.lcu.queueName);
  const isAram = mapId === 12;
  const nextTimer = showTimers
    ? computeMapTimers({
        gameTime: live.gameTime,
        mapId,
        dragonsTaken: isAram ? 0 : live.teams.blue.dragons.length + live.teams.red.dragons.length,
        baronsTaken: isAram ? 0 : live.teams.blue.barons + live.teams.red.barons,
      }).find((t) => t.remainingSec > 0 || t.status === 'ready')
    : null;
  // CS/min solo aplica en Grieta (Ranked / Normal), nunca en ARAM.
  const myCsRate = !isAram && showCsGold && view.me ? csPerMin(view.me.p.cs, live.gameTime) : null;
  return (
    <div className="ov-bar ov-seg-bar">
      <span className="ov-seg ov-seg-clock">
        <span className="ov-clock">{clock(live.gameTime)}</span>
      </span>
      <span className={cx('ov-seg ov-side left', leftMine && 'mine')} title={leftMine ? 'Tu equipo (lado izquierdo)' : 'Lado izquierdo (azul)'}>
        {leftMine && <em className="ov-me-tag">TÚ</em>}
        {showObjectives && <Objectives team={mapLeft} dense isAram={isAram} />}
      </span>
      <span className={cx('ov-seg ov-score')}>
        <b className={cx('blue', leftMine && 'mine')}>{mapLeft.kills}</b>
        <i>–</i>
        <b className={cx('red', rightMine && 'mine')}>{mapRight.kills}</b>
      </span>
      <span className={cx('ov-seg ov-side right', rightMine && 'mine')} title={rightMine ? 'Tu equipo (lado derecho)' : 'Lado derecho (rojo)'}>
        {showObjectives && <Objectives team={mapRight} dense isAram={isAram} />}
        {rightMine && <em className="ov-me-tag">TÚ</em>}
      </span>
      {showGold && (
        <span className="ov-seg ov-gold" title="Diferencia de oro en objetos">
          <i className={even ? undefined : myLead > 0 ? 'blue' : 'red'} aria-hidden="true" />
          {even ? 'Oro =' : `${myLead > 0 ? '+' : '-'}${fmtGold(Math.abs(myLead))} ${hasMe ? (myLead > 0 ? 'tú' : 'rival') : diff > 0 ? 'izq' : 'der'}`}
        </span>
      )}
      {nextTimer && (
        <span className="ov-seg" title={nextTimer.detail}>
          <span className={cx('ov-bar-timer', nextTimer.status === 'ready' ? 'ready' : nextTimer.status === 'soon' ? 'soon' : '')}>
            {nextTimer.label.replace('Primer ', '')} {nextTimer.remainingSec > 0 ? fmtTimer(nextTimer.remainingSec) : 'YA'}
          </span>
        </span>
      )}
      {myCsRate != null && (
        <span className="ov-seg" title="Tu ritmo de súbditos por minuto">
          <span className="ov-bar-timer">{myCsRate.toFixed(1)} CS/m</span>
        </span>
      )}
    </div>
  );
}

const CS_PHASE_LABEL: Record<string, string> = {
  PLANNING: 'Planificación',
  BAN_PICK: 'Vetos y elecciones',
  FINALIZATION: 'Preparando partida',
};

/** Panel pre-partida de selección de campeones con vetos, scouting y recomendaciones de meta. */
export function ChampSelectBoard({ cs, dense, scouts }: { cs: ChampSelectState; dense?: boolean; scouts?: Record<string, RiotAccountScout> }) {
  const app = useApp();
  const { data: champs } = useChampions();
  const { data: meta } = useMetaData(champs?.version ?? null);
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const version = champs?.version ?? null;
  const rows = Math.max(cs.myTeam.length, cs.theirTeam.length);

  const myChamps = useMemo(() => (champs ? cs.myTeam.map((m) => (m.championKey ? champs.byKey[m.championKey] : undefined)).filter((c): c is Champ => Boolean(c)) : []), [cs.myTeam, champs]);
  const myComp = useMemo(() => teamComposition(myChamps), [myChamps]);
  const meSlot = cs.myTeam.find((m) => cs.localCellId != null && m.cellId === cs.localCellId);
  const myRole = meSlot?.position ? (LANE_ROLE[meSlot.position] ?? meSlot.position) : null;
  const metaPicks = useMemo(() => {
    if (!champs || !meta || !myRole) return [];
    const bannedIds = [...cs.bans.myTeam, ...cs.bans.theirTeam].map((k) => champs.byKey[k]?.id).filter((x): x is string => Boolean(x));
    return recommendMetaChampions(champs.list, meta.recsByChampKey, myRole, myChamps, bannedIds);
  }, [champs, meta, myRole, myChamps, cs.bans]);

  const renderSlot = (m: ChampSelectState['myTeam'][number] | undefined, side: 'blue' | 'red') => {
    if (!m) return <div className={cx('lb-cell', side)} />;
    const player = m.riotId ? matchPlayer(m, app.players) : undefined;
    const champ = m.championKey && champs ? champs.byKey[m.championKey] : undefined;
    const pStats = player ? stats.get(player.id) : undefined;
    const role = m.position ? (LANE_ROLE[m.position] ?? m.position) : null;
    const tags = scoutPlayer(player, pStats, champ?.id, role);
    const isMe = cs.localCellId != null && m.cellId === cs.localCellId;
    return (
      <div className={cx('lb-cell', side, isMe && 'me', !m.completed && champ && 'cs-hover')}>
        <span className="lb-champ">
          {champ && version ? (
            <img src={img.square(version, champ.id)} width={dense ? 32 : 40} height={dense ? 32 : 40} alt={champ.name} title={champ.name} />
          ) : (
            <i style={{ width: dense ? 32 : 40, height: dense ? 32 : 40 }} />
          )}
        </span>
        <span className="lb-who">
          <strong>
            {player ? playerName(player) : m.riotId ? m.riotId.split('#')[0] : side === 'blue' ? 'Aliado' : 'Rival'}
            {isMe && <em>tú</em>}
          </strong>
          <small>
            {champ ? `${champ.name}${m.completed ? '' : ' (preselección)'}` : 'Eligiendo campeón…'}
            {player ? ` · ${player.rating} pts` : ''}
          </small>
          <RiotScoutBadges scout={m.riotId ? scouts?.[m.riotId.toLowerCase()] : undefined} />
          {tags.length > 0 && (
            <span className="scout-tags">
              {tags.map((t) => (
                <span key={t.label} className={cx('scout-tag', t.tone)} title={t.title}>
                  {t.label}
                </span>
              ))}
            </span>
          )}
        </span>
        {role && <RoleIcon role={role} size={15} />}
      </div>
    );
  };

  const renderBans = (keys: string[]) => (
    <span className="cs-bans">
      {keys.map((k, i) => {
        const c = champs?.byKey[k];
        return c && version ? (
          <img key={`${k}-${i}`} src={img.square(version, c.id)} width={22} height={22} alt={`Vetado: ${c.name}`} title={`Vetado: ${c.name}`} />
        ) : null;
      })}
    </span>
  );

  return (
    <section className={cx('lb cs-board', dense && 'dense')}>
      <header className="lb-head">
        <div className="lb-team blue">
          <span className="lb-side">Tu equipo</span>
          {renderBans(cs.bans.myTeam)}
        </div>
        <div className="lb-score">
          <span className="lb-clock">
            {cs.timeLeftSec}s
            <small>{CS_PHASE_LABEL[cs.phase] ?? cs.phase}</small>
          </span>
        </div>
        <div className="lb-team red">
          {renderBans(cs.bans.theirTeam)}
          <span className="lb-side">Rivales</span>
        </div>
      </header>
      <div className="lb-rows">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="lb-row">
            {renderSlot(cs.myTeam[i], 'blue')}
            <div className="lb-mid">vs</div>
            {renderSlot(cs.theirTeam[i], 'red')}
          </div>
        ))}
      </div>
      {myChamps.length > 0 && (
        <div className="assist-strip">
          <span>
            Tu equipo: <strong>{myComp.label}</strong> ({myComp.adPct}% AD · {myComp.apPct}% AP · {myComp.tankCount} tanque{myComp.tankCount === 1 ? '' : 's'})
          </span>
        </div>
      )}
      {metaPicks.length > 0 && version && (
        <div className="assist-picks">
          <small className="muted">Recomendados según el meta para {myRole}:</small>
          <div className="row gap-s wrap">
            {metaPicks.map(({ champ: c, reason }) => (
              <span key={c.id} className="meta-pill" title={reason}>
                <img src={img.square(version, c.id)} width={22} height={22} alt={c.name} />
                <strong>{c.name}</strong>
                <small>{reason}</small>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/** Asistente estilo Blitz/Porofessor: múltiples builds, counters, runas oficiales, CS objetivo y balance AD/AP. */
export function BuildAssistant({
  champ,
  enemyChamps,
  allyChamps,
  laneOpponent,
  mapId = 11,
  position,
  gameTime,
  currentCs,
}: {
  champ: Champ;
  enemyChamps: Champ[];
  allyChamps: Champ[];
  laneOpponent?: Champ;
  mapId?: number;
  position?: string | null;
  gameTime?: number;
  currentCs?: number;
}) {
  const { data: champs } = useChampions();
  const { data: meta, error } = useMetaData(champs?.version ?? null);
  const [variantId, setVariantId] = useState<string>('meta');
  const version = champs?.version ?? null;
  const variants = useMemo(() => (meta ? recommendBuildVariants(champ, meta.items, enemyChamps, mapId, laneOpponent) : []), [champ, meta, enemyChamps, mapId, laneOpponent]);
  const activeVariant = variants.find((v) => v.id === variantId) ?? variants[0] ?? null;
  const plan = activeVariant?.plan ?? null;
  const tips = useMemo(() => analyzeMatchup(champ, laneOpponent, enemyChamps, mapId), [champ, laneOpponent, enemyChamps, mapId]);
  const runeRec = useMemo(() => (meta ? pickRuneRecommendation(meta.recsByChampKey[champ.key], mapId, position) : null), [meta, champ.key, mapId, position]);
  const myComp = useMemo(() => teamComposition(allyChamps), [allyChamps]);
  const enemyComp = useMemo(() => teamComposition(enemyChamps), [enemyChamps]);
  const csGoal = gameTime != null && mapId === 11 ? csBenchmark(position, gameTime, currentCs) : null;

  if (!meta || !plan || !version) {
    return <p className="muted">{error ? `No se pudieron cargar los datos de meta (${error}).` : 'Cargando objetos y runas del parche actual…'}</p>;
  }

  const primaryStyle = runeRec ? meta.stylesById[runeRec.primaryPerkStyleId] : null;
  const secondaryStyle = runeRec ? meta.stylesById[runeRec.secondaryPerkStyleId] : null;
  const keystone = runeRec ? meta.runesById[runeRec.perkIds[0]] : null;
  const otherRunes = runeRec ? runeRec.perkIds.slice(1, 6).map((id) => meta.runesById[id]).filter(Boolean) : [];
  const spells = runeRec ? runeRec.summonerSpellIds.map((id) => SPELL_BY_KEY[id]).filter(Boolean) : [];

  return (
    <div className="assist-grid">
      <div className="assist-card">
        <div className="assist-head">
          <img src={img.square(version, champ.id)} width={36} height={36} alt={champ.name} />
          <div>
            <strong>
              {champ.name} · {plan.archetype}
            </strong>
            <small className="muted">
              Parche {version} · {mapId === 12 ? 'ARAM' : 'Grieta del Invocador'}
              {activeVariant ? ` · ${activeVariant.subtitle}` : ''}
            </small>
          </div>
        </div>

        <div className="segmented">
          {variants.map((v) => (
            <button key={v.id} type="button" className={cx(v.id === activeVariant?.id && 'on')} onClick={() => setVariantId(v.id)}>
              {v.label}
            </button>
          ))}
        </div>

        <div className="assist-block">
          <span className="field-label">Objetos recomendados (Botas + Core)</span>
          <div className="assist-items">
            {plan.boots && (
              <div className="assist-item" title={plan.boots.reason}>
                <img src={img.item(version, plan.boots.item.id)} width={34} height={34} alt={plan.boots.item.name} />
                <span>
                  <strong>{plan.boots.item.name}</strong>
                  <small>
                    {plan.boots.item.gold} oro · {plan.boots.reason}
                  </small>
                </span>
              </div>
            )}
            {plan.core.map(({ item, reason }) => (
              <div key={item.id} className="assist-item" title={reason}>
                <img src={img.item(version, item.id)} width={34} height={34} alt={item.name} />
                <span>
                  <strong>{item.name}</strong>
                  <small>
                    {item.gold} oro · {reason}
                  </small>
                </span>
              </div>
            ))}
          </div>
        </div>

        {plan.situational.length > 0 && (
          <div className="assist-block">
            <span className="field-label">Situacionales según el equipo rival</span>
            <div className="assist-items">
              {plan.situational.map(({ item, reason }) => (
                <div key={item.id} className="assist-item">
                  <img src={img.item(version, item.id)} width={32} height={32} alt={item.name} />
                  <span>
                    <strong>{item.name}</strong>
                    <small>{reason}</small>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="assist-card">
        {tips.length > 0 && (
          <div className="assist-block">
            <span className="field-label">Counters y lectura de la partida</span>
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

        {runeRec && (
          <div className="assist-block">
            <span className="field-label">Runas y hechizos meta oficiales (Riot)</span>
            <div className="row gap wrap center-y">
              {keystone && (
                <span className="meta-pill">
                  <img src={RUNE_ICON(keystone.icon)} width={26} height={26} alt={keystone.name} />
                  <strong>{keystone.name}</strong>
                  {primaryStyle && <small>{primaryStyle.name}</small>}
                </span>
              )}
              {secondaryStyle && (
                <span className="meta-pill">
                  <img src={RUNE_ICON(secondaryStyle.icon)} width={20} height={20} alt={secondaryStyle.name} />
                  <small>Secundaria: {secondaryStyle.name}</small>
                </span>
              )}
              {spells.map((sp) => (
                <span key={sp.id} className="meta-pill">
                  <img src={img.spell(version, sp.id)} width={22} height={22} alt={sp.name} />
                  <small>{sp.name}</small>
                </span>
              ))}
            </div>
            {otherRunes.length > 0 && (
              <div className="row gap-s wrap">
                {otherRunes.map((r) => (
                  <span key={r.id} className="scout-tag info" title={r.name}>
                    {r.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {csGoal && (
          <div className="assist-block">
            <span className="field-label">Meta de súbditos (CS/min)</span>
            <p className="muted">
              Tu ritmo: <strong>{csGoal.current.toFixed(1)}/min</strong> · Objetivo del rol: <strong>{csGoal.target.toFixed(1)}/min</strong>{' '}
              <span className={cx('scout-tag', csGoal.status === 'ahead' ? 'good' : csGoal.status === 'behind' ? 'warn' : 'info')}>
                {csGoal.diff >= 0 ? `+${csGoal.diff.toFixed(1)}` : csGoal.diff.toFixed(1)}/min
              </span>
            </p>
          </div>
        )}

        {(allyChamps.length > 0 || enemyChamps.length > 0) && (
          <div className="assist-block">
            <span className="field-label">Balance de daño (AD vs AP)</span>
            {allyChamps.length > 0 && (
              <p className="muted">
                <strong>Tu equipo:</strong> {myComp.label} ({myComp.adPct}% AD · {myComp.apPct}% AP)
              </p>
            )}
            {enemyChamps.length > 0 && (
              <p className="muted">
                <strong>Rivales:</strong> {enemyComp.label} ({enemyComp.adPct}% AD · {enemyComp.apPct}% AP · {enemyComp.tankCount} tanque{enemyComp.tankCount === 1 ? '' : 's'})
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
