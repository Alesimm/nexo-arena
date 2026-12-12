import type { PlayerStats } from './stats';
import type { Player } from './types';

export type ScoutTone = 'good' | 'warn' | 'info';

export interface ScoutTag {
  label: string;
  tone: ScoutTone;
  title: string;
}

/**
 * Etiquetas rápidas estilo Porofessor calculadas únicamente a partir del historial del grupo
 * y preferencias del perfil. Nunca inventa rangos ni usa datos prohibidos por Riot.
 */
export function scoutPlayer(player: Player | undefined, stats: PlayerStats | undefined, championId?: string, role?: string | null): ScoutTag[] {
  if (!player || !stats || stats.games === 0) return [];
  const tags: ScoutTag[] = [];

  if (stats.streak >= 3) {
    tags.push({ label: `Racha +${stats.streak}`, tone: 'good', title: `Lleva ${stats.streak} victorias seguidas en el grupo` });
  } else if (stats.streak <= -3) {
    tags.push({ label: `Racha ${stats.streak}`, tone: 'warn', title: `Lleva ${-stats.streak} derrotas seguidas en el grupo` });
  }

  if (championId) {
    const ch = stats.byChampion[championId];
    if (ch && ch.games >= 3) {
      const wr = Math.round((ch.wins / ch.games) * 100);
      if (wr >= 60) {
        tags.push({ label: `Main ${wr}%`, tone: 'good', title: `${ch.wins}V ${ch.games - ch.wins}D con este campeón (${ch.games} partidas)` });
      } else if (wr <= 35) {
        tags.push({ label: `${wr}% camp.`, tone: 'warn', title: `${ch.wins}V ${ch.games - ch.wins}D con este campeón (${ch.games} partidas)` });
      }
    } else if (!ch && stats.games >= 3) {
      tags.push({ label: '1.ª vez', tone: 'info', title: 'Primera partida registrada en el grupo con este campeón' });
    }
  }

  if (stats.kda != null && stats.kdaGames >= 3 && stats.kda >= 3.5) {
    tags.push({ label: `KDA ${stats.kda.toFixed(1)}`, tone: 'good', title: `KDA medio destacado en ${stats.kdaGames} partidas` });
  }

  if (stats.mvps >= 2 && stats.mvps / stats.games >= 0.25) {
    tags.push({ label: `MVP ×${stats.mvps}`, tone: 'good', title: `Elegido MVP en ${stats.mvps} de ${stats.games} partidas` });
  }

  if (role && player.roles.length > 0) {
    if (player.roles[0] === role) {
      tags.push({ label: 'Rol main', tone: 'info', title: 'Jugando su rol principal' });
    } else if (!player.roles.includes(role as Player['roles'][number])) {
      tags.push({ label: 'Off-role', tone: 'warn', title: 'Fuera de sus roles habituales' });
    }
  }

  if (tags.length < 3 && stats.games >= 4) {
    const wr = Math.round(stats.winrate * 100);
    if (wr >= 60) tags.push({ label: `${wr}% WR`, tone: 'good', title: `${stats.wins}V ${stats.losses}D totales en el grupo` });
    else if (wr <= 38) tags.push({ label: `${wr}% WR`, tone: 'warn', title: `${stats.wins}V ${stats.losses}D totales en el grupo` });
  }

  return tags.slice(0, 3);
}
