import type { LcuMatchDetail } from '../bridge/client';

/** Puesto de cada jugador en una partida, calculado aquí con la misma fórmula para cualquier fuente. */
export interface Placement {
  /** De 0 a 10. */
  score: number;
  /** 1 es quien más aportó de toda la partida. */
  place: number;
  /** El mejor del equipo ganador (MVP) y el mejor del perdedor (ACE). */
  badge: 'MVP' | 'ACE' | null;
}

const WEIGHTS = { kda: 3, part: 2, damage: 2, gold: 1, cs: 0.8, taken: 0.7, vision: 0.7, heal: 0.4, win: 1 };
const TOTAL = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
const cache = new WeakMap<LcuMatchDetail, Map<number, Placement>>();

/**
 * Cada cifra se compara con la mejor de la partida: así da igual que una fuente cuente guardianes y otra
 * puntos de visión. Devuelve un mapa por `participantId`.
 */
export function placePlayers(detail: LcuMatchDetail): Map<number, Placement> {
  const known = cache.get(detail);
  if (known) return known;
  const { players } = detail;
  const kills = (team: number) => players.filter((p) => p.teamId === team).reduce((s, p) => s + p.k, 0);
  const teamKills: Record<number, number> = { 100: kills(100), 200: kills(200) };
  const kda = (p: (typeof players)[number]) => Math.min(10, (p.k + p.a) / Math.max(1, p.d));
  const best = (pick: (p: (typeof players)[number]) => number) => Math.max(1, ...players.map((p) => pick(p) || 0));
  const top = { kda: best(kda), damage: best((p) => p.damage), gold: best((p) => p.gold), cs: best((p) => p.cs), taken: best((p) => p.damageTaken), vision: best((p) => p.vision), heal: best((p) => p.heal) };
  const ranked = players
    .map((p) => {
      const raw =
        WEIGHTS.kda * (kda(p) / top.kda) +
        WEIGHTS.part * Math.min(1, (p.k + p.a) / Math.max(1, teamKills[p.teamId])) +
        WEIGHTS.damage * (p.damage / top.damage) +
        WEIGHTS.gold * (p.gold / top.gold) +
        WEIGHTS.cs * (p.cs / top.cs) +
        WEIGHTS.taken * ((p.damageTaken || 0) / top.taken) +
        WEIGHTS.vision * ((p.vision || 0) / top.vision) +
        WEIGHTS.heal * ((p.heal || 0) / top.heal) +
        (p.win ? WEIGHTS.win : 0);
      return { p, score: Math.round((raw / TOTAL) * 100) / 10 };
    })
    .sort((a, b) => b.score - a.score || b.p.damage - a.p.damage);
  const mvp = ranked.find((r) => r.p.win)?.p.participantId;
  const ace = ranked.find((r) => !r.p.win)?.p.participantId;
  const out = new Map(
    ranked.map(({ p, score }, i): [number, Placement] => [p.participantId, { score, place: i + 1, badge: p.participantId === mvp ? 'MVP' : p.participantId === ace ? 'ACE' : null }]),
  );
  cache.set(detail, out);
  return out;
}

export const placeLabel = (p: Placement): string => p.badge ?? `${p.place}.º`;
