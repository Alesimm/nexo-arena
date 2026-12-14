// Lógica pura del panel en vivo: ordenar líneas, emparejar rivales y resumir ventajas.
// Solo usa lo que el propio juego enseña en su marcador.

export interface LaneLike {
  team: number;
  position?: string | null;
  itemGold?: number;
}

const LANES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

/** Posición del juego → rol de la plataforma. */
export const LANE_ROLE: Record<string, string> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MIDDLE: 'MID', BOTTOM: 'ADC', UTILITY: 'SUPPORT' };

/** Un equipo tiene líneas fiables si cada jugador trae una posición conocida y ninguna se repite. */
function hasLanes(team: LaneLike[]): boolean {
  const seen = new Set(team.map((p) => p.position));
  return team.length > 0 && seen.size === team.length && team.every((p) => p.position != null && LANES.includes(p.position));
}

export interface LanePair<T> {
  blue?: T;
  red?: T;
  /** Rol compartido, solo cuando ambos equipos traen posiciones fiables. */
  role: string | null;
  /** Oro en objetos del azul menos el del rojo. */
  goldDiff: number;
}

/**
 * Empareja a los jugadores línea contra línea. En las personalizadas el juego no siempre informa
 * la posición: entonces se respeta el orden en que llegan (el de la sala).
 */
export function lanePairs<T extends LaneLike>(players: T[]): LanePair<T>[] {
  const blue = players.filter((p) => p.team !== 200);
  const red = players.filter((p) => p.team === 200);
  const byLane = hasLanes(blue) && hasLanes(red);
  const order = (team: T[]) => (byLane ? team.slice().sort((a, b) => LANES.indexOf(a.position!) - LANES.indexOf(b.position!)) : team);
  const b = order(blue);
  const r = order(red);
  return Array.from({ length: Math.max(b.length, r.length) }, (_, i) => ({
    blue: b[i],
    red: r[i],
    role: byLane && b[i] && r[i] && b[i].position === r[i].position ? LANE_ROLE[b[i].position!] : null,
    goldDiff: (b[i]?.itemGold ?? 0) - (r[i]?.itemGold ?? 0),
  }));
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Súbditos por minuto; sin dato durante el primer minuto y medio (aún no hay oleadas). */
export const csPerMin = (cs: number | undefined, gameTime: number) => (cs == null || gameTime < 90 ? null : cs / (gameTime / 60));

/** Participación en los asesinatos del equipo (0-1). */
export const killShare = (k = 0, a = 0, teamKills = 0) => (teamKills > 0 ? Math.min(1, (k + a) / teamKills) : null);

/** "1.2k", "850". */
export const fmtGold = (n: number) => (Math.abs(n) >= 1000 ? `${(Math.abs(n) / 1000).toFixed(1)}k` : String(Math.round(Math.abs(n))));

/** Reparto del oro en objetos entre los dos equipos: parte del azul (0-1) y diferencia absoluta. */
export function goldLead(blue: number, red: number): { share: number; diff: number } {
  const total = blue + red;
  return { share: total > 0 ? blue / total : 0.5, diff: blue - red };
}

/**
 * Pronóstico del grupo: probabilidad de victoria del lado azul según la media de puntos internos
 * de los jugadores reconocidos. Es la clasificación propia del grupo, no un rango oficial.
 */
export function winChance(blueRatings: number[], redRatings: number[]): number | null {
  if (!blueRatings.length || !redRatings.length) return null;
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  return 1 / (1 + 10 ** ((avg(redRatings) - avg(blueRatings)) / 400));
}

export type MatchWorthKind = 'private-friends' | 'private-other' | 'public' | 'bots' | 'remake' | 'short';

export interface MatchClassification {
  kind: MatchWorthKind;
  visibility: 'private' | 'public';
  worthRecording: boolean;
  label: string;
  reason: string;
  matchedFriends: number;
  humanPlayers: number;
}

const COOP_QUEUE_IDS = new Set([830, 840, 850, 870, 880, 890, 2000]);
const normRid = (s: string) => s.toLowerCase().replace(/\s+/g, '');

/**
 * Clasifica si una partida detectada (en vivo, sala o recién terminada) es pública o privada
 * entre amigos, y si vale la pena registrarla en el ranking interno del grupo.
 */
export function classifyMatchWorth(
  input: {
    isCustom?: boolean;
    queueId?: number | null;
    queueName?: string | null;
    durationSec?: number;
    earlySurrender?: boolean;
    players?: { riotId?: string; bot?: boolean }[];
  },
  registeredPlayers: { riotId?: string }[],
): MatchClassification {
  const players = Array.isArray(input.players) ? input.players : [];
  const humans = players.filter((p) => !p.bot);
  const botsCount = players.length - humans.length;
  const regFull = new Set(registeredPlayers.map((p) => normRid(p.riotId ?? '')).filter(Boolean));
  const regShort = new Set([...regFull].map((id) => id.split('#')[0]));

  let matchedFriends = 0;
  for (const h of humans) {
    const id = normRid(h.riotId ?? '');
    if (!id) continue;
    if (regFull.has(id) || regShort.has(id.split('#')[0])) matchedFriends++;
  }

  const isCustom = Boolean(input.isCustom);
  const isCoop = (input.queueId != null && COOP_QUEUE_IDS.has(input.queueId)) || input.queueName === 'Coop vs IA';

  if (input.earlySurrender) {
    return {
      kind: 'remake',
      visibility: isCustom ? 'private' : 'public',
      worthRecording: false,
      label: 'Remake temprano',
      reason: 'Terminó por rendición anticipada; no cuenta para las estadísticas.',
      matchedFriends,
      humanPlayers: humans.length,
    };
  }
  if (input.durationSec != null && input.durationSec < 180) {
    return {
      kind: 'short',
      visibility: isCustom ? 'private' : 'public',
      worthRecording: false,
      label: 'Partida demasiado corta (< 3 min)',
      reason: 'Dura menos de 3 minutos; probablemente fue una prueba o reinicio.',
      matchedFriends,
      humanPlayers: humans.length,
    };
  }
  if (isCoop || (botsCount > 0 && humans.length <= 1)) {
    return {
      kind: 'bots',
      visibility: isCustom ? 'private' : 'public',
      worthRecording: false,
      label: 'Contra bots / Práctica',
      reason: 'Las partidas contra IA o de práctica no suman al ranking de amigos.',
      matchedFriends,
      humanPlayers: humans.length,
    };
  }
  if (!isCustom) {
    return {
      kind: 'public',
      visibility: 'public',
      worthRecording: false,
      label: input.queueName ? `Pública · ${input.queueName}` : 'Partida pública',
      reason: 'Las colas públicas (Solo/Dúo, ARAM, Normales) solo cuentan para tu perfil personal, no para el grupo.',
      matchedFriends,
      humanPlayers: humans.length,
    };
  }
  if (matchedFriends >= 2 && humans.length >= 2) {
    return {
      kind: 'private-friends',
      visibility: 'private',
      worthRecording: true,
      label: `Privada entre amigos · ${matchedFriends} del grupo`,
      reason: 'Partida personalizada con amigos registrados; lista para guardar y ajustar puntos.',
      matchedFriends,
      humanPlayers: humans.length,
    };
  }
  return {
    kind: 'private-other',
    visibility: 'private',
    worthRecording: false,
    label: humans.length <= 1 ? 'Personalizada en solitario' : 'Personalizada sin amigos registrados',
    reason: 'Faltan al menos 2 jugadores registrados por su Riot ID para contar como partida del grupo.',
    matchedFriends,
    humanPlayers: humans.length,
  };
}
