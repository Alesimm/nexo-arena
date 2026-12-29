import { useEffect, useMemo, useState } from 'react';
import { fetchOpggPicks, type OpggTierPick } from '../bridge/client';
import { ROLES, ROLE_LABEL } from '../core/types';
import { img, TAG_LABEL, useChampions, type Champ } from '../data/ddragon';
import { ChampSelect } from '../ui/bits';
import { BlitzBuildBoard, tierBadge } from '../ui/BlitzBuildBoard';
import { Btn, cx, RoleIcon, Segmented } from '../ui/kit';

type SortKey = 'tier' | 'winRate' | 'pickRate' | 'banRate' | 'kda';
const COLUMNS: [SortKey, string][] = [
  ['winRate', 'Victorias'],
  ['pickRate', 'Elección'],
  ['banRate', 'Bloqueo'],
  ['kda', 'KDA'],
];
const FIRST_ROWS = 35;

const POS_FOR_ROLE: Record<string, string> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', ADC: 'BOTTOM', SUPPORT: 'UTILITY' };
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

export function BuildsPage() {
  const { data: champs, error } = useChampions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [buildRole, setBuildRole] = useState<string>('MID');
  const [rivalId, setRivalId] = useState<string>('');
  const [queueMode, setQueueMode] = useState<'Solo/Dúo' | 'Flexible' | 'ARAM'>('Solo/Dúo');
  const [tierList, setTierList] = useState<OpggTierPick[]>([]);
  const [loadingTier, setLoadingTier] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const [sort, setSort] = useState<SortKey>('tier');
  const [showAll, setShowAll] = useState(false);

  const version = champs?.version ?? null;
  const mapId = queueMode === 'ARAM' ? 12 : 11;

  const loadTier = (force = false) => {
    setLoadingTier(true);
    return fetchOpggPicks(roleFilter, null, null, force)
      .then((res) => {
        if (res?.tierList) setTierList(res.tierList);
        if (res?.updatedAt) setUpdatedAt(res.updatedAt);
        else if (res) setUpdatedAt(Date.now());
      })
      .finally(() => setLoadingTier(false));
  };

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('veyralol/pending-build');
      if (!raw) return;
      sessionStorage.removeItem('veyralol/pending-build');
      const parsed = JSON.parse(raw) as { id?: string; pos?: string };
      if (parsed.id) setSelectedId(parsed.id);
      if (parsed.pos && ROLES.includes(parsed.pos as (typeof ROLES)[number])) setBuildRole(parsed.pos);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    let alive = true;
    setLoadingTier(true);
    fetchOpggPicks(roleFilter).then((res) => {
      if (!alive) return;
      setTierList(res?.tierList ?? []);
      setUpdatedAt(res?.updatedAt ?? (res ? Date.now() : null));
      setLoadingTier(false);
    });
    // Refresco automático gratuito del meta cada 15 minutos mientras la vista está abierta.
    const timer = window.setInterval(() => {
      fetchOpggPicks(roleFilter, null, null, true).then((res) => {
        if (!alive || !res) return;
        setTierList(res.tierList ?? []);
        setUpdatedAt(res.updatedAt ?? Date.now());
      });
    }, 15 * 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [roleFilter]);

  const champByNorm = useMemo(() => {
    const map = new Map<string, Champ>();
    if (!champs) return map;
    for (const c of champs.list) {
      map.set(norm(c.name), c);
      map.set(norm(c.id), c);
    }
    return map;
  }, [champs]);

  const metaRows = useMemo(() => {
    const seen = new Set<string>();
    const out: { pick: OpggTierPick; champ: Champ }[] = [];
    const q = norm(query);
    for (const pick of tierList) {
      const champ = champByNorm.get(norm(pick.name));
      if (!champ) continue;
      if (q && !norm(champ.name).includes(q) && !norm(champ.id).includes(q)) continue;
      const dedup = `${champ.id}:${pick.position ?? roleFilter}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);
      out.push({ pick, champ });
    }
    return out.sort((a, b) => a.pick.tier - b.pick.tier || b.pick.winRate - a.pick.winRate);
  }, [tierList, champByNorm, query, roleFilter]);

  const rows = useMemo(() => (sort === 'tier' ? metaRows : [...metaRows].sort((a, b) => b.pick[sort] - a.pick[sort])), [metaRows, sort]);

  const searchMatches = useMemo(() => {
    if (!champs) return [];
    const q = norm(query);
    if (!q) return [];
    return champs.list.filter((c) => norm(c.name).includes(q) || norm(c.id).includes(q)).slice(0, 12);
  }, [champs, query]);

  const openChamp = (champ: Champ, pos?: string) => {
    setSelectedId(champ.id);
    if (pos && ROLES.includes(pos as (typeof ROLES)[number])) setBuildRole(pos);
    else if (roleFilter !== 'ALL') setBuildRole(roleFilter);
    setRivalId('');
    setQuery('');
  };

  if (!champs || !version) {
    return <p className="muted">{error ? 'No se pudo cargar la lista de campeones.' : 'Cargando campeones y datos del meta…'}</p>;
  }

  const selectedChamp = selectedId ? champs.byId[selectedId] : null;
  const rival = rivalId ? champs.byId[rivalId] : undefined;

  if (selectedChamp) {
    return (
      <div className="col gap">
        <div className="builds-detail-bar">
          <div className="row gap-s center-y wrap">
            <Btn small kind="ghost" onClick={() => setSelectedId(null)}>
              ← Mejores del meta
            </Btn>
            <ChampSelect compact value={selectedChamp.id} onChange={(id) => id && setSelectedId(id)} placeholder="Cambiar campeón" />
            <ChampSelect compact value={rivalId || undefined} onChange={(id) => setRivalId(id ?? '')} placeholder="Contra rival (opcional)" />
          </div>
          <div className="row gap-s center-y wrap">
            <select value={buildRole} aria-label="Rol" onChange={(e) => setBuildRole(e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
            <Segmented
              value={queueMode}
              onChange={setQueueMode}
              options={[
                { value: 'Solo/Dúo', label: 'Solo/Dúo' },
                { value: 'Flexible', label: 'Flex' },
                { value: 'ARAM', label: 'ARAM' },
              ]}
            />
          </div>
        </div>

        <BlitzBuildBoard
          champ={selectedChamp}
          allyChamps={[selectedChamp]}
          enemyChamps={rival ? [rival] : []}
          laneOpponent={rival}
          mapId={mapId}
          queueName={queueMode}
          position={POS_FOR_ROLE[buildRole]}
          onSelectCounter={(ch) => setRivalId(ch.id)}
        />
      </div>
    );
  }

  const featured = metaRows.slice(0, 6);
  const sortHead = (key: SortKey, label: string) => (
    <button type="button" className={cx('th-sort', sort === key && 'on')} onClick={() => setSort(key)}>
      {label}
      <span aria-hidden="true">{sort === key ? (key === 'tier' ? '▴' : '▾') : ''}</span>
    </button>
  );

  return (
    <div className="col gap">
      <header className="page-head">
        <div>
          <h1>Builds y Meta</h1>
          <p className="muted">Los campeones más fuertes de clasificatoria en el parche {version}. Abre uno para ver su build, también en Flexible y ARAM.</p>
        </div>
        <div className="row gap-s center-y wrap">
          <Btn small onClick={() => void loadTier(true)} disabled={loadingTier} title="Volver a consultar el meta actual">
            {loadingTier && <span className="btn-spin" aria-hidden="true" />}
            {loadingTier ? 'Actualizando…' : 'Actualizar meta'}
          </Btn>
        </div>
      </header>

      <div className="builds-toolbar">
        <div className="builds-search">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar cualquier campeón (Ahri, Lee Sin, Jinx, Darius…)"
            aria-label="Buscar campeón"
          />
        </div>
        <div className="segmented">
          <button type="button" className={cx(roleFilter === 'ALL' && 'on')} onClick={() => setRoleFilter('ALL')}>
            Todos
          </button>
          {ROLES.map((r) => (
            <button key={r} type="button" className={cx(roleFilter === r && 'on')} onClick={() => setRoleFilter(r)}>
              {ROLE_LABEL[r]}
            </button>
          ))}
        </div>
      </div>

      {query.trim() && (
        <section className="bp-card">
          <div className="blitz-sec-label">Resultados para «{query.trim()}» ({searchMatches.length})</div>
          {searchMatches.length === 0 ? (
            <p className="muted">No se encontró ningún campeón con ese nombre.</p>
          ) : (
            <div className="builds-search-grid">
              {searchMatches.map((c) => (
                <button key={c.id} type="button" className="builds-champ-chip" onClick={() => openChamp(c)}>
                  <img src={img.square(version, c.id)} width={36} height={36} alt={c.name} />
                  <span>
                    <strong>{c.name}</strong>
                    <small>{c.tags.map((t) => TAG_LABEL[t] ?? t).join(' · ')}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {!query.trim() && featured.length > 0 && (
        <section className="col gap-s">
          <div className="blitz-sec-label">Mejores campeones del meta ({roleFilter === 'ALL' ? 'Todas las líneas' : ROLE_LABEL[roleFilter]})</div>
          <div className="builds-featured">
            {featured.map(({ pick, champ }) => {
              const tb = tierBadge(pick.tier);
              const pos = pick.position ?? (roleFilter === 'ALL' ? 'MID' : roleFilter);
              return (
                <button
                  key={`${champ.id}-${pos}`}
                  type="button"
                  className="builds-feat-card"
                  onClick={() => openChamp(champ, pos)}
                >
                  <span className="builds-feat-bg" style={{ backgroundImage: `url(${img.splash(champ.id)})` }} aria-hidden="true" />
                  <span className="builds-feat-scrim" aria-hidden="true" />
                  <div className="builds-feat-top">
                    <span className={cx('tier-pill', tb.cls)}>Tier {tb.label}</span>
                    <span className="builds-feat-role">
                      <RoleIcon role={pos} size={12} /> {ROLE_LABEL[pos] ?? pos}
                    </span>
                  </div>
                  <div className="builds-feat-foot">
                    <img src={img.square(version, champ.id)} width={42} height={42} alt={champ.name} />
                    <div>
                      <strong>{champ.name}</strong>
                      <small>
                        <b className="v-win">{(pick.winRate * 100).toFixed(1)}% WR</b> · {(pick.pickRate * 100).toFixed(1)}% de elección · {pick.kda.toFixed(1)} KDA
                      </small>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="bp-card">
        <div className="row between center-y wrap gap-s">
          <div className="blitz-sec-label">Tier List del parche {version}</div>
          <small className="muted builds-meta-stamp">
            {loadingTier ? 'Actualizando estadísticas…' : `${metaRows.length} campeones`}
            {updatedAt ? ` · Actualizado ${new Date(updatedAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}` : ''}
            {' · Clasificatoria Solo/Dúo'}
          </small>
        </div>
        {metaRows.length === 0 ? (
          <p className="muted">{loadingTier ? 'Cargando tier list actual…' : 'Sin resultados para este filtro.'}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Campeón</th>
                <th>Rol</th>
                <th aria-sort={sort === 'tier' ? 'ascending' : undefined}>{sortHead('tier', 'Nivel')}</th>
                {COLUMNS.map(([key, label]) => (
                  <th key={key} className="num" aria-sort={sort === key ? 'descending' : undefined}>
                    {sortHead(key, label)}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {(showAll ? rows : rows.slice(0, FIRST_ROWS)).map(({ pick, champ }, i) => {
                const tb = tierBadge(pick.tier);
                const pos = pick.position ?? (roleFilter === 'ALL' ? 'MID' : roleFilter);
                return (
                  <tr key={`${champ.id}-${pos}-${i}`} className="clickable" onClick={() => openChamp(champ, pos)}>
                    <td className="num muted">{i + 1}</td>
                    <td>
                      <span className="row gap-s center-y">
                        <img src={img.square(version, champ.id)} width={28} height={28} alt="" style={{ borderRadius: 6 }} />
                        <strong>{champ.name}</strong>
                      </span>
                    </td>
                    <td>
                      <span className="row gap-s center-y muted">
                        <RoleIcon role={pos} size={14} /> {ROLE_LABEL[pos] ?? pos}
                      </span>
                    </td>
                    <td>
                      <span className={cx('tier-pill', tb.cls)}>{tb.label}</span>
                    </td>
                    <td className={cx('num strong', pick.winRate >= 0.51 ? 'v-win' : pick.winRate < 0.485 ? 'v-loss' : '')}>
                      {(pick.winRate * 100).toFixed(1)}%
                    </td>
                    <td className="num muted">{(pick.pickRate * 100).toFixed(1)}%</td>
                    <td className="num muted">{(pick.banRate * 100).toFixed(1)}%</td>
                    <td className="num">{pick.kda.toFixed(2)}</td>
                    <td className="num">
                      <span className="muted" style={{ fontSize: 12 }}>
                        Ver build →
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {rows.length > FIRST_ROWS && (
          <Btn kind="ghost" className="table-more" onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Ver solo los primeros' : `Ver los ${rows.length} campeones`}
          </Btn>
        )}
      </section>
    </div>
  );
}
