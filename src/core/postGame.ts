/** Análisis posterior a la partida: te compara con tu rival de línea y con tu propio historial. */

export interface PostPlayer {
  teamId: 100 | 200;
  isMe: boolean;
  role: string | null;
  championKey: string;
  k: number;
  d: number;
  a: number;
  cs: number;
  gold: number;
  damage: number;
  vision: number;
}

export interface Metric {
  id: 'cs' | 'gold' | 'damage' | 'kp' | 'deaths' | 'vision';
  label: string;
  mine: number;
  rival: number | null;
  /** Texto ya formateado. */
  mineText: string;
  rivalText: string | null;
  verdict: 'good' | 'even' | 'bad';
}

export interface PostGameReport {
  metrics: Metric[];
  strengths: string[];
  improvements: string[];
}

const ratioVerdict = (mine: number, ref: number, lowerIsBetter = false): Metric['verdict'] => {
  if (ref <= 0 && mine <= 0) return 'even';
  const r = mine / Math.max(0.0001, ref);
  if (r >= 1.1) return lowerIsBetter ? 'bad' : 'good';
  if (r <= 0.9) return lowerIsBetter ? 'good' : 'bad';
  return 'even';
};

/**
 * Rival de línea: enemigo con el mismo rol. En la línea inferior hay dos por equipo,
 * así que se emparejan por súbditos (tirador con tirador, apoyo con apoyo).
 */
export function laneRival<T extends PostPlayer>(players: T[], me: T): T | null {
  const role = me.role?.toUpperCase();
  if (!role || role === 'NONE') return null;
  const byFarm = (teamId: number) => players.filter((p) => p.teamId === teamId && p.role?.toUpperCase() === role).sort((a, b) => b.cs - a.cs);
  const mine = byFarm(me.teamId);
  const theirs = byFarm(me.teamId === 100 ? 200 : 100);
  return mine.length === theirs.length ? (theirs[mine.indexOf(me)] ?? null) : null;
}

export function analyzeGame(players: PostPlayer[], durationSec: number): PostGameReport | null {
  const me = players.find((p) => p.isMe);
  if (!me || durationSec < 300) return null;
  const rival = laneRival(players, me);
  const minutes = durationSec / 60;
  const team = players.filter((p) => p.teamId === me.teamId);
  const teamKills = team.reduce((s, p) => s + p.k, 0);
  const teamAvg = (pick: (p: PostPlayer) => number) => team.reduce((s, p) => s + pick(p), 0) / Math.max(1, team.length);
  const kp = (p: PostPlayer, kills: number) => (kills > 0 ? (p.k + p.a) / kills : 0);
  const rivalKills = rival ? players.filter((p) => p.teamId === rival.teamId).reduce((s, p) => s + p.k, 0) : 0;

  const metric = (
    id: Metric['id'],
    label: string,
    mine: number,
    other: number | null,
    fallbackRef: number,
    fmt: (n: number) => string,
    lowerIsBetter = false,
  ): Metric => ({
    id,
    label,
    mine,
    rival: other,
    mineText: fmt(mine),
    rivalText: other == null ? null : fmt(other),
    verdict: ratioVerdict(mine, other ?? fallbackRef, lowerIsBetter),
  });

  const one = (n: number) => n.toFixed(1);
  const int = (n: number) => Math.round(n).toLocaleString('es');
  const metrics = [
    metric('cs', 'Súbditos por minuto', me.cs / minutes, rival ? rival.cs / minutes : null, teamAvg((p) => p.cs) / minutes, one),
    metric('gold', 'Oro por minuto', me.gold / minutes, rival ? rival.gold / minutes : null, teamAvg((p) => p.gold) / minutes, int),
    metric('damage', 'Daño a campeones', me.damage, rival?.damage ?? null, teamAvg((p) => p.damage), int),
    metric('kp', 'Participación en asesinatos', kp(me, teamKills) * 100, rival ? kp(rival, rivalKills) * 100 : null, 50, (n) => `${Math.round(n)}%`),
    metric('deaths', 'Muertes', me.d, rival?.d ?? null, teamAvg((p) => p.d), int, true),
    metric('vision', 'Puntuación de visión', me.vision, rival?.vision ?? null, teamAvg((p) => p.vision), int),
  ];

  const against = rival ? 'tu rival de línea' : 'la media de tu equipo';
  const strengths = metrics.filter((m) => m.verdict === 'good').map((m) => `${m.label}: mejor que ${against}.`);
  const advice: Record<Metric['id'], string> = {
    cs: 'Prioriza las oleadas antes de rotar; practica el último golpe.',
    gold: 'Busca placas, oleadas laterales y campamentos libres entre objetivos.',
    damage: 'Entra a las peleas cuando puedas pegar sin morir primero.',
    kp: 'Rota antes a los objetivos y mira el minimapa al empujar tu oleada.',
    deaths: 'Retrocede con oro en mano y evita peleas sin visión.',
    vision: 'Compra guardianes de control y usa la baliza siempre que esté lista.',
  };
  const improvements = metrics.filter((m) => m.verdict === 'bad').map((m) => `${m.label}: ${advice[m.id]}`);
  return { metrics, strengths, improvements };
}

export interface TrendGame {
  at: number;
  win: boolean;
  k: number;
  d: number;
  a: number;
  cs: number;
  durationSec: number;
  championKey: string;
}

/** Une el historial guardado con el nuevo sin duplicar partidas (máximo 200, de reciente a antigua). */
export function mergeHistory<T extends { id: string; at: number }>(saved: T[], fresh: T[], limit = 200): T[] {
  const byId = new Map<string, T>();
  for (const g of [...saved, ...fresh]) if (g.id) byId.set(g.id, g);
  return [...byId.values()].sort((a, b) => b.at - a.at).slice(0, limit);
}

export function summarizeTrend(games: TrendGame[]) {
  const usable = games.filter((g) => g.durationSec >= 300);
  const n = usable.length;
  const avg = (pick: (g: TrendGame) => number) => (n ? usable.reduce((s, g) => s + pick(g), 0) / n : 0);
  const byChamp = new Map<string, { games: number; wins: number }>();
  for (const g of usable) {
    const c = byChamp.get(g.championKey) ?? { games: 0, wins: 0 };
    byChamp.set(g.championKey, { games: c.games + 1, wins: c.wins + (g.win ? 1 : 0) });
  }
  return {
    games: n,
    winRate: n ? usable.filter((g) => g.win).length / n : 0,
    kda: (avg((g) => g.k) + avg((g) => g.a)) / Math.max(1, avg((g) => g.d)),
    csPerMin: avg((g) => g.cs / (g.durationSec / 60)),
    deaths: avg((g) => g.d),
    champions: [...byChamp.entries()].map(([championKey, v]) => ({ championKey, ...v })).sort((a, b) => b.games - a.games).slice(0, 6),
  };
}
