import type { Champ } from '../data/ddragon';
import type { RuneRec } from '../data/meta';
import { teamComposition } from './builds';

/** Resultados del rival contra cada campeón: `winRate` es la del rival, no la tuya. */
export type CounterMap = Record<string, { play: number; winRate: number }>;

const ROLE_TO_POS: Record<string, string> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', ADC: 'BOTTOM', SUPPORT: 'UTILITY' };

/** El cliente no dice la línea de los rivales: se deduce por la posición habitual de cada campeón. */
export function guessLaneOpponent(enemies: Champ[], role: string, recs: Record<string, RuneRec[]> | undefined): Champ | undefined {
  const pos = ROLE_TO_POS[role];
  if (!pos || !recs) return undefined;
  const plays = (c: Champ, onlyMain: boolean) =>
    (recs[c.key] ?? []).some((r) => r.mapId === 11 && r.position.toUpperCase() === pos && (!onlyMain || r.isDefaultPosition));
  return enemies.find((c) => plays(c, true)) ?? enemies.find((c) => plays(c, false));
}

/** Ventaja de elegir `key` contra el rival, de -1 a 1, suavizada cuando hay pocas partidas. */
export function counterEdge(counters: CounterMap | null | undefined, key: string): { edge: number; winRate: number; play: number } | null {
  const c = counters?.[key];
  if (!c || c.play < 40) return null;
  const mine = 1 - c.winRate;
  return { edge: (mine - 0.5) * (c.play / (c.play + 250)), winRate: mine, play: c.play };
}

/** Encaje del campeón contra la composición rival. */
export function compositionFit(champ: Champ, enemies: Champ[]): { points: number; reason: string } | null {
  if (enemies.length < 2) return null;
  const comp = teamComposition(enemies);
  const soft = enemies.filter((c) => c.tags[0] === 'Mage' || c.tags[0] === 'Marksman').length;
  if (comp.tankCount >= 2 && champ.tags[0] === 'Marksman') return { points: 4, reason: 'Daño constante contra sus tanques' };
  if (comp.adPct >= 70 && champ.tags.includes('Tank')) return { points: 4, reason: 'Aguanta su daño físico' };
  if (soft >= 3 && champ.tags.includes('Assassin')) return { points: 4, reason: 'Castiga a sus campeones frágiles' };
  return null;
}

export interface BanEntry {
  champ: Champ;
  tier: number;
  winRate: number;
  pickRate: number;
}

export interface BanSuggestion {
  champ: Champ;
  score: number;
  reason: string;
}

/**
 * A quién bloquear en tu línea: lo que más gana y más te vas a cruzar en el parche y, si se conoce
 * tu campeón principal (`main`), quién le gana de verdad. `mainCounters` trae el win rate de `main`.
 */
export function recommendBans(
  entries: BanEntry[],
  opts: { exclude: ReadonlySet<string>; main?: Champ | null; mainCounters?: CounterMap | null; limit?: number },
): BanSuggestion[] {
  return entries
    .filter((e) => !opts.exclude.has(e.champ.key) && e.champ.key !== opts.main?.key)
    .map((e) => {
      const pick = Math.min(0.2, e.pickRate);
      let score = (e.winRate - 0.5) * 200 + pick * 40 + Math.max(0, 3 - e.tier) * 1.5;
      let reason = `${(e.winRate * 100).toFixed(1)}% victorias · ${Math.round(e.pickRate * 100)}% elección`;
      // `counterEdge` devuelve la ventaja del otro campeón frente a `main`, justo lo que interesa evitar.
      const edge = opts.main ? counterEdge(opts.mainCounters, e.champ.key) : null;
      if (edge) {
        score += edge.edge * 300;
        if (edge.edge >= 0.01) reason = `Gana a ${opts.main!.name} el ${(edge.winRate * 100).toFixed(1)}%`;
      }
      return { champ: e.champ, score, reason };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit ?? 3);
}
