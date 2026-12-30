import { detectPremades, recentTags } from '../core/playerTags';
import { useState } from 'react';
import type { RiotAccountScout } from '../bridge/client';
import { csPerMin, fmtGold, killShare, LANE_ROLE } from '../core/live';
import { TIER_ES } from '../core/ranks';
import { ROLE_LABEL } from '../core/types';
import { img, type Champ } from '../data/ddragon';
import { playerName } from './bits';
import { cx, plural, RoleIcon } from './kit';
import type { LiveRow, LiveView } from './live';

interface PfTag {
  label: string;
  tone: 'good' | 'info' | 'warn' | 'bad';
  title: string;
}

function buildPorofessorTags(row: LiveRow, scout: RiotAccountScout | undefined, gameTime: number, teamKills: number): PfTag[] {
  const tags: PfTag[] = [];
  const cs = scout?.champStats;
  const solo = scout?.solo ?? scout?.flex;
  const liveRate = csPerMin(row.p.cs, gameTime);
  const kp = killShare(row.p.k, row.p.a, teamKills);
  const champName = row.champ?.name ?? row.p.championName ?? '';

  if (cs && cs.play >= 15 && (scout?.totalSeasonGames ?? 0) > 0 && cs.play / (scout?.totalSeasonGames ?? 1) >= 0.45) {
    tags.push({ label: `OTP ${champName}`, tone: 'good', title: `${cs.play} partidas con ${champName} esta temporada` });
  } else if (cs && cs.play >= 8 && cs.winRate >= 0.56) {
    tags.push({ label: 'Main', tone: 'good', title: `${cs.win}V ${cs.lose}D con ${champName}` });
  } else if (cs && cs.play >= 8 && cs.winRate <= 0.42) {
    tags.push({ label: `${Math.round(cs.winRate * 100)}% ${champName}`, tone: 'bad', title: `${cs.win}V ${cs.lose}D con ${champName}` });
  } else if (!cs && (scout?.totalSeasonGames ?? 0) >= 12) {
    tags.push({ label: 'Poco jugado', tone: 'warn', title: `No figura entre sus campeones más jugados esta temporada` });
  }

  if (solo?.hotStreak) {
    tags.push({ label: 'En racha', tone: 'good', title: 'Viene con racha activa de victorias en clasificatoria' });
  }
  if ((cs && cs.avgCs >= 195) || (liveRate != null && liveRate >= 7.2)) {
    tags.push({ label: 'Buen farmeo', tone: 'good', title: liveRate != null ? `${liveRate.toFixed(1)} CS/min en partida` : `${cs?.avgCs} CS promedio` });
  }
  if (cs && cs.play >= 5 && (cs.avgK + cs.avgA) / Math.max(1, cs.avgD) >= 3.5) {
    tags.push({ label: 'Gran KDA', tone: 'good', title: `Promedio ${cs.avgK}/${cs.avgD}/${cs.avgA}` });
  }
  if (kp != null && kp >= 0.65 && teamKills >= 5) {
    tags.push({ label: `Participa ${Math.round(kp * 100)}%`, tone: 'good', title: 'Alta participación en los asesinatos del equipo' });
  }
  if ((row.p.k ?? 0) >= 5 && (row.p.d ?? 0) <= 2) {
    tags.push({ label: 'Carry', tone: 'good', title: `Dominando con ${row.p.k}/${row.p.d}/${row.p.a}` });
  }
  if ((row.p.wards ?? 0) >= 14) {
    tags.push({ label: 'Buena visión', tone: 'info', title: `${Math.round(row.p.wards ?? 0)} puntos de visión` });
  }
  if (scout?.champMastery && scout.champMastery.level >= 7) {
    tags.push({ label: `M${scout.champMastery.level}`, tone: 'info', title: `${scout.champMastery.points.toLocaleString('es')} puntos de maestría` });
  }
  if ((cs && cs.avgD >= 7.2) || (row.p.d ?? 0) >= 6) {
    tags.push({ label: 'Vulnerable', tone: 'bad', title: 'Suele morir con frecuencia; oportunidad de emboscada' });
  }

  // El historial real del cliente tiene prioridad sobre las heurísticas en vivo.
  const history = recentTags(scout?.recent, row.champ?.key);
  const alreadyMain = tags.some((t) => t.label.startsWith('OTP') || t.label.startsWith('Main'));
  tags.unshift(...history.filter((h) => !(alreadyMain && h.label === 'Especialista') && !tags.some((t) => t.label === h.label)));

  for (const t of row.tags) {
    if (tags.length >= 4) break;
    if (!tags.some((x) => x.label === t.label)) tags.push({ label: t.label, tone: t.tone, title: t.title });
  }

  return tags.slice(0, 4);
}

/**
 * Los diez jugadores en dos tablas (lado azul arriba, rojo abajo): línea, campeón, rango,
 * temporada, resultados con el campeón y cómo va en la partida. Un clic abre objetos y oro.
 */
export function PorofessorCards({
  view,
  scouts,
  onSelectOpponent,
}: {
  view: LiveView;
  scouts?: Record<string, RiotAccountScout>;
  onSelectOpponent?: (champ: Champ) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const leftRows = view.mapPairs.map((p) => p.blue).filter((r): r is LiveRow => Boolean(r));
  const rightRows = view.mapPairs.map((p) => p.red).filter((r): r is LiveRow => Boolean(r));
  const hasMe = Boolean(view.me);

  const dmgSplit = (rows: LiveRow[]) => {
    let ad = 0;
    let ap = 0;
    for (const r of rows) {
      if (!r.champ) continue;
      ad += r.champ.info.attack;
      ap += r.champ.info.magic;
    }
    const tot = ad + ap || 1;
    const adP = Math.round((ad / tot) * 100);
    return { ad: adP, ap: 100 - adP };
  };

  // Cada equipo se evalúa por separado; los grupos del lado rojo siguen la numeración del azul.
  const teamGroups = (rows: LiveRow[]) =>
    detectPremades(rows.filter((r) => r.p.riotId).map((r) => ({ riotId: r.p.riotId, recent: scouts?.[r.p.riotId.toLowerCase()]?.recent })));
  const premades = teamGroups(leftRows);
  const offset = Math.max(0, ...Object.values(premades));
  for (const [key, group] of Object.entries(teamGroups(rightRows))) premades[key] = group + offset;

  const renderCard = (row: LiveRow, side: 'blue' | 'red', teamKills: number) => {
    const key = `${side}-${row.p.riotId || row.champ?.id || ''}`;
    const isOpen = expanded === key;
    const scout = row.p.riotId ? scouts?.[row.p.riotId.toLowerCase()] : undefined;
    const q = scout?.solo ?? scout?.flex;
    const cs = scout?.champStats;
    const [rawName, rawTag] = (row.p.riotId || '').split('#');
    const lolName = rawName || (row.player ? playerName(row.player) : 'Jugador');
    const groupAlias = row.player ? playerName(row.player) : null;
    const showAlias = Boolean(groupAlias && groupAlias.toLowerCase() !== lolName.toLowerCase());
    const roleKey = row.p.position ? (LANE_ROLE[row.p.position] ?? row.p.position) : null;
    const roleText = roleKey ? (ROLE_LABEL[roleKey] ?? roleKey) : 'Libre';
    const rate = csPerMin(row.p.cs, view.live.gameTime);

    const apex = q && ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(q.tier);
    const tierName = q ? `${TIER_ES[q.tier] ?? q.tier}${apex ? '' : ` ${q.rank}`}` : 'Sin rango';
    const lpText = q ? `${q.lp} PL` : '';
    const qGames = q ? q.wins + q.losses : 0;
    const qWr = qGames > 0 ? Math.round((q!.wins / qGames) * 100) : null;

    const champWr = cs && cs.play > 0 ? Math.round(cs.winRate * 100) : row.record ? Math.round((row.record.wins / row.record.games) * 100) : null;
    const champGames = cs ? cs.play : (row.record?.games ?? 0);
    const tone = (v: number | null) => (v == null ? 'none' : v >= 54 ? 'good' : v < 47 ? 'bad' : '');
    const tags = buildPorofessorTags(row, scout, view.live.gameTime, teamKills);
    const group = premades[row.p.riotId.toLowerCase()];

    return (
      <div key={key} className={cx('pt-item', row.isMe && 'me', row.p.dead && 'dead')}>
        <button type="button" className="pt-row" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : key)}>
          <span className="pt-role" title={roleText}>
            {roleKey && <RoleIcon role={roleKey} size={16} />}
          </span>
          <span className="pt-champ">
            {row.champ && view.version ? <img src={img.square(view.version, row.champ.id)} width={38} height={38} alt={row.champ.name} title={row.champ.name} /> : <i />}
            {row.p.level != null && <b>{row.p.level}</b>}
          </span>
          <span className="pt-spells">
            {view.version && (row.p.spells ?? []).slice(0, 2).map((sp, i) => <img key={`${sp}-${i}`} src={img.spell(view.version!, sp)} width={18} height={18} alt="" />)}
          </span>
          <span className="pt-name">
            <strong title={row.p.riotId || lolName}>
              {lolName}
              {row.isMe && <em>Tú</em>}
              {group && <em className="group" title="Comparten varias partidas recientes en el mismo historial">Grupo {group}</em>}
            </strong>
            <small>
              {row.champ?.name ?? (rawTag ? `#${rawTag}` : '')}
              {showAlias && ` · ${groupAlias}`}
            </small>
          </span>
          <span className="pt-rank">
            <img className="pf-crest" src={img.rankCrest(q?.tier)} width={30} height={30} alt={tierName} />
            <span>
              <strong>{tierName}</strong>
              {q && <small>{lpText} · {plural(qGames, 'partida')}</small>}
            </span>
          </span>
          <span className={cx('pt-num wide', tone(qWr))}>
            <strong>{qWr != null ? `${qWr} %` : '—'}</strong>
          </span>
          <span className={cx('pt-num', tone(champWr))} title={cs ? `Media ${cs.avgK.toFixed(1)}/${cs.avgD.toFixed(1)}/${cs.avgA.toFixed(1)}` : undefined}>
            <strong>{champWr != null ? `${champWr} %` : '—'}</strong>
            <small>{champGames > 0 ? plural(champGames, 'partida') : ''}</small>
          </span>
          <span className="pt-num">
            <strong>
              {row.p.k ?? 0}/{row.p.d ?? 0}/{row.p.a ?? 0}
            </strong>
          </span>
          <span className="pt-num">
            <strong>{rate != null ? rate.toFixed(1) : '—'}</strong>
            <small>{row.p.cs ?? 0} CS</small>
          </span>
          <span className="pt-tags">
            {tags.slice(0, 3).map((t) => (
              <span key={t.label} className={t.tone} title={t.title}>
                {t.label}
              </span>
            ))}
          </span>
        </button>
        {isOpen && (
          <div className="pt-more">
            <span className="muted">
              Oro en objetos <strong>{fmtGold(row.p.itemGold ?? 0)}</strong>
            </span>
            {view.version && (row.p.items ?? []).slice(0, 7).map((it, i) => <img key={`${it.id}-${i}`} src={img.item(view.version!, it.id)} width={26} height={26} alt="" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />)}
            {scout?.champMastery && (
              <span className="muted">
                Maestría {scout.champMastery.level} · {scout.champMastery.points.toLocaleString('es')} puntos
              </span>
            )}
            {onSelectOpponent && row.champ && !row.isMe && (
              <button type="button" className="btn sm" onClick={() => onSelectOpponent(row.champ!)}>
                Ver build contra {row.champ.name}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderTeam = (rows: LiveRow[], side: 'blue' | 'red') => {
    const isMine = hasMe && ((side === 'blue' && view.mySide === 'left') || (side === 'red' && view.mySide === 'right'));
    const totals = side === 'blue' ? view.mapLeft : view.mapRight;
    const dmg = dmgSplit(rows);
    return (
      <section className={cx('pt', side)}>
        <header className="pt-head">
          <span className="pt-team">
            <strong>{isMine ? 'Tu equipo' : hasMe ? 'Rivales' : side === 'blue' ? 'Equipo azul' : 'Equipo rojo'}</strong>
            <small title="Reparto aproximado del daño según los campeones">
              {plural(totals.kills, 'asesinato')} · daño {dmg.ad} % físico
            </small>
          </span>
          <span className="pt-rank">Rango</span>
          <span className="pt-num wide">Temporada</span>
          <span className="pt-num">Campeón</span>
          <span className="pt-num">KDA</span>
          <span className="pt-num">CS/min</span>
          <span className="pt-tags" />
        </header>
        {rows.map((r) => renderCard(r, side, totals.kills))}
      </section>
    );
  };

  return (
    <div className="pt-wrap">
      {renderTeam(leftRows, 'blue')}
      {renderTeam(rightRows, 'red')}
    </div>
  );
}
