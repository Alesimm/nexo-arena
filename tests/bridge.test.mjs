import { describe, expect, it } from 'vitest';
import { createBridge, matchOnScreenAugments, parseChampSelect, parseEog, parseHistory, parseLcuMatchList, parseLcuRanked, parseLive, parseLobby, parseOpggAnalysis, parseOpggAramAugments, parseOpggLeaderboard, parseOpggProMatch, parseOpggSummonerProfile, parseOpggSynergies, parseOpggTierList } from '../bridge/core.mjs';
import { demoClock, demoGame } from '../bridge/demo.mjs';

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
  const world = { open: true, phase: 'None', custom: true, gameId: 777, lobby: null, champSelect: null, live: null, eog: null, history: null };
  const local = {
    async lcu(p) {
      if (!world.open) return { status: 0, json: null };
      if (p === '/lol-gameflow/v1/gameflow-phase') return { status: 200, json: world.phase };
      if (p === '/lol-summoner/v1/current-summoner') return { status: 200, json: { gameName: 'Kaiser', tagLine: 'LAS', puuid: 'p1', summonerLevel: 180, profileIconId: 29 } };
      if (p === '/lol-ranked/v1/current-ranked-stats') return { status: 200, json: { queues: [{ queueType: 'RANKED_SOLO_5x5', tier: 'EMERALD', division: 'II', leaguePoints: 64, wins: 30, losses: 20, isHotStreak: true }] } };
      if (p.startsWith('/lol-ranked/v1/ranked-stats/')) return { status: 200, json: { queues: [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', division: 'I', leaguePoints: 45, wins: 12, losses: 8 }] } };
      if (p === '/lol-champion-mastery/v1/local-player/champion-mastery') return { status: 200, json: [{ championId: 122, championLevel: 7, championPoints: 145000 }] };
      if (p.startsWith('/lol-match-history/v1/products/lol/current-summoner/matches')) return { status: 200, json: { games: { games: [{ gameId: 99, gameCreation: 1700000000000, gameDuration: 1500, queueId: 420, gameMode: 'CLASSIC', participants: [{ puuid: 'p1', championId: 122, stats: { win: true, kills: 8, deaths: 2, assists: 5, totalMinionsKilled: 180, neutralMinionsKilled: 10, goldEarned: 13000, totalDamageDealtToChampions: 24000, item0: 3071, item1: 3047 } }] }] } } };
      if (p === '/lol-lobby/v2/lobby') return world.lobby ? { status: 200, json: world.lobby } : { status: 404, json: null };
      if (p === '/lol-champ-select/v1/session') return world.champSelect ? { status: 200, json: world.champSelect } : { status: 404, json: null };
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

describe('marcador en vivo', () => {
  const raw = {
    activePlayer: { riotId: 'Kaiser#LAS', currentGold: 812.4, level: 9 },
    allPlayers: [
      { riotId: 'Kaiser#LAS', riotIdGameName: 'Kaiser', championName: 'Darius', rawChampionName: 'game_character_displayname_Darius', team: 'ORDER', level: 9, isDead: true, position: 'TOP', scores: { kills: 3, deaths: 1, assists: 2, creepScore: 120, wardScore: 4.5 }, items: [{ itemID: 3071, count: 1, price: 3000, slot: 1 }, { itemID: 1054, count: 1, price: 450, slot: 0 }], summonerSpells: { summonerSpellOne: { rawDisplayName: 'GeneratedTip_SummonerSpell_SummonerFlash_DisplayName' }, summonerSpellTwo: { rawDisplayName: 'GeneratedTip_SummonerSpell_SummonerTeleport_DisplayName' } } },
      { riotId: 'Lunita#LAS', riotIdGameName: 'Lunita', championName: 'Ahri', rawChampionName: 'game_character_displayname_Ahri', team: 'CHAOS', level: 8, isDead: false, position: '', scores: { kills: 1, deaths: 3, assists: 0, creepScore: 100 }, items: [{ itemID: 1056, count: 1, price: 400, slot: 0 }] },
    ],
    events: {
      Events: [
        { EventName: 'TurretKilled', EventTime: 700, TurretKilled: 'Turret_T2_L_03_A', KillerName: 'Minion_T100' },
        { EventName: 'TurretKilled', EventTime: 800, TurretKilled: 'Turret_T1_C_05_A', KillerName: 'Lunita' },
        { EventName: 'DragonKill', EventTime: 600, DragonType: 'Fire', KillerName: 'Kaiser' },
        { EventName: 'BaronKill', EventTime: 1300, KillerName: 'Lunita' },
        { EventName: 'DragonKill', EventTime: 900, DragonType: 'Water', KillerName: 'Desconocido' },
      ],
    },
    gameData: { gameTime: 1320, gameMode: 'CLASSIC' },
  };

  it('resume jugadores, oro en objetos y objetivos por equipo', () => {
    const live = parseLive(raw);
    expect(live.players[0]).toMatchObject({ level: 9, dead: true, position: 'TOP', itemGold: 3450, spells: ['SummonerFlash', 'SummonerTeleport'] });
    expect(live.players[0].items.map((i) => i.id)).toEqual([1054, 3071]); // ordenados por casilla
    expect(live.players[1].position).toBeNull();
    expect(live.active).toEqual({ gold: 812.4, level: 9 });
    expect(live.teams.blue).toMatchObject({ kills: 3, gold: 3450, towers: 1, dragons: ['Fire'], barons: 0 });
    // La torre T1 es azul: el punto es del rojo aunque el nombre del asesino no ayude.
    expect(live.teams.red).toMatchObject({ kills: 1, gold: 400, towers: 1, dragons: [], barons: 1 });
    expect(live.feed.map((e) => e.kind)).toEqual(['tower', 'tower', 'dragon', 'baron']);
  });

  it('la partida simulada es coherente y avanza con el reloj', () => {
    const early = parseLive(demoGame(300));
    const late = parseLive(demoGame(1790));
    expect(early.players).toHaveLength(10);
    expect(late.teams.blue.kills + late.teams.red.kills).toBeGreaterThan(early.teams.blue.kills + early.teams.red.kills);
    expect(late.teams.blue.gold).toBeGreaterThan(early.teams.blue.gold);
    expect(late.teams.blue.towers + late.teams.red.towers).toBe(11);
    expect(late.teams.blue.dragons.length + late.teams.red.dragons.length).toBe(5);
    expect(late.winnerTeam).toBeNull(); // nunca produce un resultado registrable
    const kills = late.players.reduce((s, p) => s + p.k, 0);
    const deaths = late.players.reduce((s, p) => s + p.d, 0);
    expect(kills).toBe(deaths);
    expect(demoClock(0, 0)).toBe(240);
    expect(demoClock(0, 10000)).toBe(320);
  });

  it('la simulación se activa y se apaga sin tocar el estado real', async () => {
    const { local } = fakeClient();
    const bridge = createBridge({ local });
    const state = async () => (await bridge.request({ pathname: '/bridge/state' })).body;
    try {
      expect((await state()).demo).toBe(false);
      await bridge.request({ method: 'POST', pathname: '/bridge/demo', body: { on: true } });
      const on = await state();
      expect(on.demo).toBe(true);
      expect(on.live.players).toHaveLength(10);
      expect(bridge.state.live).toBeNull();
      await bridge.request({ method: 'POST', pathname: '/bridge/demo', body: { on: false } });
      expect((await state()).live).toBeNull();
    } finally {
      bridge.stop();
    }
  });
});

describe('lectura de sala (lobby LCU)', () => {
  it('interpreta una sala personalizada con equipos, espectadores y filtra bots', () => {
    const parsed = parseLobby({
      gameConfig: {
        isCustom: true,
        mapId: 11,
        customTeam100: [
          { riotIdGameName: 'Kaiser', riotIdTagLine: 'LAS', puuid: 'p1', isBot: false },
          { summonerName: 'Bot Malphite', isBot: true },
        ],
        customTeam200: [{ riotIdGameName: 'Lunita', riotIdTagLine: 'LAS', puuid: 'p2', isBot: false }],
        customSpectators: [{ riotIdGameName: 'Arbitro', riotIdTagLine: 'LAS', isBot: false }],
      },
    });
    expect(parsed).toMatchObject({
      isCustom: true,
      mapId: 11,
      queueName: 'Personalizada',
      players: [
        { riotId: 'Kaiser#LAS', puuid: 'p1', team: 100, bot: false },
        { riotId: 'Lunita#LAS', puuid: 'p2', team: 200, bot: false },
      ],
      spectators: [{ riotId: 'Arbitro#LAS', puuid: undefined, team: 100, bot: false }],
    });
    expect(parseLobby(null)).toBeNull();
    expect(parseLobby({ gameConfig: { isCustom: true, customTeam100: [], customTeam200: [] } })).toBeNull();
  });

  it('expone state.lobby durante la fase Lobby y lo limpia al salir', async () => {
    const { world, local } = fakeClient();
    const bridge = createBridge({ local });
    try {
      world.phase = 'Lobby';
      world.lobby = {
        gameConfig: {
          isCustom: true,
          mapId: 11,
          customTeam100: [{ riotIdGameName: 'Kaiser', riotIdTagLine: 'LAS' }],
          customTeam200: [{ riotIdGameName: 'Lunita', riotIdTagLine: 'LAS' }],
        },
      };
      await bridge.tick();
      expect(bridge.state.lobby).toMatchObject({ isCustom: true, mapId: 11 });
      expect(bridge.state.lobby.players).toHaveLength(2);

      world.phase = 'None';
      await bridge.tick();
      expect(bridge.state.lobby).toBeNull();
    } finally {
      bridge.stop();
    }
  });
});

describe('selección de campeones (ChampSelect LCU) y diagnóstico', () => {
  it('interpreta picks, preselecciones, bans y cruce de Riot ID con gameflow session', () => {
    const cs = parseChampSelect(
      {
        isCustomGame: true,
        localPlayerCellId: 0,
        timer: { phase: 'BAN_PICK', adjustedTimeLeftInPhase: 24500 },
        bans: { myTeamBans: [157, 0], theirTeamBans: [238] },
        actions: [[{ type: 'pick', actorCellId: 0, championId: 122, completed: true }]],
        myTeam: [
          { cellId: 0, puuid: 'p1', championId: 122, assignedPosition: 'top', spell1Id: 4, spell2Id: 12 },
          { cellId: 1, puuid: 'p2', championId: 0, championPickIntent: 103, assignedPosition: 'middle', spell1Id: 4, spell2Id: 14 },
        ],
        theirTeam: [{ cellId: 5, puuid: 'p3', championId: 86, assignedPosition: 'top', spell1Id: 4, spell2Id: 14 }],
      },
      {
        gameData: {
          isCustomGame: false,
          queue: { id: 420, gameMode: 'CLASSIC' },
          teamOne: [
            { puuid: 'p1', riotIdGameName: 'Kaiser', riotIdTagLine: 'LAS' },
            { puuid: 'p2', riotIdGameName: 'Lunita', riotIdTagLine: 'LAS' },
          ],
          teamTwo: [{ puuid: 'p3', riotIdGameName: 'ElTanque', riotIdTagLine: 'LAS' }],
        },
      },
    );
    expect(cs).toMatchObject({
      isCustom: true,
      queueId: 420,
      queueName: 'Personalizada',
      phase: 'BAN_PICK',
      timeLeftSec: 25,
      localCellId: 0,
      bans: { myTeam: ['157'], theirTeam: ['238'] },
    });
    const rankedCs = parseChampSelect(
      { isCustomGame: false, localPlayerCellId: 0, myTeam: [{ cellId: 0, championId: 122, assignedPosition: 'top' }], theirTeam: [] },
      { gameData: { isCustomGame: false, queue: { id: 420, gameMode: 'CLASSIC' } } },
    );
    expect(rankedCs).toMatchObject({ isCustom: false, queueId: 420, queueName: 'Solo/Dúo' });
    expect(cs.myTeam[0]).toMatchObject({ riotId: 'Kaiser#LAS', championKey: '122', completed: true, position: 'TOP' });
    expect(cs.myTeam[1]).toMatchObject({ riotId: 'Lunita#LAS', championKey: '103', completed: false, position: 'MIDDLE' });
    expect(cs.theirTeam[0]).toMatchObject({ riotId: 'ElTanque#LAS', championKey: '86' });
    expect(parseChampSelect(null)).toBeNull();
  });

  it('expone state.champSelect en fase ChampSelect y rellena diagnostics', async () => {
    const { world, local } = fakeClient();
    const bridge = createBridge({ local, opgg: null });
    try {
      world.phase = 'ChampSelect';
      world.champSelect = {
        timer: { phase: 'PLANNING', adjustedTimeLeftInPhase: 10000 },
        myTeam: [{ cellId: 0, championId: 122, assignedPosition: 'top' }],
        theirTeam: [],
      };
      await bridge.tick();
      expect(bridge.state.champSelect).toMatchObject({ phase: 'PLANNING', timeLeftSec: 10 });
      const snap = (await bridge.request({ pathname: '/bridge/state' })).body;
      expect(snap.diagnostics.lcuLastOkAt).toBeTypeOf('number');
      expect(snap.diagnostics.riotCacheSize).toBe(0);

      world.phase = 'None';
      await bridge.tick();
      expect(bridge.state.champSelect).toBeNull();

      const noKey = await bridge.request({ method: 'POST', pathname: '/bridge/riot/scout', body: { region: 'LAS', players: [{ riotId: 'Kaiser#LAS' }] } });
      expect(noKey.status).toBe(412);

      // Perfil personal LCU sin clave de API
      const me = await bridge.request({ pathname: '/bridge/lcu/me' });
      expect(me.status).toBe(200);
      expect(me.body).toMatchObject({ riotId: 'Kaiser#LAS', level: 180, solo: { tier: 'EMERALD', rank: 'II', lp: 64, hotStreak: true } });
      expect(me.body.mastery[0]).toMatchObject({ championKey: '122', level: 7, points: 145000 });
      expect(me.body.matches[0]).toMatchObject({ id: '99', win: true, k: 8, d: 2, a: 5, cs: 190, items: [3071, 3047] });

      // Scouting de oponente vía LCU usando puuid (sin clave de Riot)
      const lcuScout = await bridge.request({
        method: 'POST',
        pathname: '/bridge/riot/scout',
        body: { region: 'LAS', players: [{ riotId: 'Rival#LAS', puuid: 'p-rival' }] },
      });
      expect(lcuScout.status).toBe(200);
      expect(lcuScout.body.source).toBe('lcu');
      expect(lcuScout.body.results['rival#las'].solo).toMatchObject({ tier: 'GOLD', rank: 'I', lp: 45 });

      expect(parseLcuRanked({ queues: [{ queueType: 'RANKED_SOLO_5x5', tier: 'NONE' }] }).solo).toBeNull();
      expect(parseLcuMatchList(null)).toEqual([]);
    } finally {
      bridge.stop();
    }
  });
});

describe('builds reales OP.GG MCP', () => {
  it('parsea core items, botas, iniciales, hechizos, runas, habilidades, resumen y counters', () => {
    const sample = [
      'LolGetChampionAnalysis("CAMILLE","TOP",Data(',
      'AverageStats(12400,0.518,0.062,0.041,2.31,2,14),',
      'Counter(122,"Darius",820,360),Counter(24,"Jax",610,275),',
      'CoreItems([3078,3074,3053],["Trinidad","Hidra","Sterak"],4100,2214,0.34),',
      'CoreItems([3047],["Botas blindadas"],6200,3224,0.52),',
      'CoreItems([1055,2003],["Espada de Doran","Poción"],9100,4641,0.75),',
      'CoreItems([4,12],["Destello","Teleportar"],10500,5460,0.84),',
      'CoreItems([6333],["Baile de la Muerte"],1800,990,0.15),',
      'Runes(1,8000,"Precisión",[8005,9111,9104,8014],["a"],8400,"Valor",[8473,8451],["b"],[5005,5008,5011],["c"],8200,4346,0.66),',
      'Skills(["Q","W","E","Q","Q","R","Q","E","Q","E","R","E","E","W","W"],7100,3763,0.57),',
      'SkillMasteries(["Q","E","W"],9000,4770,0.72)))',
    ].join('');

    const parsed = parseOpggAnalysis(sample);
    expect(parsed).not.toBeNull();
    expect(parsed.source).toBe('opgg');
    expect(parsed.summary).toMatchObject({ games: 12400, winRate: 0.518, tier: 2 });
    expect(parsed.core).toMatchObject({ ids: [3078, 3074, 3053], play: 4100, win: 2214 });
    expect(parsed.boots).toMatchObject({ ids: [3047] });
    expect(parsed.starter).toMatchObject({ ids: [1055, 2003] });
    expect(parsed.spells).toEqual([4, 12]);
    expect(parsed.extraItems).toEqual([6333]);
    expect(parsed.runes).toMatchObject({ primaryStyleId: 8000, primaryIds: [8005, 9111, 9104, 8014], secondaryStyleId: 8400, secondaryIds: [8473, 8451] });
    expect(parsed.skills).toMatchObject({ priority: ['Q', 'E', 'W'] });
    expect(parsed.skills.order.slice(0, 6)).toEqual(['Q', 'W', 'E', 'Q', 'Q', 'R']);
    expect(parsed.counters).toHaveLength(2);
    expect(parsed.counters[0]).toMatchObject({ championId: '122', name: 'Darius', play: 820, win: 360 });
    expect(parseOpggAnalysis('')).toBeNull();
    expect(parseOpggAnalysis(null)).toBeNull();
  });

  it('parsea tier list por línea y sinergias reales de OP.GG', () => {
    const tierText = 'LolListLaneMetaChampions("es_ES","all",Data(Positions([Jungle("Lee Sin",false,5794,2884,43024,0.5,0.2,0.97,0.31,3.06,1,1,1,11),Top("Malphite",false,1997,1060,8490,0.53,0.07,0.8,0.16,2.53,1,1,1,1)])))';
    const tiers = parseOpggTierList(tierText);
    expect(tiers).toHaveLength(2);
    expect(tiers[0]).toMatchObject({ position: 'JUNGLE', name: 'Lee Sin', play: 5794, win: 2884, tier: 1, rank: 1 });
    expect(tiers[1]).toMatchObject({ position: 'TOP', name: 'Malphite', tier: 1 });
    expect(parseOpggTierList('')).toEqual([]);

    const synText = 'LolGetChampionSynergies("Darius","top","jungle","es_ES",Data([Synergie(122,"Darius","TOP",64,"Lee Sin","JUNGLE",1,0,831,419,0.5,SynergyTierData(1,2,2,1))]))';
    const syns = parseOpggSynergies(synText);
    expect(syns).toHaveLength(1);
    expect(syns[0]).toMatchObject({ allyName: 'Darius', championId: '64', name: 'Lee Sin', play: 831, win: 419, tier: 1 });
    expect(parseOpggSynergies(null)).toEqual([]);

    // ARAM AverageStats (6 campos sin ban_rate) + aumentos ARAM Caos + banca en ChampSelect
    const aramParsed = parseOpggAnalysis('LolGetChampionAnalysis("Ahri",Data(Summary(AverageStats(440,0.5,0.09,3.4,3,74))))');
    expect(aramParsed?.summary).toMatchObject({ games: 440, winRate: 0.5, kda: 3.4, tier: 3, rank: 74, banRate: 0 });

    const augs = parseOpggAramAugments('LolListAramAugments("es_ES",103,Data([Augment(1136,"A cachetazo limpio","Ganas <status>fuerza</status>.",1,85.5,0.21)]))');
    expect(augs).toHaveLength(1);
    expect(augs[0]).toMatchObject({ id: 1136, name: 'A cachetazo limpio', desc: 'Ganas fuerza.', tier: 1 });

    const aramCs = parseChampSelect({
      benchEnabled: true,
      benchChampions: [{ championId: 103 }, { championId: 99 }],
      localPlayerCellId: 0,
      myTeam: [{ cellId: 0, championId: 122 }],
      theirTeam: [],
    });
    expect(aramCs).toMatchObject({ benchEnabled: true, gameMode: 'ARAM', benchChampions: ['103', '99'] });

    const profText = 'LolGetSummonerProfile(Data(Summoner("https://opgg-static.akamaized.net/meta/images/profile_icons/profileIcon6.jpg",946,[LeagueStat("SOLORANKED",TierInfo("DIAMOND",1,75),448,371,true),LeagueStat("FLEXRANKED",TierInfo(null,null,null),null,null,false)],MostChampions([ChampionStat(777,63,31,32,304,275,365,14300)]))))';
    const prof = parseOpggSummonerProfile(profText, '777');
    expect(prof).not.toBeNull();
    expect(prof?.level).toBe(946);
    expect(prof?.solo).toMatchObject({ tier: 'DIAMOND', rank: 'I', lp: 75, wins: 448, losses: 371, hotStreak: true });
    expect(prof?.champStats).toMatchObject({ championKey: '777', play: 63, win: 31, avgCs: 227 });
    expect(parseOpggSummonerProfile('')).toBeNull();

    const lb = parseOpggLeaderboard('LolListChampionLeaderboard("KR","887",[Leaderboard(1,Summoner(93131865,"a","b","c","automatic world","KR9","","","https://img/p.jpg",340,"2026-12-14",[LeagueStat("SOLORANKED",TierInfo("MASTER",1,1143,null,"",""),959,940,false)]))])');
    expect(lb).toHaveLength(1);
    expect(lb[0]).toMatchObject({ rank: 1, gameName: 'automatic world', tagLine: 'KR9', tier: 'MASTER', lp: 1143 });

    const pm = parseOpggProMatch('LolListSummonerMatches(Data([GameHistory("id1","2026-12-13T10:23:06+09:00",[Participant(Summoner("automatic world"),887,"BLUE","TOP",[3158,3157,4645,4633,3089],Stats(7,6,7,"WIN"))])]))', '887');
    expect(pm).toMatchObject({ championKey: '887', items: [3158, 3157, 4645, 4633, 3089], k: 7, d: 6, a: 7, win: true });

    // Calibración D..S con atípicos sin muestra (pop=0, perf=170) + emparejamiento OCR bilingüe en pantalla
    const mixedRaw = [
      'LolListAramAugments("es_ES",8,Data([',
      'Augment(1,"Destreza","Vel ataque",2,170.0,0.0),',
      'Augment(2,"Mano del Barón","Poder adaptativo",3,92.5,0.12),',
      'Augment(3,"Reina del baile","Celeridad",2,84.0,0.10),',
      'Augment(4,"Algidez","Ralentiza",1,74.0,0.09),',
      'Augment(5,"Omnialma","Alma dragón",3,65.0,0.08),',
      'Augment(6,"Flujo débil","Poco útil",1,42.0,0.06)',
      ']))',
    ].join('');
    const calibrated = parseOpggAramAugments(mixedRaw, 20);
    const hand = calibrated.find((a) => a.id === 2);
    const outlier = calibrated.find((a) => a.id === 1);
    const weak = calibrated.find((a) => a.id === 6);
    expect(hand?.tierLabel).toBe('S');
    expect(outlier?.lowSample).toBe(true);
    expect(outlier?.tier).toBeGreaterThanOrEqual(3); // Nunca S con pop=0
    expect(weak?.tierLabel).toBe('D');

    const withEn = calibrated.map((a) => ({ ...a, nameEn: a.id === 2 ? 'Hand of Baron' : a.id === 3 ? 'Dance Queen' : a.name }));
    const ocrMatch = matchOnScreenAugments(
      [
        { cx: 0.25, cy: 0.41, text: 'Hand of Baron' },
        { cx: 0.50, cy: 0.41, text: 'Reina del baile' },
        { cx: 0.75, cy: 0.41, text: 'Destreza' },
      ],
      withEn,
    );
    expect(ocrMatch).not.toBeNull();
    expect(ocrMatch?.cards).toHaveLength(3);
    expect(ocrMatch?.cards[0]).toMatchObject({ tierLabel: 'S', bestPick: true });
    expect(matchOnScreenAugments([{ cx: 0.25, cy: 0.41, text: 'Hand of Baron' }], withEn)).toBeNull();

    // Filas con nombre/desc null en OP.GG se conservan para enlazarlas con CommunityDragon
    const withNulls = parseOpggAramAugments(
      'LolListAramAugments("en_US",53,Data([Augment(1032,null,null,5,94.88,0.01),Augment(1028,"Erosion","Damaging enemies adds a stacking Armor and Magic Resist shred",3,75.1,0.22),Augment(1026,"Don\'t Blink","Gain bonus damage per Move Speed you have more than enemies",3,72.0,0.18)]))',
      20,
    );
    expect(withNulls.find((a) => a.id === 1032)).toBeDefined();
    // Emparejamiento por fragmentos de descripción cuando el título queda recortado
    const descMatch = matchOnScreenAugments(
      [
        { cx: 0.25, cy: 0.36, text: 'Damaging enemies adds stacking Armor and Magic Resist shred' },
        { cx: 0.75, cy: 0.37, text: 'Gain bonus damage per Move Speed more than enemies' },
      ],
      withNulls.map((a) => ({ ...a, nameEn: a.name, descEn: a.desc })),
    );
    expect(descMatch).not.toBeNull();
    expect(descMatch?.cards).toHaveLength(2);
  });
});
