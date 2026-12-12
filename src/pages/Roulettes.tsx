import { useMemo, useState } from 'react';
import { cryptoRng, pick, sample, shuffle, uid } from '../core/rng';
import { DEFAULT_ROLE_SET, ROLE_LABEL, ROLES, type CustomWheel, type GameSide, type Team } from '../core/types';
import { CHALLENGES, COMPS, DICE_FACES, RESTRICTIONS, type CompChallenge } from '../data/content';
import { img, ROLE_TAGS, TAG_LABEL, useChampions, type Champ } from '../data/ddragon';
import { deleteWheel, savePlayer, saveWheel, setPending, useApp } from '../store/store';
import { Avatar, ChampIcon, ChampMulti, PlayerPicker, playerName, useReel, Wheel } from '../ui/bits';
import { askConfirm, Btn, Chip, cx, Field, navigate, Panel, RoleIcon, Segmented, Tabs } from '../ui/kit';
import { TeamWheelDrawer } from '../ui/TeamWheel';

type TabId = 'equipos' | 'campeon' | 'rol' | 'draft' | 'restricciones' | 'dados' | 'compos' | 'propias';

const MODE_PRESETS = [
  { id: 'grieta', label: 'Grieta 5v5', desc: '2 equipos × 5 · con roles', gameMode: 'Grieta del Invocador', teamSize: 5, teamCount: 2, roleMode: 'preference' as const },
  { id: 'aram', label: 'ARAM / Caos', desc: '2 equipos · sin roles fijos', gameMode: 'ARAM', teamSize: 5, teamCount: 2, roleMode: 'none' as const },
  { id: 'arena', label: 'Arena 2v2v2v2', desc: 'Hasta 4 dúos en pareja', gameMode: 'Personalizado', teamSize: 2, teamCount: 4, roleMode: 'none' as const },
  { id: 'duelo', label: 'Duelo 1v1', desc: 'Abismo de los Lamentos', gameMode: '1v1 Abismo de los Lamentos', teamSize: 1, teamCount: 2, roleMode: 'none' as const },
  { id: 'custom', label: 'Personalizado', desc: 'Configura tamaño y equipos', gameMode: 'Personalizado', teamSize: 3, teamCount: 2, roleMode: 'random' as const },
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
  const [modeRollMsg, setModeRollMsg] = useState<string | null>(null);

  const picked = useMemo(() => app.players.filter((p) => selected.includes(p.id)), [app.players, selected]);
  const need = teamSize * teamCount;

  const applyPreset = (id: (typeof MODE_PRESETS)[number]['id']) => {
    const p = MODE_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setPresetId(id);
    setGameMode(p.gameMode);
    if (id === 'arena') {
      const autoTeams = Math.min(4, Math.max(2, Math.floor(selected.length / 2) || 2));
      setTeamSize(2);
      setTeamCount(autoTeams);
    } else if (id === 'aram') {
      const autoSize = Math.min(5, Math.max(1, Math.floor(selected.length / 2) || 5));
      setTeamSize(autoSize);
      setTeamCount(2);
    } else {
      setTeamSize(p.teamSize);
      setTeamCount(p.teamCount);
    }
    setRoleMode(p.roleMode);
    setDrawn(null);
  };

  const spinMode = () => {
    const pool = MODE_PRESETS.filter((p) => p.id !== 'custom');
    const chosen = pick(pool);
    applyPreset(chosen.id);
    setModeRollMsg(`Modo sorteado: ${chosen.label} (${chosen.desc})`);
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
        title="1. Elige el modo de juego y los participantes"
        actions={
          <div className="row gap-s wrap">
            <Btn small onClick={spinMode}>
              🎡 Sortear modo de juego
            </Btn>
            <Btn small kind="ghost" onClick={() => (setSelected(app.players.map((p) => p.id)), setDrawn(null))}>
              Todos ({app.players.length})
            </Btn>
            <Btn small kind="ghost" onClick={() => (setSelected([]), setDrawn(null))}>
              Ninguno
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

        {modeRollMsg && <div className="notice ok">{modeRollMsg}</div>}

        <div className="row gap wrap center-y">
          <Field label="Jugadores por equipo" group>
            <Segmented value={teamSize} onChange={(n) => (setTeamSize(n), setDrawn(null))} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}` }))} />
          </Field>
          <Field label="Cantidad de equipos" group>
            <Segmented value={teamCount} onChange={(n) => (setTeamCount(n), setDrawn(null))} options={[2, 3, 4].map((n) => ({ value: n, label: `${n} equipos` }))} />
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
          <input value={quickName} onChange={(e) => setQuickName(e.target.value)} placeholder="Añadir persona rápida al sorteo (escribe un nombre y pulsa Enter)…" maxLength={24} />
          <Btn small type="submit" disabled={!quickName.trim()}>
            + Añadir
          </Btn>
        </form>

        {app.players.length > 0 ? (
          <PlayerPicker players={app.players} selected={selected} onChange={(ids) => (setSelected(ids), setDrawn(null))} />
        ) : (
          <p className="muted">Añade al menos {need} personas arriba para girar la ruleta principal.</p>
        )}

        {selected.length < need && (
          <div className="notice warn">
            Seleccionados: {selected.length} de {need} necesarios ({teamCount} equipos de {teamSize}). Puedes añadir más personas arriba o ajustar el tamaño del equipo.
          </div>
        )}
      </Panel>

      {selected.length >= need && (
        <Panel
          title={`2. Ruleta principal · ${MODE_PRESETS.find((x) => x.id === presetId)?.label ?? gameMode} (${teamCount}×${teamSize})`}
          actions={
            <div className="row gap-s wrap">
              <Btn small onClick={rollFirstPick} disabled={rollingDie}>
                {rollingDie ? 'Lanzando dado…' : '🎲 Dado: ¿quién elige primero?'}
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
                <strong>{firstPick.team}</strong> elige primero (Lado azul / First Pick)
              </span>
            </div>
          )}
          <TeamWheelDrawer
            players={picked}
            teamCount={teamCount}
            teamSize={teamSize}
            roleSet={roleMode === 'none' ? [] : DEFAULT_ROLE_SET[teamSize] ?? []}
            roleMode={roleMode}
            onComplete={setDrawn}
          />
        </Panel>
      )}
    </div>
  );
}

function ChampionRoulette() {
  const { data, error } = useChampions();
  const [tags, setTags] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [history, setHistory] = useState<Champ[]>([]);
  const reel = useReel<Champ>();
  const pool = useMemo(() => (data?.list ?? []).filter((c) => !excluded.includes(c.id) && (tags.length === 0 || c.tags.some((t) => tags.includes(t)))), [data, tags, excluded]);
  if (!data) return <p className="muted">{error ? 'No se pudo cargar la lista de campeones (sin conexión con Data Dragon).' : 'Cargando campeones…'}</p>;
  const spin = () => {
    if (!pool.length) return;
    const final = pick(pool);
    reel.roll(pool, final, () => setHistory((h) => [final, ...h].slice(0, 8)));
  };
  const c = reel.showing;
  return (
    <div className="grid-2">
      <Panel title="Ruleta de campeones">
        <div className={cx('champ-reveal', reel.rolling && 'rolling')} style={c ? { backgroundImage: `linear-gradient(180deg, #0a0a0c22, #0a0a0ce6), url(${img.splash(c.id)})` } : undefined}>
          {c ? (
            <>
              <h3>{c.name}</h3>
              <p>{c.title}</p>
              <span className="row gap-s center">
                {c.tags.map((t) => (
                  <span key={t} className="tag">
                    {TAG_LABEL[t] ?? t}
                  </span>
                ))}
              </span>
            </>
          ) : (
            <p className="muted">Pulsa para sortear entre {pool.length} campeones.</p>
          )}
        </div>
        <div className="row gap center">
          <Btn kind="primary" onClick={spin} disabled={reel.rolling || pool.length === 0}>
            {reel.rolling ? 'Sorteando…' : 'Sortear campeón'}
          </Btn>
          {c && !reel.rolling && (
            <Btn onClick={() => setExcluded([...excluded, c.id])}>Excluir a {c.name}</Btn>
          )}
        </div>
        {history.length > 1 && (
          <div className="row gap-s center wrap">
            <span className="muted">Anteriores:</span>
            {history.slice(1).map((h, i) => (
              <ChampIcon key={`${h.id}${i}`} id={h.id} size={28} />
            ))}
          </div>
        )}
      </Panel>
      <Panel title="Filtros">
        <Field label="Clases" hint="Sin ninguna marcada entran todas.">
          <div className="row gap wrap">
            {Object.keys(TAG_LABEL).map((t) => (
              <Chip key={t} on={tags.includes(t)} onClick={() => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}>
                {TAG_LABEL[t]}
              </Chip>
            ))}
          </div>
        </Field>
        <Field label="Campeones excluidos">
          <ChampMulti value={excluded} onChange={setExcluded} />
        </Field>
        <p className="muted">{pool.length} campeones en el bombo.</p>
      </Panel>
    </div>
  );
}

function RoleRoulette() {
  const app = useApp();
  const [result, setResult] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [assigned, setAssigned] = useState<Record<string, string>>({});
  const byId = new Map(app.players.map((p) => [p.id, p]));
  const assign = () => {
    const out: Record<string, string> = {};
    // De cinco en cinco: cada tanda recibe los cinco roles barajados, sin repetir.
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
        <Wheel entries={ROLES.map((r) => ({ label: ROLE_LABEL[r] }))} onResult={(i) => setResult(ROLES[i])} size={300} />
        {result && (
          <p className="wheel-result">
            <RoleIcon role={result} size={26} /> {ROLE_LABEL[result]}
          </p>
        )}
      </Panel>
      <Panel title="Repartir roles a varios jugadores">
        <PlayerPicker players={app.players} selected={selected} onChange={setSelected} />
        <Btn kind="primary" disabled={selected.length === 0} onClick={assign}>
          Sortear roles sin repetir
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

function RandomDraft() {
  const app = useApp();
  const { data } = useChampions();
  const pending = app.pending;
  const [selected, setSelected] = useState<string[]>(() => pending?.sides.flatMap((s) => s.players.map((p) => p.playerId)) ?? []);
  const [byRole, setByRole] = useState(true);
  const [banned, setBanned] = useState<string[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const byId = new Map(app.players.map((p) => [p.id, p]));
  const roleOf = (id: string) => pending?.sides.flatMap((s) => s.players).find((p) => p.playerId === id)?.role ?? byId.get(id)?.roles[0];

  const drawFor = (id: string, taken: Set<string>): string | undefined => {
    if (!data) return undefined;
    const free = data.list.filter((c) => !taken.has(c.id) && !banned.includes(c.id));
    const role = roleOf(id);
    const fit = byRole && role && ROLE_TAGS[role] ? free.filter((c) => ROLE_TAGS[role].includes(c.tags[0])) : free;
    return (fit.length ? pick(fit) : free.length ? pick(free) : undefined)?.id;
  };
  const run = () => {
    const taken = new Set<string>();
    const out: Record<string, string> = {};
    for (const id of selected) {
      const c = drawFor(id, taken);
      if (c) {
        out[id] = c;
        taken.add(c);
      }
    }
    setDraft(out);
  };
  const reroll = (id: string) => {
    const taken = new Set(Object.values(draft));
    const c = drawFor(id, taken);
    if (c) setDraft({ ...draft, [id]: c });
  };

  return (
    <div className="grid-2">
      <Panel title="Draft aleatorio">
        {pending && <p className="muted">Se han preseleccionado los jugadores de la partida en preparación, con sus roles.</p>}
        <PlayerPicker players={app.players} selected={selected} onChange={setSelected} />
        <label className="check">
          <input type="checkbox" checked={byRole} onChange={(e) => setByRole(e.target.checked)} /> Campeones acordes al rol de cada jugador (por clase)
        </label>
        <Field label="Vetos">
          <ChampMulti value={banned} onChange={setBanned} />
        </Field>
        <Btn kind="primary" disabled={!data || selected.length === 0} onClick={run}>
          Sortear campeones sin repetir
        </Btn>
      </Panel>
      <Panel title="Resultado del draft">
        {Object.keys(draft).length === 0 ? (
          <p className="muted">Cada jugador recibirá un campeón distinto. Puedes repetir el sorteo de uno solo.</p>
        ) : (
          <ul className="draft-list">
            {selected.filter((id) => draft[id]).map((id) => {
              const role = roleOf(id);
              return (
                <li key={id}>
                  <ChampIcon id={draft[id]} size={44} />
                  <span className="history-main">
                    <strong>{data?.byId[draft[id]]?.name}</strong>
                    <small>
                      {playerName(byId.get(id))}
                      {role ? ` · ${ROLE_LABEL[role] ?? role}` : ''}
                    </small>
                  </span>
                  <Btn small kind="ghost" onClick={() => reroll(id)}>
                    Otro
                  </Btn>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function RestrictionDraw() {
  const [count, setCount] = useState(2);
  const [drawn, setDrawn] = useState<string[]>([]);
  const [wheelPick, setWheelPick] = useState<string | null>(null);
  const wheelEntries = useMemo(() => sample(RESTRICTIONS, 10).map((label) => ({ label })), []);
  return (
    <div className="grid-2">
      <Panel title="Ruleta de restricciones">
        <Wheel entries={wheelEntries} onResult={(i) => setWheelPick(wheelEntries[i].label)} />
        {wheelPick && <p className="wheel-result">{wheelPick}</p>}
      </Panel>
      <Panel title="Sorteo múltiple">
        <Field label={`¿Cuántas restricciones? ${count}`}>
          <input type="range" min={1} max={5} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </Field>
        <Btn kind="primary" onClick={() => setDrawn(sample(RESTRICTIONS, count))}>
          Sortear restricciones
        </Btn>
        {drawn.length > 0 && (
          <ol className="bullets big">
            {drawn.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}

function ChallengeDice() {
  const [roll, setRoll] = useState<{ d6: number; d20: number } | null>(null);
  const reel = useReel<number>();
  const throwDice = () => {
    const d6 = Math.floor(cryptoRng() * 6) + 1;
    const d20 = Math.floor(cryptoRng() * 20) + 1;
    reel.roll([1, 2, 3, 4, 5, 6], d6, () => setRoll({ d6, d20 }));
  };
  return (
    <Panel title="Dados de desafío">
      <p className="muted">El dado de 6 caras decide a quién le toca; el de 20, qué reto.</p>
      <div className="dice-row">
        <span className={cx('die', reel.rolling && 'rolling')} aria-label="Dado de 6 caras">
          {reel.showing ?? '?'}
        </span>
        <span className={cx('die d20', reel.rolling && 'rolling')} aria-label="Dado de 20 caras">
          {reel.rolling || !roll ? '?' : roll.d20}
        </span>
      </div>
      <div className="row center">
        <Btn kind="primary" onClick={throwDice} disabled={reel.rolling}>
          Tirar los dados
        </Btn>
      </div>
      {roll && !reel.rolling && (
        <div className="dice-result">
          <span className="tag accent">{DICE_FACES[roll.d6 - 1]}</span>
          <p>{CHALLENGES[roll.d20 - 1]}</p>
        </div>
      )}
      <details>
        <summary>Ver la tabla completa de retos</summary>
        <ol className="bullets">
          {CHALLENGES.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ol>
      </details>
    </Panel>
  );
}

function CompChallenges() {
  const [comp, setComp] = useState<{ blue: CompChallenge; red: CompChallenge } | null>(null);
  return (
    <Panel title="Desafíos de composición">
      <p className="muted">Cada equipo recibe una condición distinta para armar su composición.</p>
      <div className="row center">
        <Btn
          kind="primary"
          onClick={() => {
            const [blue, red] = sample(COMPS, 2);
            setComp({ blue, red });
          }}
        >
          Sortear composiciones
        </Btn>
      </div>
      {comp && (
        <div className="grid-2">
          {(['blue', 'red'] as const).map((side) => (
            <div key={side} className={cx('comp-card', side)}>
              <small>{side === 'blue' ? 'Lado azul' : 'Lado rojo'}</small>
              <h3>{comp[side].name}</h3>
              <p>{comp[side].detail}</p>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function CustomWheels() {
  const app = useApp();
  const [activeId, setActiveId] = useState<string | null>(app.wheels[0]?.id ?? null);
  const [result, setResult] = useState<string | null>(null);
  const [line, setLine] = useState('');
  const wheel = app.wheels.find((w) => w.id === activeId);
  const update = (change: Partial<CustomWheel>) => wheel && saveWheel({ ...wheel, ...change });
  const create = () => {
    const w: CustomWheel = { id: uid(), name: 'Ruleta nueva', entries: [{ label: 'Opción 1', weight: 1 }, { label: 'Opción 2', weight: 1 }] };
    saveWheel(w);
    setActiveId(w.id);
    setResult(null);
  };
  return (
    <div className="grid-2">
      <Panel title="Mis ruletas" actions={<Btn small kind="primary" onClick={create}>Nueva ruleta</Btn>}>
        {app.wheels.length === 0 && <p className="muted">Crea ruletas con lo que quieras: quién paga, qué mapa, qué castigo…</p>}
        <div className="row gap wrap">
          {app.wheels.map((w) => (
            <Chip key={w.id} on={w.id === activeId} onClick={() => (setActiveId(w.id), setResult(null))}>
              {w.name}
            </Chip>
          ))}
        </div>
        {wheel && (
          <div className="col gap">
            <Field label="Nombre">
              <input value={wheel.name} onChange={(e) => update({ name: e.target.value })} maxLength={40} />
            </Field>
            <Field label="Opciones" hint="El peso sube o baja la probabilidad de cada una.">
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
      <Panel title={wheel?.name ?? 'Ruleta'}>
        {wheel && wheel.entries.length >= 2 ? (
          <>
            <Wheel key={wheel.id + wheel.entries.length} entries={wheel.entries} onResult={(i) => setResult(wheel.entries[i].label)} />
            {result && <p className="wheel-result">{result}</p>}
          </>
        ) : (
          <p className="muted">Elige o crea una ruleta con al menos dos opciones.</p>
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
          <h1>Ruletas y sorteos</h1>
          <p className="muted">Azar visual para armar equipos 5v5, elegir campeones, roles y retos antes de entrar a la Grieta.</p>
        </div>
      </header>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'equipos', label: 'Ruleta principal' },
          { id: 'campeon', label: 'Campeón' },
          { id: 'rol', label: 'Rol' },
          { id: 'draft', label: 'Draft aleatorio' },
          { id: 'restricciones', label: 'Restricciones' },
          { id: 'dados', label: 'Dados de desafío' },
          { id: 'compos', label: 'Composiciones' },
          { id: 'propias', label: 'Mis ruletas' },
        ]}
      />
      {tab === 'equipos' && <TeamRoulette />}
      {tab === 'campeon' && <ChampionRoulette />}
      {tab === 'rol' && <RoleRoulette />}
      {tab === 'draft' && <RandomDraft />}
      {tab === 'restricciones' && <RestrictionDraw />}
      {tab === 'dados' && <ChallengeDice />}
      {tab === 'compos' && <CompChallenges />}
      {tab === 'propias' && <CustomWheels />}
    </>
  );
}
