// Modelo de dominio. Todo gira en torno a partidas personalizadas de League of Legends.

export const ROLES = ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<string, string> = {
  TOP: 'Top',
  JUNGLE: 'Jungla',
  MID: 'Mid',
  ADC: 'ADC',
  SUPPORT: 'Support',
};

/** Roles en juego por defecto según el tamaño del equipo. En menos de 5v5 son editables. */
export const DEFAULT_ROLE_SET: Record<number, string[]> = {
  1: ['MID'],
  2: ['ADC', 'SUPPORT'],
  3: ['TOP', 'JUNGLE', 'MID'],
  4: ['TOP', 'JUNGLE', 'MID', 'ADC'],
  5: ['TOP', 'JUNGLE', 'MID', 'ADC', 'SUPPORT'],
};

export const REGIONS = ['LAS', 'LAN', 'BR', 'NA', 'EUW', 'EUNE', 'TR', 'ME', 'KR', 'JP', 'OCE', 'SEA', 'TW', 'VN'] as const;

export const GAME_MODES = [
  'Grieta del Invocador',
  'ARAM',
  'Selección a ciegas',
  'Reclutamiento de torneo',
  'Todos al azar',
  '1v1 Abismo de los Lamentos',
  'Personalizado',
] as const;

export type Avatar = { kind: 'champion'; championId: string } | { kind: 'emblem'; hue: number };

export interface Player {
  id: string;
  /** Nombre de usuario dentro de la plataforma. */
  username: string;
  /** Apodo con el que lo conoce el grupo. */
  nickname: string;
  /** Riot ID completo: Nombre#TAG. */
  riotId: string;
  region: string;
  avatar: Avatar;
  favoriteChampions: string[];
  /** Roles habituales en orden de preferencia. */
  roles: Role[];
  /** Nivel de habilidad interno (1-10) asignado por el grupo. */
  skill: number;
  /** Puntuación interna tipo Elo; arranca según `skill` y se mueve con los resultados. */
  rating: number;
  createdAt: number;
}

export interface SidePlayer {
  playerId: string;
  role?: string;
  championId?: string;
  k?: number;
  d?: number;
  a?: number;
  cs?: number;
  gold?: number;
  damage?: number;
}

export interface GameSide {
  teamId?: string;
  name: string;
  players: SidePlayer[];
}

export interface GameRecord {
  id: string;
  playedAt: number;
  teamSize: number;
  gameMode: string;
  /** 0 = lado azul, 1 = lado rojo. */
  sides: [GameSide, GameSide];
  winner: 0 | 1;
  durationMin?: number;
  mvpId?: string;
  tournamentId?: string;
  matchId?: string;
  source: 'manual' | 'live';
  /** Id de la partida en el cliente de LoL cuando se importó (evita registrarla dos veces). */
  externalId?: string;
  /** Cambio de puntuación aplicado a cada jugador (para poder deshacerlo). */
  ratingDelta: Record<string, number>;
  notes?: string;
}

export interface Team {
  id: string;
  name: string;
  hue: number;
  playerIds: string[];
  roles: Record<string, string>;
}

export type Slot = { t: 'team'; id: string } | { t: 'bye' } | { t: 'w'; m: string } | { t: 'l'; m: string };

export type BracketKind = 'W' | 'L' | 'GF' | '3P' | 'RR';

export interface TMatch {
  id: string;
  bracket: BracketKind;
  round: number;
  index: number;
  a: Slot;
  b: Slot;
  bestOf: number;
  /** Id del equipo ganador de cada partida de la serie, en orden. */
  wins: string[];
  /** Partidas registradas (GameRecord) asociadas, en el mismo orden que `wins`. */
  gameIds: string[];
}

export type TournamentFormat = 'single' | 'double' | 'roundrobin';

export const FORMAT_LABEL: Record<TournamentFormat, string> = {
  single: 'Eliminación directa',
  double: 'Doble eliminación',
  roundrobin: 'Liga (todos contra todos)',
};

export interface Tournament {
  id: string;
  name: string;
  format: TournamentFormat;
  teamSize: number;
  bestOf: number;
  finalBestOf: number;
  thirdPlace: boolean;
  doubleRound: boolean;
  gameMode: string;
  rules: string;
  bannedChampions: string[];
  restrictions: string[];
  roleSet: string[];
  teams: Team[];
  matches: TMatch[];
  /** predicciones[matchId][playerId] = teamId */
  predictions: Record<string, Record<string, string>>;
  createdAt: number;
}

/** Partida personalizada en preparación o en curso (aún sin resultado). */
export interface PendingMatch {
  teamSize: number;
  gameMode: string;
  sides: [GameSide, GameSide];
  startedAt: number;
  tournamentId?: string;
  matchId?: string;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  answer: number;
  note?: string;
}

export interface QuizPack {
  id: string;
  name: string;
  description: string;
  questions: QuizQuestion[];
  builtin?: boolean;
}

export interface WheelEntry {
  label: string;
  weight: number;
}

export interface CustomWheel {
  id: string;
  name: string;
  entries: WheelEntry[];
}

export const ACCENTS = ['signal', 'violet', 'blue', 'teal', 'amber', 'rose'] as const;
export type Accent = (typeof ACCENTS)[number];

export const OVERLAY_CORNERS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type OverlayCorner = (typeof OVERLAY_CORNERS)[number];

/** Atajos que se ofrecen para abrir el overlay (formato de acelerador de Electron). */
export const OVERLAY_HOTKEYS = ['Control+Shift+Space', 'F9', 'F8', 'Insert', 'Alt+Z', 'Shift+Tab', 'Control+Shift+O'] as const;

export interface OverlaySettings {
  enabled: boolean;
  /** Muestra calificaciones D–S directamente sobre las 3 cartas de aumentos en ARAM Caos / Arena. */
  augmentOverlay?: boolean;
  hotkey: string;
  /** Mostrar el mini marcador al empezar una partida. */
  autoShow: boolean;
  corner: OverlayCorner;
  /** 0.4 – 1 */
  opacity: number;
  /** 0.8 – 1.4 */
  scale: number;
  showGold: boolean;
  showObjectives: boolean;
  /** Timers públicos de mapa: Dragón, Larvas, Heraldo, Barón, Escurridizo y Curas de ARAM. */
  showTimers?: boolean;
  /** Indicador compacto de CS/min y oro actual (útil en Ranked). */
  showCsGold?: boolean;
  /** Recomendación de cuándo backear y oleada de cañón. */
  showBackAdvice?: boolean;
  /** Ruta de jungla sugerida al inicio de la partida. */
  showJunglePath?: boolean;
  /** Recordatorio de qué habilidad subir primero / R en niveles 6, 11, 16. */
  showSkillHint?: boolean;
  /** Dibuja un brillo click-through sobre la ranura Q/W/E/R recomendada dentro del juego. */
  showSkillGlow?: boolean;
  /** Dibuja temporizadores click-through (Curas de ARAM / Dragón / Heraldo / Barón) sobre la zona del minimapa. */
  showMinimapTimers?: boolean;
}

export interface MatchDefaults {
  teamSize: number;
  balance: 'balanced' | 'random';
  roleMode: 'preference' | 'random' | 'none';
  gameMode: string;
}

export type AppMode = 'companion' | 'arena';

export interface Settings {
  groupName: string;
  region: string;
  locale: string;
  accent: Accent;
  /** Modo de espacio de trabajo activo: Companion LoL o Arena Amigos. */
  appMode?: AppMode;
  /** Marca la versión del sistema visual para aplicar una sola vez el nuevo acento por defecto. */
  visualStyle?: 'v2';
  density: 'comfortable' | 'compact';
  fontSize: 'sm' | 'md' | 'lg';
  /** Escala global de la ventana principal (0.8 – 1.15). */
  uiScale: number;
  motion: boolean;
  /** Abrir la pantalla «En vivo» cuando se detecta que empieza una partida. */
  autoOpenLive: boolean;
  /** Minimizar a la bandeja del sistema al cerrar la ventana principal. */
  closeToTray: boolean;
  /** Buscar actualizaciones automáticamente en GitHub Releases al abrir y periódicamente. */
  autoCheckUpdates?: boolean;
  match: MatchDefaults;
  overlay: OverlaySettings;
}

export const defaultSettings = (): Settings => ({
  groupName: 'Nuestra Grieta',
  region: 'LAS',
  locale: 'es_MX',
  accent: 'signal',
  appMode: 'companion',
  visualStyle: 'v2',
  density: 'compact',
  fontSize: 'sm',
  uiScale: 0.92,
  motion: true,
  autoOpenLive: true,
  closeToTray: true,
  autoCheckUpdates: true,
  match: { teamSize: 5, balance: 'balanced', roleMode: 'preference', gameMode: GAME_MODES[0] },
  overlay: {
    enabled: false,
    augmentOverlay: true,
    hotkey: OVERLAY_HOTKEYS[0],
    autoShow: true,
    corner: 'top-center',
    opacity: 0.92,
    scale: 1,
    showGold: true,
    showObjectives: true,
    showTimers: true,
    showCsGold: true,
    showBackAdvice: true,
    showJunglePath: true,
    showSkillHint: true,
  },
});

/** Completa unos ajustes guardados (quizá de una versión anterior) con los valores por defecto. */
export function mergeSettings(saved: Partial<Settings> | undefined): Settings {
  const base = defaultSettings();
  const upgradedAccent = saved && !saved.visualStyle && saved.accent === 'violet' ? 'signal' : (saved?.accent ?? base.accent);
  return {
    ...base,
    ...saved,
    accent: upgradedAccent,
    visualStyle: 'v2',
    match: { ...base.match, ...saved?.match },
    overlay: { ...base.overlay, ...saved?.overlay },
  };
}

export interface AppState {
  version: 1;
  players: Player[];
  games: GameRecord[];
  tournaments: Tournament[];
  pending: PendingMatch | null;
  quizPacks: QuizPack[];
  wheels: CustomWheel[];
  settings: Settings;
}

export const skillToRating = (skill: number) => 1000 + (skill - 5) * 80;
