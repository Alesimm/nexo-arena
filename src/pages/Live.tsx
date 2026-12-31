import { useEffect, useState } from 'react';
import { PHASE_LABEL, scoutRiotAccounts, setDemo, type ChampSelectState, type RiotAccountScout } from '../bridge/client';
import { classifyMatchWorth, isLoading } from '../core/live';
import { useActiveBuild } from '../core/activeBuild';
import { toLanePos } from '../core/roles';
import { selectOpponent, selectPosition } from '../core/selectRole';
import { detectMapId } from '../core/timers';
import { img, useChampions, type Champ } from '../data/ddragon';
import { useMetaData } from '../data/meta';
import { setOverlayMode, useDesktop } from '../desktop';
import { useApp } from '../store/store';
import { BlitzBuildBoard } from '../ui/BlitzBuildBoard';
import { Btn, cx, Empty, hotkeyLabel, navigate, Panel, Segmented } from '../ui/kit';
import { LiveBanner } from '../ui/LiveBanner';
import { ChampSuggestions } from '../ui/ChampSuggestions';
import { PorofessorCards } from '../ui/PorofessorCards';
import { BlitzMatchCards, ChampSelectBoard, LiveBoard, MyTiles, ObjectiveFeed, useLive } from '../ui/live';

// ───────────────────────── Pantalla «En vivo» ─────────────────────────

/** Última selección vista: sigue a mano en la pantalla de carga, cuando LoL ya no la envía. */
let lastSelect: ChampSelectState | null = null;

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
  const { data: meta } = useMetaData(allChamps?.version ?? null);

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

  // Al elegir (o preseleccionar) campeón se abren sus runas y build sin tener que buscarlas.
  const selecting = bridge?.champSelect ?? null;
  useEffect(() => {
    if (selecting) lastSelect = selecting;
  }, [selecting]);
  const loadingGame = !view && !selecting && (bridge?.lcu.phase === 'GameStart' || bridge?.lcu.phase === 'InProgress') && lastSelect !== null;
  const cs = selecting ?? (loadingGame ? lastSelect : null);
  const csMe = cs?.myTeam.find((m) => cs.localCellId != null && m.cellId === cs.localCellId);
  const pickedKey = csMe?.championKey ?? null;
  const inAram = Boolean(cs?.benchEnabled);
  const picked = pickedKey ? allChamps?.byKey[pickedKey] : undefined;
  const chosenLane = toLanePos(useActiveBuild(!view ? picked?.id : undefined, 11)?.position);
  const [rivalPick, setRivalPick] = useState<string | null>(null);
  const hasSelect = cs !== null;
  useEffect(() => {
    if (!hasSelect) setRivalPick(null);
  }, [hasSelect]);
  useEffect(() => {
    setCsTab(pickedKey && !inAram ? 'build' : 'picks');
  }, [pickedKey, inAram]);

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

  if (!view && cs) {
    const csPlayers = [...cs.myTeam, ...cs.theirTeam]
      .filter((m) => m.riotId || m.puuid)
      .map((m) => ({ riotId: m.riotId, championKey: m.championKey, puuid: m.puuid }));
    const meSlot = cs.myTeam.find((m) => cs.localCellId != null && m.cellId === cs.localCellId);
    const meChamp = meSlot?.championKey && allChamps ? allChamps.byKey[meSlot.championKey] : undefined;
    const allyChamps = allChamps ? cs.myTeam.map((m) => (m.championKey ? allChamps.byKey[m.championKey] : undefined)).filter((c): c is Champ => Boolean(c)) : [];
    const enemyChamps = allChamps ? cs.theirTeam.map((m) => (m.championKey ? allChamps.byKey[m.championKey] : undefined)).filter((c): c is Champ => Boolean(c)) : [];
    const activeTab = loadingGame && csTab === 'picks' ? 'lobby' : csTab === 'build' && !meChamp ? 'picks' : csTab;
    const mapId = cs.benchEnabled ? 12 : detectMapId(cs.gameMode, cs.queueName ?? bridge.lcu.queueName);
    const position = selectPosition(cs, meta);
    const found = mapId === 11 ? selectOpponent(cs, meta, chosenLane ?? position) : null;
    const rivalKey = rivalPick ?? found?.championKey ?? null;
    const rival = rivalKey ? enemyChamps.find((c) => c.key === rivalKey) : undefined;

    return (
      <>
        <header className="page-head">
          <div>
            <h1>{loadingGame ? 'Cargando partida' : 'Selección de campeones'}</h1>
            <p className="muted">
              {loadingGame ? 'Tu plan y tu build para esta partida. El marcador aparece al terminar la carga.' : 'Picks según el meta y los rivales. Al elegir campeón se abren sus runas: un clic las importa.'}
            </p>
          </div>
          <div className="row gap wrap center-y">
            <Segmented
              value={activeTab}
              onChange={setCsTab}
              options={[
                ...(loadingGame ? [] : [{ value: 'picks' as const, label: 'Sugerencias' }]),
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
        {activeTab === 'build' && meChamp && mapId === 11 && enemyChamps.length > 0 && allChamps && (
          <div className="rival-pick" role="group" aria-label="Rival de línea">
            <span>
              Rival de línea
              <small>{rivalPick ? 'elegido por ti' : !rival ? 'aún sin saber: tócalo si lo conoces' : found?.confirmed ? 'confirmado por LoL' : 'estimado: tócalo si es otro'}</small>
            </span>
            {enemyChamps.map((c) => (
              <button key={c.key} type="button" className={cx(c === rival && 'on')} aria-pressed={c === rival} title={c.name} onClick={() => setRivalPick(rivalPick === c.key ? null : c.key)}>
                <img src={img.square(allChamps.version, c.id)} width={30} height={30} alt={c.name} />
              </button>
            ))}
          </div>
        )}
        {activeTab === 'build' && meChamp && (
          <BlitzBuildBoard
            champ={meChamp}
            allyChamps={allyChamps}
            enemyChamps={enemyChamps}
            laneOpponent={rival}
            mapId={mapId}
            queueName={cs.queueName ?? bridge.lcu.queueName}
            position={position}
            loading={loadingGame}
            live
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
              {showPrePicks ? 'Ocultar recomendaciones' : 'Recomendar campeón'}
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

  const loading = isLoading(view.live);
  const allRows = view.pairs.flatMap((p) => [p.blue, p.red]).filter((r): r is NonNullable<typeof r> => Boolean(r));
  const focusRow = view.me ?? allRows[0];
  const focusPair = view.pairs.find((p) => p.blue === focusRow || p.red === focusRow);
  const laneOpponent = focusPair ? (focusPair.blue === focusRow ? focusPair.red?.champ : focusPair.blue?.champ) : undefined;
  const myTeamId = focusRow?.p.team ?? 100;
  const allyChamps = allRows.filter((r) => r.p.team === myTeamId && r.champ).map((r) => r.champ as Champ);
  const enemyChamps = allRows.filter((r) => r.p.team !== myTeamId && r.champ).map((r) => r.champ as Champ);
  const mapId = detectMapId(view.live.gameMode, bridge.lcu.queueName);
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
            <h1>{loading ? 'Cargando partida' : 'En vivo'}</h1>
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
              { value: 'poro', label: 'Jugadores' },
              { value: 'cards', label: 'Aspectos' },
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
      {!loading && <MyTiles view={view} />}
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
          live={Boolean(view.me)}
          keystone={view.live.active?.keystone}
          ownedIds={view.me?.p.items?.flatMap((it) => Array.from({ length: Math.max(1, it.count) }, () => it.id))}
          gameTime={loading ? undefined : view.live.gameTime}
          loading={loading}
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
