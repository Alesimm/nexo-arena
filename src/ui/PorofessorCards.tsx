import { detectPremades, recentTags } from '../core/playerTags';
import { useState } from 'react';
import type { RiotAccountScout } from '../bridge/client';
import { csPerMin, fmtGold, killShare, LANE_ROLE } from '../core/live';
import { ROLE_LABEL } from '../core/types';
import { img, type Champ } from '../data/ddragon';
import { playerName } from './bits';
import { cx, plural, RoleIcon } from './kit';
import type { LiveRow, LiveView } from './live';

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
    tags.push({ label: `Main ${Math.round(cs.winRate * 100)}%`, tone: 'good', title: `${cs.win}V ${cs.lose}D con ${champName}` });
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

function DonutRing({ pctVal, text, sub, label, tone }: { pctVal: number; text: string; sub: string; label: string; tone: 'good' | 'mid' | 'bad' | 'muted' }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pctVal));
  const off = c - (c * clamped) / 100;
  return (
    <div className="pf-ring-col">
      <div className={cx('pf-ring', tone)}>
        <svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true">
          <circle cx="22" cy="22" r={r} fill="none" stroke="rgba(255,255,255,.1)" strokeWidth="3.2" />
          <circle cx="22" cy="22" r={r} fill="none" stroke="currentColor" strokeWidth="3.2" strokeDasharray={c} strokeDashoffset={off} strokeLinecap="round" transform="rotate(-90 22 22)" />
        </svg>
        <span className="pf-ring-val">{text}</span>
      </div>
      <strong className="pf-ring-lbl">{label}</strong>
      <small className="pf-ring-sub">{sub}</small>
    </div>
  );
}

/**
 * Cuadrícula interactiva 5v5 estilo Porofessor:
 * - Fila superior: Lado Azul (Izquierda del mapa) · Fila inferior: Lado Rojo (Derecha del mapa).
 * - Cada tarjeta muestra icono, Nombre#TAG, nivel, campeón + hechizos + KDA, escudo real de rango,
 *   3 anillos de métricas (WR campeón, rol, SoloQ/CS) y etiquetas conductuales limpias sin solapamiento.
 * - Al hacer clic en cualquier jugador despliega sus objetos y estadísticas en vivo.
 */
export function PorofessorCards({
  view,
  scouts,
  compact = false,
  onSelectOpponent,
}: {
  view: LiveView;
  scouts?: Record<string, RiotAccountScout>;
  compact?: boolean;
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
    const wrTone = (v: number | null): 'good' | 'mid' | 'bad' | 'muted' => (v == null ? 'muted' : v >= 54 ? 'good' : v >= 48 ? 'mid' : 'bad');

    const tags = buildPorofessorTags(row, scout, view.live.gameTime, teamKills);
    const showLiveCsRing = view.live.gameTime >= 150 && rate != null;
    const csRingPct = rate != null ? Math.min(100, Math.round((rate / 8.5) * 100)) : 0;
    const csRingTone: 'good' | 'mid' | 'bad' | 'muted' = rate == null ? 'muted' : rate >= 7 ? 'good' : rate >= 5.2 ? 'mid' : 'bad';

    return (
      <article
        key={key}
        className={cx('pf-card', side, row.isMe && 'me', row.p.dead && 'dead', isOpen && 'open')}
        onClick={() => setExpanded(isOpen ? null : key)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setExpanded(isOpen ? null : key))}
      >
        {/* Cabecera: icono de invocador + Nombre#TAG + nivel */}
        <header className="pf-head">
          <span className="pf-icon">
            {scout?.profileImageUrl ? (
              <img src={scout.profileImageUrl} width={30} height={30} alt="" loading="lazy" />
            ) : row.champ && view.version ? (
              <img src={img.square(view.version, row.champ.id)} width={30} height={30} alt="" />
            ) : (
              <i />
            )}
          </span>
          <div className="pf-ident">
            <strong title={row.p.riotId || lolName}>
              <span className="pf-nick">{lolName}</span>
              {rawTag && <em className="pf-tag">#{rawTag}</em>}
              {row.isMe && <b className="pf-me">TÚ</b>}
            </strong>
            <small>
              {scout?.level != null ? `Nivel ${scout.level}` : `Nv. ${row.p.level ?? 1}`}
              {showAlias && <span className="pf-alias"> · {groupAlias}</span>}
            </small>
          </div>
        </header>

        {/* Bloque central dividido: Campeón/KDA a la izquierda · Rango real a la derecha */}
        <div className="pf-mid">
          <div className="pf-mid-col">
            <div className="pf-champ-box">
              {row.p.spells && row.p.spells.length > 0 && view.version && (
                <div className="pf-spells">
                  {row.p.spells.slice(0, 2).map((sp, i) => (
                    <img key={`${sp}-${i}`} src={img.spell(view.version!, sp)} width={15} height={15} alt="" />
                  ))}
                </div>
              )}
              <span className="pf-champ-img">
                {row.champ && view.version ? <img src={img.square(view.version, row.champ.id)} width={34} height={34} alt={row.champ.name} title={row.champ.name} /> : <i />}
                {row.p.level != null && <b>{row.p.level}</b>}
              </span>
            </div>
            <div className="pf-kda" title="KDA en esta partida">
              <span className="k">{row.p.k ?? 0}</span>
              <i>/</i>
              <span className="d">{row.p.d ?? 0}</span>
              <i>/</i>
              <span className="a">{row.p.a ?? 0}</span>
            </div>
            {cs && (
              <span className="pf-kda-season" title="KDA medio de temporada con este campeón">
                Media {cs.avgK.toFixed(1)}/{cs.avgD.toFixed(1)}/{cs.avgA.toFixed(1)}
              </span>
            )}
            <small className="pf-sub">
              {cs ? `${Math.round(cs.winRate * 100)}% (${cs.play}P)` : `${row.p.cs ?? 0} CS${rate != null ? ` · ${rate.toFixed(1)}/m` : ''}`}
            </small>
          </div>

          <div className="pf-mid-col rank">
            <img className="pf-crest" src={img.rankCrest(q?.tier)} width={28} height={28} alt={tierName} />
            <div className="pf-rank-txt">
              <strong>{tierName}</strong>
              {lpText && <span>{lpText}</span>}
            </div>
            <small className="pf-sub">{qWr != null ? `${qWr}% (${q!.wins}V–${q!.losses}D)` : 'Sin clasificatorias'}</small>
          </div>
        </div>

        {/* 3 anillos estilo Porofessor: WR campeón · Rol · SoloQ / CS */}
        <div className="pf-rings">
          <DonutRing
            pctVal={champWr ?? 0}
            text={champWr != null ? `${champWr}%` : '—'}
            label={row.champ?.name ?? 'Campeón'}
            sub={champGames > 0 ? `${champGames} partidas` : 'Sin datos'}
            tone={wrTone(champWr)}
          />
          <div className="pf-ring-col">
            <div className="pf-ring role">
              <RoleIcon role={roleKey ?? 'MID'} size={18} />
            </div>
            <strong className="pf-ring-lbl">Rol</strong>
            <small className="pf-ring-sub">{roleText}</small>
          </div>
          {showLiveCsRing ? (
            <DonutRing
              pctVal={csRingPct}
              text={rate!.toFixed(1)}
              label="CS / min"
              sub={`${row.p.cs ?? 0} totales`}
              tone={csRingTone}
            />
          ) : (
            <DonutRing
              pctVal={qWr ?? 0}
              text={qWr != null ? `${qWr}%` : '—'}
              label={scout?.solo ? 'SoloQ' : scout?.flex ? 'Flexible' : 'Temporada'}
              sub={qGames > 0 ? `${qGames} partidas` : 'Sin rango'}
              tone={wrTone(qWr)}
            />
          )}
        </div>

        {/* Etiquetas limpias sin solapamiento */}
        {(tags.length > 0 || premades[row.p.riotId.toLowerCase()]) && (
          <div className="pf-tags">
            {premades[row.p.riotId.toLowerCase()] && (
              <span className="pf-pill premade" title="Comparten varias partidas recientes en el mismo historial">
                Grupo {premades[row.p.riotId.toLowerCase()]}
              </span>
            )}
            {tags.map((t) => (
              <span key={t.label} className={cx('pf-pill', t.tone)} title={t.title}>
                {t.label}
              </span>
            ))}
          </div>
        )}

        {/* Detalle interactivo al hacer clic: KDA actual, oro y objetos en vivo */}
        {isOpen && (
          <div className="pf-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="pf-drawer-stats">
              <span>
                En vivo: <strong>{row.p.k ?? 0}/{row.p.d ?? 0}/{row.p.a ?? 0}</strong>
              </span>
              <span>
                Oro: <strong>{fmtGold(row.p.itemGold ?? 0)}</strong>
              </span>
            </div>
            {row.p.items && row.p.items.length > 0 && view.version && (
              <div className="pf-drawer-items">
                {row.p.items.slice(0, 6).map((it, idx) => (
                  <img key={`${it.id}-${idx}`} src={img.item(view.version!, it.id)} width={22} height={22} alt="" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
                ))}
              </div>
            )}
            {onSelectOpponent && row.champ && !row.isMe && (
              <button type="button" className="pf-drawer-btn" onClick={() => onSelectOpponent(row.champ!)}>
                Ver build contra {row.champ.name} →
              </button>
            )}
          </div>
        )}
      </article>
    );
  };

  const renderTeam = (rows: LiveRow[], side: 'blue' | 'red') => {
    const isMine = hasMe && ((side === 'blue' && view.mySide === 'left') || (side === 'red' && view.mySide === 'right'));
    const totals = side === 'blue' ? view.mapLeft : view.mapRight;
    const dmg = dmgSplit(rows);
    return (
      <div className="pf-team-block">
        <div className={cx('pf-team-head', side)}>
          <div className="row gap-s center-y">
            <strong>{side === 'blue' ? 'Lado Azul · Izquierda' : 'Lado Rojo · Derecha'}</strong>
            {isMine && <span className="pf-me">TU EQUIPO</span>}
          </div>
          <div className="row gap center-y">
            <span className="muted" style={{ fontSize: 11.5 }}>
              {plural(totals.kills, 'asesinato')} · {plural(totals.towers, 'torre')} · {plural(totals.dragons.length, 'dragón', 'dragones')}
            </span>
            <span className="pf-dmg-chip" title="Balance aproximado de daño físico vs mágico">
              <b className="ad">AD {dmg.ad}%</b>
              <span className="pf-dmg-bar" aria-hidden="true">
                <i className="ad" style={{ width: `${dmg.ad}%` }} />
                <i className="ap" style={{ width: `${dmg.ap}%` }} />
              </span>
              <b className="ap">{dmg.ap}% AP</b>
            </span>
          </div>
        </div>
        <div className={cx('pf-grid', compact && 'compact')}>{rows.map((r) => renderCard(r, side, totals.kills))}</div>
      </div>
    );
  };

  return (
    <section className="pf-wrap">
      {renderTeam(leftRows, 'blue')}
      {renderTeam(rightRows, 'red')}
    </section>
  );
}
