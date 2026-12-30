import type { Accent, Settings } from './core/types';

/** Cada acento define el color base, su variante al pasar el ratón y la versión legible como texto. */
export const ACCENT_COLORS: Record<Accent, { label: string; base: string; hover: string; text: string }> = {
  amber: { label: 'Ámbar', base: '#e07c18', hover: '#f08c24', text: '#f6b86b' },
  signal: { label: 'Señal', base: '#ff4626', hover: '#ff5d40', text: '#ff7a61' },
  blue: { label: 'Azul', base: '#3b82f6', hover: '#5a99ff', text: '#8db6ff' },
  teal: { label: 'Turquesa', base: '#0f9d8a', hover: '#19b5a0', text: '#5fdcc9' },
  violet: { label: 'Violeta', base: '#6a58f5', hover: '#7d6dff', text: '#aaa0ff' },
  rose: { label: 'Rosa', base: '#d93d76', hover: '#ee5a8f', text: '#ff9dbd' },
};

/** Aplica al documento el acento, densidad, tamaño de fuente, escala y animaciones. */
/** Tinta que mejor se lee sobre un color de fondo (contraste WCAG). */
function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) > (lum + 0.05) / 0.056 ? '#ffffff' : '#140c04';
}

export function applyTheme(settings: Pick<Settings, 'accent' | 'density' | 'fontSize' | 'uiScale' | 'motion'>): void {
  const root = document.documentElement;
  const c = ACCENT_COLORS[settings.accent] ?? ACCENT_COLORS.amber;
  const safeScale = Math.max(0.8, Math.min(1.25, Number(settings.uiScale) || 0.96));
  root.style.setProperty('--accent', c.base);
  root.style.setProperty('--on-accent', inkOn(c.base));
  root.style.setProperty('--accent-hover', c.hover);
  root.style.setProperty('--accent-text', c.text);
  root.style.setProperty('--ui-scale', String(safeScale));
  root.dataset.density = settings.density;
  root.dataset.font = settings.fontSize ?? 'md';
  root.dataset.motion = settings.motion ? 'on' : 'off';
}
