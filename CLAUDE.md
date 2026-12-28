# VeyraLoL — Contexto para Claude

Companion gratuito y de código abierto para League of Legends (**Arena Amigos** + **Companion en vivo, builds y overlay**).
Interfaz y documentación **100 % en español**.

## Stack y estructura

- **Escritorio (Rust + Tauri v2):** `src-tauri/src/`
  - `main.rs` — Arranque, servidor HTTP local (`/desktop/*`, `/bridge/*`), bandeja, eventos de ventana.
  - `overlay.rs` — Ventanas `panel`, `compact`, `hud` y `augments`; estado con `OverlaySnapshot` y `dispatch_overlay_sync` en el hilo principal.
  - `bridge.rs` — Conexión con LCU (cliente de LoL), Live Client API (`127.0.0.1:2999`), lectura de `PersistedSettings.json`, endpoints de builds/meta.
  - `parsers.rs` — Parsers de LCU, Live Client (incluyendo habilidades Q/W/E/R, kills de Dragón/Barón/Heraldo e inhibidores caídos) y datos de meta con `OnceLock<Regex>`.
  - `cache.rs` — Caché en disco SWR acotada e invalidación por parche.
  - `updater.rs` — Actualizador desde GitHub Releases con validación de URLs/tamaño/NSIS.
  - `win32.rs` — Detección de ventana de LoL, respaldo de hotkey Win32 y OCR reutilizando `OcrEngine`.
  - `demo.rs` — Datos de partida simulada para probar el panel y el overlay sin entrar en partida.
- **Frontend (React 19 + TypeScript 7 + Vite 8):** `src/`
  - `pages/` — `Live.tsx` (pantalla En vivo + `OverlayHud` / `OverlayPage`), `Settings.tsx` (4 secciones: General, Overlay y HUD, Apariencia, Sistema y Datos), `Tracker.tsx`, `MyProfile.tsx`, `Room.tsx`, etc.
  - `core/` — `timers.ts` (timers por eventos, inhibidores, próxima compra, `computeNextSkillKey`, geometría HUD `minimap.inner`), `live.ts`, `stats.ts`, `room.ts`, `matchExport.ts`, `types.ts`.
  - `bridge/client.ts` — Cliente HTTP local y cachés acotadas en memoria.
  - `data/` — `ddragon.ts` (campeones/habilidades), `meta.ts` (`useMetaData`, objetos/runas).
  - `ui/` — Componentes compartidos, `BlitzBuildBoard.tsx`, `MatchDetailModal.tsx`, `live.tsx`.
  - `net/p2pRoom.ts` — Salas P2P con carga diferida de `peerjs`.
  - `styles.css` y `theme.ts` — Tema predeterminado naranja (`amber`: `#e07c18` / `#f08c24` / `#f6b86b`).
- **Tests:** `tests/` (Vitest).

## Comandos

```powershell
npm test                                              # Pruebas unitarias JS/TS (Vitest)
npm run typecheck                                     # Solo tsc --noEmit
npm run build                                         # tsc --noEmit && vite build
cargo test --manifest-path src-tauri/Cargo.toml       # Pruebas unitarias Rust
npm run app                                           # Desarrollo Tauri (tauri dev)
npm run dist                                          # Instalador NSIS release
```

Instalación local silenciosa después de `npm run dist`:
```powershell
Get-Process veyralol -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Process -FilePath "src-tauri\target\release\bundle\nsis\VeyraLoL_<VER>_x64-setup.exe" -ArgumentList "/S" -Wait
```

> Nota: `cargo clippy` puede no estar instalado en el toolchain GNU local; no es bloqueante si `cargo test` y `npm run dist` pasan limpios.

## Reglas obligatorias

1. **100 % español** en UI, avisos, mensajes de error y respuestas.
2. **100 % gratuito y sin APIs pagas.** Solo APIs públicas/oficiales (LCU, Live Client API `2999`, Data Dragon, CommunityDragon, fuentes públicas permitidas). Nunca hacer ingeniería inversa a binarios de terceros.
3. **Cero marcas de la competencia** en textos visibles de la UI.
4. **Cero datos personales** en código, pruebas, docs o commits.
5. **Autor de commits:** `Alesimm <190745960+Alesimm@users.noreply.github.com>`.
6. **Flujo local-first:** compilar e instalar localmente; subir a GitHub Releases solo en cambios grandes/hitos y con confirmación del usuario. No hacer `git push` sin confirmación.
7. **Estabilidad Tauri v2 en Windows (crítico):**
   - Nunca mantener `ctx.overlay.lock()` al llamar APIs de ventana (`build`, `show`, `hide`, `set_position`, `set_size`, `set_focus`): tomar `OverlaySnapshot` y despachar vía `dispatch_overlay_sync` (`app.run_on_main_thread`).
   - Nunca cambiar `set_focusable(...)` dinámicamente en ventanas transparentes `decorations(false)` (Windows dibuja un marco clásico). Usar solo `set_ignore_cursor_events`.
   - Mantener `ipc: http://ipc.localhost` en `connect-src` de la CSP en `src-tauri/tauri.conf.json`.
   - Opacidad del overlay fija al `100 %`; barra superior compacta desactivada por defecto (`autoShow: false`).

## Memoria persistente (Engram)

Este proyecto usa Engram bajo **`project: "lol"`**.

- **Al iniciar sesión:** llama `mem_context` (y `mem_search` si hace falta) en `project: "lol"`. Revisa especialmente:
  - `architecture/nexo-arena-v1-roadmap`
  - `workflow/downloads-release-sync`
- **Al cerrar sesión o completar hitos:** guarda decisiones, bugs/causa raíz y progreso con `mem_save` (`project: "lol"`, rutas relativas) y cierra con `mem_session_summary`.
