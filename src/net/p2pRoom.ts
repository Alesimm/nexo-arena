import { Peer, type DataConnection } from 'peerjs';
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
import { getState, setState } from '../store/store';

export interface RoomClientState {
  role: 'idle' | 'host' | 'guest';
  status: 'idle' | 'connecting' | 'connected' | 'error';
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
  lastSnapshotAt: number | null;
  lastWheel: RoomWheelEvent | null;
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
  lastSnapshotAt: null,
  lastWheel: null,
  error: null,
  notice: null,
};

// Servidores STUN públicos gratuitos para atravesar NAT sin servidor propio.
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

let roomState: RoomClientState = DEFAULT_STATE;
let peerInstance: Peer | null = null;
const hostConns = new Map<string, DataConnection>();
let guestConn: DataConnection | null = null;
let latestHostSnapshot: RoomSnapshot | null = null;
const subs = new Set<() => void>();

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

export function broadcastRoomSnapshot(): void {
  if (roomState.role !== 'host' || !roomState.code) return;
  const snapshot = buildSnapshot();
  latestHostSnapshot = snapshot;
  patchState({ lastSnapshotAt: snapshot.updatedAt, notice: 'Estado enviado a todos los participantes.' });
  hostBroadcast({ type: 'snapshot', snapshot });
}

export function applySnapshotToStore(snapshot: RoomSnapshot): void {
  setState((s) => ({
    ...s,
    ...(snapshot.syncFlags.players && Array.isArray(snapshot.players) ? { players: snapshot.players } : {}),
    ...(snapshot.syncFlags.pending && snapshot.pending !== undefined ? { pending: snapshot.pending } : {}),
    ...(snapshot.syncFlags.tournaments && Array.isArray(snapshot.tournaments) ? { tournaments: snapshot.tournaments } : {}),
  }));
  patchState({ lastSnapshotAt: snapshot.updatedAt, notice: `Datos sincronizados desde ${snapshot.hostName}.` });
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
  if (msg.type === 'wheel') {
    patchState({ lastWheel: msg.event, notice: `${msg.event.by} giró ${msg.event.label}: ${msg.event.result}` });
  }
}

function teardownPeer() {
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
}

export function leaveRoom(): void {
  if (roomState.role === 'guest' && roomState.selfId) {
    sendRaw(guestConn, { type: 'leave', peerId: roomState.selfId });
  }
  teardownPeer();
  roomState = DEFAULT_STATE;
  subs.forEach((fn) => fn());
}

/** Crea una sala P2P gratuita usando WebRTC. */
export function createRoom(displayName: string): void {
  teardownPeer();
  const cleanName = displayName.trim().slice(0, 28) || 'Anfitrión';
  let attempts = 0;

  const tryOpen = () => {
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
      error: null,
      notice: 'Creando sala P2P gratuita…',
    });

    const peer = new Peer(id, { config: { iceServers: ICE_SERVERS } });
    peerInstance = peer;

    peer.on('open', () => {
      patchState({ status: 'connected', error: null, notice: 'Sala lista. Comparte el código con tus amigos.' });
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
        tryOpen();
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

  tryOpen();
}

/** Une este PC a una sala existente usando su código `NEXO-XXXXXX`. */
export function joinRoom(rawCode: string, displayName: string): void {
  const code = normalizeRoomCode(rawCode);
  if (!code) {
    patchState({ status: 'error', error: 'Escribe un código válido de 6 caracteres (ej. NEXO-4F8K2M).' });
    return;
  }
  teardownPeer();
  const cleanName = displayName.trim().slice(0, 28) || 'Invitado';
  const hostId = roomPeerId(code);
  const myId = `nexoarena-g-${uid()}`;

  patchState({
    role: 'guest',
    status: 'connecting',
    code,
    selfId: myId,
    selfName: cleanName,
    hostName: null,
    peers: [],
    error: null,
    notice: `Conectando con ${code}…`,
  });

  const peer = new Peer(myId, { config: { iceServers: ICE_SERVERS } });
  peerInstance = peer;

  peer.on('open', () => {
    const conn = peer.connect(hostId, { reliable: true });
    guestConn = conn;
    conn.on('open', () => {
      sendRaw(conn, { type: 'hello', peerId: myId, name: cleanName });
      patchState({ status: 'connected', error: null, notice: `Conectado a la sala ${code}.` });
    });
    conn.on('data', handleIncomingGuestMessage);
    conn.on('close', () => {
      if (roomState.role === 'guest') {
        patchState({ status: 'error', error: 'Se perdió la conexión con el anfitrión de la sala.' });
      }
    });
    conn.on('error', () => {
      patchState({ status: 'error', error: 'No se pudo abrir la conexión directa con el anfitrión.' });
    });
  });

  peer.on('error', (err) => {
    patchState({
      status: 'error',
      error: err.type === 'peer-unavailable'
        ? `No se encontró ninguna sala activa con el código ${code}.`
        : err.type === 'network' || err.type === 'server-error'
          ? 'No se pudo conectar con la señalización P2P gratuita. Revisa tu conexión.'
          : `Error al unirse: ${err.message || err.type}`,
    });
  });
}
