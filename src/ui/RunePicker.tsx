import type { RuneOption } from '../core/runes';
import { SHARD_INFO, SHARD_ROWS } from '../core/runes';
import { RUNE_ICON, type MetaData } from '../data/meta';
import { cx } from './kit';

/** Páginas de runas por estilo de juego. Un clic elige la página y la envía al cliente. */
export function RunePicker({
  options,
  selectedId,
  busyId,
  importedId,
  canImport,
  meta,
  onPick,
}: {
  options: RuneOption[];
  selectedId: string | null;
  busyId: string | null;
  importedId: string | null;
  canImport: boolean;
  meta: MetaData;
  onPick: (option: RuneOption) => void;
}) {
  const active = options.find((o) => o.id === selectedId) ?? options[0];
  if (!active) return null;
  const primary = meta.stylesById[active.primaryStyleId];
  const secondary = meta.stylesById[active.secondaryStyleId];

  const row = (ids: number[], chosen: number[], keystones = false) => (
    <div key={ids.join('-')} className={cx('rt-row', keystones && 'keys')}>
      {ids.map((id) => {
        const rune = meta.runesById[id];
        return rune ? (
          <img key={id} src={RUNE_ICON(rune.icon)} alt={rune.name} title={rune.name} className={cx(chosen.includes(id) && 'on')} loading="lazy" />
        ) : null;
      })}
    </div>
  );

  return (
    <div className="rune-picker">
      <div className="rune-options">
        {options.map((o) => {
          const key = meta.runesById[o.primaryIds[0]];
          const sub = meta.stylesById[o.secondaryStyleId];
          return (
            <button
              key={o.id}
              type="button"
              className={cx('rune-option', o.id === active.id && 'on')}
              disabled={busyId !== null}
              onClick={() => onPick(o)}
              title={canImport ? `Importar ${key?.name ?? 'esta página'} en LoL` : 'Abre League of Legends para importarla'}
            >
              <span className="rune-option-icons">
                {key && <img src={RUNE_ICON(key.icon)} width={32} height={32} alt={key.name} />}
                {sub && <img src={RUNE_ICON(sub.icon)} width={15} height={15} alt={sub.name} />}
              </span>
              <span className="rune-option-copy">
                <strong>{o.style}</strong>
                <small>
                  {o.source}
                  {sub ? ` · ${sub.name}` : ''}
                </small>
              </span>
              <small className="rune-option-state">
                {busyId === o.id
                  ? 'Importando…'
                  : importedId === o.id
                    ? '✓ En tu cliente'
                    : o.winRate != null && o.games
                      ? <>
                          <b>{(o.winRate * 100).toFixed(1)}%</b> {o.games.toLocaleString('es')} part.
                        </>
                      : canImport
                        ? 'Importar'
                        : 'Ver página'}
              </small>
            </button>
          );
        })}
      </div>
      <div className="rune-tree">
        {primary && (
          <div className="rt-col">
            <span className="rt-title">{primary.name}</span>
            {primary.slots.map((ids, i) => row(ids, active.primaryIds, i === 0))}
          </div>
        )}
        {secondary && (
          <div className="rt-col">
            <span className="rt-title">{secondary.name}</span>
            {secondary.slots.slice(1).map((ids) => row(ids, active.secondaryIds))}
            <div className="rt-shards">
              {SHARD_ROWS.map((ids, i) => (
                <div key={i} className="rt-row shards">
                  {ids.map((id) => (
                    <img key={id} src={SHARD_INFO[id].icon} alt={SHARD_INFO[id].name} title={SHARD_INFO[id].name} className={cx(active.statModIds[i] === id && 'on')} loading="lazy" />
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
