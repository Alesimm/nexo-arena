import { PHASE_LABEL, useBridge } from '../bridge/client';
import { classifyMatchWorth } from '../core/live';
import { useApp } from '../store/store';
import { Btn, cx, navigate } from './kit';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Estado del cliente de LoL en este PC. No se muestra si el puente no está disponible o el cliente está cerrado. */
export function LiveBanner({ action }: { action?: boolean }) {
  const bridge = useBridge();
  const app = useApp();
  if (!bridge) return null;
  const { lcu, live, champSelect, result } = bridge;
  const fresh = result && Date.now() - result.at < 6 * 3600_000 && !app.games.some((g) => g.externalId && g.externalId === result.gameId);
  const resultClass = fresh ? classifyMatchWorth(result, app.players) : null;

  if (!live && champSelect) {
    return (
      <div className="live-banner on">
        <span className="pulse" aria-hidden="true" />
        <div>
          <strong>Selección de campeones en curso{champSelect.queueName ? ` · ${champSelect.queueName}` : ''}</strong>
          <span>
            {champSelect.timeLeftSec}s restantes · Recomendaciones de pick según tu línea, modo y cuenta listas.
          </span>
        </div>
        {action && (
          <Btn kind="primary" small onClick={() => navigate('vivo')}>
            Ver picks recomendados
          </Btn>
        )}
      </div>
    );
  }

  if (live) {
    const liveClass = bridge.demo
      ? null
      : classifyMatchWorth(
          { isCustom: lcu.isCustom, queueId: lcu.queueId, queueName: lcu.queueName, players: live.players },
          app.players,
        );
    const myTeam = live.players.find((p) => live.me && p.riotId === live.me)?.team === 200 ? 200 : 100;
    const enemyTeam = myTeam === 200 ? 100 : 200;
    const kills = (team: number) => live.players.filter((p) => p.team === team).reduce((s, p) => s + (p.k ?? 0), 0);
    return (
      <div className="live-banner on">
        <span className="pulse" aria-hidden="true" />
        <div>
          <div className="row gap-s center-y wrap">
            <strong>{bridge.demo ? 'Partida simulada' : liveClass?.label ?? (lcu.isCustom ? 'Partida privada' : 'Partida pública')}</strong>
            {liveClass && (
              <span className={cx('scout-tag', liveClass.visibility === 'private' ? 'good' : 'info')}>
                {liveClass.visibility === 'private' ? 'Privada' : 'Pública'}
              </span>
            )}
          </div>
          <span>
            Minuto {clock(live.gameTime)} · {live.players.length} jugadores
          </span>
        </div>
        <span className="live-score">
          <b className="blue">{kills(myTeam)}</b>
          <i>asesinatos</i>
          <b className="red">{kills(enemyTeam)}</b>
        </span>
        {action && (
          <Btn kind="primary" small onClick={() => navigate('vivo')}>
            Ver en vivo
          </Btn>
        )}
      </div>
    );
  }
  if (fresh && resultClass?.worthRecording) {
    return (
      <div className="live-banner done">
        <div>
          <strong>Partida privada terminada: ganó el lado {result.winnerTeam === 100 ? 'azul' : 'rojo'}</strong>
          <span>
            {result.durationSec ? `${Math.round(result.durationSec / 60)} min · ` : ''}
            {resultClass.label}. Lista para registrar en tu grupo.
          </span>
        </div>
        {action && (
          <Btn kind="primary" small onClick={() => navigate('partida')}>
            Ir a registrarla
          </Btn>
        )}
      </div>
    );
  }
  if (!lcu.connected) return null;
  return (
    <div className="live-banner">
      <span className="dot ok" aria-hidden="true" />
      <div>
        <strong>Cliente de LoL conectado{lcu.me ? ` · ${lcu.me}` : ''}</strong>
        <span>{PHASE_LABEL[lcu.phase] ?? lcu.phase}. Al empezar una partida se detectará sola.</span>
      </div>
    </div>
  );
}
