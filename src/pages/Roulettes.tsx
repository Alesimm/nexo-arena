import { useMemo, useState } from 'react';
import { cryptoRng, pick, sample, shuffle, uid } from '../core/rng';
import { DEFAULT_ROLE_SET, ROLE_LABEL, ROLES, type CustomWheel, type GameSide, type Team } from '../core/types';
import { img, TAG_LABEL, useChampions, type Champ } from '../data/ddragon';
import { deleteWheel, savePlayer, saveWheel, setPending, useApp } from '../store/store';
import { broadcastRoomWheelEvent } from '../net/p2pRoom';
import { Avatar, ChampIcon, PlayerPicker, playerName, Wheel } from '../ui/bits';
import { askConfirm, Btn, Chip, cx, Field, navigate, Panel, RoleIcon, Segmented, Tabs } from '../ui/kit';
import { TeamWheelDrawer } from '../ui/TeamWheel';

type TabId = 'equipos' | 'campeon' | 'rol' | 'propias';

const MODE_PRESETS = [
  { id: 'grieta', label: 'Grieta 5v5', desc: '2×5 · con roles', gameMode: 'Grieta del Invocador', teamSize: 5, teamCount: 2, roleMode: 'preference' as const },
  { id: 'aram', label: 'ARAM / Caos', desc: '2 equipos · libre', gameMode: 'ARAM', teamSize: 5, teamCount: 2, roleMode: 'none' as const },
  { id: 'arena', label: 'Arena 2v2', desc: 'Hasta 4 dúos', gameMode: 'Personalizado', teamSize: 2, teamCount: 4, roleMode: 'none' as const },
  { id: 'duelo', label: 'Duelo 1v1', desc: 'Abismo 1v1', gameMode: '1v1 Abismo de los Lamentos', teamSize: 1, teamCount: 2, roleMode: 'none' as const },
  { id: 'custom', label: 'Personalizado', desc: 'Ajuste libre', gameMode: 'Personalizado', teamSize: 3, teamCount: 2, roleMode: 'random' as const },
] as const;

function TeamRoulette() {
  const app = useApp();
  const [selected, setSelected] = useState<string[]>(() => app.players.map((p) => p.id));
  const [presetId, setPresetId] = useState<(typeof MODE_PRESETS)[number]['id']>('grieta');
  const [gameMode, setGameMode] = useState<string>('Grieta del Invocador');
  const [teamSize, setTeamSize] = useState(5);
  const [teamCount, setTeamCount] = useState(2);
  const [roleMode, setRoleMode] = useState<'preference' | 'random' | 'none'>('preference');
  const [quickName, setQuickName] = useState('');
  const [drawn, setDrawn] = useState<Team[] | null>(null);
  const [firstPick, setFirstPick] = useState<{ team: string; side: 'blue' | 'red'; roll: number } | null>(null);
  const [rollingDie, setRollingDie] = useState(false);

  const picked = useMemo(() => app.players.filter((p) => selected.includes(p.id)), [app.players, selected]);
  const need = teamSize * teamCount;

  const applyPreset = (id: (typeof MODE_PRESETS)[number]['id']) => {
    const p = MODE_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setGameMode(p.gameMode);
    if (id === 'arena') {
      setTeamSize(2);
      setTeamCount(Math.min(4, Math.max(2, Math.floor(selected.length / 2) || 2)));
    } else if (id === 'aram') {
      setTeamSize(Math.min(5, Math.max(1, Math.floor(selected.length / 2) || 5)));
      setTeamCount(2);
    } else {
      setTeamSize(p.teamSize);
      setTeamCount(p.teamCount);
    }
    setRoleMode(p.roleMode);
    setDrawn(null);
  };

  const spinMode = () => {
    const chosen = pick(MODE_PRESETS.filter((p) => p.id !== 'custom'));
    applyPreset(chosen.id);
  };

  const addQuickPlayer = (e: React.FormEvent) => {
    e.preventDefault();
    const name = quickName.trim().slice(0, 24);
    if (!name) return;
    const createdId = savePlayer({
      username: name,
      nickname: name,
      riotId: '',
      region: app.settings.region,
      avatar: { kind: 'emblem', hue: Math.floor(cryptoRng() * 360) },
      favoriteChampions: [],
      roles: [],
      skill: 5,
    });
    setSelected((prev) => [...prev, createdId]);
    setQuickName('');
    setDrawn(null);
  };

  const rollFirstPick = () => {
    if (rollingDie) return;
    setRollingDie(true);
    let ticks = 0;
    const tA = drawn?.[0]?.name ?? 'Equipo Azul';
    const tB = drawn?.[1]?.name ?? 'Equipo Rojo';
    const id = window.setInterval(() => {
      ticks++;
      const n = Math.floor(cryptoRng() * 6) + 1;
      const blue = n % 2 === 1;
      setFirstPick({ team: blue ? tA : tB, side: blue ? 'blue' : 'red', roll: n });
      if (ticks >= 12) {
        window.clearInterval(id);
        setRollingDie(false);
        broadcastRoomWheelEvent({ kind: 'dice', label: 'Dado primer pick', result: `${blue ? tA : tB} (${n})` });
      }
    }, 80);
  };

  const playMatch = () => {
    if (!drawn || drawn.length < 2) return;
    const sides: [GameSide, GameSide] = [
      { name: drawn[0].name, players: drawn[0].playerIds.map((playerId) => ({ playerId, role: drawn[0].roles[playerId] })) },
      { name: drawn[1].name, players: drawn[1].playerIds.map((playerId) => ({ playerId, role: drawn[1].roles[playerId] })) },
    ];
    setPending({ teamSize, gameMode, sides, startedAt: Date.now() });
    navigate('partida');
  };

  return (
    <div className="col gap">
      <Panel
        title="Configuración rápida"
        actions={
          <div className="row gap-s wrap">
            <Btn small onClick={spinMode}>
              🎡 Modo al azar
            </Btn>
            <Btn small kind="ghost" onClick={() => (setSelected(app.players.map((p) => p.id)), setDrawn(null))}>
              Todos ({app.players.length})
            </Btn>
            <Btn small kind="ghost" onClick={() => (setSelected([]), setDrawn(null))}>
              Limpiar
            </Btn>
          </div>
        }
      >
        <div className="mode-preset-grid">
          {MODE_PRESETS.map((p) => (
            <button key={p.id} type="button" className={cx('mode-preset-btn', presetId === p.id && 'on')} onClick={() => applyPreset(p.id)}>
              <strong>{p.label}</strong>
              <small>{p.desc}</small>
            </button>
          ))}
        </div>

        <div className="row gap wrap center-y">
          <Field label="Por equipo" group>
            <Segmented value={teamSize} onChange={(n) => (setTeamSize(n), setDrawn(null))} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}` }))} />
          </Field>
          <Field label="Equipos" group>
            <Segmented value={teamCount} onChange={(n) => (setTeamCount(n), setDrawn(null))} options={[2, 3, 4].map((n) => ({ value: n, label: `${n}` }))} />
          </Field>
          <Field label="Roles" group>
            <Segmented
              value={roleMode}
              onChange={(m) => (setRoleMode(m), setDrawn(null))}
              options={[
                { value: 'preference', label: 'Preferencias' },
                { value: 'random', label: 'Al azar' },
                { value: 'none', label: 'Sin roles' },
              ]}
            />
          </Field>
        </div>

        <form className="row gap-s" onSubmit={addQuickPlayer}>
          <input value={quickName} onChange={(e) => setQuickName(e.target.value)} placeholder="Añadir persona rápida al sorteo…" maxLength={24} />
          <Btn small type="submit" disabled={!quickName.trim()}>
            + Añadir
          </Btn>
        </form>

        {app.players.length > 0 && <PlayerPicker players={app.players} selected={selected} onChange={(ids) => (setSelected(ids), setDrawn(null))} />}

        {selected.length < need && (
          <div className="notice warn">
            Elige o añade al menos {need} personas ({selected.length}/{need}) para girar la ruleta de {teamCount} equipos de {teamSize}.
          </div>
        )}
      </Panel>

      {selected.length >= need && (
        <Panel
          title={`Ruleta de equipos · ${MODE_PRESETS.find((x) => x.id === presetId)?.label ?? gameMode}`}
          actions={
            <div className="row gap-s wrap">
              <Btn small onClick={rollFirstPick} disabled={rollingDie}>
                {rollingDie ? 'Lanzando…' : '🎲 Dado: ¿quién elige primero?'}
              </Btn>
              {drawn && drawn.length === 2 && (
                <Btn kind="primary" onClick={playMatch}>
                  Jugar esta partida →
                </Btn>
              )}
            </div>
          }
        >
          {firstPick && (
            <div className={cx('first-pick-die', firstPick.side)}>
              <span className="die-num">🎲 {firstPick.roll}</span>
              <span>
                <strong>{firstPick.team}</strong> elige primero (Lado azul)
              </span>
            </div>
          )}
          <TeamWheelDrawer
            players={picked}
            teamCount={teamCount}
            teamSize={teamSize}
            roleSet={roleMode === 'none' ? [] : DEFAULT_ROLE_SET[teamSize] ?? []}
            roleMode={roleMode}
            onComplete={(teams) => {
              setDrawn(teams);
              broadcastRoomWheelEvent({ kind: 'team', label: 'Equipos', result: teams.map((t) => t.name).join(' vs ') });
            }}
          />
        </Panel>
      )}
    </div>
  );
}

/** Ruleta giratoria real para elegir campeones al azar. */
function ChampionRoulette() {
  const { data, error } = useChampions();
  const [tags, setTags] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [seed, setSeed] = useState(0);
  const [chosen, setChosen] = useState<Champ | null>(null);
  const [history, setHistory] = useState<Champ[]>([]);

  const pool = useMemo(
    () => (data?.list ?? []).filter((c) => !excluded.includes(c.id) && (tags.length === 0 || c.tags.some((t) => tags.includes(t)))),
    [data, tags, excluded],
  );

  // Toma hasta 14 campeones al azar del bombo para que la ruleta sea legible y vibrante.
  const wheelChamps = useMemo(() => {
    void seed;
    return sample(pool, Math.min(14, pool.length));
  }, [pool, seed]);

  if (!data) return <p className="muted">{error ? 'No se pudo cargar la lista de campeones.' : 'Cargando campeones…'}</p>;

  return (
    <div className="grid-2">
      <Panel
        title={`Ruleta de campeones (${pool.length} disponibles)`}
        actions={
          <Btn small kind="ghost" onClick={() => setSeed((s) => s + 1)}>
            Mezclar opciones
          </Btn>
        }
      >
        <div className="row gap-s wrap">
          {Object.keys(TAG_LABEL).map((t) => (
            <Chip key={t} on={tags.includes(t)} onClick={() => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}>
              {TAG_LABEL[t]}
            </Chip>
          ))}
        </div>

        {wheelChamps.length >= 2 ? (
          <div className="row center">
            <Wheel
              size={330}
              fast
              actionLabel="Girar campeón al azar"
              entries={wheelChamps.map((c) => ({ label: c.name }))}
              onResult={(idx) => {
                const c = wheelChamps[idx];
                if (!c) return;
                setChosen(c);
                setHistory((h) => [c, ...h.filter((x) => x.id !== c.id)].slice(0, 8));
                broadcastRoomWheelEvent({ kind: 'champion', label: 'Campeón al azar', result: c.name });
              }}
            />
          </div>
        ) : (
          <p className="muted">Quita algún filtro para tener al menos 2 campeones en la ruleta.</p>
        )}
      </Panel>

      <Panel title="Resultado">
        <div
          className="champ-reveal"
          style={chosen ? { backgroundImage: `linear-gradient(180deg, #0a0a0c22, #0a0a0ce6), url(${img.splash(chosen.id)})` } : undefined}
        >
          {chosen ? (
            <>
              <h3>{chosen.name}</h3>
              <p>{chosen.title}</p>
              <span className="row gap-s center">
                {chosen.tags.map((t) => (
                  <span key={t} className="tag">
                    {TAG_LABEL[t] ?? t}
                  </span>
                ))}
              </span>
            </>
          ) : (
            <p className="muted">Gira la ruleta para elegir un campeón al azar.</p>
          )}
        </div>

        {chosen && (
          <div className="row gap-s center wrap">
            <Btn small onClick={() => (setExcluded([...excluded, chosen.id]), setChosen(null))}>
              Excluir a {chosen.name}
            </Btn>
            <Btn small kind="ghost" onClick={() => setSeed((s) => s + 1)}>
              Cargar otros 14 campeones
            </Btn>
          </div>
        )}

        {history.length > 0 && (
          <div className="row gap-s center wrap">
            <span className="muted">Recientes:</span>
            {history.map((h) => (
              <ChampIcon key={h.id} id={h.id} size={28} />
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

function RoleRoulette() {
  const app = useApp();
  const [result, setResult] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(() => app.players.map((p) => p.id));
  const [assigned, setAssigned] = useState<Record<string, string>>({});
  const byId = new Map(app.players.map((p) => [p.id, p]));

  const assign = () => {
    const out: Record<string, string> = {};
    const order = shuffle(selected);
    for (let i = 0; i < order.length; i += 5) {
      const roles = shuffle(ROLES);
      order.slice(i, i + 5).forEach((id, j) => (out[id] = roles[j]));
    }
    setAssigned(out);
  };

  return (
    <div className="grid-2">
      <Panel title="Ruleta de roles">
        <div className="row center">
          <Wheel
            entries={ROLES.map((r) => ({ label: ROLE_LABEL[r] }))}
            onResult={(i) => {
              setResult(ROLES[i]);
              broadcastRoomWheelEvent({ kind: 'role', label: 'Rol', result: ROLE_LABEL[ROLES[i]] ?? ROLES[i] });
            }}
            size={300}
            fast
          />
        </div>
        {result && (
          <p className="wheel-result">
            <RoleIcon role={result} size={26} /> {ROLE_LABEL[result]}
          </p>
        )}
      </Panel>
      <Panel title="Repartir roles sin repetir">
        <PlayerPicker players={app.players} selected={selected} onChange={setSelected} />
        <Btn kind="primary" disabled={selected.length === 0} onClick={assign}>
          Sortear roles
        </Btn>
        {Object.keys(assigned).length > 0 && (
          <ul className="assign-list">
            {Object.entries(assigned).map(([id, role]) => (
              <li key={id}>
                <Avatar player={byId.get(id)} size={28} />
                <strong>{playerName(byId.get(id))}</strong>
                <span className="tag">
                  <RoleIcon role={role} size={14} /> {ROLE_LABEL[role]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function CustomWheels() {
  const app = useApp();
  const [activeId, setActiveId] = useState<string | null>(app.wheels[0]?.id ?? null);
  const [result, setResult] = useState<string | null>(null);
  const [line, setLine] = useState('');
  const wheel = app.wheels.find((w) => w.id === activeId) ?? app.wheels[0] ?? null;

  const create = () => {
    const w: CustomWheel = {
      id: uid(),
      name: `Ruleta ${app.wheels.length + 1}`,
      entries: [
        { label: 'Opción A', weight: 1 },
        { label: 'Opción B', weight: 1 },
        { label: 'Opción C', weight: 1 },
      ],
    };
    saveWheel(w);
    setActiveId(w.id);
    setResult(null);
  };

  const update = (patch: Partial<CustomWheel>) => wheel && saveWheel({ ...wheel, ...patch });

  return (
    <div className="grid-2">
      <Panel
        title="Tus ruletas"
        actions={
          <Btn small kind="primary" onClick={create}>
            Nueva ruleta
          </Btn>
        }
      >
        {app.wheels.length > 0 && (
          <div className="row gap-s wrap">
            {app.wheels.map((w) => (
              <Chip key={w.id} on={w.id === wheel?.id} onClick={() => (setActiveId(w.id), setResult(null))}>
                {w.name}
              </Chip>
            ))}
          </div>
        )}
        {wheel && (
          <div className="col gap">
            <Field label="Nombre">
              <input value={wheel.name} onChange={(e) => update({ name: e.target.value })} />
            </Field>
            <Field label="Opciones">
              <ul className="entry-list">
                {wheel.entries.map((en, i) => (
                  <li key={i}>
                    <input value={en.label} aria-label="Opción" onChange={(e) => update({ entries: wheel.entries.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                    <input type="number" min={1} max={20} value={en.weight} aria-label="Peso" onChange={(e) => update({ entries: wheel.entries.map((x, j) => (j === i ? { ...x, weight: Math.max(1, Number(e.target.value) || 1) } : x)) })} />
                    <button type="button" className="icon-btn" aria-label="Quitar opción" onClick={() => update({ entries: wheel.entries.filter((_, j) => j !== i) })}>
                      ✕
                    </button>
                  </li>
                ))}
              </ul>
              <form
                className="row gap"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (line.trim()) update({ entries: [...wheel.entries, { label: line.trim(), weight: 1 }] });
                  setLine('');
                }}
              >
                <input value={line} onChange={(e) => setLine(e.target.value)} placeholder="Nueva opción…" />
                <Btn small type="submit" disabled={!line.trim()}>
                  Añadir
                </Btn>
              </form>
            </Field>
            <Btn kind="danger" small onClick={() => void askConfirm(`¿Eliminar la ruleta «${wheel.name}»?`, { title: 'Eliminar ruleta', confirmLabel: 'Eliminar' }).then((ok) => ok && (deleteWheel(wheel.id), setActiveId(null)))}>
              Eliminar ruleta
            </Btn>
          </div>
        )}
      </Panel>
      <Panel title={wheel?.name ?? 'Ruleta personalizada'}>
        {wheel && wheel.entries.length >= 2 ? (
          <div className="col gap center-y">
            <Wheel
              entries={wheel.entries}
              onResult={(i) => {
                setResult(wheel.entries[i].label);
                broadcastRoomWheelEvent({ kind: 'custom', label: wheel.name, result: wheel.entries[i].label });
              }}
              fast
            />
            {result && <p className="wheel-result">{result}</p>}
          </div>
        ) : (
          <p className="muted">Crea una ruleta con al menos dos opciones para girar.</p>
        )}
      </Panel>
    </div>
  );
}

export function RoulettesPage() {
  const [tab, setTab] = useState<TabId>('equipos');
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Ruletas</h1>
          <p className="muted">Sortea equipos por modo de juego, campeones al azar, roles o tus propias ruletas.</p>
        </div>
      </header>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'equipos', label: 'Equipos y modos' },
          { id: 'campeon', label: 'Campeón al azar' },
          { id: 'rol', label: 'Roles' },
          { id: 'propias', label: 'Personalizada' },
        ]}
      />
      {tab === 'equipos' && <TeamRoulette />}
      {tab === 'campeon' && <ChampionRoulette />}
      {tab === 'rol' && <RoleRoulette />}
      {tab === 'propias' && <CustomWheels />}
    </>
  );
}
