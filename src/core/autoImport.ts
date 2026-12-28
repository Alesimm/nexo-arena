/** Decide qué se envía al cliente de LoL al fijar campeón. Funciones puras, sin red. */

export interface AutoImportSettings {
  runes: boolean;
  items: boolean;
  spells: boolean;
  /** Tecla en la que se prefiere llevar Destello. */
  flashKey: 'D' | 'F';
}

export const defaultAutoImport = (): AutoImportSettings => ({ runes: false, items: false, spells: false, flashKey: 'F' });

const FLASH = 4;

/** Ordena los dos hechizos para que Destello quede siempre en la tecla elegida. */
export function orderSpells(spells: number[], flashKey: 'D' | 'F'): [number, number] | null {
  if (spells.length < 2 || !spells[0] || !spells[1]) return null;
  const [a, b] = spells;
  const flashIndex = flashKey === 'D' ? 0 : 1;
  if (a === FLASH) return flashIndex === 0 ? [a, b] : [b, a];
  if (b === FLASH) return flashIndex === 1 ? [a, b] : [b, a];
  return [a, b];
}

export interface ItemBlock {
  type: string;
  items: number[];
}

export function itemBlocks(build: {
  starter?: { ids: number[] } | null;
  core?: { ids: number[] } | null;
  boots?: { ids: number[] } | null;
  extraItems?: number[];
}): ItemBlock[] {
  return [
    { type: 'Inicio', items: build.starter?.ids ?? [] },
    { type: 'Núcleo', items: build.core?.ids ?? [] },
    { type: 'Botas', items: build.boots?.ids ?? [] },
    { type: 'Situacionales', items: (build.extraItems ?? []).slice(0, 8) },
  ].filter((b) => b.items.length > 0);
}
