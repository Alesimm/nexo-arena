/**
 * Objetos que el juego no deja llevar juntos (`mMaxGroupOwnable: 1` en sus datos, parche 26.24).
 * Data Dragon no lo publica: si una temporada los cambia, se ajusta solo aquí.
 */
const EXCLUSIVE: number[][] = [
  [3071, 3302, 3033, 3036, 6694], // Penetración de armadura: Cuchilla Oscura, Terminus, Recordatorio Mortal, Dominik, Serylda
  [3302, 3137, 8010, 3135], // Penetración mágica: Terminus, Criptorretoño, Vampiresa, Báculo del Vacío
  [6664, 3068], // Inmolación: Resplandor Vacío, Égida de Fuego Solar
  [3119, 3121, 3003, 3040, 3004, 3042, 2526], // Lágrima y sus mejoras
  [3814, 3102], // Escudo de hechizos: Filo de la Noche, Velo de la Banshee
  [2525, 3156, 3053, 6673, 3003, 3040], // Salvavidas: Protoplasma, Malmortius, Sterak, Arcoescudo, Arcángel
  [6698, 6631, 3074, 3748], // Hidras y Rompeavances
  [3078, 2510, 6662, 3508, 3100], // Hoja encantada: Trinidad, Ocaso y Alba, Hijo del Hielo, Esencias, Liche
];

/** `true` si son dos objetos distintos que no pueden ir en el mismo inventario. */
export const clash = (a: number, b: number): boolean => a !== b && EXCLUSIVE.some((g) => g.includes(a) && g.includes(b));

/** Quita repetidos y los que chocan con uno anterior: manda el orden de la lista. */
export function compatible<T extends { id: number }>(items: T[]): T[] {
  const out: T[] = [];
  for (const it of items) if (!out.some((o) => o.id === it.id || clash(o.id, it.id))) out.push(it);
  return out;
}
