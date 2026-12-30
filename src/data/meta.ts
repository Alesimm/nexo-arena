import { useEffect, useState } from 'react';
import { getState } from '../store/store';

const DDRAGON = 'https://ddragon.leagueoflegends.com';
const CDRAGON = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1';

export interface MetaItem {
  id: number;
  name: string;
  plaintext: string;
  description: string;
  gold: number;
  purchasable: boolean;
  tags: string[];
  maps: Record<string, boolean>;
  into: string[];
  from: string[];
  stats: Record<string, number>;
}

export interface RuneInfo {
  id: number;
  name: string;
  icon: string;
  styleId: number;
}

export interface RuneStyleInfo {
  id: number;
  name: string;
  icon: string;
  /** Runas de cada fila; la primera son las piedras angulares. */
  slots: number[][];
}

export interface RuneRec {
  position: string;
  mapId: number;
  isDefaultPosition: boolean;
  perkIds: number[];
  primaryPerkStyleId: number;
  secondaryPerkStyleId: number;
  summonerSpellIds: number[];
}

export interface MetaData {
  version: string;
  items: MetaItem[];
  itemsById: Record<number, MetaItem>;
  runesById: Record<number, RuneInfo>;
  stylesById: Record<number, RuneStyleInfo>;
  /** Recomendaciones oficiales de runas, hechizos y roles meta indexadas por championKey (ej. "103"). */
  recsByChampKey: Record<string, RuneRec[]>;
}

export const RUNE_ICON = (path: string) => `${DDRAGON}/cdn/img/${path}`;

export const SPELL_BY_KEY: Record<number, { id: string; name: string }> = {
  1: { id: 'SummonerBoost', name: 'Limpiar' },
  3: { id: 'SummonerExhaust', name: 'Extenuación' },
  4: { id: 'SummonerFlash', name: 'Destello' },
  6: { id: 'SummonerHaste', name: 'Fantasmal' },
  7: { id: 'SummonerHeal', name: 'Curación' },
  11: { id: 'SummonerSmite', name: 'Aplastar' },
  12: { id: 'SummonerTeleport', name: 'Teleportación' },
  13: { id: 'SummonerMana', name: 'Claridad' },
  14: { id: 'SummonerDot', name: 'Prender' },
  21: { id: 'SummonerBarrier', name: 'Barrera' },
  32: { id: 'SummonerSnowball', name: 'Marca' },
};

async function getJson<T>(url: string): Promise<T> {
  // Todas estas direcciones llevan el parche o la fecha: lo guardado sigue siendo válido.
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

let cachePromise: Promise<MetaData> | null = null;
let cachedVersion: string | null = null;
let ready: MetaData | null = null;

export function loadMetaData(version: string, locale = getState().settings.locale): Promise<MetaData> {
  if (cachePromise && cachedVersion === version) return cachePromise;
  cachedVersion = version;
  cachePromise = (async () => {
    const [rawItems, rawRunes, rawRecs] = await Promise.all([
      getJson<{
        data: Record<
          string,
          {
            name: string;
            plaintext?: string;
            description?: string;
            gold?: { total?: number; purchasable?: boolean };
            tags?: string[];
            maps?: Record<string, boolean>;
            into?: string[];
            from?: string[];
            stats?: Record<string, number>;
            requiredChampion?: string;
            requiredAlly?: string;
          }
        >;
      }>(`${DDRAGON}/cdn/${version}/data/${locale}/item.json`),
      getJson<{ id: number; name: string; icon: string; slots: { runes: { id: number; name: string; icon: string }[] }[] }[]>(
        `${DDRAGON}/cdn/${version}/data/${locale}/runesReforged.json`,
      ),
      getJson<{ championId: number; runeRecommendations?: RuneRec[] }[]>(`${CDRAGON}/champion-rune-recommendations.json?v=${version}-${Math.floor(Date.now() / (2 * 86_400_000))}`).catch(() => []),
    ]);

    const items: MetaItem[] = [];
    const itemsById: Record<number, MetaItem> = {};
    for (const [key, it] of Object.entries(rawItems.data)) {
      const id = Number(key);
      if (!Number.isFinite(id) || it.requiredChampion || it.requiredAlly) continue;
      const item: MetaItem = {
        id,
        name: it.name,
        plaintext: it.plaintext ?? '',
        description: it.description ?? '',
        gold: it.gold?.total ?? 0,
        purchasable: Boolean(it.gold?.purchasable),
        tags: it.tags ?? [],
        maps: it.maps ?? {},
        into: it.into ?? [],
        from: it.from ?? [],
        stats: it.stats ?? {},
      };
      items.push(item);
      itemsById[id] = item;
    }

    const runesById: Record<number, RuneInfo> = {};
    const stylesById: Record<number, RuneStyleInfo> = {};
    for (const st of rawRunes) {
      stylesById[st.id] = { id: st.id, name: st.name, icon: st.icon, slots: (st.slots ?? []).map((sl) => sl.runes.map((r) => r.id)) };
      for (const slot of st.slots ?? []) {
        for (const r of slot.runes ?? []) {
          runesById[r.id] = { id: r.id, name: r.name, icon: r.icon, styleId: st.id };
        }
      }
    }

    const recsByChampKey: Record<string, RuneRec[]> = {};
    for (const entry of rawRecs) {
      if (entry.championId && Array.isArray(entry.runeRecommendations)) {
        recsByChampKey[String(entry.championId)] = entry.runeRecommendations;
      }
    }

    return { version, items, itemsById, runesById, stylesById, recsByChampKey };
  })();
  cachePromise
    .then((data) => {
      if (cachedVersion === version) ready = data;
    })
    .catch(() => {
      cachePromise = null;
    });
  return cachePromise;
}

export function useMetaData(version: string | null): { data: MetaData | null; error: string | null } {
  // Si ya está cargado se usa desde el primer dibujo: cambiar de sección no enseña «Cargando…».
  const [state, setState] = useState<{ data: MetaData | null; error: string | null }>(() => ({ data: version && ready?.version === version ? ready : null, error: null }));
  useEffect(() => {
    if (!version) return;
    let alive = true;
    let timer: number | undefined;
    const load = (wait: number) => {
      loadMetaData(version)
        .then((data) => alive && setState((prev) => (prev.data === data && !prev.error ? prev : { data, error: null })))
        .catch((e: Error) => {
          if (!alive) return;
          setState((prev) => ({ data: prev.data, error: e.message }));
          timer = window.setTimeout(() => load(Math.min(wait * 2, 60_000)), wait);
        });
    };
    load(3_000);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [version]);
  return state;
}
