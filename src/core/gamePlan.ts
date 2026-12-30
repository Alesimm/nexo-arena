import type { Champ } from '../data/ddragon';
import { archetypeOf } from './builds';
import type { LanePos } from './roles';
import { computeJunglePath } from './timers';

export interface PlanStep {
  id: 'early' | 'power' | 'fights';
  title: string;
  detail: string;
}

const RANGED = 400;
const list = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`);
/** Quien más daño hace desde atrás: tirador primero, después mago. */
const carryOf = (team: Champ[]) => team.find((c) => c.tags[0] === 'Marksman') ?? team.find((c) => c.tags[0] === 'Mage');

function early(me: Champ, rival: Champ | undefined, lane: LanePos, advice: string | null): string {
  if (lane === 'JUNGLE') {
    const path = computeJunglePath(me.tags);
    return `${path.title}: ${path.steps.slice(0, 3).join(' → ')}. ${path.note}`;
  }
  if (advice) return advice;
  if (!rival) return 'Todavía no se conoce a tu rival: empieza prudente hasta ver su primer intercambio.';
  const mine = (me.stats.attackrange ?? 150) >= RANGED;
  const theirs = (rival.stats.attackrange ?? 150) >= RANGED;
  if (mine && !theirs) return `Llegas más lejos que ${rival.name}: pégale cuando se acerque a por súbditos.`;
  if (!mine && theirs) return `${rival.name} te pega desde lejos: cede súbditos al principio y entra cuando falle una habilidad.`;
  return `Alcance parecido al de ${rival.name}: intercambia cuando gaste una habilidad, no antes.`;
}

const POWER: Record<ReturnType<typeof archetypeOf>, string> = {
  marksman: 'agrúpate para torres y objetivos; hasta entonces, súbditos antes que peleas',
  mage: 'despeja oleadas rápido y muévete a ayudar',
  'assassin-ap': 'busca objetivos solos en las líneas laterales',
  'assassin-ad': 'busca objetivos solos en las líneas laterales',
  tank: 'inicia tú las peleas de Dragón y del foso superior',
  enchanter: 'acompaña a quien vaya más fuerte de tu equipo',
  fighter: 'presiona una línea lateral y obliga a que vengan dos',
};

function fights(me: Champ, allies: Champ[], enemies: Champ[]): string {
  const target = carryOf(enemies);
  const mates = allies.filter((c) => c.id !== me.id);
  switch (archetypeOf(me)) {
    case 'marksman':
    case 'mage':
    case 'enchanter': {
      const divers = enemies.filter((c) => c.tags.includes('Assassin')).slice(0, 2).map((c) => c.name);
      if (divers.length) return `Quédate atrás hasta ver a ${list(divers)}: ${divers.length > 1 ? 'irán' : 'irá'} a por ti.`;
      return archetypeOf(me) === 'enchanter' ? `Guarda tus habilidades para ${carryOf(mates)?.name ?? 'quien más daño haga'}.` : 'No tienen asesinos: pega siempre al más cercano sin adelantarte.';
    }
    case 'tank': {
      const carry = carryOf(mates);
      return `Entra tú primero${target ? ` hacia ${target.name}` : ''}${carry ? ` y vuelve a cubrir a ${carry.name} si se le echan encima` : ''}.`;
    }
    case 'assassin-ap':
    case 'assassin-ad':
      return `${target ? `Tu objetivo es ${target.name}` : 'Busca a su campeón más frágil'}: espera a que empiece la pelea y entra por un lado.`;
    default: {
      const front = mates.find((c) => c.tags[0] === 'Tank');
      return `${front ? `Entra después de ${front.name}` : 'Tu equipo no tiene tanque: no entres solo'}${target ? ` y presiona a ${target.name}` : ''}.`;
    }
  }
}

/** Plan breve para leer antes de jugar. Sale de los dos equipos, el enfrentamiento y tu build; no usa nada oculto. */
export function buildGamePlan(input: {
  champ: Champ;
  opponent?: Champ;
  allies: Champ[];
  enemies: Champ[];
  lane: LanePos;
  mapId: number;
  /** Lectura del enfrentamiento basada en estadísticas, si las hay. */
  advice: string | null;
  firstItem?: { name: string; gold: number } | null;
}): PlanStep[] {
  const { champ, firstItem } = input;
  const steps: PlanStep[] = [];
  if (input.mapId === 11) steps.push({ id: 'early', title: 'Al empezar', detail: early(champ, input.opponent, input.lane, input.advice) });
  if (firstItem && input.mapId === 11) {
    steps.push({ id: 'power', title: 'Tu momento', detail: `Con ${firstItem.name} (${firstItem.gold.toLocaleString('es')} de oro), ${POWER[archetypeOf(champ)]}.` });
  }
  if (input.enemies.length >= 3) steps.push({ id: 'fights', title: 'En las peleas', detail: fights(champ, input.allies, input.enemies) });
  return steps;
}
