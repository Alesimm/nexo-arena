# Nexo Arena

Plataforma privada para organizar partidas personalizadas, torneos y minijuegos de League of Legends entre amigos, con marcador en vivo y overlay dentro del juego.

## Cómo abrirla

En la sección **Releases** del repositorio hay dos ejecutables para Windows:

- `NexoArena-Setup-x.y.z.exe` — instalador. Es el recomendado: arranca al instante y deja un acceso directo.
- `NexoArena-x.y.z.exe` — portable. No instala nada, pero tarda unos segundos en abrir porque se descomprime cada vez.

Ninguno está firmado, así que Windows puede mostrar el aviso de SmartScreen la primera vez.

**Desde el código.**

```bash
npm install          # solo la primera vez
npm run app          # abre la app de escritorio sin empaquetar
npm run dist         # genera los ejecutables en release/
```

También funciona en el navegador (sin overlay): `npm run build && npm start` (http://localhost:4173) o `npm run dev` para desarrollar. Pruebas: `npm test`.

Los datos se guardan solo en el equipo donde se abre (en la app de escritorio, en `%APPDATA%/Nexo Arena`). En **Ajustes → Datos** se descarga y se restaura una copia de seguridad para pasarla a otro PC.

## Qué incluye

- **En vivo**: el marcador de la partida mientras se juega. Cada jugador frente a su rival de línea con KDA, súbditos por minuto, nivel y objetos; oro estimado por equipo, torres, dragones, barones y heraldos; y los datos del grupo (puntos internos, historial con ese campeón, pronóstico previo).
- **Overlay dentro del juego**: un mini marcador siempre visible y un panel completo que se abre con un atajo global (por defecto `Ctrl + Shift + Espacio`). Posición, opacidad, tamaño y contenido configurables.
- **Partida personalizada**: de 1v1 a 5v5, equipos al azar o equilibrados por puntos internos, sorteo de roles (TOP, JUNGLE, MID, ADC, SUPPORT; libres en menos de 5v5).
- **Torneos**: eliminación directa, doble eliminación y liga; series BO1, BO3 y BO5; reglas, vetos y restricciones; cuadro que avanza al confirmar cada ganador; predicciones.
- **Clasificación y estadísticas**: puntos internos, rachas, roles, campeones, KDA, comparación entre amigos, dúos e historial.
- **Ruletas y minijuegos**: campeón, rol, draft aleatorio, restricciones, dados de desafío; adivinar campeón, habilidad, recorte y título; packs de preguntas propios.
- **Ajustes**: valores por defecto de las partidas, overlay, apariencia (color de acento, tamaño, animaciones), conexión con Riot y copias de seguridad.

## Cómo se obtienen los datos en vivo

Con la app abierta en el PC de alguien que juegue la partida, se leen dos fuentes locales, solo por HTTP a `127.0.0.1`:

- La **API en vivo del propio juego** (puerto 2999, oficial): jugadores, campeones, KDA, súbditos, nivel, objetos y eventos de objetivos. Es la misma información que enseña el marcador del juego.
- El **cliente de LoL** (LCU): fase de la partida, si es personalizada y el resultado al terminar. No tiene soporte oficial y Riot puede cambiarlo sin avisar; por eso el registro manual siempre funciona.

Para que la app reconozca a cada jugador hay que rellenar su Riot ID (`Nombre#TAG`).

Lo que la app no hace, a propósito: no lee memoria del juego, no inyecta nada, no realiza acciones en el cliente y no muestra temporizadores de enemigos ni información oculta, que Riot prohíbe.

### Sobre el overlay

El overlay es una ventana normal de Windows, transparente y siempre visible. Como no se inyecta en el juego, League of Legends tiene que estar en modo de ventana **Sin bordes** (Opciones → Vídeo); en pantalla completa exclusiva ninguna ventana puede dibujarse encima.

En **Ajustes → Overlay** y en **En vivo** hay una partida simulada para probarlo todo sin entrar a jugar.

### Estado de las pruebas

La lectura del juego está probada con datos simulados que siguen el formato de la API, no todavía en una partida real. El overlay está probado sobre el escritorio, no encima del juego.

## Clave de API de Riot (opcional)

Para consultar perfil, rango y maestrías, pega tu clave en **Ajustes → Conexión**. Se guarda solo en tu equipo y solo se envía a Riot. En el modo navegador también vale un archivo `.env` como `.env.example`. La API de Riot no devuelve las partidas personalizadas privadas; esas las registra esta plataforma.

## Estructura

- `src/core/` — lógica pura y probada: equipos, roles, brackets, puntuación, estadísticas y marcador en vivo.
- `src/store/` — estado y guardado local.
- `src/pages/`, `src/ui/` — interfaz. Cada sección se carga al abrirla.
- `bridge/` — puente local con el juego, el cliente de LoL y la API de Riot; incluye la partida simulada.
- `electron/` — ventana de escritorio y overlay; sirve la app por un protocolo interno, sin abrir puertos.

## Avisos legales

Nexo Arena was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.

Nexo Arena isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Proyecto gratuito, privado y sin publicidad. No usa logotipos de Riot. La puntuación interna es propia del grupo y no representa ningún rango oficial.
