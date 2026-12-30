import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bridgeKey, type BridgeState } from '../src/bridge/client';

const state = (change: Partial<BridgeState> = {}): BridgeState =>
  ({
    lcu: { connected: true, phase: 'InProgress', isCustom: false, gameId: '1', me: 'Yo#LAS' },
    lobby: null,
    champSelect: null,
    live: { gameTime: 100, players: [{}, {}] },
    result: null,
    demo: false,
    ...change,
  }) as unknown as BridgeState;

describe('ventana dormida', () => {
  it('no se despierta porque avance el reloj de la partida', () => {
    expect(bridgeKey(state({ live: { gameTime: 101, players: [{}, {}] } } as never))).toBe(bridgeKey(state()));
  });

  it('sí se entera de lo importante: fin de partida, resultado o cambio de fase', () => {
    const base = bridgeKey(state());
    expect(bridgeKey(state({ live: null }))).not.toBe(base);
    expect(bridgeKey(state({ result: { gameId: '1', at: 5 } } as never))).not.toBe(base);
    expect(bridgeKey(state({ lcu: { connected: true, phase: 'EndOfGame' } } as never))).not.toBe(base);
  });

  it('en la selección ignora la cuenta atrás, pero no los picks', () => {
    const select = (timeLeftSec: number, championKey: string) => bridgeKey(state({ live: null, champSelect: { timeLeftSec, myTeam: [{ championKey }] } } as never));
    expect(select(30, '103')).toBe(select(29, '103'));
    expect(select(30, '103')).not.toBe(select(30, '238'));
  });
});

describe('parche guardado', () => {
  const store = new Map<string, string>();
  const calls: string[] = [];
  let latest = '16.24.1';

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    store.clear();
    calls.length = 0;
    latest = '16.24.1';
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout, setInterval, clearInterval, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      const body = url.endsWith('versions.json') ? [latest] : { data: { Ahri: { id: 'Ahri', key: '103', name: 'Ahri' } } };
      return { ok: true, json: async () => body };
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('la primera vez pregunta la versión y la recuerda', async () => {
    const { loadChampions } = await import('../src/data/ddragon');
    expect((await loadChampions('es_MX')).version).toBe('16.24.1');
    expect(calls[0]).toContain('versions.json');
    expect(store.get('veyralol/parche')).toBe('16.24.1');
  });

  it('después arranca con lo guardado y detecta el parche nuevo por detrás', async () => {
    store.set('veyralol/parche', '16.24.1');
    latest = '17.1.1';
    const { loadChampions } = await import('../src/data/ddragon');
    expect((await loadChampions('es_MX')).version).toBe('16.24.1');
    expect(calls[0]).toContain('/cdn/16.24.1/');
    await vi.advanceTimersByTimeAsync(10);
    expect(store.get('veyralol/parche')).toBe('17.1.1');
    expect((await loadChampions('es_MX')).version).toBe('17.1.1');
  });
});
