# TASK.md — Tablero de tareas de VeyraLoL

> Lee primero `CLAUDE.md` y consulta `mem_context` en Engram (`project: "lol"`) antes de empezar cualquier tarea.
> Actualiza las casillas conforme se completen y guarda cambios importantes en Engram.

## Tarea activa (SOLO LECTURA — analizar, no modificar código)

- [ ] **Auditoría completa y plan de mejoras estilo Blitz / Porofessor (solo lectura):**
  - Analiza el repositorio completo (`src/`, `src-tauri/src/`, `tests/`), la arquitectura, el flujo de datos, la interfaz y el overlay in-game.
  - **No edites archivos ni ejecutes cambios de código** en esta pasada: únicamente lee, evalúa y entrega un reporte detallado.
  - Identifica errores, bugs latentes, cuellos de botella de rendimiento, problemas de UX/UI y deuda técnica.
  - Compara las funcionalidades actuales de VeyraLoL con lo mejor de apps como **Blitz** y **Porofessor** (selección de campeones, scouting 5v5, builds/runas/hechizos dinámicos, overlay in-game, timers de objetivos/jungla/minimapa, ayudas de fase de líneas, análisis post-partida, perfiles, estadísticas y diseño visual) y propón mejoras concretas para acercarlo lo máximo posible en calidad, utilidad y acabado profesional.
  - Para cada hallazgo o propuesta, indica: prioridad (`Alta` / `Media` / `Baja`), archivos involucrados, impacto esperado y una recomendación clara de implementación lista para aprobar.
  - Explora libremente cualquier idea técnica o de producto que consideres útil para el proyecto.

## Resumen completado (v1.0.0 → v1.3.0)

- [x] Migración completa a **Rust + Tauri v2** (~35–37 MB RAM, instalador NSIS ~3 MB).
- [x] **v1.2.1:** Endurecimiento de `updater.rs`, `win32.rs`, `cache.rs`, `bridge.rs` (importaciones no destructivas), exportación de partidas PNG (`matchExport.ts`), heartbeat/reconexión P2P y guards de carrera en `Tracker`/`MyProfile`.
- [x] **v1.2.2:** `statModIds` reales en runas, `OnceLock<Regex>` en backend, CSP activa con `ipc:`, tema naranja (`amber`) predeterminado, lazy load de `peerjs`/`HomePage`, rediseño de `Settings.tsx` en 4 secciones.
- [x] **v1.2.3:** Corrección de deadlock AB-BA en ventanas overlay (`OverlaySnapshot` + `dispatch_overlay_sync` en hilo principal) y reducción de tamaño del binario.
- [x] **v1.2.4:** Lectura real de `PersistedSettings.json` (`GlobalScale`, `MinimapScale`, `FlipMiniMap`), ocultación exacta del aviso Q/W/E/R al gastar puntos, eliminación de `set_focusable` dinámico, panel 5v5 `1440×860`, opacidad 100 % y barra superior apagada por defecto.
- [x] **v1.2.5:** Refinamiento de fosos del minimapa, chip CS/Oro desplazado fuera de los botones de LoL y arrastre inicial.
- [x] **v1.3.0:**
  - [x] Timers por eventos reales (`DragonKill` +5:00, `BaronKill` +6:00, `HeraldKill`) e inhibidores caídos (+5:00) desde `events.Events`.
  - [x] Pines SVG limpios en minimapa (llama de Dragón, corona de Barón/Objetivo, anillo pulsante de inhibidor, `+` verde de cura ARAM).
  - [x] Área interior jugable del minimapa (`minimap.inner`) descontando el marco dorado ornamental.
  - [x] **Modo calibración HUD** unificado («Editar posiciones HUD»): marcos naranjas arrastrables para CS/Oro, minimapa y Q/W/E/R.
  - [x] **Objetivo de próxima compra** real (oro faltante o `✓ listo`) usando la build recomendada y `useMetaData`.

## Pendientes (Priorizados)

### Alta prioridad
- [ ] **QA visual en partida real (1080p y 1440p):** verificar alineación fina de `minimap.inner`, Q/W/E/R, pines SVG de Dragón/Barón/Inhibidores, curas ARAM y chip de CS/Oro/Compra (incluyendo `FlipMiniMap` activo y varias escalas de HUD).
- [ ] **Commit local ordenado de v1.2.1–v1.3.0:** revisar `git status`/`git diff`, confirmar que no haya datos personales ni marcas prohibidas, y commitear con autor `Alesimm` (sin `git push` hasta que el usuario lo pida).
- [ ] **Refinar estados de objetivos en foso superior:** distinguir visualmente Larvas del Vacío / Heraldo / Atakhan / Barón Nashor en el pin del minimapa superior.

### Media prioridad
- [ ] **Persistencia de configuración en Rust:** guardar ajustes críticos del overlay (`riftStripPos`, offsets de calibración, `autoShow`, hotkey) en un JSON en `app_data_dir` para sincronizarlos de forma fiable entre ventanas y reinicios sin depender solo de `localStorage`.
- [ ] **Paleta rápida `Ctrl+K`:** buscador modal ligero para saltar al instante a campeones, jugadores del tracker, secciones de ajustes o acciones de overlay.
- [ ] **Aviso sutil opcional de objetivos:** toggle en `Overlay y HUD` para reproducir un sonido corto/suave (Web Audio, cero archivos extra) cuando Dragón/Barón esté a 30 s.
- [ ] **Smoke test de endpoints reales:** ejecutar y ampliar `bridge::tests::live_endpoints_smoke_test` (ignored) para comprobar respuestas de DDragon/CDragon/OPGG.

### Baja prioridad / Hito mayor
- [ ] **Limpieza de releases antiguos:** retirar artefactos heredados de la etapa Electron al publicar el próximo hito mayor.
- [ ] **Publicar hito en GitHub Releases** (solo cuando el usuario apruebe el corte mayor): actualizar `README.md`, crear tag, compilar instalador y publicar release.
