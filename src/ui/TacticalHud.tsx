import { csBenchmark } from '../core/builds';
import { computeBackAdvice, computeJunglePath, computeMapTimers, computeSkillHint, fmtTimer } from '../core/timers';
import type { OverlaySettings } from '../core/types';
import type { Champ } from '../data/ddragon';
import type { LiveGame } from '../bridge/client';
import { cx } from './kit';

export function TacticalHud({
  live,
  mapId,
  role,
  champ,
  currentCs,
  currentGold,
  currentLevel,
  overlay,
}: {
  live: LiveGame;
  mapId: number;
  role?: string | null;
  champ?: Champ;
  currentCs?: number;
  currentGold?: number | null;
  currentLevel?: number | null;
  overlay: OverlaySettings;
}) {
  const dragonsTaken = live.teams.blue.dragons.length + live.teams.red.dragons.length;
  const baronsTaken = live.teams.blue.barons + live.teams.red.barons;
  const heraldsTaken = live.teams.blue.heralds + live.teams.red.heralds;

  const timers = overlay.showTimers !== false
    ? computeMapTimers({ gameTime: live.gameTime, mapId, dragonsTaken, baronsTaken, heraldsTaken })
    : [];
  const csGoal = overlay.showCsGold !== false && mapId === 11 ? csBenchmark(role, live.gameTime, currentCs) : null;
  const back = overlay.showBackAdvice !== false
    ? computeBackAdvice({ gameTime: live.gameTime, gold: currentGold, mapId, role })
    : null;
  const skill = overlay.showSkillHint !== false ? computeSkillHint(currentLevel) : null;
  const jungle = overlay.showJunglePath !== false && mapId === 11 ? computeJunglePath(champ?.tags ?? []) : null;

  return (
    <div className="ov-tac-grid">
      {timers.length > 0 && (
        <section className="ov-tac-card full">
          <div className="row between center-y">
            <span className="blitz-sec-label">{mapId === 12 ? 'Reliquia de curación (ARAM)' : 'Temporizadores públicos de objetivos'}</span>
            <small className="muted">{mapId === 12 ? 'Primera 2:00 · Respawn 1:30' : 'Referencias oficiales del mapa'}</small>
          </div>
          <div className="ov-timer-list">
            {timers.map((tm) => (
              <div key={tm.id} className={cx('ov-timer-pill', tm.status)}>
                <small>{tm.label}</small>
                <strong>{tm.remainingSec > 0 ? fmtTimer(tm.remainingSec) : tm.status === 'ready' ? 'Disponible' : 'En mapa'}</strong>
                <div className="ov-timer-bar">
                  <i style={{ width: `${Math.round(tm.progress * 100)}%` }} />
                </div>
                <small>{tm.detail}</small>
              </div>
            ))}
          </div>
        </section>
      )}

      {overlay.showCsGold !== false && (
        <section className="ov-tac-card info">
          <span className="blitz-sec-label">CS / min y Oro</span>
          <div className="row gap wrap center-y">
            <div>
              <strong style={{ fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>
                {currentGold != null ? Math.round(currentGold).toLocaleString('es') : '—'}
              </strong>
              <small className="muted" style={{ display: 'block' }}>Oro disponible</small>
            </div>
            <div>
              <strong style={{ fontSize: 18, fontVariantNumeric: 'tabular-nums' }}>
                {csGoal ? `${csGoal.current.toFixed(1)} / ${csGoal.target.toFixed(1)}` : currentCs ?? '—'}
              </strong>
              <small className="muted" style={{ display: 'block' }}>
                {csGoal ? 'CS/min vs objetivo' : 'Súbditos totales'}
              </small>
            </div>
          </div>
          {csGoal && (
            <span className={cx('scout-tag', csGoal.status === 'ahead' ? 'good' : csGoal.status === 'behind' ? 'warn' : 'info')}>
              {csGoal.diff >= 0 ? `+${csGoal.diff.toFixed(1)}/min sobre la meta` : `${csGoal.diff.toFixed(1)}/min bajo la meta`}
            </span>
          )}
        </section>
      )}

      {back && (
        <section className={cx('ov-tac-card', back.tone === 'warn' ? 'highlight' : back.tone === 'good' ? 'ok' : 'info')}>
          <span className="blitz-sec-label">{mapId === 12 ? 'Reset y compra (ARAM)' : 'Cuándo backear'}</span>
          <strong style={{ fontSize: 14 }}>{back.headline}</strong>
          <small className="muted">{back.detail}</small>
          {back.cannonInSec != null && (
            <span className="tag" style={{ width: 'fit-content' }}>
              Oleada de cañón en {fmtTimer(back.cannonInSec)}
            </span>
          )}
        </section>
      )}

      {skill && (
        <section className={cx('ov-tac-card', skill.urgentR ? 'highlight' : '')}>
          <span className="blitz-sec-label">Habilidad a mejorar</span>
          <strong style={{ fontSize: 14 }}>{skill.headline}</strong>
          <small className="muted">{skill.detail}</small>
        </section>
      )}

      {jungle && (
        <section className="ov-tac-card">
          <div className="row between center-y gap-s">
            <span className="blitz-sec-label">Ruta de jungla sugerida</span>
            <small className="muted">{jungle.title}</small>
          </div>
          <div className="ov-path-steps">
            {jungle.steps.map((step, i) => (
              <span key={step} className="row gap-s center-y">
                <span className="ov-path-step">{step}</span>
                {i < jungle.steps.length - 1 && <span className="muted">→</span>}
              </span>
            ))}
          </div>
          <small className="muted">{jungle.note}</small>
        </section>
      )}
    </div>
  );
}
