import { useSyncExternalStore } from 'react';
import { isTauri } from '../bridge/api';
import { emptyState, hasUserData, parseAppState } from '../core/appState';
import { createBracket, sanitizeMatches } from '../core/bracket';
import { exportHistory, HISTORY_EVENT, importHistory } from '../core/history';
import { withNote } from '../core/notes';
import { uid } from '../core/rng';
import { gameRatingDelta } from '../core/stats';
import { loadDesktopBackup, saveDesktopBackup } from '../desktop';
import {
  skillToRating,
  type AppState,
  type CustomWheel,
  type GameRecord,
  type GameSide,
  type PendingMatch,
  type Player,
  type QuizPack,
  type Settings,
  type Team,
  type Tournament,
} from '../core/types';

const KEY = 'nexo-arena/v1';

const initial = emptyState;

/** Lee los datos guardados. `null` significa que no hay nada o que está dañado y conviene mirar el respaldo. */
function read(): AppState | null {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const parsed = parseAppState(JSON.parse(raw));
    if (parsed) return parsed;
  } catch {
    /* JSON dañado: se trata igual que un estado irreconocible */
  }
  try {
    localStorage.setItem(`${KEY}/danado`, raw);
  } catch {
    /* sin cuota */
  }
  return null;
}

const saved = typeof localStorage === 'undefined' ? null : read();
let state: AppState = saved ?? initial();
const listeners = new Set<() => void>();
let backupTimer: number | undefined;
// Mientras se recupera el respaldo no se escribe nada en disco: pisaría justo lo que se quiere recuperar.
let recovering = typeof window !== 'undefined' && isTauri() && !saved;

function scheduleBackup(): void {
  if (typeof window === 'undefined' || !isTauri() || recovering) return;
  window.clearTimeout(backupTimer);
  backupTimer = window.setTimeout(() => void saveDesktopBackup({ ...state, history: exportHistory() }), 400);
}

export const getState = () => state;

export function setState(fn: (s: AppState) => AppState): void {
  state = fn(state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Sin almacenamiento disponible: la sesión sigue funcionando en memoria.
  }
  scheduleBackup();
  listeners.forEach((l) => l());
}

// La ventana principal y el overlay comparten los datos: lo que cambia una lo recibe la otra.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    state = read() ?? state;
    listeners.forEach((l) => l());
  });
  // Si no hay datos locales utilizables en la app de escritorio, recupera el respaldo en disco.
  if (recovering) {
    void loadDesktopBackup().then((raw) => {
      recovering = false;
      const backup = parseAppState(raw);
      if (raw?.history) importHistory(raw.history);
      if (backup && hasUserData(backup) && !hasUserData(state)) setState(() => backup);
      else scheduleBackup();
    });
  }
  // Las partidas, los PL y los objetivos personales van aparte, pero viajan en la misma copia.
  window.addEventListener(HISTORY_EVENT, scheduleBackup);
}

export const subscribeState = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useApp(): AppState {
  return useSyncExternalStore(subscribeState, getState);
}

// ───────────────────────── Jugadores ─────────────────────────

export type PlayerDraft = Omit<Player, 'id' | 'rating' | 'createdAt'> & { id?: string };

export function savePlayer(draft: PlayerDraft): string {
  const id = draft.id ?? uid();
  setState((s) => {
    const prev = s.players.find((p) => p.id === id);
    const player: Player = prev
      ? // Cambiar el nivel interno desplaza la puntuación en la misma medida, sin borrar lo ganado jugando.
        { ...prev, ...draft, id, rating: prev.rating + (skillToRating(draft.skill) - skillToRating(prev.skill)) }
      : { ...draft, id, rating: skillToRating(draft.skill), createdAt: Date.now() };
    return { ...s, players: prev ? s.players.map((p) => (p.id === id ? player : p)) : [...s.players, player] };
  });
  return id;
}

export function deletePlayer(id: string): void {
  setState((s) => ({ ...s, players: s.players.filter((p) => p.id !== id) }));
}

// ───────────────────────── Partidas ─────────────────────────

export type GameInput = Omit<GameRecord, 'id' | 'ratingDelta' | 'playedAt'> & { playedAt?: number };

function withGame(s: AppState, input: GameInput, id: string): AppState {
  const ratings = new Map(s.players.map((p) => [p.id, p.rating]));
  const ratingDelta = gameRatingDelta(input, ratings);
  const game: GameRecord = { ...input, id, playedAt: input.playedAt ?? Date.now(), ratingDelta };
  return {
    ...s,
    games: [...s.games, game],
    players: s.players.map((p) => (ratingDelta[p.id] ? { ...p, rating: p.rating + ratingDelta[p.id] } : p)),
  };
}

function withoutGames(s: AppState, ids: string[]): AppState {
  if (!ids.length) return s;
  const gone = s.games.filter((g) => ids.includes(g.id));
  const back = new Map<string, number>();
  for (const g of gone) for (const [pid, d] of Object.entries(g.ratingDelta)) back.set(pid, (back.get(pid) ?? 0) + d);
  return {
    ...s,
    games: s.games.filter((g) => !ids.includes(g.id)),
    players: s.players.map((p) => (back.has(p.id) ? { ...p, rating: p.rating - back.get(p.id)! } : p)),
  };
}

export function recordGame(input: GameInput): string {
  const id = uid();
  setState((s) => ({ ...withGame(s, input, id), pending: null }));
  return id;
}

export interface GamePatch {
  sides: [GameSide, GameSide];
  winner: 0 | 1;
  durationMin?: number;
  mvpId?: string;
  notes?: string;
}

/**
 * Edita una partida ya registrada: revierte su variación de puntos anterior, recalcula con los
 * nuevos datos y, si pertenecía a un torneo, mantiene coherente el marcador de la serie.
 */
export function updateGame(id: string, patch: GamePatch): boolean {
  let updated = false;
  setState((s) => {
    const prev = s.games.find((g) => g.id === id);
    if (!prev) return s;
    updated = true;
    // Reconstruimos los ratings previos a esta partida (revirtiendo su delta anterior).
    const revertedPlayers = s.players.map((p) => (prev.ratingDelta[p.id] ? { ...p, rating: p.rating - prev.ratingDelta[p.id] } : p));
    const ratings = new Map(revertedPlayers.map((p) => [p.id, p.rating]));
    const nextDelta = gameRatingDelta({ sides: patch.sides, winner: patch.winner }, ratings);
    const nextGame: GameRecord = {
      ...prev,
      sides: patch.sides,
      winner: patch.winner,
      durationMin: patch.durationMin,
      mvpId: patch.mvpId,
      notes: patch.notes?.trim() || undefined,
      ratingDelta: nextDelta,
    };
    let next: AppState = {
      ...s,
      games: s.games.map((g) => (g.id === id ? nextGame : g)),
      players: revertedPlayers.map((p) => (nextDelta[p.id] ? { ...p, rating: p.rating + nextDelta[p.id] } : p)),
    };
    if (prev.tournamentId && prev.winner !== patch.winner) {
      const winnerTeamId = patch.sides[patch.winner].teamId;
      if (winnerTeamId) {
        const orphans: string[] = [];
        next = {
          ...next,
          tournaments: next.tournaments.map((t) => {
            if (t.id !== prev.tournamentId) return t;
            const matches = t.matches.map((m) => {
              const gi = m.gameIds.indexOf(id);
              if (gi < 0) return m;
              return { ...m, wins: m.wins.map((w, i) => (i === gi ? winnerTeamId : w)) };
            });
            const clean = sanitizeMatches(matches);
            orphans.push(...clean.orphanGameIds);
            return { ...t, matches: clean.matches };
          }),
        };
        next = withoutGames(next, orphans);
      }
    }
    return next;
  });
  return updated;
}

export function deleteGame(id: string): void {
  setState((s) => {
    const game = s.games.find((g) => g.id === id);
    let next = withoutGames(s, [id]);
    if (game?.tournamentId) {
      // Si era de un torneo, se retira también del marcador de la serie.
      const orphans: string[] = [];
      next = {
        ...next,
        tournaments: next.tournaments.map((t) => {
          if (t.id !== game.tournamentId) return t;
          const matches = t.matches.map((m) => {
            const gi = m.gameIds.indexOf(id);
            if (gi < 0) return m;
            return { ...m, wins: m.wins.filter((_, i) => i !== gi), gameIds: m.gameIds.filter((_, i) => i !== gi) };
          });
          const clean = sanitizeMatches(matches);
          orphans.push(...clean.orphanGameIds);
          return { ...t, matches: clean.matches };
        }),
      };
      next = withoutGames(next, orphans);
    }
    return next;
  });
}

export function setPending(pending: PendingMatch | null): void {
  setState((s) => ({ ...s, pending }));
}

// ───────────────────────── Torneos ─────────────────────────

export type TournamentDraft = Omit<Tournament, 'id' | 'matches' | 'predictions' | 'createdAt'>;

export function createTournament(draft: TournamentDraft): string {
  const id = uid();
  const matches = createBracket(
    draft.format,
    draft.teams.map((t) => t.id),
    { bestOf: draft.bestOf, finalBestOf: draft.finalBestOf, thirdPlace: draft.thirdPlace, doubleRound: draft.doubleRound },
  );
  setState((s) => ({ ...s, tournaments: [...s.tournaments, { ...draft, id, matches, predictions: {}, createdAt: Date.now() }] }));
  return id;
}

export function deleteTournament(id: string): void {
  setState((s) => ({ ...s, tournaments: s.tournaments.filter((t) => t.id !== id) }));
}

export const teamSide = (team: Team): GameSide => ({
  teamId: team.id,
  name: team.name,
  players: team.playerIds.map((playerId) => ({ playerId, role: team.roles[playerId] })),
});

export interface SeriesGameInput {
  winnerTeamId: string;
  sides: [GameSide, GameSide];
  durationMin?: number;
  mvpId?: string;
  notes?: string;
  source?: 'manual' | 'live';
  externalId?: string;
}

/** Registra una partida de una serie de torneo: cuenta para el bracket y para las estadísticas. */
export function reportSeriesGame(tournamentId: string, matchId: string, input: SeriesGameInput): void {
  setState((s) => {
    const t = s.tournaments.find((x) => x.id === tournamentId);
    if (!t) return s;
    const gameId = uid();
    const winner = input.sides[0].teamId === input.winnerTeamId ? 0 : 1;
    let next = withGame(
      s,
      {
        teamSize: t.teamSize,
        gameMode: t.gameMode,
        sides: input.sides,
        winner,
        durationMin: input.durationMin,
        mvpId: input.mvpId,
        notes: input.notes?.trim() || undefined,
        tournamentId,
        matchId,
        source: input.source ?? 'manual',
        externalId: input.externalId,
      },
      gameId,
    );
    const matches = t.matches.map((m) => (m.id === matchId ? { ...m, wins: [...m.wins, input.winnerTeamId], gameIds: [...m.gameIds, gameId] } : m));
    const clean = sanitizeMatches(matches);
    next = { ...next, tournaments: next.tournaments.map((x) => (x.id === tournamentId ? { ...x, matches: clean.matches } : x)) };
    return withoutGames(next, clean.orphanGameIds);
  });
}

/** Deshace la última partida de una serie (y lo que dependiera de ella más adelante). */
export function undoSeriesGame(tournamentId: string, matchId: string): void {
  setState((s) => {
    const t = s.tournaments.find((x) => x.id === tournamentId);
    const m = t?.matches.find((x) => x.id === matchId);
    if (!t || !m || !m.wins.length) return s;
    const removed = m.gameIds[m.wins.length - 1];
    const matches = t.matches.map((x) => (x.id === matchId ? { ...x, wins: x.wins.slice(0, -1), gameIds: x.gameIds.slice(0, x.wins.length - 1) } : x));
    const clean = sanitizeMatches(matches);
    const next = { ...s, tournaments: s.tournaments.map((x) => (x.id === tournamentId ? { ...x, matches: clean.matches } : x)) };
    return withoutGames(next, [...(removed ? [removed] : []), ...clean.orphanGameIds]);
  });
}

export function setPrediction(tournamentId: string, matchId: string, playerId: string, teamId: string | null): void {
  setState((s) => ({
    ...s,
    tournaments: s.tournaments.map((t) => {
      if (t.id !== tournamentId) return t;
      const forMatch = { ...(t.predictions[matchId] ?? {}) };
      if (teamId) forMatch[playerId] = teamId;
      else delete forMatch[playerId];
      return { ...t, predictions: { ...t.predictions, [matchId]: forMatch } };
    }),
  }));
}

// ───────────────────────── Contenido personalizado y ajustes ─────────────────────────

export function saveQuizPack(pack: QuizPack): void {
  setState((s) => ({ ...s, quizPacks: s.quizPacks.some((p) => p.id === pack.id) ? s.quizPacks.map((p) => (p.id === pack.id ? pack : p)) : [...s.quizPacks, pack] }));
}

export function deleteQuizPack(id: string): void {
  setState((s) => ({ ...s, quizPacks: s.quizPacks.filter((p) => p.id !== id) }));
}

export function saveWheel(wheel: CustomWheel): void {
  setState((s) => ({ ...s, wheels: s.wheels.some((w) => w.id === wheel.id) ? s.wheels.map((w) => (w.id === wheel.id ? wheel : w)) : [...s.wheels, wheel] }));
}

export function deleteWheel(id: string): void {
  setState((s) => ({ ...s, wheels: s.wheels.filter((w) => w.id !== id) }));
}

export function saveNote(key: string, text: string): void {
  if ((state.notes[key] ?? '') === text) return;
  setState((s) => ({ ...s, notes: withNote(s.notes, key, text) }));
}

export function saveSettings(settings: Partial<Settings>): void {
  setState((s) => ({ ...s, settings: { ...s.settings, ...settings } }));
}

export function exportData(): string {
  return JSON.stringify({ ...state, history: exportHistory() }, null, 2);
}

export function importData(json: string): void {
  let parsed: AppState | null = null;
  let history: unknown = null;
  try {
    const raw = JSON.parse(json);
    parsed = parseAppState(raw);
    history = raw?.history;
  } catch {
    /* no es JSON: se avisa igual que con cualquier archivo ajeno */
  }
  if (!parsed) throw new Error('El archivo no es una copia de seguridad válida de VeyraLoL.');
  const next = parsed;
  importHistory(history);
  setState(() => next);
}

export function resetAll(): void {
  setState(() => initial());
}

/** Diez jugadores de ejemplo para probar la plataforma sin teclear. */
export function loadDemoPlayers(): void {
  const demo: [string, string, Player['roles'], number, string[]][] = [
    ['Kaiser', 'Kai', ['TOP', 'JUNGLE'], 8, ['Darius', 'Garen']],
    ['Lunita', 'Luna', ['MID', 'SUPPORT'], 7, ['Ahri', 'Lux']],
    ['ElTanque', 'Tanque', ['TOP', 'SUPPORT'], 5, ['Malphite', 'Leona']],
    ['Flechazo', 'Flecha', ['ADC'], 9, ['Jinx', 'Caitlyn']],
    ['Sombra', 'Sombra', ['JUNGLE', 'MID'], 6, ['LeeSin', 'Zed']],
    ['Brisa', 'Bri', ['SUPPORT', 'ADC'], 4, ['Nami', 'Janna']],
    ['Volcán', 'Volk', ['MID', 'TOP'], 7, ['Brand', 'Annie']],
    ['Pixelito', 'Pixel', ['SUPPORT'], 3, ['Lulu', 'Soraka']],
    ['Halcón', 'Halcón', ['JUNGLE', 'ADC'], 6, ['Vi', 'Ashe']],
    ['Nocturna', 'Noc', ['ADC', 'MID'], 5, ['MissFortune', 'Veigar']],
  ];
  demo.forEach(([username, nickname, roles, skill, favs]) =>
    savePlayer({
      username,
      nickname,
      riotId: `${username}#LAS`,
      region: getState().settings.region,
      avatar: { kind: 'champion', championId: favs[0] },
      favoriteChampions: favs,
      roles,
      skill,
    }),
  );
}
