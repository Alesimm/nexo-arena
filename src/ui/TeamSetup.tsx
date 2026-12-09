import { DEFAULT_ROLE_SET, GAME_MODES, ROLE_LABEL, ROLES } from '../core/types';
import type { GenOptions } from '../core/teams';
import { getState } from '../store/store';
import { Chip, Field, RoleIcon, Segmented } from './kit';

export interface SetupOptions {
  teamSize: number;
  balance: GenOptions['balance'];
  roleMode: GenOptions['roleMode'];
  roleSet: string[];
  gameMode: string;
}

/** Arranca con los valores que el grupo eligió en Ajustes → Partidas. */
export const defaultSetup = (): SetupOptions => {
  const m = getState().settings.match;
  const teamSize = DEFAULT_ROLE_SET[m.teamSize] ? m.teamSize : 5;
  return { teamSize, balance: m.balance, roleMode: m.roleMode, roleSet: DEFAULT_ROLE_SET[teamSize], gameMode: GAME_MODES.includes(m.gameMode as never) ? m.gameMode : GAME_MODES[0] };
};

/** Modalidad, equilibrio y roles: la misma configuración sirve para una partida suelta y para un torneo. */
export function TeamSetup({ value, onChange }: { value: SetupOptions; onChange: (v: SetupOptions) => void }) {
  const set = (change: Partial<SetupOptions>) => onChange({ ...value, ...change });
  const toggleRole = (r: string) => {
    const next = value.roleSet.includes(r) ? value.roleSet.filter((x) => x !== r) : [...value.roleSet, r];
    // Se conserva el orden natural TOP→SUPPORT para que el reparto sea legible.
    set({ roleSet: next.sort((a, b) => ROLES.indexOf(a as never) - ROLES.indexOf(b as never)) });
  };
  const tooMany = value.roleSet.length > value.teamSize;
  return (
    <div className="col gap">
      <Field label="Modalidad">
        <Segmented value={value.teamSize} onChange={(teamSize) => set({ teamSize, roleSet: DEFAULT_ROLE_SET[teamSize] ?? [] })} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}v${n}` }))} />
      </Field>
      <Field label="Reparto de equipos">
        <Segmented
          value={value.balance}
          onChange={(balance) => set({ balance })}
          options={[
            { value: 'balanced', label: 'Equilibrado por puntos' },
            { value: 'random', label: 'Totalmente al azar' },
          ]}
        />
      </Field>
      <Field label="Sorteo de roles">
        <Segmented
          value={value.roleMode}
          onChange={(roleMode) => set({ roleMode })}
          options={[
            { value: 'preference', label: 'Según preferencias' },
            { value: 'random', label: 'Al azar' },
            { value: 'none', label: 'Sin roles' },
          ]}
        />
      </Field>
      {value.roleMode !== 'none' && (
        <Field label="Roles en juego" hint={tooMany ? `Hay más roles que jugadores por equipo: solo se usarán los ${value.teamSize} primeros.` : value.teamSize < 5 ? 'En menos de 5v5 puedes elegir libremente qué roles se juegan.' : undefined}>
          <div className="row gap wrap">
            {ROLES.map((r) => (
              <Chip key={r} on={value.roleSet.includes(r)} onClick={() => toggleRole(r)}>
                <RoleIcon role={r} size={16} /> {ROLE_LABEL[r]}
              </Chip>
            ))}
          </div>
        </Field>
      )}
      <Field label="Modo de juego">
        <select value={value.gameMode} onChange={(e) => set({ gameMode: e.target.value })}>
          {GAME_MODES.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </Field>
    </div>
  );
}
