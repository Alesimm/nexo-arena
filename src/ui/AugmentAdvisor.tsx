import { useEffect, useMemo, useState } from 'react';
import { fetchOpggAugments, type OpggAramAugment } from '../bridge/client';
import { img, type Champ } from '../data/ddragon';
import { tierBadge } from './BlitzBuildBoard';
import { Btn, cx } from './kit';

const RARITY_LABEL: Record<number, string> = { 1: 'Plata', 2: 'Oro', 3: 'Prismático' };

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

/**
 * Analizador y comparador de Aumentos para ARAM Caos (Mayhem) y modos especiales.
 * Busca en español o inglés y permite comparar las 3 opciones que aparecen en partida.
 */
export function AugmentAdvisor({ champ, version, compact = false }: { champ: Champ; version: string | null; compact?: boolean }) {
  const [list, setList] = useState<OpggAramAugment[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<number | 'ALL'>('ALL');
  const [compareIds, setCompareIds] = useState<number[]>([]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setCompareIds([]);
    fetchOpggAugments(champ.key).then((augs) => {
      if (!alive) return;
      setList(augs);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [champ.key]);

  const byId = useMemo(() => new Map(list.map((a) => [a.id, a])), [list]);

  const compared = useMemo(
    () => compareIds.map((id) => byId.get(id)).filter((a): a is OpggAramAugment => Boolean(a)),
    [compareIds, byId],
  );

  const bestComparedId = useMemo(() => {
    if (!compared.length) return null;
    const sorted = compared.slice().sort((a, b) => a.tier - b.tier || b.performance - a.performance);
    return sorted[0].id;
  }, [compared]);

  const allWeak = compared.length >= 2 && compared.every((a) => a.tier >= 4);

  const filtered = useMemo(() => {
    const q = norm(query);
    return list.filter((a) => {
      if (tierFilter !== 'ALL' && a.tier !== tierFilter) return false;
      if (!q) return true;
      return norm(a.name).includes(q) || (a.nameEn && norm(a.nameEn).includes(q)) || norm(a.desc).includes(q);
    });
  }, [list, query, tierFilter]);

  const toggleCompare = (id: number) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  return (
    <section className={cx('aug-adv', compact && 'compact')}>
      <header className="aug-adv-head">
        <div className="row gap-s center-y">
          {version && <img src={img.square(version, champ.id)} width={34} height={34} alt={champ.name} style={{ borderRadius: 8 }} />}
          <div>
            <strong>Aumentos recomendados para {champ.name}</strong>
            <small className="muted">Busca los 3 aumentos que te salieron en pantalla (en español o inglés) y compáralos al instante.</small>
          </div>
        </div>
        {compareIds.length > 0 && (
          <Btn small kind="ghost" onClick={() => setCompareIds([])}>
            Limpiar comparador
          </Btn>
        )}
      </header>

      {/* Comparador de 3 opciones estilo ARAM Caos */}
      <div className="aug-cmp-row">
        {[0, 1, 2].map((slot) => {
          const aug = compared[slot];
          if (!aug) {
            return (
              <div key={slot} className="aug-cmp-slot empty">
                <span>Opción {slot + 1}</span>
                <small>Haz clic en un aumento abajo para comparar</small>
              </div>
            );
          }
          const tb = tierBadge(aug.tier);
          const isBest = aug.id === bestComparedId && compared.length >= 2 && !allWeak;
          return (
            <div key={aug.id} className={cx('aug-cmp-slot filled', isBest && 'best')}>
              <div className="row between center-y">
                <span className="row gap-s center-y">
                  <span className={cx('tier-pill', tb.cls)}>Tier {tb.label}</span>
                  {aug.rarity && RARITY_LABEL[aug.rarity] && <small className="muted">{RARITY_LABEL[aug.rarity]}</small>}
                </span>
                {isBest ? <em className="scout-tag good">Mejor elección</em> : <button type="button" className="icon-btn" onClick={() => toggleCompare(aug.id)}>✕</button>}
              </div>
              <strong>{aug.name}</strong>
              {aug.nameEn && aug.nameEn !== aug.name && <small className="aug-en">{aug.nameEn}</small>}
              <p className="aug-desc">{aug.desc}</p>
              <div className="aug-meta">
                <span>Rendimiento: <b>{aug.performance.toFixed(1)}</b></span>
                <span>Pick: <b>{(aug.popular * 100).toFixed(1)}%</b></span>
              </div>
            </div>
          );
        })}
      </div>

      {allWeak && (
        <div className="notice warn">
          Las opciones seleccionadas son Tier C/D para {champ.name}. Si tienes dado disponible, conviene hacer <strong>reroll</strong>.
        </div>
      )}

      {/* Buscador bilingüe + filtro de tier */}
      <div className="aug-tools">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar aumento (ej. Mystic Punch, Snowball, Bola de nieve, Puño…)"
          aria-label="Buscar aumento"
        />
        <div className="segmented">
          {(['ALL', 1, 2, 3, 4, 5] as const).map((t) => (
            <button key={String(t)} type="button" className={cx(tierFilter === t && 'on')} onClick={() => setTierFilter(t)}>
              {t === 'ALL' ? 'Todos' : tierBadge(t).label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="muted">Cargando aumentos del parche actual para {champ.name}…</p>
      ) : filtered.length === 0 ? (
        <p className="muted">No se encontraron aumentos con ese filtro.</p>
      ) : (
        <div className="aug-list-grid">
          {filtered.slice(0, compact ? 18 : 30).map((a) => {
            const tb = tierBadge(a.tier);
            const selected = compareIds.includes(a.id);
            return (
              <button key={a.id} type="button" className={cx('aug-item-btn', selected && 'on')} onClick={() => toggleCompare(a.id)}>
                <div className="row between center-y" style={{ width: '100%' }}>
                  <span className={cx('tier-pill', tb.cls)}>{tb.label}</span>
                  <small className="muted">{a.performance.toFixed(1)} pts</small>
                </div>
                <strong>{a.name}</strong>
                {a.nameEn && a.nameEn !== a.name && <small className="aug-en">{a.nameEn}</small>}
                <p className="aug-desc">{a.desc}</p>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
