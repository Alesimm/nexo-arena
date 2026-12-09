// Aplicación de escritorio: la ventana principal, el overlay que se dibuja sobre el juego y,
// dentro del mismo proceso, el puente con el cliente de LoL. No abre ningún puerto: todo se
// sirve por un protocolo interno (app://).
//
// El overlay es una ventana normal de Windows, transparente y siempre visible. No se inyecta nada
// en el juego ni se lee su memoria; por eso necesita que LoL esté en modo «Sin bordes».
import { app, BrowserWindow, globalShortcut, net, protocol, screen, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBridge } from '../bridge/core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist');
const ORIGIN = 'app://nexo';
const WEB = { contextIsolation: true, nodeIntegration: false, sandbox: true };

const HOTKEYS = ['Control+Shift+Space', 'Alt+Z', 'Shift+Tab', 'F9', 'Control+Shift+O'];
const CORNERS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-right'];

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win = null;
let overlay = null;
/** 'hidden' | 'compact' (mini marcador, no recibe clics) | 'panel' (panel completo, interactivo) */
let mode = 'hidden';
let inGame = false;
let hotkeyOk = false;
let config = { enabled: true, hotkey: HOTKEYS[0], autoShow: true, corner: 'top-center', opacity: 0.92, scale: 1 };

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

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Nexo Arena',
    backgroundColor: '#0a0a0c',
    autoHideMenuBar: true,
    show: false,
    webPreferences: WEB,
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  guard(win);
  win.on('closed', () => {
    win = null;
    if (alive(overlay)) overlay.destroy();
    app.quit();
  });
  void win.loadURL(`${ORIGIN}/`);
}

// ───────────── Overlay ─────────────

function overlayWindow() {
  if (alive(overlay)) return overlay;
  overlay = new BrowserWindow({
    width: 620,
    height: 54,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: true,
    title: 'Nexo Arena · Overlay',
    // Sigue actualizándose aunque no tenga el foco (lo tiene el juego).
    webPreferences: { ...WEB, backgroundThrottling: false },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  guard(overlay);
  // Al hacer clic fuera del panel (es decir, en el juego) se recoge solo.
  overlay.on('blur', () => {
    if (mode === 'panel') setMode('auto');
  });
  overlay.on('closed', () => {
    overlay = null;
    mode = 'hidden';
  });
  return overlay;
}

function place(next) {
  const { x, y, width, height } = screen.getPrimaryDisplay().bounds;
  if (next === 'panel') {
    const w = Math.round(Math.min(width - 80, 1060 * config.scale));
    const h = Math.round(Math.min(height - 80, 690 * config.scale));
    overlay.setBounds({ x: Math.round(x + (width - w) / 2), y: Math.round(y + (height - h) / 2), width: w, height: h });
    return;
  }
  const w = Math.round(620 * config.scale);
  const h = Math.round(54 * config.scale);
  const margin = 10;
  const left = config.corner.endsWith('left') ? x + margin : config.corner.endsWith('right') ? x + width - w - margin : x + (width - w) / 2;
  const top = config.corner.startsWith('top') ? y + margin : y + height - h - margin;
  overlay.setBounds({ x: Math.round(left), y: Math.round(top), width: w, height: h });
}

function route(hash) {
  const wc = overlay.webContents;
  if (wc.isLoading() || !wc.getURL().startsWith(ORIGIN)) void overlay.loadURL(`${ORIGIN}/${hash}`);
  else void wc.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).catch(() => {});
}

function setMode(next) {
  if (next === 'auto') next = config.autoShow && inGame ? 'compact' : 'hidden';
  if (!config.enabled) next = 'hidden';
  mode = next;
  if (next === 'hidden') {
    if (alive(overlay)) {
      overlay.hide();
      route('#/overlay/idle'); // oculta, la ventana deja de consultar y de pintar
    }
    return;
  }
  const w = overlayWindow();
  route(`#/overlay/${next}`);
  if (next === 'panel') {
    w.setIgnoreMouseEvents(false);
    w.setFocusable(true);
    w.setOpacity(1);
    place('panel');
    w.show();
    w.focus();
  } else {
    // Ocultar primero devuelve el foco al juego; después se muestra sin activarse.
    if (w.isVisible() && w.isFocused()) w.hide();
    w.setIgnoreMouseEvents(true);
    w.setFocusable(false);
    w.setOpacity(config.opacity);
    place('compact');
    w.showInactive();
  }
  w.setAlwaysOnTop(true, 'screen-saver');
}

const toggle = () => setMode(mode === 'panel' ? 'auto' : 'panel');

function applyConfig(body) {
  const next = {
    enabled: body?.enabled !== false,
    hotkey: HOTKEYS.includes(body?.hotkey) ? body.hotkey : config.hotkey,
    autoShow: body?.autoShow !== false,
    corner: CORNERS.includes(body?.corner) ? body.corner : config.corner,
    opacity: clamp(body?.opacity, 0.4, 1, config.opacity),
    scale: clamp(body?.scale, 0.8, 1.4, config.scale),
  };
  const rebind = next.hotkey !== config.hotkey || next.enabled !== config.enabled || (next.enabled && !hotkeyOk);
  config = next;
  if (rebind) {
    globalShortcut.unregisterAll();
    hotkeyOk = config.enabled ? globalShortcut.register(config.hotkey, toggle) : false;
  }
  if (!config.enabled) {
    setMode('hidden');
    if (alive(overlay)) overlay.destroy();
  } else if (mode === 'hidden') setMode('auto');
  else setMode(mode);
}

const desktopState = () => ({ version: app.getVersion(), overlay: { mode }, hotkeyOk });

function desktopRequest(pathname, body) {
  if (pathname === '/desktop/overlay/config') applyConfig(body);
  else if (pathname === '/desktop/overlay/mode' && ['hidden', 'compact', 'panel', 'auto'].includes(body?.mode)) setMode(body.mode);
  else if (pathname === '/desktop/focus' && alive(win)) {
    if (mode === 'panel') setMode('auto');
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (typeof body?.route === 'string' && /^[a-z/-]{0,40}$/.test(body.route)) void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(`#/${body.route}`)}`).catch(() => {});
  } else if (pathname !== '/desktop/state') return null;
  return desktopState();
}

// ───────────── Arranque ─────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!alive(win)) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(() => {
    // La clave de API y demás datos del puente viven en la carpeta de datos del usuario.
    const bridge = createBridge({ root: app.getPath('userData') });
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

    protocol.handle('app', async (request) => {
      const url = new URL(request.url);
      const isApi = url.pathname.startsWith('/bridge/') || url.pathname.startsWith('/desktop/');
      if (isApi) {
        const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
        if (url.pathname.startsWith('/desktop/')) {
          const out = desktopRequest(url.pathname, body);
          return out ? json(200, out) : json(404, { error: 'Ruta desconocida.' });
        }
        const out = await bridge.request({ method: request.method, pathname: url.pathname, searchParams: url.searchParams, body });
        return json(out.status, out.body);
      }
      let file = path.normalize(path.join(dist, decodeURIComponent(url.pathname)));
      if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
      return net.fetch(pathToFileURL(file).toString());
    });

    // Vigila si hay partida para mostrar u ocultar el mini marcador sin que nadie lo pida.
    setInterval(async () => {
      const state = (await bridge.request({ pathname: '/bridge/state' })).body;
      const now = Boolean(state.live) && !state.demo;
      if (now === inGame) return;
      inGame = now;
      if (mode !== 'panel') setMode('auto');
    }, 1500);

    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
