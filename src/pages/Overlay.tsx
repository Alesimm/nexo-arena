import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isTauri, startWindowDrag } from '../bridge/api';
import { scoutRiotAccounts, setDemo, type RiotAccountScout } from '../bridge/client';
import { useAwake } from '../core/awake';
import { isLoading, liveClock } from '../core/live';
import { computeStats } from '../core/stats';
import { detectMapId } from '../core/timers';
import { OVERLAY_CORNERS, type OverlayCorner, type OverlaySettings } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { focusMainWindow, pushOverlayConfig, refreshDesktopState, resetOverlayPos, setCompactMove, setHudMove, setOverlayMode, useDesktop } from '../desktop';
import { saveSettings, useApp } from '../store/store';
import { Avatar, playerName, reducedMotion, WinBar } from '../ui/bits';
import { BlitzBuildBoard } from '../ui/BlitzBuildBoard';
import { Btn, cx, hotkeyLabel, Switch } from '../ui/kit';
import { PorofessorCards } from '../ui/PorofessorCards';
import { ChampSelectBoard, LiveBar, LiveBoard, MyTiles, useLive } from '../ui/live';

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

const CORNER_ICON: Record<OverlayCorner, string> = {
  'top-left': '↖',
  'top-center': '⬆',
  'top-right': '↗',
  'bottom-left': '↙',
  'bottom-right': '↘',
};

const OVERLAY_TAB_KEY = 'nexo-arena/overlay-tab-v1';
type OverlayTab = 'scout' | 'match' | 'assist' | 'group';
const VALID_OV_TABS: OverlayTab[] = ['scout', 'match', 'assist', 'group'];

function readSavedOverlayTab(): OverlayTab {
  try {
    const raw = localStorage.getItem(OVERLAY_TAB_KEY) as OverlayTab | null;
    if (raw && VALID_OV_TABS.includes(raw)) return raw;
  } catch {
    /* ignorar */
  }
  return 'scout';
}

const AUG_TIER_COLOR: Record<string, string> = { S: 'tier-s', A: 'tier-a', B: 'tier-b', C: 'tier-c', D: 'tier-d', 'N/D': 'tier-c' };

function OverlayAugments({ scale, opacity = 1 }: { scale: number; opacity?: number }) {
  const desktop = useDesktop();
  const { data: champs } = useChampions();

  // Las cartas llegan solas cuando cambian; aquí solo se piden las que ya hubiera al abrir.
  useEffect(() => void refreshDesktopState(), []);

  const augs = desktop?.augments;
  if (!augs?.cards?.length) return null;
  const ver = champs?.version;

  return (
    <div className="ov-aug-strip" style={{ zoom: scale, opacity }}>
      {augs.cards.map((c) => {
        const extra = c as typeof c & { verdict?: string; lowSample?: boolean; estimated?: boolean };
        const unsure = extra.estimated || extra.lowSample;
        const tierTxt = unsure ? 'Sin muestra' : `Nota ${extra.tierLabel}`;
        const verdictTxt = unsure ? '' : (extra.verdict ?? '');
        return (
          <div
            key={`${c.slot}-${c.id}`}
            className={cx('ov-aug-pill compact', AUG_TIER_COLOR[extra.tierLabel] ?? 'tier-c', extra.estimated && 'est')}
            style={{ left: `${c.cx * 100}%` }}
          >
            {ver && augs.championId && <img src={img.square(ver, augs.championId)} width={18} height={18} alt="" />}
            <span className="ov-aug-copy">
              <b>{tierTxt}</b>
              <small>{verdictTxt || augs.championName || ''}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}

// Casi transparente en vez de invisible: así el navegador la mantiene dibujada y abrirla es inmediato.
const PANEL_HIDDEN: Keyframe = { opacity: 0.001, transform: 'translateY(10px) scale(.985)' };
const PANEL_SHOWN: Keyframe = { opacity: 1, transform: 'none' };

/**
 * Entrada y salida del panel. La ventana se conserva montada: al abrirla solo hay que mostrarla. Al
 * cerrarla, Rust espera a que termine la salida (`PANEL_EXIT_MS`) y entonces la oculta.
 */
function usePanelMotion(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const motion = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const first = !motion.current;
    motion.current?.cancel();
    const still = reducedMotion() || (first && !open);
    motion.current = ref.current?.animate(open ? [PANEL_HIDDEN, PANEL_SHOWN] : [first ? PANEL_HIDDEN : PANEL_SHOWN, PANEL_HIDDEN], {
      duration: still ? 0 : open ? 170 : 110,
      easing: open ? 'cubic-bezier(.2, .8, .2, 1)' : 'cubic-bezier(.4, 0, 1, 1)',
      fill: 'both',
    });
  }, [open]);
  return ref;
}

export function OverlayPage({ mode }: { mode: string }) {
  const app = useApp();
  const { bridge, view } = useLive();
  const [tab, setTabState] = useState<OverlayTab>(() => readSavedOverlayTab());
  const setTab = (next: OverlayTab) => {
    setTabState(next);
    try {
      localStorage.setItem(OVERLAY_TAB_KEY, next);
    } catch {
      /* ignorar */
    }
  };
  const [showOpts, setShowOpts] = useState(false);
  const [scouts, setScouts] = useState<Record<string, RiotAccountScout>>({});
  const [scouting, setScouting] = useState(false);
  const [targetOpponent, setTargetOpponent] = useState<Champ | null>(null);
  const [autoKeyDone, setAutoKeyDone] = useState<string | null>(null);
  const overlay = app.settings.overlay;
  const awake = useAwake();
  const desktop = useDesktop();
  const panelRef = usePanelMotion(!isTauri() || desktop?.overlay.mode === 'panel');

  const updateOverlay = (change: Partial<OverlaySettings>) => {
    const next = { ...overlay, ...change };
    saveSettings({ overlay: next });
    void pushOverlayConfig(next);
  };

  useEffect(() => {
    document.documentElement.classList.add('is-overlay');
    return () => document.documentElement.classList.remove('is-overlay');
  }, []);

  useEffect(() => {
    if (mode !== 'panel' && mode !== 'compact-move') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (mode === 'compact-move') void setCompactMove(false);
      else void setOverlayMode('auto');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  // Perfiles listos antes de abrir el panel: se piden al empezar la partida, dejando que la ventana
  // principal vaya primero para reutilizar su respuesta (caché de 10 min en Rust).
  const autoKey = mode === 'panel' && view && !view.demo ? `${bridge?.lcu.gameId ?? 'live'}-${view.live.players.length}` : null;
  useEffect(() => {
    if (!autoKey || autoKeyDone === autoKey || !view) return;
    const list = view.mapPairs
      .flatMap((p) => [p.blue, p.red])
      .filter((r): r is NonNullable<typeof r> => Boolean(r && r.p.riotId))
      .map((r) => ({ riotId: r.p.riotId, championKey: r.champ?.key }));
    if (!list.length) return;
    const run = () => {
      setAutoKeyDone(autoKey);
      setScouting(true);
      scoutRiotAccounts(list, app.settings.region)
        .then((res) => setScouts(res.results))
        // El panel vive toda la partida: un fallo puntual de red no puede dejarlo sin perfiles hasta el final.
        .catch(() => window.setTimeout(() => setAutoKeyDone(null), 20_000))
        .finally(() => setScouting(false));
    };
    if (awake) {
      run();
      return;
    }
    const id = window.setTimeout(run, 12_000);
    return () => window.clearTimeout(id);
  }, [autoKey, autoKeyDone, view, app.settings.region, awake]);

  // Cada apertura empieza sin el menú de opciones, y cada partida sin el rival elegido en la anterior.
  useEffect(() => {
    if (!awake) setShowOpts(false);
  }, [awake]);
  const gameId = bridge?.lcu.gameId ?? null;
  useEffect(() => setTargetOpponent(null), [gameId]);

  if (mode === 'augments') {
    return <OverlayAugments scale={overlay.scale} opacity={1} />;
  }

  if (mode === 'compact-move') {
    return (
      <div className="ov-compact moving" style={{ zoom: overlay.scale, opacity: 1 }}>
        <div
          className="ov-bar ov-drag"
          onMouseDown={(e) => {
            if (e.button === 0 && !(e.target as HTMLElement).closest('button, a, input, select')) startWindowDrag();
          }}
        >
          <span className="ov-clock">⠿ Arrastra este marcador</span>
          <Btn small kind="primary" onClick={() => setCompactMove(false)}>
            Fijar aquí
          </Btn>
        </div>
      </div>
    );
  }

  if (mode !== 'panel') {
    return (
      <div className={cx('ov-compact', overlay.corner.endsWith('left') && 'left', overlay.corner.endsWith('right') && 'right')} style={{ zoom: overlay.scale, opacity: 1 }}>
        {view ? (
          <LiveBar
            view={view}
            showGold={overlay.showGold}
            showObjectives={overlay.showObjectives}
            showCsGold={overlay.showCsGold !== false}
          />
        ) : (
          <div className="ov-bar">
            <span className="ov-clock">VeyraLoL</span>
            <span className="ov-gold">Esperando partida · {hotkeyLabel(overlay.hotkey)}</span>
          </div>
        )}
      </div>
    );
  }

  const allRows = view ? view.pairs.flatMap((p) => [p.blue, p.red]).filter((r): r is NonNullable<typeof r> => Boolean(r)) : [];
  const focusRow = view?.me ?? allRows[0];
  const focusPair = view?.pairs.find((p) => p.blue === focusRow || p.red === focusRow);
  const laneOpponent = targetOpponent ?? (focusPair ? (focusPair.blue === focusRow ? focusPair.red?.champ : focusPair.blue?.champ) : undefined);
  const myTeamId = focusRow?.p.team ?? 100;
  const allyChamps = allRows.filter((r) => r.p.team === myTeamId && r.champ).map((r) => r.champ as Champ);
  const enemyChamps = allRows.filter((r) => r.p.team !== myTeamId && r.champ).map((r) => r.champ as Champ);
  const mapId = detectMapId(view?.live.gameMode, bridge?.lcu.queueName);
  const scoutInput = allRows.filter((r) => r.p.riotId).map((r) => ({ riotId: r.p.riotId, championKey: r.champ?.key }));

  const runOverlayScout = () => {
    if (!scoutInput.length) return;
    setScouting(true);
    scoutRiotAccounts(scoutInput, app.settings.region)
      .then((res) => setScouts(res.results))
      .catch(() => null)
      .finally(() => setScouting(false));
  };

  return (
    <div ref={panelRef} className="ov-panel" style={{ zoom: overlay.scale }}>
      <header
        className="ov-head"
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target as HTMLElement).closest('button, a, input, select, .segmented')) startWindowDrag();
        }}
      >
        <img className="brand-logo sm" src="./logo-64.webp" width={24} height={24} alt="" />
        <strong>{view ? liveClock(view.live) : 'VeyraLoL'}</strong>
        <div className="segmented">
          <button type="button" className={cx('row gap-s center-y', tab === 'scout' && 'on')} onClick={() => setTab('scout')}>
            <svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zm-5.8 9c0-3.2 2.6-5.8 5.8-5.8s5.8 2.6 5.8 5.8M17 11a3 3 0 1 0-1-5.8M20.8 20c0-2.7-1.6-4.9-3.8-5.6" /></svg>
            <span>Jugadores</span>
          </button>
          <button type="button" className={cx('row gap-s center-y', tab === 'match' && 'on')} onClick={() => setTab('match')}>
            <svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h4l2.8-7.5 4.4 15L17 12h4" /></svg>
            <span>Marcador</span>
          </button>
          <button type="button" className={cx('row gap-s center-y', tab === 'assist' && 'on')} onClick={() => setTab('assist')}>
            <svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2.5 19.5 8 16.5 20.5h-9L4.5 8 12 2.5z" /></svg>
            <span>Build</span>
          </button>
          <button type="button" className={cx('row gap-s center-y', tab === 'group' && 'on')} onClick={() => setTab('group')}>
            <svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 4h8v5a4 4 0 0 1-8 0zM12 13v5m-3.5 2h7" /></svg>
            <span>Grupo</span>
          </button>
        </div>
        <span className="ov-hint" title="Arrastra desde esta barra para mover el panel">
          {scouting ? 'Actualizando perfiles…' : hotkeyLabel(overlay.hotkey)}
        </span>
        {view && !view.demo && scoutInput.length > 0 && (
          <Btn small kind="ghost" onClick={runOverlayScout} disabled={scouting} title="Actualizar perfiles y rangos">
            {scouting ? '…' : '↻'}
          </Btn>
        )}
        <Btn small kind={showOpts ? 'primary' : 'default'} onClick={() => setShowOpts((v) => !v)}>
          Opciones
        </Btn>
        <Btn small onClick={() => focusMainWindow('vivo')}>
          Abrir app
        </Btn>
        <button type="button" className="icon-btn" aria-label="Cerrar" onClick={() => setOverlayMode('auto')}>
          ✕
        </button>
      </header>
      {showOpts && (
        <div className="ov-opts">
          <Switch label="Mostrar marcador arriba" checked={overlay.autoShow} onChange={(autoShow) => updateOverlay({ autoShow })} />
          <div className="row gap-s wrap center-y">
            <small className="muted">Posición:</small>
            {OVERLAY_CORNERS.map((c) => (
              <Btn key={c} small kind={overlay.corner === c ? 'primary' : 'ghost'} onClick={() => updateOverlay({ corner: c, autoShow: true })}>
                {CORNER_ICON[c]}
              </Btn>
            ))}
            <Btn small onClick={() => setCompactMove(true)}>
              Mover marcador con ratón
            </Btn>
            <Btn small kind="ghost" onClick={() => resetOverlayPos()}>
              Centrar panel
            </Btn>
          </div>
          <div className="row gap wrap center-y">
            <Btn small kind={overlay.showGold ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showGold: !overlay.showGold })}>
              Oro: {overlay.showGold ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind={overlay.showObjectives ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showObjectives: !overlay.showObjectives })}>
              Objetivos: {overlay.showObjectives ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind={overlay.showTimers !== false ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showTimers: overlay.showTimers === false })}>
              Timers: {overlay.showTimers !== false ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind={overlay.showCsGold !== false ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showCsGold: overlay.showCsGold === false })}>
              CS/Oro: {overlay.showCsGold !== false ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind={overlay.showBackAdvice !== false ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showBackAdvice: overlay.showBackAdvice === false })}>
              Back: {overlay.showBackAdvice !== false ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind={overlay.showJunglePath !== false ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showJunglePath: overlay.showJunglePath === false })}>
              Jungla: {overlay.showJunglePath !== false ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind={overlay.showSkillGlow !== false ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showSkillGlow: overlay.showSkillGlow === false, showSkillHint: overlay.showSkillGlow === false })}>
              Sugerencia Q/W/E/R: {overlay.showSkillGlow !== false ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind={overlay.showMinimapTimers !== false ? 'primary' : 'ghost'} onClick={() => updateOverlay({ showMinimapTimers: overlay.showMinimapTimers === false })}>
              Minimapa: {overlay.showMinimapTimers !== false ? 'Sí' : 'No'}
            </Btn>
            <Btn small kind="primary" onClick={() => void setHudMove(true)} title="También con Ctrl + Shift + M durante la partida">
              Mover elementos del HUD
            </Btn>
          </div>
        </div>
      )}
      <div className="ov-body">
        {tab === 'group' ? (
          <GroupTab />
        ) : tab === 'assist' ? (
          focusRow?.champ ? (
            <BlitzBuildBoard
              champ={focusRow.champ}
              allyChamps={allyChamps}
              enemyChamps={enemyChamps}
              laneOpponent={laneOpponent}
              mapId={mapId}
              queueName={bridge?.lcu.queueName}
              position={focusRow.p.position}
              live={Boolean(view?.me)}
              keystone={view?.live.active?.keystone}
              ownedIds={view?.me?.p.items?.flatMap((it) => Array.from({ length: Math.max(1, it.count) }, () => it.id))}
              gameTime={isLoading(view?.live) ? undefined : view?.live.gameTime}
              loading={isLoading(view?.live)}
              currentCs={focusRow.p.cs}
              compact
            />
          ) : (
            <div className="live-wait">
              <h2>Asistente en espera</h2>
              <p>Al entrar en partida verás aquí tu build recomendada, runas meta y meta de CS/min.</p>
            </div>
          )
        ) : view ? (
          tab === 'scout' ? (
            <PorofessorCards
              view={view}
              scouts={scouts}
              onSelectOpponent={(ch) => {
                setTargetOpponent(ch);
                setTab('assist');
              }}
            />
          ) : (
            <>
              <MyTiles view={view} />
              <LiveBoard view={view} dense scouts={scouts} />
            </>
          )
        ) : bridge?.champSelect ? (
          <ChampSelectBoard cs={bridge.champSelect} dense scouts={scouts} />
        ) : (
          <div className="live-wait">
            <h2>Sin partida en curso</h2>
            <p>{bridge?.lcu.connected ? 'El cliente está conectado. El panel se llenará al cargar la partida.' : 'Abre League of Legends y entra a una partida para ver aquí a los jugadores.'}</p>
            <Btn kind="primary" onClick={() => setDemo(true)}>
              Ver una partida simulada
            </Btn>
          </div>
        )}
      </div>
    </div>
  );
}
