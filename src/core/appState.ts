import { cleanNotes } from './notes';
import { defaultSettings, mergeSettings, skillToRating, type AppState, type GameRecord, type Player, type Tournament } from './types';

export const emptyState = (): AppState => ({
  version: 1,
  players: [],
  games: [],
  tournaments: [],
  pending: null,
  quizPacks: [],
  wheels: [],
  notes: {},
  settings: defaultSettings(),
});

const isObject = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const num = (x: unknown, fallback: number) => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const withId = (x: unknown): x is { id: string } => isObject(x) && typeof x.id === 'string' && x.id.length > 0;

/** Jugadores con los campos mínimos que la interfaz da por hechos; descarta lo que no sea un jugador. */
export function cleanPlayers(raw: unknown): Player[] {
  return list(raw)
    .filter((p): p is Player => withId(p) && typeof (p as Player).username === 'string')
    .map((p) => ({
      ...p,
      riotId: typeof p.riotId === 'string' ? p.riotId : '',
      region: typeof p.region === 'string' ? p.region : 'LAS',
      nickname: typeof p.nickname === 'string' ? p.nickname : p.username,
      avatar: isObject(p.avatar) ? p.avatar : { kind: 'emblem', hue: 220 },
      favoriteChampions: list(p.favoriteChampions).filter((c): c is string => typeof c === 'string'),
      roles: list(p.roles).filter((r): r is Player['roles'][number] => typeof r === 'string'),
      skill: num(p.skill, 5),
      rating: num(p.rating, skillToRating(num(p.skill, 5))),
      createdAt: num(p.createdAt, 0),
    }));
}

function cleanGames(raw: unknown): GameRecord[] {
  return list(raw)
    .filter(
      (g): g is GameRecord =>
        withId(g) &&
        Array.isArray((g as GameRecord).sides) &&
        (g as GameRecord).sides.length === 2 &&
        (g as GameRecord).sides.every((s) => isObject(s) && Array.isArray(s.players)),
    )
    .map((g) => ({ ...g, ratingDelta: isObject(g.ratingDelta) ? g.ratingDelta : {} }));
}

export function cleanTournaments(raw: unknown): Tournament[] {
  return list(raw)
    .filter((t): t is Tournament => withId(t) && Array.isArray((t as Tournament).teams) && Array.isArray((t as Tournament).matches))
    .map((t) => ({ ...t, predictions: isObject(t.predictions) ? t.predictions : {} }));
}

/** Valida un estado leído de disco, de un archivo o de otra versión. Devuelve null si no es un estado de VeyraLoL. */
export function parseAppState(raw: unknown): AppState | null {
  if (!isObject(raw) || raw.version !== 1 || !Array.isArray(raw.players) || !Array.isArray(raw.games)) return null;
  return {
    ...emptyState(),
    players: cleanPlayers(raw.players),
    games: cleanGames(raw.games),
    tournaments: cleanTournaments(raw.tournaments),
    pending: isObject(raw.pending) ? (raw.pending as unknown as AppState['pending']) : null,
    quizPacks: list(raw.quizPacks).filter(withId) as AppState['quizPacks'],
    wheels: list(raw.wheels).filter(withId) as AppState['wheels'],
    notes: cleanNotes(raw.notes),
    settings: mergeSettings(raw.settings as AppState['settings']),
  };
}

export const hasUserData = (s: Pick<AppState, 'players' | 'games' | 'tournaments'> & Partial<Pick<AppState, 'notes'>>): boolean =>
  Object.keys(s.notes ?? {}).length > 0 || s.players.length > 0 || s.games.length > 0 || s.tournaments.length > 0;
