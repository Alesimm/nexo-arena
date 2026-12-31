/** Decide qué se envía al cliente de LoL al fijar campeón. Funciones puras, sin red. */
import { isSupportUpgrade } from './roles';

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

/** `starterIds`: salida corregida por rol (`startersForRole`); la de la fuente no trae el objeto de soporte. */
export function itemBlocks(
  build: {
    starter?: { ids: number[] } | null;
    core?: { ids: number[] } | null;
    boots?: { ids: number[] } | null;
    extraItems?: number[];
  },
  starterIds?: number[],
): ItemBlock[] {
  const extra = build.extraItems ?? [];
  const placed = new Set([...(build.core?.ids ?? []), ...(build.boots?.ids ?? [])]);
  return [
    { type: 'Inicio', items: starterIds?.length ? starterIds : (build.starter?.ids ?? []) },
    { type: 'Mejora de soporte', items: extra.filter(isSupportUpgrade) },
    { type: 'Núcleo', items: build.core?.ids ?? [] },
    { type: 'Botas', items: build.boots?.ids ?? [] },
    { type: 'Situacionales', items: extra.filter((id) => !placed.has(id) && !isSupportUpgrade(id)).slice(0, 8) },
  ].filter((b) => b.items.length > 0);
}
