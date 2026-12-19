import { useEffect, useState } from 'react';
import { cx } from './kit';

/**
 * Pantalla de bienvenida suave al iniciar (~2.3 s total con disolución sedosa):
 * - Halo cálido y anillo expansivo bermellón.
 * - Entrada tranquila del logo Cristal del Nexo, título y subtítulo.
 * - Salida progresiva (`cubic-bezier(0.22, 1, 0.36, 1)`) hacia la app sin corte brusco.
 */
export function SplashScreen({ enabled = true, onReveal }: { enabled?: boolean; onReveal?: () => void }) {
  const [phase, setPhase] = useState<'in' | 'out' | 'done'>(() => (enabled ? 'in' : 'done'));

  useEffect(() => {
    if (!enabled) {
      setPhase('done');
      onReveal?.();
      return;
    }
    const tOut = window.setTimeout(() => {
      setPhase('out');
      onReveal?.();
    }, 1520);
    const tDone = window.setTimeout(() => setPhase('done'), 2300);
    return () => {
      window.clearTimeout(tOut);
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
          <i />
        </div>
      </div>
    </div>
  );
}
