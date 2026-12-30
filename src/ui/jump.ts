import { navigate } from './kit';

/** Deja un encargo para la sección a la que se salta; ella lo recoge al abrirse. */
function handOver(key: 'search' | 'build', value: unknown, route: string): void {
  try {
    sessionStorage.setItem(`veyralol/pending-${key}`, JSON.stringify(value));
  } catch {
    /* sin almacenamiento: se abre la sección sin más */
  }
  navigate(route);
}

export const openPlayer = (riotId: string, region: string) => handOver('search', { riotId, region }, 'tracker');
export const openMultiSearch = () => handOver('search', { multi: true }, 'tracker');
export const openBuild = (id: string, pos?: string) => handOver('build', { id, pos }, 'builds');
