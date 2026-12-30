import { lazy, Suspense, useEffect } from 'react';
import { useApp } from './store/store';
import { applyTheme } from './theme';
import { useRoute } from './ui/kit';

// El HUD vive toda la partida en su propia ventana: solo carga lo suyo, sin el panel.
const HudWindow = lazy(() => import('./pages/HudWindow').then((m) => ({ default: m.HudWindow })));
const OverlayPage = lazy(() => import('./pages/Overlay').then((m) => ({ default: m.OverlayPage })));

export function OverlayApp() {
  const mode = useRoute()[1] ?? 'compact';
  const { accent, density, fontSize, uiScale, motion } = useApp().settings;
  useEffect(() => applyTheme({ accent, density, fontSize, uiScale, motion }), [accent, density, fontSize, uiScale, motion]);
  if (mode === 'idle') return null;
  return <Suspense fallback={null}>{mode === 'hud' ? <HudWindow /> : <OverlayPage mode={mode} />}</Suspense>;
}
