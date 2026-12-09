import type { QuizPack } from '../core/types';

/** Nombres de equipo originales con sabor a la Grieta. */
export const TEAM_NAMES = [
  'Guardianes del Nexo',
  'Cazadores de Dragones',
  'Furia del Barón',
  'Los Súbditos Rebeldes',
  'Escuadrón Heraldo',
  'Wards Rosas',
  'Los Sin Destello',
  'Torre Caída',
  'Pentakill o Nada',
  'Inhibidores Rotos',
  'Los del Arbusto',
  'Robo de Barón',
  'Última Teamfight',
  'Jungla Perdida',
  'Carril Central',
  'Los Cañoneros',
  'Marea Roja',
  'Escarcha Azul',
  'Teletransporte Fallido',
  'Línea de Fondo',
  'Los Remontadores',
  'Doble Asesinato',
  'Puerta Trasera',
  'Alma de Dragón',
];

/** Restricciones para sortear antes de la partida. */
export const RESTRICTIONS = [
  'Sin Destello: nadie puede llevarlo',
  'Prohibido comprar botas hasta el minuto 10',
  'Todos al azar: campeón sorteado en la ruleta',
  'Solo campeones que NO sean tu rol habitual',
  'Prohibido retirarse a base antes del minuto 5',
  'El primer objeto de cada jugador lo elige el rival',
  'Sin Guardianes de control en toda la partida',
  'Roles invertidos: el ADC va a top y el top va a bot',
  'Cada jugador solo puede subir la definitiva al nivel 11',
  'Prohibido hacer el Barón',
  'Prohibido rendirse: se juega hasta el final',
  'Solo campeones con costo de energía o sin maná',
  'Nadie puede repetir clase dentro del equipo',
  'El jungla no puede gankear antes del minuto 6',
  'Chat de voz apagado durante los primeros 10 minutos',
  'Solo se puede usar el emoticono para comunicarse por chat',
  'El capitán rival veta 2 campeones extra de tu equipo',
  'Cada equipo juega con un solo hechizo de invocador repetido',
];

/** Retos entre equipos y para los dados de desafío. */
export const CHALLENGES = [
  'El equipo que haga la primera sangre elige el lado en la siguiente partida',
  'Quien muera primero juega la siguiente con un campeón de la ruleta',
  'Reto de farmeo: el que tenga menos súbditos al minuto 10 paga la ronda',
  'El equipo que pierda el primer dragón no puede hacer el segundo',
  'Robo épico: si robas Barón o Dragón Ancestral, tu equipo suma un punto extra',
  'El MVP de la partida elige el campeón de un rival en la siguiente',
  'Pentakill: quien la consiga gana el derecho a vetar un campeón toda la noche',
  'Sin muertes: quien termine con 0 muertes recibe un punto de reto',
  'El primero en caer bajo una torre enemiga canta una canción en el chat de voz',
  'Duelo 1v1 al terminar: los dos con peor KDA se enfrentan en el Abismo',
  'Torre exprés: el equipo que tire la primera torre gana un punto de reto',
  'Visión total: el support con más puntuación de visión gana un punto de reto',
  'Remontada: si ganas tras ir perdiendo por 5.000 de oro, vale doble',
  'El último en llegar a nivel 6 juega la siguiente en el rol que elija el rival',
  'Reto de objetivos: el equipo con más monstruos épicos elige el modo de la siguiente',
  'Racha cortada: quien acabe con una racha de 3 o más asesinatos gana un punto',
  'Ganar sin perder ningún inhibidor suma un punto extra',
  'El que tenga más daño a campeones elige la restricción de la siguiente partida',
  'Si la partida dura menos de 20 minutos, el perdedor veta un campeón más',
  'Tirada libre: el grupo inventa el reto',
];

export interface CompChallenge {
  name: string;
  detail: string;
}

/** Desafíos de composición. */
export const COMPS: CompChallenge[] = [
  { name: 'Protege al tirador', detail: 'Un tirador y cuatro campeones dedicados a mantenerlo vivo: tanques, soportes y encantadores.' },
  { name: 'Todo magia', detail: 'Los cinco deben hacer daño mágico. El rival armará resistencia mágica: a ver cómo se las arreglan.' },
  { name: 'Todo físico', detail: 'Solo daño físico en los cinco carriles.' },
  { name: 'Muro de tanques', detail: 'Al menos cuatro tanques. Ganar por desgaste.' },
  { name: 'Emboscada', detail: 'Al menos tres asesinos. Las peleas de equipo largas están prohibidas en espíritu.' },
  { name: 'Sin maná', detail: 'Solo campeones que no usen maná.' },
  { name: 'Alcance máximo', detail: 'Todos a distancia: ningún campeón cuerpo a cuerpo.' },
  { name: 'Cuerpo a cuerpo', detail: 'Ningún campeón a distancia. Ni siquiera en el carril inferior.' },
  { name: 'Una sola clase', detail: 'Los cinco de la misma clase; la clase se sortea en la ruleta.' },
  { name: 'Globales', detail: 'Tantas definitivas de alcance global o semiglobal como podáis reunir.' },
  { name: 'Enganche y a correr', detail: 'Al menos tres campeones con un gancho o una iniciación de largo alcance.' },
  { name: 'Los favoritos del rival', detail: 'Cada jugador usa un campeón favorito de alguien del equipo contrario.' },
  { name: 'Primera letra', detail: 'Todos los campeones del equipo empiezan por la misma letra (se sortea).' },
  { name: 'Draft a ciegas', detail: 'Cada jugador recibe su campeón del draft aleatorio y no hay cambios.' },
];

export const DICE_FACES = ['Reto para el equipo azul', 'Reto para el equipo rojo', 'Reto para ambos', 'Restricción sorpresa', 'Elige el rival', 'Tirada libre'];

/** Packs incluidos. Los del grupo se crean desde el editor de minijuegos. */
export const BUILTIN_PACKS: QuizPack[] = [
  {
    id: 'builtin-grieta',
    name: 'Cultura general de la Grieta',
    description: 'Preguntas básicas sobre el juego para calentar.',
    builtin: true,
    questions: [
      { id: 'g1', prompt: '¿Cuántos jugadores tiene cada equipo en la Grieta del Invocador?', options: ['3', '4', '5', '6'], answer: 2 },
      { id: 'g2', prompt: '¿Qué estructura hay que destruir para ganar la partida?', options: ['El inhibidor', 'El Nexo', 'La torre del Nexo', 'La fuente'], answer: 1 },
      { id: 'g3', prompt: '¿Cuántos carriles tiene la Grieta del Invocador?', options: ['2', '3', '4', '5'], answer: 1 },
      { id: 'g4', prompt: '¿Qué empresa desarrolla League of Legends?', options: ['Valve', 'Blizzard', 'Riot Games', 'Epic Games'], answer: 2 },
      { id: 'g5', prompt: '¿En qué año se lanzó League of Legends?', options: ['2007', '2009', '2011', '2013'], answer: 1 },
      { id: 'g6', prompt: '¿Cómo se llama eliminar a los cinco rivales tú solo en una misma racha?', options: ['Cuadrakill', 'Ace', 'Pentakill', 'Legendario'], answer: 2 },
      { id: 'g7', prompt: '¿Cuántos inhibidores tiene cada base?', options: ['1', '2', '3', '5'], answer: 2 },
      { id: 'g8', prompt: '¿En qué mapa se juega ARAM?', options: ['Bosque Retorcido', 'Abismo de los Lamentos', 'Cicatriz de Cristal', 'Grieta del Invocador'], answer: 1 },
      { id: 'g9', prompt: '¿Qué monstruo épico da la mejora que potencia a los súbditos cercanos?', options: ['Dragón Ancestral', 'Heraldo de la Grieta', 'Barón Nashor', 'Escurridizo'], answer: 2 },
      { id: 'g10', prompt: '¿Qué significa "ADC"?', options: ['Attack Damage Carry', 'Area Damage Control', 'Ability Damage Caster', 'Advanced Duo Carry'], answer: 0 },
    ],
  },
  {
    id: 'builtin-frases',
    name: 'Frases icónicas (inglés original)',
    description: 'Adivina qué campeón dice la frase. Añade las del doblaje en un pack propio.',
    builtin: true,
    questions: [
      { id: 'f1', prompt: '«Captain Teemo on duty!»', options: ['Tristana', 'Teemo', 'Corki', 'Rumble'], answer: 1 },
      { id: 'f2', prompt: '«Ok.»', options: ['Malphite', 'Amumu', 'Rammus', 'Skarner'], answer: 2 },
      { id: 'f3', prompt: '«Death is like the wind; always by my side.»', options: ['Yasuo', 'Yone', 'Zed', 'Riven'], answer: 0 },
      { id: 'f4', prompt: '«Welcome to the League of Draven.»', options: ['Darius', 'Jayce', 'Draven', 'Graves'], answer: 2 },
      { id: 'f5', prompt: '«The cycle of life and death continues. We will live, they will die.»', options: ['Renekton', 'Azir', 'Karthus', 'Nasus'], answer: 3 },
      { id: 'f6', prompt: '«Who wants a piece of the champ?»', options: ['Jax', 'Sett', 'Lee Sin', 'Vi'], answer: 0 },
      { id: 'f7', prompt: '«Rules are made to be broken... like buildings! Or people!»', options: ['Ziggs', 'Jinx', 'Vi', 'Tristana'], answer: 1 },
      { id: 'f8', prompt: '«Art requires a certain... cruelty.»', options: ['Jhin', 'Swain', 'Vladimir', 'Thresh'], answer: 0 },
      { id: 'f9', prompt: '«It\'s not how much time you have, it\'s how you use it.»', options: ['Zilean', 'Ekko', 'Heimerdinger', 'Jayce'], answer: 1 },
      { id: 'f10', prompt: '«Mundo goes where he pleases!»', options: ['Sion', 'Trundle', 'Dr. Mundo', 'Zac'], answer: 2 },
      { id: 'f11', prompt: '«Time flies like an arrow; fruit flies like banana.»', options: ['Zilean', 'Bard', 'Ekko', 'Ashe'], answer: 0 },
      { id: 'f12', prompt: '«Demacia!»', options: ['Jarvan IV', 'Lux', 'Garen', 'Xin Zhao'], answer: 2 },
    ],
  },
];
