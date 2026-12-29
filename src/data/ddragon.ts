import { useSyncExternalStore } from 'react';
import { getState } from '../store/store';

/**
 * Data Dragon: la fuente oficial de Riot para datos y arte de campeones.
 * No necesita clave de API y permite peticiones desde el navegador.
 */
const CDN = 'https://ddragon.leagueoflegends.com';

export interface Champ {
  id: string;
  key: string;
  name: string;
  title: string;
  blurb: string;
  tags: string[];
  partype: string;
  info: { attack: number; defense: number; magic: number; difficulty: number };
  stats: Record<string, number>;
}

export interface ChampData {
  version: string;
  list: Champ[];
  byId: Record<string, Champ>;
  byKey: Record<string, Champ>;
}

export interface ChampAbility {
  name: string;
  icon: string;
  slot: 'P' | 'Q' | 'W' | 'E' | 'R';
}

export const TAG_LABEL: Record<string, string> = {
  Fighter: 'Luchador',
  Tank: 'Tanque',
  Mage: 'Mago',
  Assassin: 'Asesino',
  Marksman: 'Tirador',
  Support: 'Soporte',
};

/** Clases de Data Dragon que encajan con cada rol (aproximación para sorteos por rol). */
export const ROLE_TAGS: Record<string, string[]> = {
  TOP: ['Fighter', 'Tank'],
  JUNGLE: ['Fighter', 'Assassin', 'Tank'],
  MID: ['Mage', 'Assassin'],
  ADC: ['Marksman'],
  SUPPORT: ['Support'],
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Data Dragon respondió ${res.status}`);
  return (await res.json()) as T;
}

const cache = new Map<string, Promise<ChampData>>();

export function loadChampions(locale = getState().settings.locale): Promise<ChampData> {
  let p = cache.get(locale);
  if (!p) {
    p = (async () => {
      const versions = await getJson<string[]>(`${CDN}/api/versions.json`);
      const version = versions[0];
      const raw = await getJson<{ data: Record<string, Champ> }>(`${CDN}/cdn/${version}/data/${locale}/champion.json`);
      const list = Object.values(raw.data).sort((a, b) => a.name.localeCompare(b.name, 'es'));
      const byId: Record<string, Champ> = {};
      const byKey: Record<string, Champ> = {};
      for (const c of list) {
        byId[c.id] = c;
        byKey[c.key] = c;
      }
      return { version, list, byId, byKey };
    })();
    cache.set(locale, p);
    p.catch(() => cache.delete(locale));
  }
  return p;
}

export interface ChampState {
  data: ChampData | null;
  error: string | null;
}

let shared: ChampState = { data: null, error: null };
const champSubs = new Set<() => void>();
let loadingChamps = false;
let retryMs = 3_000;

/** Carga compartida: conserva lo que ya hay si falla la red y reintenta sola hasta conseguirlo. */
function refreshChampions(): void {
  if (loadingChamps) return;
  loadingChamps = true;
  loadChampions()
    .then((data) => {
      shared = { data, error: null };
      retryMs = 3_000;
    })
    .catch((e: Error) => {
      shared = { data: shared.data, error: e.message };
      window.setTimeout(refreshChampions, retryMs);
      retryMs = Math.min(retryMs * 2, 60_000);
    })
    .finally(() => {
      loadingChamps = false;
      champSubs.forEach((l) => l());
    });
}

// La app vive días en la bandeja: cada 3 h se vuelve a consultar para recoger un parche nuevo.
if (typeof window !== 'undefined') {
  window.setInterval(() => {
    cache.clear();
    if (champSubs.size) refreshChampions();
    else shared = { data: null, error: null };
  }, 3 * 3_600_000);
}

const subscribeChamps = (l: () => void) => {
  champSubs.add(l);
  if (!shared.data) refreshChampions();
  return () => {
    champSubs.delete(l);
  };
};

export function useChampions(): ChampState {
  return useSyncExternalStore(subscribeChamps, () => shared);
}

const abilitiesCache = new Map<string, Promise<Record<string, ChampAbility[]>>>();

/** Habilidades de todos los campeones (archivo grande: solo se descarga al abrir ese minijuego). */
export function loadAbilities(version: string, locale = getState().settings.locale): Promise<Record<string, ChampAbility[]>> {
  const key = `${version}:${locale}`;
  let req = abilitiesCache.get(key);
  if (!req) {
    req = getJson<{
      data: Record<string, { spells: { name: string; image: { full: string } }[]; passive: { name: string; image: { full: string } } }>;
    }>(`${CDN}/cdn/${version}/data/${locale}/championFull.json`).then((raw) => {
      const out: Record<string, ChampAbility[]> = {};
      const slots = ['Q', 'W', 'E', 'R'] as const;
      for (const [id, c] of Object.entries(raw.data)) {
        out[id] = [
          { name: c.passive.name, icon: `${CDN}/cdn/${version}/img/passive/${c.passive.image.full}`, slot: 'P' },
          ...c.spells.slice(0, 4).map((s, i) => ({ name: s.name, icon: `${CDN}/cdn/${version}/img/spell/${s.image.full}`, slot: slots[i] })),
        ];
      }
      return out;
    });
    req.catch(() => abilitiesCache.delete(key));
    abilitiesCache.set(key, req);
  }
  return req;
}

export const img = {
  square: (version: string, id: string) => `${CDN}/cdn/${version}/img/champion/${id}.png`,
  splash: (id: string, skin = 0) => `${CDN}/cdn/img/champion/splash/${id}_${skin}.jpg`,
  loading: (id: string, skin = 0) => `${CDN}/cdn/img/champion/loading/${id}_${skin}.jpg`,
  item: (version: string, id: number) => `${CDN}/cdn/${version}/img/item/${id}.png`,
  spell: (version: string, id: string) => `${CDN}/cdn/${version}/img/spell/${id}.png`,
  profileIcon: (version: string, id: number) => `${CDN}/cdn/${version}/img/profileicon/${id}.png`,
  rankCrest: (tier?: string | null) =>
    `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-shared-components/global/default/${(tier || 'unranked').toLowerCase()}.png`,
};

/** Convierte el nombre interno que da el cliente en partida (p. ej. "game_character_displayname_Annie") en id. */
export function champFromLive(data: ChampData, raw: string | undefined, display: string | undefined): Champ | undefined {
  const tail = raw?.split('_').pop();
  if (tail) {
    const hit = data.byId[tail] ?? data.list.find((c) => c.id.toLowerCase() === tail.toLowerCase());
    if (hit) return hit;
  }
  return display ? data.list.find((c) => c.name.toLowerCase() === display.toLowerCase()) : undefined;
}
