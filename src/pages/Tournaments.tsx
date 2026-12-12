import { useMemo, useState } from 'react';
import { computeStandings, matchTitle, resolveBracket, tournamentChampion, winsNeeded, type MatchState } from '../core/bracket';
import { sample, shuffle, uid } from '../core/rng';
import { generateTeams } from '../core/teams';
import { FORMAT_LABEL, ROLE_LABEL, type GameSide, type Player, type Team, type TMatch, type Tournament, type TournamentFormat } from '../core/types';
import { RESTRICTIONS, TEAM_NAMES } from '../data/content';
import { createTournament, deleteTournament, reportSeriesGame, setPrediction, teamSide, undoSeriesGame, useApp } from '../store/store';
import { Avatar, Celebration, ChampIcon, ChampMulti, PlayerPicker, playerName, VsBoard } from '../ui/bits';
import { askConfirm, Btn, Chip, cx, Empty, Field, fmtDate, Modal, navigate, Panel, RoleIcon, Segmented, Tabs } from '../ui/kit';
import { ResultDialog } from '../ui/ResultDialog';
import { defaultSetup, TeamSetup, type SetupOptions } from '../ui/TeamSetup';
import { TeamWheelDrawer } from '../ui/TeamWheel';
import { toGen } from './QuickMatch';

const boLabel = (n: number) => `BO${n}`;
const BO_OPTIONS = [1, 3, 5].map((n) => ({ value: n, label: `Mejor de ${n} (BO${n})` }));

// ───────────────────────── Lista ─────────────────────────

export function TournamentsPage() {
  const app = useApp();
  const list = app.tournaments.slice().sort((a, b) => b.createdAt - a.createdAt);
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Torneos</h1>
          <p className="muted">Eliminatorias, doble eliminación o liga, de 1v1 a 5v5, con series BO1, BO3 y BO5.</p>
        </div>
        <Btn kind="primary" onClick={() => navigate('torneos/nuevo')}>
          Crear torneo
        </Btn>
      </header>
      {list.length === 0 ? (
        <Empty title="Ningún torneo todavía" action={<Btn kind="primary" onClick={() => navigate('torneos/nuevo')}>Crear el primero</Btn>}>
          Monta un cuadro con tus amigos y que el bracket se actualice solo al confirmar cada ganador.
        </Empty>
      ) : (
        <div className="card-grid">
          {list.map((t) => {
            const champ = tournamentChampion(t);
            const states = resolveBracket(t.matches);
            const played = t.matches.filter((m) => states[m.id].decided && !states[m.id].walkover).length;
            const total = t.matches.filter((m) => !states[m.id].walkover).length;
            return (
              <button key={t.id} type="button" className={cx('tournament-card', champ && 'done')} onClick={() => navigate(`torneos/${t.id}`)}>
                <span className="tag">{champ ? 'Finalizado' : played ? 'En juego' : 'Por empezar'}</span>
                <h3>{t.name}</h3>
                <p>
                  {FORMAT_LABEL[t.format]} · {t.teamSize}v{t.teamSize} · {boLabel(t.bestOf)}
                </p>
                <p className="muted">
                  {t.teams.length} equipos · {played}/{total} series · {fmtDate(t.createdAt)}
                </p>
                {champ && <p className="accent">Campeón: {t.teams.find((x) => x.id === champ)?.name}</p>}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}

// ───────────────────────── Asistente de creación ─────────────────────────

const PRESETS: { id: string; title: string; desc: string; tag: string; format: TournamentFormat; teamSize: number; bestOf: number; finalBestOf: number; gameMode: string }[] = [
  { id: 'copa5', title: 'Copa 5v5', desc: 'Eliminación directa clásica en la Grieta, con final al mejor de 3.', tag: '5v5 · Recomendado', format: 'single', teamSize: 5, bestOf: 1, finalBestOf: 3, gameMode: 'Grieta del Invocador' },
  { id: 'doble5', title: 'Doble eliminación 5v5', desc: 'Llave superior e inferior: nadie queda fuera por una sola derrota.', tag: '5v5 · Competitivo', format: 'double', teamSize: 5, bestOf: 1, finalBestOf: 3, gameMode: 'Grieta del Invocador' },
  { id: 'liga5', title: 'Liga 5v5', desc: 'Todos contra todos por jornadas y tabla de clasificación.', tag: '5v5 · Todos juegan', format: 'roundrobin', teamSize: 5, bestOf: 1, finalBestOf: 1, gameMode: 'Grieta del Invocador' },
  { id: 'uno', title: 'Torneo 1v1', desc: 'Duelos individuales en el Abismo de los Lamentos.', tag: '1v1 · Rápido', format: 'single', teamSize: 1, bestOf: 1, finalBestOf: 3, gameMode: '1v1 Abismo de los Lamentos' },
];

export function TournamentWizard() {
  const app = useApp();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [preset, setPreset] = useState<string>('copa5');
  const [name, setName] = useState(`Copa ${app.settings.groupName}`);
  const [format, setFormat] = useState<TournamentFormat>('single');
  const [bestOf, setBestOf] = useState(1);
  const [finalBestOf, setFinalBestOf] = useState(3);
  const [thirdPlace, setThirdPlace] = useState(false);
  const [doubleRound, setDoubleRound] = useState(false);
  const [setup, setSetup] = useState<SetupOptions>(defaultSetup);
  const [rules, setRules] = useState('');
  const [banned, setBanned] = useState<string[]>([]);
  const [restrictions, setRestrictions] = useState<string[]>([]);
  const [customRestriction, setCustomRestriction] = useState('');
  const [selected, setSelected] = useState<string[]>(() => app.players.map((p) => p.id));
  const [drawMode, setDrawMode] = useState<'wheel' | 'balanced' | 'random'>('wheel');
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [swap, setSwap] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);

  const teamCount = Math.floor(selected.length / setup.teamSize);
  const leftover = selected.length - teamCount * setup.teamSize;
  const minTeams = format === 'double' ? 3 : 2;
  const needPlayers = minTeams * setup.teamSize;
  const selectedPlayers = useMemo(() => app.players.filter((p) => selected.includes(p.id)), [app.players, selected]);

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setPreset(p.id);
    setFormat(p.format);
    setBestOf(p.bestOf);
    setFinalBestOf(p.finalBestOf);
    setSetup((prev) => ({ ...prev, teamSize: p.teamSize, gameMode: p.gameMode }));
    setTeams(null);
  };

  const makeTeams = (balanceOverride?: 'balanced' | 'random') => {
    try {
      const res = generateTeams(selectedPlayers.map(toGen), {
        teamCount,
        teamSize: setup.teamSize,
        balance: balanceOverride ?? setup.balance,
        roleSet: setup.roleSet,
        roleMode: setup.roleMode,
      });
      const names = teamCount === 2 ? ['Equipo Azul', 'Equipo Rojo'] : sample(TEAM_NAMES, teamCount);
      setTeams(
        res.teams.map((t, i) => ({
          id: uid(),
          name: setup.teamSize === 1 ? playerName(byId.get(t.playerIds[0])) : names[i] ?? `Equipo ${i + 1}`,
          hue: teamCount === 2 ? (i === 0 ? 215 : 352) : Math.round((360 / teamCount) * i + 18) % 360,
          playerIds: t.playerIds,
          roles: t.roles,
        })),
      );
      setError(null);
      setSwap(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const clickPlayer = (id: string) => {
    if (!teams) return;
    if (!swap) return setSwap(id);
    if (swap !== id) {
      setTeams(
        teams.map((t) => {
          const ids = t.playerIds.map((p) => (p === swap ? id : p === id ? swap : p));
          const roles: Record<string, string> = {};
          // El rol se queda en el hueco, no viaja con el jugador.
          t.playerIds.forEach((p, i) => t.roles[p] && (roles[ids[i]] = t.roles[p]));
          return { ...t, playerIds: ids, roles, name: setup.teamSize === 1 ? playerName(byId.get(ids[0])) : t.name };
        }),
      );
    }
    setSwap(null);
  };

  const create = () => {
    if (!teams) return;
    const id = createTournament({
      name: name.trim() || 'Torneo sin nombre',
      format,
      teamSize: setup.teamSize,
      bestOf,
      finalBestOf: format === 'roundrobin' ? bestOf : finalBestOf,
      thirdPlace: format === 'single' && thirdPlace,
      doubleRound: format === 'roundrobin' && doubleRound,
      gameMode: setup.gameMode,
      rules: rules.trim(),
      bannedChampions: banned,
      restrictions,
      roleSet: setup.roleMode === 'none' ? [] : setup.roleSet,
      teams,
    });
    navigate(`torneos/${id}`);
  };

  if (app.players.length < 2) {
    return (
      <Empty title="Faltan jugadores" action={<Btn kind="primary" onClick={() => navigate('jugadores')}>Ir a jugadores</Btn>}>
        Añade jugadores antes de crear un torneo.
      </Empty>
    );
  }

  const STEPS = [
    { n: 1 as const, label: '1 · Formato' },
    { n: 2 as const, label: `2 · Jugadores (${selected.length})` },
    { n: 3 as const, label: '3 · Ruleta y equipos' },
    { n: 4 as const, label: '4 · Reglas y crear' },
  ];

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Nuevo torneo</h1>
          <p className="muted">
            {setup.teamSize}v{setup.teamSize} · {FORMAT_LABEL[format]} · {boLabel(bestOf)}
          </p>
        </div>
        <Btn kind="ghost" onClick={() => navigate('torneos')}>
          Cancelar
        </Btn>
      </header>

      <nav className="wizard-steps" aria-label="Pasos del torneo">
        {STEPS.map((s) => {
          const locked = (s.n === 3 && teamCount < minTeams) || (s.n === 4 && !teams);
          return (
            <button key={s.n} type="button" className={cx('wizard-step', step === s.n && 'on', step > s.n && 'done')} disabled={locked} onClick={() => setStep(s.n)}>
              {s.label}
            </button>
          );
        })}
      </nav>

      {step === 1 && (
        <>
          <div className="preset-grid">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" className={cx('preset-card', preset === p.id && 'on')} onClick={() => applyPreset(p)}>
                <span className="tag">{p.tag}</span>
                <strong>{p.title}</strong>
                <small>{p.desc}</small>
              </button>
            ))}
          </div>

          <div className="grid-2">
            <Panel title="Detalles del torneo">
              <div className="col gap">
                <Field label="Nombre del torneo">
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
                </Field>
                <Field label="Formato">
                  <Segmented value={format} onChange={(v) => (setFormat(v), setPreset('custom'))} options={(Object.keys(FORMAT_LABEL) as TournamentFormat[]).map((f) => ({ value: f, label: FORMAT_LABEL[f] }))} />
                </Field>
                <Field label="Partidas por enfrentamiento">
                  <Segmented value={bestOf} onChange={setBestOf} options={BO_OPTIONS} />
                </Field>
                {format !== 'roundrobin' && (
                  <Field label={format === 'double' ? 'Gran final' : 'Final'}>
                    <Segmented value={finalBestOf} onChange={setFinalBestOf} options={BO_OPTIONS} />
                  </Field>
                )}
                {format === 'single' && (
                  <label className="check">
                    <input type="checkbox" checked={thirdPlace} onChange={(e) => setThirdPlace(e.target.checked)} /> Jugar partido por el tercer puesto
                  </label>
                )}
                {format === 'roundrobin' && (
                  <label className="check">
                    <input type="checkbox" checked={doubleRound} onChange={(e) => setDoubleRound(e.target.checked)} /> Ida y vuelta (cada cruce se juega dos veces)
                  </label>
                )}
              </div>
            </Panel>
            <Panel title="Modalidad y roles">
              <TeamSetup
                value={setup}
                onChange={(v) => {
                  setSetup(v);
                  setPreset('custom');
                  setTeams(null);
                }}
              />
            </Panel>
          </div>
          <div className="row gap end">
            <Btn kind="primary" onClick={() => setStep(2)}>
              Siguiente: elegir jugadores →
            </Btn>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <Panel
            title={`¿Quiénes juegan? · ${selected.length} seleccionados`}
            actions={
              <>
                <Btn small kind="ghost" onClick={() => (setSelected(app.players.map((p) => p.id)), setTeams(null))}>
                  Todos
                </Btn>
                <Btn small kind="ghost" onClick={() => (setSelected([]), setTeams(null))}>
                  Ninguno
                </Btn>
              </>
            }
          >
            <div className={cx('notice', teamCount >= minTeams ? 'ok' : 'warn')}>
              {teamCount < minTeams
                ? `Te faltan ${needPlayers - selected.length} jugadores para armar al menos ${minTeams} equipos de ${setup.teamSize}v${setup.teamSize}.`
                : `Perfecto: saldrán ${teamCount} equipos de ${setup.teamSize}v${setup.teamSize}.${leftover ? ` (${leftover} quedará${leftover > 1 ? 'n' : ''} en banquillo por sorteo).` : ''}`}
            </div>
            <PlayerPicker
              players={app.players}
              selected={selected}
              onChange={(ids) => {
                setSelected(ids);
                setTeams(null);
              }}
            />
          </Panel>
          <div className="row between">
            <Btn kind="ghost" onClick={() => setStep(1)}>
              ← Volver a formato
            </Btn>
            <Btn kind="primary" disabled={teamCount < minTeams} onClick={() => setStep(3)}>
              Siguiente: ruleta y equipos →
            </Btn>
          </div>
        </>
      )}

      {step === 3 && (
        <>
          <Panel title="¿Cómo quieres formar los equipos?">
            <div className="preset-grid three">
              <button
                type="button"
                className={cx('preset-card', drawMode === 'wheel' && 'on')}
                onClick={() => {
                  setDrawMode('wheel');
                  setTeams(null);
                }}
              >
                <span className="tag">Visual y divertido</span>
                <strong>Ruleta de equipos</strong>
                <small>Gira la ruleta para sortear a cada jugador uno a uno en directo.</small>
              </button>
              <button
                type="button"
                className={cx('preset-card', drawMode === 'balanced' && 'on')}
                onClick={() => {
                  setDrawMode('balanced');
                  makeTeams('balanced');
                }}
              >
                <span className="tag">Más parejo</span>
                <strong>Equilibrado por puntos</strong>
                <small>Reparte equipos lo más igualados posible según el nivel del grupo.</small>
              </button>
              <button
                type="button"
                className={cx('preset-card', drawMode === 'random' && 'on')}
                onClick={() => {
                  setDrawMode('random');
                  makeTeams('random');
                }}
              >
                <span className="tag">Instantáneo</span>
                <strong>Al azar rápido</strong>
                <small>Mezcla a todos los jugadores al instante.</small>
              </button>
            </div>
            {error && <div className="notice warn">{error}</div>}
          </Panel>

          {drawMode === 'wheel' && !teams && (
            <Panel title={`Ruleta de equipos (${teamCount} equipos de ${setup.teamSize}v${setup.teamSize})`}>
              <TeamWheelDrawer
                players={selectedPlayers}
                teamCount={teamCount}
                teamSize={setup.teamSize}
                roleSet={setup.roleSet}
                roleMode={setup.roleMode}
                onComplete={(drawn) => setTeams(drawn)}
              />
            </Panel>
          )}

          {teams && (
            <Panel
              title="Equipos listos (puedes ajustar nombres o intercambiar jugadores)"
              actions={
                <div className="row gap-s wrap">
                  <Btn small onClick={() => setTeams(shuffle(teams))}>
                    Sortear cruces del cuadro
                  </Btn>
                  <Btn small kind="ghost" onClick={() => (drawMode === 'wheel' ? setTeams(null) : makeTeams(drawMode))}>
                    Volver a sortear
                  </Btn>
                </div>
              }
            >
              <p className="muted">{swap ? 'Ahora pulsa al jugador con el que quieres intercambiarlo.' : 'Pulsa dos jugadores para intercambiarlos de equipo. Los nombres de equipo son editables.'}</p>
              <div className="team-grid">
                {teams.map((t, i) => (
                  <div key={t.id} className="team-card" style={{ '--hue': t.hue } as React.CSSProperties}>
                    <div className="team-card-head">
                      <span className="seed">{i + 1}</span>
                      <input value={t.name} aria-label="Nombre del equipo" onChange={(e) => setTeams(teams.map((x) => (x.id === t.id ? { ...x, name: e.target.value } : x)))} maxLength={30} />
                      <small>{Math.round(t.playerIds.reduce((s, id) => s + (byId.get(id)?.rating ?? 1000), 0) / t.playerIds.length)} pts</small>
                    </div>
                    {t.playerIds.map((id) => (
                      <button key={id} type="button" className={cx('team-player', swap === id && 'sel')} onClick={() => clickPlayer(id)}>
                        <Avatar player={byId.get(id)} size={28} />
                        <span>{playerName(byId.get(id))}</span>
                        {t.roles[id] && (
                          <small>
                            <RoleIcon role={t.roles[id]} size={14} /> {ROLE_LABEL[t.roles[id]] ?? t.roles[id]}
                          </small>
                        )}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            </Panel>
          )}

          <div className="row between">
            <Btn kind="ghost" onClick={() => setStep(2)}>
              ← Volver a jugadores
            </Btn>
            <div className="row gap">
              {teams && (
                <Btn onClick={() => setStep(4)}>
                  Añadir reglas y vetos (opcional)
                </Btn>
              )}
              <Btn kind="primary" disabled={!teams} onClick={create}>
                Crear torneo ahora
              </Btn>
            </div>
          </div>
        </>
      )}

      {step === 4 && (
        <>
          <Panel title="Reglas, vetos y restricciones (opcional)">
            <div className="grid-2">
              <div className="col gap">
                <Field label="Reglas personalizadas">
                  <textarea rows={4} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="Ej.: 10 minutos de tolerancia, pausas de máximo 5 minutos, el equipo de arriba elige lado…" />
                </Field>
                <Field label="Campeones vetados en todo el torneo">
                  <ChampMulti value={banned} onChange={setBanned} />
                </Field>
              </div>
              <Field label="Restricciones divertidas">
                <div className="row gap wrap">
                  {[...RESTRICTIONS.slice(0, 10), ...restrictions.filter((r) => !RESTRICTIONS.slice(0, 10).includes(r))].map((r) => (
                    <Chip key={r} on={restrictions.includes(r)} onClick={() => setRestrictions(restrictions.includes(r) ? restrictions.filter((x) => x !== r) : [...restrictions, r])}>
                      {r}
                    </Chip>
                  ))}
                </div>
                <div className="row gap">
                  <input value={customRestriction} onChange={(e) => setCustomRestriction(e.target.value)} placeholder="Otra restricción…" />
                  <Btn
                    small
                    disabled={!customRestriction.trim()}
                    onClick={() => {
                      setRestrictions([...new Set([...restrictions, customRestriction.trim()])]);
                      setCustomRestriction('');
                    }}
                  >
                    Añadir
                  </Btn>
                </div>
              </Field>
            </div>
          </Panel>
          <div className="row between">
            <Btn kind="ghost" onClick={() => setStep(3)}>
              ← Volver a equipos
            </Btn>
            <Btn kind="primary" disabled={!teams} onClick={create}>
              Crear torneo y generar el cuadro
            </Btn>
          </div>
        </>
      )}
    </>
  );
}

// ───────────────────────── Vista del torneo ─────────────────────────

function MatchCard({ m, st, teams, onOpen, label }: { m: TMatch; st: MatchState; teams: Map<string, Team>; onOpen: () => void; label?: string }) {
  const row = (res: MatchState['a'], score: number) => {
    const team = res && res !== 'BYE' ? teams.get(res) : undefined;
    const won = st.decided && st.winner === res && res !== 'BYE';
    return (
      <span className={cx('mc-row', won && 'won', st.decided && !won && 'lost', !team && 'tbd')}>
        <i className="mc-dot" style={team ? { background: `hsl(${team.hue} 62% 55%)` } : undefined} />
        <span className="mc-name">{team ? team.name : res === 'BYE' ? 'Pase directo' : 'Por definir'}</span>
        {team && !st.walkover && <b>{score}</b>}
      </span>
    );
  };
  const clickable = st.playable || (st.decided && !st.walkover);
  return (
    <button type="button" className={cx('match-card', st.playable && 'playable', st.decided && 'decided', st.walkover && 'walkover')} disabled={!clickable} onClick={onOpen}>
      <span className="mc-meta">
        {label ?? m.id} · {boLabel(m.bestOf)}
        {st.playable && <em>{st.scoreA + st.scoreB > 0 ? 'En juego' : 'Listo'}</em>}
      </span>
      {row(st.a, st.scoreA)}
      {row(st.b, st.scoreB)}
    </button>
  );
}

function Bracket({ t, states, onOpen }: { t: Tournament; states: Record<string, MatchState>; onOpen: (m: TMatch) => void }) {
  const teams = useMemo(() => new Map(t.teams.map((x) => [x.id, x])), [t.teams]);
  const columns = (kind: TMatch['bracket']) => {
    const ms = t.matches.filter((m) => m.bracket === kind);
    const rounds = [...new Set(ms.map((m) => m.round))].sort((a, b) => a - b);
    return rounds.map((r) => ({ round: r, matches: ms.filter((m) => m.round === r).sort((a, b) => a.index - b.index) }));
  };
  // Los cruces vacíos (BYE contra BYE) no aportan nada al cuadro.
  const visible = (m: TMatch) => !(states[m.id].a === 'BYE' && states[m.id].b === 'BYE');
  const tree = (kind: TMatch['bracket']) => (
    <div className="bracket">
      {columns(kind).map((col) => (
        <div key={col.round} className="bracket-col">
          <h4>{matchTitle(col.matches[0], t.format, t.matches).replace(/^Llave (superior|inferior) · /, '')}</h4>
          <div className="bracket-col-body">
            {col.matches.map((m) => (visible(m) ? <MatchCard key={m.id} m={m} st={states[m.id]} teams={teams} onOpen={() => onOpen(m)} label={`Serie ${m.index + 1}`} /> : <span key={m.id} className="match-gap" />))}
          </div>
        </div>
      ))}
    </div>
  );

  if (t.format === 'roundrobin') {
    return (
      <div className="rr-rounds">
        {columns('RR').map((col) => (
          <div key={col.round} className="rr-round">
            <h4>Jornada {col.round}</h4>
            {col.matches.map((m) => (
              <MatchCard key={m.id} m={m} st={states[m.id]} teams={teams} onOpen={() => onOpen(m)} label={`Cruce ${m.index + 1}`} />
            ))}
          </div>
        ))}
      </div>
    );
  }
  const extra = (id: string, title: string) => {
    const m = t.matches.find((x) => x.id === id);
    return m ? (
      <div className="bracket-extra">
        <h4>{title}</h4>
        <MatchCard m={m} st={states[m.id]} teams={teams} onOpen={() => onOpen(m)} label={title} />
      </div>
    ) : null;
  };
  return (
    <div className="bracket-wrap">
      {t.format === 'double' && <h3 className="bracket-title">Llave superior</h3>}
      <div className="bracket-scroll">
        {tree('W')}
        {t.format === 'double' && extra('GF', 'Gran final')}
      </div>
      {extra('3P', 'Tercer puesto')}
      {t.format === 'double' && (
        <>
          <h3 className="bracket-title">Llave inferior</h3>
          <div className="bracket-scroll">{tree('L')}</div>
        </>
      )}
    </div>
  );
}

function SeriesDialog({ t, m, players, onClose, onDecided }: { t: Tournament; m: TMatch; players: Player[]; onClose: () => void; onDecided: (winnerTeamId: string) => void }) {
  const [reporting, setReporting] = useState(false);
  const [flip, setFlip] = useState(false);
  const st = resolveBracket(t.matches)[m.id];
  const teamA = t.teams.find((x) => x.id === st.a);
  const teamB = t.teams.find((x) => x.id === st.b);
  if (!teamA || !teamB) return null;
  const base: [GameSide, GameSide] = [teamSide(teamA), teamSide(teamB)];
  const sides: [GameSide, GameSide] = flip ? [base[1], base[0]] : base;
  const scores: [number, number] = flip ? [st.scoreB, st.scoreA] : [st.scoreA, st.scoreB];
  const gameNo = st.scoreA + st.scoreB + 1;

  return (
    <Modal
      wide
      title={`${matchTitle(m, t.format, t.matches)} · ${boLabel(m.bestOf)} (gana quien llegue a ${winsNeeded(m.bestOf)})`}
      onClose={onClose}
      footer={
        <>
          {m.wins.length > 0 && (
            <Btn kind="danger" onClick={() => void askConfirm('¿Deshacer la última partida de esta serie? Si el cuadro ya avanzó, se limpiarán los resultados que dependían de ella.', { title: 'Deshacer partida', confirmLabel: 'Deshacer' }).then((ok) => ok && undoSeriesGame(t.id, m.id))}>
              Deshacer última partida
            </Btn>
          )}
          <Btn kind="ghost" onClick={onClose}>
            Cerrar
          </Btn>
          {st.playable && (
            <Btn kind="primary" onClick={() => setReporting(true)}>
              Registrar partida {gameNo}
            </Btn>
          )}
        </>
      }
    >
      <VsBoard sides={sides} players={players} scores={scores} />
      <div className="row gap center wrap">
        {st.playable && (
          <Btn small onClick={() => setFlip((f) => !f)}>
            Cambiar lados para la partida {gameNo}
          </Btn>
        )}
        {m.wins.map((w, i) => (
          <span key={i} className="tag">
            Partida {i + 1}: {t.teams.find((x) => x.id === w)?.name}
          </span>
        ))}
        {st.decided && <span className="tag accent">Serie para {t.teams.find((x) => x.id === st.winner)?.name}</span>}
      </div>
      {reporting && (
        <ResultDialog
          title={`Partida ${gameNo} · ${teamA.name} vs ${teamB.name}`}
          sides={sides}
          players={players}
          banned={t.bannedChampions}
          onClose={() => setReporting(false)}
          onSubmit={(r) => {
            const winnerTeamId = r.sides[r.winner].teamId!;
            const willDecide = (winnerTeamId === st.a ? st.scoreA : st.scoreB) + 1 >= winsNeeded(m.bestOf);
            reportSeriesGame(t.id, m.id, { winnerTeamId, sides: r.sides, durationMin: r.durationMin, mvpId: r.mvpId, notes: r.notes, source: r.source, externalId: r.externalId });
            setReporting(false);
            if (willDecide) onDecided(winnerTeamId);
          }}
        />
      )}
    </Modal>
  );
}

function Predictions({ t, states, players }: { t: Tournament; states: Record<string, MatchState>; players: Player[] }) {
  const [who, setWho] = useState(players[0]?.id ?? '');
  const teams = new Map(t.teams.map((x) => [x.id, x]));
  const real = (m: TMatch) => {
    const st = states[m.id];
    return st.a && st.b && st.a !== 'BYE' && st.b !== 'BYE';
  };
  const open = t.matches.filter((m) => real(m) && !states[m.id].decided && m.wins.length === 0);
  const score = players
    .map((p) => {
      let hits = 0;
      let total = 0;
      for (const m of t.matches) {
        const pred = t.predictions[m.id]?.[p.id];
        if (!pred || !states[m.id].decided) continue;
        total++;
        if (pred === states[m.id].winner) hits++;
      }
      return { p, hits, total };
    })
    .filter((r) => r.total > 0 || Object.values(t.predictions).some((x) => x[r.p.id]))
    .sort((a, b) => b.hits - a.hits || a.total - b.total);

  return (
    <div className="grid-2">
      <Panel title="Hacer predicciones">
        <Field label="¿Quién predice?">
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            {players.map((p) => (
              <option key={p.id} value={p.id}>
                {playerName(p)}
              </option>
            ))}
          </select>
        </Field>
        {open.length === 0 && <p className="muted">No hay series abiertas a predicción: se cierran cuando empieza la primera partida.</p>}
        {open.map((m) => {
          const st = states[m.id];
          const current = t.predictions[m.id]?.[who];
          return (
            <div key={m.id} className="predict-row">
              <small className="muted">{matchTitle(m, t.format, t.matches)}</small>
              <div className="row gap">
                {[st.a as string, st.b as string].map((id) => (
                  <Chip key={id} on={current === id} onClick={() => who && setPrediction(t.id, m.id, who, current === id ? null : id)}>
                    {teams.get(id)?.name}
                  </Chip>
                ))}
              </div>
            </div>
          );
        })}
      </Panel>
      <Panel title="Clasificación de pronósticos">
        {score.length === 0 ? (
          <p className="muted">Nadie ha pronosticado todavía.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Jugador</th>
                <th className="num">Aciertos</th>
                <th className="num">Resueltas</th>
              </tr>
            </thead>
            <tbody>
              {score.map((r) => (
                <tr key={r.p.id}>
                  <td>{playerName(r.p)}</td>
                  <td className="num">{r.hits}</td>
                  <td className="num">{r.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

type TabId = 'cuadro' | 'tabla' | 'equipos' | 'predicciones';

export function TournamentPage({ id }: { id: string }) {
  const app = useApp();
  const t = app.tournaments.find((x) => x.id === id);
  const [tab, setTab] = useState<TabId>('cuadro');
  const [openId, setOpenId] = useState<string | null>(null);
  const [party, setParty] = useState<{ kind: 'series' | 'champion'; teamId: string } | null>(null);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);

  if (!t) {
    return (
      <Empty title="Torneo no encontrado" action={<Btn onClick={() => navigate('torneos')}>Volver a torneos</Btn>}>
        Puede que se haya eliminado.
      </Empty>
    );
  }
  const states = resolveBracket(t.matches);
  const standings = computeStandings(t);
  const champion = tournamentChampion(t);
  const teams = new Map(t.teams.map((x) => [x.id, x]));
  const openMatch = openId ? t.matches.find((m) => m.id === openId) : undefined;
  const partyTeam = party ? teams.get(party.teamId) : undefined;

  return (
    <>
      <header className="page-head">
        <div>
          <span className="tag">{champion ? 'Finalizado' : 'En juego'}</span>
          <h1>{t.name}</h1>
          <p className="muted">
            {FORMAT_LABEL[t.format]} · {t.teamSize}v{t.teamSize} · {boLabel(t.bestOf)}
            {t.format !== 'roundrobin' && t.finalBestOf !== t.bestOf ? ` · final ${boLabel(t.finalBestOf)}` : ''} · {t.gameMode}
          </p>
        </div>
        <div className="row gap">
          {champion && (
            <Btn kind="primary" onClick={() => setParty({ kind: 'champion', teamId: champion })}>
              Ver ceremonia
            </Btn>
          )}
          <Btn
            kind="danger"
            onClick={() => {
              void askConfirm(`¿Eliminar el torneo «${t.name}»? Las partidas jugadas seguirán contando en las estadísticas.`, { title: 'Eliminar torneo', confirmLabel: 'Eliminar' }).then((ok) => {
                if (!ok) return;
                deleteTournament(t.id);
                navigate('torneos');
              });
            }}
          >
            Eliminar
          </Btn>
        </div>
      </header>

      {champion && (
        <div className="champion-strip">
          <span>Campeón</span>
          <strong>{teams.get(champion)?.name}</strong>
        </div>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'cuadro', label: t.format === 'roundrobin' ? 'Jornadas' : 'Cuadro' },
          { id: 'tabla', label: 'Clasificación' },
          { id: 'equipos', label: 'Equipos y reglas' },
          { id: 'predicciones', label: 'Predicciones' },
        ]}
      />

      {tab === 'cuadro' && <Bracket t={t} states={states} onOpen={(m) => setOpenId(m.id)} />}

      {tab === 'tabla' && (
        <Panel>
          <table className="table">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Equipo</th>
                <th className="num">Series</th>
                <th className="num">G</th>
                <th className="num">P</th>
                <th className="num">Partidas</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {standings.map((r, i) => (
                <tr key={r.teamId} className={r.place === 1 ? 'first' : undefined}>
                  <td className="num">{r.place ?? (t.format === 'roundrobin' ? i + 1 : '—')}</td>
                  <td>
                    <span className="row gap-s center-y">
                      <i className="mc-dot" style={{ background: `hsl(${teams.get(r.teamId)?.hue ?? 0} 62% 55%)` }} />
                      {teams.get(r.teamId)?.name}
                    </span>
                  </td>
                  <td className="num">{r.played}</td>
                  <td className="num">{r.won}</td>
                  <td className="num">{r.lost}</td>
                  <td className="num">
                    {r.gamesWon}–{r.gamesLost}
                  </td>
                  <td>{r.place === 1 ? 'Campeón' : r.place === 2 && champion ? 'Subcampeón' : r.alive ? 'En competición' : t.format === 'roundrobin' ? 'Finalizado' : 'Eliminado'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'equipos' && (
        <>
          <div className="team-grid">
            {t.teams.map((team, i) => (
              <div key={team.id} className="team-card" style={{ '--hue': team.hue } as React.CSSProperties}>
                <div className="team-card-head">
                  <span className="seed">{i + 1}</span>
                  <strong>{team.name}</strong>
                </div>
                {team.playerIds.map((pid) => (
                  <button key={pid} type="button" className="team-player" onClick={() => byId.has(pid) && navigate(`jugadores/${pid}`)}>
                    <Avatar player={byId.get(pid)} size={28} />
                    <span>{playerName(byId.get(pid))}</span>
                    {team.roles[pid] && (
                      <small>
                        <RoleIcon role={team.roles[pid]} size={14} /> {ROLE_LABEL[team.roles[pid]] ?? team.roles[pid]}
                      </small>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <Panel title="Reglas del torneo">
            {t.rules ? <p className="pre">{t.rules}</p> : <p className="muted">Sin reglas personalizadas.</p>}
            {t.restrictions.length > 0 && (
              <>
                <p className="field-label">Restricciones</p>
                <ul className="bullets">
                  {t.restrictions.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </>
            )}
            {t.bannedChampions.length > 0 && (
              <>
                <p className="field-label">Campeones vetados</p>
                <div className="row gap wrap">
                  {t.bannedChampions.map((c) => (
                    <ChampIcon key={c} id={c} size={36} />
                  ))}
                </div>
              </>
            )}
          </Panel>
        </>
      )}

      {tab === 'predicciones' && <Predictions t={t} states={states} players={app.players} />}

      {openMatch && (
        <SeriesDialog
          t={t}
          m={openMatch}
          players={app.players}
          onClose={() => setOpenId(null)}
          onDecided={(teamId) => {
            setOpenId(null);
            setParty({ kind: 'series', teamId });
          }}
        />
      )}

      {party && partyTeam && (
        <Celebration
          tone="accent"
          trophy={party.kind === 'champion' || champion === party.teamId}
          kicker={party.kind === 'champion' || champion === party.teamId ? `Campeón de ${t.name}` : 'Serie ganada'}
          title={partyTeam.name}
          onClose={() => setParty(null)}
        >
          <div className="celebration-players">
            {partyTeam.playerIds.map((pid) => (
              <span key={pid}>
                <Avatar player={byId.get(pid)} size={56} />
                <strong>{playerName(byId.get(pid))}</strong>
                {partyTeam.roles[pid] && <small>{ROLE_LABEL[partyTeam.roles[pid]] ?? partyTeam.roles[pid]}</small>}
              </span>
            ))}
          </div>
          {champion === party.teamId && standings[1] && <p className="muted">Subcampeón: {teams.get(standings[1].teamId)?.name}</p>}
        </Celebration>
      )}
    </>
  );
}
