import { describe, expect, it } from 'vitest';
import {
  computeBackAdvice,
  computeInhibTimers,
  computeJunglePath,
  computeLolHudGeometry,
  computeMapTimers,
  computeNextBuyTarget,
  computeNextSkillKey,
  detectMapId,
  fmtTimer,
  nextCannonWaveSec,
} from '../src/core/timers';

describe('timers y guía táctica del overlay', () => {
  it('calcula timers públicos en Grieta (Escurridizo, Dragón, Larvas, Heraldo, Barón)', () => {
    const t = computeMapTimers({ gameTime: 145, mapId: 11 });
    expect(t.find((x) => x.id === 'scuttle')?.remainingSec).toBe(30);
    expect(t.find((x) => x.id === 'scuttle')?.status).toBe('soon');
    expect(t.find((x) => x.id === 'dragon')?.remainingSec).toBe(155);
    expect(t.find((x) => x.id === 'grubs')?.remainingSec).toBe(335);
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
    expect(nextCannonWaveSec(60)).toBe(30);
    expect(nextCannonWaveSec(180)).toBe(0);
    expect(nextCannonWaveSec(900)).toBeNull();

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
    expect(computeJunglePath(['Fighter']).steps).toContain('Escurridizo 2:55');

    expect(computeNextSkillKey(6, ['Q', 'W', 'E', 'Q', 'Q', 'W'])?.key).toBe('R');
    expect(computeNextSkillKey(6, ['Q', 'W', 'E', 'Q', 'Q', 'W'])?.urgentR).toBe(true);
    expect(computeNextSkillKey(3, ['Q', 'W', 'E', 'Q', 'Q'])?.key).toBe('E');
    expect(computeNextSkillKey(4, null, ['W', 'Q', 'E'])?.key).toBe('W');
    // Si todos los puntos de habilidad ya fueron gastados, oculta el aviso por completo.
    expect(computeNextSkillKey(14, ['Q', 'W', 'E'], ['Q', 'W', 'E'], { Q: 5, W: 5, E: 2, R: 2 })).toBeNull();
    // Si queda 1 punto sin gastar en nivel 6 y R está en 0, recomienda R.
    expect(computeNextSkillKey(6, ['Q', 'W', 'E', 'Q', 'Q'], ['Q', 'W', 'E'], { Q: 3, W: 1, E: 1, R: 0 })?.key).toBe('R');
    // En 1920x1080 con MinimapScale 1.56 el minimapa escala > 300 px y se invierte con FlipMiniMap.
    const gRight = computeLolHudGeometry(1920, 1080, { globalScale: 0.07, minimapScale: 1.56, minimapFlip: false });
    expect(gRight.minimap.size).toBeGreaterThan(300);
    expect(gRight.minimap.left).toBeGreaterThan(1500);
    const gLeft = computeLolHudGeometry(1920, 1080, { globalScale: 0.07, minimapScale: 1.56, minimapFlip: true });
    expect(gLeft.minimap.left).toBeLessThan(30);

    expect(detectMapId('ARAM', '')).toBe(12);
    expect(detectMapId('KIWI', 'ARAM Caos')).toBe(12);
    expect(detectMapId('CLASSIC', 'ARAM')).toBe(12);
    expect(detectMapId('CHERRY', 'Arena')).toBe(11);
    expect(detectMapId('CLASSIC', 'Clasificatoria Solo/Dúo')).toBe(11);
    expect(detectMapId('CLASSIC', 'Normal Reclutamiento')).toBe(11);
  });

  it('usa eventos reales de Dragón/Barón, inhibidores caídos, próxima compra y área interior del minimapa', () => {
    const evTimers = computeMapTimers({
      gameTime: 600,
      mapId: 11,
      dragonsTaken: 1,
      lastDragonKillAt: 420,
    });
    expect(evTimers.find((x) => x.id === 'dragon')?.remainingSec).toBe(120); // 420 + 300 - 600

    const inhibs = computeInhibTimers(500, [
      { structure: 'Inhib_T200_L1', team: 200, lane: 'MID', killedAt: 350 },
      { structure: 'Inhib_T100_L2', team: 100, lane: 'BOT', killedAt: 100 }, // ya reapareció (400 <= 500)
    ]);
    expect(inhibs).toHaveLength(1);
    expect(inhibs[0].lane).toBe('MID');
    expect(inhibs[0].remainingSec).toBe(150);

    const items = {
      100: { id: 100, name: 'Botas rápidas', gold: 1000 },
      200: { id: 200, name: 'Capítulo Perdido', gold: 1200 },
      300: { id: 300, name: 'Eco de Luden', gold: 2850 },
    };
    const buyReady = computeNextBuyTarget(1350, [100, 200, 300], [100], items);
    expect(buyReady?.id).toBe(200);
    expect(buyReady?.ready).toBe(true);
    expect(buyReady?.remaining).toBe(0);

    const buyPending = computeNextBuyTarget(1500, [100, 200, 300], [100, 200], items);
    expect(buyPending?.id).toBe(300);
    expect(buyPending?.ready).toBe(false);
    expect(buyPending?.remaining).toBe(1350);

    const geom = computeLolHudGeometry(1920, 1080, { globalScale: 0.07, minimapScale: 1.56, minimapFlip: false });
    expect(geom.minimap.inner.left).toBeGreaterThan(geom.minimap.left);
    expect(geom.minimap.inner.top).toBeGreaterThan(geom.minimap.top);
    expect(geom.minimap.inner.size).toBeLessThan(geom.minimap.size);
  });

  it('muestra un solo objetivo superior y pasa de Larvas a Heraldo y Barón', () => {
    const pit = (gameTime: number, extra = {}) =>
      computeMapTimers({ gameTime, mapId: 11, ...extra }).filter((x) => ['grubs', 'herald', 'baron'].includes(x.id));
    expect(pit(300).map((x) => x.id)).toEqual(['grubs']);
    expect(pit(600, { grubsTaken: 3 }).map((x) => x.id)).toEqual(['herald']);
    expect(pit(900).map((x) => x.id)).toEqual(['herald']);
    expect(pit(960, { heraldsTaken: 1 })[0]).toMatchObject({ id: 'baron', remainingSec: 240 });
    expect(pit(1190).map((x) => x.id)).toEqual(['baron']);
    expect(pit(1400, { lastBaronKillAt: 1300 })[0].remainingSec).toBe(260);
  });

  it('usa el tiempo del Dragón Ancestral cuando ya hay alma', () => {
    const t = computeMapTimers({ gameTime: 1900, mapId: 11, lastDragonKillAt: 1800, soulTaken: true });
    expect(t.find((x) => x.id === 'dragon')).toMatchObject({ label: 'Dragón Ancestral', remainingSec: 260 });
  });

  it('descuenta los componentes propios y reconoce mejoras ya compradas', () => {
    const items = {
      1: { id: 1, name: 'Componente', gold: 400 },
      2: { id: 2, name: 'Intermedio', gold: 1300, from: ['1', '1'] },
      3: { id: 3, name: 'Objeto final', gold: 3000, from: ['2'] },
      4: { id: 4, name: 'Mejora', gold: 3500, from: ['3'] },
    };
    expect(computeNextBuyTarget(0, [3], [1], items)?.cost).toBe(2600);
    expect(computeNextBuyTarget(1700, [3], [2], items)).toMatchObject({ cost: 1700, ready: true });
    expect(computeNextBuyTarget(0, [3], [4], items)).toBeNull();
  });
});
