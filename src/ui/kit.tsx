import { useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react';

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** "1 partida", "3 partidas". */
export const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many);

export const pct = (n: number) => `${Math.round(n * 100)} %`;

/** «Control+Shift+Space» → «Ctrl + Shift + Espacio». */
export const hotkeyLabel = (accelerator: string) => accelerator.replace('Control', 'Ctrl').replace(/\+/g, ' + ').replace('Space', 'Espacio');

export function tierBadge(tier?: number | null): { label: string; cls: string } {
  if (tier == null) return { label: '—', cls: 'c' };
  if (tier <= 0) return { label: 'S+', cls: 's' };
  if (tier === 1) return { label: 'S', cls: 's' };
  if (tier === 2) return { label: 'A', cls: 'a' };
  if (tier === 3) return { label: 'B', cls: 'b' };
  if (tier === 4) return { label: 'C', cls: 'c' };
  return { label: 'D', cls: 'd' };
}

// ───────── Navegación por hash (funciona igual en desarrollo, compilado o abierto desde un .exe) ─────────

const hashPath = () => window.location.hash.replace(/^#\/?/, '');
const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

/** Una dirección con un «%» suelto no debe tumbar la pantalla. */
const decode = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

export function useRoute(): string[] {
  const path = useSyncExternalStore(subscribeHash, hashPath);
  return path.split('/').filter(Boolean).map(decode);
}

export function navigate(path: string): void {
  window.location.hash = `/${path.replace(/^\//, '')}`;
  window.scrollTo(0, 0);
}

// ───────── Piezas básicas ─────────

type BtnKind = 'default' | 'primary' | 'ghost' | 'danger';

export function Btn({ kind = 'default', small, large, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: BtnKind; small?: boolean; large?: boolean }) {
  return <button type="button" {...rest} className={cx('btn', kind, small && 'sm', large && 'lg', className)} />;
}

export function Panel({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('panel', className)}>
      {(title || actions) && (
        <header className="panel-head">
          {title && <h2>{title}</h2>}
          {actions && <div className="row gap">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const [closing, setClosing] = useState(false);
  const done = useRef(onClose);
  done.current = onClose;
  const close = () => (document.documentElement.dataset.motion === 'off' ? done.current() : setClosing(true));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Se despide con una animación corta y entonces avisa a quien la abrió.
  useEffect(() => {
    if (!closing) return;
    const id = window.setTimeout(() => {
      setClosing(false);
      done.current();
    }, 120);
    return () => window.clearTimeout(id);
  }, [closing]);
  return (
    <div className={cx('overlay', closing && 'closing')} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={cx('modal', wide && 'wide')} role="dialog" aria-modal="true">
        <header className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Cerrar">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

/** Campo con etiqueta. `group` es para controles de varios botones: ahí una <label> activaría el primero. */
export function Field({ label, hint, children, group }: { label: string; hint?: string; children: ReactNode; group?: boolean }) {
  const body = (
    <>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </>
  );
  return group ? (
    <div className="field" role="group" aria-label={label}>
      {body}
    </div>
  ) : (
    <label className="field">{body}</label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} className={cx('tab', t.id === value && 'on')} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ on, onClick, children, title }: { on?: boolean; onClick?: () => void; children: ReactNode; title?: string }) {
  return (
    <button type="button" className={cx('chip', on && 'on')} onClick={onClick} title={title} aria-pressed={on}>
      {children}
    </button>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M4 13h4l1.5 3h5L16 13h4M4 13l2.5-7h11L20 13v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18z" strokeLinejoin="round" />
        </svg>
      </span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

/** Interruptor con su etiqueta y una explicación opcional: una fila de ajustes. */
export function Switch({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cx('switch-row', disabled && 'off')}>
      <span>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={cx('switch', checked && 'on')} onClick={() => onChange(!checked)}>
        <i />
      </button>
    </label>
  );
}

/** Segmentos tipo interruptor para elegir una opción entre pocas. */
export function Segmented<T extends string | number>({ options, value, onChange }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button key={String(o.value)} type="button" className={cx(o.value === value && 'on')} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const ROLE_PATHS: Record<string, ReactNode> = {
  // Glifos propios, no los iconos de posición de Riot.
  TOP: (
    <>
      <path d="M4 4h16v4H8v12H4z" fill="currentColor" />
      <rect x="12" y="12" width="8" height="8" fill="currentColor" opacity=".35" />
    </>
  ),
  JUNGLE: <path d="M12 21c-1-5-6-7-6-13 2 1 4 3 5 5 0-4 1-7 1-10 2 3 3 6 2 10 1-2 2-3 4-4 0 5-4 7-6 12z" fill="currentColor" />,
  MID: (
    <>
      <path d="M17 4h3v3L7 20H4v-3z" fill="currentColor" />
      <path d="M4 4h8L4 12zM20 20h-8l8-8z" fill="currentColor" opacity=".35" />
    </>
  ),
  ADC: (
    <>
      <path d="M20 20H4v-4h12V4h4z" fill="currentColor" />
      <rect x="4" y="4" width="8" height="8" fill="currentColor" opacity=".35" />
    </>
  ),
  SUPPORT: <path d="M12 3 5 7l2 3-3 2 6 2 2 7 2-7 6-2-3-2 2-3z" fill="currentColor" />,
};

export function RoleIcon({ role, size = 18 }: { role: string; size?: number }) {
  const glyph = ROLE_PATHS[role];
  if (!glyph) return <span className="role-custom">{role.slice(0, 3).toUpperCase()}</span>;
  return (
    <svg className="role-icon" viewBox="0 0 24 24" width={size} height={size} role="img" aria-label={role}>
      {glyph}
    </svg>
  );
}

export function fmtDate(t: number): string {
  return new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// ───────── Diálogo de confirmación oscuro (reemplaza confirm() nativo de Windows) ─────────

interface ConfirmReq {
  title: string;
  message: string;
  confirmLabel: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}

let confirmListener: ((req: ConfirmReq | null) => void) | null = null;

export function askConfirm(message: string, opts?: { title?: string; confirmLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    if (!confirmListener) {
      resolve(window.confirm(message));
      return;
    }
    confirmListener({
      title: opts?.title ?? 'Confirmar acción',
      message,
      confirmLabel: opts?.confirmLabel ?? 'Confirmar',
      danger: opts?.danger !== false,
      resolve,
    });
  });
}

export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmReq | null>(null);
  useEffect(() => {
    confirmListener = setReq;
    return () => {
      confirmListener = null;
    };
  }, []);
  if (!req) return null;
  const finish = (ok: boolean) => {
    const r = req;
    setReq(null);
    r.resolve(ok);
  };
  return (
    <Modal
      title={req.title}
      onClose={() => finish(false)}
      footer={
        <>
          <Btn kind="ghost" onClick={() => finish(false)}>
            Cancelar
          </Btn>
          <Btn kind={req.danger ? 'danger' : 'primary'} onClick={() => finish(true)}>
            {req.confirmLabel}
          </Btn>
        </>
      }
    >
      <p className="confirm-msg">{req.message}</p>
    </Modal>
  );
}
