# Nexo Arena

Plataforma privada para organizar partidas personalizadas, torneos y minijuegos de League of Legends entre amigos.

## Cómo abrirla

```bash
npm install          # solo la primera vez
npm run build
npm start            # abre http://localhost:4173
```

Para desarrollar: `npm run dev` (http://localhost:5173). Pruebas: `npm test`.

Los datos se guardan en el navegador del PC donde se abre. En **Ajustes** se descarga y se restaura una copia de seguridad.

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

Para consultar perfil, rango y maestrías, copia `.env.example` a `.env` y pon tu clave. La clave se queda en el proceso local y nunca llega al navegador. La API de Riot no devuelve las partidas personalizadas privadas; esas las registra esta plataforma.

## Estructura

- `src/core/` — lógica pura y probada: equipos, roles, brackets, puntuación, estadísticas.
- `src/store/` — estado y guardado local.
- `src/pages/`, `src/ui/` — interfaz.
- `bridge/` — puente local con el cliente de LoL y la API de Riot.

## Avisos legales

Nexo Arena was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.

Nexo Arena isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Proyecto gratuito, privado y sin publicidad. No usa logotipos de Riot. La puntuación interna es propia del grupo y no representa ningún rango oficial.

## Aplicación de escritorio (.exe)

En la sección **Releases** del repositorio hay un `NexoArena-x.y.z.exe` portable: se abre con doble clic, no necesita instalación ni Node, e incluye la interfaz y el puente con el cliente de LoL. Los datos se guardan en tu equipo (`%APPDATA%/Nexo Arena`). Windows puede mostrar el aviso de SmartScreen porque el ejecutable no está firmado.

Para generarlo desde el código: `npm install` y `npm run dist` (queda en `release/`). `npm run app` abre la app de escritorio sin empaquetar.
