import type { LcuMatchDetail, LcuMatchItem } from '../bridge/client';
import type { LpPoint } from './history';
import { ladderPoints } from './ranks';

const SOLO = 420;
/** Un cambio mayor no puede ser de una sola partida: falta alguna en medio. */
const MAX_LP_SWING = 60;

/**
 * PL ganados o perdidos en cada partida de Solo/Dúo. Solo se dan cuando entre dos lecturas de tu rango
 * hubo exactamente una: con más de una no se sabe cuánto dio cada cual.
 */
export function lpChanges(matches: LcuMatchItem[], lp: LpPoint[]): Map<string, number> {
  const solo = matches.filter((m) => m.queueId === SOLO);
  const out = new Map<string, number>();
  for (let i = 1; i < lp.length; i++) {
    const between = solo.filter((m) => m.at > lp[i - 1].at && m.at <= lp[i].at);
    if (between.length !== 1) continue;
    const change = ladderPoints(lp[i]) - ladderPoints(lp[i - 1]);
    if (change !== 0 && Math.abs(change) <= MAX_LP_SWING && change > 0 === between[0].win) out.set(between[0].id, change);
  }
  return out;
}

export const signed = (n: number): string => (n > 0 ? `+${n}` : `−${Math.abs(n)}`);

export interface Mate {
  riotId: string;
  games: number;
  wins: number;
  last: number;
  friend: boolean;
  championKey: string;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Con quién has jugado en tu equipo, según las partidas guardadas. Sin contar encuentros de una sola vez, salvo amigos. */
export function recentMates(details: LcuMatchDetail[], myRiotId: string, friends: string[] = [], limit = 8): Mate[] {
  const pals = new Set(friends.map((f) => f.toLowerCase()));
  const by = new Map<string, Mate>();
  const seen = new Set<string>();
  for (const d of [...details].sort((a, b) => b.at - a.at)) {
    const me = d.players.find((p) => same(p.riotId, myRiotId));
    if (!me) continue;
    // La misma partida puede estar guardada desde el cliente y desde la fuente pública.
    const key = `${me.championKey}:${me.k}/${me.d}/${me.a}:${Math.round(d.durationSec / 60)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const p of d.players) {
      if (p.teamId !== me.teamId || p === me || !p.riotId.includes('#')) continue;
      const id = p.riotId.toLowerCase();
      const mate = by.get(id) ?? { riotId: p.riotId, games: 0, wins: 0, last: d.at, friend: pals.has(id), championKey: p.championKey };
      mate.games++;
      if (me.win) mate.wins++;
      by.set(id, mate);
    }
  }
  return [...by.values()]
    .filter((m) => m.games > 1 || m.friend)
    .sort((a, b) => b.games - a.games || b.last - a.last)
    .slice(0, limit);
}

const FRIENDS = 'veyralol/friends';

/** Lista de amigos del cliente. Se queda en este equipo y no viaja en la copia de seguridad. */
export function saveFriends(owner: string, names: string[]): void {
  try {
    localStorage.setItem(FRIENDS, JSON.stringify({ owner, names }));
  } catch {
    /* sin espacio */
  }
}

export function loadFriends(owner: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FRIENDS) ?? 'null') as { owner?: string; names?: unknown } | null;
    return raw && typeof raw.owner === 'string' && same(raw.owner, owner) && Array.isArray(raw.names) ? raw.names.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

export function clearFriends(): void {
  try {
    localStorage.removeItem(FRIENDS);
  } catch {
    /* ignorar */
  }
}
