import { useEffect, useMemo, useRef, useState } from 'react';
import { startWindowDrag } from '../bridge/api';
import { fetchOpggBuild, PHASE_LABEL, scoutRiotAccounts, setDemo, type RiotAccountScout } from '../bridge/client';
import { classifyMatchWorth, clock, csPerMin } from '../core/live';
import { computeStats } from '../core/stats';
import {
  computeBackAdvice,
  computeInhibTimers,
  computeJunglePath,
  computeLolHudGeometry,
  computeMapTimers,
  computeNextBuyTarget,
  computeNextSkillKey,
  detectMapId,
  fmtTimer,
} from '../core/timers';
import { OVERLAY_CORNERS, type OverlayCorner, type OverlaySettings } from '../core/types';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useMetaData } from '../data/meta';
import { focusMainWindow, previewHudOverlay, pushOverlayConfig, refreshDesktopState, resetOverlayPos, setCompactMove, setHudMove, setOverlayMode, playAlertSound, useDesktop } from '../desktop';
import { saveSettings, useApp } from '../store/store';
import { Avatar, playerName, WinBar } from '../ui/bits';
import { BlitzBuildBoard } from '../ui/BlitzBuildBoard';
import { Btn, cx, Empty, navigate, Panel, Segmented, Switch } from '../ui/kit';
import { LiveBanner } from '../ui/LiveBanner';
import { ChampSuggestions } from '../ui/ChampSuggestions';
import { PorofessorCards } from '../ui/PorofessorCards';
import { BlitzMatchCards, ChampSelectBoard, LiveBar, LiveBoard, MyTiles, ObjectiveFeed, useLive } from '../ui/live';

const hotkeyLabel = (accelerator: string) => accelerator.replace('Control', 'Ctrl').replace(/\+/g, ' + ').replace('Space', 'Espacio');

// ───────────────────────── Pantalla «En vivo» ─────────────────────────

export function LivePage() {
  const app = useApp();
  const desktop = useDesktop();
  const { bridge, view } = useLive();
  const overlay = app.settings.overlay;
  const [scouts, setScouts] = useState<Record<string, RiotAccountScout>>({});
  const [scouting, setScouting] = useState(false);
  const [scoutMsg, setScoutMsg] = useState<string | null>(null);
  const [liveLayout, setLiveLayout] = useState<'poro' | 'cards' | 'board'>('poro');
  const [csTab, setCsTab] = useState<'picks' | 'lobby' | 'build'>('picks');
  const [showPrePicks, setShowPrePicks] = useState(false);
  const { data: allChamps } = useChampions();

  const runScout = (players: { riotId: string; championKey?: string; puuid?: string }[]) => {
    setScouting(true);
    setScoutMsg(null);
    scoutRiotAccounts(players, app.settings.region)
      .then((res) => {
        setScouts(res.results);
        setScoutMsg(res.warning ?? `Cuentas analizadas (${Object.keys(res.results).length}).`);
      })
      .catch((e: Error) => setScoutMsg(e.message))
      .finally(() => setScouting(false));
  };

  // Auto-scouting sin clave de API al entrar en partida real cuando el cliente de LoL está abierto.
  const autoKey = view && !view.demo && bridge?.lcu.connected ? `${bridge.lcu.gameId ?? 'live'}-${view.live.players.length}` : null;
  const [autoDone, setAutoDone] = useState<string | null>(null);
  useEffect(() => {
    if (!autoKey || autoDone === autoKey || !view) return;
    const list = view.pairs
      .flatMap((p) => [p.blue, p.red])
      .filter((r): r is NonNullable<typeof r> => Boolean(r && r.p.riotId))
      .map((r) => ({ riotId: r.p.riotId, championKey: r.champ?.key }));
    if (!list.length) return;
    setAutoDone(autoKey);
    scoutRiotAccounts(list, app.settings.region)
      .then((res) => setScouts(res.results))
      // Si falla (cliente ocupado o sin red) se vuelve a intentar al cabo de 20 s.
      .catch(() => window.setTimeout(() => setAutoDone(null), 20_000));
  }, [autoKey, autoDone, view, app.settings.region]);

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
    const cs = bridge.champSelect;
    const csPlayers = [...cs.myTeam, ...cs.theirTeam]
      .filter((m) => m.riotId || m.puuid)
      .map((m) => ({ riotId: m.riotId, championKey: m.championKey, puuid: m.puuid }));
    const meSlot = cs.myTeam.find((m) => cs.localCellId != null && m.cellId === cs.localCellId);
    const meChamp = meSlot?.championKey && allChamps ? allChamps.byKey[meSlot.championKey] : undefined;
    const allyChamps = allChamps ? cs.myTeam.map((m) => (m.championKey ? allChamps.byKey[m.championKey] : undefined)).filter((c): c is Champ => Boolean(c)) : [];
    const enemyChamps = allChamps ? cs.theirTeam.map((m) => (m.championKey ? allChamps.byKey[m.championKey] : undefined)).filter((c): c is Champ => Boolean(c)) : [];
    const activeTab = csTab === 'build' && !meChamp ? 'picks' : csTab;

    return (
      <>
        <header className="page-head">
          <div>
            <h1>Selección de campeones</h1>
            <p className="muted">Sugerencias de pick según el meta actual, sinergias, tus maestrías y análisis de sala.</p>
          </div>
          <div className="row gap wrap center-y">
            <Segmented
              value={activeTab}
              onChange={setCsTab}
              options={[
                { value: 'picks', label: 'Sugerencias' },
                { value: 'lobby', label: 'Sala y cuentas' },
                ...(meChamp ? [{ value: 'build' as const, label: `Build · ${meChamp.name}` }] : []),
              ]}
            />
            {csPlayers.length > 0 && (
              <Btn onClick={() => runScout(csPlayers)} disabled={scouting}>
                {scouting ? 'Analizando…' : 'Analizar cuentas'}
              </Btn>
            )}
            {desktop && overlay.enabled && <Btn onClick={() => setOverlayMode('panel')}>Abrir overlay</Btn>}
          </div>
        </header>
        {scoutMsg && <div className="notice">{scoutMsg}</div>}
        {activeTab === 'picks' && <ChampSuggestions cs={cs} />}
        {activeTab === 'lobby' && <ChampSelectBoard cs={cs} scouts={scouts} />}
        {activeTab === 'build' && meChamp && (
          <BlitzBuildBoard
            champ={meChamp}
            allyChamps={allyChamps}
            enemyChamps={enemyChamps}
            mapId={cs.benchEnabled || cs.gameMode === 'ARAM' ? 12 : 11}
            queueName={cs.queueName ?? bridge.lcu.queueName}
            position={meSlot?.position}
            compact
          />
        )}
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
            <Btn kind="primary" onClick={() => setShowPrePicks((v) => !v)}>
              {showPrePicks ? 'Ocultar recomendador de picks' : '✨ Recomendador de picks (mi cuenta y línea)'}
            </Btn>
            <Btn onClick={() => setDemo(true)}>Ver una partida simulada</Btn>
            <Btn onClick={() => navigate('ajustes/overlay')}>Configurar el overlay</Btn>
          </div>
        </section>
        {showPrePicks && <ChampSuggestions />}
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

  const allRows = view.pairs.flatMap((p) => [p.blue, p.red]).filter((r): r is NonNullable<typeof r> => Boolean(r));
  const focusRow = view.me ?? allRows[0];
  const focusPair = view.pairs.find((p) => p.blue === focusRow || p.red === focusRow);
  const laneOpponent = focusPair ? (focusPair.blue === focusRow ? focusPair.red?.champ : focusPair.blue?.champ) : undefined;
  const myTeamId = focusRow?.p.team ?? 100;
  const allyChamps = allRows.filter((r) => r.p.team === myTeamId && r.champ).map((r) => r.champ as Champ);
  const enemyChamps = allRows.filter((r) => r.p.team !== myTeamId && r.champ).map((r) => r.champ as Champ);
  const mapId = view.live.gameMode === 'ARAM' ? 12 : 11;
  const scoutInput = allRows.filter((r) => r.p.riotId).map((r) => ({ riotId: r.p.riotId, championKey: r.champ?.key }));
  const liveClass = view.demo
    ? null
    : classifyMatchWorth(
        { isCustom: bridge.lcu.isCustom, queueId: bridge.lcu.queueId, queueName: bridge.lcu.queueName, players: view.live.players },
        app.players,
      );

  return (
    <>
      <header className="page-head">
        <div>
          <div className="row gap-s center-y wrap">
            <h1>En vivo</h1>
            {liveClass && (
              <span className={cx('scout-tag', liveClass.visibility === 'private' ? 'good' : 'info')}>
                {liveClass.label}
              </span>
            )}
          </div>
          <p className="muted">
            {view.demo
              ? 'Partida simulada para probar el panel: no cuenta para la clasificación.'
              : `${view.matched} de ${view.live.players.length} jugadores reconocidos por su Riot ID.`}
          </p>
        </div>
        <div className="row gap wrap">
          <Segmented
            value={liveLayout}
            onChange={setLiveLayout}
            options={[
              { value: 'poro', label: 'Tarjetas 5v5' },
              { value: 'cards', label: 'Skins' },
              { value: 'board', label: 'Marcador' },
            ]}
          />
          {!view.demo && scoutInput.length > 0 && (
            <Btn onClick={() => runScout(scoutInput)} disabled={scouting}>
              {scouting ? 'Analizando…' : 'Analizar cuentas'}
            </Btn>
          )}
          {desktop && overlay.enabled && <Btn onClick={() => setOverlayMode('panel')}>Abrir overlay</Btn>}
          {view.demo ? (
            <Btn onClick={() => setDemo(false)}>Detener simulación</Btn>
          ) : (
            !app.pending && liveClass?.visibility === 'private' && (
              <Btn kind="primary" onClick={() => navigate('partida')}>
                Registrar esta partida
              </Btn>
            )
          )}
        </div>
      </header>
      {scoutMsg && <div className="notice">{scoutMsg}</div>}
      <MyTiles view={view} />
      {liveLayout === 'poro' ? (
        <PorofessorCards view={view} scouts={scouts} />
      ) : liveLayout === 'cards' ? (
        <BlitzMatchCards view={view} scouts={scouts} />
      ) : (
        <LiveBoard view={view} scouts={scouts} />
      )}
      {focusRow?.champ && (
        <BlitzBuildBoard
          champ={focusRow.champ}
          allyChamps={allyChamps}
          enemyChamps={enemyChamps}
          laneOpponent={laneOpponent}
          mapId={mapId}
          queueName={bridge.lcu.queueName}
          position={focusRow.p.position}
          gameTime={view.live.gameTime}
          currentCs={focusRow.p.cs}
        />
      )}
      <div className="grid-2 wide-left">
        <Panel title="Objetivos">
          <ObjectiveFeed live={view.live} myTeam={view.myTeam} hasMe={Boolean(view.me)} />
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

  useEffect(() => {
    void refreshDesktopState();
    const id = window.setInterval(() => void refreshDesktopState(), 350);
    return () => window.clearInterval(id);
  }, []);

  const augs = desktop?.augments;
  if (!augs?.cards?.length) return null;
  const ver = champs?.version;

  return (
    <div className="ov-aug-strip" style={{ zoom: scale, opacity }}>
      {augs.cards.map((c) => {
        const extra = c as typeof c & { verdict?: string; lowSample?: boolean; estimated?: boolean };
        const unsure = extra.estimated || extra.lowSample;
        const tierTxt = unsure ? 'Sin muestra' : `Tier ${extra.tierLabel}`;
        const verdictTxt = unsure ? '' : (extra.verdict ?? '');
        return (
          <div
            key={`${c.slot}-${c.id}`}
            className={cx('ov-aug-pill compact', AUG_TIER_COLOR[extra.tierLabel] ?? 'tier-c', c.bestPick && 'best', extra.estimated && 'est')}
            style={{ left: `${c.cx * 100}%` }}
          >
            {ver && augs.championId && <img src={img.square(ver, augs.championId)} width={18} height={18} alt="" />}
            <span className="ov-aug-copy">
              <b>{tierTxt}</b>
              <small>{verdictTxt || augs.championName || ''}</small>
            </span>
            {c.bestPick && <em className="ov-aug-best">MEJOR</em>}
          </div>
        );
      })}
    </div>
  );
}

const ARAM_RELIC_SPOTS = [
  { id: 'relic-b1', x: 0.25, y: 0.74 },
  { id: 'relic-b2', x: 0.40, y: 0.59 },
  { id: 'relic-r1', x: 0.60, y: 0.41 },
  { id: 'relic-r2', x: 0.75, y: 0.26 },
];

const SR_PIT_SPOTS = {
  dragon: { x: 0.67, y: 0.69 },
  baron: { x: 0.34, y: 0.27 },
};

function PinIcon({ kind }: { kind: 'heal' | 'dragon' | 'baron' | 'inhib' }) {
  if (kind === 'heal') {
    return (
      <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M5 1.5h2v3.5h3.5v2H7v3.5H5V7H1.5V5H5z" fill="currentColor" />
      </svg>
    );
  }
  if (kind === 'dragon') {
    return (
      <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
        <path
          d="M6.4 1C6.2 2.8 4.4 3.6 3.7 5.2c-.5 1-.4 2.1.2 3.1C4.5 9.3 5.5 10 6.8 10c1.9 0 3.2-1.4 3.2-3.3 0-1.9-1.1-3.1-2-4-.1.8-.5 1.3-1 1.6.1-1.3-.1-2.4-.6-3.3Z"
          fill="currentColor"
        />
      </svg>
    );
  }
  if (kind === 'baron') {
    return (
      <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M1.5 9.5 1 3.8l2.8 2.2L6 2.2 8.2 6 11 3.8l-.5 5.7h-9Z" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M6 1.2 10.5 3.8v4.4L6 10.8 1.5 8.2V3.8L6 1.2Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function shortItemName(name: string): string {
  const clean = name.trim();
  return clean.length > 18 ? `${clean.slice(0, 17)}…` : clean;
}

function OverlayHud({ overlay, onUpdate }: { overlay: OverlaySettings; onUpdate: (change: Partial<OverlaySettings>) => void }) {
  const desktop = useDesktop();
  const { bridge, view } = useLive();
  const { data: champs } = useChampions();
  const { data: meta } = useMetaData(champs?.version ?? null);
  const [skillOrder, setSkillOrder] = useState<string[] | null>(null);
  const [skillPriority, setSkillPriority] = useState<('Q' | 'W' | 'E')[]>(['Q', 'W', 'E']);
  const [recItemIds, setRecItemIds] = useState<number[]>([]);
  const [vp, setVp] = useState<{ w: number; h: number }>(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [dragMm, setDragMm] = useState<{ dx: number; dy: number } | null>(null);
  const [dragSkill, setDragSkill] = useState<{ dx: number; dy: number } | null>(null);

  useEffect(() => {
    void refreshDesktopState();
    const id = window.setInterval(() => void refreshDesktopState(), 1000);
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const isMoving = Boolean(desktop?.hudMoving);
  const isPreview = (Boolean(desktop?.hudPreview) || isMoving) && !view;
  const allRows = view ? view.pairs.flatMap((p) => [p.blue, p.red]).filter((r): r is NonNullable<typeof r> => Boolean(r)) : [];
  const focusRow = view?.me ?? allRows[0];
  const champ = focusRow?.champ;
  const mapId = detectMapId(view?.live.gameMode, bridge?.lcu.queueName);
  const isAram = mapId === 12;
  const role = (focusRow?.p.position ?? 'MID').toUpperCase();
  const isJungle = !isAram && role === 'JUNGLE';
  const queueName = bridge?.lcu.queueName ?? null;
  const buildKey = champ ? `${champ.id}:${role}:${mapId}:${queueName}` : null;

  useEffect(() => {
    if (!champ || !buildKey) {
      setSkillOrder(null);
      setSkillPriority(['Q', 'W', 'E']);
      setRecItemIds([]);
      return;
    }
    let alive = true;
    // Mismos parámetros que el panel de build: una sola descarga y el mismo orden de habilidades.
    const modeParam = queueName ?? (isAram ? 'ARAM' : 'Solo/Dúo');
    void fetchOpggBuild(champ.id, focusRow?.p.position ?? 'MID', modeParam, champ.key)
      .then((res) => {
        if (!alive || !res) return;
        if (res.skills) {
          const ord = Array.isArray(res.skills.order) ? res.skills.order : [];
          setSkillOrder(ord.length ? ord : null);
          const pri = Array.isArray(res.skills.priority) ? res.skills.priority : [];
          if (pri.length >= 3) setSkillPriority([pri[0], pri[1], pri[2]]);
        }
        const rawIds = [
          ...(res.boots?.ids ?? []),
          ...(res.core?.ids ?? []),
          ...(res.extraItems ?? []),
        ].filter((id) => Number.isFinite(id) && id > 0);
        setRecItemIds(Array.from(new Set(rawIds)));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [buildKey, champ, isAram, role, queueName]);

  const isArenaMode = String(view?.live.gameMode ?? '').toUpperCase() === 'CHERRY' || String(bridge?.lcu.queueName ?? '').toUpperCase().includes('ARENA');
  const objs = view?.live.objectives;
  const timers = isArenaMode
    ? []
    : computeMapTimers({
        gameTime: view?.live.gameTime ?? 265,
        mapId,
        heraldsTaken: !isAram && view ? view.live.teams.blue.heralds + view.live.teams.red.heralds : 0,
        grubsTaken: !isAram && view ? view.live.teams.blue.grubs + view.live.teams.red.grubs : 0,
        soulTaken: !isAram && view ? [view.live.teams.blue, view.live.teams.red].some((team) => team.dragons.filter((d) => d !== 'Elder').length >= 4) : false,
        lastDragonKillAt: objs?.lastDragonKillAt ?? null,
        lastBaronKillAt: objs?.lastBaronKillAt ?? null,
      });

  // Aviso sonoro una vez por aparición, 30 s antes de Dragón y del objetivo superior.
  const warned = useRef(new Set<string>());
  const soundOn = overlay.objectiveSound === true && Boolean(view) && !isAram;
  const dueKey = soundOn
    ? timers
        .filter((t) => ['dragon', 'grubs', 'herald', 'baron'].includes(t.id) && t.remainingSec > 20 && t.remainingSec <= 30)
        .map((t) => `${t.id}:${Math.round(((view?.live.gameTime ?? 0) + t.remainingSec) / 10)}`)
        .join('|')
    : '';
  useEffect(() => {
    const fresh = dueKey.split('|').filter((k) => k && !warned.current.has(k));
    if (!fresh.length) return;
    fresh.forEach((k) => warned.current.add(k));
    void playAlertSound();
  }, [dueKey]);

  const showSkill = overlay.showSkillGlow !== false || isPreview || isMoving;
  const showMinimap = (overlay.showMinimapTimers !== false && overlay.showTimers !== false) || isPreview || isMoving;
  const showCs = (!isAram && overlay.showCsGold !== false) || isPreview || isMoving;
  const showBack = !isAram && (overlay.showBackAdvice !== false || isPreview);
  const showJungle = !isAram && overlay.showJunglePath !== false && isJungle;
  if (!showSkill && !showMinimap && !showCs && !showBack && !showJungle) return null;

  const lolHud = desktop?.lolHud;
  const effectiveFlip = overlay.minimapSide === 'left' || (overlay.minimapSide !== 'right' && Boolean(lolHud?.minimapFlip));
  const geom = computeLolHudGeometry(vp.w, vp.h, {
    globalScale: lolHud?.globalScale ?? 0.5,
    minimapScale: lolHud?.minimapScale ?? 1.0,
    minimapFlip: effectiveFlip,
  });

  const skillOffX = (overlay.skillOffsetX ?? 0) + (dragSkill?.dx ?? 0);
  const skillOffY = (overlay.skillOffsetY ?? 0) - (dragSkill?.dy ?? 0);
  const mmOffX = (overlay.minimapOffsetX ?? 0) + (dragMm?.dx ?? 0);
  const mmOffY = (overlay.minimapOffsetY ?? 0) - (dragMm?.dy ?? 0);

  const gameTime = view?.live.gameTime ?? 265;
  const level = view?.live.active?.level ?? focusRow?.p.level ?? (isPreview ? 6 : 1);
  const gold = view?.live.active?.gold ?? (isPreview ? 1450 : 0);
  const abilities = view?.live.active?.abilities ?? null;
  // Solo se muestra el brillo cuando hay puntos sin gastar (o en vista previa / calibración).
  const nextSkill =
    isPreview || isMoving
      ? { key: 'R' as const, urgentR: true, reason: isMoving ? 'Mover Q/W/E/R' : 'Vista previa · Niv. 6' }
      : computeNextSkillKey(level, skillOrder, skillPriority, abilities, champ?.id);

  const aramTimer = isAram ? timers[0] : null;
  const dragonTimer = !isAram ? timers.find((t) => t.id === 'dragon') : null;
  const baronTimer = !isAram ? timers.find((t) => t.id === 'baron' || t.id === 'herald' || t.id === 'grubs') : null;
  const inhibTimers = !isAram && !isArenaMode ? computeInhibTimers(gameTime, objs?.inhibsDown) : [];

  const ownedItemIds = (focusRow?.p.items ?? []).map((it) => it.id).filter((id) => id > 0);
  const nextBuy =
    !isAram && !isArenaMode
      ? computeNextBuyTarget(gold, recItemIds, ownedItemIds, meta?.itemsById)
      : null;

  const csRate = showCs && !isArenaMode ? csPerMin(focusRow?.p.cs ?? (isPreview || isMoving ? 34 : 0), gameTime) : null;
  const back = showBack && !isArenaMode ? computeBackAdvice({ gameTime, gold, mapId, role }) : null;
  const junglePlan = showJungle && !isArenaMode && gameTime < 240 ? computeJunglePath(champ?.tags ?? []) : null;

  const targetSlot = nextSkill ? geom.skillSlots[nextSkill.key] : null;
  const mmInner = geom.minimap.inner;
  const mmLeft = mmInner.left + mmOffX;
  const mmTop = mmInner.top - mmOffY;

  const beginOffsetDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    kind: 'mm' | 'skill',
  ) => {
    if (!isMoving || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    let dx = 0;
    let dy = 0;
    const apply = kind === 'mm' ? setDragMm : setDragSkill;
    apply({ dx: 0, dy: 0 });
    const onMove = (ev: PointerEvent) => {
      dx = Math.round(ev.clientX - startX);
      dy = Math.round(ev.clientY - startY);
      apply({ dx, dy });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (kind === 'mm') {
        const nextX = Math.max(-220, Math.min(220, (overlay.minimapOffsetX ?? 0) + dx));
        const nextY = Math.max(-220, Math.min(220, (overlay.minimapOffsetY ?? 0) - dy));
        onUpdate({ minimapOffsetX: nextX, minimapOffsetY: nextY });
      } else {
        const nextX = Math.max(-220, Math.min(220, (overlay.skillOffsetX ?? 0) + dx));
        const nextY = Math.max(-180, Math.min(180, (overlay.skillOffsetY ?? 0) - dy));
        onUpdate({ skillOffsetX: nextX, skillOffsetY: nextY });
      }
      apply(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="ov-hud-layer" style={{ opacity: 1 }}>
      {isMoving && (
        <div className="ov-calib-banner">
          <span>Modo calibración HUD · Arrastra los marcos naranjas</span>
          <button
            type="button"
            className="ghost"
            onClick={() =>
              onUpdate({
                riftStripPos: null,
                minimapOffsetX: 0,
                minimapOffsetY: 0,
                skillOffsetX: 0,
                skillOffsetY: 0,
              })
            }
          >
            Restablecer
          </button>
          <button type="button" className="primary" onClick={() => void setHudMove(false)}>
            Guardar
          </button>
        </div>
      )}

      {/* Solo resalta el botón exacto a subir, y desaparece al instante cuando se gasta el punto */}
      {showSkill && nextSkill && targetSlot && (
        <div
          className={cx('ov-skill-target', nextSkill.urgentR && 'urgent', isMoving && 'moving')}
          style={{
            left: `${Math.round(targetSlot.left + skillOffX)}px`,
            top: `${Math.round(targetSlot.top - skillOffY)}px`,
            width: `${targetSlot.size}px`,
            height: `${targetSlot.size}px`,
          }}
          onPointerDown={(e) => beginOffsetDrag(e, 'skill')}
        >
          <span className="ov-skill-tag">
            {isMoving ? '⠿ Q/W/E/R' : `▲ ${nextSkill.key}`}
          </span>
        </div>
      )}

      {/* Timers e inhibidores anclados al área interior real del minimapa (sin marco dorado) */}
      {showMinimap && !isArenaMode && (
        <div
          className={cx('ov-mm-overlay', isMoving && 'moving')}
          style={{
            left: `${mmLeft}px`,
            top: `${mmTop}px`,
            width: `${mmInner.size}px`,
            height: `${mmInner.size}px`,
          }}
          onPointerDown={(e) => beginOffsetDrag(e, 'mm')}
        >
          {isMoving && <span className="ov-drag-tag">⠿ Minimapa</span>}
          {isAram && aramTimer &&
            ARAM_RELIC_SPOTS.map((pt) => (
              <div
                key={pt.id}
                className={cx('ov-mm-pin aram', aramTimer.status)}
                style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
              >
                <PinIcon kind="heal" />
                {aramTimer.remainingSec > 1 && <span>{fmtTimer(aramTimer.remainingSec)}</span>}
              </div>
            ))}
          {!isAram && dragonTimer && (
            <div
              className={cx('ov-mm-pin obj', dragonTimer.status)}
              style={{ left: `${SR_PIT_SPOTS.dragon.x * 100}%`, top: `${SR_PIT_SPOTS.dragon.y * 100}%` }}
            >
              <PinIcon kind="dragon" />
              <span>{dragonTimer.remainingSec <= 1 ? 'Listo' : fmtTimer(dragonTimer.remainingSec)}</span>
            </div>
          )}
          {!isAram && baronTimer && (
            <div
              className={cx('ov-mm-pin obj', baronTimer.status)}
              style={{ left: `${SR_PIT_SPOTS.baron.x * 100}%`, top: `${SR_PIT_SPOTS.baron.y * 100}%` }}
            >
              <PinIcon kind="baron" />
              <span>{baronTimer.remainingSec <= 1 ? 'Listo' : fmtTimer(baronTimer.remainingSec)}</span>
            </div>
          )}
          {!isAram &&
            inhibTimers.map((inh) => (
              <div
                key={inh.id}
                className={cx('ov-mm-pin inhib', inh.team === 200 ? 'red' : 'blue')}
                style={{ left: `${inh.x * 100}%`, top: `${inh.y * 100}%` }}
                title={`Inhibidor ${inh.lane}`}
              >
                <PinIcon kind="inhib" />
                <span>{fmtTimer(inh.remainingSec)}</span>
              </div>
            ))}
        </div>
      )}

      {/* Chip movible de CS/oro/próxima compra/back solo en Grieta (esquiva voz/cámara/ajustes de LoL) */}
      {(csRate != null || nextBuy || back || junglePlan || isMoving) && (() => {
        const activePos = dragPos ?? overlay.riftStripPos ?? null;
        const posStyle: React.CSSProperties = activePos
          ? { left: `${activePos.x}px`, top: `${activePos.y}px`, right: 'auto', bottom: 'auto' }
          : {
              left: effectiveFlip ? `${mmLeft + mmInner.size + 62}px` : undefined,
              right: effectiveFlip ? undefined : `${Math.max(62, vp.w - mmLeft + 62)}px`,
              bottom: '14px',
            };
        const beginDrag = (e: React.PointerEvent<HTMLDivElement>) => {
          if (!isMoving || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const offX = e.clientX - rect.left;
          const offY = e.clientY - rect.top;
          let latest = { x: Math.round(rect.left), y: Math.round(rect.top) };
          setDragPos(latest);
          const onMove = (ev: PointerEvent) => {
            latest = {
              x: Math.max(8, Math.min(vp.w - Math.round(rect.width) - 8, Math.round(ev.clientX - offX))),
              y: Math.max(8, Math.min(vp.h - Math.round(rect.height) - 8, Math.round(ev.clientY - offY))),
            };
            setDragPos(latest);
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            onUpdate({ riftStripPos: latest });
            setDragPos(null);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
        return (
          <div
            className={cx('ov-rift-strip', isMoving && 'moving')}
            style={posStyle}
            onPointerDown={beginDrag}
          >
            {isMoving && (
              <div className="ov-rift-drag-bar">
                <span>⠿ CS / Oro / Compra</span>
              </div>
            )}
            {csRate != null && (
              <span className="ov-rift-pill">
                <b>{csRate.toFixed(1)}</b> CS/m · <b>{Math.round(gold)}</b>g
              </span>
            )}
            {nextBuy ? (
              <span className={cx('ov-rift-pill buy', nextBuy.ready && 'ready')} title={`${nextBuy.name} (${nextBuy.cost}g)`}>
                {champs && <img src={img.item(champs.version, nextBuy.id)} width={22} height={22} alt="" />}
                <span>
                  <strong>{shortItemName(nextBuy.name)}</strong>
                  <small>{nextBuy.ready ? 'Ya puedes comprarlo' : `Faltan ${nextBuy.remaining} de oro`}</small>
                </span>
              </span>
            ) : (
              (isPreview || isMoving) && (
                <span className="ov-rift-pill buy ready">✓ Capítulo Perdido</span>
              )
            )}
            {back && !nextBuy?.ready && (
              <span className={cx('ov-rift-pill', back.tone)} title={back.detail}>
                {back.headline}
              </span>
            )}
            {junglePlan && (
              <span className="ov-rift-pill" title={junglePlan.note}>
                {junglePlan.steps.slice(0, 4).join(' › ')}
              </span>
            )}
          </div>
        );
      })()}
    </div>
  );
}

export function OverlayPage({ mode }: { mode: string }) {
  const app = useApp();
  const desktop = useDesktop();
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

  // Auto-scouting automático al abrir el panel en una partida real (caché de 10 min en backend).
  const autoKey = mode === 'panel' && view && !view.demo ? `${bridge?.lcu.gameId ?? 'live'}-${view.live.players.length}` : null;
  useEffect(() => {
    if (!autoKey || autoKeyDone === autoKey || !view) return;
    const list = view.mapPairs
      .flatMap((p) => [p.blue, p.red])
      .filter((r): r is NonNullable<typeof r> => Boolean(r && r.p.riotId))
      .map((r) => ({ riotId: r.p.riotId, championKey: r.champ?.key }));
    if (!list.length) return;
    setAutoKeyDone(autoKey);
    setScouting(true);
    scoutRiotAccounts(list, app.settings.region)
      .then((res) => setScouts(res.results))
      .catch(() => null)
      .finally(() => setScouting(false));
  }, [autoKey, autoKeyDone, view, app.settings.region]);

  if (mode === 'augments') {
    return <OverlayAugments scale={overlay.scale} opacity={1} />;
  }

  if (mode === 'hud') {
    return <OverlayHud overlay={overlay} onUpdate={updateOverlay} />;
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
    <div className="ov-panel" style={{ zoom: overlay.scale, opacity: 1 }}>
      <header
        className="ov-head"
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target as HTMLElement).closest('button, a, input, select, .segmented')) startWindowDrag();
        }}
      >
        <img className="brand-logo sm" src="./brand-logo.png" width={24} height={24} alt="" />
        <strong>{view ? clock(view.live.gameTime) : 'VeyraLoL'}</strong>
        <div className="segmented">
          <button type="button" className={cx(tab === 'scout' && 'on')} onClick={() => setTab('scout')}>
            Scouting 5v5
          </button>
          <button type="button" className={cx(tab === 'match' && 'on')} onClick={() => setTab('match')}>
            Marcador
          </button>
          <button type="button" className={cx(tab === 'assist' && 'on')} onClick={() => setTab('assist')}>
            Build
          </button>
          <button type="button" className={cx(tab === 'group' && 'on')} onClick={() => setTab('group')}>
            Grupo
          </button>
        </div>
        <span className="ov-hint" title="Arrastra desde esta barra para mover el panel">
          {scouting ? 'Actualizando perfiles…' : `Arrastra · ${hotkeyLabel(overlay.hotkey)}`}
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
            <Btn small kind="ghost" onClick={() => void previewHudOverlay(!desktop?.hudPreview)}>
              {desktop?.hudPreview ? 'Ocultar HUD' : 'Probar HUD'}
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
              gameTime={view?.live.gameTime}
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
              compact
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
            <p>{bridge?.lcu.connected ? 'El cliente está conectado. El panel se llenará al cargar la partida.' : 'Abre League of Legends y entra a una partida para ver el scouting aquí.'}</p>
            <Btn kind="primary" onClick={() => setDemo(true)}>
              Ver una partida simulada
            </Btn>
          </div>
        )}
      </div>
    </div>
  );
}
