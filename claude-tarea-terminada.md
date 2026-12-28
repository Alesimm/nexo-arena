# VeyraLoL 1.4.0 — Tarea terminada (28/12/2026)

Arreglos de la auditoría y funciones nuevas inspiradas en las apps de referencia, con la identidad visual propia.
**Nada se ha subido**: ni `git push` ni releases. Todo queda en commits locales.

## Estado de la verificación

| Comprobación | Resultado |
|---|---|
| `npm run typecheck` | Sin errores |
| `npm test` | 79 pruebas pasan |
| `cargo test` | 10 pasan |
| `cargo test -- --ignored` (servicios reales) | 1 pasa |
| `npm run dist` | `VeyraLoL_1.4.0_x64-setup.exe` |
| Instalación local y arranque | Versión 1.4.0, responde; la cerré después |
| Revisión visual | En vivo, panel del overlay, HUD, Análisis y Ajustes, en navegador con datos simulados |

### Sin probar (hazlo antes de publicar)

1. **Partida real** a 1080p y 1440p en modo Sin bordes: posición de pines, brillo Q/W/E/R y detección de aumentos en la segunda partida seguida.
2. **Importación automática** contra el cliente de LoL real (runas, objetos, hechizos y tecla de Destello).
3. **Historial de otros jugadores** (etiquetas y grupos): depende de lo que el cliente de LoL entregue.
4. **Análisis** con tu historial real.
5. **Sonido** de objetivos y **Ctrl+K** (solo compilados; la lógica del sonido no tiene prueba).

## Fallos arreglados

| Qué pasaba | Arreglo | Dónde |
|---|---|---|
| Al acabar una partida se perdía la posición de la ventana de LoL | Ya no se borra | `src-tauri/src/main.rs` |
| Tiempos anteriores a 2026 | Tabla `RIFT`: Barón 20:00, Larvas 8:00, Heraldo 15:00, Escurridizo 2:55, sin Atakhan, Dragón Ancestral, cañón desde la oleada 3 | `src/core/timers.ts` |
| El pin superior mostraba Larvas hasta las 16:00 y nunca Heraldo | Un solo objetivo vigente: Larvas → Heraldo → Barón, según las bajas | `timers.ts`, `src/pages/Live.tsx` |
| «Faltan Xg» ignoraba tus componentes | Descuenta componentes y reconoce mejoras ya compradas | `timers.ts` |
| Control de opacidad y botón «Habilidad» sin efecto | Eliminados | `Live.tsx` |
| Aviso de atajo ocupado que nunca aparecía | Eliminado | `Settings.tsx`, `desktop.ts`, `main.rs` |
| LoL instalado en otra carpeta no se detectaba | Se lee la ruta de los metadatos del Riot Client | `src-tauri/src/bridge.rs` |
| `PersistedSettings.json` se releía en cada consulta | Caché por fecha de modificación | `bridge.rs` |
| El parche y los campeones no se refrescaban | Revisión cada 3 h | `bridge.rs`, `src/data/ddragon.ts` |
| Un fallo de red dejaba la partida sin aumentos | Reintentos; no se guardan listas vacías | `main.rs`, `bridge.rs` |
| OCR activo en ARAM normal (sin aumentos) | Solo ARAM Caos y Arena | `main.rs` |
| Si no te identificaba, usaba los aumentos de otro jugador | Ya no toma al primero de la lista | `main.rs` |
| El historial de la partida se abandonaba a los ~10 s | Reintenta alrededor de 1 min | `bridge.rs` |
| Descargas duplicadas de builds entre HUD y panel | Mismos parámetros y caché | `Live.tsx` |
| El análisis de cuentas no se reintentaba | Reintento a los 20 s | `Live.tsx` |
| La tarjeta mostraba el KDA de temporada como si fuera el actual | KDA en vivo y media aparte | `src/ui/PorofessorCards.tsx` |
| Build «Experimental» inventada y victoria pro como 100 % | Eliminadas | `src/ui/BlitzBuildBoard.tsx` |
| Riot ID de una persona real en las pruebas | Sustituido por datos ficticios | `bridge.rs`, `parsers.rs` |
| Código sin uso (`BuildAssistant`, `computeSkillHint`) | Eliminado | `src/ui/live.tsx`, `timers.ts` |

## Seguridad y normas de Riot

- **Actualizador:** exige que el SHA-256 del instalador coincida con el que publica GitHub; sin huella no instala (`updater.rs`).
- **Jugadores ocultos** en selección: ni nombre ni `puuid`, se muestran como «Nombre oculto» (`parsers.rs`, `ui/live.tsx`).
- **Aumentos:** se quitaron porcentajes y puntuaciones; sin muestra suficiente se dice «Sin muestra» (`Live.tsx`).

## Funciones nuevas

| Función | Cómo se usa | Dónde |
|---|---|---|
| Importar al fijar campeón | Ajustes → Overlay y HUD → «Al fijar campeón». Desactivado por defecto; eliges la tecla de Destello | `ui/AutoImport.tsx`, `core/autoImport.ts` |
| Etiquetas por historial | Rachas, especialista, % reciente, KDA | `core/playerTags.ts`, `bridge.rs` |
| Grupos premade | «Grupo N» si comparten 2 o más partidas recientes (es una estimación) | `core/playerTags.ts`, `PorofessorCards.tsx` |
| Pantalla **Análisis** | Comparación con tu rival de línea, consejos, tendencia, campeones y PL. Guarda hasta 200 partidas en este equipo | `pages/Analysis.tsx`, `core/postGame.ts`, `App.tsx` |
| Aviso sonoro de objetivos | Ajustes, desactivado por defecto | `Live.tsx`, `main.rs` (`/desktop/sound`) |
| Búsqueda rápida | `Ctrl+K`: secciones, campeones o `Nombre#TAG` | `ui/CommandPalette.tsx` |
| Ajustes y posiciones del overlay persistentes | Se guardan en `%APPDATA%\VeyraLoL\overlay.json` | `overlay.rs`, `main.rs` |

## Diseño

- Pines del minimapa más grandes, «Listo» cuando el objetivo está disponible y pulso cuando falta poco.
- Próxima compra con icono del objeto, nombre y oro que falta.
- Estilos nuevos al final de `src/styles.css`, con el tema naranja y el estilo minimalista.

## Pendiente (no se hizo)

- **Registrar el producto en el portal de desarrolladores de Riot.** Solo puedes hacerlo tú, y Riot lo exige.
- Los **niveles de aumentos** siguen en zona de riesgo: la norma prohíbe porcentajes de victoria y no menciona niveles.
- La sugerencia de habilidad y compra sigue mostrando **una sola opción**; Riot pide no dictar decisiones. Solo se renombró a «Sugerencia».
- Confirmar en las notas oficiales los tiempos de **Larvas (8:00) y Heraldo (15:00)**: las del parche 26.1 no los listan; vienen de guías de terceros.
- Dividir `bridge.rs`, `parsers.rs`, `Tracker.tsx` y `Live.tsx`.
- Guardar respuestas reales de la fuente de builds como pruebas.
- Cambiar el sondeo por eventos de Tauri.
- El reparto AD/AP usa la puntuación 0–10 de Data Dragon, que es aproximada.
- Los temporizadores de curas de ARAM son un ciclo estimado.
- Unificar las tres vistas de tarjetas en partida.
- «En tendencia» del Tracker sigue usando tres campeones fijos.

## Commits locales

1. `cb75aa5` — tu trabajo pendiente de v1.2.1–v1.3.0, guardado antes de tocar nada.
2. El commit de v1.4.0 con todo lo de este documento.
