import { useEffect, useMemo, useState } from 'react';
import { fetchLcuMe, matchPlayer, useBridge, type LcuMeProfile, type RiotRankInfo } from '../bridge/client';
import { img, useChampions } from '../data/ddragon';
import { savePlayer, useApp } from '../store/store';
import { ChampIcon, WinBar } from '../ui/bits';
import { Btn, Empty, fmtDate, Panel, pct, Segmented, Stat } from '../ui/kit';

const TIER_ES: Record<string, string> = {
  IRON: 'Hierro',
  BRONZE: 'Bronce',
  SILVER: 'Plata',
  GOLD: 'Oro',
  PLATINUM: 'Platino',
  EMERALD: 'Esmeralda',
  DIAMOND: 'Diamante',
  MASTER: 'Maestro',
  GRANDMASTER: 'Gran Maestro',
  CHALLENGER: 'Retador',
};

const QUEUE_NAME: Record<number, string> = {
  400: 'Normal reclutamiento',
  420: 'Solo/Dúo',
  430: 'Selección a ciegas',
  440: 'Flexible',
  450: 'ARAM',
  480: 'Partida rápida',
  490: 'Partida rápida',
  1700: 'Arena',
  0: 'Personalizada',
};

function RankCard({ title, info }: { title: string; info: RiotRankInfo | null }) {
  if (!info) {
    return (
      <div className="rank-card">
        <span className="field-label">{title}</span>
        <strong>Sin clasificar</strong>
        <small className="muted">Aún sin partidas clasificatorias esta temporada.</small>
      </div>
    );
  }
  const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(info.tier);
  const label = `${TIER_ES[info.tier] ?? info.tier}${apex ? '' : ` ${info.rank}`}`;
  const games = info.wins + info.losses;
  return (
    <div className="rank-card">
      <div className="row between center-y">
        <span className="field-label">{title}</span>
        {info.hotStreak && <span className="scout-tag good">En racha</span>}
      </div>
      <div className="rank-card-main">
        <strong>{label}</strong>
        <span>{info.lp} PL</span>
      </div>
      <WinBar wins={info.wins} games={games} />
      <small className="muted">
        {info.wins}V · {info.losses}D ({games} partidas)
        {info.prevTier ? ` · Temp. anterior: ${TIER_ES[info.prevTier] ?? info.prevTier}` : ''}
      </small>
    </div>
  );
}

type FilterMode = 'all' | 'ranked' | 'aram' | 'other';

export function MyProfilePage() {
  const app = useApp();
  const bridge = useBridge();
  const { data: champs } = useChampions();
  const [profile, setProfile] = useState<LcuMeProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [linkedMsg, setLinkedMsg] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    fetchLcuMe()
      .then(setProfile)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (bridge?.lcu.connected) load();
  }, [bridge?.lcu.connected]);

  const filtered = useMemo(() => {
    if (!profile) return [];
    return profile.matches.filter((m) => {
      if (filter === 'ranked') return m.queueId === 420 || m.queueId === 440;
      if (filter === 'aram') return m.queueId === 450 || m.mode === 'ARAM';
      if (filter === 'other') return m.queueId !== 420 && m.queueId !== 440 && m.queueId !== 450 && m.mode !== 'ARAM';
      return true;
    });
  }, [profile, filter]);

  const summary = useMemo(() => {
    const list = filtered;
    if (!list.length) return null;
    const wins = list.filter((m) => m.win).length;
    const k = list.reduce((s, m) => s + m.k, 0);
    const d = list.reduce((s, m) => s + m.d, 0);
    const a = list.reduce((s, m) => s + m.a, 0);
    const csMin = list.reduce((s, m) => s + (m.durationSec > 60 ? m.cs / (m.durationSec / 60) : 0), 0) / list.length;
    const avgDmg = Math.round(list.reduce((s, m) => s + m.damage, 0) / list.length);
    const byChamp = new Map<string, { games: number; wins: number; k: number; d: number; a: number }>();
    for (const m of list) {
      if (!m.championKey) continue;
      const c = byChamp.get(m.championKey) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0 };
      c.games++;
      if (m.win) c.wins++;
      c.k += m.k;
      c.d += m.d;
      c.a += m.a;
      byChamp.set(m.championKey, c);
    }
    const topChamps = [...byChamp.entries()].sort((x, y) => y[1].games - x[1].games).slice(0, 6);
    return { games: list.length, wins, wr: wins / list.length, kda: (k + a) / Math.max(1, d), csMin, avgDmg, topChamps };
  }, [filtered]);

  if (!bridge) {
    return (
      <>
        <header className="page-head">
          <div>
            <h1>Mi perfil de LoL</h1>
            <p className="muted">Tu rango, maestrías e historial reciente leídos directamente desde tu cliente, sin necesidad de clave de API.</p>
          </div>
        </header>
        <Empty title="Disponible en la app de escritorio">Abre Nexo Arena en el mismo PC donde juegas League of Legends para ver tu perfil automáticamente.</Empty>
      </>
    );
  }

  if (!profile) {
    return (
      <>
        <header className="page-head">
          <div>
            <h1>Mi perfil de LoL</h1>
            <p className="muted">Tu rango, maestrías e historial reciente sin clave de API de Riot.</p>
          </div>
          {bridge.lcu.connected && (
            <Btn kind="primary" onClick={load} disabled={loading}>
              {loading ? 'Cargando…' : 'Cargar perfil'}
            </Btn>
          )}
        </header>
        {error && <div className="notice warn">{error}</div>}
        <Empty
          title={bridge.lcu.connected ? 'Cargando tu cuenta de LoL…' : 'Abre el cliente de League of Legends'}
          action={
            bridge.lcu.connected ? (
              <Btn kind="primary" onClick={load} disabled={loading}>
                Reintentar
              </Btn>
            ) : undefined
          }
        >
          Al tener el cliente de LoL abierto en este equipo, Nexo Arena lee tu rango, tus maestrías y tus últimas 20 partidas automáticamente, sin pedirte ninguna clave de API.
        </Empty>
      </>
    );
  }

  const version = champs?.version ?? null;
  const alreadyInGroup = Boolean(profile.riotId && matchPlayer({ riotId: profile.riotId, team: 100 }, app.players));

  const addMeToGroup = () => {
    const name = profile.riotId.split('#')[0].trim().slice(0, 24) || 'Jugador';
    const topChampId = profile.mastery[0] ? champs?.byKey[profile.mastery[0].championKey]?.id : undefined;
    savePlayer({
      username: name,
      nickname: name,
      riotId: profile.riotId,
      region: app.settings.region,
      avatar: topChampId ? { kind: 'champion', championId: topChampId } : { kind: 'emblem', hue: 220 },
      favoriteChampions: profile.mastery.slice(0, 3).map((m) => champs?.byKey[m.championKey]?.id).filter((x): x is string => Boolean(x)),
      roles: [],
      skill: 5,
    });
    setLinkedMsg('Tu cuenta se ha añadido a la lista de Jugadores del grupo.');
  };

  return (
    <>
      <header className="profile-hero">
        {profile.profileIconId != null && version ? (
          <img src={img.profileIcon(version, profile.profileIconId)} width={84} height={84} alt="" style={{ borderRadius: 16, border: '1px solid var(--border-strong)' }} />
        ) : (
          <div style={{ width: 84, height: 84, borderRadius: 16, background: 'var(--surface-3)' }} />
        )}
        <div className="profile-hero-main">
          <h1>{profile.riotId || 'Mi cuenta'}</h1>
          <p className="muted">
            Nivel {profile.level ?? '—'} · Datos leídos directamente de tu cliente de LoL (sin clave de API)
          </p>
        </div>
        <div className="row gap wrap">
          {!alreadyInGroup && profile.riotId && (
            <Btn onClick={addMeToGroup}>Añadirme al grupo</Btn>
          )}
          <Btn kind="primary" onClick={load} disabled={loading}>
            {loading ? 'Actualizando…' : 'Actualizar'}
          </Btn>
        </div>
      </header>
      {linkedMsg && <div className="notice ok">{linkedMsg}</div>}

      <div className="grid-2">
        <RankCard title="Clasificatoria Solo / Dúo" info={profile.solo} />
        <RankCard title="Clasificatoria Flexible" info={profile.flex} />
      </div>

      {summary && (
        <div className="stat-row">
          <Stat label="Últimas partidas" value={`${summary.wins}V – ${summary.games - summary.wins}D`} sub={`${pct(summary.wr)} victorias`} />
          <Stat label="KDA medio" value={summary.kda.toFixed(2)} />
          <Stat label="CS / min medio" value={summary.csMin.toFixed(1)} />
          <Stat label="Daño medio" value={`${(summary.avgDmg / 1000).toFixed(1)}k`} sub="a campeones" />
        </div>
      )}

      <div className="grid-2">
        <Panel title="Campeones recientes">
          {!summary?.topChamps.length ? (
            <p className="muted">Sin partidas en este filtro.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Campeón</th>
                  <th className="num">PJ</th>
                  <th className="num">KDA</th>
                  <th>Victorias</th>
                </tr>
              </thead>
              <tbody>
                {summary.topChamps.map(([key, c]) => {
                  const ch = champs?.byKey[key];
                  return (
                    <tr key={key}>
                      <td>
                        <span className="row gap-s center-y">
                          <ChampIcon id={ch?.id} size={24} /> {ch?.name ?? key}
                        </span>
                      </td>
                      <td className="num">{c.games}</td>
                      <td className="num">{((c.k + c.a) / Math.max(1, c.d)).toFixed(1)}</td>
                      <td>
                        <WinBar wins={c.wins} games={c.games} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel title="Mayor maestría">
          {profile.mastery.length === 0 ? (
            <p className="muted">Sin datos de maestría disponibles.</p>
          ) : (
            <div className="row gap wrap">
              {profile.mastery.map((m) => {
                const ch = champs?.byKey[m.championKey];
                return (
                  <span key={m.championKey} className="champ-pill">
                    <ChampIcon id={ch?.id} size={24} />
                    {ch?.name ?? m.championKey} · M{m.level} · {Math.round(m.points / 1000)}k
                  </span>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title={`Historial reciente (${filtered.length})`}
        actions={
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Todas' },
              { value: 'ranked', label: 'Clasificatorias' },
              { value: 'aram', label: 'ARAM' },
              { value: 'other', label: 'Otras' },
            ]}
          />
        }
      >
        {filtered.length === 0 ? (
          <p className="muted">No hay partidas recientes en este filtro.</p>
        ) : (
          <ul className="history">
            {filtered.map((m) => {
              const ch = champs?.byKey[m.championKey];
              const mins = Math.max(1, Math.round(m.durationSec / 60));
              const csm = m.durationSec > 60 ? (m.cs / (m.durationSec / 60)).toFixed(1) : '0.0';
              return (
                <li key={m.id} className={m.win ? 'win' : 'loss'}>
                  <ChampIcon id={ch?.id} size={34} />
                  <span className="history-main">
                    <strong>
                      {m.win ? 'Victoria' : 'Derrota'} · {ch?.name ?? m.championKey}
                    </strong>
                    <small>
                      {QUEUE_NAME[m.queueId] ?? m.mode} · {mins} min · {fmtDate(m.at)}
                    </small>
                  </span>
                  <span className="strong">
                    {m.k}/{m.d}/{m.a}
                  </span>
                  <span className="muted">
                    {m.cs} CS ({csm}/m) · {(m.damage / 1000).toFixed(1)}k daño
                  </span>
                  <span className="lb-items">
                    {version &&
                      m.items.slice(0, 6).map((id, i) => (
                        <img key={`${id}-${i}`} src={img.item(version, id)} width={22} height={22} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
                      ))}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
