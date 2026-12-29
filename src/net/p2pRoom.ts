import type { Peer as PeerType, DataConnection } from 'peerjs';
import { useSyncExternalStore } from 'react';
import { uid } from '../core/rng';
import {
  generateRoomCode,
  normalizeRoomCode,
  parseRoomMessage,
  removePeer,
  roomPeerId,
  upsertPeer,
  type RoomMessage,
  type RoomPeer,
  type RoomSnapshot,
  type RoomWheelEvent,
} from '../core/room';
import { cleanPlayers, cleanTournaments } from '../core/appState';
import type { AppState } from '../core/types';
import { getState, setState, subscribeState } from '../store/store';

export interface RoomClientState {
  role: 'idle' | 'host' | 'guest';
  status: 'idle' | 'connecting' | 'reconnecting' | 'connected' | 'error';
  code: string | null;
  selfId: string | null;
  selfName: string;
  hostName: string | null;
  peers: RoomPeer[];
  syncFlags: {
    players: boolean;
    pending: boolean;
    tournaments: boolean;
  };
  autoApply: boolean;
  /** Tus datos están apartados y volverán al salir de la sala. */
  ownDataSaved: boolean;
  lastSnapshotAt: number | null;
  lastWheel: RoomWheelEvent | null;
  reconnectAttempt: number;
  error: string | null;
  notice: string | null;
}

const DEFAULT_STATE: RoomClientState = {
  role: 'idle',
  status: 'idle',
  code: null,
  selfId: null,
  selfName: '',
  hostName: null,
  peers: [],
  syncFlags: { players: true, pending: true, tournaments: true },
  autoApply: true,
  ownDataSaved: false,
  lastSnapshotAt: null,
  lastWheel: null,
  reconnectAttempt: 0,
  error: null,
  notice: null,
};

const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];
const HEARTBEAT_MS = 20_000;

// Servidores STUN públicos gratuitos para atravesar NAT sin servidor propio.
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

let roomState: RoomClientState = DEFAULT_STATE;
let peerInstance: PeerType | null = null;
const hostConns = new Map<string, DataConnection>();
let guestConn: DataConnection | null = null;
let latestHostSnapshot: RoomSnapshot | null = null;
let intentionalLeave = false;
let openGen = 0;
let reconnectTimer: number | null = null;
let heartbeatTimer: number | null = null;
const subs = new Set<() => void>();

function clearTimers() {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function startHeartbeat() {
  if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
  heartbeatTimer = window.setInterval(() => {
    const msg: RoomMessage = { type: 'ping', at: Date.now() };
    if (roomState.role === 'host') {
      hostBroadcast(msg);
    } else if (roomState.role === 'guest' && guestConn?.open) {
      sendRaw(guestConn, msg);
    }
  }, HEARTBEAT_MS);
}

function patchState(patch: Partial<RoomClientState>) {
  roomState = { ...roomState, ...patch };
  subs.forEach((fn) => fn());
}

function subscribe(cb: () => void) {
  subs.add(cb);
  return () => subs.delete(cb);
}

export function useRoom(): RoomClientState {
  return useSyncExternalStore(subscribe, () => roomState);
}

export function isRoomActive(): boolean {
  return roomState.role !== 'idle' && roomState.status === 'connected';
}

function buildSnapshot(): RoomSnapshot {
  const app = getState();
  const flags = roomState.syncFlags;
  return {
    code: roomState.code ?? '',
    hostName: roomState.selfName || 'Anfitrión',
    updatedAt: Date.now(),
    peers: roomState.peers,
    syncFlags: { ...flags },
    ...(flags.players ? { players: app.players } : {}),
    ...(flags.pending ? { pending: app.pending } : {}),
    ...(flags.tournaments ? { tournaments: app.tournaments } : {}),
    lastWheel: roomState.lastWheel,
  };
}

function sendRaw(conn: DataConnection | null | undefined, msg: RoomMessage) {
  if (!conn || !conn.open) return;
  try {
    conn.send(msg);
  } catch {
    /* conexión en cierre */
  }
}

function hostBroadcast(msg: RoomMessage, excludePeerId?: string) {
  for (const [id, conn] of hostConns) {
    if (excludePeerId && id === excludePeerId) continue;
    sendRaw(conn, msg);
  }
}

// ───────── Datos propios del invitado ─────────

const OWN_DATA_KEY = 'veyralol/room-own-data';
type SharedData = Pick<AppState, 'players' | 'pending' | 'tournaments'>;

/** Aparta los datos del invitado antes de aplicar los del anfitrión por primera vez. */
function keepOwnData(): boolean {
  if (localStorage.getItem(OWN_DATA_KEY)) return true;
  const { players, pending, tournaments } = getState();
  try {
    localStorage.setItem(OWN_DATA_KEY, JSON.stringify({ players, pending, tournaments } satisfies SharedData));
    return true;
  } catch {
    return false;
  }
}

function restoreOwnData(): void {
  const raw = localStorage.getItem(OWN_DATA_KEY);
  if (!raw) return;
  try {
    const own = JSON.parse(raw) as SharedData;
    setState((s) => ({ ...s, players: cleanPlayers(own.players), pending: own.pending ?? null, tournaments: cleanTournaments(own.tournaments) }));
  } catch {
    /* copia ilegible: se conserva lo que hay en pantalla */
  }
  localStorage.removeItem(OWN_DATA_KEY);
}

/** El invitado prefiere quedarse con los datos del anfitrión al salir. */
export function keepRoomData(): void {
  localStorage.removeItem(OWN_DATA_KEY);
  leaveRoom();
}

// Si la app se cerró dentro de una sala, los datos propios vuelven al abrirla (solo en la ventana principal).
if (typeof window !== 'undefined' && !window.location.hash.startsWith('#/overlay')) restoreOwnData();

// ───────── Envío automático del anfitrión ─────────

const AUTO_SEND_MS = 400;
let autoSendTimer: number | undefined;
let sentRefs: SharedData | null = null;

subscribeState(() => {
  if (roomState.role !== 'host' || !hostConns.size) return;
  const s = getState();
  const f = roomState.syncFlags;
  const changed =
    !sentRefs ||
    (f.players && s.players !== sentRefs.players) ||
    (f.pending && s.pending !== sentRefs.pending) ||
    (f.tournaments && s.tournaments !== sentRefs.tournaments);
  if (!changed) return;
  window.clearTimeout(autoSendTimer);
  autoSendTimer = window.setTimeout(() => broadcastRoomSnapshot(true), AUTO_SEND_MS);
});

export function broadcastRoomSnapshot(auto = false): void {
  if (roomState.role !== 'host' || !roomState.code) return;
  const snapshot = buildSnapshot();
  latestHostSnapshot = snapshot;
  const { players, pending, tournaments } = getState();
  sentRefs = { players, pending, tournaments };
  patchState({ lastSnapshotAt: snapshot.updatedAt, ...(auto ? {} : { notice: 'Estado enviado a todos los participantes.' }) });
  hostBroadcast({ type: 'snapshot', snapshot });
}

export function applySnapshotToStore(snapshot: RoomSnapshot): void {
  if (roomState.role === 'guest' && !keepOwnData()) {
    patchState({ autoApply: false, error: 'No hay espacio para apartar tus datos, así que no se aplicaron los del anfitrión.' });
    return;
  }
  setState((s) => ({
    ...s,
    ...(snapshot.syncFlags.players && Array.isArray(snapshot.players) ? { players: cleanPlayers(snapshot.players) } : {}),
    ...(snapshot.syncFlags.pending && snapshot.pending !== undefined ? { pending: snapshot.pending } : {}),
    ...(snapshot.syncFlags.tournaments && Array.isArray(snapshot.tournaments) ? { tournaments: cleanTournaments(snapshot.tournaments) } : {}),
  }));
  patchState({ ownDataSaved: roomState.role === 'guest', lastSnapshotAt: snapshot.updatedAt, notice: `Datos sincronizados desde ${snapshot.hostName}.` });
}

export function applyLastHostSnapshot(): void {
  if (!latestHostSnapshot) return;
  applySnapshotToStore(latestHostSnapshot);
}

export function requestRoomSync(): void {
  if (roomState.role !== 'guest' || !roomState.selfId) return;
  sendRaw(guestConn, { type: 'request-sync', peerId: roomState.selfId });
  patchState({ notice: 'Solicitando estado actualizado al anfitrión…' });
}

export function setRoomSyncFlags(patch: Partial<RoomClientState['syncFlags']>): void {
  const next = { ...roomState.syncFlags, ...patch };
  patchState({ syncFlags: next });
  if (roomState.role === 'host') broadcastRoomSnapshot();
}

export function setRoomAutoApply(autoApply: boolean): void {
  patchState({ autoApply });
}

export function broadcastRoomWheelEvent(ev: Omit<RoomWheelEvent, 'id' | 'by' | 'at'>): void {
  if (!isRoomActive()) return;
  const event: RoomWheelEvent = {
    ...ev,
    id: uid(),
    by: roomState.selfName || (roomState.role === 'host' ? 'Anfitrión' : 'Invitado'),
    at: Date.now(),
  };
  patchState({ lastWheel: event });
  if (roomState.role === 'host') {
    hostBroadcast({ type: 'wheel', event });
  } else {
    sendRaw(guestConn, { type: 'wheel', event });
  }
}

function handleIncomingHostMessage(conn: DataConnection, raw: unknown) {
  const msg = parseRoomMessage(raw);
  if (!msg) return;
  if (msg.type === 'hello') {
    hostConns.set(msg.peerId, conn);
    const nextPeers = upsertPeer(roomState.peers, { id: msg.peerId, name: msg.name, isHost: false, joinedAt: Date.now() });
    patchState({ peers: nextPeers, notice: `${msg.name} se unió a la sala.` });
    broadcastRoomSnapshot();
    return;
  }
  if (msg.type === 'request-sync') {
    sendRaw(conn, { type: 'snapshot', snapshot: buildSnapshot() });
    return;
  }
  if (msg.type === 'wheel') {
    patchState({ lastWheel: msg.event, notice: `${msg.event.by} giró ${msg.event.label}: ${msg.event.result}` });
    hostBroadcast({ type: 'wheel', event: msg.event });
    return;
  }
  if (msg.type === 'ping') {
    sendRaw(conn, { type: 'pong', at: msg.at });
    return;
  }
  if (msg.type === 'pong') {
    return;
  }
  if (msg.type === 'leave') {
    hostConns.delete(msg.peerId);
    const nextPeers = removePeer(roomState.peers, msg.peerId);
    patchState({ peers: nextPeers, notice: 'Un participante salió de la sala.' });
    broadcastRoomSnapshot();
  }
}

function handleIncomingGuestMessage(raw: unknown) {
  const msg = parseRoomMessage(raw);
  if (!msg) return;
  if (msg.type === 'snapshot') {
    latestHostSnapshot = msg.snapshot;
    patchState({
      status: 'connected',
      hostName: msg.snapshot.hostName,
      peers: msg.snapshot.peers,
      syncFlags: msg.snapshot.syncFlags,
      lastSnapshotAt: msg.snapshot.updatedAt,
      lastWheel: msg.snapshot.lastWheel ?? roomState.lastWheel,
      error: null,
    });
    if (roomState.autoApply) applySnapshotToStore(msg.snapshot);
    return;
  }
  if (msg.type === 'ping') {
    sendRaw(guestConn, { type: 'pong', at: msg.at });
    return;
  }
  if (msg.type === 'wheel') {
    patchState({ lastWheel: msg.event, notice: `${msg.event.by} giró ${msg.event.label}: ${msg.event.result}` });
  }
}

function teardownPeer() {
  openGen += 1;
  clearTimers();
  for (const conn of hostConns.values()) {
    try {
      conn.close();
    } catch {
      /* ignorar */
    }
  }
  hostConns.clear();
  if (guestConn) {
    try {
      guestConn.close();
    } catch {
      /* ignorar */
    }
    guestConn = null;
  }
  if (peerInstance) {
    try {
      peerInstance.destroy();
    } catch {
      /* ignorar */
    }
    peerInstance = null;
  }
  latestHostSnapshot = null;
  sentRefs = null;
  window.clearTimeout(autoSendTimer);
}

export function leaveRoom(): void {
  intentionalLeave = true;
  if (roomState.role === 'guest' && roomState.selfId) {
    sendRaw(guestConn, { type: 'leave', peerId: roomState.selfId });
  }
  teardownPeer();
  if (roomState.role === 'guest') restoreOwnData();
  roomState = DEFAULT_STATE;
  subs.forEach((fn) => fn());
}

/** Reintenta manualmente la conexión si el invitado perdió señal con la sala actual. */
export function retryRoomConnection(): void {
  if (roomState.role === 'guest' && roomState.code) {
    joinRoom(roomState.code, roomState.selfName);
  }
}

/** Crea una sala P2P gratuita usando WebRTC. */
export function createRoom(displayName: string): void {
  intentionalLeave = false;
  teardownPeer();
  const gen = ++openGen;
  // Al pasar de invitado a anfitrión se comparten los datos propios, no los de la sala anterior.
  restoreOwnData();
  const cleanName = displayName.trim().slice(0, 28) || 'Anfitrión';
  let attempts = 0;

  const tryOpen = async () => {
    attempts++;
    const code = generateRoomCode();
    const id = roomPeerId(code);
    patchState({
      role: 'host',
      status: 'connecting',
      code,
      selfId: id,
      selfName: cleanName,
      hostName: cleanName,
      peers: [{ id, name: cleanName, isHost: true, joinedAt: Date.now() }],
      reconnectAttempt: 0,
      error: null,
      notice: 'Creando sala P2P gratuita…',
    });

    let PeerCtor: typeof import('peerjs').Peer;
    try {
      const mod = await import('peerjs');
      PeerCtor = mod.Peer;
    } catch {
      if (gen !== openGen || intentionalLeave) return;
      patchState({ status: 'error', error: 'No se pudo cargar el módulo P2P en este equipo.' });
      return;
    }
    if (gen !== openGen || intentionalLeave) return;

    const peer = new PeerCtor(id, { config: { iceServers: ICE_SERVERS } });
    peerInstance = peer;

    peer.on('open', () => {
      startHeartbeat();
      patchState({ status: 'connected', reconnectAttempt: 0, error: null, notice: 'Sala lista. Comparte el código con tus amigos.' });
    });

    peer.on('disconnected', () => {
      if (intentionalLeave || peerInstance !== peer || peer.destroyed) return;
      patchState({ status: 'reconnecting', notice: 'Señalización interrumpida; reconectando automáticamente…' });
      try {
        peer.reconnect();
      } catch {
        /* se reintentará con el flujo normal de error */
      }
    });

    peer.on('connection', (conn) => {
      conn.on('data', (data) => handleIncomingHostMessage(conn, data));
      conn.on('close', () => {
        for (const [pid, c] of hostConns) {
          if (c === conn) {
            hostConns.delete(pid);
            patchState({ peers: removePeer(roomState.peers, pid) });
            broadcastRoomSnapshot();
            break;
          }
        }
      });
    });

    peer.on('error', (err) => {
      if (err.type === 'unavailable-id' && attempts < 3) {
        try {
          peer.destroy();
        } catch {
          /* ignorar */
        }
        void tryOpen();
        return;
      }
      patchState({
        status: 'error',
        error: err.type === 'network' || err.type === 'server-error'
          ? 'No se pudo conectar con la señalización P2P gratuita. Revisa tu conexión.'
          : `Error en la sala: ${err.message || err.type}`,
      });
    });
  };

  void tryOpen();
}

/** Une este PC a una sala existente usando su código `VEYRA-XXXXXX` (compatible con `NEXO-`). */
export function joinRoom(rawCode: string, displayName: string): void {
  const code = normalizeRoomCode(rawCode);
  if (!code) {
    patchState({ status: 'error', error: 'Escribe un código válido de 6 caracteres (ej. VEYRA-4F8K2M).' });
    return;
  }
  intentionalLeave = false;
  teardownPeer();
  const gen = ++openGen;
  const cleanName = displayName.trim().slice(0, 28) || 'Invitado';
  const hostId = roomPeerId(code);
  const myId = `nexoarena-g-${uid()}`;
  let attempt = 0;

  patchState({
    role: 'guest',
    status: 'connecting',
    code,
    selfId: myId,
    selfName: cleanName,
    hostName: null,
    peers: [],
    reconnectAttempt: 0,
    error: null,
    notice: `Conectando con ${code}…`,
  });

  void import('peerjs')
    .then(({ Peer: PeerCtor }) => {
      if (gen !== openGen || intentionalLeave) return;
      const peer = new PeerCtor(myId, { config: { iceServers: ICE_SERVERS } });
      peerInstance = peer;

  const scheduleReconnect = (reason: string) => {
    if (intentionalLeave || roomState.role !== 'guest' || peerInstance !== peer) return;
    if (attempt >= RECONNECT_DELAYS_MS.length) {
      patchState({
        status: 'error',
        reconnectAttempt: attempt,
        error: `${reason} Pulsa «Reintentar ahora» para volver a intentarlo.`,
      });
      return;
    }
    const delay = RECONNECT_DELAYS_MS[attempt];
    attempt += 1;
    patchState({
      status: 'reconnecting',
      reconnectAttempt: attempt,
      error: null,
      notice: `Conexión interrumpida. Reintentando (${attempt}/${RECONNECT_DELAYS_MS.length}) en ${Math.round(delay / 1000)} s…`,
    });
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (intentionalLeave || peerInstance !== peer || peer.destroyed) return;
      if (peer.disconnected) {
        try {
          peer.reconnect();
        } catch {
          /* ignorar */
        }
      }
      connectToHost();
    }, delay);
  };

  const connectToHost = () => {
    if (intentionalLeave || peerInstance !== peer || peer.destroyed) return;
    if (guestConn) {
      try {
        guestConn.close();
      } catch {
        /* ignorar */
      }
      guestConn = null;
    }
    const conn = peer.connect(hostId, { reliable: true });
    guestConn = conn;
    conn.on('open', () => {
      attempt = 0;
      startHeartbeat();
      sendRaw(conn, { type: 'hello', peerId: myId, name: cleanName });
      sendRaw(conn, { type: 'request-sync', peerId: myId });
      patchState({ status: 'connected', reconnectAttempt: 0, error: null, notice: `Conectado a la sala ${code}.` });
    });
    conn.on('data', handleIncomingGuestMessage);
    conn.on('close', () => {
      if (guestConn === conn && !intentionalLeave && roomState.role === 'guest') {
        scheduleReconnect('Se perdió la conexión con el anfitrión de la sala.');
      }
    });
    conn.on('error', () => {
      if (guestConn === conn && !intentionalLeave && roomState.role === 'guest') {
        scheduleReconnect('No se pudo abrir la conexión directa con el anfitrión.');
      }
    });
  };

  peer.on('open', () => {
    connectToHost();
  });

  peer.on('disconnected', () => {
    if (intentionalLeave || peerInstance !== peer || peer.destroyed) return;
    scheduleReconnect('Se perdió la señalización P2P.');
  });

  peer.on('error', (err) => {
    if (intentionalLeave || peerInstance !== peer) return;
    if (err.type === 'network' || err.type === 'server-error' || err.type === 'peer-unavailable') {
      if (roomState.lastSnapshotAt || attempt > 0) {
        scheduleReconnect(
          err.type === 'peer-unavailable'
            ? `No se encontró el anfitrión de ${code}.`
            : 'No se pudo conectar con la señalización P2P gratuita.',
        );
        return;
      }
    }
    patchState({
      status: 'error',
      error: err.type === 'peer-unavailable'
        ? `No se encontró ninguna sala activa con el código ${code}.`
        : err.type === 'network' || err.type === 'server-error'
          ? 'No se pudo conectar con la señalización P2P gratuita. Revisa tu conexión.'
          : `Error al unirse: ${err.message || err.type}`,
    });
  });
    })
    .catch(() => {
      if (gen !== openGen || intentionalLeave) return;
      patchState({ status: 'error', error: 'No se pudo cargar el módulo P2P en este equipo.' });
    });
}
