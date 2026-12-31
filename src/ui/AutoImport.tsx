import { useEffect, useRef, useState } from 'react';
import { fetchOpggBuild, importItemsToLcu, importRunesToLcu, importSpellsToLcu, useBridge } from '../bridge/client';
import { defaultAutoImport, itemBlocks, orderSpells } from '../core/autoImport';
import { classifyQueueMode } from '../core/live';
import { toLanePos } from '../core/roles';
import { selectPosition } from '../core/selectRole';
import { startersForRole } from '../core/variants';
import { useMetaData } from '../data/meta';
import { useChampions } from '../data/ddragon';
import { useApp } from '../store/store';

/**
 * Al fijar campeón en selección, envía al cliente las runas, objetos y hechizos que el usuario
 * haya activado en Ajustes. Solo actúa una vez por campeón; no monta nada si está desactivado.
 */
export function AutoImport() {
  const bridge = useBridge();
  const { autoImport = defaultAutoImport() } = useApp().settings;
  const { data: champs } = useChampions();
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null);
  const done = useRef<string | null>(null);

  const cs = bridge?.champSelect;
  const me = cs?.myTeam.find((m) => cs.localCellId != null && m.cellId === cs.localCellId);
  const champ = me?.completed && me.championKey ? champs?.byKey[me.championKey] : undefined;
  const enabled = autoImport.runes || autoImport.items || autoImport.spells;
  const queueName = cs?.queueName ?? bridge?.lcu.queueName ?? null;
  const mode = classifyQueueMode({ queueId: cs?.queueId, gameMode: cs?.gameMode, queueName, isCustom: cs?.isCustom, benchEnabled: cs?.benchEnabled });
  const mapId = mode.mapId === 12 ? 12 : 11;
  const { data: meta } = useMetaData(enabled ? (champs?.version ?? null) : null);
  const position = selectPosition(cs, meta) ?? 'MID';
  const roleReady = mapId === 12 || Boolean(me?.position) || Boolean(meta);
  // Arena no usa runas ni la tienda de la Grieta: importar una build normal estorbaría.
  const key = enabled && champ && roleReady && mode.kind !== 'arena' ? champ.key : null;
  const liveKey = useRef(key);
  liveKey.current = key;

  useEffect(() => {
    if (!cs) done.current = null;
  }, [cs]);

  useEffect(() => {
    if (!key || !champ || done.current === key) return;
    done.current = key;
    void (async () => {
      const queue = queueName ?? (mapId === 12 ? 'ARAM' : 'Solo/Dúo');
      let build = await fetchOpggBuild(champ.id, position, queue, champ.key);
      for (let i = 0; !build && i < 2; i++) {
        await new Promise((r) => window.setTimeout(r, 2500));
        if (liveKey.current !== key) return;
        build = await fetchOpggBuild(champ.id, position, queue, champ.key);
      }
      // Si durante la espera cambiaste de campeón o saliste, esta build ya no toca.
      if (liveKey.current !== key) return;
      if (!build) {
        setNotice({ text: `No hay datos de build para ${champ.name}; no se importó nada.`, tone: 'warn' });
        return;
      }
      const ok: string[] = [];
      const failed: string[] = [];
      const run = async (label: string, action: () => Promise<unknown>) => {
        try {
          await action();
          ok.push(label);
        } catch {
          failed.push(label);
        }
      };
      const runes = build.runes;
      if (autoImport.runes && runes) {
        await run('runas', () =>
          importRunesToLcu({
            name: `VeyraLoL · ${champ.name}`,
            primaryStyleId: runes.primaryStyleId,
            subStyleId: runes.secondaryStyleId,
            selectedPerkIds: [...runes.primaryIds, ...runes.secondaryIds, ...(runes.statModIds?.length === 3 ? runes.statModIds : [5008, 5008, 5001])],
          }),
        );
      }
      const starters = meta && mapId === 11 ? startersForRole((build.starter?.ids ?? []).flatMap((id) => meta.itemsById[id] ?? []), toLanePos(position), champ, meta.itemsById) : [];
      const blocks = itemBlocks(build, starters.map((it) => it.id));
      if (autoImport.items && blocks.length) {
        await run('objetos', () => importItemsToLcu({ title: `VeyraLoL · ${champ.name}`, championId: Number(champ.key), mapId, blocks }));
      }
      const spells = orderSpells(build.spells, autoImport.flashKey);
      if (autoImport.spells && spells) {
        await run('hechizos', () => importSpellsToLcu(spells[0], spells[1]));
      }
      if (!ok.length && !failed.length) return;
      setNotice(
        failed.length
          ? { text: `${champ.name}: no se pudo importar ${failed.join(', ')}.`, tone: 'warn' }
          : { text: `${champ.name}: ${ok.join(', ')} importados en LoL.`, tone: 'ok' },
      );
    })();
    // Los ajustes y la posición se leen en el momento de fijar; no deben repetir la importación.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  return notice ? (
    <div className={`auto-toast ${notice.tone}`} role="status">
      {notice.text}
    </div>
  ) : null;
}
