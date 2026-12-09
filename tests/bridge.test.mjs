import { describe, expect, it } from 'vitest';
import { createBridge, parseEog, parseHistory, parseLive } from '../bridge/core.mjs';

const eogBlock = {
  gameId: 777,
  gameLength: 1834,
  gameType: 'CUSTOM_GAME',
  teams: [
    {
      teamId: 100,
      isWinningTeam: false,
      players: [{ riotIdGameName: 'Kaiser', riotIdTagLine: 'LAS', championId: 122, stats: { CHAMPIONS_KILLED: 3, NUM_DEATHS: 7, ASSISTS: 2, MINIONS_KILLED: 150, NEUTRAL_MINIONS_KILLED: 10, GOLD_EARNED: 9000, TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: 14000 } }],
    },
    {
      teamId: 200,
      isWinningTeam: true,
      players: [{ riotIdGameName: 'Lunita', riotIdTagLine: 'LAS', championId: 103, stats: { CHAMPIONS_KILLED: 9, NUM_DEATHS: 1, ASSISTS: 4 } }],
    },
  ],
};

const liveData = (events = []) => ({
  activePlayer: { riotId: 'Kaiser#LAS' },
  allPlayers: [
    { riotId: 'Kaiser#LAS', championName: 'Darius', rawChampionName: 'game_character_displayname_Darius', team: 'ORDER', scores: { kills: 3, deaths: 7, assists: 2, creepScore: 160 } },
    { riotId: 'Lunita#LAS', championName: 'Ahri', rawChampionName: 'game_character_displayname_Ahri', team: 'CHAOS', scores: { kills: 9, deaths: 1, assists: 4, creepScore: 200 } },
  ],
  events: { Events: events },
  gameData: { gameTime: 1800.5, gameMode: 'CLASSIC' },
});

describe('lectura del cliente de LoL', () => {
  it('interpreta el bloque de fin de partida', () => {
    const r = parseEog(eogBlock);
    expect(r.winnerTeam).toBe(200);
    expect(r.isCustom).toBe(true);
    expect(r.gameId).toBe('777');
    expect(r.players[0]).toMatchObject({ riotId: 'Kaiser#LAS', championKey: '122', team: 100, k: 3, d: 7, a: 2, cs: 160, gold: 9000, damage: 14000 });
    expect(parseEog({ teams: [] })).toBeNull();
    expect(parseEog(null)).toBeNull();
  });

  it('interpreta una partida del historial local', () => {
    const r = parseHistory({
      gameId: 5,
      gameType: 'CUSTOM_GAME',
      gameDuration: 1500,
      teams: [{ teamId: 100, win: 'Win' }, { teamId: 200, win: 'Fail' }],
      participantIdentities: [{ participantId: 1, player: { gameName: 'Kaiser', tagLine: 'LAS' } }, { participantId: 2, player: { gameName: 'Lunita', tagLine: 'LAS' } }],
      participants: [
        { participantId: 1, teamId: 100, championId: 122, stats: { win: true, kills: 5, deaths: 2, assists: 1, totalMinionsKilled: 100, neutralMinionsKilled: 4, goldEarned: 8000 } },
        { participantId: 2, teamId: 200, championId: 103, stats: { win: false, kills: 2, deaths: 5, assists: 0 } },
      ],
    });
    expect(r.winnerTeam).toBe(100);
    expect(r.players[0]).toMatchObject({ riotId: 'Kaiser#LAS', k: 5, cs: 104 });
  });

  it('deduce el equipo ganador del evento GameEnd, que es relativo al jugador local', () => {
    expect(parseLive(liveData()).winnerTeam).toBeNull();
    expect(parseLive(liveData([{ EventName: 'GameEnd', Result: 'Lose' }])).winnerTeam).toBe(200);
    expect(parseLive(liveData([{ EventName: 'GameEnd', Result: 'Win' }])).winnerTeam).toBe(100);
    expect(parseLive(liveData()).players[1]).toMatchObject({ riotId: 'Lunita#LAS', team: 200, k: 9 });
  });
});

/** Cliente de LoL simulado: se le cambia la fase y responde como lo haría el real. */
function fakeClient() {
  const world = { open: true, phase: 'None', custom: true, gameId: 777, live: null, eog: null, history: null };
  const local = {
    async lcu(p) {
      if (!world.open) return { status: 0, json: null };
      if (p === '/lol-gameflow/v1/gameflow-phase') return { status: 200, json: world.phase };
      if (p === '/lol-summoner/v1/current-summoner') return { status: 200, json: { gameName: 'Kaiser', tagLine: 'LAS' } };
      if (p === '/lol-gameflow/v1/session') return { status: 200, json: { gameData: { isCustomGame: world.custom, gameId: world.gameId } } };
      if (p === '/lol-end-of-game/v1/eog-stats-block') return world.eog ? { status: 200, json: world.eog } : { status: 404, json: null };
      if (p.startsWith('/lol-match-history/v1/games/')) return world.history ? { status: 200, json: world.history } : { status: 404, json: null };
      return { status: 404, json: null };
    },
    async live() {
      return world.live ? { status: 200, json: world.live } : { status: 0, json: null };
    },
  };
  return { world, local };
}

describe('ciclo completo de una partida personalizada', () => {
  it('detecta el inicio, los participantes y el resultado por el bloque de fin de partida', async () => {
    const { world, local } = fakeClient();
    const bridge = createBridge({ local });
    try {
      await bridge.tick();
      expect(bridge.state.lcu).toMatchObject({ connected: true, phase: 'None', me: 'Kaiser#LAS' });

      world.phase = 'InProgress';
      world.live = liveData();
      await bridge.tick();
      expect(bridge.state.lcu).toMatchObject({ phase: 'InProgress', isCustom: true, gameId: '777' });
      expect(bridge.state.live.players).toHaveLength(2);
      expect(bridge.state.result).toBeNull();

      world.phase = 'WaitingForStats';
      world.live = null;
      await bridge.tick();
      expect(bridge.state.result).toBeNull(); // todavía no hay estadísticas

      world.phase = 'EndOfGame';
      world.eog = eogBlock;
      await bridge.tick();
      expect(bridge.state.result).toMatchObject({ gameId: '777', source: 'eog', winnerTeam: 200, isCustom: true });

      world.phase = 'None';
      await bridge.tick();
      expect(bridge.state.result.source).toBe('eog'); // no se pisa con otras fuentes
    } finally {
      bridge.stop();
    }
  });

  it('si se pierde la pantalla de resultados, recurre al historial local', async () => {
    const { world, local } = fakeClient();
    const bridge = createBridge({ local });
    try {
      world.phase = 'InProgress';
      world.live = liveData();
      await bridge.tick();
      world.phase = 'None';
      world.live = null;
      world.history = { gameId: 777, gameType: 'CUSTOM_GAME', teams: [{ teamId: 100, win: 'Win' }], participantIdentities: [], participants: [{ participantId: 1, teamId: 100, championId: 1, stats: { win: true } }] };
      await bridge.tick();
      expect(bridge.state.result).toMatchObject({ gameId: '777', source: 'history', winnerTeam: 100 });
    } finally {
      bridge.stop();
    }
  });

  it('con el cliente cerrado durante la partida, usa el evento GameEnd de la API en vivo', async () => {
    const { world, local } = fakeClient();
    const bridge = createBridge({ local });
    try {
      world.open = false;
      world.live = liveData();
      await bridge.tick();
      expect(bridge.state.lcu.connected).toBe(false);
      expect(bridge.state.live.players).toHaveLength(2);
      world.live = liveData([{ EventName: 'GameEnd', Result: 'Win' }]);
      await bridge.tick();
      world.live = null; // el juego se cierra
      await bridge.tick();
      expect(bridge.state.result).toMatchObject({ source: 'live', winnerTeam: 100, durationSec: 1801 });
      expect(bridge.state.result.players[0]).toMatchObject({ riotId: 'Kaiser#LAS', k: 3 });
    } finally {
      bridge.stop();
    }
  });

  it('solo responde a peticiones hechas desde este equipo', async () => {
    const { local } = fakeClient();
    const bridge = createBridge({ local });
    const call = async (host, url) => {
      const res = { statusCode: 0, headers: {}, body: '', setHeader() {}, end(b) { this.body = b; } };
      const handled = await bridge.handle({ url, headers: { host } }, res);
      return { handled, status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
    };
    try {
      expect((await call('localhost:5173', '/otra-cosa')).handled).toBe(false);
      expect((await call('evil.example', '/bridge/state')).status).toBe(403);
      const ok = await call('127.0.0.1:4173', '/bridge/state');
      expect(ok.status).toBe(200);
      expect(ok.body.lcu).toBeDefined();
    } finally {
      bridge.stop();
    }
  });
});

describe('clave de API', () => {
  it('se guarda y se quita en la carpeta de datos, validando el formato', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const saved = process.env.RIOT_API_KEY;
    delete process.env.RIOT_API_KEY;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexo-'));
    const { local } = fakeClient();
    const bridge = createBridge({ root, local });
    const post = (key) => bridge.request({ method: 'POST', pathname: '/bridge/riot/key', body: { key } });
    try {
      expect((await bridge.request({ pathname: '/bridge/state' })).body.riotKey).toBe(false);
      expect((await post('no-es-una-clave')).status).toBe(400);
      expect((await post('RGAPI-0123abcd-4567-89ab-cdef-0123456789ab')).status).toBe(200);
      expect((await bridge.request({ pathname: '/bridge/state' })).body.riotKey).toBe(true);
      expect((await post('')).status).toBe(200);
      expect((await bridge.request({ pathname: '/bridge/state' })).body.riotKey).toBe(false);
      expect((await bridge.request({ pathname: '/bridge/otra' })).status).toBe(404);
    } finally {
      bridge.stop();
      fs.rmSync(root, { recursive: true, force: true });
      if (saved) process.env.RIOT_API_KEY = saved;
    }
  });
});
