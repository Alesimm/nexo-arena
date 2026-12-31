export interface LaneFacts {
  /** `true` si la ventaja es tuya, `false` si es del rival, `null` si no se sabe. */
  lane: boolean | null;
  duel: boolean | null;
  winRate: number | null;
  games: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** La fuente responde así cuando ninguno de los dos domina. */
export const isEven = (holder: string | null | undefined) => /^(even|equal|draw|tie|none)$/i.test(holder?.trim() ?? '');

/** Compara con el nombre visible y con el identificador: la fuente los da en inglés. */
export function advantageOf(holder: string | null, me: { id: string; name: string }): boolean | null {
  if (!holder || isEven(holder)) return null;
  return [me.id, me.name].some((n) => norm(n) === norm(holder));
}

/** Lectura del enfrentamiento en español, solo a partir de los datos que hay. */
export function laneAdvice({ lane, duel, winRate, games }: LaneFacts, rival: string): string | null {
  const early =
    lane === true && duel === true ? `Sueles dominar la línea y el 1 contra 1 frente a ${rival}: juega adelantado y busca el intercambio.`
    : lane === true && duel === false ? `Sueles ganar la línea, pero ${rival} gana el 1 contra 1: saca ventaja con súbditos e intercambios cortos.`
    : lane === false && duel === true ? `${rival} suele ganar la línea, pero tú ganas el 1 contra 1: espera su error y pelea a fondo.`
    : lane === false && duel === false ? `${rival} suele ganar la línea y el 1 contra 1: farmea seguro y pide ayuda a tu jungla.`
    : lane === true ? 'Sueles ganar la línea: presiona desde el principio.'
    : lane === false ? `${rival} suele ganar la línea: prioriza farmear seguro.`
    : null;
  // Con pocas partidas el porcentaje no dice nada fiable.
  if (winRate == null || games < 300) return early;
  const late =
    lane === true && winRate < 0.49 ? 'Aun así se pierden más partidas de las que se ganan: convierte pronto la ventaja en torres y objetivos.'
    : lane === false && winRate > 0.51 ? 'Aguantar compensa: a la larga ganas más partidas de las que pierdes.'
    : null;
  return [early, late].filter(Boolean).join(' ') || null;
}
