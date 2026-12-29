import { useState } from 'react';
import { loadLastProfile } from '../core/profileCache';
import {
  applyLastHostSnapshot,
  broadcastRoomSnapshot,
  createRoom,
  joinRoom,
  keepRoomData,
  leaveRoom,
  requestRoomSync,
  retryRoomConnection,
  setRoomAutoApply,
  setRoomSyncFlags,
  useRoom,
} from '../net/p2pRoom';
import { useApp } from '../store/store';
import { askConfirm, Btn, cx, Field, Panel, Switch } from '../ui/kit';

function defaultName(groupName: string): string {
  const saved = loadLastProfile();
  if (saved?.riotId) return saved.riotId.split('#')[0].slice(0, 24);
  return groupName ? `Cap. ${groupName}`.slice(0, 24) : 'Jugador';
}

const WHEEL_KIND_LABEL: Record<string, string> = {
  team: 'Equipos',
  role: 'Roles',
  champion: 'Campeón',
  dice: 'Dado de primera elección',
  custom: 'Ruleta personalizada',
};

export function RoomPage() {
  const app = useApp();
  const room = useRoom();
  const [name, setName] = useState(() => defaultName(app.settings.groupName));
  const [codeInput, setCodeInput] = useState('');
  const [copied, setCopied] = useState(false);

  const copyCode = () => {
    if (!room.code) return;
    navigator.clipboard
      ?.writeText(room.code)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => null);
  };

  if (room.role === 'idle') {
    return (
      <div className="col gap">
        <header className="page-head">
          <div>
            <h1>Salas en línea</h1>
            <p className="muted">Sincroniza jugadores, equipos, torneos y giros de ruleta en vivo entre varios PC.</p>
          </div>
          <span className="scout-tag good">100 % gratis · P2P WebRTC</span>
        </header>

        <div className="notice">
          <span>Conexión directa entre equipos sin cuentas, sin suscripciones ni servidores propios. Cada cambio se comparte usando un código corto de sala.</span>
        </div>

        {room.error && <div className="notice warn">{room.error}</div>}

        <div className="grid-2">
          <Panel title="Crear sala (Anfitrión)">
            <p className="muted">Genera un código único para compartir con tus amigos y decide qué datos de tu grupo enviar.</p>
            <Field label="Tu nombre visible en la sala">
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={28} placeholder="Ej. Invocador" />
            </Field>
            <div className="row gap-s wrap">
              <Btn kind="primary" onClick={() => createRoom(name)}>
                Crear sala nueva
              </Btn>
            </div>
          </Panel>

          <Panel title="Unirse a una sala">
            <p className="muted">Pega el código que te compartió el anfitrión para recibir su plantilla, torneos y sorteos en tiempo real. Tus datos se apartan y vuelven al salir.</p>
            <Field label="Tu nombre visible en la sala">
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={28} placeholder="Ej. Invitado" />
            </Field>
            <Field label="Código de sala">
              <input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="VEYRA-4F8K2M"
                maxLength={14}
                onKeyDown={(e) => e.key === 'Enter' && joinRoom(codeInput, name)}
              />
            </Field>
            <div className="row gap-s wrap">
              <Btn kind="primary" disabled={!codeInput.trim()} onClick={() => joinRoom(codeInput, name)}>
                Unirme a la sala
              </Btn>
            </div>
          </Panel>
        </div>
      </div>
    );
  }

  const isHost = room.role === 'host';
  const statusText =
    room.status === 'connected'
      ? 'Conectado'
      : room.status === 'connecting'
        ? 'Conectando…'
        : room.status === 'reconnecting'
          ? `Reconectando (${room.reconnectAttempt}/5)…`
          : 'Sin conexión';

  return (
    <div className="col gap">
      <header className="page-head">
        <div>
          <div className="row gap-s center-y wrap">
            <h1>Sala en línea</h1>
            <span className={cx('room-status', room.status)}>
              <i aria-hidden="true" />
              {statusText}
            </span>
          </div>
          <p className="muted">{isHost ? 'Eres el anfitrión de esta sala.' : `Conectado al anfitrión ${room.hostName ?? '…'}.`}</p>
        </div>
        <Btn kind="danger" small onClick={leaveRoom}>
          Salir de la sala
        </Btn>
      </header>

      {room.error && <div className="notice warn">{room.error}</div>}
      {room.notice && !room.error && <div className="notice ok">{room.notice}</div>}

      {!isHost && room.ownDataSaved && (
        <div className="notice">
          <span>Estás viendo los datos de {room.hostName ?? 'la sala'}. Los tuyos están guardados y vuelven al salir.</span>
          <Btn
            small
            onClick={() =>
              void askConfirm('Se sustituirán tus jugadores, tu partida en preparación y tus torneos por los de la sala.', {
                title: 'Quedarte con los datos de la sala',
                confirmLabel: 'Quedármelos y salir',
              }).then((ok) => ok && keepRoomData())
            }
          >
            Quedarme con estos datos
          </Btn>
        </div>
      )}

      <section className="room-code-bar">
        <div className="col gap-s">
          <small className="muted">Código para compartir</small>
          <strong className="room-code-val">{room.code}</strong>
        </div>
        <div className="row gap-s wrap">
          <Btn small onClick={copyCode}>
            {copied ? 'Copiado ✓' : 'Copiar código'}
          </Btn>
          {isHost ? (
            <Btn small kind="primary" disabled={room.status !== 'connected'} onClick={() => broadcastRoomSnapshot()}>
              Enviar estado actual ahora
            </Btn>
          ) : (
            <>
              {(room.status === 'error' || room.status === 'reconnecting') && (
                <Btn small kind="primary" onClick={retryRoomConnection}>
                  Reintentar ahora
                </Btn>
              )}
              <Btn small disabled={room.status !== 'connected'} onClick={requestRoomSync}>
                Pedir sincronización
              </Btn>
              {!room.autoApply && room.lastSnapshotAt && (
                <Btn small kind="primary" onClick={applyLastHostSnapshot}>
                  Aplicar último estado
                </Btn>
              )}
            </>
          )}
        </div>
      </section>

      <div className="grid-2">
        <Panel title={`Participantes (${room.peers.length})`}>
          {room.peers.length === 0 ? (
            <p className="muted">Esperando participantes…</p>
          ) : (
            <ul className="room-peer-list">
              {room.peers.map((p) => (
                <li key={p.id}>
                  <span className="room-peer-dot" aria-hidden="true" />
                  <strong>{p.name}</strong>
                  {p.isHost && <span className="scout-tag good">Anfitrión</span>}
                  {p.id === room.selfId && <span className="tag">Tú</span>}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={isHost ? 'Qué compartir con la sala' : 'Sincronización'}>
          {isHost ? (
            <div className="col gap-s">
              <Switch
                label={`Jugadores (${app.players.length})`}
                hint="Comparte nombres, Riot ID, roles y puntos internos."
                checked={room.syncFlags.players}
                onChange={(players) => setRoomSyncFlags({ players })}
              />
              <Switch
                label="Partida en preparación"
                hint="Comparte los equipos actuales antes de entrar a juego."
                checked={room.syncFlags.pending}
                onChange={(pending) => setRoomSyncFlags({ pending })}
              />
              <Switch
                label={`Torneos (${app.tournaments.length})`}
                hint="Comparte cuadros, series y resultados."
                checked={room.syncFlags.tournaments}
                onChange={(tournaments) => setRoomSyncFlags({ tournaments })}
              />
            </div>
          ) : (
            <div className="col gap-s">
              <Switch
                label="Aplicar cambios del anfitrión automáticamente"
                hint="Si lo desactivas, podrás revisar y pulsar «Aplicar último estado» manualmente."
                checked={room.autoApply}
                onChange={setRoomAutoApply}
              />
              <small className="muted">
                {room.lastSnapshotAt
                  ? `Última sincronización: ${new Date(room.lastSnapshotAt).toLocaleTimeString('es')}`
                  : 'Aún no se ha recibido estado del anfitrión.'}
              </small>
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Último sorteo sincronizado en vivo">
        {room.lastWheel ? (
          <div className="room-wheel-last">
            <span className="tag">{WHEEL_KIND_LABEL[room.lastWheel.kind] ?? room.lastWheel.label}</span>
            <strong>{room.lastWheel.result}</strong>
            <small className="muted">
              por {room.lastWheel.by} · {new Date(room.lastWheel.at).toLocaleTimeString('es')}
            </small>
          </div>
        ) : (
          <p className="muted">Gira cualquier ruleta o el dado de primera elección en la sección Ruletas para verlo aparecer aquí en los equipos de todos.</p>
        )}
      </Panel>
    </div>
  );
}
