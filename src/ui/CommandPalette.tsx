import { useEffect, useMemo, useState } from 'react';
import { img, useChampions } from '../data/ddragon';
import { useApp } from '../store/store';
import { cx, navigate } from './kit';

interface Command {
  id: string;
  label: string;
  hint: string;
  icon?: string;
  run: () => void;
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const SECTIONS = [
  ['', 'Inicio'],
  ['vivo', 'En vivo'],
  ['analisis', 'Análisis'],
  ['tracker', 'Tracker'],
  ['builds', 'Builds'],
  ['perfil', 'Mi perfil'],
  ['partida', 'Partida (Arena)'],
  ['torneos', 'Torneos'],
  ['salas', 'Salas en línea'],
  ['jugadores', 'Jugadores'],
  ['clasificacion', 'Ranking del grupo'],
  ['ruletas', 'Ruletas'],
  ['ajustes', 'Ajustes'],
] as const;

/** Búsqueda rápida con Ctrl+K: secciones, builds de campeón e historial de un Riot ID. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const { data: champs } = useChampions();
  const region = useApp().settings.region;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
        setQuery('');
        setIndex(0);
      } else if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commands = useMemo<Command[]>(() => {
    const q = norm(query.trim());
    const out: Command[] = [];
    if (query.includes('#')) {
      const riotId = query.trim();
      out.push({
        id: 'tracker',
        label: `Buscar ${riotId}`,
        hint: `Historial · ${region}`,
        run: () => {
          sessionStorage.setItem('veyralol/pending-search', JSON.stringify({ riotId, region }));
          navigate(`tracker/${encodeURIComponent(riotId)}`);
        },
      });
    }
    for (const [path, label] of SECTIONS) {
      if (!q || norm(label).includes(q)) out.push({ id: `s-${path}`, label, hint: 'Sección', run: () => navigate(path) });
    }
    if (q && champs) {
      for (const c of champs.list.filter((c) => norm(c.name).includes(q)).slice(0, 6)) {
        out.push({
          id: `c-${c.id}`,
          label: c.name,
          hint: 'Ver build',
          icon: img.square(champs.version, c.id),
          run: () => {
            sessionStorage.setItem('veyralol/pending-build', JSON.stringify({ id: c.id }));
            navigate(`builds/${c.id}`);
          },
        });
      }
    }
    return out.slice(0, 9);
  }, [query, champs, region]);

  if (!open) return null;
  const run = (c: Command | undefined) => {
    if (!c) return;
    setOpen(false);
    c.run();
  };

  return (
    <div className="overlay palette-backdrop" onMouseDown={() => setOpen(false)}>
      <div className="palette" role="dialog" aria-label="Búsqueda rápida" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={query}
          placeholder="Campeón, sección o Nombre#TAG…"
          aria-label="Buscar"
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setIndex((i) => Math.min(commands.length - 1, i + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter') {
              run(commands[index]);
            }
          }}
        />
        <ul role="listbox">
          {commands.map((c, i) => (
            <li key={c.id}>
              <button type="button" role="option" aria-selected={i === index} className={cx(i === index && 'on')} onMouseEnter={() => setIndex(i)} onClick={() => run(c)}>
                {c.icon ? <img src={c.icon} width={24} height={24} alt="" /> : <i aria-hidden="true" />}
                <span>{c.label}</span>
                <small>{c.hint}</small>
              </button>
            </li>
          ))}
          {!commands.length && <li className="muted palette-empty">Sin resultados.</li>}
        </ul>
      </div>
    </div>
  );
}
