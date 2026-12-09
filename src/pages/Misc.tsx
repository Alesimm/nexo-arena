import { useMemo, useRef, useState } from 'react';
import { PHASE_LABEL, saveRiotKey, useBridge } from '../bridge/client';
import { resolveBracket, tournamentChampion } from '../core/bracket';
import { computeStats } from '../core/stats';
import { FORMAT_LABEL, REGIONS } from '../core/types';
import { img, useChampions } from '../data/ddragon';
import { exportData, importData, loadDemoPlayers, resetAll, saveSettings, useApp } from '../store/store';
import { Avatar, playerName, WinBar } from '../ui/bits';
import { Btn, Field, fmtDate, navigate, Panel, plural, Stat } from '../ui/kit';
import { LiveBanner } from '../ui/LiveBanner';

// ───────────────────────── Inicio ─────────────────────────

const ACTIONS: { path: string; title: string; text: string; main?: boolean; icon: string }[] = [
  { path: 'partida', title: 'Nueva partida', text: 'Arma equipos y sortea roles', main: true, icon: 'M5 4l10 10m-2 4 4-4m-1 6 4-4M19 4 9 14m2 4-4-4m1 6-4-4' },
  { path: 'torneos/nuevo', title: 'Crear torneo', text: 'Cuadro, liga o doble eliminación', icon: 'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4c0 3 1.5 5 4 5m8-5h4c0 3-1.5 5-4 5m-4 3v4m-4 2h8' },
  { path: 'ruletas', title: 'Ruletas y sorteos', text: 'Campeones, roles y retos al azar', icon: 'M12 3v18m9-9H3M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z' },
  { path: 'minijuegos', title: 'Minijuegos', text: 'Trivia y retos entre partidas', icon: 'M7 8h10a5 5 0 0 1 5 5v2a3 3 0 0 1-5.5 1.7L15.5 15h-7l-1 1.7A3 3 0 0 1 2 15v-2a5 5 0 0 1 5-5z' },
];

export function HomePage() {
  const app = useApp();
  const { data: champs } = useChampions();
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);
  const top = app.players.slice().sort((a, b) => b.rating - a.rating).slice(0, 5);
  const recent = app.games.slice().sort((a, b) => b.playedAt - a.playedAt).slice(0, 5);
  const active = app.tournaments.filter((t) => !tournamentChampion(t));
  const pending = app.pending;
  const leader = top[0];
  const art = leader?.avatar.kind === 'champion' ? leader.avatar.championId : leader?.favoriteChampions[0];
  const steps = [
    { done: app.players.length >= 2, title: 'Añade a tus amigos', text: 'Con nombre basta; el Riot ID y los roles se pueden completar después.', go: 'jugadores', cta: 'Añadir jugadores' },
    { done: app.games.length > 0, title: 'Juega la primera partida', text: 'Elige quién juega y la app reparte equipos parejos y roles.', go: 'partida', cta: 'Nueva partida' },
    { done: app.tournaments.length > 0, title: 'Organiza un torneo', text: 'De 1v1 a 5v5, con series BO1, BO3 o BO5.', go: 'torneos/nuevo', cta: 'Crear torneo' },
  ];
  const onboarding = steps.some((s) => !s.done);
  const next = steps.findIndex((s) => !s.done);

  return (
    <>
      <section className="hero">
        {art && champs?.byId[art] && <div className="hero-art" style={{ backgroundImage: `url(${img.splash(art)})` }} aria-hidden="true" />}
        <span className="hero-kicker">Partidas personalizadas y torneos entre amigos</span>
        <h1>{app.settings.groupName}</h1>
        <p>{app.players.length ? `${plural(app.players.length, 'jugador', 'jugadores')} · ${plural(app.games.length, 'partida')} · ${plural(app.tournaments.length, 'torneo')}` : 'Equipos equilibrados, roles sorteados, torneos con cuadro en vivo y las estadísticas de todo el grupo.'}</p>
      </section>

      <div className="action-grid">
        {ACTIONS.map((a) => (
          <button key={a.path} type="button" className={a.main ? 'action-card main' : 'action-card'} onClick={() => navigate(a.path)}>
            <span className="action-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={a.icon} />
              </svg>
            </span>
            <strong>{a.main && pending ? 'Continuar la partida' : a.title}</strong>
            <small>{a.main && pending ? 'Hay equipos esperando resultado' : a.text}</small>
          </button>
        ))}
      </div>

      <LiveBanner action />

      {onboarding && (
        <Panel title="Primeros pasos" actions={app.players.length === 0 && <Btn small onClick={loadDemoPlayers}>Probar con 10 jugadores de ejemplo</Btn>}>
          <ol className="steps">
            {steps.map((s, i) => (
              <li key={s.title} className={s.done ? 'done' : undefined}>
                <i>{s.done ? '✓' : i + 1}</i>
                <span>
                  <strong>{s.title}</strong>
                  <small>{s.text}</small>
                </span>
                {!s.done && (
                  <Btn small kind={i === next ? 'primary' : 'default'} onClick={() => navigate(s.go)}>
                    {s.cta}
                  </Btn>
                )}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {app.players.length > 0 && (
        <>
          <div className="grid-2">
            <Panel title="Clasificación" actions={<Btn small kind="ghost" onClick={() => navigate('clasificacion')}>Ver todo</Btn>}>
              <table className="table">
                <tbody>
                  {top.map((p, i) => {
                    const s = stats.get(p.id)!;
                    return (
                      <tr key={p.id} className="clickable" onClick={() => navigate(`jugadores/${p.id}`)}>
                        <td className="num muted">{i + 1}</td>
                        <td>
                          <span className="row gap-s center-y">
                            <Avatar player={p} size={26} /> {playerName(p)}
                          </span>
                        </td>
                        <td className="num strong">{p.rating} pts</td>
                        <td>
                          <WinBar wins={s.wins} games={s.games} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Panel>
            <Panel title="Últimas partidas">
              {recent.length === 0 ? (
                <p className="muted">Aún no se ha jugado ninguna. La primera está a un clic.</p>
              ) : (
                <ul className="history games compact">
                  {recent.map((g) => (
                    <li key={g.id}>
                      <span className="history-main">
                        <strong>
                          <span className={g.winner === 0 ? 'blue-t won' : 'blue-t'}>{g.sides[0].name}</span>
                          <span className="muted"> vs </span>
                          <span className={g.winner === 1 ? 'red-t won' : 'red-t'}>{g.sides[1].name}</span>
                        </strong>
                        <small>
                          {g.teamSize}v{g.teamSize} · {fmtDate(g.playedAt)}
                          {g.mvpId ? ` · MVP ${playerName(byId.get(g.mvpId))}` : ''}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          {active.length > 0 && (
            <Panel title="Torneos en juego">
              <div className="card-grid">
                {active.map((t) => {
                  const states = resolveBracket(t.matches);
                  const ready = t.matches.filter((m) => states[m.id].playable).length;
                  return (
                    <button key={t.id} type="button" className="tournament-card" onClick={() => navigate(`torneos/${t.id}`)}>
                      <h3>{t.name}</h3>
                      <p>
                        {FORMAT_LABEL[t.format]} · {t.teamSize}v{t.teamSize}
                      </p>
                      <p className="muted">{plural(ready, 'serie lista', 'series listas')} para jugar</p>
                    </button>
                  );
                })}
              </div>
            </Panel>
          )}
        </>
      )}
    </>
  );
}

// ───────────────────────── Riot y cliente ─────────────────────────

export const LEGAL_LJJ = 'Nexo Arena was created under Riot Games\' "Legal Jibber Jabber" policy using assets owned by Riot Games.  Riot Games does not endorse or sponsor this project.';
export const LEGAL_API =
  "Nexo Arena isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";

export function RiotPage() {
  const bridge = useBridge();
  const [key, setKey] = useState('');
  const [keyMsg, setKeyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const storeKey = (value: string) =>
    saveRiotKey(value)
      .then(() => {
        setKey('');
        setKeyMsg({ ok: true, text: value ? 'Clave guardada en este equipo.' : 'Clave eliminada.' });
      })
      .catch((e: Error) => setKeyMsg({ ok: false, text: e.message }));
  const { data, error } = useChampions();
  const rows: [string, string, string][] = [
    ['Detectar que empieza una partida personalizada', 'Sí, en el PC de un participante', 'Cliente local (LCU): fase de la partida e indicador de personalizada.'],
    ['Ver quién juega y con qué campeón', 'Sí, durante la partida', 'API en vivo del juego (puerto 2999): los 10 jugadores, campeón, equipo, KDA y súbditos.'],
    ['Detectar el final y el ganador', 'Sí, con respaldo', 'Pantalla de resultados del cliente; si se pierde, historial local; si no, evento de fin de la API en vivo.'],
    ['Estadísticas tras la partida (oro, daño…)', 'Sí, desde el cliente local', 'Solo en el PC de alguien que jugó la partida. Sin validar aún en una partida real.'],
    ['Leer partidas personalizadas desde la API web de Riot', 'No', 'Las personalizadas privadas no aparecen en match-v5. Solo con inicio de sesión de Riot (RSO), que exige clave de producción.'],
    ['Crear salas con código de torneo oficial', 'No para nosotros', 'La API de torneos requiere clave de producción y, por política, al menos 20 participantes.'],
    ['Perfil, rango, maestrías y partidas públicas', 'Sí, con clave personal', 'API oficial con tu clave, guardada solo en este PC.'],
    ['Temporizadores de enemigos, datos ocultos, automatizar acciones', 'Prohibido', 'Riot lo veta expresamente. Esta plataforma solo lee; nunca actúa por ti.'],
  ];
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Riot y cliente de LoL</h1>
          <p className="muted">Qué se puede integrar de forma permitida, qué no, y el estado de cada conexión.</p>
        </div>
      </header>

      <div className="stat-row">
        <Stat label="Datos de campeones" value={data ? `Parche ${data.version}` : error ? 'Sin conexión' : 'Cargando…'} sub="Data Dragon (oficial, sin clave)" />
        <Stat label="Puente local" value={bridge ? 'Activo' : 'No disponible'} sub={bridge ? 'Lectura del cliente en este PC' : 'Solo en la app de escritorio'} />
        <Stat label="Cliente de LoL" value={bridge?.lcu.connected ? 'Conectado' : 'Cerrado'} sub={bridge?.lcu.connected ? `${bridge.lcu.me ?? ''} · ${PHASE_LABEL[bridge.lcu.phase] ?? bridge.lcu.phase}` : 'Ábrelo para detectar partidas'} />
        <Stat label="Clave de API de Riot" value={bridge?.riotKey ? 'Configurada' : 'Sin configurar'} sub="Opcional: perfiles y rangos" />
      </div>
      <LiveBanner action />

      <Panel title="Qué es posible y qué no">
        <table className="table wrap-cells">
          <thead>
            <tr>
              <th>Función</th>
              <th>¿Se puede?</th>
              <th>Cómo</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([what, can, how]) => (
              <tr key={what}>
                <td>{what}</td>
                <td className="strong">{can}</td>
                <td className="muted">{how}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <div className="grid-2">
        <Panel title="Detección automática de partidas">
          <ol className="bullets">
            <li>Añade a cada jugador su Riot ID (Nombre#TAG): así se le reconoce en la partida.</li>
            <li>Ten esta app abierta en el PC de alguien que juegue la partida, con el cliente de LoL abierto.</li>
            <li>Al empezar, verás el aviso de partida en curso. Puedes crear los equipos desde lo que hay en el cliente.</li>
            <li>Al terminar, en «Registrar resultado» aparece «Usar estos datos»: ganador, campeones y KDA se rellenan solos.</li>
          </ol>
          <p className="field-hint">El cliente local no es una API con soporte oficial: Riot puede cambiarla sin avisar. Por eso el registro manual siempre funciona.</p>
        </Panel>
        <Panel title="Clave de API de Riot (opcional)">
          <p className="muted">
            Sirve para consultar perfil, rango y maestrías. Se consigue gratis en{' '}
            <a href="https://developer.riotgames.com" target="_blank" rel="noreferrer">
              developer.riotgames.com
            </a>{' '}
            registrando el producto como clave personal (describe también los minijuegos).
          </p>
          {bridge ? (
            <>
              <div className="row gap">
                <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={bridge.riotKey ? 'Hay una clave guardada. Pega otra para cambiarla.' : 'RGAPI-…'} aria-label="Clave de API de Riot" autoComplete="off" />
                <Btn kind="primary" disabled={!key.trim()} onClick={() => storeKey(key.trim())}>
                  Guardar
                </Btn>
                {bridge.riotKey && (
                  <Btn kind="danger" onClick={() => storeKey('')}>
                    Quitar
                  </Btn>
                )}
              </div>
              {keyMsg && <div className={keyMsg.ok ? 'notice ok' : 'notice warn'}>{keyMsg.text}</div>}
              <p className="field-hint">La clave se guarda solo en este equipo y nunca se envía a nadie más que a Riot. La de desarrollo caduca cada 24 horas; la personal no.</p>
            </>
          ) : (
            <p className="field-hint">Disponible al abrir la app de escritorio o con npm start.</p>
          )}
        </Panel>
      </div>

      <Panel title="Avisos legales">
        <p className="legal">{LEGAL_LJJ}</p>
        <p className="legal">{LEGAL_API}</p>
        <p className="muted">
          Los datos e imágenes de campeones provienen de Data Dragon. La interfaz, los iconos de rol y los emblemas son originales de este proyecto: no se usan logotipos de Riot. La puntuación interna es una clasificación propia del grupo y no representa ningún rango oficial.
        </p>
      </Panel>
    </>
  );
}

// ───────────────────────── Ajustes ─────────────────────────

export function SettingsPage() {
  const app = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const download = () => {
    const blob = new Blob([exportData()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nexo-arena-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Ajustes</h1>
          <p className="muted">Los datos se guardan en este navegador. Haz copias de seguridad para no perderlos o para pasarlos a otro PC.</p>
        </div>
      </header>
      <div className="grid-2">
        <Panel title="Grupo">
          <div className="col gap">
            <Field label="Nombre del grupo">
              <input value={app.settings.groupName} onChange={(e) => saveSettings({ groupName: e.target.value })} maxLength={40} />
            </Field>
            <Field label="Región por defecto">
              <select value={app.settings.region} onChange={(e) => saveSettings({ region: e.target.value })}>
                {REGIONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>
            <Field label="Idioma de los datos de campeones" hint="Se aplica al recargar la página.">
              <select value={app.settings.locale} onChange={(e) => saveSettings({ locale: e.target.value })}>
                <option value="es_MX">Español (Latinoamérica)</option>
                <option value="es_AR">Español (Argentina)</option>
                <option value="es_ES">Español (España)</option>
                <option value="en_US">Inglés</option>
                <option value="pt_BR">Portugués (Brasil)</option>
              </select>
            </Field>
          </div>
        </Panel>
        <Panel title="Copia de seguridad">
          <div className="col gap">
            <p className="muted">
              {app.players.length} jugadores · {app.games.length} partidas · {app.tournaments.length} torneos
            </p>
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
                  if (!confirm('Restaurar una copia reemplaza todos los datos actuales. ¿Continuar?')) return;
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
            <hr />
            <div className="row gap wrap">
              <Btn onClick={loadDemoPlayers}>Añadir 10 jugadores de ejemplo</Btn>
              <Btn kind="danger" onClick={() => confirm('Se borrarán todos los jugadores, partidas y torneos de este navegador. ¿Seguro?') && resetAll()}>
                Borrar todos los datos
              </Btn>
            </div>
          </div>
        </Panel>
      </div>
    </>
  );
}
