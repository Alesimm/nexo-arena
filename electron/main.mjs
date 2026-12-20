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
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBridge, matchOnScreenAugments } from '../bridge/core.mjs';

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
let augWin = null;
let hudWin = null;
let tray = null;
let isQuitting = false;
let closeToTray = true;
/** 'hidden' | 'compact' (mini marcador, no recibe clics) | 'panel' (panel completo, interactivo) */
let mode = 'hidden';
let inGame = false;
let inChampSelect = false;
let lolFocused = false;
let lolRect = null;
let lolPhysicalRect = null;
let shortcutOk = false;
let panelOpenedAt = 0;
let panelDraggingUntil = 0;
let lastToggleAt = 0;
let watcher = null;
let watcherKey = null;
let augWatcher = null;
let activeBridge = null;
let liveAugChamp = null; // { champion, augments }
let isAugmentMode = false;
let detectedAugments = null;
let augMissCount = 0;
let augPreview = false;
let hudPreview = false;
const augRectFile = path.join(os.tmpdir(), `nexo-aug-rect-${process.pid}.txt`);
let lastAugRectText = null;
let panelPos = null;
let panelSize = null;
let compactPos = null;
let compactMoving = false;
let config = { enabled: false, augmentOverlay: true, showSkillGlow: true, showMinimapTimers: true, showCsGold: true, showBackAdvice: true, showJunglePath: true, hotkey: HOTKEYS[0], autoShow: true, corner: 'top-center', opacity: 0.92, scale: 1 };

// ───────────── Comprobador y descargador de actualizaciones (GitHub Releases) ─────────────
const GITHUB_REPO = 'Alesimm/nexo-arena';
let updateAutoCheck = true;
let updateTimer = null;
let updateState = {
  status: 'idle', // 'idle' | 'checking' | 'available' | 'up-to-date' | 'downloading' | 'ready' | 'error'
  currentVersion: app.getVersion(),
  latestVersion: null,
  releaseName: null,
  releaseNotes: null,
  releaseUrl: null,
  publishedAt: null,
  assetName: null,
  assetUrl: null,
  assetSize: 0,
  downloadProgress: 0,
  downloadedPath: null,
  checkedAt: null,
  message: null,
  error: null,
  dismissedVersion: null,
  autoCheck: true,
};

function compareVersions(a, b) {
  const clean = (v) =>
    String(v ?? '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function allowedUpdateUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname.endsWith('.github.com') || u.hostname.endsWith('.githubusercontent.com'));
  } catch {
    return false;
  }
}

async function checkForUpdates({ manual = false } = {}) {
  if (updateState.status === 'checking' || updateState.status === 'downloading') return updateState;
  updateState = { ...updateState, status: 'checking', currentVersion: app.getVersion(), error: null, message: null };
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `VeyraLoL/${app.getVersion()}`,
      },
      signal: AbortSignal.timeout(12000),
    });
    const now = Date.now();
    if (res.status === 404) {
      updateState = {
        ...updateState,
        status: 'up-to-date',
        checkedAt: now,
        latestVersion: app.getVersion(),
        message: 'No se encontraron releases públicos en GitHub (revisa que el repo o release sea público).',
      };
      return updateState;
    }
    if (!res.ok) throw new Error(`GitHub respondió HTTP ${res.status}`);
    const data = await res.json();
    const rawTag = String(data.tag_name ?? data.name ?? '').trim();
    const latest = rawTag.replace(/^v/i, '');
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const exeAsset = assets.find((a) => /^(VeyraLoL|NexoArena).*\.exe$/i.test(a.name ?? '')) ?? assets.find((a) => /\.exe$/i.test(a.name ?? '')) ?? null;
    const isNewer = Boolean(latest && compareVersions(latest, app.getVersion()) > 0);
    const keepDismissed = !manual && updateState.dismissedVersion === latest;
    updateState = {
      ...updateState,
      status: isNewer ? 'available' : 'up-to-date',
      currentVersion: app.getVersion(),
      latestVersion: latest || app.getVersion(),
      releaseName: data.name || (latest ? `v${latest}` : null),
      releaseNotes: typeof data.body === 'string' ? data.body.trim().slice(0, 2000) : null,
      releaseUrl: typeof data.html_url === 'string' && allowedUpdateUrl(data.html_url) ? data.html_url : `https://github.com/${GITHUB_REPO}/releases`,
      publishedAt: data.published_at ?? null,
      assetName: exeAsset?.name ?? null,
      assetUrl: exeAsset?.browser_download_url && allowedUpdateUrl(exeAsset.browser_download_url) ? exeAsset.browser_download_url : null,
      assetSize: Number(exeAsset?.size ?? 0),
      downloadProgress: 0,
      downloadedPath: null,
      checkedAt: now,
      dismissedVersion: keepDismissed ? updateState.dismissedVersion : null,
      message: isNewer ? `Nueva versión v${latest} disponible.` : `Ya tienes la última versión (v${app.getVersion()}).`,
      error: null,
    };
  } catch (err) {
    updateState = {
      ...updateState,
      status: 'error',
      checkedAt: Date.now(),
      error: err?.name === 'TimeoutError' ? 'Tiempo de espera agotado al consultar GitHub.' : 'No se pudo conectar con GitHub para buscar actualizaciones.',
      message: null,
    };
  }
  return updateState;
}

async function downloadUpdateAsset() {
  if (updateState.status === 'downloading') return updateState;
  if (!updateState.assetUrl || !allowedUpdateUrl(updateState.assetUrl)) {
    if (updateState.releaseUrl && allowedUpdateUrl(updateState.releaseUrl)) {
      await shell.openExternal(updateState.releaseUrl);
    }
    return updateState;
  }
  const safeName = path.basename(updateState.assetName || 'VeyraLoL.exe').replace(/[^a-zA-Z0-9._-]/g, '_');
  // Descarga en userData\updates para nunca chocar ni bloquear el VeyraLoL.exe en ejecución (evita EPERM en Windows).
  const stagingDir = path.join(app.getPath('userData'), 'updates');
  fs.mkdirSync(stagingDir, { recursive: true });
  const targetPath = path.join(stagingDir, safeName);
  const tmpPath = `${targetPath}.download`;
  updateState = { ...updateState, status: 'downloading', downloadProgress: 0, error: null, message: `Descargando ${safeName}…` };
  try {
    const res = await fetch(updateState.assetUrl, {
      headers: { 'User-Agent': `VeyraLoL/${app.getVersion()}` },
    });
    if (!res.ok || !res.body) throw new Error(`Error al descargar (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length') || updateState.assetSize || 0);
    const fileStream = fs.createWriteStream(tmpPath);
    let received = 0;
    const reader = res.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        fileStream.write(Buffer.from(value));
        if (total > 0) updateState = { ...updateState, downloadProgress: Math.min(99, Math.round((received / total) * 100)) };
      }
    }
    await new Promise((resolve, reject) => {
      fileStream.end((err) => (err ? reject(err) : resolve()));
    });
    if (received < 100000) throw new Error('Archivo descargado incompleto.');
    fs.renameSync(tmpPath, targetPath);
    updateState = {
      ...updateState,
      status: 'ready',
      downloadProgress: 100,
      downloadedPath: targetPath,
      message: `Lista para instalar: ${safeName}`,
      error: null,
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    updateState = {
      ...updateState,
      status: 'error',
      downloadProgress: 0,
      error: `No se pudo descargar la actualización: ${err?.message || 'error desconocido'}`,
    };
  }
  return updateState;
}

function getCurrentPortableExe() {
  const envExe = process.env.PORTABLE_EXECUTABLE_FILE;
  if (envExe && fs.existsSync(envExe)) return path.resolve(envExe);
  return path.resolve(app.getPath('exe'));
}

/**
 * Elimina versiones anteriores de `NexoArena-X.Y.Z.exe` y archivos `.download` residuales
 * en las carpetas habituales para que nunca se acumulen ejecutables viejos.
 */
function cleanupOldPortableExes(keepPath = null) {
  const keepNorm = keepPath ? path.resolve(keepPath).toLowerCase() : null;
  const curVer = app.getVersion().toLowerCase();
  const dirs = new Set();
  if (process.env.PORTABLE_EXECUTABLE_DIR) dirs.add(path.resolve(process.env.PORTABLE_EXECUTABLE_DIR));
  if (keepPath) dirs.add(path.dirname(path.resolve(keepPath)));
  try {
    dirs.add(path.resolve(app.getPath('downloads')));
  } catch {
    /* ignore */
  }
  try {
    dirs.add(path.resolve(path.join(app.getPath('userData'), 'updates')));
  } catch {
    /* ignore */
  }
  const rx = /^(NexoArena|VeyraLoL)(-\d+\.\d+\.\d+)?\.exe(\.download)?$/i;
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      const m = name.match(rx);
      if (!m) continue;
      const full = path.resolve(dir, name);
      if (keepNorm && full.toLowerCase() === keepNorm) continue;
      // Si es un `.download` huérfano o una versión distinta a la actual, se elimina.
      const isLeftoverDownload = Boolean(m[3]);
      const isOldNexo = m[1].toLowerCase() === 'nexoarena';
      const isOldVersion = Boolean(m[2] && m[2].slice(1).toLowerCase() !== curVer);
      if (isLeftoverDownload || isOldNexo || isOldVersion) {
        try {
          fs.unlinkSync(full);
        } catch {
          /* puede seguir en uso un instante; se limpiará en el próximo arranque */
        }
      }
    }
  }
}

function installDownloadedUpdate() {
  const exe = updateState.downloadedPath;
  if (!exe || !fs.existsSync(exe)) return false;
  try {
    const stagedExe = path.resolve(exe);
    const oldExe = getCurrentPortableExe();
    const oldDir = path.dirname(oldExe);
    const finalExe = path.join(oldDir, 'VeyraLoL.exe');
    const dlDir = path.dirname(stagedExe);

    if (process.platform === 'win32') {
      const esc = (s) => s.replace(/'/g, "''");
      const psScript = `
$pidToWait = ${process.pid}
$stagedExe = '${esc(stagedExe)}'
$oldExe = '${esc(oldExe)}'
$finalExe = '${esc(finalExe)}'
$oldDir = '${esc(oldDir)}'
$dlDir = '${esc(dlDir)}'
for ($i = 0; $i -lt 60; $i++) {
  if (-not (Get-Process -Id $pidToWait -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 250
}
Start-Sleep -Milliseconds 400
$copied = $false
for ($try = 0; $try -lt 12; $try++) {
  try {
    Copy-Item -LiteralPath $stagedExe -Destination $finalExe -Force -ErrorAction Stop
    $copied = $true
    break
  } catch {
    Start-Sleep -Milliseconds 400
  }
}
if ($copied) {
  Start-Process -FilePath $finalExe
  Remove-Item -LiteralPath $stagedExe -Force -ErrorAction SilentlyContinue
  if (($oldExe.ToLower() -ne $finalExe.ToLower()) -and (Test-Path $oldExe)) {
    Remove-Item -LiteralPath $oldExe -Force -ErrorAction SilentlyContinue
  }
} else {
  Start-Process -FilePath $stagedExe
}
foreach ($d in @($oldDir, $dlDir) | Select-Object -Unique) {
  if (Test-Path $d) {
    Get-ChildItem -LiteralPath $d -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(NexoArena|VeyraLoL)(-[0-9.]+)?\.exe(\.download)?$' } | ForEach-Object {
      $keep = if ($copied) { $finalExe } else { $stagedExe }
      if ($_.FullName.ToLower() -ne $keep.ToLower()) {
        Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
      }
    }
  }
}
`;
      const helper = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(psScript, 'utf16le').toString('base64')],
        { detached: true, windowsHide: true, stdio: 'ignore' },
      );
      helper.unref();
    } else {
      const child = spawn(stagedExe, [], { detached: true, stdio: 'ignore' });
      child.unref();
    }
    isQuitting = true;
    setTimeout(() => app.quit(), 250);
    return true;
  } catch {
    return false;
  }
}

function scheduleUpdateChecks() {
  if (updateTimer) {
    clearInterval(updateTimer);
    updateTimer = null;
  }
  if (!updateAutoCheck) return;
  updateTimer = setInterval(() => {
    if (updateAutoCheck) void checkForUpdates({ manual: false });
  }, 30 * 60 * 1000);
}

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
      { label: 'Abrir VeyraLoL', click: () => showMainWindow() },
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

function resolveTrayIcon() {
  const trayPath = path.join(here, 'tray-icon.png');
  if (fs.existsSync(trayPath)) {
    const img = nativeImage.createFromPath(trayPath);
    if (!img.isEmpty()) return img;
  }
  return resolveAppIcon();
}

function createTray() {
  if (tray) return;
  const icon = resolveTrayIcon().resize({ width: 16, height: 16, quality: 'best' });
  tray = new Tray(icon);
  tray.setToolTip('VeyraLoL — En segundo plano');
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  updateTrayMenu();
}

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const initW = Math.max(1180, Math.min(1440, workArea.width - 24));
  const initH = Math.max(700, Math.min(900, workArea.height - 24));
  win = new BrowserWindow({
    width: initW,
    height: initH,
    minWidth: 960,
    minHeight: 620,
    title: 'VeyraLoL',
    icon: resolveAppIcon(),
    backgroundColor: '#0c0d0f',
    frame: false,
    thickFrame: true,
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
    if (alive(augWin)) augWin.destroy();
    if (alive(hudWin)) hudWin.destroy();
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
    title: 'VeyraLoL · Marcador',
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

function getHudWin() {
  if (alive(hudWin)) return hudWin;
  hudWin = new BrowserWindow({
    width: 1280,
    height: 720,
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
    title: 'VeyraLoL · HUD',
    webPreferences: { ...WEB, backgroundThrottling: false },
  });
  hudWin.setIgnoreMouseEvents(true);
  hudWin.setAlwaysOnTop(true, 'screen-saver');
  hudWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  hudWin.on('page-title-updated', (e) => e.preventDefault());
  guard(hudWin);
  hudWin.on('closed', () => {
    hudWin = null;
  });
  return hudWin;
}

function hideHudOverlay() {
  if (alive(hudWin)) {
    hudWin.hide();
    route(hudWin, '#/overlay/idle');
  }
}

function syncHudOverlay() {
  const anyHud = config.showSkillGlow || config.showMinimapTimers || config.showCsGold || config.showBackAdvice || config.showJunglePath;
  const wantHud = config.enabled && anyHud && (hudPreview || (inGame && lolFocused));
  if (!wantHud) {
    hideHudOverlay();
    return;
  }
  const b = overlayBounds();
  const w = getHudWin();
  w.setResizable(true);
  w.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
  w.setResizable(false);
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  route(w, '#/overlay/hud');
  if (!w.isVisible()) w.showInactive();
}

function getAugWin() {
  if (alive(augWin)) return augWin;
  augWin = new BrowserWindow({
    width: 960,
    height: 92,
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
    title: 'VeyraLoL · Aumentos',
    webPreferences: { ...WEB, backgroundThrottling: false },
  });
  augWin.setIgnoreMouseEvents(true);
  augWin.setAlwaysOnTop(true, 'screen-saver');
  augWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  augWin.on('page-title-updated', (e) => e.preventDefault());
  guard(augWin);
  augWin.on('closed', () => {
    augWin = null;
  });
  return augWin;
}

function hideAugOverlay() {
  detectedAugments = null;
  augMissCount = 0;
  if (alive(augWin)) {
    augWin.hide();
    route(augWin, '#/overlay/idle');
  }
}

function showAugOverlay(payload) {
  detectedAugments = payload;
  const b = overlayBounds();
  const ah = Math.round(86 * config.scale);
  const ratioY = Math.min(0.86, Math.max(0.55, (payload.avgCy ?? 0.41) + 0.25));
  const top = augPreview ? Math.round(b.y + b.height * 0.68) : Math.round(b.y + b.height * ratioY - ah / 2);
  const w = getAugWin();
  w.setResizable(true);
  w.setBounds({ x: Math.round(b.x), y: top, width: Math.round(b.width), height: ah });
  w.setResizable(false);
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, 'screen-saver');
  route(w, '#/overlay/augments');
  if (!w.isVisible()) w.showInactive();
}

function writeAugScanRect() {
  try {
    const active = inGame && isAugmentMode && lolFocused && config.augmentOverlay && lolPhysicalRect && liveAugChamp?.augments?.length;
    const next = active ? `${lolPhysicalRect.x},${lolPhysicalRect.y},${lolPhysicalRect.width},${lolPhysicalRect.height}` : 'OFF';
    if (next === lastAugRectText) return;
    lastAugRectText = next;
    fs.writeFileSync(augRectFile, next, 'utf8');
  } catch {
    /* directorio temporal no accesible */
  }
}

function stopAugWatcher() {
  lastAugRectText = null;
  try {
    if (fs.existsSync(augRectFile)) fs.unlinkSync(augRectFile);
  } catch {
    /* ya borrado */
  }
  if (augWatcher) {
    try {
      augWatcher.kill();
    } catch {
      /* ya cerrado */
    }
    augWatcher = null;
  }
  if (!augPreview) hideAugOverlay();
}

function ensureAugWatcher() {
  if (process.platform !== 'win32') return;
  if (augWatcher) return;
  writeAugScanRect();
  const rectPath = augRectFile.replace(/\\/g, '\\\\');
  const script = `
try {
  Add-Type -AssemblyName System.Drawing
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NexoOcrDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
  [void][NexoOcrDpi]::SetProcessDPIAware()
  [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
  [Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  function AwaitOp($op, $type) { $m = $asTask.MakeGenericMethod($type); $t = $m.Invoke($null, @($op)); $t.Wait(); return $t.Result }
  $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $ocr) { $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US')) }
  if ($null -eq $ocr) { exit 0 }
  $rectFile = "${rectPath}"
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  while ($true) {
    try {
      if (-not (Test-Path $rectFile)) { Start-Sleep -Milliseconds 400; continue }
      $raw = [System.IO.File]::ReadAllText($rectFile).Trim()
      if ($raw -eq "OFF" -or -not $raw) { Start-Sleep -Milliseconds 350; continue }
      $p = $raw.Split(',')
      if ($p.Count -ne 4) { Start-Sleep -Milliseconds 350; continue }
      $rx = [int]$p[0]; $ry = [int]$p[1]; $rw = [int]$p[2]; $rh = [int]$p[3]
      if ($rw -lt 640 -or $rh -lt 400) { Start-Sleep -Milliseconds 350; continue }
      $cx = $rx + [int]($rw * 0.05)
      $cy = $ry + [int]($rh * 0.16)
      $cw = [int]($rw * 0.90)
      $ch = [int]($rh * 0.46)
      $bmp = New-Object System.Drawing.Bitmap($cw, $ch)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($cx, $cy, 0, 0, (New-Object System.Drawing.Size($cw, $ch)))
      $g.Dispose()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp)
      $bytes = $ms.ToArray()
      $ms.Dispose(); $bmp.Dispose()
      $ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      $wr = New-Object Windows.Storage.Streams.DataWriter($ras)
      $wr.WriteBytes($bytes)
      (AwaitOp ($wr.StoreAsync()) ([uint32])) | Out-Null
      $wr.DetachStream() | Out-Null
      $ras.Seek(0)
      $dec = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $sb = AwaitOp ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $res = AwaitOp ($ocr.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
      $ras.Dispose()
      $items = New-Object System.Collections.ArrayList
      foreach ($line in @($res.Lines)) {
        $words = @($line.Words)
        if ($words.Count -eq 0) { continue }
        $a = $words[0].BoundingRect; $b = $words[$words.Count - 1].BoundingRect
        $nx = [Math]::Round((($cx + ($a.X + $b.X + $b.Width) / 2.0) - $rx) / $rw, 3)
        $ny = [Math]::Round((($cy + ($a.Y + $a.Height / 2.0)) - $ry) / $rh, 3)
        $txt = $line.Text.Replace([char]92, ' ').Replace([char]34, ' ').Replace([char]10, ' ').Replace([char]13, ' ')
        [void]$items.Add("{""cx"":$nx,""cy"":$ny,""t"":""$txt""}")
      }
      $json = "{""lines"":[" + ($items -join ",") + "]}"
      [Console]::Out.WriteLine($json)
      [Console]::Out.Flush()
    } catch {}
    Start-Sleep -Milliseconds 650
  }
} catch {}
`;
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  augWatcher = ps;
  let buf = '';
  ps.stdout.on('data', (chunk) => {
    buf += String(chunk);
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const raw of lines) {
      const s = raw.trim();
      if (!s.startsWith('{') || augPreview) continue;
      if (!inGame || !isAugmentMode || !lolFocused || !config.augmentOverlay || !liveAugChamp?.augments?.length) continue;
      try {
        const parsed = JSON.parse(s);
        const ocrLines = (parsed.lines ?? []).map((x) => ({ cx: x.cx, cy: x.cy, text: x.t }));
        const match = matchOnScreenAugments(ocrLines, liveAugChamp.augments);
        if (match) {
          augMissCount = 0;
          showAugOverlay({ championName: liveAugChamp.champion.name, championId: liveAugChamp.champion.id, ...match });
        } else if (detectedAugments) {
          augMissCount++;
          if (augMissCount >= 2) hideAugOverlay();
        }
      } catch {
        /* línea OCR parcial */
      }
    }
  });
  ps.on('exit', () => {
    if (augWatcher === ps) augWatcher = null;
  });
}

function getPanelWin() {
  if (alive(panelWin)) return panelWin;
  panelWin = new BrowserWindow({
    width: 1060,
    height: 690,
    minWidth: 560,
    minHeight: 400,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    focusable: true,
    alwaysOnTop: true,
    title: 'VeyraLoL · Panel',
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
  panelWin.on('will-resize', () => {
    panelDraggingUntil = Date.now() + 2500;
  });
  panelWin.on('resize', () => {
    panelDraggingUntil = Date.now() + 1800;
  });
  panelWin.on('resized', () => {
    panelDraggingUntil = Date.now() + 1200;
    if (!alive(panelWin)) return;
    const [rw, rh] = panelWin.getSize();
    panelSize = { width: rw, height: rh };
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
  const baseW = panelSize?.width ?? Math.round(1180 * config.scale);
  const baseH = panelSize?.height ?? Math.round(750 * config.scale);
  const pw = Math.round(clamp(baseW, Math.min(560, width - 24), width - 24, Math.min(width - 36, 1180 * config.scale)));
  const ph = Math.round(clamp(baseH, Math.min(400, height - 24), height - 24, Math.min(height - 36, 750 * config.scale)));
  const defLeft = x + (width - pw) / 2;
  const defTop = y + (height - ph) / 2;
  const left = panelPos ? clamp(panelPos.x, x, x + width - pw, defLeft) : defLeft;
  const top = panelPos ? clamp(panelPos.y, y, y + height - ph, defTop) : defTop;
  w.setResizable(true);
  w.setBounds({ x: Math.round(left), y: Math.round(top), width: pw, height: ph });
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
      $isOverlay = ($title -eq "VeyraLoL · Panel") -or ($title -eq "VeyraLoL · Marcador") -or ($title -eq "VeyraLoL · HUD")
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
          lolPhysicalRect = { x: parts[0], y: parts[1], width: parts[2] - parts[0], height: parts[3] - parts[1] };
          writeAugScanRect();
          try {
            lolRect = screen.screenToDipRect(null, lolPhysicalRect);
            if (mode === 'compact' && alive(compactWin)) placeCompact(compactWin);
            if (alive(hudWin) && hudWin.isVisible()) syncHudOverlay();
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
        writeAugScanRect();
        if (!next) {
          setMode('hidden');
          if (!augPreview) hideAugOverlay();
          if (!hudPreview) hideHudOverlay();
        } else if (mode !== 'panel') {
          setMode('auto');
          syncHudOverlay();
        } else {
          syncHudOverlay();
        }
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
    augmentOverlay: body?.augmentOverlay !== false,
    showSkillGlow: body?.showSkillGlow !== false,
    showMinimapTimers: body?.showMinimapTimers !== false,
    showCsGold: body?.showCsGold !== false,
    showBackAdvice: body?.showBackAdvice !== false,
    showJunglePath: body?.showJunglePath !== false,
    hotkey: HOTKEYS.includes(body?.hotkey) ? body.hotkey : config.hotkey,
    autoShow: body?.autoShow !== false,
    corner: CORNERS.includes(body?.corner) ? body.corner : config.corner,
    opacity: clamp(body?.opacity, 0.4, 1, config.opacity),
    scale: clamp(body?.scale, 0.8, 1.4, config.scale),
  };
  const rebind = next.hotkey !== config.hotkey || next.enabled !== config.enabled || (next.enabled && !shortcutOk);
  if (next.corner !== config.corner) compactPos = null;
  config = next;
  writeAugScanRect();
  if (!config.augmentOverlay && !augPreview) stopAugWatcher();
  if (rebind) registerHotkey();
  if (!config.enabled) {
    setMode('hidden');
    hideHudOverlay();
    if (alive(compactWin)) compactWin.destroy();
    if (alive(panelWin)) panelWin.destroy();
    if (alive(hudWin)) hudWin.destroy();
  } else if (mode === 'panel') {
    setMode('panel');
    syncHudOverlay();
  } else {
    setMode('auto');
    syncHudOverlay();
  }
}

const desktopState = () => ({
  version: app.getVersion(),
  maximized: Boolean(alive(win) && win.isMaximized()),
  overlay: { mode },
  augments: detectedAugments,
  hudPreview,
  updates: { ...updateState, autoCheck: updateAutoCheck },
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
  } else if (pathname === '/desktop/updates/dismiss') {
    if (typeof body?.version === 'string') updateState = { ...updateState, dismissedVersion: body.version };
  } else if (pathname === '/desktop/updates/config') {
    updateAutoCheck = body?.autoCheck !== false;
    updateState = { ...updateState, autoCheck: updateAutoCheck };
    scheduleUpdateChecks();
  } else if (pathname === '/desktop/updates/install') {
    installDownloadedUpdate();
  } else if (pathname === '/desktop/hud/preview') {
    hudPreview = Boolean(body?.on);
    if (hudPreview) {
      const b = overlayBounds();
      const w = getHudWin();
      w.setResizable(true);
      w.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
      w.setResizable(false);
      w.setIgnoreMouseEvents(true);
      w.setAlwaysOnTop(true, 'screen-saver');
      route(w, '#/overlay/hud');
      if (!w.isVisible()) w.showInactive();
    } else {
      syncHudOverlay();
    }
  } else if (pathname === '/desktop/augments/preview') {
    augPreview = Boolean(body?.on);
    if (augPreview) {
      showAugOverlay({
        championName: 'Vladimir',
        championId: 'Vladimir',
        avgCy: 0.41,
        cards: [
          { slot: 0, cx: 0.25, cy: 0.41, id: 1088, name: 'Revolución definitiva', nameEn: 'Ultimate Revolution', tier: 2, tierLabel: 'A', score: 86, lowSample: false, bestPick: false },
          { slot: 1, cx: 0.50, cy: 0.41, id: 3132, name: 'Mano del Barón', nameEn: 'Hand of Baron', tier: 1, tierLabel: 'S', score: 97, lowSample: false, bestPick: true },
          { slot: 2, cx: 0.75, cy: 0.41, id: 1001, name: 'Destreza', nameEn: 'Deft', tier: 4, tierLabel: 'C', score: 54, lowSample: false, bestPick: false },
        ],
      });
    } else {
      hideAugOverlay();
    }
  } else if (pathname === '/desktop/tray/config') {
    closeToTray = body?.closeToTray !== false;
  } else if (pathname === '/desktop/window/minimize') {
    if (alive(win)) win.minimize();
  } else if (pathname === '/desktop/window/maximize') {
    if (alive(win)) {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    }
  } else if (pathname === '/desktop/window/close') {
    if (alive(win)) win.close();
  } else if (pathname === '/desktop/quit') {
    isQuitting = true;
    setImmediate(() => app.quit());
  } else if (pathname === '/desktop/overlay/mode' && ['hidden', 'compact', 'panel', 'auto'].includes(body?.mode)) setMode(body.mode);
  else if (pathname === '/desktop/overlay/move-compact') setCompactMove(body?.on);
  else if (pathname === '/desktop/overlay/reset-pos') {
    panelPos = null;
    panelSize = null;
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

  app.whenReady().then(() => {
    const userDir = app.getPath('userData');
    const verFile = path.join(userDir, 'last-version.txt');
    const curVer = app.getVersion();
    const backupFile = path.join(userDir, 'app-state.json');
    const bridge = createBridge({ root: userDir });
    activeBridge = bridge;
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
    const staticCache = new Map();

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
        if (url.pathname === '/desktop/updates/check') {
          await checkForUpdates({ manual: body?.manual !== false });
          return json(200, desktopState());
        }
        if (url.pathname === '/desktop/updates/download') {
          void downloadUpdateAsset();
          return json(200, desktopState());
        }
        if (url.pathname.startsWith('/desktop/')) {
          const out = desktopRequest(url.pathname, body);
          return out ? json(200, out) : json(404, { error: 'Ruta desconocida.' });
        }
        const out = await bridge.request({ method: request.method, pathname: url.pathname, searchParams: url.searchParams, body });
        return json(out.status, out.body);
      }
      let file = staticCache.get(url.pathname);
      if (!file) {
        const candidate = path.normalize(path.join(dist, decodeURIComponent(url.pathname)));
        const exists = candidate.startsWith(dist) && fs.existsSync(candidate) && !fs.statSync(candidate).isDirectory();
        if (!exists) {
          if (url.pathname.startsWith('/assets/')) return new Response('Not found', { status: 404 });
          file = path.join(dist, 'index.html');
        } else {
          file = candidate;
        }
        staticCache.set(url.pathname, file);
      }
      const res = await net.fetch(pathToFileURL(file).toString());
      if (file.endsWith('index.html')) {
        const headers = new Headers(res.headers);
        headers.set('cache-control', 'no-store');
        return new Response(res.body, { status: res.status, headers });
      }
      return res;
    });

    app.on('will-quit', () => {
      stopWinWatcher();
      stopAugWatcher();
      if (updateTimer) {
        clearInterval(updateTimer);
        updateTimer = null;
      }
    });

    // Prioridad máxima: abrir la ventana principal de inmediato sin bloquear con PowerShell ni clearCache.
    app.setAppUserModelId('com.alesimm.veyralol');
    createWindow();

    // Tareas de fondo diferidas tras pintar el primer frame.
    setTimeout(() => {
      try {
        const prevVer = fs.existsSync(verFile) ? fs.readFileSync(verFile, 'utf8').trim() : '';
        if (prevVer !== curVer) {
          void session.defaultSession.clearCache().catch(() => {});
          fs.mkdirSync(userDir, { recursive: true });
          fs.writeFileSync(verFile, curVer, 'utf8');
        }
      } catch {
        /* continúa sin bloquear */
      }
      createTray();
      registerHotkey();
      scheduleUpdateChecks();
    }, 350);

    setInterval(async () => {
      const state = (await bridge.request({ pathname: '/bridge/state' })).body;
      const now = Boolean(state.live) && !state.demo;
      const nowCs = Boolean(state.champSelect) && !now;
      if (nowCs !== inChampSelect) {
        inChampSelect = nowCs;
        updateTrayMenu();
      }
      const gm = String(state.live?.gameMode ?? '').toUpperCase();
      const qn = String(state.lcu?.queueName ?? '').toUpperCase();
      isAugmentMode = Boolean(now && (gm === 'KIWI' || gm === 'CHERRY' || gm === 'ARAM' || qn.includes('CAOS') || qn.includes('ARENA') || qn.includes('ARAM')));

      if (now && isAugmentMode && config.augmentOverlay) {
        const mePlayer = state.live.players.find((p) => state.live.me && p.riotId === state.live.me) ?? state.live.players[0];
        if (mePlayer && (!liveAugChamp || liveAugChamp.raw !== `${mePlayer.championName}:${mePlayer.rawChampion}`)) {
          const rawKey = `${mePlayer.championName}:${mePlayer.rawChampion}`;
          liveAugChamp = { raw: rawKey, champion: { id: null, name: mePlayer.championName || '' }, augments: [] };
          void activeBridge
            .getAugmentsForChampion({ championName: mePlayer.championName, rawChampion: mePlayer.rawChampion })
            .then((res) => {
              if (res && liveAugChamp?.raw === rawKey) {
                liveAugChamp = { raw: rawKey, champion: res.champion, augments: res.augments };
                writeAugScanRect();
              }
            })
            .catch(() => {});
        }
        ensureAugWatcher();
        writeAugScanRect();
      } else {
        liveAugChamp = null;
        stopAugWatcher();
      }

      if (now === inGame) return;
      inGame = now;
      updateTrayMenu();
      if (!inGame) {
        lolRect = null;
        lolPhysicalRect = null;
        setMode('hidden');
        if (!hudPreview) hideHudOverlay();
      } else if (mode !== 'panel') {
        setMode('auto');
        syncHudOverlay();
      } else {
        syncHudOverlay();
      }
    }, 1500);

    setTimeout(() => {
      cleanupOldPortableExes(getCurrentPortableExe());
      if (updateAutoCheck) void checkForUpdates({ manual: false });
    }, 5000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
