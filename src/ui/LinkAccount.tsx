import { useState, type FormEvent } from 'react';
import { REGIONS } from '../core/types';
import { saveSettings, useApp } from '../store/store';
import { Btn } from './kit';

/** Vincula tu cuenta con el Riot ID; no pide contraseña ni necesita LoL abierto. */
export function LinkAccount({ onLink, loading, error }: { onLink: (riotId: string, region: string) => Promise<boolean>; loading: boolean; error: string | null }) {
  const app = useApp();
  const [riotId, setRiotId] = useState('');
  const [region, setRegion] = useState(app.settings.region || 'LAS');
  const [hint, setHint] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = riotId.trim().replace(/\s*#\s*/, '#');
    if (!/^[^#]{2,}#[^#]{2,}$/.test(clean)) {
      setHint('Escribe tu Riot ID completo, por ejemplo Nombre#LAS.');
      return;
    }
    setHint(null);
    if (await onLink(clean, region)) saveSettings({ region });
  };

  return (
    <section className="link-card">
      <div className="link-copy">
        <h2>Vincula tu cuenta</h2>
        <p>Verás tu rango, tus campeones y tu progreso aunque LoL esté cerrado. Solo hace falta tu Riot ID, sin contraseña.</p>
      </div>
      <form className="link-form" onSubmit={(e) => void submit(e)}>
        <input value={riotId} onChange={(e) => setRiotId(e.target.value)} placeholder="Nombre#LAS" aria-label="Tu Riot ID" autoComplete="off" spellCheck={false} />
        <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Región">
          {REGIONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <Btn kind="primary" type="submit" disabled={loading}>
          {loading && <span className="btn-spin" aria-hidden="true" />}
          {loading ? 'Buscando…' : 'Vincular'}
        </Btn>
      </form>
      {(hint ?? error) && (
        <p className="link-error" role="alert">
          {hint ?? error}
        </p>
      )}
      <small>Si prefieres, abre League of Legends y se vincula sola.</small>
    </section>
  );
}
