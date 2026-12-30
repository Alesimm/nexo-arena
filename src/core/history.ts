import type { LcuMatchItem, LcuMeProfile } from '../bridge/client';
import { mergeHistory } from './postGame';
import { loadLastProfile, sameMatch, saveLastProfile, type SavedLcuProfile } from './profileCache';
import type { GoalId } from './progress';

/** Historial, PL y objetivos guardados en este equipo, separados por cuenta. */

export interface LpPoint {
  at: number;
  tier: string;
  rank: string;
  lp: number;
}

export interface AccountHistory {
  matches: LcuMatchItem[];
  lp: LpPoint[];
  goals: Partial<Record<GoalId, number>>;
}

const PREFIX = 'veyralol/history/';
const OLD_MATCHES = 'veyralol/match-history';
const OLD_LP = 'veyralol/lp-history';
const MAX_GAMES = 400;
export const HISTORY_EVENT = 'veyralol:history';

const keyOf = (riotId: string) => PREFIX + riotId.trim().toLowerCase();

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(riotId: string, value: AccountHistory): void {
  try {
    localStorage.setItem(keyOf(riotId), JSON.stringify(value));
    window.dispatchEvent(new Event(HISTORY_EVENT));
  } catch {
    /* sin espacio: el historial se vuelve a construir desde la fuente */
  }
}

/** Hasta la 1.7 había un solo historial para todas las cuentas: pasa a la última que se usó. */
function migrate(): void {
  const owner = loadLastProfile()?.riotId;
  if (!owner) return;
  const matches = read(OLD_MATCHES);
  const lp = read(OLD_LP);
  if (!Array.isArray(matches) && !Array.isArray(lp)) return;
  if (localStorage.getItem(keyOf(owner)) === null) {
    write(owner, { matches: Array.isArray(matches) ? matches : [], lp: Array.isArray(lp) ? lp : [], goals: {} });
    if (localStorage.getItem(keyOf(owner)) === null) return;
  }
  localStorage.removeItem(OLD_MATCHES);
  localStorage.removeItem(OLD_LP);
}

export function loadHistory(riotId: string | null | undefined): AccountHistory {
  const empty: AccountHistory = { matches: [], lp: [], goals: {} };
  if (!riotId) return empty;
  try {
    migrate();
  } catch {
    /* sin almacenamiento */
  }
  const raw = read(keyOf(riotId)) as Partial<AccountHistory> | null;
  if (!raw || typeof raw !== 'object') return empty;
  return {
    matches: Array.isArray(raw.matches) ? raw.matches : [],
    lp: Array.isArray(raw.lp) ? raw.lp : [],
    goals: raw.goals && typeof raw.goals === 'object' ? raw.goals : {},
  };
}

/** Añade lo nuevo. La misma partida puede llegar del cliente y de la fuente pública con otro identificador. */
export function addMatches(saved: LcuMatchItem[], fresh: LcuMatchItem[]): LcuMatchItem[] {
  const unseen = fresh.filter((m) => !saved.some((old) => old.id !== m.id && sameMatch(old, m)));
  return mergeHistory(saved, unseen, MAX_GAMES);
}

/** Todo el historial de este equipo, tal como viaja en la copia de seguridad. */
export interface HistoryBackup {
  accounts: Record<string, AccountHistory>;
  /** Cuenta vinculada, para que un equipo nuevo sepa de quién es el historial. */
  last: SavedLcuProfile | null;
}

const isObject = (x: unknown): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
const isNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

const cleanMatches = (raw: unknown): LcuMatchItem[] =>
  (Array.isArray(raw) ? raw : [])
    .filter(
      (m) =>
        isObject(m) && typeof m.id === 'string' && typeof m.championKey === 'string' && ['at', 'durationSec', 'queueId', 'k', 'd', 'a', 'cs'].every((f) => isNumber(m[f])),
    )
    .map((m) => ({ ...m, gold: isNumber(m.gold) ? m.gold : 0, damage: isNumber(m.damage) ? m.damage : 0, items: Array.isArray(m.items) ? m.items : [] }) as LcuMatchItem);

const cleanLp = (raw: unknown): LpPoint[] =>
  (Array.isArray(raw) ? raw : []).filter((p) => isObject(p) && isNumber(p.at) && isNumber(p.lp) && typeof p.tier === 'string' && typeof p.rank === 'string');

const cleanGoals = (raw: unknown): AccountHistory['goals'] =>
  Object.fromEntries(Object.entries(isObject(raw) ? raw : {}).filter(([id, v]) => ['cs', 'deaths', 'damage'].includes(id) && isNumber(v)));

export function exportHistory(): HistoryBackup {
  const accounts: HistoryBackup['accounts'] = {};
  try {
    migrate();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) accounts[key.slice(PREFIX.length)] = loadHistory(key.slice(PREFIX.length));
    }
  } catch {
    /* sin almacenamiento */
  }
  return { accounts, last: loadLastProfile() };
}

/** Une una copia con lo que ya hay: nunca quita partidas de este equipo. Devuelve cuántas cuentas trae. */
export function importHistory(raw: unknown): number {
  if (!isObject(raw)) return 0;
  const last = isObject(raw.last) && typeof raw.last.riotId === 'string' && Array.isArray(raw.last.matches) ? raw.last : null;
  // Antes que el historial: así, quien reciba el aviso ya encuentra la cuenta.
  if (last && !loadLastProfile()) saveLastProfile({ ...last, matches: cleanMatches(last.matches) } as unknown as LcuMeProfile);
  const entries = Object.entries(isObject(raw.accounts) ? raw.accounts : {}).filter((e): e is [string, Record<string, unknown>] => e[0].includes('#') && isObject(e[1]));
  for (const [riotId, saved] of entries) {
    const mine = loadHistory(riotId);
    const seen = new Set(mine.lp.map((p) => p.at));
    write(riotId, {
      matches: addMatches(mine.matches, cleanMatches(saved.matches)),
      lp: [...mine.lp, ...cleanLp(saved.lp).filter((p) => !seen.has(p.at))].sort((a, b) => a.at - b.at).slice(-200),
      goals: { ...mine.goals, ...cleanGoals(saved.goals) },
    });
  }
  return entries.length;
}

export function recordProfile(profile: LcuMeProfile, now = Date.now()): void {
  if (!profile.riotId) return;
  const prev = loadHistory(profile.riotId);
  const solo = profile.solo;
  const last = prev.lp[prev.lp.length - 1];
  const changed = solo && !(last && last.tier === solo.tier && last.rank === solo.rank && last.lp === solo.lp);
  write(profile.riotId, {
    ...prev,
    matches: addMatches(prev.matches, profile.matches),
    lp: changed ? [...prev.lp, { at: now, tier: solo.tier, rank: solo.rank, lp: solo.lp }].slice(-200) : prev.lp,
  });
}

export function saveGoal(riotId: string, id: GoalId, target: number): void {
  const prev = loadHistory(riotId);
  write(riotId, { ...prev, goals: { ...prev.goals, [id]: target } });
}

export function forgetHistory(riotId: string): void {
  try {
    localStorage.removeItem(keyOf(riotId));
    window.dispatchEvent(new Event(HISTORY_EVENT));
  } catch {
    /* ignorar */
  }
}
