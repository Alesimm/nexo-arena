import { useEffect, useRef, useState } from 'react';
import { cx } from './kit';

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Pantalla de bienvenida fluida a 60 fps impulsada por `requestAnimationFrame`:
 * - Arranca tras dos frames de pintado real (nunca se pierde detrás de la ventana oculta).
 * - La barra de carga avanza suavemente de 0 % → 100 % mientras termina de montar la app.
 * - Transición de salida suave (opacity + transform en GPU) revelando la interfaz principal.
 */
export function SplashScreen({ enabled = true, onReveal }: { enabled?: boolean; onReveal?: () => void }) {
  const [phase, setPhase] = useState<'in' | 'out' | 'done'>(() => (enabled ? 'in' : 'done'));
  const barRef = useRef<HTMLElement | null>(null);
  const revealedRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setPhase('done');
      if (!revealedRef.current) {
        revealedRef.current = true;
        onReveal?.();
      }
      return;
    }

    let rafId = 0;
    let rafInit1 = 0;
    let rafInit2 = 0;
    let tHold = 0;
    let tDone = 0;
    let cancelled = false;

    const DURATION_MS = 1280;
    const HOLD_MS = 180;
    const EXIT_MS = 640;

    const startLoop = () => {
      const start = performance.now();
      const tick = (now: number) => {
        if (cancelled) return;
        const raw = Math.min(1, (now - start) / DURATION_MS);
        const eased = easeOutCubic(raw);
        if (barRef.current) {
          barRef.current.style.transform = `scaleX(${eased.toFixed(4)})`;
        }
        if (raw < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          tHold = window.setTimeout(() => {
            if (cancelled) return;
            setPhase('out');
            if (!revealedRef.current) {
              revealedRef.current = true;
              onReveal?.();
            }
            tDone = window.setTimeout(() => {
              if (!cancelled) setPhase('done');
            }, EXIT_MS);
          }, HOLD_MS);
        }
      };
      rafId = requestAnimationFrame(tick);
    };

    // Espera 2 frames para garantizar que la ventana ya sea visible antes de arrancar la barra.
    rafInit1 = requestAnimationFrame(() => {
      rafInit2 = requestAnimationFrame(startLoop);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafInit1);
      cancelAnimationFrame(rafInit2);
      cancelAnimationFrame(rafId);
      window.clearTimeout(tHold);
      window.clearTimeout(tDone);
    };
  }, [enabled, onReveal]);

  if (phase === 'done') return null;

  return (
    <div className={cx('nexo-splash', phase === 'out' && 'leaving')} aria-hidden="true">
      <div className="nexo-splash-glow" />
      <div className="nexo-splash-inner">
        <div className="nexo-splash-emblem">
          <span className="nexo-splash-ring" />
          <div className="nexo-splash-logo">
            <img src="./brand-logo.png" width={92} height={92} alt="" />
          </div>
        </div>
        <div className="nexo-splash-copy">
          <strong>Nexo Arena</strong>
          <small>Tu grieta, en vivo.</small>
        </div>
        <div className="nexo-splash-bar">
          <i ref={barRef} style={{ transform: 'scaleX(0)' }} />
        </div>
      </div>
    </div>
  );
}
