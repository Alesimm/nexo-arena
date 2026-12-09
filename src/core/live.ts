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
