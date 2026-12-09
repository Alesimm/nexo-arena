export type Rng = () => number;

/** Generador determinista (para pruebas y sorteos reproducibles). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Azar del sistema: los sorteos no deben poder predecirse. */
export const cryptoRng: Rng = () => {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 4294967296;
};

export function shuffle<T>(items: readonly T[], rng: Rng = cryptoRng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function pick<T>(items: readonly T[], rng: Rng = cryptoRng): T {
  return items[Math.floor(rng() * items.length)];
}

export function sample<T>(items: readonly T[], n: number, rng: Rng = cryptoRng): T[] {
  return shuffle(items, rng).slice(0, n);
}

/** Elige un índice respetando pesos (ruletas con probabilidades distintas). */
export function weightedIndex(weights: readonly number[], rng: Rng = cryptoRng): number {
  const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (total <= 0) return Math.floor(rng() * weights.length);
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= Math.max(0, weights[i]);
    if (r < 0) return i;
  }
  return weights.length - 1;
}

export function uid(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}
