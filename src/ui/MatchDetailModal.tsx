import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchLcuMatchDetail, type LcuMatchDetail, type LcuMatchItem } from '../bridge/client';
import { copyMatchSummaryPng, downloadMatchSummaryPng } from '../core/matchExport';
import { img, type ChampData } from '../data/ddragon';
import { SPELL_BY_KEY } from '../data/meta';
import { Btn, cx, plural, Segmented } from './kit';

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function MatchDetailModal({
  match,
  queueLabel,
  champs,
  onClose,
  loadDetail,
  focusLabel = 'Tú',
  onSelectPlayer,
}: {
  match: LcuMatchItem;
  queueLabel: string;
  champs: ChampData | null;
  onClose: () => void;
  loadDetail?: () => Promise<LcuMatchDetail>;
  focusLabel?: string;
  onSelectPlayer?: (riotId: string) => void;
}) {
  const [detail, setDetail] = useState<LcuMatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'scoreboard' | 'econ'>('scoreboard');
  const [exporting, setExporting] = useState<'copy' | 'save' | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const version = champs?.version ?? null;
  const loadRef = useRef(loadDetail);
  loadRef.current = loadDetail;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const fetcher = loadRef.current ?? (() => fetchLcuMatchDetail(match.id));
    fetcher()
      .then((d) => alive && setDetail(d))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [match.id]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const maxDmg = detail ? Math.max(1, ...detail.players.map((p) => p.damage)) : 1;
  const maxTaken = detail ? Math.max(1, ...detail.players.map((p) => p.damageTaken)) : 1;
  const maxHeal = detail ? Math.max(1, ...detail.players.map((p) => p.heal)) : 1;
  const maxGold = detail ? Math.max(1, ...detail.players.map((p) => p.gold)) : 1;
  const mins = Math.max(1, (detail?.durationSec || match.durationSec) / 60);

  const renderTeam = (teamId: 100 | 200) => {
    if (!detail) return null;
    const isBlue = teamId === 100;
    const t = isBlue ? detail.teams.blue : detail.teams.red;
    const rows = detail.players.filter((p) => p.teamId === teamId);
    return (
      <section className="mdet-team">
        <header className={cx('mdet-team-head', isBlue ? 'blue' : 'red')}>
          <div className="row gap-s center-y">
            <strong>{isBlue ? 'Equipo azul' : 'Equipo rojo'}</strong>
            <span className={cx('scout-tag', t.win ? 'good' : 'warn')}>{t.win ? 'Victoria' : 'Derrota'}</span>
          </div>
          <div className="row gap wrap center-y muted" style={{ fontSize: 12 }}>
            <span>
              <strong style={{ color: 'var(--text)' }}>{t.kills}</strong> / {t.deaths} / {t.assists}
            </span>
            <span>{(t.gold / 1000).toFixed(1)}k oro</span>
            <span>{plural(t.towers, 'torre')}</span>
            {t.dragons > 0 && <span>{plural(t.dragons, 'dragón', 'dragones')}</span>}
            {t.barons > 0 && <span>{plural(t.barons, 'barón', 'barones')}</span>}
            {t.heralds > 0 && <span>{plural(t.heralds, 'heraldo')}</span>}
          </div>
        </header>

        {tab === 'scoreboard' ? (
          <>
            <div className="mdet-row head">
              <span>Jugador</span>
              <span>KDA</span>
              <span>Daño</span>
              <span>CS / m</span>
              <span>Visión</span>
              <span>Objetos</span>
            </div>
            {rows.map((p) => {
              const ch = champs?.byKey[p.championKey];
              const kda = (p.k + p.a) / Math.max(1, p.d);
              const dmgPct = Math.max(4, Math.round((p.damage / maxDmg) * 100));
              const spells = p.spells.map((id) => SPELL_BY_KEY[id]).filter(Boolean);
              return (
                <div key={p.participantId} className={cx('mdet-row', p.isMe && 'me')}>
                  <div className="row gap-s center-y" style={{ minWidth: 0 }}>
                    {ch && version ? (
                      <img src={img.square(version, ch.id)} width={34} height={34} alt={ch.name} style={{ borderRadius: 7, flex: 'none' }} />
                    ) : (
                      <span style={{ width: 34, height: 34, borderRadius: 7, background: 'var(--surface-3)', flex: 'none' }} />
                    )}
                    {spells.length > 0 && version && (
                      <div className="bp-spells">
                        {spells.slice(0, 2).map((sp) => (
                          <img key={sp.id} src={img.spell(version, sp.id)} width={16} height={16} alt={sp.name} title={sp.name} />
                        ))}
                      </div>
                    )}
                    <div style={{ minWidth: 0 }}>
                      {onSelectPlayer && p.riotId && p.riotId.includes('#') ? (
                        <button
                          type="button"
                          className="mdet-player-link"
                          title={`Ver perfil de ${p.riotId} en Tracker`}
                          onClick={() => onSelectPlayer(p.riotId)}
                        >
                          {p.riotId} {p.isMe && <em className="tag" style={{ fontSize: 10, padding: '1px 5px' }}>{focusLabel}</em>}
                        </button>
                      ) : (
                        <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {p.riotId} {p.isMe && <em className="tag" style={{ fontSize: 10, padding: '1px 5px' }}>{focusLabel}</em>}
                        </strong>
                      )}
                      <small className="muted">
                        {ch?.name ?? p.championKey} · Nv. {p.level}
                      </small>
                    </div>
                  </div>
                  <div>
                    <strong className={kda >= 3 ? 'v-win' : undefined}>
                      {p.k}/{p.d}/{p.a}
                    </strong>
                    <small className="muted" style={{ display: 'block' }}>
                      {kda.toFixed(1)} KDA
                    </small>
                  </div>
                  <div>
                    <span>{p.damage.toLocaleString('es')}</span>
                    <div className={cx('mdet-dmg-bar', !isBlue && 'red')}>
                      <i style={{ width: `${dmgPct}%` }} />
                    </div>
                  </div>
                  <div>
                    <strong>{p.cs}</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      {(p.cs / mins).toFixed(1)}/m
                    </small>
                  </div>
                  <div>
                    <strong>{p.vision}</strong>
                    <small className="muted" style={{ display: 'block' }}>
                      {p.controlWards != null ? `${p.wardsPlaced} w · ${p.controlWards} ctrl` : `${p.wardsPlaced}/${p.wardsKilled} w`}
                    </small>
                  </div>
                  <div className="mdet-items">
                    {p.items.map((id, i) =>
                      id && version ? (
                        <img key={`${id}-${i}`} src={img.item(version, id)} width={22} height={22} alt="" loading="lazy" />
                      ) : (
                        <i key={`e-${i}`} />
                      ),
                    )}
                    {p.trinket > 0 && version && (
                      <img src={img.item(version, p.trinket)} width={20} height={20} alt="" style={{ borderRadius: '50%' }} loading="lazy" />
                    )}
                  </div>
                </div>
              );
            })}
          </>
        ) : (
          <>
            <div className="mdet-row econ head">
              <span>Jugador</span>
              <span>Daño infligido</span>
              <span>Daño recibido</span>
              <span>Curación</span>
              <span>Oro ganado</span>
            </div>
            {rows.map((p) => {
              const ch = champs?.byKey[p.championKey];
              return (
                <div key={p.participantId} className={cx('mdet-row econ', p.isMe && 'me')}>
                  <div className="row gap-s center-y" style={{ minWidth: 0 }}>
                    {ch && version && <img src={img.square(version, ch.id)} width={28} height={28} alt={ch.name} style={{ borderRadius: 6, flex: 'none' }} />}
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.riotId}</strong>
                      <small className="muted">{ch?.name ?? p.championKey}</small>
                    </div>
                  </div>
                  <div>
                    <span>{p.damage.toLocaleString('es')}</span>
                    <div className={cx('mdet-dmg-bar', !isBlue && 'red')}>
                      <i style={{ width: `${Math.max(4, Math.round((p.damage / maxDmg) * 100))}%` }} />
                    </div>
                  </div>
                  <div>
                    <span>{p.damageTaken.toLocaleString('es')}</span>
                    <div className="mdet-dmg-bar">
                      <i style={{ width: `${Math.max(4, Math.round((p.damageTaken / maxTaken) * 100))}%` }} />
                    </div>
                  </div>
                  <div>
                    <span>{p.heal.toLocaleString('es')}</span>
                    <div className="mdet-dmg-bar heal">
                      <i style={{ width: `${Math.max(4, Math.round((p.heal / maxHeal) * 100))}%` }} />
                    </div>
                  </div>
                  <div>
                    <span>{p.gold.toLocaleString('es')}</span>
                    <div className="mdet-dmg-bar gold">
                      <i style={{ width: `${Math.max(4, Math.round((p.gold / maxGold) * 100))}%` }} />
                    </div>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </section>
    );
  };

  const handleCopyPng = async () => {
    if (!detail || exporting) return;
    setExporting('copy');
    setExportMsg(null);
    try {
      const outcome = await copyMatchSummaryPng({ detail, match, queueLabel, champs, focusLabel });
      setExportMsg(outcome === 'copied' ? 'Copiado para Discord ✓' : 'Guardado como PNG ✓');
    } catch {
      setExportMsg('No se pudo exportar la imagen.');
    } finally {
      setExporting(null);
      window.setTimeout(() => setExportMsg(null), 3200);
    }
  };

  const handleSavePng = async () => {
    if (!detail || exporting) return;
    setExporting('save');
    setExportMsg(null);
    try {
      await downloadMatchSummaryPng({ detail, match, queueLabel, champs, focusLabel });
      setExportMsg('PNG guardado ✓');
    } catch {
      setExportMsg('No se pudo guardar el PNG.');
    } finally {
      setExporting(null);
      window.setTimeout(() => setExportMsg(null), 3200);
    }
  };

  const mySpells = (match.spells ?? []).map((id) => SPELL_BY_KEY[id]).filter(Boolean);
  const content = (
    <div className="mdet-backdrop" role="dialog" aria-modal="true" aria-label="Detalles de la partida" onClick={onClose}>
      <div className="mdet-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="mdet-head">
          <div className="row gap-s center-y wrap">
            <strong className={match.win ? 'v-win' : 'v-loss'} style={{ fontSize: 16 }}>
              {match.win ? 'Victoria' : 'Derrota'}
            </strong>
            <span className="queue-pill">{queueLabel}</span>
            <span className="muted">· {fmtDur(match.durationSec)}</span>
            <span className="muted">· {new Date(match.at).toLocaleString('es')}</span>
          </div>
          <div className="row gap-s center-y wrap">
            {detail && (
              <>
                <Segmented
                  value={tab}
                  onChange={setTab}
                  options={[
                    { value: 'scoreboard', label: 'Marcador 5v5' },
                    { value: 'econ', label: 'Daño y Economía' },
                  ]}
                />
                <Btn small disabled={Boolean(exporting)} onClick={handleCopyPng} title="Copia una tarjeta visual 1200×675 lista para pegar en Discord">
                  {exporting === 'copy' ? 'Generando…' : 'Copiar PNG'}
                </Btn>
                <Btn small kind="ghost" disabled={Boolean(exporting)} onClick={handleSavePng} title="Descarga la tarjeta resumen como archivo PNG">
                  {exporting === 'save' ? '…' : 'Guardar PNG'}
                </Btn>
              </>
            )}
            <Btn small onClick={onClose}>
              Cerrar ✕
            </Btn>
          </div>
        </header>
        {exportMsg && (
          <div className="notice ok" style={{ margin: '8px 18px 0', padding: '6px 12px', fontSize: 12 }}>
            {exportMsg}
          </div>
        )}

        <div className="mdet-body">
          {loading && (
            <div className="loading-panel compact" role="status">
              <span className="btn-spin" aria-hidden="true" />
              <span>Cargando los 10 jugadores, daño, curación, visión y objetivos de la partida…</span>
            </div>
          )}

          {!loading && error && (
            <div className="col gap">
              <div className="notice warn">{error}</div>
              <section className="bp-card">
                <div className="blitz-sec-label">Resumen guardado de tu actuación</div>
                <div className="row gap wrap center-y">
                  {mySpells.length > 0 && version && (
                    <div className="row gap-s">
                      {mySpells.slice(0, 2).map((sp) => (
                        <img key={sp.id} src={img.spell(version, sp.id)} width={26} height={26} alt={sp.name} style={{ borderRadius: 6 }} />
                      ))}
                    </div>
                  )}
                  <div className="mdet-items">
                    {match.items.slice(0, 7).map((id, i) =>
                      id && version ? (
                        <img key={`${id}-${i}`} src={img.item(version, id)} width={28} height={28} alt="" />
                      ) : (
                        <i key={`e-${i}`} style={{ width: 28, height: 28 }} />
                      ),
                    )}
                  </div>
                </div>
                <div className="bp-match-metrics">
                  <div>
                    <strong>
                      {match.k} / {match.d} / {match.a}
                    </strong>
                    <small>KDA</small>
                  </div>
                  <div>
                    <strong>{match.damage.toLocaleString('es')}</strong>
                    <small>Daño a campeones</small>
                  </div>
                  <div>
                    <strong>{Math.round(match.damage / Math.max(1, match.durationSec / 60)).toLocaleString('es')}</strong>
                    <small>Daño por minuto</small>
                  </div>
                  <div>
                    <strong>{match.gold.toLocaleString('es')}</strong>
                    <small>Oro obtenido</small>
                  </div>
                  <div>
                    <strong>
                      {match.cs} CS ({(match.cs / Math.max(1, match.durationSec / 60)).toFixed(1)}/m)
                    </strong>
                    <small>Súbditos</small>
                  </div>
                  <div>
                    <strong>{match.vision ?? 0}</strong>
                    <small>Puntuación de visión</small>
                  </div>
                </div>
              </section>
            </div>
          )}

          {!loading && detail && (
            <>
              {renderTeam(100)}
              {renderTeam(200)}
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
