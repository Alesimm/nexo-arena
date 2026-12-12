import { useMemo, type ReactNode } from 'react';
import { matchPlayer, useBridge, type BridgeState, type ChampSelectState, type LiveGame, type LivePlayer, type TeamTotals } from '../bridge/client';
import { clock, csPerMin, fmtGold, goldLead, killShare, LANE_ROLE, lanePairs, winChance, type LanePair } from '../core/live';
import { scoutPlayer, type ScoutTag } from '../core/scouting';
import { computeStats } from '../core/stats';
import type { Player } from '../core/types';
import { champFromLive, img, useChampions, type Champ } from '../data/ddragon';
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
  pairs: LanePair<LiveRow>[];
  me?: LiveRow;
  /** Probabilidad de victoria del lado azul según los puntos internos del grupo. */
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
    const ratings = (team: number) => rows.filter((r) => r.team === team && r.player).map((r) => r.player!.rating);
    const blue = ratings(100);
    const red = ratings(200);
    const enough = (side: number[], team: number) => side.length >= Math.ceil(rows.filter((r) => r.team === team).length / 2);
    return {
      live,
      demo: bridge.demo,
      custom: bridge.lcu.isCustom,
      version: champs?.version ?? null,
      pairs: lanePairs(rows),
      me: rows.find((r) => r.isMe),
      chance: enough(blue, 100) && enough(red, 200) ? winChance(blue, red) : null,
      matched: blue.length + red.length,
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

function Objectives({ team, dense }: { team: TeamTotals; dense?: boolean }) {
  const items: [keyof typeof GLYPH, string, number][] = [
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

/** Barra de oro: qué parte del oro gastado en objetos es de cada lado, siempre con su cifra. */
function GoldMeter({ live }: { live: LiveGame }) {
  const { share, diff } = goldLead(live.teams.blue.gold, live.teams.red.gold);
  const even = Math.abs(diff) < 100;
  return (
    <div className="lb-gold">
      <span className="lb-gold-n">{fmtGold(live.teams.blue.gold)}</span>
      <div className="lb-gold-track" role="img" aria-label={`Oro en objetos: azul ${fmtGold(live.teams.blue.gold)}, rojo ${fmtGold(live.teams.red.gold)}`}>
        <i className="blue" style={{ flexGrow: Math.max(0.05, share) }} />
        <i className="red" style={{ flexGrow: Math.max(0.05, 1 - share) }} />
      </div>
      <span className="lb-gold-n">{fmtGold(live.teams.red.gold)}</span>
      <span className="lb-gold-lead">{even ? 'Oro igualado' : `+${fmtGold(diff)} de oro para el lado ${diff > 0 ? 'azul' : 'rojo'}`}</span>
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

function Cell({ row, side, view, dense }: { row?: LiveRow; side: 'blue' | 'red'; view: LiveView; dense?: boolean }) {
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
          {row.player ? playerName(row.player) : riotName}
          {row.isMe && <em>tú</em>}
        </strong>
        <small>
          {row.player ? `${row.player.rating} pts` : (row.champ?.name ?? p.championName ?? '')}
          {row.record ? ` · ${pct(row.record.wins / row.record.games)} con ${row.champ?.name} (${row.record.games})` : ''}
        </small>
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

/** Marcador completo: cabecera con el resultado parcial, oro, objetivos y las líneas enfrentadas. */
export function LiveBoard({ view, dense }: { view: LiveView; dense?: boolean }) {
  const { live } = view;
  return (
    <section className={cx('lb', dense && 'dense')}>
      <header className="lb-head">
        <div className="lb-team blue">
          <span className="lb-side">Lado azul</span>
          <Objectives team={live.teams.blue} />
        </div>
        <div className="lb-score">
          <b className="blue">{live.teams.blue.kills}</b>
          <span className="lb-clock">
            {clock(live.gameTime)}
            <small>{view.demo ? 'Simulación' : view.custom ? 'Personalizada' : 'En vivo'}</small>
          </span>
          <b className="red">{live.teams.red.kills}</b>
        </div>
        <div className="lb-team red">
          <Objectives team={live.teams.red} />
          <span className="lb-side">Lado rojo</span>
        </div>
      </header>
      <GoldMeter live={live} />
      {view.chance != null && (
        <p className="lb-chance">
          Pronóstico del grupo antes de empezar: <strong>{pct(Math.max(view.chance, 1 - view.chance))}</strong> para el lado {view.chance >= 0.5 ? 'azul' : 'rojo'}, según los puntos internos.
        </p>
      )}
      <div className="lb-rows">
        {view.pairs.map((pair, i) => {
          const lead = Math.abs(pair.goldDiff) >= 100 ? (pair.goldDiff > 0 ? 'blue' : 'red') : null;
          return (
            <div key={i} className="lb-row">
              <Cell row={pair.blue} side="blue" view={view} dense={dense} />
              <div className={cx('lb-mid', lead)} title="Diferencia de oro en objetos entre los dos rivales">
                {pair.role && <RoleIcon role={pair.role} size={14} />}
                <span>{lead ? `${lead === 'blue' ? '◂ ' : ''}${fmtGold(pair.goldDiff)}${lead === 'red' ? ' ▸' : ''}` : '='}</span>
              </div>
              <Cell row={pair.red} side="red" view={view} dense={dense} />
            </div>
          );
        })}
      </div>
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

/** Últimos objetivos, del más reciente al más antiguo. */
export function ObjectiveFeed({ live }: { live: LiveGame }) {
  if (!live.feed.length) return <p className="muted">Todavía no ha caído ningún objetivo.</p>;
  return (
    <ul className="lb-feed">
      {live.feed
        .slice()
        .reverse()
        .map((e, i) => (
          <li key={`${e.t}-${i}`}>
            <span className="lb-feed-t">{clock(e.t)}</span>
            <i className={e.team === 200 ? 'red' : 'blue'} aria-hidden="true" />
            <span>
              El lado {e.team === 200 ? 'rojo' : 'azul'} {FEED_LABEL[e.kind]}
            </span>
          </li>
        ))}
    </ul>
  );
}

/** Mini marcador del overlay: una sola línea que no tapa el juego. */
export function LiveBar({ view, showGold, showObjectives }: { view: LiveView; showGold: boolean; showObjectives: boolean }) {
  const { live } = view;
  const { diff } = goldLead(live.teams.blue.gold, live.teams.red.gold);
  return (
    <div className="ov-bar">
      <span className="ov-clock">{clock(live.gameTime)}</span>
      {showObjectives && <Objectives team={live.teams.blue} dense />}
      <span className="ov-score">
        <b className="blue">{live.teams.blue.kills}</b>
        <i>–</i>
        <b className="red">{live.teams.red.kills}</b>
      </span>
      {showObjectives && <Objectives team={live.teams.red} dense />}
      {showGold && (
        <span className="ov-gold" title="Diferencia de oro en objetos">
          <i className={Math.abs(diff) < 100 ? undefined : diff > 0 ? 'blue' : 'red'} aria-hidden="true" />
          {Math.abs(diff) < 100 ? 'Oro igualado' : `+${fmtGold(diff)} ${diff > 0 ? 'azul' : 'rojo'}`}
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

/** Panel pre-partida de selección de campeones con vetos y scouting del grupo. */
export function ChampSelectBoard({ cs, dense }: { cs: ChampSelectState; dense?: boolean }) {
  const app = useApp();
  const { data: champs } = useChampions();
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const version = champs?.version ?? null;
  const rows = Math.max(cs.myTeam.length, cs.theirTeam.length);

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
    </section>
  );
}
