# Nexo Arena

Plataforma privada para organizar partidas personalizadas, torneos y minijuegos de League of Legends entre amigos.

## Cómo abrirla

**App de escritorio (recomendado).** En la sección **Releases** del repositorio está `NexoArena-x.y.z.exe`: es portable, se abre con doble clic y no necesita instalación ni Node. Incluye la interfaz y el puente con el cliente de LoL. Windows puede mostrar el aviso de SmartScreen porque el ejecutable no está firmado.

**Desde el código.**

```bash
npm install          # solo la primera vez
npm run app          # abre la app de escritorio sin empaquetar
npm run dist         # genera el .exe en release/
```

También funciona en el navegador: `npm run build && npm start` (http://localhost:4173) o `npm run dev` para desarrollar. Pruebas: `npm test`.

Los datos se guardan solo en el equipo donde se abre (en la app de escritorio, en `%APPDATA%/Nexo Arena`). En **Ajustes** se descarga y se restaura una copia de seguridad para pasarla a otro PC.

## Qué incluye

- **Partida personalizada**: de 1v1 a 5v5, equipos al azar o equilibrados por puntos internos, sorteo de roles (TOP, JUNGLE, MID, ADC, SUPPORT; libres en menos de 5v5).
- **Torneos**: eliminación directa, doble eliminación y liga; series BO1, BO3 y BO5; reglas, vetos y restricciones; cuadro que avanza al confirmar cada ganador; predicciones.
- **Clasificación y estadísticas**: puntos internos, rachas, roles, campeones, KDA, comparación entre amigos, dúos e historial.
- **Ruletas**: campeón, rol, draft aleatorio, restricciones, dados de desafío, composiciones y ruletas propias.
- **Minijuegos**: adivinar campeón, habilidad, recorte y título con los datos del parche actual, packs de preguntas y editor de minijuegos propios.

## Detección de partidas (opcional)

Con la app abierta en el PC de alguien que juegue la partida y el cliente de LoL abierto, se detecta el inicio, los participantes y el resultado. Solo se hacen lecturas HTTP a `127.0.0.1`: no se lee memoria del juego ni se realizan acciones en el cliente. Para que reconozca a cada jugador hay que rellenar su Riot ID (`Nombre#TAG`).

Esta parte está probada contra un cliente simulado, no todavía en una partida real. El registro manual funciona siempre.

## Clave de API de Riot (opcional)

Para consultar perfil, rango y maestrías, pega tu clave en **Riot y cliente**. Se guarda solo en tu equipo y solo se envía a Riot. En el modo navegador también vale un archivo `.env` como `.env.example`. La API de Riot no devuelve las partidas personalizadas privadas; esas las registra esta plataforma.

## Estructura

- `src/core/` — lógica pura y probada: equipos, roles, brackets, puntuación, estadísticas.
- `src/store/` — estado y guardado local.
- `src/pages/`, `src/ui/` — interfaz.
- `bridge/` — puente local con el cliente de LoL y la API de Riot.
- `electron/` — ventana de escritorio; sirve la app por un protocolo interno, sin abrir puertos.

## Avisos legales

Nexo Arena was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.

Nexo Arena isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Proyecto gratuito, privado y sin publicidad. No usa logotipos de Riot. La puntuación interna es propia del grupo y no representa ningún rango oficial.
