import { useEffect } from 'react';
import { downloadUpdate, installUpdate, dismissUpdate, refreshDesktopState, useDesktop } from '../desktop';
import { Btn, navigate } from './kit';

/**
 * Ventana desplegable de actualización: aparece automáticamente en la parte superior derecha
 * cuando GitHub Releases publica una versión más reciente que la instalada.
 */
export function UpdateBanner() {
  const desktop = useDesktop();
  const updates = desktop?.updates;
  const isDownloading = updates?.status === 'downloading';

  const hasDesktop = Boolean(desktop);
  // Al iniciar consulta rápido (para mostrar la alerta apenas termina el auto-check de los 6 s);
  // mientras se descarga refresca cada 600 ms y en reposo cada 30 s.
  useEffect(() => {
    if (!hasDesktop) return;
    if (isDownloading) {
      const id = window.setInterval(() => void refreshDesktopState(), 600);
      return () => window.clearInterval(id);
    }
    const timers = [
      window.setTimeout(() => void refreshDesktopState(), 3500),
      window.setTimeout(() => void refreshDesktopState(), 8500),
      window.setTimeout(() => void refreshDesktopState(), 14500),
    ];
    const id = window.setInterval(() => void refreshDesktopState(), 30000);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.clearInterval(id);
    };
  }, [hasDesktop, isDownloading]);

  if (!updates) return null;
  const visible =
    (updates.status === 'available' || updates.status === 'downloading' || updates.status === 'ready') &&
    updates.latestVersion &&
    updates.dismissedVersion !== updates.latestVersion;

  if (!visible) return null;

  const summary = updates.releaseNotes
    ? updates.releaseNotes
        .split('\n')
        .map((l) => l.replace(/^#+\s*|[-*]\s*/g, '').trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(' · ')
    : 'Mejoras y correcciones listas para instalar.';

  return (
    <aside className="update-drop" role="status" aria-live="polite">
      <div className="update-drop-head">
        <span className="update-dot" aria-hidden="true" />
        <strong>
          {updates.status === 'ready'
            ? `Lista para reiniciar · v${updates.latestVersion}`
            : updates.status === 'downloading'
              ? `Descargando v${updates.latestVersion}…`
              : `Nueva actualización · v${updates.latestVersion}`}
        </strong>
        <button
          type="button"
          className="icon-btn"
          aria-label="Cerrar aviso de actualización"
          title="Cerrar"
          onClick={() => updates.latestVersion && void dismissUpdate(updates.latestVersion)}
        >
          ✕
        </button>
      </div>
      <p className="update-drop-body">{summary}</p>
      {updates.status === 'downloading' && (
        <div className="update-progress" aria-label={`Progreso: ${updates.downloadProgress}%`}>
          <div className="update-progress-track">
            <i style={{ width: `${updates.downloadProgress}%` }} />
          </div>
          <small>{updates.downloadProgress}%</small>
        </div>
      )}
      <div className="update-drop-actions">
        <Btn small kind="ghost" onClick={() => navigate('ajustes/actualizaciones')}>
          Ver detalles
        </Btn>
        {updates.status === 'ready' ? (
          <Btn small kind="primary" onClick={() => void installUpdate()}>
            Reiniciar y actualizar
          </Btn>
        ) : updates.status === 'downloading' ? (
          <Btn small disabled>
            Descargando…
          </Btn>
        ) : (
          <Btn small kind="primary" onClick={() => void downloadUpdate()}>
            Actualizar
          </Btn>
        )}
      </div>
    </aside>
  );
}
