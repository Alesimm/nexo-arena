import { describe, expect, it } from 'vitest';
import { hasUserData, parseAppState } from '../src/core/appState';
import { cleanNotes, noteKey, NOTE_MAX, withNote } from '../src/core/notes';
import { rankPartners } from '../src/core/partners';

describe('notas', () => {
  it('guarda, recorta y borra al vaciar', () => {
    const key = noteKey('LeeSin', 'Ahri');
    const one = withNote({}, key, 'x'.repeat(NOTE_MAX + 50));
    expect(one['LeeSin|Ahri']).toHaveLength(NOTE_MAX);
    expect(withNote(one, key, '  ')).toEqual({});
  });
  it('sobreviven a una copia de seguridad y descartan lo inválido', () => {
    const s = parseAppState({ version: 1, players: [], games: [], notes: { Ahri: 'hola', '<b>': 'no', Lux: 3 } })!;
    expect(s.notes).toEqual({ Ahri: 'hola' });
    expect(hasUserData(s)).toBe(true);
    expect(cleanNotes(['a'])).toEqual({});
  });
  it('una copia antigua sin notas sigue siendo válida', () => {
    expect(parseAppState({ version: 1, players: [], games: [] })!.notes).toEqual({});
  });
});

it('los compañeros con mucha muestra ganan a los porcentajes de pocas partidas', () => {
  const row = (championId: string, play: number, win: number) => ({ championId, name: championId, play, win, winRate: win / play });
  expect(rankPartners([row('a', 300, 170), row('b', 9000, 4860), row('c', 40, 40)]).map((r) => r.championId)).toEqual(['b', 'a']);
});
