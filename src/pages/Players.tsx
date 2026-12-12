import { useMemo, useState } from 'react';
import { fetchRiotProfile, matchPlayer, useBridge, type RiotProfile } from '../bridge/client';
import { computeStats } from '../core/stats';
import { REGIONS, ROLE_LABEL, ROLES, type Avatar as AvatarT, type GameRecord, type Player, type Role } from '../core/types';
import { img, TAG_LABEL, useChampions } from '../data/ddragon';
import { deleteGame, deletePlayer, loadDemoPlayers, savePlayer, updateGame, useApp, type PlayerDraft } from '../store/store';
import { Avatar, ChampIcon, ChampMulti, ChampSelect, playerName, RatingLine, WinBar } from '../ui/bits';
import { askConfirm, Btn, cx, Empty, Field, fmtDate, Modal, navigate, Panel, pct, plural, RoleIcon, Segmented, Stat } from '../ui/kit';
import { ResultDialog } from '../ui/ResultDialog';

const blank = (region: string): PlayerDraft => ({
  username: '',
  nickname: '',
  riotId: '',
  region,
  avatar: { kind: 'emblem', hue: Math.floor(Math.random() * 360) },
  favoriteChampions: [],
  roles: [],
  skill: 5,
});

export function PlayerEditor({ player, onClose }: { player?: Player; onClose: () => void }) {
  const app = useApp();
  const [d, setD] = useState<PlayerDraft>(player ? { ...player } : blank(app.settings.region));
  const set = (change: Partial<PlayerDraft>) => setD((prev) => ({ ...prev, ...change }));
  const toggleRole = (r: Role) => set({ roles: d.roles.includes(r) ? d.roles.filter((x) => x !== r) : [...d.roles, r] });
  const riotOk = !d.riotId || /^.{3,16}#[A-Za-z0-9]{2,5}$/.test(d.riotId.trim());
  const valid = d.username.trim().length > 0 && riotOk;
  const avatar: AvatarT = d.avatar;

  return (
    <Modal
      title={player ? `Editar a ${playerName(player)}` : 'Nuevo jugador'}
      onClose={onClose}
      footer={
        <>
          <Btn kind="ghost" onClick={onClose}>
            Cancelar
          </Btn>
          <Btn
            kind="primary"
            disabled={!valid}
            onClick={() => {
              savePlayer({ ...d, username: d.username.trim(), nickname: d.nickname.trim() || d.username.trim(), riotId: d.riotId.trim() });
              onClose();
            }}
          >
            Guardar jugador
          </Btn>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Nombre de usuario">
          <input value={d.username} onChange={(e) => set({ username: e.target.value })} maxLength={24} autoFocus />
        </Field>
        <Field label="Apodo" hint="Como lo llama el grupo.">
          <input value={d.nickname} onChange={(e) => set({ nickname: e.target.value })} maxLength={24} />
        </Field>
        <Field label="Riot ID (nombre de invocador)" hint={riotOk ? 'Formato Nombre#TAG. Sirve para reconocerlo en las partidas detectadas.' : 'Debe tener el formato Nombre#TAG.'}>
          <input value={d.riotId} onChange={(e) => set({ riotId: e.target.value })} placeholder="Nombre#LAS" aria-invalid={!riotOk} />
        </Field>
        <Field label="Región">
          <select value={d.region} onChange={(e) => set({ region: e.target.value })}>
            {REGIONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
      </div>

      <Field label="Roles habituales" hint="Pulsa en orden de preferencia: el primero es su rol principal.">
        <div className="row gap wrap">
          {ROLES.map((r) => {
            const idx = d.roles.indexOf(r);
            return (
              <button key={r} type="button" className={cx('role-toggle', idx >= 0 && 'on')} aria-pressed={idx >= 0} onClick={() => toggleRole(r)}>
                <RoleIcon role={r} size={20} />
                {ROLE_LABEL[r]}
                {idx >= 0 && <b>{idx + 1}</b>}
              </button>
            );
          })}
        </div>
      </Field>

      <Field label={`Nivel de habilidad interno: ${d.skill} de 10`} hint="Lo decide el grupo. Fija la puntuación inicial; después se mueve sola con los resultados.">
        <input type="range" min={1} max={10} step={1} value={d.skill} onChange={(e) => set({ skill: Number(e.target.value) })} />
      </Field>

      <Field label="Campeones favoritos">
        <ChampMulti value={d.favoriteChampions} onChange={(favoriteChampions) => set({ favoriteChampions })} max={5} />
      </Field>

      <Field label="Avatar">
        <div className="row gap wrap center-y">
          <Avatar player={{ ...(d as Player), nickname: d.nickname || d.username }} size={52} />
          <Segmented
            value={avatar.kind}
            onChange={(kind) => set({ avatar: kind === 'emblem' ? { kind: 'emblem', hue: 210 } : { kind: 'champion', championId: d.favoriteChampions[0] ?? 'Teemo' } })}
            options={[
              { value: 'emblem', label: 'Emblema' },
              { value: 'champion', label: 'Campeón' },
            ]}
          />
          {avatar.kind === 'emblem' ? (
            <input type="range" min={0} max={359} value={avatar.hue} aria-label="Color del emblema" onChange={(e) => set({ avatar: { kind: 'emblem', hue: Number(e.target.value) } })} />
          ) : (
            <ChampSelect value={avatar.championId} onChange={(id) => id && set({ avatar: { kind: 'champion', championId: id } })} />
          )}
        </div>
      </Field>
    </Modal>
  );
}

function BulkAdd({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [text, setText] = useState('');
  const names = [...new Set(text.split(/[\n,;]+/).map((n) => n.trim()).filter(Boolean))];
  const add = () => {
    names.forEach((raw, i) => {
      const name = raw.split('#')[0].trim().slice(0, 24);
      savePlayer({ username: name, nickname: name, riotId: raw.includes('#') ? raw : '', region: app.settings.region, avatar: { kind: 'emblem', hue: (i * 47 + Math.floor(Math.random() * 360)) % 360 }, favoriteChampions: [], roles: [], skill: 5 });
    });
    onClose();
  };
  return (
    <Modal
      title="Añadir varios jugadores"
      onClose={onClose}
      footer={
        <>
          <Btn kind="ghost" onClick={onClose}>
            Cancelar
          </Btn>
          <Btn kind="primary" disabled={names.length === 0} onClick={add}>
            {names.length ? `Añadir ${plural(names.length, 'jugador', 'jugadores')}` : 'Añadir'}
          </Btn>
        </>
      }
    >
      <Field label="Un jugador por línea" hint="Puedes escribir solo el nombre o el Riot ID completo (Nombre#TAG). Roles, nivel y campeones se completan después en cada perfil.">
        <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Kaiser#LAS\nLunita\nElTanque#LAS'} autoFocus />
      </Field>
    </Modal>
  );
}

export function PlayersPage() {
  const app = useApp();
  const bridge = useBridge();
  const [editing, setEditing] = useState<Player | 'new' | null>(null);
  const [bulk, setBulk] = useState(false);
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const sorted = app.players.slice().sort((a, b) => b.rating - a.rating);

  const lobbyNew = useMemo(() => {
    if (!bridge?.lobby) return [];
    const all = [...bridge.lobby.players, ...bridge.lobby.spectators];
    const seen = new Set<string>();
    return all.filter((m) => {
      const key = m.riotId.toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return !matchPlayer(m, app.players);
    });
  }, [bridge?.lobby, app.players]);

  const importLobby = () => {
    lobbyNew.forEach((m, i) => {
      const name = m.riotId.split('#')[0].trim().slice(0, 24);
      savePlayer({
        username: name,
        nickname: name,
        riotId: m.riotId,
        region: app.settings.region,
        avatar: { kind: 'emblem', hue: (i * 53 + Math.floor(Math.random() * 360)) % 360 },
        favoriteChampions: [],
        roles: [],
        skill: 5,
      });
    });
  };

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Jugadores</h1>
          <p className="muted">Los invocadores del grupo: roles, campeones favoritos y nivel interno.</p>
        </div>
        <div className="row gap">
          <Btn onClick={() => setBulk(true)}>Añadir varios</Btn>
          <Btn kind="primary" onClick={() => setEditing('new')}>
            Nuevo jugador
          </Btn>
        </div>
      </header>

      {lobbyNew.length > 0 && (
        <div className="notice live">
          <div>
            <strong>{plural(lobbyNew.length, 'jugador nuevo', 'jugadores nuevos')} en tu sala de LoL</strong>
            <span>{lobbyNew.map((m) => m.riotId).join(', ')}</span>
          </div>
          <Btn kind="primary" small onClick={importLobby}>
            Importar de la sala
          </Btn>
        </div>
      )}

      {sorted.length === 0 ? (
        <Empty
          title="Todavía no hay jugadores"
          action={
            <div className="row gap center">
              <Btn kind="primary" onClick={() => setEditing('new')}>
                Añadir el primero
              </Btn>
              <Btn onClick={() => setBulk(true)}>Añadir varios de una vez</Btn>
              <Btn kind="ghost" onClick={loadDemoPlayers}>
                Cargar 10 de ejemplo
              </Btn>
            </div>
          }
        >
          Añade a tus amigos para generar equipos, sortear roles y montar torneos.
        </Empty>
      ) : (
        <div className="player-grid">
          {sorted.map((p) => {
            const s = stats.get(p.id)!;
            return (
              <button key={p.id} type="button" className="player-card" onClick={() => navigate(`jugadores/${p.id}`)}>
                <Avatar player={p} size={56} />
                <div className="player-card-main">
                  <strong>{playerName(p)}</strong>
                  <small>{p.riotId || p.username}</small>
                  <span className="row gap-s">
                    {p.roles.map((r) => (
                      <RoleIcon key={r} role={r} size={16} />
                    ))}
                    {p.roles.length === 0 && <span className="muted">Sin rol fijo</span>}
                  </span>
                </div>
                <div className="player-card-side">
                  <b>{p.rating}</b>
                  <small>pts</small>
                  <small className="muted">
                    {s.wins}V {s.losses}D
                  </small>
                </div>
              </button>
            );
          })}
        </div>
      )}
      {editing && <PlayerEditor player={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {bulk && <BulkAdd onClose={() => setBulk(false)} />}
    </>
  );
}

const QUEUE_LABEL: Record<string, string> = { RANKED_SOLO_5x5: 'Clasificatoria solo/dúo', RANKED_FLEX_SR: 'Clasificatoria flexible' };

function RiotProfilePanel({ player }: { player: Player }) {
  const bridge = useBridge();
  const { data: champs } = useChampions();
  const [profile, setProfile] = useState<RiotProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!bridge) return null;
  const load = () => {
    setLoading(true);
    setError(null);
    fetchRiotProfile(player.riotId, player.region, Boolean(profile))
      .then(setProfile)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };

  return (
    <Panel
      title="Perfil oficial de Riot"
      actions={
        bridge.riotKey &&
        player.riotId && (
          <Btn small onClick={load} disabled={loading}>
            {loading ? 'Consultando…' : profile ? 'Actualizar' : 'Consultar'}
          </Btn>
        )
      }
    >
      {!bridge.riotKey && (
        <p className="muted">
          Sin clave de API configurada. En <a href="#/riot">Riot y cliente</a> se explica cómo activarla.
        </p>
      )}
      {bridge.riotKey && !player.riotId && <p className="muted">Añade su Riot ID para consultar el perfil.</p>}
      {error && <div className="notice warn">{error}</div>}
      {profile && (
        <div className="col gap">
          <div className="stat-row">
            <Stat label="Nivel" value={profile.level ?? '—'} />
            {profile.leagues.length === 0 && <Stat label="Clasificatorias" value="Sin clasificar" />}
            {profile.leagues.map((l) => (
              <Stat key={l.queue} label={QUEUE_LABEL[l.queue] ?? l.queue} value={`${l.tier} ${l.rank}`} sub={`${l.lp} PL · ${l.wins}V ${l.losses}D`} />
            ))}
          </div>
          {profile.mastery.length > 0 && (
            <div>
              <p className="field-label">Mayor maestría</p>
              <div className="row gap wrap">
                {profile.mastery.map((m) => (
                  <span key={m.championKey} className="champ-pill">
                    <ChampIcon id={champs?.byKey[m.championKey]?.id} size={22} />
                    {champs?.byKey[m.championKey]?.name ?? m.championKey} · {Math.round(m.points / 1000)}k
                  </span>
                ))}
              </div>
            </div>
          )}
          {profile.matches.length > 0 && (
            <div>
              <p className="field-label">Últimas partidas públicas</p>
              <ul className="history">
                {profile.matches.map((m) => (
                  <li key={m.id} className={m.win ? 'win' : 'loss'}>
                    <ChampIcon id={champs?.byKey[m.championKey]?.id} size={26} />
                    <span>{m.win ? 'Victoria' : 'Derrota'}</span>
                    <span className="muted">
                      {m.k}/{m.d}/{m.a} · {Math.round(m.durationSec / 60)} min · {fmtDate(m.at)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="field-hint">La API de Riot no incluye las partidas personalizadas privadas: esas las registra esta plataforma.</p>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

export function PlayerProfilePage({ id }: { id: string }) {
  const app = useApp();
  const { data: champs } = useChampions();
  const [editing, setEditing] = useState(false);
  const [editGame, setEditGame] = useState<GameRecord | null>(null);
  const player = app.players.find((p) => p.id === id);
  const stats = useMemo(() => computeStats(app.games, app.players), [app.games, app.players]);
  const byId = useMemo(() => new Map(app.players.map((p) => [p.id, p])), [app.players]);

  if (!player) {
    return (
      <Empty title="Jugador no encontrado" action={<Btn onClick={() => navigate('jugadores')}>Volver a jugadores</Btn>}>
        Puede que se haya eliminado.
      </Empty>
    );
  }
  const s = stats.get(player.id)!;
  const games = app.games.filter((g) => g.sides.some((side) => side.players.some((sp) => sp.playerId === player.id))).sort((a, b) => b.playedAt - a.playedAt);
  const heroChamp = player.avatar.kind === 'champion' ? player.avatar.championId : player.favoriteChampions[0];
  const champRows = Object.entries(s.byChampion).sort((a, b) => b[1].games - a[1].games);
  const roleRows = Object.entries(s.byRole).sort((a, b) => b[1].games - a[1].games);

  return (
    <>
      <header className="profile-hero" style={heroChamp && champs?.byId[heroChamp] ? { backgroundImage: `linear-gradient(90deg, #121215 28%, #121215d9 52%, #12121566), url(${img.splash(heroChamp)})` } : undefined}>
        <Avatar player={player} size={96} />
        <div className="profile-hero-main">
          <h1>{playerName(player)}</h1>
          <p>
            {player.username}
            {player.riotId && ` · ${player.riotId}`} · {player.region}
          </p>
          <div className="row gap wrap">
            {player.roles.map((r, i) => (
              <span key={r} className="tag">
                <RoleIcon role={r} size={14} /> {ROLE_LABEL[r]}
                {i === 0 && ' · principal'}
              </span>
            ))}
            {player.favoriteChampions.map((c) => (
              <span key={c} className="tag" title={champs?.byId[c]?.tags.map((t) => TAG_LABEL[t] ?? t).join(', ')}>
                <ChampIcon id={c} size={16} /> {champs?.byId[c]?.name ?? c}
              </span>
            ))}
          </div>
        </div>
        <div className="row gap">
          <Btn onClick={() => setEditing(true)}>Editar</Btn>
          <Btn
            kind="danger"
            onClick={() => {
              void askConfirm(`¿Eliminar a ${playerName(player)}? Sus partidas seguirán en el historial.`, { title: 'Eliminar jugador', confirmLabel: 'Eliminar' }).then((ok) => {
                if (!ok) return;
                deletePlayer(player.id);
                navigate('jugadores');
              });
            }}
          >
            Eliminar
          </Btn>
        </div>
      </header>

      <div className="stat-row">
        <Stat label="Puntos internos" value={player.rating} sub={`Nivel ${player.skill}/10`} />
        <Stat label="Partidas" value={s.games} sub={`${s.wins}V · ${s.losses}D`} />
        <Stat label="Victorias" value={s.games ? pct(s.winrate) : '—'} />
        <Stat label="Racha" value={s.streak === 0 ? '—' : s.streak > 0 ? plural(s.streak, 'victoria') : plural(-s.streak, 'derrota')} sub={`Mejor: ${s.bestStreak}`} />
        <Stat label="KDA" value={s.kda != null ? s.kda.toFixed(2) : '—'} sub={s.kdaGames ? `${s.kills}/${s.deaths}/${s.assists}` : 'Sin datos'} />
        <Stat label="MVP" value={s.mvps} />
      </div>

      <div className="grid-2">
        <Panel title="Evolución de la puntuación">
          <RatingLine points={s.ratingHistory} />
        </Panel>
        <Panel title="Por rol">
          {roleRows.length === 0 ? (
            <p className="muted">Sin partidas con rol registrado.</p>
          ) : (
            <table className="table">
              <tbody>
                {roleRows.map(([role, t]) => (
                  <tr key={role}>
                    <td>
                      <span className="row gap-s center-y">
                        <RoleIcon role={role} size={16} /> {ROLE_LABEL[role] ?? role}
                      </span>
                    </td>
                    <td className="num">{plural(t.games, 'partida')}</td>
                    <td>
                      <WinBar wins={t.wins} games={t.games} />
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>Lado azul</td>
                  <td className="num">{plural(s.blue.games, 'partida')}</td>
                  <td>
                    <WinBar wins={s.blue.wins} games={s.blue.games} />
                  </td>
                </tr>
                <tr>
                  <td>Lado rojo</td>
                  <td className="num">{plural(s.red.games, 'partida')}</td>
                  <td>
                    <WinBar wins={s.red.wins} games={s.red.games} />
                  </td>
                </tr>
              </tbody>
            </table>
          )}
        </Panel>
      </div>

      <div className="grid-2">
        <Panel title="Campeones utilizados">
          {champRows.length === 0 ? (
            <p className="muted">Registra los campeones al anotar un resultado para ver esta tabla.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Campeón</th>
                  <th className="num">Partidas</th>
                  <th className="num">KDA</th>
                  <th>Victorias</th>
                </tr>
              </thead>
              <tbody>
                {champRows.map(([cid, c]) => (
                  <tr key={cid}>
                    <td>
                      <span className="row gap-s center-y">
                        <ChampIcon id={cid} size={24} /> {champs?.byId[cid]?.name ?? cid}
                      </span>
                    </td>
                    <td className="num">{c.games}</td>
                    <td className="num">{c.k + c.d + c.a > 0 ? ((c.k + c.a) / Math.max(1, c.d)).toFixed(1) : '—'}</td>
                    <td>
                      <WinBar wins={c.wins} games={c.games} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <RiotProfilePanel player={player} />
      </div>

      <Panel title="Historial de partidas">
        {games.length === 0 ? (
          <p className="muted">Aún no ha jugado ninguna partida registrada.</p>
        ) : (
          <ul className="history">
            {games.slice(0, 30).map((g) => {
              const si = g.sides.findIndex((side) => side.players.some((sp) => sp.playerId === player.id));
              const me = g.sides[si].players.find((sp) => sp.playerId === player.id)!;
              const won = g.winner === si;
              const delta = g.ratingDelta[player.id] ?? 0;
              return (
                <li key={g.id} className={won ? 'win' : 'loss'}>
                  <ChampIcon id={me.championId} size={30} />
                  <span className="history-main">
                    <strong>{won ? 'Victoria' : 'Derrota'}</strong>
                    <small>
                      {g.sides[si].name} vs {g.sides[1 - si].name} · {g.teamSize}v{g.teamSize} · {g.gameMode}
                      {g.notes ? ` · «${g.notes}»` : ''}
                    </small>
                  </span>
                  <span className="muted">
                    {me.role && `${ROLE_LABEL[me.role] ?? me.role} · `}
                    {me.k != null ? `${me.k}/${me.d ?? 0}/${me.a ?? 0} · ` : ''}
                    {fmtDate(g.playedAt)}
                  </span>
                  <span className="history-with muted">con {g.sides[si].players.filter((sp) => sp.playerId !== player.id).map((sp) => playerName(byId.get(sp.playerId))).join(', ') || 'nadie (1v1)'}</span>
                  <b className={delta >= 0 ? 'up' : 'down'}>
                    {delta >= 0 ? '+' : ''}
                    {delta}
                  </b>
                  <Btn small kind="ghost" onClick={() => setEditGame(g)}>
                    Editar
                  </Btn>
                  <button type="button" className="icon-btn" title="Eliminar partida" aria-label="Eliminar partida" onClick={() => void askConfirm('¿Eliminar esta partida del historial? Se revertirán los puntos.', { title: 'Eliminar partida', confirmLabel: 'Eliminar' }).then((ok) => ok && deleteGame(g.id))}>
                    ✕
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      {editing && <PlayerEditor player={player} onClose={() => setEditing(false)} />}
      {editGame && (
        <ResultDialog
          title="Editar partida"
          sides={editGame.sides}
          players={app.players}
          submitLabel="Guardar cambios"
          initial={{ winner: editGame.winner, durationMin: editGame.durationMin, mvpId: editGame.mvpId, notes: editGame.notes, source: editGame.source, externalId: editGame.externalId, editing: true }}
          onClose={() => setEditGame(null)}
          onSubmit={(r) => {
            updateGame(editGame.id, { sides: r.sides, winner: r.winner, durationMin: r.durationMin, mvpId: r.mvpId, notes: r.notes });
            setEditGame(null);
          }}
        />
      )}
    </>
  );
}
