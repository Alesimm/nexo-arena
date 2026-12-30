/** Tiempo mínimo a la vista: lo que dura la entrada del emblema. Mientras, la app carga debajo. */
const MIN_MS = 1150;
const EXIT_MS = 340;

/** Avance real de la carga, de 0 a 1: la barra de `index.html` solo se mueve cuando algo termina. */
export function splashStep(done: number): void {
  document.getElementById('splash')?.style.setProperty('--done', String(done));
}

/** Retira la pantalla de bienvenida de `index.html` en cuanto la app tiene algo que enseñar. */
export function hideSplash(): void {
  const el = document.getElementById('splash');
  if (!el || el.dataset.ready) return;
  el.dataset.ready = '1';
  splashStep(1);
  if (document.documentElement.dataset.motion === 'off') {
    el.remove();
    return;
  }
  window.setTimeout(() => {
    el.classList.add('leaving');
    window.setTimeout(() => el.remove(), EXIT_MS);
  }, Math.max(0, MIN_MS - performance.now()));
}
