import { defaultAutoImport } from '../core/autoImport';
import { diagnosticsText } from '../core/errorLog';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  clearAllCaches,
  fetchBackendCacheStats,
  getClientCacheStats,
  PHASE_LABEL,
  setDemo,
  useBridgeValue,
  type BackendCacheStats,
  type ClientCacheStats,
} from '../bridge/client';
import {
  ACCENTS,
  DEFAULT_UI_SCALE,
  GAME_MODES,
  LEGAL_API_SHORT,
  OVERLAY_CORNERS,
  OVERLAY_HOTKEYS,
  REGIONS,
  type MatchDefaults,
  type OverlayCorner,
  type OverlaySettings,
} from '../core/types';
import { useChampions } from '../data/ddragon';
import {
  checkUpdates,
  fetchDiagnostics,
  downloadUpdate,
  installUpdate,
  openExternalUrl,
  previewAugmentOverlay,
  previewHudOverlay,
  pushUpdateConfig,
  quitApp,
  setAutostart,
  setHudMove,
  setOverlayMode,
  useDesktop,
} from '../desktop';
import { exportData, importData, loadDemoPlayers, resetAll, saveSettings, useApp } from '../store/store';
import { ACCENT_COLORS } from '../theme';
import { askConfirm, Btn, cx, Field, navigate, Segmented, Switch } from '../ui/kit';
import { LEGAL_LJJ } from './Misc';

const SECTIONS = [
  { id: 'general', label: 'General', text: 'Región, inicio y partidas' },
  { id: 'overlay', label: 'Overlay y HUD', text: 'Elementos, posición e importación' },
  { id: 'apariencia', label: 'Apariencia', text: 'Color, escala y lectura' },
  { id: 'sistema', label: 'Sistema y Datos', text: 'Actualizaciones, caché y copias' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

const hotkeyLabel = (accelerator: string) =>
  accelerator.replace('Control', 'Ctrl').replace(/\+/g, ' + ').replace('Space', 'Espacio');

const CORNER_LABEL: Record<OverlayCorner, string> = {
  'top-left': 'Arriba izquierda',
  'top-center': 'Arriba centro',
  'top-right': 'Arriba derecha',
  'bottom-left': 'Abajo izquierda',
  'bottom-right': 'Abajo derecha',
};

function resolveSection(raw?: string): SectionId {
  if (raw === 'partidas') return 'general';
  if (raw === 'conexion' || raw === 'actualizaciones' || raw === 'datos') return 'sistema';
  return SECTIONS.some((s) => s.id === raw) ? (raw as SectionId) : 'general';
}

function Group({
  title,
  hint,
  actions,
  children,
}: {
  title: string;
  hint?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="set-group">
      <header className="set-group-head">
        <div>
          <h2>{title}</h2>
          {hint && <p className="muted">{hint}</p>}
        </div>
        {actions && <div className="row gap-s wrap">{actions}</div>}
      </header>
      <div className="set-card">{children}</div>
    </section>
  );
}

// ───────── 1. General ─────────

function General() {
  const { settings } = useApp();
  const available = useBridgeValue((b) => b !== null);
  const lolOnline = useBridgeValue((b) => Boolean(b?.lcu.connected));
  const lolName = useBridgeValue((b) => b?.lcu.me || PHASE_LABEL[b?.lcu.phase ?? ''] || 'Conectado');
  const desktop = useDesktop();
  const { data: champs, error: champsErr } = useChampions();
  const setMatch = (change: Partial<MatchDefaults>) => saveSettings({ match: { ...settings.match, ...change } });

  const lolValue = lolOnline
    ? lolName
    : available
      ? 'En espera'
      : 'Solo escritorio';

  return (
    <>
      <div className="set-status-bar">
        <div className={cx('set-status-pill', lolOnline && 'ok')}>
          <span className="set-status-label">
            <i aria-hidden="true" />
            Cliente de LoL
          </span>
          <strong>{lolValue}</strong>
        </div>
        <div className={cx('set-status-pill', champs && 'ok')}>
          <span className="set-status-label">
            <i aria-hidden="true" />
            Datos del juego
          </span>
          <strong>{champs ? `Parche ${champs.version}` : champsErr ? 'Sin conexión' : 'Cargando…'}</strong>
        </div>
        <div className="set-status-pill ok">
          <span className="set-status-label">
            <i aria-hidden="true" />
            Versión
          </span>
          <strong>{desktop ? `v${desktop.version}` : '—'}</strong>
        </div>
      </div>

      <Group title="Preferencias principales" hint="Servidor, idioma de los datos y comportamiento al entrar en partida.">
        <div className="form-grid">
          <Field label="Región predeterminada">
            <select value={settings.region} onChange={(e) => saveSettings({ region: e.target.value })}>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Idioma de datos" hint="Se aplica al reiniciar la ventana.">
            <select value={settings.locale} onChange={(e) => saveSettings({ locale: e.target.value })}>
              <option value="es_MX">Español (Latinoamérica)</option>
              <option value="es_AR">Español (Argentina)</option>
              <option value="es_ES">Español (España)</option>
              <option value="en_US">Inglés</option>
              <option value="pt_BR">Portugués (Brasil)</option>
            </select>
          </Field>
        </div>
        <Field label="Nombre del grupo">
          <input
            value={settings.groupName}
            onChange={(e) => saveSettings({ groupName: e.target.value })}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <div className="set-divider" />
        <Switch
          label="Abrir «En vivo» automáticamente al entrar en selección o partida"
          hint="Cambia de vista en cuanto League of Legends inicia una sala o partida real."
          checked={settings.autoOpenLive}
          onChange={(autoOpenLive) => saveSettings({ autoOpenLive })}
        />
      </Group>

      {desktop && (
        <Group title="Segundo plano en Windows" hint="Controla cómo permanece activa la app cuando cierras la ventana.">
          <Switch
            label="Minimizar a la bandeja al cerrar (X)"
            hint="Sigue detectando partidas junto al reloj; un clic en el icono vuelve a abrirla."
            checked={settings.closeToTray !== false}
            onChange={(closeToTray) => saveSettings({ closeToTray })}
          />
          <Switch
            label="Iniciar con Windows en segundo plano"
            hint="Arranca silenciosamente en la bandeja del sistema."
            checked={Boolean(desktop.autostart)}
            onChange={(on) => void setAutostart(on)}
          />
          <div className="row end">
            <Btn small kind="ghost" onClick={() => void quitApp()}>
              Cerrar VeyraLoL por completo
            </Btn>
          </div>
        </Group>
      )}

      <Group title="Valores por defecto · Arena Amigos" hint="Configuración inicial al crear partidas personalizadas o torneos.">
        <div className="form-grid">
          <Field label="Modalidad" group>
            <Segmented
              value={settings.match.teamSize}
              onChange={(teamSize) => setMatch({ teamSize })}
              options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}v${n}` }))}
            />
          </Field>
          <Field label="Modo de juego">
            <select value={settings.match.gameMode} onChange={(e) => setMatch({ gameMode: e.target.value })}>
              {GAME_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reparto de equipos" group>
            <Segmented
              value={settings.match.balance}
              onChange={(balance) => setMatch({ balance })}
              options={[
                { value: 'balanced', label: 'Equilibrado' },
                { value: 'random', label: 'Al azar' },
              ]}
            />
          </Field>
          <Field label="Asignación de roles" group>
            <Segmented
              value={settings.match.roleMode}
              onChange={(roleMode) => setMatch({ roleMode })}
              options={[
                { value: 'preference', label: 'Preferencias' },
                { value: 'random', label: 'Al azar' },
                { value: 'none', label: 'Libre' },
              ]}
            />
          </Field>
        </div>
      </Group>
    </>
  );
}

// ───────── 2. Overlay y HUD ─────────

type HudToggle = 'map' | 'skill' | 'buy' | 'tips' | 'jungle' | 'board' | 'sound';

/** Maqueta de la pantalla de juego: enseña qué se dibuja y dónde, y permite activarlo desde ahí. */
function HudMock({ on, left, toggle }: { on: Record<HudToggle, boolean>; left: boolean; toggle: (id: HudToggle) => void }) {
  const spot = (id: HudToggle, label: string, children: ReactNode) => (
    <button type="button" className={cx('hm-spot', id, on[id] && 'on')} aria-pressed={on[id]} onClick={() => toggle(id)} title={`${on[id] ? 'Ocultar' : 'Mostrar'}: ${label}`}>
      {children}
    </button>
  );
  return (
    <div className={cx('hud-mock', left && 'flip')}>
      {spot('skill', 'Habilidad que toca subir', <>{['Q', 'W', 'E', 'R'].map((k) => <i key={k}>{k}</i>)}</>)}
      {spot('buy', 'Próxima compra, CS y oro', <><b /><span /></>)}
      {spot('tips', 'Cuándo volver a base', <span />)}
      {spot('map', 'Tiempos del minimapa', <><em>5:49</em><em>2:49</em></>)}
    </div>
  );
}

function Overlay() {
  const { settings } = useApp();
  const auto = settings.autoImport ?? defaultAutoImport();
  const desktop = useDesktop();
  const demo = useBridgeValue((b) => Boolean(b?.demo));
  const o = settings.overlay;
  const set = (change: Partial<OverlaySettings>) => saveSettings({ overlay: { ...o, ...change, opacity: 1 } });
  const off = !desktop || !o.enabled;
  const lolHud = desktop?.lolHud;
  const measured = Boolean(lolHud?.detected?.skills && lolHud.detected.minimap);

  const moved =
    Object.keys(o.hudPos ?? {}).length > 0 || Boolean(o.skillOffsetX || o.skillOffsetY || o.minimapOffsetX || o.minimapOffsetY);
  const resetPositions = () => set({ hudPos: {}, minimapOffsetX: 0, minimapOffsetY: 0, skillOffsetX: 0, skillOffsetY: 0 });

  const on: Record<HudToggle, boolean> = {
    map: o.showMinimapTimers !== false && o.showTimers !== false,
    skill: o.showSkillGlow !== false,
    buy: o.showCsGold !== false,
    tips: o.showBackAdvice !== false,
    jungle: o.showJunglePath !== false,
    board: o.showBoardGold !== false,
    sound: o.objectiveSound === true,
  };
  const toggle = (id: HudToggle) => {
    const v = !on[id];
    if (id === 'map') set({ showTimers: v, showMinimapTimers: v });
    else if (id === 'skill') set({ showSkillGlow: v, showSkillHint: v });
    else if (id === 'buy') set({ showCsGold: v });
    else if (id === 'tips') set({ showBackAdvice: v });
    else if (id === 'jungle') set({ showJunglePath: v });
    else if (id === 'board') set({ showBoardGold: v });
    else set({ objectiveSound: v });
  };
  const HUD_ROWS: [HudToggle, string, string][] = [
    ['map', 'Tiempos en el minimapa', 'Dragón, Larvas, Heraldo, Barón, inhibidores y curas de ARAM'],
    ['skill', 'Habilidad que toca subir', 'Marca Q, W, E o R solo mientras tengas un punto sin gastar'],
    ['buy', 'Próxima compra, CS y oro', 'Se adapta a tu inventario, al minuto y a los rivales'],
    ['tips', 'Cuándo volver a base', 'Aparece solo cuando te compensa'],
    ['board', 'Diferencia de oro al pulsar Tab', 'Valor de los objetos de cada línea y de los equipos, sobre el marcador de LoL'],
    ['jungle', 'Ruta de jungla', 'Primeros campamentos, hasta el minuto 3:20'],
    ['sound', 'Sonido antes de objetivos', '30 segundos antes de Dragón y del foso superior'],
  ];

  return (
    <>
      {!desktop && <div className="notice warn">El overlay funciona en la app de escritorio. Puedes dejar tus preferencias listas aquí.</div>}

      <section className={cx('ov-hero', o.enabled && 'on')}>
        <div className="ov-hero-main">
          <Switch label="Overlay en partida" hint="Con LoL en modo Sin bordes o Ventana." checked={o.enabled} onChange={(enabled) => set({ enabled })} />
          <span className="ov-hero-state">
            {!o.enabled ? 'Desactivado' : measured ? 'Anclado a tu HUD' : lolHud?.found ? 'Se ancla al entrar en partida' : 'Esperando a LoL'}
          </span>
        </div>
        <div className="ov-keys">
          <label>
            <span>Abrir panel</span>
            <select value={o.hotkey} onChange={(e) => set({ hotkey: e.target.value })} disabled={!o.enabled} aria-label="Atajo del panel">
              {OVERLAY_HOTKEYS.map((h) => (
                <option key={h} value={h}>
                  {hotkeyLabel(h)}
                </option>
              ))}
            </select>
          </label>
          <div>
            <span>Mover elementos</span>
            <kbd>Ctrl + Shift + M</kbd>
          </div>
        </div>
      </section>

      <Group title="Qué ves en partida" hint="Toca un elemento en la pantalla o usa la lista.">
        <div className="hud-config">
          <HudMock on={on} left={o.minimapSide === 'left' || Boolean(lolHud?.minimapFlip)} toggle={toggle} />
          <div className="set-list">
            {HUD_ROWS.map(([id, label, hint]) => (
              <Switch key={id} label={label} hint={hint} checked={on[id]} onChange={() => toggle(id)} />
            ))}
          </div>
        </div>
      </Group>

      <Group
        title="Posición"
        hint="Habilidades y minimapa se anclan solos. Todo lo demás puedes ponerlo donde quieras."
        actions={
          <>
            {moved && (
              <Btn small kind="ghost" onClick={resetPositions}>
                Restablecer
              </Btn>
            )}
            <Btn small onClick={() => void previewHudOverlay(!desktop?.hudPreview)} disabled={!desktop}>
              {desktop?.hudPreview ? 'Ocultar vista previa' : 'Vista previa'}
            </Btn>
            <Btn small kind="primary" onClick={() => void setHudMove(!desktop?.hudMoving)} disabled={!desktop}>
              {desktop?.hudMoving ? 'Listo' : 'Mover elementos'}
            </Btn>
          </>
        }
      >
        <details className="set-details plain">
          <summary>Ajuste fino en píxeles</summary>
          <div className="form-grid" style={{ marginTop: 12 }}>
            {(
              [
                ['skillOffsetX', 'Habilidades, horizontal'],
                ['skillOffsetY', 'Habilidades, vertical'],
                ['minimapOffsetX', 'Minimapa, horizontal'],
                ['minimapOffsetY', 'Minimapa, vertical'],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={`${label} · ${o[key] ?? 0} px`}>
                <input type="range" min={-150} max={150} step={1} value={o[key] ?? 0} onChange={(e) => set({ [key]: Number(e.target.value) })} />
              </Field>
            ))}
          </div>
        </details>
      </Group>

      <Group title="Selección de campeones" hint="Al fijar campeón se envía a LoL lo que actives. También puedes importar cada página con un clic.">
        <div className="set-list three">
          {(
            [
              ['runes', 'Runas'],
              ['items', 'Objetos'],
              ['spells', 'Hechizos'],
            ] as const
          ).map(([key, label]) => (
            <Switch key={key} label={label} checked={auto[key]} onChange={(v) => saveSettings({ autoImport: { ...auto, [key]: v } })} />
          ))}
        </div>
        <Field label="Tecla de Destello" group>
          <Segmented
            value={auto.flashKey}
            onChange={(flashKey) => saveSettings({ autoImport: { ...auto, flashKey } })}
            options={[
              { value: 'D', label: 'D' },
              { value: 'F', label: 'F' },
            ]}
          />
        </Field>
      </Group>

      <Group title="Aumentos, panel y barra superior">
        <Switch
          label="Calificar aumentos en ARAM Caos y Arena"
          hint="Una nota orientativa sobre cada carta, sin porcentajes. Riot limita las estadísticas de aumentos: actívalo si te sirve."
          checked={o.augmentOverlay === true}
          onChange={(augmentOverlay) => set({ augmentOverlay })}
        />
        <Switch label="Barra superior compacta" hint="Marcador, oro y objetivos." checked={o.autoShow} onChange={(autoShow) => set({ autoShow })} disabled={!o.enabled} />
        {o.autoShow && (
          <div className="set-style-grid">
            <div className="corner-pick" role="radiogroup" aria-label="Posición de la barra superior">
              {OVERLAY_CORNERS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={o.corner === c} aria-label={CORNER_LABEL[c]} title={CORNER_LABEL[c]} className={cx(c, o.corner === c && 'on')} onClick={() => set({ corner: c })} />
              ))}
              <span>{CORNER_LABEL[o.corner]}</span>
            </div>
            <div className="set-list">
              <Switch label="Oro de cada equipo" checked={o.showGold} onChange={(showGold) => set({ showGold })} />
              <Switch label="Objetivos" checked={o.showObjectives} onChange={(showObjectives) => set({ showObjectives })} />
            </div>
          </div>
        )}
        <Field label={`Tamaño del panel y la barra · ${Math.round(o.scale * 100)} %`}>
          <input type="range" min={0.85} max={1.25} step={0.05} value={o.scale} onChange={(e) => set({ scale: Number(e.target.value) })} />
        </Field>
        <div className="set-divider" />
        <div className="row gap-s wrap center-y">
          <small className="muted">Probar sin partida:</small>
          <Btn small disabled={off} onClick={() => setDemo(true).then(() => setOverlayMode('panel'))}>
            Panel
          </Btn>
          <Btn small disabled={off} onClick={() => setDemo(true).then(() => setOverlayMode('compact'))}>
            Barra superior
          </Btn>
          <Btn small disabled={!desktop} onClick={() => void previewAugmentOverlay(!desktop?.augments)}>
            {desktop?.augments ? 'Ocultar aumentos' : 'Aumentos'}
          </Btn>
          {demo && (
            <Btn small kind="ghost" onClick={() => setOverlayMode('hidden').then(() => setDemo(false))}>
              Terminar prueba
            </Btn>
          )}
        </div>
      </Group>
    </>
  );
}

// ───────── 3. Apariencia ─────────

function Appearance() {
  const { settings } = useApp();
  const safeScale = Math.max(0.8, Math.min(1.25, settings.uiScale ?? DEFAULT_UI_SCALE));

  return (
    <>
      <Group title="Color de acento" hint="Define los botones principales, indicadores activos y detalles de marca.">
        <div className="swatches" role="radiogroup" aria-label="Color de acento">
          {ACCENTS.map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={settings.accent === a}
              className={cx('swatch', settings.accent === a && 'on')}
              onClick={() => saveSettings({ accent: a })}
            >
              <i style={{ background: ACCENT_COLORS[a].base }} />
              <span>{ACCENT_COLORS[a].label}</span>
              {a === 'amber' && <small className="swatch-def">Predeterminado</small>}
            </button>
          ))}
        </div>
      </Group>

      <Group title="Tamaño y lectura" hint="También puedes ajustar la escala al instante con Ctrl +, Ctrl −, Ctrl 0 o Ctrl + rueda.">
        <Field label={`Escala de la interfaz · ${Math.round(safeScale * 100)} %${Math.abs(safeScale - DEFAULT_UI_SCALE) < 0.01 ? ' (Predeterminada)' : ''}`}>
          <div className="row gap center-y wrap">
            <input
              type="range"
              min={0.8}
              max={1.25}
              step={0.02}
              value={safeScale}
              style={{ flex: '1 1 220px' }}
              onChange={(e) => saveSettings({ uiScale: Number(e.target.value) })}
            />
            <div className="row gap-s center-y">
              {[0.8, 0.9, 1].map((preset) => (
                <Btn
                  key={preset}
                  small
                  kind={Math.abs(safeScale - preset) < 0.01 ? 'primary' : 'default'}
                  onClick={() => saveSettings({ uiScale: preset })}
                >
                  {Math.round(preset * 100)} %
                </Btn>
              ))}
              <Btn
                small
                kind="ghost"
                disabled={Math.abs(safeScale - DEFAULT_UI_SCALE) < 0.01}
                onClick={() => saveSettings({ uiScale: DEFAULT_UI_SCALE })}
              >
                Restablecer
              </Btn>
            </div>
          </div>
        </Field>
        <div className="form-grid">
          <Field label="Tamaño de fuente" group>
            <Segmented
              value={settings.fontSize}
              onChange={(fontSize) => saveSettings({ fontSize })}
              options={[
                { value: 'sm', label: 'Pequeña' },
                { value: 'md', label: 'Normal' },
                { value: 'lg', label: 'Grande' },
              ]}
            />
          </Field>
          <Field label="Densidad" group>
            <Segmented
              value={settings.density}
              onChange={(density) => saveSettings({ density })}
              options={[
                { value: 'compact', label: 'Compacta' },
                { value: 'comfortable', label: 'Cómoda' },
              ]}
            />
          </Field>
        </div>
        <div className="set-divider" />
        <Switch
          label="Animaciones y transiciones fluidas"
          hint="Controla la pantalla de bienvenida, transiciones, confeti y giros de ruleta."
          checked={settings.motion}
          onChange={(motion) => saveSettings({ motion })}
        />
      </Group>
    </>
  );
}

// ───────── 4. Sistema y Datos ─────────

function SystemAndData() {
  const app = useApp();
  const lastError = useBridgeValue((b) => b?.diagnostics?.lastError ?? null);
  const desktop = useDesktop();
  const updates = desktop?.updates;
  const fileRef = useRef<HTMLInputElement>(null);

  const [checkingLocal, setCheckingLocal] = useState(false);
  const [downloadingLocal, setDownloadingLocal] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);

  const [diskCache, setDiskCache] = useState<BackendCacheStats | null>(null);
  const [clientCache, setClientCache] = useState<ClientCacheStats>(() => getClientCacheStats());
  const [cacheMsg, setCacheMsg] = useState<string | null>(null);
  const [errorCount, setErrorCount] = useState<number | null>(null);
  const [diagMsg, setDiagMsg] = useState<string | null>(null);
  const [dataMsg, setDataMsg] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);

  const checking = checkingLocal || updates?.status === 'checking';
  const downloading = downloadingLocal || updates?.status === 'downloading';
  const available = updates?.status === 'available' || downloading || updates?.status === 'ready';
  const autoCheck = app.settings.autoCheckUpdates !== false;

  const refreshCacheStats = () => {
    setClientCache(getClientCacheStats());
    void fetchBackendCacheStats().then((st) => st && setDiskCache(st));
  };

  useEffect(() => {
    refreshCacheStats();
    void fetchDiagnostics().then((d) => setErrorCount(d?.errorCount ?? null));
  }, []);

  const copyDiagnostics = async () => {
    const d = await fetchDiagnostics();
    try {
      if (!d) throw new Error();
      const view = { width: Math.round(screen.width * devicePixelRatio), height: Math.round(screen.height * devicePixelRatio), scale: devicePixelRatio, userAgent: navigator.userAgent };
      await navigator.clipboard.writeText(diagnosticsText(d, view));
      setErrorCount(d.errorCount);
      setDiagMsg('Copiado. Pégalo donde quieras pedir ayuda.');
    } catch {
      setDiagMsg('No se pudo copiar el diagnóstico.');
    }
  };

  const runCheck = async () => {
    setCheckingLocal(true);
    setUpdateMsg(null);
    const t0 = Date.now();
    try {
      await checkUpdates(true);
      const elapsed = Date.now() - t0;
      if (elapsed < 450) await new Promise((r) => setTimeout(r, 450 - elapsed));
    } catch {
      setUpdateMsg('No se pudo conectar con el comprobador de actualizaciones.');
    } finally {
      setCheckingLocal(false);
    }
  };

  const runDownload = async () => {
    setDownloadingLocal(true);
    setUpdateMsg(null);
    try {
      await downloadUpdate();
    } finally {
      setTimeout(() => setDownloadingLocal(false), 800);
    }
  };

  const handleClearCache = async () => {
    const res = await clearAllCaches();
    refreshCacheStats();
    setCacheMsg(`Caché limpiada: ${res.removedDisk} en disco y ${res.removedMem} en memoria.`);
    window.setTimeout(() => setCacheMsg(null), 4000);
  };

  const downloadBackup = () => {
    const blob = new Blob([exportData()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veyralol-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const statusLabel = !desktop
    ? 'Solo escritorio'
    : checking
      ? 'Comprobando…'
      : updates?.status === 'available'
        ? `Disponible v${updates.latestVersion}`
        : updates?.status === 'downloading'
          ? `Descargando (${updates.downloadProgress}%)`
          : updates?.status === 'ready'
            ? `Lista v${updates.latestVersion}`
            : updates?.status === 'error'
              ? 'Error'
              : 'Actualizada';

  return (
    <>
      <Group
        title="Actualizaciones"
        hint={`${desktop ? `Instalada v${desktop.version} · ` : ''}${statusLabel}${updates?.checkedAt ? ` · Revisada ${new Date(updates.checkedAt).toLocaleTimeString('es')}` : ''}`}
      >
        <Switch
          label="Buscar actualizaciones automáticamente"
          hint="Consulta GitHub Releases al abrir y cada 30 minutos."
          checked={autoCheck}
          disabled={!desktop}
          onChange={(on) => {
            saveSettings({ autoCheckUpdates: on });
            void pushUpdateConfig(on);
          }}
        />
        <div className="row gap-s wrap center-y">
          <Btn kind="primary" disabled={!desktop || checking || downloading} onClick={() => void runCheck()}>
            {checking && <span className="btn-spin" aria-hidden="true" />}
            {checking ? 'Comprobando…' : 'Comprobar ahora'}
          </Btn>
          {updates?.releaseUrl && (
            <Btn kind="ghost" onClick={() => updates.releaseUrl && void openExternalUrl(updates.releaseUrl)}>
              Releases en GitHub ↗
            </Btn>
          )}
        </div>
        {updateMsg && <div className="notice warn">{updateMsg}</div>}
        {updates?.error && <div className="notice warn">{updates.error}</div>}
        {!available && !checking && updates?.message && !updates.error && <div className="notice ok">{updates.message}</div>}
        {available && updates && (
          <div className="set-update-box">
            <strong>Nueva versión v{updates.latestVersion}</strong>
            {downloading && (
              <div className="update-progress">
                <div className="update-progress-track">
                  <i style={{ width: `${updates.downloadProgress}%` }} />
                </div>
                <small>{updates.downloadProgress}%</small>
              </div>
            )}
            <div className="row gap-s wrap center-y">
              {updates.status === 'ready' ? (
                <Btn small kind="primary" onClick={() => void installUpdate()}>
                  Reiniciar y actualizar ahora
                </Btn>
              ) : downloading ? (
                <Btn small disabled>
                  Descargando…
                </Btn>
              ) : (
                <Btn small kind="primary" onClick={() => void runDownload()}>
                  Descargar e instalar v{updates.latestVersion}
                </Btn>
              )}
              {updates.assetSize > 0 && (
                <small className="muted">{(updates.assetSize / (1024 * 1024)).toFixed(1)} MB</small>
              )}
            </div>
          </div>
        )}
      </Group>

      <Group title="Datos en caché" hint="Builds y perfiles ya consultados, para que abran al instante.">
        <div className="set-status-bar">
          <div className="set-status-pill">
            <span className="set-status-label">En disco</span>
            <strong>
              {diskCache ? `${diskCache.diskFiles} archivos · ${(diskCache.diskBytes / 1024).toFixed(1)} KB` : '—'}
            </strong>
          </div>
          <div className="set-status-pill">
            <span className="set-status-label">En memoria</span>
            <strong>{clientCache.total} entradas</strong>
          </div>
        </div>
        {lastError && (
          <div className="notice warn">{lastError}</div>
        )}
        <div className="row gap-s wrap center-y">
          <Btn small onClick={refreshCacheStats}>
            Recalcular
          </Btn>
          <Btn small kind="ghost" onClick={() => void handleClearCache()}>
            Limpiar caché
          </Btn>
          {cacheMsg && <small className="muted">{cacheMsg}</small>}
        </div>
      </Group>

      <Group
        title="Copia de seguridad y datos"
        hint={`${app.players.length} jugadores · ${app.games.length} partidas · ${app.tournaments.length} torneos guardados localmente. El respaldo incluye además tu historial, tus PL, tus objetivos y tus notas.`}
      >
        <div className="row gap-s wrap">
          <Btn kind="primary" onClick={downloadBackup}>
            Exportar respaldo (.json)
          </Btn>
          <Btn onClick={() => fileRef.current?.click()}>Importar respaldo…</Btn>
          <Btn kind="ghost" onClick={loadDemoPlayers}>
            Cargar 10 jugadores de ejemplo
          </Btn>
          <Btn
            kind="danger"
            onClick={() =>
              void askConfirm('Se borrarán todos los jugadores, partidas y torneos de este equipo. ¿Continuar?', {
                title: 'Borrar datos locales',
                confirmLabel: 'Borrar todo',
              }).then((ok) => ok && resetAll())
            }
          >
            Borrar datos locales
          </Btn>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (
                !(await askConfirm('Importar un respaldo reemplazará los datos de tu grupo y los ajustes. Tu historial de partidas se une con el del respaldo. ¿Continuar?', {
                  title: 'Importar respaldo',
                  confirmLabel: 'Importar',
                }))
              ) {
                return;
              }
              try {
                importData(await file.text());
                setDataMsg({ text: 'Respaldo restaurado correctamente.', tone: 'ok' });
              } catch (err) {
                setDataMsg({ text: (err as Error).message || 'No se pudo leer el archivo.', tone: 'warn' });
              }
            }}
          />
        </div>
        {dataMsg && <div className={`notice ${dataMsg.tone}`}>{dataMsg.text}</div>}
      </Group>

      <Group
        title="Diagnóstico"
        hint={
          errorCount === null
            ? 'Disponible en la app de escritorio.'
            : `${errorCount ? `${errorCount} ${errorCount === 1 ? 'error guardado' : 'errores guardados'} en este equipo.` : 'Sin errores guardados.'} El informe no incluye tu Riot ID ni tu usuario de Windows, y solo se envía si tú lo pegas.`
        }
      >
        <div className="row gap-s wrap center-y">
          <Btn small disabled={errorCount === null} onClick={() => void copyDiagnostics()}>
            Copiar diagnóstico
          </Btn>
          <Btn
            small
            kind="ghost"
            disabled={!errorCount}
            onClick={() =>
              void fetchDiagnostics(true).then((d) => {
                setErrorCount(d?.errorCount ?? null);
                setDiagMsg('Registro vaciado.');
              })
            }
          >
            Vaciar registro
          </Btn>
          {diagMsg && <small className="muted" role="status">{diagMsg}</small>}
        </div>
      </Group>

      <p className="set-legal-foot">
        {LEGAL_LJJ} {LEGAL_API_SHORT}
      </p>
    </>
  );
}

const VIEW: Record<SectionId, () => ReactNode> = {
  general: General,
  overlay: Overlay,
  apariencia: Appearance,
  sistema: SystemAndData,
};

export function SettingsPage({ section }: { section?: string }) {
  const current = resolveSection(section);
  const Section = VIEW[current];
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Ajustes</h1>
          <p className="muted">Todos los cambios se guardan al momento en este equipo.</p>
        </div>
      </header>
      <div className="set-layout">
        <nav className="set-nav" aria-label="Secciones de ajustes">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={cx(current === s.id && 'on')}
              aria-current={current === s.id ? 'page' : undefined}
              onClick={() => navigate(`ajustes/${s.id}`)}
            >
              <strong>{s.label}</strong>
              <small>{s.text}</small>
            </button>
          ))}
        </nav>
        <div className="set-body" key={current}>
          <Section />
        </div>
      </div>
    </>
  );
}
