import { describe, expect, it } from 'vitest';
import {
  generateRoomCode,
  normalizeRoomCode,
  parseRoomMessage,
  removePeer,
  roomPeerId,
  upsertPeer,
  type RoomPeer,
} from '../src/core/room';

describe('protocolo de salas P2P (Paso 5)', () => {
  it('genera códigos cortos legibles con prefijo VEYRA-', () => {
    const code = generateRoomCode(() => 0);
    expect(code).toBe('VEYRA-AAAAAA');
    expect(normalizeRoomCode(code)).toBe(code);
  });

  it('normaliza códigos escritos con VEYRA-, NEXO- o sin prefijo', () => {
    expect(normalizeRoomCode('veyra4f8k2m')).toBe('VEYRA-4F8K2M');
    expect(normalizeRoomCode('nexo4f8k2m')).toBe('VEYRA-4F8K2M');
    expect(normalizeRoomCode('4f8k2m')).toBe('VEYRA-4F8K2M');
    expect(normalizeRoomCode(' nexo-9z2p7q ')).toBe('VEYRA-9Z2P7Q');
    expect(normalizeRoomCode('corto')).toBeNull();
    expect(normalizeRoomCode('VEYRA-12345678')).toBeNull();
  });

  it('convierte códigos válidos en peerIds estables y compatibles con salas NEXO-', () => {
    expect(roomPeerId('veyra-4f8k2m')).toBe('nexoarena-v1-nexo4f8k2m');
    expect(roomPeerId('nexo-4f8k2m')).toBe('nexoarena-v1-nexo4f8k2m');
    expect(() => roomPeerId('invalido')).toThrow();
  });

  it('valida mensajes entrantes de forma segura y descarta basura', () => {
    expect(parseRoomMessage(null)).toBeNull();
    expect(parseRoomMessage({ type: 'unknown' })).toBeNull();
    expect(parseRoomMessage({ type: 'hello', peerId: 'p1', name: '  Alex  ' })).toEqual({
      type: 'hello',
      peerId: 'p1',
      name: 'Alex',
    });
    expect(parseRoomMessage({ type: 'request-sync', peerId: 'p2' })).toEqual({
      type: 'request-sync',
      peerId: 'p2',
    });
    expect(parseRoomMessage({ type: 'leave', peerId: 'p2' })).toEqual({
      type: 'leave',
      peerId: 'p2',
    });
    expect(parseRoomMessage({ type: 'ping', at: 555 })).toEqual({ type: 'ping', at: 555 });
    expect(parseRoomMessage({ type: 'pong', at: 556 })).toEqual({ type: 'pong', at: 556 });

    const wheel = parseRoomMessage({
      type: 'wheel',
      event: { id: 'w1', kind: 'dice', label: 'Dado', result: 'Azul (5)', by: 'Alex', at: 12345 },
    });
    expect(wheel?.type).toBe('wheel');
    if (wheel?.type === 'wheel') {
      expect(wheel.event.kind).toBe('dice');
      expect(wheel.event.result).toBe('Azul (5)');
    }

    const snap = parseRoomMessage({
      type: 'snapshot',
      snapshot: {
        code: 'NEXO-4F8K2M',
        hostName: 'Anfi',
        updatedAt: 999,
        peers: [{ id: 'h1', name: 'Anfi', isHost: true, joinedAt: 10 }, { invalid: true }],
        syncFlags: { players: true, pending: false, tournaments: true },
        players: [],
      },
    });
    expect(snap?.type).toBe('snapshot');
    if (snap?.type === 'snapshot') {
      expect(snap.snapshot.peers).toHaveLength(1);
      expect(snap.snapshot.syncFlags).toEqual({ players: true, pending: false, tournaments: true });
    }
  });

  it('mantiene la lista de participantes ordenada con el anfitrión primero', () => {
    const host: RoomPeer = { id: 'h', name: 'Host', isHost: true, joinedAt: 10 };
    const g1: RoomPeer = { id: 'g1', name: 'Uno', isHost: false, joinedAt: 20 };
    const g2: RoomPeer = { id: 'g2', name: 'Dos', isHost: false, joinedAt: 30 };
    let list = upsertPeer([], g2);
    list = upsertPeer(list, g1);
    list = upsertPeer(list, host);
    list = upsertPeer(list, { ...g1, name: 'UnoEdit' });
    expect(list.map((p) => p.id)).toEqual(['h', 'g1', 'g2']);
    expect(list[1].name).toBe('UnoEdit');
    expect(removePeer(list, 'g1').map((p) => p.id)).toEqual(['h', 'g2']);
  });
});
