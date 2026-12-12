import { useEffect, useMemo, useState } from 'react';
import { PHASE_LABEL, setDemo } from '../bridge/client';
import { clock } from '../core/live';
import { computeStats } from '../core/stats';
import { focusMainWindow, setOverlayMode, useDesktop } from '../desktop';
import { useApp } from '../store/store';
import { Avatar, playerName, WinBar } from '../ui/bits';
import { Btn, cx, Empty, navigate, Panel } from '../ui/kit';
import { LiveBanner } from '../ui/LiveBanner';
import { ChampSelectBoard, LiveBar, LiveBoard, MyTiles, ObjectiveFeed, useLive } from '../ui/live';

const hotkeyLabel = (accelerator: string) => accelerator.replace('Control', 'Ctrl').replace(/\+/g, ' + ').replace('Space', 'Espacio');

// ───────────────────────── Pantalla «En vivo» ─────────────────────────

export function LivePage() {
  const app = useApp();
  const desktop = useDesktop();
  const { bridge, view } = useLive();
  const overlay = app.settings.overlay;

  if (!bridge) {
    return (
      <>
        <header className="page-head">
          <div>
            <h1>En vivo</h1>
            <p className="muted">El marcador de la partida mientras se juega, con los datos de tu grupo.</p>
          </div>
        </header>
        <Empty title="Disponible en la app de escritorio">Para leer la partida en curso la app tiene que estar abierta en el mismo PC que el juego. Descarga el ejecutable desde Releases o arranca con «npm run app».</Empty>
      </>
    );
  }

  if (!view && bridge.champSelect) {
    return (
      <>
        <header className="page-head">
          <div>
            <h1>Selección de campeones</h1>
            <p className="muted">Vista previa antes de cargar la partida, con vetos y etiquetas del grupo.</p>
          </div>
          {desktop && overlay.enabled && <Btn onClick={() => setOverlayMode('panel')}>Abrir overlay</Btn>}
        </header>
        <ChampSelectBoard cs={bridge.champSelect} />
      </>
    );
  }

  if (!view) {
    const { lcu } = bridge;
    return (
      <>
        <header className="page-head">
          <div>
            <h1>En vivo</h1>
            <p className="muted">El marcador de la partida mientras se juega, con los datos de tu grupo.</p>
          </div>
        </header>
        <LiveBanner action />
        <section className="live-wait">
          <span className={cx('live-wait-dot', lcu.connected && 'on')} aria-hidden="true" />
          <h2>{lcu.connected ? 'Esperando a que empiece la partida' : 'Abre League of Legends'}</h2>
          <p>
            {lcu.connected
              ? `Cliente conectado${lcu.me ? ` como ${lcu.me}` : ''} · ${PHASE_LABEL[lcu.phase] ?? lcu.phase}. En cuanto cargue la partida, esta pantalla se llena sola.`
              : 'Cuando el cliente esté abierto en este PC, la app lo detecta sola. No hace falta configurar nada.'}
          </p>
          <div className="row gap wrap center">
            <Btn kind="primary" onClick={() => setDemo(true)}>
              Ver una partida simulada
            </Btn>
            <Btn onClick={() => navigate('ajustes/overlay')}>Configurar el overlay</Btn>
          </div>
        </section>
        <div className="grid-3">
          <Panel title="Marcador línea a línea">
            <p className="muted">Cada jugador frente a su rival: KDA, súbditos por minuto, objetos y la diferencia de oro entre ambos.</p>
          </Panel>
          <Panel title="Datos de tu grupo">
            <p className="muted">Quién es quién según su Riot ID, sus puntos internos y cómo le va con ese campeón en vuestras partidas.</p>
          </Panel>
          <Panel title="Dentro del juego">
            <p className="muted">
              {desktop ? `Pulsa ${hotkeyLabel(overlay.hotkey)} durante la partida para abrir el panel sobre el juego.` : 'Con la app de escritorio, un atajo abre el panel sobre el juego.'}
            </p>
          </Panel>
        </div>
      </>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1>En vivo</h1>
          <p className="muted">
            {view.demo ? 'Partida simulada para probar el panel: no cuenta para la clasificación.' : `${view.matched} de ${view.live.players.length} jugadores reconocidos por su Riot ID.`}
          </p>
        </div>
        <div className="row gap wrap">
          {desktop && overlay.enabled && <Btn onClick={() => setOverlayMode('panel')}>Abrir overlay</Btn>}
          {view.demo ? (
            <Btn onClick={() => setDemo(false)}>Detener simulación</Btn>
          ) : (
            !app.pending && (
              <Btn kind="primary" onClick={() => navigate('partida')}>
                Registrar esta partida
              </Btn>
            )
          )}
        </div>
      </header>
      <MyTiles view={view} />
      <LiveBoard view={view} />
      <div className="grid-2 wide-left">
        <Panel title="Objetivos">
          <ObjectiveFeed live={view.live} />
        </Panel>
        <Panel title="Qué se muestra">
          <p className="muted">Solo lo que el propio juego enseña en su marcador. La app no calcula temporizadores de enemigos ni revela nada oculto, y nunca actúa por ti.</p>
          <p className="muted">El oro es una estimación a partir de los objetos comprados.</p>
        </Panel>
      </div>
    </>
  );
}

// ───────────────────────── Overlay (ventana sobre el juego) ─────────────────────────

function GroupTab() {
  const app = useApp();
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const top = app.players.slice().sort((a, b) => b.rating - a.rating).slice(0, 8);
  if (!top.length) return <p className="muted">Aún no hay jugadores en el grupo.</p>;
  return (
    <table className="table">
      <tbody>
        {top.map((p, i) => {
          const s = stats.get(p.id)!;
          return (
            <tr key={p.id}>
              <td className="num muted">{i + 1}</td>
              <td>
                <span className="row gap-s center-y">
                  <Avatar player={p} size={24} /> {playerName(p)}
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
  );
}

export function OverlayPage({ mode }: { mode: string }) {
  const app = useApp();
  const { bridge, view } = useLive();
  const [tab, setTab] = useState<'match' | 'group'>('match');
  const overlay = app.settings.overlay;

  useEffect(() => {
    document.documentElement.classList.add('is-overlay');
    return () => document.documentElement.classList.remove('is-overlay');
  }, []);

  useEffect(() => {
    if (mode !== 'panel') return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && void setOverlayMode('auto');
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  if (mode !== 'panel') {
    return (
      <div className={cx('ov-compact', overlay.corner.endsWith('left') && 'left', overlay.corner.endsWith('right') && 'right')} style={{ zoom: overlay.scale }}>
        {view ? (
          <LiveBar view={view} showGold={overlay.showGold} showObjectives={overlay.showObjectives} />
        ) : (
          <div className="ov-bar">
            <span className="ov-clock">Nexo Arena</span>
            <span className="ov-gold">Esperando partida · {hotkeyLabel(overlay.hotkey)}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="ov-panel" style={{ zoom: overlay.scale }}>
      <header className="ov-head">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="14" height="14">
            <path d="M12 3 20 12 12 21 4 12z" fill="#fff" />
          </svg>
        </span>
        <strong>{app.settings.groupName}</strong>
        <div className="segmented">
          <button type="button" className={cx(tab === 'match' && 'on')} onClick={() => setTab('match')}>
            Partida
          </button>
          <button type="button" className={cx(tab === 'group' && 'on')} onClick={() => setTab('group')}>
            Grupo
          </button>
        </div>
        <span className="ov-hint">
          {view ? clock(view.live.gameTime) : ''} · {hotkeyLabel(overlay.hotkey)} o Esc para cerrar
        </span>
        <Btn small onClick={() => focusMainWindow('vivo')}>
          Abrir app
        </Btn>
        <button type="button" className="icon-btn" aria-label="Cerrar" onClick={() => setOverlayMode('auto')}>
          ✕
        </button>
      </header>
      <div className="ov-body">
        {tab === 'group' ? (
          <GroupTab />
        ) : view ? (
          <>
            <MyTiles view={view} />
            <LiveBoard view={view} dense />
          </>
        ) : bridge?.champSelect ? (
          <ChampSelectBoard cs={bridge.champSelect} dense />
        ) : (
          <div className="live-wait">
            <h2>Sin partida en curso</h2>
            <p>{bridge?.lcu.connected ? 'El cliente está conectado. El marcador aparecerá al cargar la partida.' : 'Abre League of Legends y entra a una partida para ver el marcador aquí.'}</p>
            <Btn kind="primary" onClick={() => setDemo(true)}>
              Ver una partida simulada
            </Btn>
          </div>
        )}
      </div>
    </div>
  );
}
