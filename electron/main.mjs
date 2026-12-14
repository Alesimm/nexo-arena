// Aplicación de escritorio: la ventana principal, el overlay que se dibuja sobre el juego y,
// dentro del mismo proceso, el puente con el cliente de LoL. No abre ningún puerto: todo se
// sirve por un protocolo interno (app://).
//
// El overlay usa dos ventanas transparentes separadas (mini marcador click-through y panel
// interactivo) para evitar fallos de foco/tamaño en Windows al alternar modos. No inyecta nada
// en el juego ni lee su memoria; por eso necesita que LoL esté en modo «Sin bordes».
import { app, BrowserWindow, globalShortcut, Menu, nativeImage, net, protocol, screen, session, shell, Tray } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBridge } from '../bridge/core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist');
const ORIGIN = 'app://nexo';
const WEB = { contextIsolation: true, nodeIntegration: false, sandbox: true };

const HOTKEYS = ['Control+Shift+Space', 'F9', 'F8', 'Insert', 'Alt+Z', 'Shift+Tab', 'Control+Shift+O'];
const HOTKEY_VKS = {
  F9: [0x78],
  F8: [0x77],
  Insert: [0x2d],
  'Control+Shift+Space': [0x11, 0x10, 0x20],
  'Alt+Z': [0x12, 0x5a],
  'Shift+Tab': [0x10, 0x09],
  'Control+Shift+O': [0x11, 0x10, 0x4f],
};
const CORNERS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-right'];

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win = null;
let compactWin = null;
let panelWin = null;
let tray = null;
let isQuitting = false;
let closeToTray = true;
/** 'hidden' | 'compact' (mini marcador, no recibe clics) | 'panel' (panel completo, interactivo) */
let mode = 'hidden';
let inGame = false;
let inChampSelect = false;
let lolFocused = false;
let lolRect = null;
let shortcutOk = false;
let panelOpenedAt = 0;
let panelDraggingUntil = 0;
let lastToggleAt = 0;
let watcher = null;
let watcherKey = null;
let panelPos = null;
let compactPos = null;
let compactMoving = false;
let config = { enabled: false, hotkey: HOTKEYS[0], autoShow: true, corner: 'top-center', opacity: 0.92, scale: 1 };

const clamp = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const alive = (w) => Boolean(w && !w.isDestroyed());

function guard(w) {
  // Los enlaces externos se abren en el navegador del sistema, nunca dentro de la app.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(ORIGIN)) event.preventDefault();
  });
}

function showMainWindow(routeHash = null) {
  if (!alive(win)) createWindow();
  if (!alive(win)) return;
  if (win.isMinimized()) win.restore();
  if (!win.webContents.getURL().startsWith(ORIGIN)) void win.loadURL(`${ORIGIN}/`);
  win.show();
  // En Windows, elevar/soltar alwaysOnTop y forzar repintado evita pantalla negra tras minimizar a la bandeja.
  win.setAlwaysOnTop(true);
  win.moveTop();
  win.focus();
  win.setAlwaysOnTop(false);
  win.webContents.invalidate();
  if (typeof routeHash === 'string' && /^[a-z/-]{0,40}$/.test(routeHash)) {
    void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(`#/${routeHash}`)}`).catch(() => {});
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const statusText = inGame ? 'LoL: En partida' : inChampSelect ? 'LoL: En selección de campeones' : 'LoL: Esperando en segundo plano';
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir Nexo Arena', click: () => showMainWindow() },
      { label: 'Ir a En vivo / Selección', click: () => showMainWindow('vivo') },
      { label: `Alternar overlay (${config.hotkey})`, click: () => triggerToggle(), enabled: config.enabled && inGame },
      { type: 'separator' },
      { label: statusText, enabled: false },
      { type: 'separator' },
      {
        label: 'Cerrar por completo',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function resolveAppIcon() {
  for (const p of [path.join(here, 'icon.png'), path.join(here, '..', 'build', 'icon.png')]) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createEmpty();
}

function createTray() {
  if (tray) return;
  const icon = resolveAppIcon().resize({ width: 16, height: 16, quality: 'best' });
  tray = new Tray(icon);
  tray.setToolTip('Nexo Arena — En segundo plano');
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  updateTrayMenu();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Nexo Arena',
    icon: resolveAppIcon(),
    backgroundColor: '#0a0a0c',
    autoHideMenuBar: true,
    show: false,
    webPreferences: WEB,
  });
  win.removeMenu();
  const reveal = () => {
    if (!alive(win)) return;
    if (!win.isVisible()) win.show();
    win.webContents.invalidate();
  };
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', reveal);
  win.webContents.on('render-process-gone', () => {
    if (alive(win)) void win.loadURL(`${ORIGIN}/`);
  });
  win.webContents.on('did-fail-load', () => {
    setTimeout(() => {
      if (alive(win)) void win.loadURL(`${ORIGIN}/`);
    }, 600);
  });
  setTimeout(reveal, 2500);
  guard(win);
  win.on('close', (event) => {
    if (!isQuitting && closeToTray) {
      event.preventDefault();
      win.hide();
      createTray();
      updateTrayMenu();
    }
  });
  win.on('closed', () => {
    win = null;
    if (alive(compactWin)) compactWin.destroy();
    if (alive(panelWin)) panelWin.destroy();
    if (tray) {
      tray.destroy();
      tray = null;
    }
    app.quit();
  });
  void win.loadURL(`${ORIGIN}/`);
}

// ───────────── Overlay (dos ventanas: mini marcador + panel interactivo) ─────────────

function route(w, hash) {
  if (!alive(w)) return;
  const wc = w.webContents;
  if (wc.isLoading() || !wc.getURL().startsWith(ORIGIN)) void w.loadURL(`${ORIGIN}/${hash}`);
  else void wc.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).catch(() => {});
}

function getCompactWin() {
  if (alive(compactWin)) return compactWin;
  compactWin = new BrowserWindow({
    width: 620,
    height: 54,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: true,
    title: 'Nexo Arena · Marcador',
    webPreferences: { ...WEB, backgroundThrottling: false },
  });
  compactWin.setIgnoreMouseEvents(true);
  compactWin.setAlwaysOnTop(true, 'screen-saver');
  compactWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  compactWin.on('page-title-updated', (e) => e.preventDefault());
  guard(compactWin);
  compactWin.on('moved', () => {
    if (!alive(compactWin)) return;
    const [cx, cy] = compactWin.getPosition();
    compactPos = { x: cx, y: cy };
  });
  compactWin.on('closed', () => {
    compactWin = null;
    compactMoving = false;
    if (mode === 'compact') mode = 'hidden';
  });
  return compactWin;
}

function getPanelWin() {
  if (alive(panelWin)) return panelWin;
  panelWin = new BrowserWindow({
    width: 1060,
    height: 690,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    alwaysOnTop: true,
    title: 'Nexo Arena · Panel',
    webPreferences: { ...WEB, backgroundThrottling: false },
  });
  panelWin.setAlwaysOnTop(true, 'screen-saver');
  panelWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  panelWin.on('page-title-updated', (e) => e.preventDefault());
  guard(panelWin);
  panelWin.on('will-move', () => {
    panelDraggingUntil = Date.now() + 2500;
  });
  panelWin.on('move', () => {
    panelDraggingUntil = Date.now() + 1800;
  });
  panelWin.on('moved', () => {
    panelDraggingUntil = Date.now() + 1200;
    if (!alive(panelWin)) return;
    const [px, py] = panelWin.getPosition();
    panelPos = { x: px, y: py };
  });
  // Al hacer clic fuera del panel (en el juego) se cierra solo; ignora blur transitorio al abrir o arrastrar.
  panelWin.on('blur', () => {
    if (mode !== 'panel') return;
    setTimeout(() => {
      if (mode !== 'panel') return;
      if (Date.now() - panelOpenedAt < 800) return;
      if (Date.now() < panelDraggingUntil) return;
      if (alive(panelWin) && panelWin.isFocused()) return;
      setMode('auto');
    }, 180);
  });
  panelWin.on('closed', () => {
    panelWin = null;
    if (mode === 'panel') mode = 'hidden';
  });
  return panelWin;
}

function overlayBounds() {
  if (lolRect && lolRect.width >= 640 && lolRect.height >= 400) return lolRect;
  return screen.getPrimaryDisplay().bounds;
}

function placeCompact(w) {
  const { x, y, width, height } = overlayBounds();
  const cw = Math.round(Math.min(width - 20, 680 * config.scale));
  const ch = Math.round((compactMoving ? 68 : 54) * config.scale);
  const margin = 10;
  const defLeft = config.corner.endsWith('left') ? x + margin : config.corner.endsWith('right') ? x + width - cw - margin : x + (width - cw) / 2;
  const defTop = config.corner.startsWith('top') ? y + margin : y + height - ch - margin;
  const left = compactPos ? clamp(compactPos.x, x, x + width - cw, defLeft) : defLeft;
  const top = compactPos ? clamp(compactPos.y, y, y + height - ch, defTop) : defTop;
  w.setResizable(true);
  w.setBounds({ x: Math.round(left), y: Math.round(top), width: cw, height: ch });
  w.setResizable(false);
}

function placePanel(w) {
  const { x, y, width, height } = overlayBounds();
  const pw = Math.round(Math.min(width - 36, 1180 * config.scale));
  const ph = Math.round(Math.min(height - 36, 750 * config.scale));
  const defLeft = x + (width - pw) / 2;
  const defTop = y + (height - ph) / 2;
  const left = panelPos ? clamp(panelPos.x, x, x + width - pw, defLeft) : defLeft;
  const top = panelPos ? clamp(panelPos.y, y, y + height - ph, defTop) : defTop;
  w.setResizable(true);
  w.setBounds({ x: Math.round(left), y: Math.round(top), width: pw, height: ph });
  w.setResizable(false);
}

function setCompactMove(on) {
  compactMoving = Boolean(on);
  if (!config.enabled) return;
  if (compactMoving) {
    if (alive(panelWin)) {
      panelWin.hide();
      route(panelWin, '#/overlay/idle');
    }
    mode = 'compact';
    const w = getCompactWin();
    route(w, '#/overlay/compact-move');
    w.setIgnoreMouseEvents(false);
    w.setFocusable(true);
    w.setOpacity(1);
    placeCompact(w);
    w.setAlwaysOnTop(true, 'screen-saver');
    w.show();
    w.moveTop();
    w.focus();
  } else {
    if (alive(compactWin)) {
      compactWin.setIgnoreMouseEvents(true);
      compactWin.setFocusable(false);
    }
    setMode('auto');
  }
}

function setMode(next) {
  if (next === 'auto') next = config.autoShow && inGame && lolFocused ? 'compact' : 'hidden';
  if (!config.enabled) next = 'hidden';
  if (next !== 'compact') compactMoving = false;
  mode = next;

  // Cerrar el panel solo cuando salimos del modo panel.
  if (next !== 'panel' && alive(panelWin)) {
    panelWin.hide();
    route(panelWin, '#/overlay/idle');
  }

  // El mini marcador NO se cierra al abrir el panel (evita parpadeo y lag al pulsar F9).
  const keepCompact = config.enabled && config.autoShow && inGame && lolFocused;
  if (next === 'hidden' || (next !== 'compact' && !keepCompact)) {
    if (alive(compactWin)) {
      compactWin.hide();
      route(compactWin, '#/overlay/idle');
    }
  }

  if (next === 'hidden') return;

  if (next === 'panel') {
    const w = getPanelWin();
    panelOpenedAt = Date.now();
    route(w, '#/overlay/panel');
    w.setOpacity(1);
    placePanel(w);
    w.setAlwaysOnTop(true, 'screen-saver');
    w.show();
    w.moveTop();
    w.focus();
  } else {
    const w = getCompactWin();
    route(w, '#/overlay/compact');
    w.setIgnoreMouseEvents(true);
    w.setOpacity(config.opacity);
    placeCompact(w);
    w.setAlwaysOnTop(true, 'screen-saver');
    w.showInactive();
  }
}

function triggerToggle() {
  const now = Date.now();
  if (now - lastToggleAt < 350) return;
  lastToggleAt = now;
  if (!config.enabled) return;
  if (mode === 'panel') {
    setMode('auto');
    return;
  }
  // El atajo solo abre el overlay cuando hay una partida activa y League of Legends está en primer plano.
  if (!inGame || !lolFocused) return;
  setMode('panel');
}

function registerHotkey() {
  globalShortcut.unregisterAll();
  shortcutOk = config.enabled ? globalShortcut.register(config.hotkey, triggerToggle) : false;
  restartWinWatcher();
}

/**
 * Vigilante Win32 en un único proceso PowerShell oculto:
 *  1) Detecta si League of Legends está en primer plano (sin leer memoria del juego) para que
 *     el mini marcador desaparezca al hacer Alt+Tab.
 *  2) Consulta GetAsyncKeyState() para el atajo configurado como respaldo cuando DirectX o el
 *     cliente de Riot bloquean RegisterHotKey().
 */
function stopWinWatcher() {
  if (!watcher) return;
  try {
    watcher.kill();
  } catch {
    /* ya cerrado */
  }
  watcher = null;
  watcherKey = null;
}

function restartWinWatcher() {
  if (process.platform !== 'win32') {
    lolFocused = true;
    return;
  }
  const keyTag = config.enabled ? config.hotkey : 'DISABLED';
  if (watcher && watcherKey === keyTag) return;
  stopWinWatcher();
  watcherKey = keyTag;

  const vks = config.enabled ? (HOTKEY_VKS[config.hotkey] ?? []) : [];
  const vkArray = vks.length ? vks.join(',') : '';
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class NexoWin32 {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
}
"@
$vks = @(${vkArray})
$lastFocus = ""
$lastRect = ""
$wasDown = $false
$tick = 0
while ($true) {
  try {
    if ($vks.Count -gt 0) {
      $allDown = $true
      foreach ($vk in $vks) {
        if (([NexoWin32]::GetAsyncKeyState($vk) -band 0x8000) -eq 0) {
          $allDown = $false
          break
        }
      }
      if ($allDown -and -not $wasDown) {
        [Console]::Out.WriteLine("TOGGLE")
        [Console]::Out.Flush()
      }
      $wasDown = $allDown
    }
    if (($tick % 5) -eq 0) {
      $h = [NexoWin32]::GetForegroundWindow()
      $sb = New-Object System.Text.StringBuilder 256
      [void][NexoWin32]::GetWindowText($h, $sb, 256)
      $title = $sb.ToString()
      $pidOut = 0
      [void][NexoWin32]::GetWindowThreadProcessId($h, [ref]$pidOut)
      $proc = ""
      if ($pidOut -gt 0) { $proc = (Get-Process -Id $pidOut -ErrorAction SilentlyContinue).ProcessName }
      $isLol = ($proc -eq "League of Legends") -or ($title -like "League of Legends (TM) Client*")
      $isOverlay = ($title -eq "Nexo Arena · Panel") -or ($title -eq "Nexo Arena · Marcador")
      if ($isLol) {
        $rc = New-Object NexoWin32+RECT
        if ([NexoWin32]::GetWindowRect($h, [ref]$rc)) {
          $rstr = "RECT:$($rc.Left),$($rc.Top),$($rc.Right),$($rc.Bottom)"
          if ($rstr -ne $lastRect) {
            $lastRect = $rstr
            [Console]::Out.WriteLine($rstr)
            [Console]::Out.Flush()
          }
        }
      }
      if (-not $isOverlay) {
        $val = if ($isLol) { "FOCUS:1" } else { "FOCUS:0" }
        if ($val -ne $lastFocus) {
          $lastFocus = $val
          [Console]::Out.WriteLine($val)
          [Console]::Out.Flush()
        }
      }
    }
    $tick++
  } catch {}
  Start-Sleep -Milliseconds 80
}
`;
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  watcher = ps;
  ps.stdout.on('data', (chunk) => {
    for (const raw of String(chunk).trim().split(/\r?\n/)) {
      const line = raw.trim();
      if (line === 'TOGGLE') {
        triggerToggle();
      } else if (line.startsWith('RECT:')) {
        const parts = line.slice(5).split(',').map(Number);
        if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] - parts[0] >= 640 && parts[3] - parts[1] >= 400 && parts[0] > -10000) {
          try {
            lolRect = screen.screenToDipRect(null, { x: parts[0], y: parts[1], width: parts[2] - parts[0], height: parts[3] - parts[1] });
            if (mode === 'compact' && alive(compactWin)) placeCompact(compactWin);
          } catch {
            /* usa pantalla principal */
          }
        }
      } else if (line === 'FOCUS:0' || line === 'FOCUS:1') {
        const next = line === 'FOCUS:1';
        // Si el propio panel del overlay (o su arrastre) tiene el foco, nunca se cierra solo.
        if (!next && Date.now() < panelDraggingUntil) continue;
        if (!next && ((alive(panelWin) && panelWin.isFocused()) || (compactMoving && alive(compactWin) && compactWin.isFocused()))) continue;
        if (!next && mode === 'panel' && Date.now() - panelOpenedAt < 1000) continue;
        if (next === lolFocused) continue;
        lolFocused = next;
        if (!next) setMode('hidden');
        else if (mode !== 'panel') setMode('auto');
      }
    }
  });
  ps.on('exit', () => {
    if (watcher === ps) watcher = null;
  });
}

function applyConfig(body) {
  const next = {
    enabled: body?.enabled !== false,
    hotkey: HOTKEYS.includes(body?.hotkey) ? body.hotkey : config.hotkey,
    autoShow: body?.autoShow !== false,
    corner: CORNERS.includes(body?.corner) ? body.corner : config.corner,
    opacity: clamp(body?.opacity, 0.4, 1, config.opacity),
    scale: clamp(body?.scale, 0.8, 1.4, config.scale),
  };
  const rebind = next.hotkey !== config.hotkey || next.enabled !== config.enabled || (next.enabled && !shortcutOk);
  if (next.corner !== config.corner) compactPos = null;
  config = next;
  if (rebind) registerHotkey();
  if (!config.enabled) {
    setMode('hidden');
    if (alive(compactWin)) compactWin.destroy();
    if (alive(panelWin)) panelWin.destroy();
  } else if (mode === 'panel') {
    setMode('panel');
  } else {
    setMode('auto');
  }
}

const desktopState = () => ({
  version: app.getVersion(),
  overlay: { mode },
  hotkeyOk: shortcutOk || (process.platform === 'win32' && Boolean(watcher) && config.enabled),
  shortcutOk,
  win32Hook: process.platform === 'win32' && Boolean(watcher),
  lolFocused,
  lastHotkeyAt: lastToggleAt || null,
});

function desktopRequest(pathname, body) {
  if (pathname === '/desktop/overlay/config') {
    applyConfig(body);
    updateTrayMenu();
  } else if (pathname === '/desktop/tray/config') {
    closeToTray = body?.closeToTray !== false;
  } else if (pathname === '/desktop/quit') {
    isQuitting = true;
    setImmediate(() => app.quit());
  } else if (pathname === '/desktop/overlay/mode' && ['hidden', 'compact', 'panel', 'auto'].includes(body?.mode)) setMode(body.mode);
  else if (pathname === '/desktop/overlay/move-compact') setCompactMove(body?.on);
  else if (pathname === '/desktop/overlay/reset-pos') {
    panelPos = null;
    compactPos = null;
    if (mode === 'panel') setMode('panel');
    else setMode('auto');
  } else if (pathname === '/desktop/focus') {
    if (mode === 'panel') setMode('auto');
    showMainWindow(body?.route ?? null);
  } else if (pathname !== '/desktop/state') return null;
  return desktopState();
}

// ───────────── Arranque ─────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.whenReady().then(async () => {
    // Limpia la caché HTTP de versiones previas para que nunca cargue un index.html antiguo (pantalla negra).
    await session.defaultSession.clearCache().catch(() => {});
    // La clave de API, el respaldo automático y demás datos viven en la carpeta de datos del usuario.
    const userDir = app.getPath('userData');
    const backupFile = path.join(userDir, 'app-state.json');
    const bridge = createBridge({ root: userDir });
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

    protocol.handle('app', async (request) => {
      const url = new URL(request.url);
      const isApi = url.pathname.startsWith('/bridge/') || url.pathname.startsWith('/desktop/');
      if (isApi) {
        const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
        if (url.pathname === '/desktop/backup') {
          if (request.method === 'POST') {
            if (!body || body.version !== 1 || !Array.isArray(body.players) || !Array.isArray(body.games)) {
              return json(400, { error: 'Estado inválido.' });
            }
            try {
              const tmp = `${backupFile}.tmp`;
              fs.mkdirSync(userDir, { recursive: true });
              fs.writeFileSync(tmp, JSON.stringify(body));
              fs.renameSync(tmp, backupFile);
              return json(200, { ok: true });
            } catch {
              return json(500, { error: 'No se pudo escribir el respaldo en disco.' });
            }
          }
          try {
            const raw = fs.readFileSync(backupFile, 'utf8');
            return json(200, { ok: true, state: JSON.parse(raw) });
          } catch {
            return json(200, { ok: true, state: null });
          }
        }
        if (url.pathname.startsWith('/desktop/')) {
          const out = desktopRequest(url.pathname, body);
          return out ? json(200, out) : json(404, { error: 'Ruta desconocida.' });
        }
        const out = await bridge.request({ method: request.method, pathname: url.pathname, searchParams: url.searchParams, body });
        return json(out.status, out.body);
      }
      let file = path.normalize(path.join(dist, decodeURIComponent(url.pathname)));
      const exists = file.startsWith(dist) && fs.existsSync(file) && !fs.statSync(file).isDirectory();
      if (!exists) {
        if (url.pathname.startsWith('/assets/')) return new Response('Not found', { status: 404 });
        file = path.join(dist, 'index.html');
      }
      const res = await net.fetch(pathToFileURL(file).toString());
      if (file.endsWith('index.html')) {
        const headers = new Headers(res.headers);
        headers.set('cache-control', 'no-store');
        return new Response(res.body, { status: res.status, headers });
      }
      return res;
    });

    // Registra atajo + vigilante Win32 (foco de LoL + GetAsyncKeyState).
    registerHotkey();
    app.on('will-quit', stopWinWatcher);

    setInterval(async () => {
      const state = (await bridge.request({ pathname: '/bridge/state' })).body;
      const now = Boolean(state.live) && !state.demo;
      const nowCs = Boolean(state.champSelect) && !now;
      if (nowCs !== inChampSelect) {
        inChampSelect = nowCs;
        updateTrayMenu();
      }
      if (now === inGame) return;
      inGame = now;
      updateTrayMenu();
      if (!inGame) {
        lolRect = null;
        setMode('hidden');
      } else if (mode !== 'panel') {
        setMode('auto');
      }
    }, 1500);

    createTray();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
