import { expect, it } from 'vitest';
import { advantageOf, laneAdvice } from '../src/core/laneAdvice';

it('reconoce de quién es la ventaja aunque el nombre venga en inglés', () => {
  expect(advantageOf("Kai'Sa", { id: 'Kaisa', name: "Kai'Sa" })).toBe(true);
  expect(advantageOf('Dr. Mundo', { id: 'DrMundo', name: 'Doctor Mundo' })).toBe(true);
  expect(advantageOf('Ornn', { id: 'Darius', name: 'Darius' })).toBe(false);
  expect(advantageOf(null, { id: 'Darius', name: 'Darius' })).toBeNull();
});

it('una línea igualada no es una ventaja del rival', () => {
  const nami = { id: 'Nami', name: 'Nami' };
  expect(advantageOf('EVEN', nami)).toBeNull();
  expect(laneAdvice({ lane: advantageOf('EVEN', nami), duel: null, winRate: 0.5, games: 900 }, 'Leona')).toBeNull();
});

it('explica la línea y solo usa el porcentaje con muestra suficiente', () => {
  const facts = { lane: true, duel: true, winRate: 0.485, games: 3430 };
  expect(laneAdvice(facts, 'Ornn')).toMatch(/dominar la línea.*se pierden más/);
  expect(laneAdvice({ ...facts, games: 40 }, 'Ornn')).not.toMatch(/se pierden/);
  expect(laneAdvice({ lane: null, duel: null, winRate: 0.5, games: 900 }, 'Ornn')).toBeNull();
});
