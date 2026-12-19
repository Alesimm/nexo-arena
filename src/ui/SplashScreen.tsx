import { useEffect, useState } from 'react';
import { cx } from './kit';

/**
 * Pantalla de bienvenida inspirada en la secuencia de AetherWall (~1.65 s):
 * 1) Halo cálido + icono emergiendo con anillo circular expansivo bermellón.
 * 2) Título «Nexo Arena» + subtítulo «Tu grieta, en vivo.» + barra de carga fina.
 * 3) Disolución suave directamente sobre la app ya lista debajo.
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
    }, 1150);
    const tDone = window.setTimeout(() => setPhase('done'), 1680);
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
