import { defaultAutoImport } from '../core/autoImport';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  clearAllCaches,
  fetchBackendCacheStats,
  getClientCacheStats,
  PHASE_LABEL,
  setDemo,
  useBridge,
  type BackendCacheStats,
  type ClientCacheStats,
} from '../bridge/client';
import {
  ACCENTS,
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
  { id: 'overlay', label: 'Overlay y HUD', text: 'Marcador, aumentos y calibración' },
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
  const bridge = useBridge();
  const desktop = useDesktop();
  const { data: champs, error: champsErr } = useChampions();
  const setMatch = (change: Partial<MatchDefaults>) => saveSettings({ match: { ...settings.match, ...change } });

  const lolOnline = Boolean(bridge?.lcu.connected);
  const lolValue = lolOnline
    ? bridge?.lcu.me || PHASE_LABEL[bridge?.lcu.phase ?? ''] || 'Conectado'
    : bridge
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
          <strong>v{desktop?.version ?? '1.3.0'}</strong>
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

function Overlay() {
  const auto = useApp().settings.autoImport ?? defaultAutoImport();
  const { settings } = useApp();
  const desktop = useDesktop();
  const bridge = useBridge();
  const o = settings.overlay;
  const set = (change: Partial<OverlaySettings>) => saveSettings({ overlay: { ...o, ...change, opacity: 1 } });
  const off = !desktop || !o.enabled;
  const lolHud = desktop?.lolHud;

  const hasCalibration =
    (o.minimapSide ?? 'right') !== 'right' ||
    (o.skillOffsetX ?? 0) !== 0 ||
    (o.skillOffsetY ?? 0) !== 0 ||
    (o.minimapOffsetX ?? 0) !== 0 ||
    (o.minimapOffsetY ?? 0) !== 0 ||
    Boolean(o.riftStripPos);

  const timersOn = o.showMinimapTimers !== false && o.showTimers !== false;
  const skillsOn = o.showSkillGlow !== false;

  return (
    <>
      {!desktop && (
        <div className="notice warn">
          El overlay funciona en la app de escritorio. Puedes dejar tus preferencias listas aquí.
        </div>
      )}

      {desktop && (
        <div className="set-status-bar">
          <div className={cx('set-status-pill', o.enabled && 'ok')}>
            <span className="set-status-label">
              <i aria-hidden="true" />
              Overlay
            </span>
            <strong>{o.enabled ? 'Activado · Opacidad 100 %' : 'Desactivado'}</strong>
          </div>
          <div className={cx('set-status-pill', lolHud?.found && 'ok')}>
            <span className="set-status-label">
              <i aria-hidden="true" />
              HUD de LoL detectado
            </span>
            <strong>
              {lolHud?.found
                ? `Escala ${Math.round(lolHud.globalScale * 100)}% · Mapa ${Math.round(lolHud.minimapScale * 100)}%`
                : 'Valores estándar'}
            </strong>
          </div>
          <div className={cx('set-status-pill', lolHud?.found && 'ok')}>
            <span className="set-status-label">
              <i aria-hidden="true" />
              Minimapa
            </span>
            <strong>{lolHud?.minimapFlip || o.minimapSide === 'left' ? 'Izquierda' : 'Derecha'}</strong>
          </div>
        </div>
      )}

      <Group title="Al fijar campeón" hint="Se envía al cliente de LoL en cuanto confirmas tu pick. Desactivado hasta que lo actives.">
        <div className="set-switches-grid">
          {(
            [
              ['runes', 'Importar runas'],
              ['items', 'Importar objetos'],
              ['spells', 'Importar hechizos'],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="set-switch-cell">
              <Switch label={label} checked={auto[key]} onChange={(v) => saveSettings({ autoImport: { ...auto, [key]: v } })} />
            </div>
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

      <Group title="Control en partida" hint="Requiere League of Legends en modo ventana Sin bordes. Siempre con opacidad 100 %.">
        <Switch
          label="Activar overlay sobre League of Legends"
          hint="Ventana nativa siempre visible encima del juego, sin inyección ni lectura de memoria."
          checked={o.enabled}
          onChange={(enabled) => set({ enabled })}
        />
        <Field
          label="Atajo para abrir y cerrar el panel 5v5"
          hint={
            desktop?.win32Hook
              ? 'Respaldo nativo Win32 activo dentro del juego.'
              : 'Disponible con League of Legends en primer plano.'
          }
        >
          <select
            value={o.hotkey}
            onChange={(e) => set({ hotkey: e.target.value })}
            disabled={!o.enabled}
          >
            {OVERLAY_HOTKEYS.map((h) => (
              <option key={h} value={h}>
                {hotkeyLabel(h)}
              </option>
            ))}
          </select>
        </Field>
        <Switch
          label="Calificar aumentos S–D en pantalla (ARAM Caos y Arena)"
          hint="Detecta las 3 cartas al instante y dibuja su nivel sobre cada opción."
          checked={o.augmentOverlay !== false}
          onChange={(augmentOverlay) => set({ augmentOverlay })}
        />
        <Switch
          label="Mostrar barra superior compacta en partida (opcional)"
          hint="Desactivada por defecto. Solo muestra marcador, oro y objetivos (los timers van en el minimapa)."
          checked={o.autoShow}
          onChange={(autoShow) => set({ autoShow })}
          disabled={!o.enabled}
        />
        <div className="set-divider" />
        <div className="row gap-s wrap center-y">
          <small className="muted" style={{ marginRight: 4, fontWeight: 600 }}>
            Probar ahora:
          </small>
          <Btn small kind="primary" disabled={off} onClick={() => setDemo(true).then(() => setOverlayMode('panel'))}>
            Panel 5v5
          </Btn>
          <Btn small disabled={!desktop} onClick={() => void previewHudOverlay(!desktop?.hudPreview)}>
            {desktop?.hudPreview ? 'Ocultar HUD' : 'HUD (QWER y minimapa)'}
          </Btn>
          <Btn small kind={desktop?.hudMoving ? 'primary' : 'default'} disabled={!desktop} onClick={() => void setHudMove(!desktop?.hudMoving)}>
            {desktop?.hudMoving ? 'Guardar posiciones' : 'Editar posiciones HUD'}
          </Btn>
          {hasCalibration && (
            <Btn
              small
              kind="ghost"
              onClick={() =>
                set({
                  riftStripPos: null,
                  minimapOffsetX: 0,
                  minimapOffsetY: 0,
                  skillOffsetX: 0,
                  skillOffsetY: 0,
                })
              }
            >
              Restablecer posiciones
            </Btn>
          )}
          <Btn small kind="ghost" disabled={!desktop} onClick={() => void previewAugmentOverlay(!desktop?.augments)}>
            {desktop?.augments ? 'Ocultar aumentos' : 'Aumentos'}
          </Btn>
          <Btn small kind="ghost" disabled={off} onClick={() => setDemo(true).then(() => setOverlayMode('compact'))}>
            Barra superior
          </Btn>
          <Btn small kind="ghost" disabled={!desktop} onClick={() => setOverlayMode('hidden').then(() => setDemo(false))}>
            Ocultar{bridge?.demo ? ' demo' : ''}
          </Btn>
        </div>
      </Group>

      <Group title="Indicadores sobre el juego" hint="Los temporizadores se dibujan directamente sobre el minimapa y el aviso Q/W/E/R desaparece al subir la habilidad.">
        <div className="set-switches-grid">
          <div className="set-switch-cell">
            <Switch
              label="Timers sobre el minimapa"
              checked={timersOn}
              onChange={(v) => set({ showTimers: v, showMinimapTimers: v })}
            />
          </div>
          <div className="set-switch-cell">
            <Switch
              label="Aviso de habilidad (Q/W/E/R)"
              checked={skillsOn}
              onChange={(v) => set({ showSkillGlow: v, showSkillHint: v })}
            />
          </div>
          <div className="set-switch-cell">
            <Switch
              label="CS/min y oro (Grieta)"
              checked={o.showCsGold !== false}
              onChange={(showCsGold) => set({ showCsGold })}
            />
          </div>
          <div className="set-switch-cell">
            <Switch
              label="Aviso de compra (Grieta)"
              checked={o.showBackAdvice !== false}
              onChange={(showBackAdvice) => set({ showBackAdvice })}
            />
          </div>
          <div className="set-switch-cell">
            <Switch
              label="Ruta de jungla"
              checked={o.showJunglePath !== false}
              onChange={(showJunglePath) => set({ showJunglePath })}
            />
          </div>
          <div className="set-switch-cell">
            <Switch label="Sonido 30 s antes de Dragón y Barón" checked={o.objectiveSound === true} onChange={(objectiveSound) => set({ objectiveSound })} />
          </div>
          <div className="set-switch-cell">
            <Switch label="Oro en barra superior" checked={o.showGold} onChange={(showGold) => set({ showGold })} />
          </div>
          <div className="set-switch-cell">
            <Switch label="Objetivos en barra superior" checked={o.showObjectives} onChange={(showObjectives) => set({ showObjectives })} />
          </div>
        </div>
      </Group>

      <Group title="Posición y tamaño" hint="Las posiciones de habilidades y minimapa se leen automáticamente desde PersistedSettings.json de LoL.">
        <div className="set-style-grid">
          <Field label="Esquina de la barra superior" group>
            <div className="corner-pick" role="radiogroup" aria-label="Posición de la barra superior">
              {OVERLAY_CORNERS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={o.corner === c}
                  aria-label={CORNER_LABEL[c]}
                  title={CORNER_LABEL[c]}
                  className={cx(c, o.corner === c && 'on')}
                  onClick={() => set({ corner: c })}
                />
              ))}
              <span>{CORNER_LABEL[o.corner]}</span>
            </div>
          </Field>
          <div className="col gap">
            <Field label={`Tamaño de escala · ${Math.round(o.scale * 100)} %`} hint="La opacidad se mantiene siempre al 100 % para máxima legibilidad.">
              <input
                type="range"
                min={0.85}
                max={1.25}
                step={0.05}
                value={o.scale}
                onChange={(e) => set({ scale: Number(e.target.value) })}
              />
            </Field>
            <Field label="Lado del minimapa" group>
              <Segmented
                value={o.minimapSide ?? 'right'}
                onChange={(minimapSide) => set({ minimapSide })}
                options={[
                  { value: 'right', label: 'Derecha' },
                  { value: 'left', label: 'Izquierda' },
                ]}
              />
            </Field>
          </div>
        </div>

        <details className="set-details">
          <summary>Ajuste fino manual (opcional)</summary>
          <div className="col gap" style={{ marginTop: 12 }}>
            <div className="form-grid">
              <Field label={`Habilidades X · ${o.skillOffsetX ?? 0} px`}>
                <input
                  type="range"
                  min={-150}
                  max={150}
                  step={2}
                  value={o.skillOffsetX ?? 0}
                  onChange={(e) => set({ skillOffsetX: Number(e.target.value) })}
                />
              </Field>
              <Field label={`Habilidades Y · ${o.skillOffsetY ?? 0} px`}>
                <input
                  type="range"
                  min={-120}
                  max={120}
                  step={2}
                  value={o.skillOffsetY ?? 0}
                  onChange={(e) => set({ skillOffsetY: Number(e.target.value) })}
                />
              </Field>
              <Field label={`Minimapa X · ${o.minimapOffsetX ?? 0} px`}>
                <input
                  type="range"
                  min={-150}
                  max={150}
                  step={2}
                  value={o.minimapOffsetX ?? 0}
                  onChange={(e) => set({ minimapOffsetX: Number(e.target.value) })}
                />
              </Field>
              <Field label={`Minimapa Y · ${o.minimapOffsetY ?? 0} px`}>
                <input
                  type="range"
                  min={-150}
                  max={150}
                  step={2}
                  value={o.minimapOffsetY ?? 0}
                  onChange={(e) => set({ minimapOffsetY: Number(e.target.value) })}
                />
              </Field>
            </div>
            <div className="row end">
              <Btn
                small
                kind="ghost"
                disabled={!hasCalibration}
                onClick={() =>
                  set({
                    minimapSide: 'right',
                    skillOffsetX: 0,
                    skillOffsetY: 0,
                    minimapOffsetX: 0,
                    minimapOffsetY: 0,
                  })
                }
              >
                Restablecer ajuste fino
              </Btn>
            </div>
          </div>
        </details>
      </Group>
    </>
  );
}

// ───────── 3. Apariencia ─────────

function Appearance() {
  const { settings } = useApp();
  const safeScale = Math.max(0.8, Math.min(1.25, settings.uiScale ?? 0.96));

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
        <Field label={`Escala de la interfaz · ${Math.round(safeScale * 100)} %`}>
          <div className="row gap center-y">
            <input
              type="range"
              min={0.8}
              max={1.25}
              step={0.02}
              value={safeScale}
              onChange={(e) => saveSettings({ uiScale: Number(e.target.value) })}
            />
            <Btn
              small
              kind="ghost"
              disabled={Math.abs(safeScale - 0.96) < 0.01}
              onClick={() => saveSettings({ uiScale: 0.96 })}
            >
              Restablecer
            </Btn>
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
  const bridge = useBridge();
  const desktop = useDesktop();
  const updates = desktop?.updates;
  const fileRef = useRef<HTMLInputElement>(null);

  const [checkingLocal, setCheckingLocal] = useState(false);
  const [downloadingLocal, setDownloadingLocal] = useState(false);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);

  const [diskCache, setDiskCache] = useState<BackendCacheStats | null>(null);
  const [clientCache, setClientCache] = useState<ClientCacheStats>(() => getClientCacheStats());
  const [cacheMsg, setCacheMsg] = useState<string | null>(null);
  const [dataMsg, setDataMsg] = useState<string | null>(null);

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
  }, []);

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
        hint={`Instalada v${desktop?.version ?? '1.3.0'} · ${statusLabel}${updates?.checkedAt ? ` · Revisada ${new Date(updates.checkedAt).toLocaleTimeString('es')}` : ''}`}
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

      <Group title="Caché local y rendimiento" hint="Mantiene VeyraLoL ágil reduciendo peticiones repetidas.">
        <div className="set-status-bar">
          <div className="set-status-pill">
            <span className="set-status-label">Disco SWR</span>
            <strong>
              {diskCache ? `${diskCache.diskFiles} arch. · ${(diskCache.diskBytes / 1024).toFixed(1)} KB` : '—'}
            </strong>
          </div>
          <div className="set-status-pill">
            <span className="set-status-label">Memoria UI</span>
            <strong>{clientCache.total} entradas</strong>
          </div>
          <div className="set-status-pill">
            <span className="set-status-label">Perfiles LCU</span>
            <strong>{bridge?.diagnostics?.riotCacheSize ?? 0}</strong>
          </div>
        </div>
        {bridge?.diagnostics?.lastError && (
          <div className="notice warn">{bridge.diagnostics.lastError}</div>
        )}
        <div className="row gap-s wrap center-y">
          <Btn small onClick={refreshCacheStats}>
            Actualizar métricas
          </Btn>
          <Btn small kind="ghost" onClick={() => void handleClearCache()}>
            Limpiar caché
          </Btn>
          {cacheMsg && <small className="muted">{cacheMsg}</small>}
        </div>
      </Group>

      <Group
        title="Copia de seguridad y datos"
        hint={`${app.players.length} jugadores · ${app.games.length} partidas · ${app.tournaments.length} torneos guardados localmente.`}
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
                !(await askConfirm('Importar un respaldo reemplazará todos los datos actuales. ¿Continuar?', {
                  title: 'Importar respaldo',
                  confirmLabel: 'Importar',
                }))
              ) {
                return;
              }
              try {
                importData(await file.text());
                setDataMsg('Respaldo restaurado correctamente.');
              } catch (err) {
                setDataMsg((err as Error).message || 'No se pudo leer el archivo.');
              }
            }}
          />
        </div>
        {dataMsg && <div className="notice ok">{dataMsg}</div>}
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
