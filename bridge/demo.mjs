// Partida simulada con el mismo formato que la Live Client Data API del juego. Sirve para
// previsualizar el panel en vivo y el overlay sin estar en una partida; nunca genera resultados.

function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// riotId, id del campeón, nombre visible, equipo, posición, súbditos por minuto, peso en asesinatos, compra [id, precio]
const ROSTER = [
  ['Kaiser#LAS', 'Darius', 'Darius', 'ORDER', 'TOP', 7.1, 2, [[1054, 450], [3047, 1200], [3071, 3000], [3053, 3200], [3742, 2900], [3065, 2700]]],
  ['Sombra#LAS', 'LeeSin', 'Lee Sin', 'ORDER', 'JUNGLE', 5.4, 3, [[1101, 450], [3111, 1250], [6692, 2900], [3071, 3000], [6333, 3300], [3156, 3100]]],
  ['Volcán#LAS', 'Ahri', 'Ahri', 'ORDER', 'MIDDLE', 7.6, 3, [[1056, 400], [3020, 1100], [6655, 2750], [4645, 3200], [3157, 3250], [3089, 3500]]],
  ['Nocturna#LAS', 'Jinx', 'Jinx', 'ORDER', 'BOTTOM', 8.0, 3, [[1055, 450], [3006, 1100], [6672, 3100], [3085, 2650], [3031, 3450], [3036, 3100]]],
  ['Brisa#LAS', 'Nami', 'Nami', 'ORDER', 'UTILITY', 1.0, 1, [[3865, 400], [3158, 900], [6617, 2200], [3504, 2200], [3107, 2300], [3222, 2300]]],
  ['ElTanque#LAS', 'Ornn', 'Ornn', 'CHAOS', 'TOP', 6.6, 1, [[1054, 450], [3047, 1200], [3068, 2700], [3075, 2450], [3143, 2700], [2502, 2800]]],
  ['Halcón#LAS', 'Vi', 'Vi', 'CHAOS', 'JUNGLE', 5.2, 3, [[1101, 450], [3047, 1200], [3071, 3000], [3053, 3200], [3742, 2900], [3156, 3100]]],
  ['Lunita#LAS', 'Syndra', 'Syndra', 'CHAOS', 'MIDDLE', 7.9, 3, [[1056, 400], [3020, 1100], [6655, 2750], [4645, 3200], [3089, 3500], [3135, 3000]]],
  ['Flechazo#LAS', 'Caitlyn', 'Caitlyn', 'CHAOS', 'BOTTOM', 8.2, 3, [[1055, 450], [3006, 1100], [3031, 3450], [3094, 2650], [3036, 3100], [3072, 3400]]],
  ['Pixelito#LAS', 'Lulu', 'Lulu', 'CHAOS', 'UTILITY', 0.9, 1, [[3865, 400], [3158, 900], [3504, 2200], [6616, 2250], [3107, 2300], [3222, 2300]]],
];

const SPELLS = {
  TOP: ['SummonerFlash', 'SummonerTeleport'],
  JUNGLE: ['SummonerFlash', 'SummonerSmite'],
  MIDDLE: ['SummonerFlash', 'SummonerDot'],
  BOTTOM: ['SummonerFlash', 'SummonerHeal'],
  UTILITY: ['SummonerFlash', 'SummonerExhaust'],
};

const START = 240;
const END = 1800;
const name = (i) => ROSTER[i][0].split('#')[0];

/** Todos los eventos de la partida simulada, generados una sola vez con semilla fija. */
function buildEvents() {
  const rnd = mulberry(20260);
  const pickWeighted = (idx) => {
    const total = idx.reduce((s, i) => s + ROSTER[i][6], 0);
    let r = rnd() * total;
    for (const i of idx) if ((r -= ROSTER[i][6]) <= 0) return i;
    return idx[0];
  };
  const order = [0, 1, 2, 3, 4];
  const chaos = [5, 6, 7, 8, 9];
  const events = [{ EventName: 'GameStart', EventTime: 0 }, { EventName: 'MinionsSpawning', EventTime: 65 }];
  for (let t = 150 + rnd() * 40; t < END; t += 28 + rnd() * 44) {
    const blue = rnd() < 0.56;
    const [mine, theirs] = blue ? [order, chaos] : [chaos, order];
    const killer = pickWeighted(mine);
    const victim = theirs[Math.floor(rnd() * 5)];
    const assisters = mine.filter((i) => i !== killer && rnd() < 0.38).map(name);
    events.push({ EventName: 'ChampionKill', EventTime: t, KillerName: name(killer), VictimName: name(victim), Assisters: assisters });
  }
  const jungler = () => name(rnd() < 0.6 ? 1 : 6);
  ['Fire', 'Water', 'Earth', 'Fire', 'Elder'].forEach((DragonType, i) => events.push({ EventName: 'DragonKill', EventTime: 300 + i * 305 + rnd() * 40, DragonType, KillerName: jungler(), Stolen: 'False' }));
  for (let i = 0; i < 3; i++) events.push({ EventName: 'HordeKill', EventTime: 500 + i * 6, KillerName: name(1) });
  events.push({ EventName: 'HeraldKill', EventTime: 905, KillerName: name(6), Stolen: 'False' });
  events.push({ EventName: 'BaronKill', EventTime: 1335, KillerName: name(1), Stolen: 'False' });
  const turrets = [
    [760, 'T2_L_03_A'], [840, 'T1_R_03_A'], [930, 'T2_C_05_A'], [1010, 'T2_R_03_A'], [1105, 'T1_L_03_A'],
    [1190, 'T2_L_02_A'], [1290, 'T2_C_04_A'], [1410, 'T2_C_03_A'], [1490, 'T1_C_05_A'], [1580, 'T2_R_02_A'], [1700, 'T2_C_02_A'],
  ];
  for (const [t, id] of turrets) events.push({ EventName: 'TurretKilled', EventTime: t, TurretKilled: `Turret_${id}`, KillerName: name(id.startsWith('T2') ? 3 : 8) });
  events.push({ EventName: 'InhibKilled', EventTime: 1740, InhibKilled: 'Barracks_T2_C1', KillerName: name(3) });
  return events.sort((a, b) => a.EventTime - b.EventTime).map((e, EventID) => ({ EventID, ...e }));
}

let cached = null;

/** Estado de la partida simulada en el segundo `t` (formato de /liveclientdata/allgamedata). */
export function demoGame(t) {
  cached ??= buildEvents();
  const events = cached.filter((e) => e.EventTime <= t);
  const tally = ROSTER.map(() => ({ k: 0, d: 0, a: 0, diedAt: -999 }));
  const byName = new Map(ROSTER.map((r, i) => [name(i), i]));
  for (const e of events) {
    if (e.EventName !== 'ChampionKill') continue;
    tally[byName.get(e.KillerName)].k++;
    const v = tally[byName.get(e.VictimName)];
    v.d++;
    v.diedAt = e.EventTime;
    for (const a of e.Assisters) tally[byName.get(a)].a++;
  }
  let activeGold = 0;
  const allPlayers = ROSTER.map(([riotId, id, display, team, position, csMin, , build], i) => {
    const s = tally[i];
    const level = Math.min(18, 1 + Math.floor(t / (position === 'UTILITY' ? 110 : 92)));
    const cs = Math.round(Math.max(0, t - 90) / 60 * csMin);
    const earned = 500 + Math.max(0, t - 110) * 2.04 + cs * 21 + s.k * 300 + s.a * 150;
    let spent = 0;
    const items = [];
    build.forEach(([itemID, price], slot) => {
      if (spent + price <= earned) {
        spent += price;
        items.push({ itemID, count: 1, price, slot, displayName: `Objeto ${itemID}`, canUse: false, consumable: false });
      }
    });
    items.push({ itemID: 3340, count: 1, price: 0, slot: 6, displayName: 'Centinela', canUse: true, consumable: false });
    if (i === 0) activeGold = Math.round(earned - spent);
    const [gameName, tagLine] = riotId.split('#');
    const respawn = 8 + level * 2.2;
    return {
      championName: display,
      rawChampionName: `game_character_displayname_${id}`,
      isBot: false,
      isDead: t - s.diedAt < respawn,
      respawnTimer: Math.max(0, respawn - (t - s.diedAt)),
      items,
      level,
      position,
      riotId,
      riotIdGameName: gameName,
      riotIdTagLine: tagLine,
      summonerName: gameName,
      scores: { kills: s.k, deaths: s.d, assists: s.a, creepScore: cs, wardScore: Math.round((t / 60) * (position === 'UTILITY' ? 2.1 : 0.6) * 10) / 10 },
      summonerSpells: {
        summonerSpellOne: { displayName: SPELLS[position][0], rawDisplayName: `GeneratedTip_SummonerSpell_${SPELLS[position][0]}_DisplayName` },
        summonerSpellTwo: { displayName: SPELLS[position][1], rawDisplayName: `GeneratedTip_SummonerSpell_${SPELLS[position][1]}_DisplayName` },
      },
      team,
    };
  });
  return {
    activePlayer: { riotId: ROSTER[0][0], riotIdGameName: name(0), riotIdTagLine: 'LAS', level: allPlayers[0].level, currentGold: activeGold },
    allPlayers,
    events: { Events: events },
    gameData: { gameMode: 'CLASSIC', gameTime: t, mapName: 'Map11', mapNumber: 11, mapTerrain: 'Default' },
  };
}

/** Reloj de la simulación: avanza 8 veces más rápido que una partida real y vuelve a empezar. */
export function demoClock(startedAt, now = Date.now()) {
  return START + (((now - startedAt) / 1000) * 8) % (END - START);
}
