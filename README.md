<p align="center">
  <img src="./public/brand-logo.png" alt="Nexo Arena" width="112" height="112" />
</p>

<h1 align="center">Nexo Arena</h1>

<p align="center">
  Plataforma privada y sin anuncios para partidas personalizadas, torneos 5v5, builds y seguimiento en vivo de <strong>League of Legends</strong>.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/versi%C3%B3n-0.9.17-ff4626?style=flat-square" alt="Versión 0.9.17" />
  <img src="https://img.shields.io/badge/React-19-121316?style=flat-square&logo=react&logoColor=7aa8e8" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-7-121316?style=flat-square&logo=typescript&logoColor=7aa8e8" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Electron-45-121316?style=flat-square&logo=electron&logoColor=f0eee9" alt="Electron" />
  <img src="https://img.shields.io/badge/Pol%C3%ADtica%20Riot-Solo%20HTTP%20local%20%2B%20OCR-3cc68c?style=flat-square" alt="Compatible con Riot" />
</p>

---

## Características principales

| Módulo | Qué incluye |
| :--- | :--- |
| **En vivo & Selección** | Detección automática del cliente de LoL (LCU) y partida en curso (`127.0.0.1:2999`). Recomendaciones de pick cruzando meta de línea/modo con tus estadísticas personales. |
| **Scouting 5v5** | Vista interactiva de 2 filas × 5 tarjetas estilo Porofessor con rangos reales, winrates, etiquetas conductuales, balance AD/AP y cajón desplegable de objetos. |
| **Builds estilo Blitz** | Buscador, Tier List del meta, variantes recomendadas, builds Pro/OTP, runas, hechizos y orden de habilidades (Q/W/E/R). |
| **Overlay dentro del juego** | Mini marcador flotante segmentado (*click-through*), panel interactivo 5v5 con atajo global (`Ctrl + Shift + Espacio`) y **calificador automático D–S de Aumentos** vía OCR nativo WinRT (ARAM Caos / Arena). |
| **Mi perfil** | Emblemas reales de rango SoloQ/Flex, maestrías e historial reciente con clasificación de partidas públicas vs. privadas entre amigos. |
| **Partida y Torneos 5v5** | Equipos equilibrados por puntuación interna o al azar, sorteo de roles, eliminación directa, doble eliminación y liga con series BO1/BO3/BO5 y predicciones. |
| **Ruletas** | Ruleta animada de equipos, roles, campeones al azar por modo y dado de primer pick. |
| **Actualizaciones y escritorio** | Ventana sin marco con controles integrados, pantalla de bienvenida animada, bandeja del sistema en segundo plano y comprobador de actualizaciones desde GitHub Releases. |

---

## Instalación y desarrollo

### Requisitos
- **Windows 10/11** (para overlay, detección LCU y OCR nativo WinRT)
- **Node.js 20+**

### Comandos

```bash
npm install      # Instala dependencias
npm test         # Ejecuta la suite de pruebas (Vitest)
npm run dev      # Modo desarrollo web (Vite)
npm run app      # Abre la app de escritorio Electron sin empaquetar
npm run build    # Comprueba tipos (tsc) y compila dist/
npm run dist     # Compila y genera el ejecutable portable en release/
```

### Publicar una actualización para el auto-actualizador
El comprobador integrado consulta `releases/latest` en GitHub (`Alesimm/nexo-arena`):
1. Sube la versión en `package.json`.
2. Ejecuta `npm test && npm run dist`.
3. Crea un **Release público** en GitHub con tag `vX.Y.Z` y adjunta `release/NexoArena-X.Y.Z.exe`.

> **Nota:** Para que el auto-actualizador detecte nuevas versiones sin token de autenticación, el repositorio o la publicación del release deben ser públicos.

---

## Estructura del repositorio

```text
├── bridge/          # Puente local HTTP/LCU, datos OP.GG, CDragon y partida simulada
├── build/           # Icono principal enmarcado para el ejecutable (.exe / .ico)
├── electron/        # Proceso principal Electron, bandeja, overlay Win32 y actualizador
├── public/          # Recursos estáticos públicos (logo de la app y favicon)
├── src/
│   ├── bridge/      # Cliente tipado hacia el puente local
│   ├── core/        # Lógica pura probada (equipos, brackets, Elo, builds, scouting)
│   ├── data/        # Data Dragon y metadatos de campeones/runas/objetos
│   ├── pages/       # Pantallas principales (Inicio, En vivo, Builds, Perfil, Torneos, Ajustes)
│   ├── store/       # Estado global y persistencia local con respaldo en disco
│   └── ui/          # Componentes reutilizables (PorofessorCards, Splash, UpdateBanner, etc.)
└── tests/           # Pruebas unitarias y de integración (core, live, bridge)
```

---

## Privacidad y cumplimiento con Riot

- **100 % local:** tus datos (`jugadores`, `partidas`, `torneos`, `ajustes`) se guardan solo en tu equipo (`%APPDATA%/Nexo Arena/app-state.json`).
- **Sin clave obligatoria:** la clave personal de Riot API en **Ajustes → Conexión** es opcional, se guarda únicamente en tu PC y nunca se incluye en el repositorio.
- **Políticas de Riot:** solo consulta la API local oficial (`127.0.0.1:2999`), el cliente local (LCU) y OCR de ventana. **No** lee memoria, **no** inyecta código en el juego, **no** automatiza acciones ni muestra información oculta.
- **Overlay:** al no inyectarse en el proceso del juego, requiere configurar League of Legends en modo **Sin bordes**.

---

## Avisos legales

> *Nexo Arena was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.*
>
> *Nexo Arena isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.*

Proyecto gratuito, privado y sin publicidad.
