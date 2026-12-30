/** Nombres de cola, antigüedad y duración de una partida. */
export const QUEUE_NAME: Record<number, string> = {
  400: 'Normal reclutamiento',
  420: 'Solo / Dúo',
  430: 'Selección a ciegas',
  440: 'Flexible',
  450: 'ARAM',
  480: 'Partida rápida',
  490: 'Partida rápida',
  1700: 'Arena',
  0: 'Personalizada',
};

export function fmtAgo(at: number): string {
  const diff = Math.max(0, Date.now() - at);
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `Hace ${Math.max(1, mins)} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Hace ${hrs} h`;
  return `Hace ${Math.floor(hrs / 24)} d`;
}

export function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Día en que se guardaron unos datos: «28 de diciembre». */
export const savedDay = (at: number): string => new Date(at).toLocaleDateString('es', { day: 'numeric', month: 'long' });
