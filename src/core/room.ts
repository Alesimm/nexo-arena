import type { PendingMatch, Player, Tournament } from './types';

// Alfabeto legible sin caracteres confusos (0/O, 1/I/L).
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Genera un código corto de sala tipo `VEYRA-4F8K2M` para compartir entre amigos. */
export function generateRoomCode(rand: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += ALPHABET[Math.floor(rand() * ALPHABET.length) % ALPHABET.length];
  }
  return `VEYRA-${code}`;
}

/** Normaliza un código escrito por el usuario (`veyra4f8k2m` o `nexo4f8k2m` → `VEYRA-4F8K2M`). */
export function normalizeRoomCode(raw: string): string | null {
  const cleaned = String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const core = cleaned.startsWith('VEYRA')
    ? cleaned.slice(5)
    : cleaned.startsWith('NEXO')
      ? cleaned.slice(4)
      : cleaned;
  if (core.length !== 6) return null;
  if (!/^[A-Z0-9]{6}$/.test(core)) return null;
  return `VEYRA-${core}`;
}

/** Convierte un código de sala en el identificador estable para señalización WebRTC P2P. */
export function roomPeerId(code: string): string {
  const norm = normalizeRoomCode(code);
  if (!norm) throw new Error('Código de sala inválido.');
  const core = norm.slice(-6).toLowerCase();
  return `nexoarena-v1-nexo${core}`;
}

export interface RoomPeer {
  id: string;
  name: string;
  isHost: boolean;
  joinedAt: number;
}

export interface RoomWheelEvent {
  id: string;
  kind: 'team' | 'role' | 'champion' | 'dice' | 'custom';
  label: string;
  result: string;
  by: string;
  at: number;
}

export interface RoomSnapshot {
  code: string;
  hostName: string;
  updatedAt: number;
  peers: RoomPeer[];
  syncFlags: {
    players: boolean;
    pending: boolean;
    tournaments: boolean;
  };
  players?: Player[];
  pending?: PendingMatch | null;
  tournaments?: Tournament[];
  lastWheel?: RoomWheelEvent | null;
}

export type RoomMessage =
  | { type: 'hello'; peerId: string; name: string }
  | { type: 'snapshot'; snapshot: RoomSnapshot }
  | { type: 'wheel'; event: RoomWheelEvent }
  | { type: 'request-sync'; peerId: string }
  | { type: 'leave'; peerId: string }
  | { type: 'ping'; at: number }
  | { type: 'pong'; at: number };

/** Valida de forma segura un mensaje entrante desde un peer externo. */
export function parseRoomMessage(raw: unknown): RoomMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (m.type === 'hello' && typeof m.peerId === 'string' && typeof m.name === 'string') {
    return { type: 'hello', peerId: m.peerId.slice(0, 64), name: m.name.trim().slice(0, 28) || 'Invitado' };
  }
  if (m.type === 'request-sync' && typeof m.peerId === 'string') {
    return { type: 'request-sync', peerId: m.peerId.slice(0, 64) };
  }
  if (m.type === 'leave' && typeof m.peerId === 'string') {
    return { type: 'leave', peerId: m.peerId.slice(0, 64) };
  }
  if (m.type === 'ping') {
    return { type: 'ping', at: typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : Date.now() };
  }
  if (m.type === 'pong') {
    return { type: 'pong', at: typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : Date.now() };
  }
  if (m.type === 'wheel' && m.event && typeof m.event === 'object') {
    const e = m.event as Record<string, unknown>;
    if (typeof e.id === 'string' && typeof e.result === 'string' && typeof e.label === 'string') {
      const kind = ['team', 'role', 'champion', 'dice', 'custom'].includes(String(e.kind)) ? (e.kind as RoomWheelEvent['kind']) : 'custom';
      return {
        type: 'wheel',
        event: {
          id: e.id.slice(0, 48),
          kind,
          label: e.label.slice(0, 64),
          result: e.result.slice(0, 80),
          by: typeof e.by === 'string' ? e.by.slice(0, 28) : 'Anfitrión',
          at: typeof e.at === 'number' && Number.isFinite(e.at) ? e.at : Date.now(),
        },
      };
    }
  }
  if (m.type === 'snapshot' && m.snapshot && typeof m.snapshot === 'object') {
    const s = m.snapshot as Record<string, unknown>;
    if (typeof s.code !== 'string' || !Array.isArray(s.peers)) return null;
    const flags = (s.syncFlags ?? {}) as Record<string, unknown>;
    return {
      type: 'snapshot',
      snapshot: {
        code: s.code,
        hostName: typeof s.hostName === 'string' ? s.hostName.slice(0, 28) : 'Anfitrión',
        updatedAt: typeof s.updatedAt === 'number' && Number.isFinite(s.updatedAt) ? s.updatedAt : Date.now(),
        peers: s.peers
          .filter((p): p is RoomPeer => Boolean(p && typeof (p as RoomPeer).id === 'string' && typeof (p as RoomPeer).name === 'string'))
          .slice(0, 24),
        syncFlags: {
          players: flags.players !== false,
          pending: flags.pending !== false,
          tournaments: flags.tournaments !== false,
        },
        players: Array.isArray(s.players) ? (s.players as Player[]) : undefined,
        pending: s.pending === null || (s.pending && typeof s.pending === 'object') ? (s.pending as PendingMatch | null) : undefined,
        tournaments: Array.isArray(s.tournaments) ? (s.tournaments as Tournament[]) : undefined,
        lastWheel: s.lastWheel === null || (s.lastWheel && typeof s.lastWheel === 'object') ? (s.lastWheel as RoomWheelEvent | null) : undefined,
      },
    };
  }
  return null;
}

/** Agrega o actualiza un peer en la lista de la sala sin duplicar su id. */
export function upsertPeer(peers: RoomPeer[], peer: RoomPeer): RoomPeer[] {
  const next = peers.filter((p) => p.id !== peer.id);
  next.push(peer);
  return next.sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.joinedAt - b.joinedAt);
}

/** Quita un peer de la lista de la sala. */
export function removePeer(peers: RoomPeer[], peerId: string): RoomPeer[] {
  return peers.filter((p) => p.id !== peerId);
}
