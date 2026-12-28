/** Etiquetas de scouting a partir del historial reciente real de cada jugador visible. */

export interface RecentGame {
  id: string;
  at: number;
  queueId: number;
  championKey: string;
  win: boolean;
  k: number;
  d: number;
  a: number;
}

export interface PlayerTag {
  label: string;
  tone: 'good' | 'info' | 'warn' | 'bad';
  title: string;
}

/** Racha actual: positiva = victorias seguidas, negativa = derrotas seguidas. */
export function streakOf(games: RecentGame[]): number {
  const sorted = [...games].sort((a, b) => b.at - a.at);
  if (!sorted.length) return 0;
  const first = sorted[0].win;
  const end = sorted.findIndex((g) => g.win !== first);
  const count = end === -1 ? sorted.length : end;
  return first ? count : -count;
}

export function recentTags(games: RecentGame[] | undefined, championKey?: string): PlayerTag[] {
  if (!games || games.length < 3) return [];
  const tags: PlayerTag[] = [];
  const total = games.length;
  const wins = games.filter((g) => g.win).length;
  const wr = Math.round((wins / total) * 100);
  const streak = streakOf(games);

  if (streak >= 3) tags.push({ label: `${streak} victorias seguidas`, tone: 'good', title: 'Racha activa en sus partidas más recientes' });
  else if (streak <= -3) tags.push({ label: `${-streak} derrotas seguidas`, tone: 'bad', title: 'Racha de derrotas en sus partidas más recientes' });

  if (championKey) {
    const mine = games.filter((g) => g.championKey === championKey);
    const share = mine.length / total;
    if (total >= 8 && share >= 0.5) {
      tags.push({ label: 'Especialista', tone: 'info', title: `${mine.length} de sus últimas ${total} partidas con este campeón` });
    } else if (total >= 10 && mine.length === 0) {
      tags.push({ label: 'Primera vez reciente', tone: 'warn', title: `No ha usado este campeón en sus últimas ${total} partidas` });
    }
  }

  if (total >= 8 && wr >= 65) tags.push({ label: `${wr}% reciente`, tone: 'good', title: `${wins} victorias en ${total} partidas` });
  else if (total >= 8 && wr <= 35) tags.push({ label: `${wr}% reciente`, tone: 'bad', title: `${wins} victorias en ${total} partidas` });

  const sum = games.reduce((acc, g) => ({ k: acc.k + g.k, d: acc.d + g.d, a: acc.a + g.a }), { k: 0, d: 0, a: 0 });
  const kda = (sum.k + sum.a) / Math.max(1, sum.d);
  if (kda >= 3.8) tags.push({ label: 'KDA alto', tone: 'good', title: `KDA ${kda.toFixed(1)} en sus últimas ${total} partidas` });
  else if (sum.d / total >= 7.5) tags.push({ label: 'Muere mucho', tone: 'warn', title: `${(sum.d / total).toFixed(1)} muertes por partida` });

  return tags;
}

/**
 * Grupos que probablemente juegan juntos: compañeros de equipo que comparten
 * al menos `minShared` partidas recientes. Devuelve número de grupo (1, 2…) por Riot ID en minúsculas.
 */
export function detectPremades(team: { riotId: string; recent?: RecentGame[] }[], minShared = 2): Record<string, number> {
  const ids = team.map((p) => ({ key: p.riotId.toLowerCase(), games: new Set((p.recent ?? []).map((g) => g.id)) }));
  const parent = ids.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      let shared = 0;
      for (const id of ids[i].games) if (ids[j].games.has(id)) shared++;
      if (shared >= minShared) parent[root(j)] = root(i);
    }
  }
  const members = new Map<number, string[]>();
  ids.forEach((p, i) => members.set(root(i), [...(members.get(root(i)) ?? []), p.key]));
  const out: Record<string, number> = {};
  let group = 0;
  for (const list of members.values()) {
    if (list.length < 2) continue;
    group++;
    for (const key of list) out[key] = group;
  }
  return out;
}
