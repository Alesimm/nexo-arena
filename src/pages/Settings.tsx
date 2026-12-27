import { useRef, useState, type ReactNode } from 'react';
import { PHASE_LABEL, setDemo, useBridge } from '../bridge/client';
import { ACCENTS, GAME_MODES, OVERLAY_CORNERS, OVERLAY_HOTKEYS, REGIONS, type MatchDefaults, type OverlayCorner, type OverlaySettings } from '../core/types';
import { useChampions } from '../data/ddragon';
import { checkUpdates, downloadUpdate, installUpdate, openExternalUrl, previewAugmentOverlay, previewHudOverlay, pushUpdateConfig, quitApp, setAutostart, setOverlayMode, useDesktop } from '../desktop';
import { exportData, importData, loadDemoPlayers, resetAll, saveSettings, useApp } from '../store/store';
import { ACCENT_COLORS } from '../theme';
import { askConfirm, Btn, cx, Field, navigate, Segmented, Stat, Switch } from '../ui/kit';
import { LEGAL_API, LEGAL_LJJ } from './Misc';

const SECTIONS = [
  { id: 'general', label: 'General', text: 'Grupo, región e idioma' },
  { id: 'partidas', label: 'Partidas', text: 'Valores por defecto' },
  { id: 'overlay', label: 'Overlay', text: 'Panel dentro del juego' },
  { id: 'apariencia', label: 'Apariencia', text: 'Color, tamaño y animaciones' },
  { id: 'conexion', label: 'Conexión', text: 'Cliente local y fuentes del meta' },
  { id: 'actualizaciones', label: 'Actualizaciones', text: 'Versión y mejoras automáticas' },
  { id: 'datos', label: 'Datos', text: 'Copias de seguridad' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

const hotkeyLabel = (accelerator: string) => accelerator.replace('Control', 'Ctrl').replace(/\+/g, ' + ').replace('Space', 'Espacio');

const CORNER_LABEL: Record<OverlayCorner, string> = {
  'top-left': 'Arriba a la izquierda',
  'top-center': 'Arriba al centro',
  'top-right': 'Arriba a la derecha',
  'bottom-left': 'Abajo a la izquierda',
  'bottom-right': 'Abajo a la derecha',
};

function Group({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-group">
      <header>
        <h2>{title}</h2>
        {hint && <p className="muted">{hint}</p>}
      </header>
      <div className="set-card">{children}</div>
    </section>
  );
}

// ───────── Secciones ─────────

function General() {
  const { settings } = useApp();
  const desktop = useDesktop();
  return (
    <>
      <Group title="Grupo" hint="Cómo se llama vuestro grupo y de qué servidor sois.">
        <Field label="Nombre del grupo">
          <input value={settings.groupName} onChange={(e) => saveSettings({ groupName: e.target.value })} maxLength={40} />
        </Field>
        <div className="form-grid">
          <Field label="Región por defecto" hint="La que se propone al crear un jugador.">
            <select value={settings.region} onChange={(e) => saveSettings({ region: e.target.value })}>
              {REGIONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </Field>
          <Field label="Idioma de los campeones" hint="Se aplica al reiniciar la app.">
            <select value={settings.locale} onChange={(e) => saveSettings({ locale: e.target.value })}>
              <option value="es_MX">Español (Latinoamérica)</option>
              <option value="es_AR">Español (Argentina)</option>
              <option value="es_ES">Español (España)</option>
              <option value="en_US">Inglés</option>
              <option value="pt_BR">Portugués (Brasil)</option>
            </select>
          </Field>
        </div>
      </Group>
      {desktop && (
        <Group title="Segundo plano y bandeja del sistema" hint="Mantén VeyraLoL detectando partidas de LoL aunque cierres la ventana.">
          <Switch
            label="Minimizar a la bandeja del sistema al cerrar (X)"
            hint="Si está activo, al pulsar X la app queda en el área de notificación junto al reloj y puedes volver a abrirla con un clic."
            checked={settings.closeToTray !== false}
            onChange={(closeToTray) => saveSettings({ closeToTray })}
          />
          <Switch
            label="Iniciar VeyraLoL con Windows (en la bandeja)"
            hint="Arranca en silencio junto al reloj para detectar League of Legends sin abrir ventana."
            checked={Boolean(desktop.autostart)}
            onChange={(on) => void setAutostart(on)}
          />
          <div className="row gap wrap">
            <Btn kind="ghost" onClick={() => void quitApp()}>
              Cerrar VeyraLoL por completo
            </Btn>
          </div>
        </Group>
      )}
    </>
  );
}

function Matches() {
  const { settings } = useApp();
  const set = (change: Partial<MatchDefaults>) => saveSettings({ match: { ...settings.match, ...change } });
  return (
    <>
      <Group title="Valores por defecto" hint="Con qué opciones arranca una partida o un torneo nuevo. Siempre se pueden cambiar al crearlos.">
        <Field label="Modalidad" group>
          <Segmented value={settings.match.teamSize} onChange={(teamSize) => set({ teamSize })} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}v${n}` }))} />
        </Field>
        <Field label="Reparto de equipos" group>
          <Segmented
            value={settings.match.balance}
            onChange={(balance) => set({ balance })}
            options={[
              { value: 'balanced', label: 'Equilibrado por puntos' },
              { value: 'random', label: 'Totalmente al azar' },
            ]}
          />
        </Field>
        <Field label="Sorteo de roles" group>
          <Segmented
            value={settings.match.roleMode}
            onChange={(roleMode) => set({ roleMode })}
            options={[
              { value: 'preference', label: 'Según preferencias' },
              { value: 'random', label: 'Al azar' },
              { value: 'none', label: 'Sin roles' },
            ]}
          />
        </Field>
        <Field label="Modo de juego">
          <select value={settings.match.gameMode} onChange={(e) => set({ gameMode: e.target.value })}>
            {GAME_MODES.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
      </Group>
      <Group title="Durante la partida">
        <Switch label="Abrir «En vivo» al empezar una partida" hint="Cuando el cliente de LoL carga la partida, la app pasa sola al marcador en vivo." checked={settings.autoOpenLive} onChange={(autoOpenLive) => saveSettings({ autoOpenLive })} />
      </Group>
    </>
  );
}

function Overlay() {
  const { settings } = useApp();
  const desktop = useDesktop();
  const bridge = useBridge();
  const o = settings.overlay;
  const set = (change: Partial<OverlaySettings>) => saveSettings({ overlay: { ...o, ...change } });
  const off = !desktop || !o.enabled;
  return (
    <>
      {!desktop && <div className="notice warn">El overlay solo funciona en la app de escritorio. Aquí puedes dejarlo configurado.</div>}
      <Group title="Overlay dentro del juego" hint="Una ventana ligera que se dibuja encima de League of Legends: un mini marcador siempre visible y un panel completo que abres con un atajo.">
        <Switch label="Activar el overlay" checked={o.enabled} onChange={(enabled) => set({ enabled })} />
        <Field
          label="Atajo para abrir y cerrar el panel"
          hint={
            desktop && o.enabled && !desktop.hotkeyOk
              ? 'Otro programa ya usa este atajo: elige otro (F9 o F8 suelen estar libres).'
              : desktop?.win32Hook
                ? `Activo con respaldo Win32 (funciona dentro de LoL).${desktop.lastHotkeyAt ? ' Última pulsación detectada correctamente.' : ''}`
                : 'Funciona también con el juego en primer plano.'
          }
        >
          <select value={o.hotkey} onChange={(e) => set({ hotkey: e.target.value })} disabled={!o.enabled} aria-invalid={Boolean(desktop && o.enabled && !desktop.hotkeyOk)}>
            {OVERLAY_HOTKEYS.map((h) => (
              <option key={h} value={h}>
                {hotkeyLabel(h)}
              </option>
            ))}
          </select>
        </Field>
        <Switch
          label="Calificar aumentos en pantalla (S–D)"
          hint="En ARAM Caos y Arena detecta automáticamente las 3 cartas al instante y dibuja su nivel D–S sobre cada opción sin apartados manuales."
          checked={o.augmentOverlay !== false}
          onChange={(augmentOverlay) => set({ augmentOverlay })}
        />
        <Switch label="Mostrar el mini marcador al empezar la partida" hint="Aparece solo al cargar la partida y se oculta al terminar. No intercepta los clics." checked={o.autoShow} onChange={(autoShow) => set({ autoShow })} disabled={!o.enabled} />
      </Group>

      <Group title="Mini marcador">
        <Field label="Posición en pantalla" group>
          <div className="corner-pick" role="radiogroup" aria-label="Posición del mini marcador">
            {OVERLAY_CORNERS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={o.corner === c} aria-label={CORNER_LABEL[c]} title={CORNER_LABEL[c]} className={cx(c, o.corner === c && 'on')} onClick={() => set({ corner: c })} />
            ))}
            <span>{CORNER_LABEL[o.corner]}</span>
          </div>
        </Field>
        <div className="form-grid">
          <Field label={`Opacidad · ${Math.round(o.opacity * 100)} %`}>
            <input type="range" min={0.4} max={1} step={0.02} value={o.opacity} onChange={(e) => set({ opacity: Number(e.target.value) })} />
          </Field>
          <Field label={`Tamaño · ${Math.round(o.scale * 100)} %`}>
            <input type="range" min={0.8} max={1.4} step={0.05} value={o.scale} onChange={(e) => set({ scale: Number(e.target.value) })} />
          </Field>
        </div>
        <Switch label="Diferencia de oro" hint="Estimada a partir de los objetos comprados por cada equipo." checked={o.showGold} onChange={(showGold) => set({ showGold })} />
        <Switch label="Objetivos" hint="Torres, dragones, barones y heraldos de cada lado." checked={o.showObjectives} onChange={(showObjectives) => set({ showObjectives })} />
        <Switch label="Timers públicos (Dragón, Heraldo, Barón y Curas ARAM)" hint="Cuenta regresiva de apariciones estándar del mapa sin datos ocultos." checked={o.showTimers !== false} onChange={(showTimers) => set({ showTimers })} />
        <Switch label="CS/min y oro disponible (Ranked)" hint="Muestra tu ritmo de súbditos por minuto y oro en mano." checked={o.showCsGold !== false} onChange={(showCsGold) => set({ showCsGold })} />
        <Switch label="Recomendación de cuándo backear" hint="Avisa según tu oro acumulado y la próxima oleada de cañón." checked={o.showBackAdvice !== false} onChange={(showBackAdvice) => set({ showBackAdvice })} />
        <Switch label="Ruta de jungla sugerida" hint="Muestra el orden inicial de campamentos según el campeón." checked={o.showJunglePath !== false} onChange={(showJunglePath) => set({ showJunglePath })} />
        <Switch label="Habilidad prioritaria y aviso de R" hint="Recuerda qué habilidad subir y resalta niveles 6, 11 y 16." checked={o.showSkillHint !== false} onChange={(showSkillHint) => set({ showSkillHint })} />
        <Switch label="Brillo en habilidades dentro del juego (Q/W/E/R)" hint="Dibuja un brillo transparente sobre la ranura de habilidad recomendada en cada nivel." checked={o.showSkillGlow !== false} onChange={(showSkillGlow) => set({ showSkillGlow })} />
        <Switch label="Timers sobre el minimapa (Curas / Dragón / Jungla)" hint="Muestra cuentas regresivas públicas sobre la zona del minimapa sin bloquear clics." checked={o.showMinimapTimers !== false} onChange={(showMinimapTimers) => set({ showMinimapTimers })} />
      </Group>

      <Group title="Probar" hint="Comprueba cómo queda sin entrar a una partida.">
        <div className="row gap wrap">
          <Btn kind="primary" disabled={off} onClick={() => setDemo(true).then(() => setOverlayMode('compact'))}>
            Mostrar el mini marcador
          </Btn>
          <Btn disabled={off} onClick={() => setDemo(true).then(() => setOverlayMode('panel'))}>
            Abrir el panel
          </Btn>
          <Btn kind="ghost" disabled={!desktop} onClick={() => setOverlayMode('hidden').then(() => setDemo(false))}>
            Ocultar{bridge?.demo ? ' y detener la simulación' : ''}
          </Btn>
          <Btn kind="ghost" disabled={!desktop} onClick={() => void previewAugmentOverlay(!desktop?.augments)}>
            {desktop?.augments ? 'Ocultar prueba de aumentos' : 'Probar etiquetas D–S de aumentos'}
          </Btn>
          <Btn kind="ghost" disabled={!desktop} onClick={() => void previewHudOverlay(!desktop?.hudPreview)}>
            {desktop?.hudPreview ? 'Ocultar prueba de HUD' : 'Probar HUD (habilidad y minimapa)'}
          </Btn>
        </div>
      </Group>

      <Group title="Antes de jugar">
        <ul className="bullets">
          <li>
            Pon League of Legends en modo de ventana <strong>Sin bordes</strong> (Opciones → Vídeo). En pantalla completa exclusiva ninguna ventana puede dibujarse encima.
          </li>
          <li>La app no inyecta nada en el juego ni lee su memoria: es una ventana normal de Windows siempre visible.</li>
          <li>Solo muestra lo que el juego ya enseña en su marcador. Nada de temporizadores de enemigos ni información oculta, que Riot prohíbe.</li>
        </ul>
      </Group>
    </>
  );
}

function Appearance() {
  const { settings } = useApp();
  return (
    <Group title="Apariencia">
      <Field label="Color de acento" group>
        <div className="swatches" role="radiogroup" aria-label="Color de acento">
          {ACCENTS.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={settings.accent === a} className={cx('swatch', settings.accent === a && 'on')} onClick={() => saveSettings({ accent: a })}>
              <i style={{ background: ACCENT_COLORS[a].base }} />
              {ACCENT_COLORS[a].label}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Densidad de la interfaz" group>
        <Segmented
          value={settings.density}
          onChange={(density) => saveSettings({ density })}
          options={[
            { value: 'compact', label: 'Compacta' },
            { value: 'comfortable', label: 'Cómoda' },
          ]}
        />
      </Field>
      <div className="form-grid">
        <Field label="Tamaño de letra" group>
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
        <Field label={`Escala de la app · ${Math.round(Math.max(0.8, Math.min(1.25, settings.uiScale ?? 0.96)) * 100)} %`} hint="También puedes usar Ctrl +, Ctrl −, Ctrl 0 o Ctrl + rueda del ratón.">
          <input type="range" min={0.8} max={1.25} step={0.02} value={Math.max(0.8, Math.min(1.25, settings.uiScale ?? 0.96))} onChange={(e) => saveSettings({ uiScale: Number(e.target.value) })} />
        </Field>
      </div>
      <Switch label="Animaciones" hint="Transiciones, confeti de victoria y giros de ruleta." checked={settings.motion} onChange={(motion) => saveSettings({ motion })} />
    </Group>
  );
}

const CAPABILITIES: [string, string, string][] = [
  ['Marcador en vivo: jugadores, campeón, KDA, súbditos, objetos y objetivos', 'Sí, durante la partida', 'API en vivo del propio juego (puerto 2999), la misma información que el marcador.'],
  ['Detectar que empieza una partida personalizada', 'Sí, en el PC de un participante', 'Cliente local (LCU): fase de la partida e indicador de personalizada.'],
  ['Detectar el final y el ganador', 'Sí, con respaldo', 'Pantalla de resultados del cliente; si se pierde, historial local; si no, evento de fin de la API en vivo.'],
  ['Overlay sobre el juego', 'Sí, en modo Sin bordes', 'Ventana siempre visible. Sin inyección, así que no funciona en pantalla completa exclusiva.'],
  ['Leer partidas personalizadas desde la API web de Riot', 'No', 'Las personalizadas privadas no aparecen en match-v5. Solo con inicio de sesión de Riot (RSO), que exige clave de producción.'],
  ['Crear salas con código de torneo oficial', 'No para nosotros', 'La API de torneos requiere clave de producción y, por política, al menos 20 participantes.'],
  ['Perfil, rango, maestrías y partidas recientes', 'Sí, sin clave', 'Lectura local directa del cliente de LoL; la última cuenta queda guardada en este PC.'],
  ['Meta, tier list, builds y counters', 'Sí, 100 % gratis', 'Fuentes públicas sin registro ni pagos, con actualización periódica automática.'],
  ['Salas entre amigos en varios PC', 'Sí, P2P gratuito', 'Conexión directa WebRTC entre navegadores/apps sin servidores propios ni cuentas.'],
  ['Temporizadores de enemigos, datos ocultos, automatizar acciones', 'Prohibido', 'Riot lo veta expresamente. Esta plataforma solo lee; nunca actúa por ti.'],
];

function Connection() {
  const bridge = useBridge();
  const { data, error } = useChampions();
  return (
    <>
      <div className="stat-row">
        <Stat label="Cliente de LoL" value={bridge?.lcu.connected ? 'Conectado' : bridge ? 'Cerrado' : 'No disponible'} sub={bridge?.lcu.connected ? `${bridge.lcu.me ?? ''} · ${PHASE_LABEL[bridge.lcu.phase] ?? bridge.lcu.phase}` : bridge ? 'Se detecta solo al abrirlo' : 'Solo en la app de escritorio'} />
        <Stat label="Datos de campeones" value={data ? `Parche ${data.version}` : error ? 'Sin conexión' : 'Cargando…'} sub="Data Dragon (oficial, gratuito)" />
        <Stat label="Datos del meta" value="Activos · Gratis" sub="Sin claves ni cuentas de pago" />
      </div>

      <Group title="Detección automática" hint="No hay nada que configurar: basta con tener la app abierta en el PC de alguien que juegue la partida.">
        <ol className="bullets">
          <li>Añade a cada jugador su Riot ID (Nombre#TAG): así se le reconoce en la partida.</li>
          <li>Al empezar, «En vivo» muestra el marcador y detecta automáticamente el modo de juego.</li>
          <li>Tu última cuenta conectada queda guardada en este PC para ver perfil e historial con LoL cerrado.</li>
          <li>Al terminar, «Registrar resultado» ofrece «Usar estos datos»: ganador, campeones y KDA se rellenan solos.</li>
        </ol>
        <p className="field-hint">El cliente local no es una API con soporte oficial: Riot puede cambiarla sin avisar. Por eso el registro manual siempre funciona.</p>
      </Group>

      <Group title="Diagnóstico del puente" hint="Estado técnico en tiempo real de la lectura local (LCU, puerto 2999 y caché del meta).">
        {bridge?.diagnostics ? (
          <ul className="bullets">
            <li>
              <strong>Lockfile del cliente:</strong> {bridge.diagnostics.lockfilePath ?? 'No detectado (cliente cerrado o ruta personalizada LOL_PATH)'}
            </li>
            <li>
              <strong>Último latido LCU:</strong> {bridge.diagnostics.lcuLastOkAt ? new Date(bridge.diagnostics.lcuLastOkAt).toLocaleTimeString('es') : 'Sin conexión aún'}
            </li>
            <li>
              <strong>Último latido Live Client (2999):</strong> {bridge.diagnostics.liveLastOkAt ? new Date(bridge.diagnostics.liveLastOkAt).toLocaleTimeString('es') : 'Sin partida activa'}
            </li>
            <li>
              <strong>Perfiles en caché (5 min):</strong> {bridge.diagnostics.riotCacheSize}
            </li>
            {bridge.diagnostics.lastError && (
              <li>
                <strong>Último aviso:</strong> {bridge.diagnostics.lastError}
              </li>
            )}
          </ul>
        ) : (
          <p className="field-hint">Disponible cuando el puente local está en marcha.</p>
        )}
      </Group>

      <Group title="Qué es posible y qué no">
        <table className="table wrap-cells">
          <thead>
            <tr>
              <th>Función</th>
              <th>¿Se puede?</th>
              <th>Cómo</th>
            </tr>
          </thead>
          <tbody>
            {CAPABILITIES.map(([what, can, how]) => (
              <tr key={what}>
                <td>{what}</td>
                <td className="strong">{can}</td>
                <td className="muted">{how}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Group>
    </>
  );
}

function Data() {
  const app = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const download = () => {
    const blob = new Blob([exportData()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `veyralol-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <Group title="Copia de seguridad" hint={`Los datos viven en este equipo (${app.players.length} jugadores, ${app.games.length} partidas y ${app.tournaments.length} torneos) y en la app de escritorio se respaldan automáticamente en disco. Descarga una copia para llevarla a otro PC.`}>
        <div className="row gap wrap">
          <Btn kind="primary" onClick={download}>
            Descargar copia
          </Btn>
          <Btn onClick={() => fileRef.current?.click()}>Restaurar copia…</Btn>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (!(await askConfirm('Restaurar una copia reemplaza todos los datos actuales. ¿Continuar?', { title: 'Restaurar copia', confirmLabel: 'Restaurar' }))) return;
              try {
                importData(await file.text());
                setMsg('Copia restaurada.');
              } catch (err) {
                setMsg((err as Error).message || 'No se pudo leer el archivo.');
              }
            }}
          />
        </div>
        {msg && <div className="notice">{msg}</div>}
      </Group>
      <Group title="Datos de prueba y borrado">
        <div className="row gap wrap">
          <Btn onClick={loadDemoPlayers}>Añadir 10 jugadores de ejemplo</Btn>
          <Btn kind="danger" onClick={() => void askConfirm('Se borrarán todos los jugadores, partidas y torneos de este equipo. ¿Seguro?', { title: 'Borrar todos los datos', confirmLabel: 'Borrar todo' }).then((ok) => ok && resetAll())}>
            Borrar todos los datos
          </Btn>
        </div>
      </Group>
      <Group title="Avisos legales">
        <p className="legal">{LEGAL_LJJ}</p>
        <p className="legal">{LEGAL_API}</p>
        <p className="legal">Los datos e imágenes de campeones y objetos provienen de Data Dragon. La interfaz, los iconos y los emblemas son originales de este proyecto: no se usan logotipos de Riot. La puntuación interna es una clasificación propia del grupo y no representa ningún rango oficial.</p>
      </Group>
    </>
  );
}

function Updates() {
  const { settings } = useApp();
  const desktop = useDesktop();
  const updates = desktop?.updates;
  const [checkingLocal, setCheckingLocal] = useState(false);
  const [downloadingLocal, setDownloadingLocal] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const checking = checkingLocal || updates?.status === 'checking';
  const downloading = downloadingLocal || updates?.status === 'downloading';
  const available = updates?.status === 'available' || downloading || updates?.status === 'ready';
  const autoCheck = settings.autoCheckUpdates !== false;

  const runCheck = async () => {
    setCheckingLocal(true);
    setFeedback(null);
    const t0 = Date.now();
    try {
      await checkUpdates(true);
      const elapsed = Date.now() - t0;
      if (elapsed < 500) await new Promise((r) => setTimeout(r, 500 - elapsed));
    } catch {
      setFeedback('No se pudo conectar con el comprobador de actualizaciones.');
    } finally {
      setCheckingLocal(false);
    }
  };

  const runDownload = async () => {
    setDownloadingLocal(true);
    setFeedback(null);
    try {
      await downloadUpdate();
    } finally {
      setTimeout(() => setDownloadingLocal(false), 800);
    }
  };

  const statusLabel = !desktop
    ? 'Solo escritorio'
    : checking
      ? 'Buscando…'
      : updates?.status === 'available'
        ? `Disponible v${updates.latestVersion}`
        : updates?.status === 'downloading'
          ? `Descargando (${updates.downloadProgress}%)`
          : updates?.status === 'ready'
            ? `Lista v${updates.latestVersion}`
            : updates?.status === 'error'
              ? 'Error al consultar'
              : 'Actualizada';

  return (
    <>
      {!desktop && <div className="notice warn">La búsqueda y descarga automática de actualizaciones funciona en la app de escritorio.</div>}
      <div className="stat-row">
        <Stat label="Versión instalada" value={`v${desktop?.version ?? '1.1.1'}`} sub="VeyraLoL (escritorio)" />
        <Stat
          label="Estado"
          value={statusLabel}
          sub={updates?.checkedAt ? `Última revisión: ${new Date(updates.checkedAt).toLocaleTimeString('es')}` : 'Sin comprobar aún en esta sesión'}
        />
        <Stat
          label="Última en GitHub"
          value={updates?.latestVersion ? `v${updates.latestVersion}` : '—'}
          sub={updates?.publishedAt ? new Date(updates.publishedAt).toLocaleDateString('es') : 'Alesimm/nexo-arena'}
        />
      </div>

      <Group title="Buscar actualizaciones" hint="Consulta automáticamente GitHub Releases al abrir la app y cada 30 minutos para avisarte cuando subamos una nueva versión.">
        <Switch
          label="Buscar actualizaciones automáticamente"
          hint="Si hay una versión nueva, aparecerá una ventana desplegable discreta en la esquina superior derecha."
          checked={autoCheck}
          disabled={!desktop}
          onChange={(on) => {
            saveSettings({ autoCheckUpdates: on });
            void pushUpdateConfig(on);
          }}
        />
        <div className="row gap wrap center-y">
          <Btn kind="primary" disabled={!desktop || checking || downloading} onClick={() => void runCheck()}>
            {checking && <span className="btn-spin" aria-hidden="true" />}
            {checking ? 'Buscando actualizaciones…' : 'Buscar actualizaciones ahora'}
          </Btn>
          {updates?.releaseUrl && (
            <Btn kind="ghost" onClick={() => updates.releaseUrl && void openExternalUrl(updates.releaseUrl)}>
              Ver releases en GitHub ↗
            </Btn>
          )}
        </div>
        {feedback && <div className="notice warn">{feedback}</div>}
        {updates?.error && <div className="notice warn">{updates.error}</div>}
        {!available && !checking && updates?.message && !updates.error && <div className="notice ok">{updates.message}</div>}
      </Group>

      {available && updates && (
        <Group title={`Nueva versión v${updates.latestVersion}`} hint={updates.releaseName ?? 'Lista para descargar desde GitHub Releases.'}>
          {updates.releaseNotes ? <p className="pre muted" style={{ fontSize: 13 }}>{updates.releaseNotes}</p> : <p className="muted">Incluye mejoras y correcciones respecto a la versión instalada.</p>}
          {downloading && (
            <div className="update-progress">
              <div className="update-progress-track">
                <i style={{ width: `${updates.downloadProgress}%` }} />
              </div>
              <small>{updates.downloadProgress}%</small>
            </div>
          )}
          <div className="row gap wrap center-y">
            {updates.status === 'ready' ? (
              <Btn kind="primary" onClick={() => void installUpdate()}>
                Reiniciar y actualizar ahora
              </Btn>
            ) : downloading ? (
              <Btn disabled>Descargando {updates.assetName ?? 'actualización'}…</Btn>
            ) : (
              <Btn kind="primary" onClick={() => void runDownload()}>
                Actualizar a v{updates.latestVersion}
              </Btn>
            )}
            {updates.assetSize > 0 && <small className="muted">{Math.round(updates.assetSize / (1024 * 1024))} MB · instalador nativo</small>}
          </div>
          {updates.status === 'ready' && updates.downloadedPath && (
            <p className="field-hint">Descargada en: <code>{updates.downloadedPath}</code></p>
          )}
        </Group>
      )}
    </>
  );
}

const VIEW: Record<SectionId, () => ReactNode> = { general: General, partidas: Matches, overlay: Overlay, apariencia: Appearance, conexion: Connection, actualizaciones: Updates, datos: Data };

export function SettingsPage({ section }: { section?: string }) {
  const current: SectionId = SECTIONS.some((s) => s.id === section) ? (section as SectionId) : 'general';
  const Section = VIEW[current];
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Ajustes</h1>
          <p className="muted">Todo se guarda al momento.</p>
        </div>
      </header>
      <div className="set-layout">
        <nav className="set-nav" aria-label="Secciones de ajustes">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" className={cx(current === s.id && 'on')} aria-current={current === s.id ? 'page' : undefined} onClick={() => navigate(`ajustes/${s.id}`)}>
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
