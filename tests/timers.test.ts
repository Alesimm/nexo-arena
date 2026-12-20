import { describe, expect, it } from 'vitest';
import { computeBackAdvice, computeJunglePath, computeMapTimers, computeNextSkillKey, computeSkillHint, detectMapId, fmtTimer, nextCannonWaveSec } from '../src/core/timers';

describe('timers y guía táctica del overlay', () => {
  it('calcula timers públicos en Grieta (Escurridizo, Dragón, Larvas, Heraldo, Atakhan, Barón)', () => {
    const t = computeMapTimers({ gameTime: 180, mapId: 11 });
    expect(t.find((x) => x.id === 'scuttle')?.remainingSec).toBe(30);
    expect(t.find((x) => x.id === 'scuttle')?.status).toBe('soon');
    expect(t.find((x) => x.id === 'dragon')?.remainingSec).toBe(120);
    expect(t.find((x) => x.id === 'baron')?.remainingSec).toBe(1320);
  });

  it('calcula exactamente la cura de ARAM (primera 2:00, luego cada 1:30)', () => {
    const before = computeMapTimers({ gameTime: 90, mapId: 12 });
    expect(before).toHaveLength(1);
    expect(before[0].remainingSec).toBe(30);

    const cycle = computeMapTimers({ gameTime: 150, mapId: 12 });
    expect(cycle[0].remainingSec).toBe(60);

    const ready = computeMapTimers({ gameTime: 210, mapId: 12 });
    expect(ready[0].status).toBe('ready');
  });

  it('calcula consejo de back y oleada de cañón en Grieta y reset en ARAM', () => {
    expect(fmtTimer(125)).toBe('2:05');
    expect(nextCannonWaveSec(100)).toBe(25);
    expect(nextCannonWaveSec(125)).toBe(0);

    const stay = computeBackAdvice({ gameTime: 220, gold: 600, mapId: 11, role: 'MID' });
    expect(stay.tone).toBe('info');

    const good = computeBackAdvice({ gameTime: 240, gold: 1350, mapId: 11, role: 'BOTTOM' });
    expect(good.tone).toBe('good');

    const urgent = computeBackAdvice({ gameTime: 600, gold: 3200, mapId: 11, role: 'MID' });
    expect(urgent.tone).toBe('warn');

    const aramReset = computeBackAdvice({ gameTime: 300, gold: 2950, mapId: 12 });
    expect(aramReset.tone).toBe('warn');
  });

  it('sugiere ruta de jungla según arquetipo y prioridad de R en niveles 6/11/16', () => {
    expect(computeJunglePath(['Assassin']).title).toContain('agresiva');
    expect(computeJunglePath(['Tank']).title).toContain('seguro');
    expect(computeJunglePath(['Fighter']).steps).toContain('Escurridizo 3:30');

    expect(computeSkillHint(6, ['Q', 'W', 'E']).urgentR).toBe(true);
    expect(computeSkillHint(4, ['Q', 'W', 'E']).headline).toContain('Q');

    expect(computeNextSkillKey(6, ['Q', 'W', 'E', 'Q', 'Q', 'W']).key).toBe('R');
    expect(computeNextSkillKey(6, ['Q', 'W', 'E', 'Q', 'Q', 'W']).urgentR).toBe(true);
    expect(computeNextSkillKey(3, ['Q', 'W', 'E', 'Q', 'Q']).key).toBe('E');
    expect(computeNextSkillKey(4, null, ['W', 'Q', 'E']).key).toBe('W');

    expect(detectMapId('ARAM', '')).toBe(12);
    expect(detectMapId('KIWI', 'ARAM Caos')).toBe(12);
    expect(detectMapId('CLASSIC', 'ARAM')).toBe(12);
    expect(detectMapId('CLASSIC', 'Clasificatoria Solo/Dúo')).toBe(11);
    expect(detectMapId('CLASSIC', 'Normal Reclutamiento')).toBe(11);
  });
});
