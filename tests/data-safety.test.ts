import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasUserData, parseAppState } from '../src/core/appState';
import { classifyQueueMode } from '../src/core/live';
import { computeNextSkillKey } from '../src/core/timers';
import { recommendBans } from '../src/core/picks';
import type { Champ } from '../src/data/ddragon';
import type { RoomSnapshot } from '../src/core/room';

function fakeWindow(hash = '') {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
  };
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { addEventListener: () => {}, setTimeout, clearTimeout, setInterval: () => 0, clearInterval, location: { hash } });
  return mem;
}

const player = (id: string) => ({ id, username: id, nickname: id, riotId: `${id}#LAS`, region: 'LAS', avatar: { kind: 'emblem' as const, hue: 1 }, favoriteChampions: [], roles: [], skill: 5, rating: 1000, createdAt: 1 });

describe('lectura segura de los datos guardados', () => {
  it('rechaza lo que no es un estado y repara los campos que faltan', () => {
    expect(parseAppState(null)).toBeNull();
    expect(parseAppState({ version: 2, players: [], games: [] })).toBeNull();
    const s = parseAppState({ version: 1, players: [{ id: 'a', username: 'Ana' }, null, { id: 3 }], games: [{ id: 'g' }], tournaments: 'x' });
    expect(s?.players).toHaveLength(1);
    expect(s?.players[0]).toMatchObject({ nickname: 'Ana', roles: [], favoriteChampions: [], riotId: '' });
    expect(s?.games).toEqual([]);
    expect(s?.tournaments).toEqual([]);
    expect(hasUserData(s!)).toBe(true);
  });
});

describe('salas: los datos del invitado no se pierden', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  const KEY = 'nexo-arena/v1';
  const OWN = 'veyralol/room-own-data';
  const own = JSON.stringify({ version: 1, players: [player('mio')], games: [], tournaments: [], pending: null });

  it('devuelve los datos propios al reabrir tras cerrar la app dentro de una sala', async () => {
    const mem = fakeWindow();
    mem.set(KEY, JSON.stringify({ version: 1, players: [player('ajeno')], games: [], tournaments: [], pending: null }));
    mem.set(OWN, JSON.stringify({ players: [player('mio')], pending: null, tournaments: [] }));
    await import('../src/net/p2pRoom');
    const { getState } = await import('../src/store/store');
    expect(getState().players.map((p) => p.id)).toEqual(['mio']);
    expect(mem.has(OWN)).toBe(false);
  });

  it('la ventana del overlay no toca los datos apartados', async () => {
    const mem = fakeWindow('#/overlay/hud');
    mem.set(OWN, JSON.stringify({ players: [player('mio')], pending: null, tournaments: [] }));
    await import('../src/net/p2pRoom');
    expect(mem.has(OWN)).toBe(true);
  });

  it('aparta los datos propios al aplicar los del anfitrión y los restaura al salir', async () => {
    const mem = fakeWindow();
    mem.set(KEY, own);
    // La conexión queda pendiente: solo interesa el papel de invitado.
    vi.doMock('peerjs', () => new Promise(() => {}));
    const room = await import('../src/net/p2pRoom');
    const { getState } = await import('../src/store/store');
    room.joinRoom('VEYRA-4F8K2M', 'Yo');
    const snapshot = { code: 'VEYRA-4F8K2M', hostName: 'Host', updatedAt: 1, peers: [], syncFlags: { players: true, pending: true, tournaments: true }, players: [player('ajeno')], pending: null, tournaments: [] } as unknown as RoomSnapshot;
    room.applySnapshotToStore(snapshot);
    room.applySnapshotToStore(snapshot);
    expect(getState().players.map((p) => p.id)).toEqual(['ajeno']);
    room.leaveRoom();
    expect(getState().players.map((p) => p.id)).toEqual(['mio']);
    vi.doUnmock('peerjs');
  });

  it('el anfitrión envía cada cambio sin pulsar nada', async () => {
    const mem = fakeWindow();
    mem.set(KEY, own);
    type Handler = (arg?: unknown) => void;
    const peerOn: Record<string, Handler> = {};
    vi.doMock('peerjs', () => ({
      Peer: class {
        destroyed = false;
        on(ev: string, fn: Handler) {
          peerOn[ev] = fn;
        }
        destroy() {}
      },
    }));
    const room = await import('../src/net/p2pRoom');
    const store = await import('../src/store/store');
    room.createRoom('Host');
    await vi.waitFor(() => expect(peerOn.connection).toBeTypeOf('function'));
    peerOn.open();
    const sent: { type: string; snapshot?: RoomSnapshot }[] = [];
    const connOn: Record<string, Handler> = {};
    peerOn.connection({ open: true, on: (ev: string, fn: Handler) => void (connOn[ev] = fn), send: (m: never) => sent.push(m), close: () => {} });
    connOn.data({ type: 'hello', peerId: 'g1', name: 'Ana' });
    sent.length = 0;
    store.saveSettings({ groupName: 'Otro' });
    store.setState((s) => ({ ...s, players: [...s.players, player('nuevo')] }));
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 1500 });
    expect(sent[0].snapshot?.players).toHaveLength(2);
    room.leaveRoom();
    vi.doUnmock('peerjs');
  });

  it('conserva una copia de los datos dañados en vez de pisarlos', async () => {
    const mem = fakeWindow();
    mem.set(KEY, '{roto');
    const { getState } = await import('../src/store/store');
    expect(getState().players).toEqual([]);
    expect(mem.get(`${KEY}/danado`)).toBe('{roto');
  });
});

describe('modos y habilidades especiales', () => {
  it('ARAM Caos usa el mapa del Abismo y Arena se distingue', () => {
    expect(classifyQueueMode({ gameMode: 'KIWI' }).mapId).toBe(12);
    expect(classifyQueueMode({ gameMode: 'CHERRY' }).kind).toBe('arena');
  });

  it('respeta los rangos reales de campeones con R especial', () => {
    const order = ['Q', 'E', 'W'];
    const next = (id: string, lv: number, a: { Q: number; W: number; E: number; R: number }) => computeNextSkillKey(lv, order, ['Q', 'W', 'E'], a, id)?.key ?? null;
    expect(next('Karma', 6, { Q: 3, W: 1, E: 1, R: 1 })).toBe('R');
    expect(next('Karma', 16, { Q: 5, W: 3, E: 5, R: 3 })).toBe('R');
    expect(next('Karma', 16, { Q: 5, W: 3, E: 5, R: 4 })).toBeNull();
    // El rango 4 de una básica pide nivel 7: al 6 toca otra.
    expect(next('Jayce', 6, { Q: 3, W: 1, E: 1, R: 1 })).toBe('W');
    expect(next('Jayce', 11, { Q: 5, W: 4, E: 1, R: 1 })).toBe('Q');
    expect(next('Udyr', 6, { Q: 3, W: 1, E: 1, R: 0 })).toBe('W');
    expect(next('Udyr', 7, { Q: 3, W: 2, E: 1, R: 0 })).toBe('Q');
    expect(next('Aphelios', 6, { Q: 1, W: 1, E: 1, R: 0 })).toBeNull();
    expect(next('Ahri', 6, { Q: 3, W: 1, E: 1, R: 0 })).toBe('R');
  });
});

describe('recomendación de bloqueos', () => {
  const champ = (key: string) => ({ id: key, key, name: key, tags: [], info: { attack: 5, defense: 5, magic: 5, difficulty: 5 } }) as unknown as Champ;
  const entry = (key: string, winRate: number, pickRate: number, tier = 2) => ({ champ: champ(key), winRate, pickRate, tier });
  const pool = [entry('fuerte', 0.53, 0.12, 1), entry('normal', 0.5, 0.05), entry('nemesis', 0.5, 0.05), entry('mio', 0.54, 0.15, 1)];

  it('prioriza a quien más gana y sale, sin los ya ocupados ni tu campeón', () => {
    const out = recommendBans(pool, { exclude: new Set(['fuerte']), main: champ('mio') });
    expect(out.map((b) => b.champ.key)).not.toContain('fuerte');
    expect(out.map((b) => b.champ.key)).not.toContain('mio');
    expect(recommendBans(pool, { exclude: new Set() })[0].champ.key).toBe('mio');
  });

  it('sube al que le gana de verdad a tu campeón y lo explica', () => {
    const out = recommendBans(pool, { exclude: new Set(), main: champ('mio'), mainCounters: { nemesis: { play: 2000, winRate: 0.44 }, normal: { play: 2000, winRate: 0.56 } } });
    expect(out[0].champ.key).toBe('nemesis');
    expect(out[0].reason).toContain('56.0%');
  });
});
