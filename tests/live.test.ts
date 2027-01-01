import { describe, expect, it } from 'vitest';
import { analyzeMatchup, csBenchmark, pickRuneRecommendation, recommendBuildVariants, recommendItems, recommendMetaChampions, teamComposition } from '../src/core/builds';
import { classifyMatchWorth, classifyQueueMode, clock, csPerMin, fmtGold, goldLead, inventoryGold, killShare, laneLead, lanePairs, winChance } from '../src/core/live';
import { scoutPlayer } from '../src/core/scouting';
import type { PlayerStats } from '../src/core/stats';
import { defaultSettings, mergeSettings, type Player } from '../src/core/types';
import type { Champ } from '../src/data/ddragon';
import type { MetaItem, RuneRec } from '../src/data/meta';

const p = (team: number, position: string | null, itemGold: number, name: string) => ({ team, position, itemGold, name });

describe('panel en vivo', () => {
  it('empareja línea contra línea cuando el juego informa las posiciones', () => {
    const pairs = lanePairs([p(100, 'UTILITY', 800, 'b-sup'), p(100, 'TOP', 3000, 'b-top'), p(200, 'TOP', 2400, 'r-top'), p(200, 'UTILITY', 900, 'r-sup')]);
    expect(pairs.map((x) => [x.blue?.name, x.red?.name, x.role, x.goldDiff])).toEqual([
      ['b-top', 'r-top', 'TOP', 600],
      ['b-sup', 'r-sup', 'SUPPORT', -100],
    ]);
  });

  it('sin posiciones respeta el orden de la sala y admite equipos desiguales', () => {
    const pairs = lanePairs([p(100, null, 500, 'a'), p(200, null, 700, 'x'), p(100, null, 900, 'b')]);
    expect(pairs.map((x) => [x.blue?.name, x.red?.name, x.role])).toEqual([
      ['a', 'x', null],
      ['b', undefined, null],
    ]);
    expect(pairs[1].goldDiff).toBe(900);
    // Posiciones repetidas tampoco son fiables.
    expect(lanePairs([p(100, 'TOP', 0, 'a'), p(100, 'TOP', 0, 'b'), p(200, 'TOP', 0, 'x'), p(200, 'JUNGLE', 0, 'y')])[0].role).toBeNull();
  });

  it('formatea reloj, oro y ritmos', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(754.9)).toBe('12:34');
    expect(fmtGold(950)).toBe('950');
    expect(fmtGold(-1240)).toBe('1.2k');
    expect(csPerMin(150, 1200)).toBeCloseTo(7.5);
    expect(csPerMin(4, 60)).toBeNull();
    expect(killShare(3, 5, 16)).toBe(0.5);
    expect(killShare(0, 0, 0)).toBeNull();
    expect(goldLead(6000, 4000)).toEqual({ share: 0.6, diff: 2000 });
    expect(goldLead(0, 0).share).toBe(0.5);
  });

  it('el pronóstico usa la media de puntos internos y exige datos de ambos lados', () => {
    expect(winChance([1000, 1000], [1000])).toBe(0.5);
    expect(winChance([1200], [1000])!).toBeCloseTo(0.76, 2);
    expect(winChance([], [1000])).toBeNull();
  });
});

describe('ajustes', () => {
  it('completa los guardados por versiones anteriores sin perder lo que ya había', () => {
    const merged = mergeSettings({ groupName: 'Los de siempre', region: 'EUW', locale: 'es_ES', overlay: { hotkey: 'F9' } } as never);
    expect(merged.groupName).toBe('Los de siempre');
    expect(merged.overlay).toEqual({ ...defaultSettings().overlay, hotkey: 'F9' });
    expect(merged.match).toEqual(defaultSettings().match);
    expect(mergeSettings(undefined)).toEqual(defaultSettings());
  });
});

describe('scouting estilo Porofessor', () => {
  const player: Player = {
    id: 'p1',
    username: 'Kaiser',
    nickname: 'Kai',
    riotId: 'Kaiser#LAS',
    region: 'LAS',
    avatar: { kind: 'emblem', hue: 10 },
    favoriteChampions: ['Darius'],
    roles: ['TOP', 'JUNGLE'],
    skill: 7,
    rating: 1200,
    createdAt: 1,
  };
  const baseStats: PlayerStats = {
    playerId: 'p1',
    games: 6,
    wins: 5,
    losses: 1,
    winrate: 5 / 6,
    streak: 4,
    bestStreak: 4,
    kills: 40,
    deaths: 10,
    assists: 20,
    kdaGames: 6,
    kda: 6,
    mvps: 3,
    byRole: { TOP: { games: 5, wins: 4 } },
    byChampion: { Darius: { games: 4, wins: 3, k: 30, d: 6, a: 12 } },
    blue: { games: 3, wins: 3 },
    red: { games: 3, wins: 2 },
    form: [true, true, true, true, false, true],
    ratingHistory: [],
  };

  it('genera hasta 3 etiquetas priorizadas para un jugador destacado con su main', () => {
    const tags = scoutPlayer(player, baseStats, 'Darius', 'TOP');
    expect(tags).toHaveLength(3);
    expect(tags.map((t) => t.label)).toEqual(['Racha +4', 'Main 75%', 'KDA 6.0']);
    expect(tags.every((t) => t.tone === 'good')).toBe(true);
  });

  it('detecta 1.ª vez con un campeón, racha fría y off-role', () => {
    const cold: PlayerStats = { ...baseStats, streak: -3, kda: 1.8, mvps: 0, winrate: 0.33 };
    const tags = scoutPlayer(player, cold, 'Teemo', 'SUPPORT');
    expect(tags.map((t) => t.label)).toEqual(['Racha -3', '1.ª vez', 'Off-role']);
    expect(tags[0].tone).toBe('warn');
    expect(tags[1].tone).toBe('info');
    expect(tags[2].tone).toBe('warn');
  });

  it('devuelve vacío si el jugador no tiene partidas previas', () => {
    expect(scoutPlayer(player, { ...baseStats, games: 0 }, 'Darius', 'TOP')).toEqual([]);
    expect(scoutPlayer(undefined, undefined, 'Darius', 'TOP')).toEqual([]);
  });
});

describe('asistente de builds, composición y meta', () => {
  const mkChamp = (id: string, key: string, tags: string[], attack: number, magic: number, defense: number): Champ => ({
    id,
    key,
    name: id,
    title: '',
    blurb: '',
    tags,
    partype: 'Maná',
    info: { attack, magic, defense, difficulty: 4 },
    stats: {},
  });
  const mkItem = (id: number, name: string, gold: number, tags: string[]): MetaItem => ({
    id,
    name,
    plaintext: '',
    description: '',
    gold,
    purchasable: true,
    tags,
    maps: { '11': true, '12': true },
    into: [],
    from: [],
    stats: {},
  });

  it('detecta composición cargada de AD o AP y adapta botas/objetos situacionales', () => {
    const ahri = mkChamp('Ahri', '103', ['Mage', 'Assassin'], 3, 8, 4);
    const enemiesAp = [mkChamp('Syndra', '134', ['Mage'], 2, 9, 3), mkChamp('Lux', '99', ['Mage'], 2, 9, 4), mkChamp('Brand', '63', ['Mage'], 2, 9, 2)];
    const comp = teamComposition(enemiesAp);
    expect(comp.apPct).toBeGreaterThanOrEqual(70);
    expect(comp.label).toContain('AP');

    const items: MetaItem[] = [
      mkItem(3111, 'Botas de Mercurio', 1200, ['Boots', 'SpellBlock']),
      mkItem(3047, 'Botas Blindadas', 1200, ['Boots', 'Armor']),
      mkItem(6655, 'Compañero de Luden', 2850, ['SpellDamage', 'Mana']),
      mkItem(4645, 'Llamasombría', 3200, ['SpellDamage', 'MagicPenetration']),
      mkItem(3089, 'Sombrero de Rabadon', 3600, ['SpellDamage']),
      mkItem(3102, 'Velo de la Banshee', 3000, ['SpellDamage', 'SpellBlock']),
      mkItem(3165, 'Morellonomicón', 2950, ['SpellDamage']),
    ];
    const plan = recommendItems(ahri, items, enemiesAp, 11);
    expect(plan.boots?.item.id).toBe(3111);
    expect(plan.core.map((c) => c.item.id)).toEqual([6655, 4645, 3089]);
    expect(plan.situational.some((s) => s.item.id === 3102)).toBe(true);
  });

  it('a un encantador no le recomienda objetos de luchador ni botas que no se compran', () => {
    const nami = mkChamp('Nami', '267', ['Support', 'Mage'], 4, 7, 3);
    const rivals = [mkChamp('Darius', '122', ['Fighter', 'Tank'], 9, 1, 5), mkChamp('Leona', '89', ['Tank', 'Support'], 4, 3, 8), mkChamp('Jinx', '222', ['Marksman'], 9, 2, 2)];
    const items: MetaItem[] = [
      { ...mkItem(3158, 'Jonias', 900, ['Boots']), into: ['3171'], from: ['1001'] },
      { ...mkItem(3047, 'Punteras', 1200, ['Boots', 'Armor']), into: ['3174'], from: ['1001'] },
      { ...mkItem(3174, 'Blindadas de Avance', 1200, ['Boots', 'Armor']), from: ['3047'] },
      { ...mkItem(3173, 'Trituradoras', 1250, ['Boots']), from: ['3111'] },
      { ...mkItem(3111, 'Mercurio', 1250, ['Boots']), into: ['3173'], from: ['1001'] },
      mkItem(6617, 'Renovador', 2200, ['ManaRegen', 'AbilityHaste']),
      mkItem(3504, 'Pebetero', 2200, ['ManaRegen']),
      mkItem(3107, 'Redención', 2300, ['ManaRegen']),
      mkItem(3190, 'Relicario', 2200, ['Armor', 'SpellBlock']),
      mkItem(3109, 'Promesa', 2300, ['Armor', 'Health']),
      mkItem(6333, 'Danza de la Muerte', 3300, ['Damage', 'Armor']),
      mkItem(3071, 'Cuchilla Oscura', 3000, ['Damage', 'ArmorPenetration']),
    ];
    for (const v of recommendBuildVariants(nami, items, rivals, 11, rivals[1], 'Solo/Dúo')) {
      const all = [...v.plan.core.map((c) => c.item.id), ...v.plan.situational.map((s) => s.item.id), ...v.plan.completed.map((it) => it.id)];
      expect(all, v.id).not.toContain(6333);
      expect(all, v.id).not.toContain(3071);
      expect(v.plan.boots?.item.id, v.id).toBe(3047);
      expect(new Set(v.plan.completed.map((it) => it.id)).size, v.id).toBe(v.plan.completed.length);
    }
  });

  it('recomienda campeones meta compensando falta de daño AP en el equipo', () => {
    const zed = mkChamp('Zed', '238', ['Assassin'], 9, 2, 2);
    const ahri = mkChamp('Ahri', '103', ['Mage'], 3, 8, 4);
    const alliesAd = [mkChamp('Darius', '122', ['Fighter'], 9, 1, 5), mkChamp('Jinx', '222', ['Marksman'], 9, 2, 2)];
    const recs: Record<string, RuneRec[]> = {
      '238': [{ position: 'MIDDLE', mapId: 11, isDefaultPosition: true, perkIds: [8112], primaryPerkStyleId: 8100, secondaryPerkStyleId: 8200, summonerSpellIds: [4, 14] }],
      '103': [{ position: 'MIDDLE', mapId: 11, isDefaultPosition: true, perkIds: [8112], primaryPerkStyleId: 8100, secondaryPerkStyleId: 8200, summonerSpellIds: [4, 14] }],
    };
    const picks = recommendMetaChampions([zed, ahri], recs, 'MID', alliesAd, []);
    expect(picks[0].champ.id).toBe('Ahri');
    expect(picks[0].reason).toContain('AP');
    expect(pickRuneRecommendation(recs['103'], 11, 'MIDDLE')?.primaryPerkStyleId).toBe(8100);
  });

  it('calcula el objetivo de CS/min según rol y tiempo', () => {
    expect(csBenchmark('ADC', 60, 10)).toBeNull();
    const ahead = csBenchmark('ADC', 600, 90);
    expect(ahead?.status).toBe('ahead');
    expect(ahead?.target).toBe(8);
    const behind = csBenchmark('MID', 600, 50);
    expect(behind?.status).toBe('behind');
  });

  it('genera 3 variantes de build y detecta curadores rivales en analyzeMatchup', () => {
    const jinx = { ...mkChamp('Jinx', '222', ['Marksman'], 9, 2, 2), stats: { attackrange: 525 } };
    const aatrox = { ...mkChamp('Aatrox', '266', ['Fighter'], 8, 2, 6), stats: { attackrange: 175 } };
    const items: MetaItem[] = [
      mkItem(3006, 'Grebas de Berserker', 1100, ['Boots']),
      mkItem(3047, 'Botas Blindadas', 1200, ['Boots', 'Armor']),
      mkItem(6672, 'Mata-Kraken', 3100, ['Damage', 'AttackSpeed']),
      mkItem(3031, 'Filo del Infinito', 3450, ['Damage', 'CriticalStrike']),
      mkItem(3094, 'Cañón de Fuego Rápido', 2650, ['AttackSpeed', 'CriticalStrike']),
      mkItem(3033, 'Recordatorio Letal', 3200, ['Damage', 'ArmorPenetration']),
      mkItem(3153, 'Hoja del Rey Arruinado', 3200, ['Damage', 'AttackSpeed']),
      mkItem(3072, 'Sanguinaria', 3400, ['Damage']),
    ];
    const variants = recommendBuildVariants(jinx, items, [aatrox], 11, aatrox, 'Solo/Dúo');
    // En clasificatoria solo rutas con respaldo; las experimentales quedan para ARAM y otros modos.
    expect(variants).toHaveLength(2);
    expect(recommendBuildVariants(jinx, items, [aatrox], 11, aatrox, 'Flexible')).toHaveLength(2);
    expect(recommendBuildVariants(jinx, items, [aatrox], 12, undefined, 'ARAM').length).toBeGreaterThan(2);
    expect(variants[0].id).toBe('meta');
    expect(variants[1].id).toBe('counter');
    expect(variants[1].plan.core.some((c) => c.item.id === 3033)).toBe(true);

    const tips = analyzeMatchup(jinx, aatrox, [aatrox], 11);
    expect(tips.some((t) => t.label.includes('Ventaja de rango'))).toBe(true);
    expect(tips.some((t) => t.label.includes('Alta curación'))).toBe(true);
  });
});

describe('clasificación pública vs privada entre amigos', () => {
  const reg = [{ riotId: 'Alex#LAS' }, { riotId: 'Kai#LAS' }, { riotId: 'Luna#LAS' }];

  it('marca como válida una personalizada con al menos 2 amigos registrados', () => {
    const res = classifyMatchWorth(
      { isCustom: true, durationSec: 1250, players: [{ riotId: 'Alex#LAS' }, { riotId: 'Kai#LAS' }, { riotId: 'Invitado#LAS' }] },
      reg,
    );
    expect(res.visibility).toBe('private');
    expect(res.worthRecording).toBe(true);
    expect(res.kind).toBe('private-friends');
  });

  it('descarta colas públicas (ARAM/SoloQ), partidas cortas, remakes y bots para el ranking privado', () => {
    const pub = classifyMatchWorth({ isCustom: false, queueId: 2400, queueName: 'ARAM Caos', durationSec: 1140, players: [{ riotId: 'Alex#LAS' }, { riotId: 'Kai#LAS' }] }, reg);
    expect(pub.visibility).toBe('public');
    expect(pub.worthRecording).toBe(false);
    expect(pub.kind).toBe('public');

    const shortGame = classifyMatchWorth({ isCustom: true, durationSec: 95, players: [{ riotId: 'Alex#LAS' }, { riotId: 'Kai#LAS' }] }, reg);
    expect(shortGame.worthRecording).toBe(false);
    expect(shortGame.kind).toBe('short');

    const remake = classifyMatchWorth({ isCustom: true, durationSec: 210, earlySurrender: true, players: [{ riotId: 'Alex#LAS' }, { riotId: 'Kai#LAS' }] }, reg);
    expect(remake.worthRecording).toBe(false);
    expect(remake.kind).toBe('remake');

    const bots = classifyMatchWorth({ isCustom: true, durationSec: 900, players: [{ riotId: 'Alex#LAS' }, { riotId: 'Bot1', bot: true }] }, reg);
    expect(bots.worthRecording).toBe(false);
    expect(bots.kind).toBe('bots');
  });
});

describe('detección exacta de modo de juego en Selección', () => {
  it('clasifica Solo/Dúo, Flexible, Normal, ARAM, ARAM Caos, Arena, URF y Personalizada', () => {
    expect(classifyQueueMode({ queueId: 420 }).kind).toBe('ranked_solo');
    expect(classifyQueueMode({ queueId: 420 }).isRanked).toBe(true);
    expect(classifyQueueMode({ queueId: 440 }).kind).toBe('ranked_flex');
    expect(classifyQueueMode({ queueId: 400, queueName: 'Normal' }).kind).toBe('normal');

    const aram = classifyQueueMode({ queueId: 450, gameMode: 'ARAM' });
    expect(aram.kind).toBe('aram');
    expect(aram.mapId).toBe(12);
    expect(aram.isAram).toBe(true);
    expect(aram.hasAugments).toBe(false);

    const mayhem = classifyQueueMode({ gameMode: 'KIWI', queueName: 'ARAM Caos' });
    expect(mayhem.kind).toBe('aram_mayhem');
    expect(mayhem.mapId).toBe(12);
    expect(mayhem.hasAugments).toBe(true);

    const arena = classifyQueueMode({ queueId: 1700, gameMode: 'CHERRY' });
    expect(arena.kind).toBe('arena');
    expect(arena.hasAugments).toBe(true);

    expect(classifyQueueMode({ queueId: 900, gameMode: 'URF' }).kind).toBe('urf');

    const custom = classifyQueueMode({ isCustom: true, gameMode: 'CLASSIC' });
    expect(custom.kind).toBe('custom');
    expect(custom.isRanked).toBe(false);
  });
});

describe('oro en objetos al pulsar Tab', () => {
  it('valora el inventario con el precio total y no inventa lo que no conoce', () => {
    const shop = { 3031: { gold: 3500 }, 2003: { gold: 50 }, 3340: { gold: 0 } };
    expect(inventoryGold([{ id: 3031, count: 1 }, { id: 2003, count: 2 }, { id: 3340, count: 1 }, { id: 9999, count: 1 }], shop, 700)).toBe(3600);
    expect(inventoryGold([], shop, 700)).toBe(0);
    expect(inventoryGold([{ id: 3031, count: 1 }], undefined, 700), 'sin la tienda cargada, lo que diga el juego').toBe(700);
  });

  it('una diferencia mínima es un empate', () => {
    expect([laneLead(1383), laneLead(-200), laneLead(49), laneLead(-49), laneLead(0)]).toEqual(['ally', 'enemy', null, null, null]);
  });
});
