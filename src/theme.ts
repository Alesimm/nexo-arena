import { isTauri } from './bridge/api';
import { DEFAULT_UI_SCALE, type Accent, type Settings } from './core/types';
import { setWindowZoom } from './desktop';

/** Cada acento define el color base, su variante al pasar el ratón y la versión legible como texto. */
export const ACCENT_COLORS: Record<Accent, { label: string; base: string; hover: string; text: string }> = {
  amber: { label: 'Ámbar', base: '#e07c18', hover: '#f08c24', text: '#f7be76' },
  signal: { label: 'Señal', base: '#f04a2b', hover: '#ff6142', text: '#ff8a73' },
  blue: { label: 'Azul', base: '#3b82f6', hover: '#5897ff', text: '#93bcff' },
  teal: { label: 'Turquesa', base: '#12a594', hover: '#1cbba8', text: '#68e3d2' },
  violet: { label: 'Violeta', base: '#6e5cf5', hover: '#8272ff', text: '#b2a8ff' },
  rose: { label: 'Rosa', base: '#dc3f78', hover: '#ef5b90', text: '#ffa4c2' },
};

/** Tinta que mejor se lee sobre un color de fondo (contraste WCAG). */
function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) > (lum + 0.05) / 0.056 ? '#ffffff' : '#140c04';
}

let lastDesktopZoom = -1;
/** Ninguna letra baja de este tamaño en pantalla, por mucho que se reduzca la escala. */
const SMALLEST_TEXT = 9.2;

/** Aplica al documento el acento, densidad, tamaño de fuente, escala global y animaciones. */
export function applyTheme(settings: Pick<Settings, 'accent' | 'density' | 'fontSize' | 'uiScale' | 'motion'>): void {
  const root = document.documentElement;
  const c = ACCENT_COLORS[settings.accent] ?? ACCENT_COLORS.amber;
  const isOverlay = root.classList.contains('is-overlay');
  const rawScale = Number(settings.uiScale);
  const safeScale = isOverlay ? 1 : Math.max(0.8, Math.min(1.25, Number.isFinite(rawScale) && rawScale > 0 ? rawScale : DEFAULT_UI_SCALE));

  root.style.setProperty('--accent', c.base);
  root.style.setProperty('--on-accent', inkOn(c.base));
  root.style.setProperty('--accent-hover', c.hover);
  root.style.setProperty('--accent-text', c.text);
  root.style.setProperty('--fine', isOverlay ? '0px' : `${(SMALLEST_TEXT / safeScale).toFixed(2)}px`);

  if (!isOverlay && isTauri()) {
    root.dataset.tauriZoom = 'on';
    root.style.setProperty('--ui-scale', '1');
    if (Math.abs(lastDesktopZoom - safeScale) > 0.001) {
      lastDesktopZoom = safeScale;
      void setWindowZoom(safeScale);
    }
  } else {
    delete root.dataset.tauriZoom;
    root.style.setProperty('--ui-scale', String(safeScale));
  }

  root.dataset.density = settings.density;
  root.dataset.font = settings.fontSize ?? 'md';
  root.dataset.motion = settings.motion ? 'on' : 'off';
}
