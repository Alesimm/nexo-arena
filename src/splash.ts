/** Tiempo mínimo a la vista: por debajo parecería un parpadeo. */
const MIN_MS = 260;
const EXIT_MS = 240;

/** Retira la pantalla de bienvenida de `index.html` en cuanto la app tiene algo que enseñar. */
export function hideSplash(): void {
  const el = document.getElementById('splash');
  if (!el || el.classList.contains('leaving')) return;
  if (document.documentElement.dataset.motion === 'off') {
    el.remove();
    return;
  }
  window.setTimeout(() => {
    el.classList.add('leaving');
    window.setTimeout(() => el.remove(), EXIT_MS);
  }, Math.max(0, MIN_MS - performance.now()));
}
