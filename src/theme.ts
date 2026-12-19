import type { Accent, Settings } from './core/types';

/** Cada acento define el color base, su variante al pasar el ratón y la versión legible como texto. */
export const ACCENT_COLORS: Record<Accent, { label: string; base: string; hover: string; text: string }> = {
  signal: { label: 'Señal', base: '#ff4626', hover: '#ff5d40', text: '#ff7a61' },
  violet: { label: 'Violeta', base: '#6a58f5', hover: '#7d6dff', text: '#aaa0ff' },
  blue: { label: 'Azul', base: '#3b82f6', hover: '#5a99ff', text: '#8db6ff' },
  teal: { label: 'Turquesa', base: '#0f9d8a', hover: '#19b5a0', text: '#5fdcc9' },
  amber: { label: 'Ámbar', base: '#c97a16', hover: '#df912a', text: '#f5b869' },
  rose: { label: 'Rosa', base: '#d93d76', hover: '#ee5a8f', text: '#ff9dbd' },
};

/** Aplica al documento el acento, densidad, tamaño de fuente, escala y animaciones. */
export function applyTheme(settings: Pick<Settings, 'accent' | 'density' | 'fontSize' | 'uiScale' | 'motion'>): void {
  const root = document.documentElement;
  const c = ACCENT_COLORS[settings.accent] ?? ACCENT_COLORS.signal;
  const safeScale = Math.max(0.88, Math.min(1.12, Number(settings.uiScale) || 0.96));
  root.style.setProperty('--accent', c.base);
  root.style.setProperty('--accent-hover', c.hover);
  root.style.setProperty('--accent-text', c.text);
  root.style.setProperty('--ui-scale', String(safeScale));
  root.dataset.density = settings.density;
  root.dataset.font = settings.fontSize ?? 'sm';
  root.dataset.motion = settings.motion ? 'on' : 'off';
}
