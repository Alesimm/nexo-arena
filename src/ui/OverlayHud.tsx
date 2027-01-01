import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { fetchLiveFast, fetchOpggBuild, type ActivePlayer, type OpggBuildData } from '../bridge/client';
import { isTauri } from '../bridge/api';
import { onHost } from '../bridge/events';
import { useAwake } from '../core/awake';
import { csBenchmark, HEAVY_HEALERS } from '../core/builds';
import { useActiveBuild } from '../core/activeBuild';
import { computeBuyPlan, ownsItem, type BuyPlan } from '../core/buy';
import { buildSlots, toLanePos } from '../core/roles';
import { variantForKeystone, buildVariants } from '../core/variants';
import {
  computeBackAdvice,
  computeInhibTimers,
  computeJunglePath,
  computeLolHudGeometry,
  computeMapTimers,
  computeNextSkillKey,
  detectMapId,
  fmtTimer,
  type MapTimerItem,
} from '../core/timers';
import type { HudWidget, OverlaySettings } from '../core/types';
import { img, useChampions } from '../data/ddragon';
import { useMetaData } from '../data/meta';
import { playAlertSound, refreshDesktopState, setHudMove, useDesktop } from '../desktop';
import { BoardMarks, BoardStrip, useBoard } from './BoardGold';
import { cx } from './kit';
import { useLive } from './live';

const FAST_POLL_MS = 150;

const ARAM_RELIC_SPOTS = [
  { id: 'relic-b1', x: 0.25, y: 0.74 },
  { id: 'relic-b2', x: 0.4, y: 0.59 },
  { id: 'relic-r1', x: 0.6, y: 0.41 },
  { id: 'relic-r2', x: 0.75, y: 0.26 },
];

// Centro de cada foso medido sobre el minimapa real, en fracciones de su lado.
const PITS = {
  dragon: { x: 0.67, y: 0.702 },
  baron: { x: 0.332, y: 0.291 },
};

const MAP_ICONS = 'https://raw.communitydragon.org/latest/game/assets/ux/minimap/icons/';
const mapIcon = (t: MapTimerItem) =>
  MAP_ICONS + (t.id === 'dragon' ? (t.label.includes('Ancestral') ? 'dragon_elder' : 'dragon') : t.id === 'grubs' ? 'grub' : t.id === 'herald' ? 'riftherald' : 'baron') + '.png';

/** Tiempo que se celebra la aparición; después el propio juego ya dibuja al monstruo en ese sitio. */
const SPAWN_FLASH_MS = 6000;

/** Cuenta atrás dentro del foso: icono, anillo que se completa y tiempo debajo. */
function PitTimer({ timer, pos, mapSize, keep }: { timer: MapTimerItem; pos: { x: number; y: number }; mapSize: number; keep: boolean }) {
  const ready = timer.remainingSec <= 0;
  const wasWaiting = useRef(!ready);
  const [gone, setGone] = useState(ready);
  useEffect(() => {
    if (!ready) {
      wasWaiting.current = true;
      setGone(false);
      return;
    }
    if (!wasWaiting.current) return;
    const id = window.setTimeout(() => setGone(true), SPAWN_FLASH_MS);
    return () => window.clearTimeout(id);
  }, [ready]);
  if (ready && gone && !keep) return null;
  const size = clamp(mapSize * 0.082, 18, 34);
  const state = ready ? 'ready' : timer.remainingSec <= 10 ? 'soon now' : timer.remainingSec <= 60 ? 'soon' : '';
  return (
    <span className={cx('pit', state)} style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%`, width: size, height: size, fontSize: clamp(mapSize * 0.038, 10, 14) }}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="16" />
        <circle className="fill" cx="18" cy="18" r="16" pathLength={100} strokeDasharray={`${Math.round(timer.progress * 100)} 100`} />
      </svg>
      <img src={mapIcon(timer)} alt="" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
      {!ready && <b>{fmtTimer(timer.remainingSec)}</b>}
    </span>
  );
}

/**
 * Oro, nivel y habilidades sin esperar al ciclo de 1 s. En escritorio los lee Rust y solo avisa cuando
 * cambian; en el navegador se sondean.
 */
function useFastActive(enabled: boolean): ActivePlayer | null {
  const [active, setActive] = useState<ActivePlayer | null>(null);
  useEffect(() => {
    if (!enabled) {
      setActive(null);
      return;
    }
    let alive = true;
    let timer = 0;
    let last = '';
    if (isTauri()) {
      void fetchLiveFast().then((next) => alive && next && setActive((prev) => prev ?? next));
      const off = onHost<ActivePlayer>('fast', (next) => alive && setActive(next));
      return () => {
        alive = false;
        off();
      };
    }
    const tick = async () => {
      const next = await fetchLiveFast();
      if (!alive) return;
      if (next) {
        const rounded = { ...next, gold: next.gold == null ? null : Math.floor(next.gold) };
        const key = JSON.stringify(rounded);
        if (key !== last) {
          last = key;
          setActive(rounded);
        }
      }
      timer = window.setTimeout(tick, next ? FAST_POLL_MS : 1000);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled]);
  return active;
}

/** Reloj de partida continuo: el puente solo envía el tiempo una vez por segundo y con algo de retraso. */
function useGameClock(reported: number | null, running: boolean): number | null {
  const base = useRef<{ time: number; at: number } | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (reported == null) {
      base.current = null;
      return;
    }
    const now = performance.now();
    const current = base.current ? base.current.time + (now - base.current.at) / 1000 : null;
    // El dato recibido solo puede ir por detrás; una diferencia mayor es una pausa o un salto.
    if (current == null || reported > current || current - reported > 2.5) base.current = { time: reported, at: now };
  }, [reported]);
  useEffect(() => {
    if (reported == null || !running) return;
    let id = 0;
    // Se redibuja justo al cambiar el segundo, no a medias.
    const next = () => {
      const now = base.current ? base.current.time + (performance.now() - base.current.at) / 1000 : 0;
      id = window.setTimeout(() => {
        redraw((n) => n + 1);
        next();
      }, (1 - (now % 1)) * 1000 + 15);
    };
    next();
    return () => window.clearTimeout(id);
  }, [reported == null, running]); // eslint-disable-line react-hooks/exhaustive-deps
  return base.current ? base.current.time + (performance.now() - base.current.at) / 1000 : reported;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), v));

/** Arrastre escuchando en la ventana: el elemento cambia de contenedor al moverse y perdería sus propios eventos. */
function startDrag(e: ReactPointerEvent<HTMLElement>, onMove: (dx: number, dy: number) => void, onEnd: (dx: number, dy: number) => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const { clientX, clientY } = e;
  const move = (ev: PointerEvent) => onMove(Math.round(ev.clientX - clientX), Math.round(ev.clientY - clientY));
  const end = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    onEnd(Math.round(ev.clientX - clientX), Math.round(ev.clientY - clientY));
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

const WIDGET_LABEL: Record<HudWidget, string> = { stats: 'CS y oro', buy: 'Próxima compra', tips: 'Consejo', board: 'Oro al pulsar Tab' };

interface RouteStep {
  id: number;
  done: boolean;
}

function BuyWidget({ plan, version, route = [] }: { plan: BuyPlan; version: string; route?: RouteStep[] }) {
  const icon = (id: number, size: number) => <img src={img.item(version, id)} width={size} height={size} alt="" />;
  const steps = (
    <>
      {plan.upgrade && (
        <span className="hud-upgrade">
          {icon(plan.upgrade.id, 22)}
          <span>Mejora gratis en la tienda: {plan.upgrade.name}</span>
        </span>
      )}
      {route.length > 1 && (
        <span className="hud-route">
          {route.map((s) => (
            <span key={s.id} className={cx(s.done && 'done', (s.id === plan.target.id || s.id === plan.upgrade?.id) && 'on')}>
              {icon(s.id, 22)}
            </span>
          ))}
        </span>
      )}
    </>
  );
  if (plan.kind === 'starter') {
    return (
      <div className="hud-buy-box">
        <div className="hud-buy ready">
          <span className="hud-buy-parts">{plan.buyNow.map((it, i) => <span key={`${it.id}-${i}`}>{icon(it.id, 30)}</span>)}</span>
          <span className="hud-buy-copy">
            <strong>Compra inicial</strong>
            <small>{plan.buyNow.reduce((sum, it) => sum + it.gold, 0)} oro</small>
          </span>
        </div>
        {steps}
      </div>
    );
  }
  return (
    <div className="hud-buy-box">
      <div className={cx('hud-buy', plan.ready && 'ready')}>
        {icon(plan.target.id, 36)}
        <span className="hud-buy-copy">
          <strong>{plan.target.name}</strong>
          <small>{plan.ready ? 'Ya te alcanza' : `Faltan ${plan.remaining} de oro`}</small>
          <span className="hud-bar" aria-hidden="true">
            <i style={{ transform: `scaleX(${plan.ready ? 1 : plan.progress})` }} />
          </span>
        </span>
        {!plan.ready && plan.buyNow.length > 0 && (
          <span className="hud-buy-parts" title="Lo que puedes comprar ya">
            {plan.buyNow.map((it, i) => <span key={`${it.id}-${i}`}>{icon(it.id, 24)}</span>)}
          </span>
        )}
      </div>
      {steps}
    </div>
  );
}

const PREVIEW_PLAN: BuyPlan = {
  kind: 'item',
  target: { id: 6655, name: 'Próximo objeto', gold: 2800 },
  buyNow: [{ id: 1026, name: '', gold: 850 }],
  remaining: 1150,
  progress: 0.58,
  ready: false,
  reason: '',
};

export function OverlayHud({ overlay, onUpdate }: { overlay: OverlaySettings; onUpdate: (change: Partial<OverlaySettings>) => void }) {
  const desktop = useDesktop();
  const { bridge, view } = useLive();
  const { data: champs } = useChampions();
  const version = champs?.version ?? null;
  const { data: meta } = useMetaData(version);
  const [build, setBuild] = useState<OpggBuildData | null>(null);
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  const [drag, setDrag] = useState<{ id: 'map' | 'skill' | HudWidget; dx: number; dy: number; from?: { x: number; y: number } } | null>(null);

  useEffect(() => {
    void refreshDesktopState();
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const isMoving = Boolean(desktop?.hudMoving);
  const isPreview = !view && (Boolean(desktop?.hudPreview) || isMoving);
  const awake = useAwake();
  const board = useBoard();
  const fast = useFastActive(Boolean(view && !view.demo));
  const clock = useGameClock(view && !view.demo ? view.live.gameTime : null, awake);
  const gameTime = clock ?? view?.live.gameTime ?? 265;

  const rows = view ? view.pairs.flatMap((p) => [p.blue, p.red]).filter((r): r is NonNullable<typeof r> => Boolean(r)) : [];
  const me = view?.me ?? rows[0];
  const champ = me?.champ;
  const queueName = bridge?.lcu.queueName ?? null;
  const mapId = detectMapId(view?.live.gameMode, queueName);
  const isAram = mapId === 12;
  const isArena = String(view?.live.gameMode ?? '').toUpperCase() === 'CHERRY' || String(queueName ?? '').toUpperCase().includes('ARENA');
  const isRift = !isAram && !isArena;
  const champId = champ?.id;
  const champKey = champ?.key;
  // La elección hecha en el tablero (rol, estilo y runas) manda también aquí.
  const chosen = useActiveBuild(champId, mapId);
  const position = mapId === 11 ? (chosen?.position ?? me?.p.position ?? 'MIDDLE') : 'MIDDLE';
  const role: string = position;
  const mode = queueName ?? (isAram ? 'ARAM' : 'Solo/Dúo');

  useEffect(() => {
    setBuild(null);
    if (!champId) return;
    let alive = true;
    let retry = 0;
    const load = () =>
      void fetchOpggBuild(champId, position, mode, champKey).then((res) => {
        if (!alive) return;
        if (res) setBuild(res);
        else retry = window.setTimeout(load, 15_000);
      });
    load();
    return () => {
      alive = false;
      window.clearTimeout(retry);
    };
  }, [champId, champKey, position, mode]);

  const myTeam = me?.p.team ?? 100;
  const enemyKey = rows.filter((r) => r.p.team !== myTeam && r.champ).map((r) => r.champ!.id).join(',');
  const variants = useMemo(() => {
    if (!champ || !meta || !build || isArena) return [];
    const enemies = enemyKey.split(',').flatMap((id) => champs?.byId[id] ?? []);
    return buildVariants({ champ, meta, build, enemies, mapId, queueName: mode, position });
  }, [champ, meta, build, isArena, enemyKey, champs, mapId, mode, position]);
  const variantId = chosen?.variantId ?? variantForKeystone(variants, view?.live.active?.keystone ?? chosen?.keystone, build?.runes?.primaryIds[0]);
  const route = (variants.find((v) => v.id === variantId) ?? variants[0])?.plan ?? null;

  const teams = view ? [view.live.teams.blue, view.live.teams.red] : [];
  const objs = view?.live.objectives;
  const timers = isArena
    ? []
    : computeMapTimers({
        gameTime,
        mapId,
        heraldsTaken: teams.reduce((n, t) => n + t.heralds, 0),
        grubsTaken: teams.reduce((n, t) => n + t.grubs, 0),
        soulTaken: teams.some((t) => t.dragons.filter((d) => d !== 'Elder').length >= 4),
        lastDragonKillAt: objs?.lastDragonKillAt ?? null,
        lastBaronKillAt: objs?.lastBaronKillAt ?? null,
      });

  // Aviso sonoro una vez por aparición, 30 s antes de Dragón y del objetivo superior.
  const warned = useRef(new Set<string>());
  const dueKey =
    overlay.objectiveSound === true && view && !isAram
      ? timers
          .filter((t) => ['dragon', 'grubs', 'herald', 'baron'].includes(t.id) && t.remainingSec > 20 && t.remainingSec <= 30)
          .map((t) => `${t.id}:${Math.round((gameTime + t.remainingSec) / 10)}`)
          .join('|')
      : '';
  useEffect(() => {
    const fresh = dueKey.split('|').filter((k) => k && !warned.current.has(k));
    if (!fresh.length) return;
    fresh.forEach((k) => warned.current.add(k));
    void playAlertSound();
  }, [dueKey]);

  if (!view && !isPreview) return null;
  // En la pantalla de carga y tras la victoria no hay habilidades ni minimapa sobre los que dibujar.
  if (view && !view.demo && !isMoving && view.live.stage && view.live.stage !== 'playing') return null;

  const editing = isMoving || isPreview;
  const lolHud = desktop?.lolHud;
  const flip = overlay.minimapSide === 'left' || Boolean(lolHud?.detected?.minimap?.flip ?? lolHud?.minimapFlip);
  const geom = computeLolHudGeometry(
    vp.w,
    vp.h,
    { globalScale: lolHud?.globalScale ?? 0.5, minimapScale: lolHud?.minimapScale ?? 1, minimapFlip: flip },
    lolHud?.detected,
  );
  const shift = (id: 'map' | 'skill') => (drag?.id === id ? drag : { dx: 0, dy: 0 });
  const skillX = (overlay.skillOffsetX ?? 0) + shift('skill').dx;
  const skillY = shift('skill').dy - (overlay.skillOffsetY ?? 0);
  const mapLeft = geom.minimap.left + (overlay.minimapOffsetX ?? 0) + shift('map').dx;
  const mapTop = geom.minimap.top - (overlay.minimapOffsetY ?? 0) + shift('map').dy;

  const active = fast ?? view?.live.active ?? null;
  const level = active?.level ?? me?.p.level ?? 1;
  const gold = active?.gold ?? (isPreview ? 1450 : 0);
  const order = build?.skills?.order.length ? build.skills.order : null;
  const priority = build?.skills?.priority.length === 3 ? build.skills.priority : undefined;
  // Con datos reales solo se muestra si queda un punto por gastar.
  const nextSkill = editing ? { key: 'Q' as const, urgentR: false } : computeNextSkillKey(level, order, priority, active?.abilities, champ?.id);

  const ownedIds = (me?.p.items ?? []).flatMap((it) => Array.from({ length: Math.max(1, it.count) }, () => it.id));
  const plan = isPreview
    ? PREVIEW_PLAN
    : route && meta
      ? computeBuyPlan({
          gold,
          gameTime,
          mapId,
          ownedIds,
          starterIds: route.starting.map((it) => it.id),
          coreIds: route.core.map((c) => c.item.id),
          pathIds: route.completed.map((it) => it.id),
          situationalIds: route.situational.map((x) => x.item.id),
          slots: mapId === 11 ? buildSlots(toLanePos(position)) : 6,
          enemies: rows
            .filter((r) => r.p.team !== myTeam && r.champ)
            .map((r) => ({ tags: r.champ!.tags, magic: r.champ!.info.magic, attack: r.champ!.info.attack, kills: r.p.k ?? 0, healer: HEAVY_HEALERS.has(r.champ!.id) })),
          itemsById: meta.itemsById,
        })
      : null;

  const cs = isPreview ? { current: 7.2, status: 'ahead' as const, target: 6.8 } : isRift ? csBenchmark(role, gameTime, me?.p.cs) : null;
  const back = isRift && overlay.showBackAdvice !== false && view ? computeBackAdvice({ gameTime, gold, mapId, role }) : null;
  const jungle = isRift && overlay.showJunglePath !== false && role === 'JUNGLE' && gameTime < 200 ? computeJunglePath(champ?.tags ?? []) : null;
  // El consejo solo ocupa pantalla cuando pide hacer algo.
  const tip = jungle ? jungle.steps.slice(0, 3).join(' › ') : back && back.tone !== 'info' ? back.headline : null;

  const widgets: Partial<Record<HudWidget, ReactNode>> = {};
  if (overlay.showCsGold !== false) {
    if (cs) {
      widgets.stats = (
        <div className="hud-stats">
          <span className={cx('hud-dot', cs.status)} title={`Objetivo ${cs.target.toFixed(1)}`} />
          <b>{cs.current.toFixed(1)}</b> CS/min
          <i />
          <b>{gold}</b> oro
        </div>
      );
    }
    const steps = route && meta && !isPreview ? route.completed.map((it) => ({ id: it.id, done: ownsItem(meta.itemsById, ownedIds, it.id) })) : [];
    if (plan && version) widgets.buy = <BuyWidget plan={plan} version={version} route={steps} />;
  }
  if (tip || (isPreview && overlay.showBackAdvice !== false)) widgets.tips = <div className="hud-tip">{tip ?? 'Buen momento para volver a base'}</div>;
  if (isMoving) {
    widgets.stats ??= <div className="hud-stats"><b>7,2</b> CS/min</div>;
    if (version) widgets.buy ??= <BuyWidget plan={PREVIEW_PLAN} version={version} />;
    widgets.tips ??= <div className="hud-tip">Consejo de compra o ruta</div>;
  }

  // Con el marcador de LoL abierto: marcas sobre su tabla o, si no se ha podido medir, una tira arriba.
  const boardOn = overlay.showBoardGold !== false && !isArena && Boolean(version);
  const boardGold = view ? { pairs: view.pairs, ally: view.ally.gold, enemy: view.enemy.gold, lanes: isRift && view.pairs.every((p) => p.role) } : null;
  if (boardOn && version) {
    if (isMoving) widgets.board = <BoardStrip {...(boardGold ?? { pairs: [], ally: 25_900, enemy: 24_050, lanes: false })} version={version} />;
    else if (boardGold && board.held && board.miss && !board.rows) widgets.board = <BoardStrip {...boardGold} version={version} />;
  }

  const dragWidget = (id: HudWidget) => (e: ReactPointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const from = { x: box.left, y: box.top };
    startDrag(
      e,
      (dx, dy) => setDrag({ id, dx, dy, from }),
      (dx, dy) => {
        const x = clamp(from.x + dx, 4, vp.w - box.width - 4) / vp.w;
        const y = clamp(from.y + dy, 4, vp.h - box.height - 4) / vp.h;
        onUpdate({ hudPos: { ...overlay.hudPos, [id]: { x, y } } });
        setDrag(null);
      },
    );
  };
  const dragOffset = (id: 'map' | 'skill') => (e: ReactPointerEvent<HTMLElement>) =>
    startDrag(
      e,
      (dx, dy) => setDrag({ id, dx, dy }),
      (dx, dy) => {
        onUpdate(
          id === 'map'
            ? { minimapOffsetX: (overlay.minimapOffsetX ?? 0) + dx, minimapOffsetY: (overlay.minimapOffsetY ?? 0) - dy }
            : { skillOffsetX: (overlay.skillOffsetX ?? 0) + dx, skillOffsetY: (overlay.skillOffsetY ?? 0) - dy },
        );
        setDrag(null);
      },
    );

  const renderWidget = (id: HudWidget, style?: CSSProperties) =>
    widgets[id] ? (
      <div key={id} className={cx('hud-widget', isMoving && 'moving', drag?.id === id && 'dragging')} style={style} onPointerDown={isMoving ? dragWidget(id) : undefined}>
        {isMoving && <span className="hud-label">{WIDGET_LABEL[id]}</span>}
        {widgets[id]}
      </div>
    ) : null;

  const placed = (id: HudWidget): { x: number; y: number } | null => {
    if (drag?.id === id && drag.from) return { x: drag.from.x + drag.dx, y: drag.from.y + drag.dy };
    const saved = overlay.hudPos?.[id];
    return saved ? { x: saved.x * vp.w, y: saved.y * vp.h } : null;
  };
  const order3: HudWidget[] = ['tips', 'stats', 'buy'];
  // Deja libre la columna de botones de voz, cámara y ajustes que LoL pega al minimapa.
  const gap = 100 * (vp.h / 1080);
  const dockStyle: CSSProperties = geom.minimap.flip ? { left: geom.minimap.left + geom.minimap.size + gap, alignItems: 'flex-start' } : { right: vp.w - geom.minimap.left + gap };

  const slot = nextSkill ? geom.skillSlots[nextSkill.key] : null;
  const pin = (id: string, pos: { x: number; y: number }, label: string, status: string, extra = '') => (
    <span key={id} className={cx('hud-pin', status, extra)} style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}>
      {label}
    </span>
  );
  const dragon = timers.find((t) => t.id === 'dragon');
  const pit = timers.find((t) => t.id === 'baron' || t.id === 'herald' || t.id === 'grubs');
  const showMap = overlay.showMinimapTimers !== false && overlay.showTimers !== false && !isArena;

  return (
    <div className="ov-hud-layer">
      {isMoving && (
        <div className="hud-edit-bar">
          <span>Arrastra cada elemento a su sitio</span>
          <button
            type="button"
            onClick={() => onUpdate({ hudPos: {}, minimapOffsetX: 0, minimapOffsetY: 0, skillOffsetX: 0, skillOffsetY: 0 })}
          >
            Restablecer
          </button>
          <button type="button" className="primary" onClick={() => void setHudMove(false)}>
            Listo
          </button>
        </div>
      )}

      {overlay.showSkillGlow !== false && nextSkill && slot && (
        <div
          className={cx('hud-skill', nextSkill.urgentR && 'ult', isMoving && 'moving')}
          style={{ left: slot.left + skillX, top: slot.top + skillY, width: slot.size, height: slot.size }}
          onPointerDown={isMoving ? dragOffset('skill') : undefined}
        >
          {isMoving && <span className="hud-label">Habilidad</span>}
        </div>
      )}

      {showMap && (
        <div
          className={cx('hud-map', isMoving && 'moving')}
          style={{ left: mapLeft, top: mapTop, width: geom.minimap.size, height: geom.minimap.size }}
          onPointerDown={isMoving ? dragOffset('map') : undefined}
        >
          {isMoving && <span className="hud-label">Minimapa</span>}
          {isAram && timers[0] && ARAM_RELIC_SPOTS.map((spot) => pin(spot.id, spot, timers[0].remainingSec <= 1 ? '' : fmtTimer(timers[0].remainingSec), timers[0].status, 'heal'))}
          {!isAram && dragon && <PitTimer timer={dragon} pos={PITS.dragon} mapSize={geom.minimap.size} keep={editing} />}
          {!isAram && pit && <PitTimer key={pit.id} timer={pit} pos={PITS.baron} mapSize={geom.minimap.size} keep={editing} />}
          {isRift && computeInhibTimers(gameTime, objs?.inhibsDown).map((inh) => pin(inh.id, inh, fmtTimer(inh.remainingSec), '', inh.team === 200 ? 'red' : 'blue'))}
        </div>
      )}

      <div className="hud-dock" style={dockStyle}>
        {order3.filter((id) => !placed(id)).map((id) => renderWidget(id))}
      </div>
      {order3.map((id) => {
        const pos = placed(id);
        return pos ? renderWidget(id, { position: 'fixed', left: pos.x, top: pos.y }) : null;
      })}
      {renderWidget('board', placed('board') ? { position: 'fixed', left: placed('board')!.x, top: placed('board')!.y } : { position: 'fixed', left: 0, right: 0, top: isMoving ? 92 : 10, margin: '0 auto' })}
      {boardOn && boardGold && !isMoving && board.held && board.rows && <BoardMarks {...boardGold} rows={board.rows} height={vp.h} />}
    </div>
  );
}
