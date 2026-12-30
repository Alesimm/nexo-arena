/** Nombres de cola, antigüedad y duración de una partida. */
const QUEUE_NAME: Record<number, string> = {
  0: 'Personalizada',
  400: 'Normal',
  420: 'Solo / Dúo',
  430: 'A ciegas',
  440: 'Flexible',
  450: 'ARAM',
  480: 'Rápida',
  490: 'Rápida',
  900: 'URF',
  1700: 'Arena',
};
const MODE_NAME: Record<string, string> = {
  CLASSIC: 'Grieta',
  ARAM: 'ARAM',
  KIWI: 'ARAM Caos',
  URF: 'URF',
  ARURF: 'URF',
  CHERRY: 'Arena',
  PRACTICETOOL: 'Práctica',
};

export const queueName = (m: { queueId: number; mode: string }): string => QUEUE_NAME[m.queueId] ?? MODE_NAME[m.mode] ?? 'Otro modo';

export function fmtAgo(at: number): string {
  if (!at) return '';
  const diff = Math.max(0, Date.now() - at);
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `Hace ${Math.max(1, mins)} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Hace ${hrs} h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `Hace ${days} d`;
  return new Date(at).toLocaleDateString('es', { day: 'numeric', month: 'short' });
}

export function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Día en que se guardaron unos datos: «28 de diciembre». */
export const savedDay = (at: number): string => new Date(at).toLocaleDateString('es', { day: 'numeric', month: 'long' });

const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** Cabecera de un día del historial: «Hoy», «Ayer» o «Lunes, 28 de diciembre». */
export function dayLabel(at: number, now = Date.now()): string {
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  if (days <= 0) return 'Hoy';
  if (days === 1) return 'Ayer';
  const text = new Date(at).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  return text[0].toUpperCase() + text.slice(1);
}

/** Agrupa por día una lista que ya viene de reciente a antigua. */
export function groupByDay<T extends { at: number }>(list: T[], now = Date.now()): { label: string; items: T[] }[] {
  const out: { label: string; items: T[] }[] = [];
  for (const item of list) {
    const label = dayLabel(item.at, now);
    const last = out[out.length - 1];
    if (last?.label === label) last.items.push(item);
    else out.push({ label, items: [item] });
  }
  return out;
}
