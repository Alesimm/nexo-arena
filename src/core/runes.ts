import type { LaneMatchupGuide, OpggBuildData } from '../bridge/client';
import type { MetaData } from '../data/meta';

export interface RuneOption {
  id: string;
  /** Estilo de juego que favorece la piedra angular. */
  style: string;
  source: string;
  primaryStyleId: number;
  primaryIds: number[];
  secondaryStyleId: number;
  secondaryIds: number[];
  statModIds: number[];
  winRate?: number;
  games?: number;
}

const KEYSTONE_STYLE: Record<number, string> = {
  8005: 'Duelos cortos',
  8008: 'Ataques sostenidos',
  8010: 'Peleas largas',
  8021: 'Aguante en línea',
  8112: 'Explosivo',
  8128: 'Escalado',
  9923: 'Intercambio rápido',
  8214: 'Hostigar y apoyar',
  8229: 'Poke a distancia',
  8230: 'Movilidad',
  8437: 'Intercambios cortos',
  8439: 'Iniciar peleas',
  8465: 'Proteger aliados',
  8466: 'Aguantar y golpear',
  8351: 'Control',
  8360: 'Flexible',
  8369: 'Daño y oro',
};

export const DEFAULT_SHARDS = [5008, 5008, 5001];
/** Filas de fragmentos tal como aparecen en el cliente. */
export const SHARD_ROWS = [
  [5008, 5005, 5007],
  [5008, 5010, 5001],
  [5011, 5013, 5001],
];
const SHARD = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/perk-images/statmods/';
export const SHARD_INFO: Record<number, { name: string; icon: string }> = {
  5008: { name: 'Fuerza adaptable', icon: `${SHARD}statmodsadaptiveforceicon.png` },
  5005: { name: 'Velocidad de ataque', icon: `${SHARD}statmodsattackspeedicon.png` },
  5007: { name: 'Velocidad de habilidades', icon: `${SHARD}statmodscdrscalingicon.png` },
  5010: { name: 'Velocidad de movimiento', icon: `${SHARD}statmodsmovementspeedicon.png` },
  5001: { name: 'Vida por nivel', icon: `${SHARD}statmodshealthscalingicon.png` },
  5011: { name: 'Vida', icon: `${SHARD}statmodshealthplusicon.png` },
  5013: { name: 'Tenacidad', icon: `${SHARD}statmodstenacityicon.png` },
};

const MIN_MATCHUP_GAMES = 40;
/** Con menos partidas la página del duelo se ofrece, pero no pasa por delante del meta general. */
const TRUSTED_MATCHUP_GAMES = 150;

/** Páginas para elegir, de más a menos recomendable; una por estilo de juego. */
export function buildRuneOptions(input: {
  matchup: LaneMatchupGuide | null;
  opponentName?: string;
  build: OpggBuildData | null;
  meta: MetaData | null;
  champKey: string;
  mapId: number;
  position?: string | null;
}): RuneOption[] {
  const { matchup, build, meta } = input;
  const vs: RuneOption[] = [];
  const general: RuneOption[] = [];
  const make = (raw: { primaryStyleId: number; primaryIds: number[]; secondaryStyleId: number; secondaryIds: number[]; statModIds?: number[]; play?: number; win?: number }, source: string): RuneOption | null => {
    if (raw.primaryIds.length < 4 || raw.secondaryIds.length < 2) return null;
    const keystone = raw.primaryIds[0];
    return {
      id: `${source}:${raw.primaryIds.join('-')}:${raw.secondaryIds.join('-')}`,
      style: KEYSTONE_STYLE[keystone] ?? meta?.runesById[keystone]?.name ?? 'Estándar',
      source,
      primaryStyleId: raw.primaryStyleId,
      primaryIds: raw.primaryIds.slice(0, 4),
      secondaryStyleId: raw.secondaryStyleId,
      secondaryIds: raw.secondaryIds.slice(0, 2),
      statModIds: raw.statModIds?.length === 3 ? raw.statModIds : DEFAULT_SHARDS,
      winRate: raw.play ? (raw.win ?? 0) / raw.play : undefined,
      games: raw.play || undefined,
    };
  };
  const push = (list: RuneOption[], option: RuneOption | null) => option && list.push(option);

  // Contra un rival concreto manda ganar, no la costumbre; con pocas partidas la tasa se acerca al 50 %.
  const solid = (p: { play: number; win: number }) => (p.win + 100) / (p.play + 200);
  const duel = [...(matchup?.runePages ?? (matchup?.runes ? [matchup.runes] : []))].sort((a, b) => solid(b) - solid(a));
  for (const page of duel) {
    if (page.play >= MIN_MATCHUP_GAMES) push(vs, make(page, `Contra ${input.opponentName ?? 'tu rival'}`));
  }
  if (build?.runes) push(general, make(build.runes, 'Más usada'));
  const recs = (meta?.recsByChampKey[input.champKey] ?? []).filter((r) => r.mapId === input.mapId);
  const pos = input.position?.toUpperCase();
  const own = recs.filter((r) => pos && r.position.toUpperCase() === pos);
  for (const r of own.length ? own : recs) {
    push(general, make({ primaryStyleId: r.primaryPerkStyleId, primaryIds: r.perkIds.slice(0, 4), secondaryStyleId: r.secondaryPerkStyleId, secondaryIds: r.perkIds.slice(4, 6), statModIds: r.perkIds.slice(6, 9) }, 'Recomendada por Riot'));
  }

  const ordered = (vs[0]?.games ?? 0) >= TRUSTED_MATCHUP_GAMES ? [...vs, ...general] : [...general.slice(0, 1), ...vs, ...general.slice(1)];
  const unique = ordered.filter((o, i) => ordered.findIndex((x) => x.primaryIds[0] === o.primaryIds[0] && x.secondaryStyleId === o.secondaryStyleId) === i);
  // Primero un estilo distinto por página; las variantes de la misma piedra angular solo rellenan hasta tres.
  const styles = unique.filter((o, i) => unique.findIndex((x) => x.primaryIds[0] === o.primaryIds[0]) === i).slice(0, 4);
  const variants = unique.filter((o) => !styles.includes(o)).slice(0, Math.max(0, 3 - styles.length));
  return [...styles, ...variants];
}

export const runePerks = (o: RuneOption): number[] => [...o.primaryIds, ...o.secondaryIds, ...o.statModIds];
