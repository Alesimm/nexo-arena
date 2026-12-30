/** Notas propias por campeón y, si se quiere, contra un rival concreto. */
export type Notes = Record<string, string>;

export const NOTE_MAX = 600;
const MAX_NOTES = 1000;

export const noteKey = (champId: string, rivalId?: string | null): string => (rivalId ? `${champId}|${rivalId}` : champId);

export function withNote(notes: Notes, key: string, text: string): Notes {
  const next = { ...notes };
  if (text.trim()) next[key] = text.slice(0, NOTE_MAX);
  else delete next[key];
  return next;
}

export function cleanNotes(raw: unknown): Notes {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw)
      .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim().length > 0 && /^[A-Za-z0-9]+(\|[A-Za-z0-9]+)?$/.test(e[0]))
      .slice(0, MAX_NOTES)
      .map(([k, v]) => [k, v.slice(0, NOTE_MAX)]),
  );
}
