/** Etiqueta con la que nace una cuenta en cada región. Quien nunca la cambió sigue teniendo esta. */
const DEFAULT_TAG: Record<string, string> = {
  LAS: 'LAS',
  LAN: 'LAN',
  BR: 'BR1',
  NA: 'NA1',
  EUW: 'EUW',
  EUNE: 'EUNE',
  TR: 'TR1',
  ME: 'ME1',
  KR: 'KR1',
  JP: 'JP1',
  OCE: 'OCE',
  SEA: 'SG2',
  TW: 'TW2',
  VN: 'VN2',
};

/** Riot ID tal como se escribió o, si falta la etiqueta, con la habitual de la región (`guessed`). */
export function completeRiotId(text: string, region: string): { riotId: string; guessed: boolean } | null {
  const [name, ...rest] = text.split('#').map((part) => part.trim().replace(/\s+/g, ' '));
  const tag = rest.join('');
  if (!name) return null;
  if (tag) return { riotId: `${name}#${tag}`, guessed: false };
  return { riotId: `${name}#${DEFAULT_TAG[region.toUpperCase()] ?? region.toUpperCase()}`, guessed: true };
}
