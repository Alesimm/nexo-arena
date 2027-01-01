<p align="center">
  <img src="./public/brand-logo.png" alt="VeyraLoL" width="112" height="112" />
</p>

<h1 align="center">VeyraLoL</h1>

<p align="center">
  Plataforma privada, gratuita y sin anuncios para partidas personalizadas, torneos 5v5, builds, tracker local y marcador en vivo de <strong>League of Legends</strong>.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/versi%C3%B3n-1.16.0-e07c18?style=flat-square" alt="Versión 1.16.0" />
  <img src="https://img.shields.io/badge/React-19-121316?style=flat-square&logo=react&logoColor=7aa8e8" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-7-121316?style=flat-square&logo=typescript&logoColor=7aa8e8" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tauri%20v2-Rust-121316?style=flat-square&logo=tauri&logoColor=f0eee9" alt="Tauri v2 + Rust" />
  <img src="https://img.shields.io/badge/Pol%C3%ADtica%20Riot-Solo%20HTTP%20local%20%2B%20OCR-3cc68c?style=flat-square" alt="Compatible con Riot" />
</p>

---

## Características principales

| Módulo | Qué incluye |
| :--- | :--- |
| **En vivo & Selección** | Detección automática del cliente de LoL (LCU) y partida en curso (`127.0.0.1:2999`). Recomendaciones de pick cruzando meta de línea/modo con tus estadísticas personales, **rival de línea** y **plan de partida** para leer en la pantalla de carga. |
| **Scouting 5v5** | Una tabla por equipo con rangos reales, resultados de temporada y con el campeón, KDA, súbditos y etiquetas de cada jugador. Cada fila se abre con sus objetos. |
| **Builds y Meta** | Buscador, Tier List por línea/modo, variantes recomendadas, builds Pro/OTP, runas, hechizos y orden de habilidades (Q/W/E/R). **Mejores compañeros** por línea y **notas propias** por campeón y rival, visibles también en partida. |
| **Overlay y HUD en juego** | Mini marcador flotante (*click-through*), panel interactivo 5v5 con atajo global (`Ctrl + Shift + Espacio`), **brillo en ranuras Q/W/E/R**, **timers en minimapa** (curas ARAM / Dragón / Jungla), **diferencia de oro por línea al pulsar Tab** y **notas orientativas de aumentos** (opcionales) vía OCR nativo WinRT. |
| **Tracker propio** | Historial local gratuito con curva de Elo interno, rachas, KDA, resumen de sesión, top campeones y filtros por modo/rol/periodo. |
| **Análisis** | Resumen de cada partida en tres frases, sesión de juego, objetivos personales, evolución de PL, comparación con tu rival de línea y franjas del día en las que rindes mejor. Historial guardado por cuenta en tu equipo. |
| **Mi perfil** | Se vincula con tu Riot ID, sin contraseña ni LoL abierto. Rangos, rendimiento por campeón, con quién has jugado, puntos de liga e historial por días. **Cada partida se abre a pantalla completa con los diez jugadores, su puesto y su rango, aunque LoL esté cerrado**. |
| **Partida, Torneos y Salas P2P** | Equipos equilibrados por Elo o al azar, sorteo de roles, eliminación directa/doble/liga, ruletas animadas y **Salas online P2P** gratuitas entre amigos (WebRTC). |
| **Instalador nativo (Rust + Tauri v2)** | Instalador ligero (`~3 MB`), arranque rápido, **consumo mínimo en partida** (lo que no se ve no se dibuja), bandeja del sistema y auto-actualizador directo desde GitHub Releases. |

---

## Instalación y desarrollo

### Requisitos
- **Windows 10/11** (WebView2 incluido en Windows moderno)
- **Node.js 20+** y **Rust (`cargo`)** para compilar desde el código fuente

### Comandos

```bash
npm install      # Instala dependencias frontend y Tauri CLI
npm test         # Ejecuta la suite de pruebas frontend (Vitest)
cargo test --manifest-path src-tauri/Cargo.toml   # Pruebas del backend Rust
npm run dev      # Servidor de desarrollo Vite
npm run dev:puente  # Datos reales para revisar la interfaz en el navegador
npm run app      # Abre VeyraLoL en modo desarrollo Tauri v2
npm run build    # Comprueba tipos (tsc) y compila dist/
npm run dist     # Compila el binario Rust y genera el instalador NSIS
```

---

## Estructura del repositorio

```text
├── public/          # Recursos estáticos (logos y favicon.svg)
├── src/
│   ├── bridge/      # Adaptador IPC Tauri (api.ts), avisos (events.ts) y cliente tipado (client.ts)
│   ├── core/        # Lógica pura probada (equipos, brackets, Elo, tracker, timers, salas)
│   ├── data/        # Data Dragon y metadatos de campeones/runas/objetos
│   ├── net/         # Sincronización P2P gratuita vía WebRTC (PeerJS)
│   ├── pages/       # Pantallas principales (Inicio, En vivo, Builds, Tracker, Perfil, Salas, Ajustes)
│   ├── store/       # Estado global y respaldo local en disco
│   └── ui/          # Componentes reutilizables y HUDs transparentes
├── src-tauri/
│   ├── src/         # Backend nativo en Rust (bridge, parsers, win32/OCR, overlay, updater)
│   ├── icons/       # Iconos de aplicación, instalador NSIS y bandeja transparente
│   └── capabilities/# Permisos mínimos de Tauri v2
└── tests/           # Pruebas unitarias frontend (core, live, room, timers, tracker, detalle de partida)
```

---

> El historial de cambios completo está en [`CHANGELOG.md`](./CHANGELOG.md).

---

## Privacidad y cumplimiento con Riot

- **100 % local y gratis:** tus datos (`jugadores`, `partidas`, `torneos`, `historial`, `detalles de partida`, `notas`, `ajustes`) se guardan solo en tu equipo (`%APPDATA%/VeyraLoL/app-state.json`).
- **Registro de errores:** se guarda solo en tu equipo, sin tu Riot ID ni tu usuario de Windows. Se comparte únicamente si copias el diagnóstico desde Ajustes.
- **Políticas de Riot:** solo consulta la API local oficial (`127.0.0.1:2999`), el cliente local (LCU) y OCR de ventana. **No** lee memoria, **no** inyecta código en el juego, **no** automatiza acciones ni muestra información oculta.
- **Overlay:** requiere configurar League of Legends en modo **Sin bordes**.

---

## Licencia

[MIT](./LICENSE). Las imágenes y los nombres de League of Legends pertenecen a Riot Games y no están incluidos en esta licencia.
