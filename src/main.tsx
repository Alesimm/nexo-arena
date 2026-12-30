import { Component, lazy, StrictMode, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/archivo/wdth.css';
import './styles.css';
import { getState } from './store/store';
import { logError, watchErrors } from './core/errorLog';
import { hideSplash, splashStep } from './splash';
import { applyTheme } from './theme';

watchErrors();
splashStep(0.5);

const isOverlay = location.hash.startsWith('#/overlay');
// Cada ventana carga solo su parte: las del overlay no traen la app entera.
const Root = isOverlay ? lazy(() => import('./OverlayApp').then((m) => ({ default: m.OverlayApp }))) : lazy(() => import('./App').then((m) => ({ default: m.App })));

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    hideSplash();
    console.error('VeyraLoL UI error:', error, info.componentStack);
    logError(error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 32, maxWidth: 560, margin: '64px auto', color: '#f1f5f9', fontFamily: 'Inter, system-ui, sans-serif' }}>
        <h2 style={{ margin: '0 0 8px' }}>VeyraLoL encontró un problema al dibujar la vista</h2>
        <p style={{ color: '#94a3b8', fontSize: 13, marginBottom: 16 }}>{this.state.error.message}</p>
        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="btn primary" onClick={() => ((window.location.hash = '#/'), this.setState({ error: null }))}>
            Volver al inicio
          </button>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Recargar ventana
          </button>
        </div>
      </div>
    );
  }
}

// Antes del primer pintado, para que no parpadee con el color por defecto.
applyTheme(getState().settings);
if (isOverlay) document.documentElement.classList.add('is-overlay');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <Suspense fallback={null}>
        <Root />
      </Suspense>
    </AppErrorBoundary>
  </StrictMode>,
);
