import { PHASE_LABEL, useBridge } from '../bridge/client';
import { useApp } from '../store/store';
import { Btn, navigate } from './kit';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Estado del cliente de LoL en este PC. No se muestra si el puente no está disponible o el cliente está cerrado. */
export function LiveBanner({ action }: { action?: boolean }) {
  const bridge = useBridge();
  const app = useApp();
  if (!bridge) return null;
  const { lcu, live, champSelect, result } = bridge;
  const fresh = result && Date.now() - result.at < 6 * 3600_000 && !app.games.some((g) => g.externalId && g.externalId === result.gameId);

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
    const myTeam = live.players.find((p) => live.me && p.riotId === live.me)?.team === 200 ? 200 : 100;
    const enemyTeam = myTeam === 200 ? 100 : 200;
    const kills = (team: number) => live.players.filter((p) => p.team === team).reduce((s, p) => s + (p.k ?? 0), 0);
    return (
      <div className="live-banner on">
        <span className="pulse" aria-hidden="true" />
        <div>
          <strong>{bridge.demo ? 'Partida simulada' : lcu.isCustom ? 'Partida personalizada en curso' : 'Partida en curso'}</strong>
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
  if (fresh) {
    return (
      <div className="live-banner done">
        <div>
          <strong>Partida terminada: ganó el lado {result.winnerTeam === 100 ? 'azul' : 'rojo'}</strong>
          <span>{result.durationSec ? `${Math.round(result.durationSec / 60)} min · ` : ''}Lista para registrar con sus estadísticas.</span>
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
