// Small building blocks in the Desktop's look (styles.css / Gateway webui
// app.css): cards, segmented controls, switches, disclosures, status dots,
// confirm dialogs, toasts, the battery indicator and the brand mark.

import { useCallback, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, CircleAlert, Info, X } from 'lucide-react';

import { Select } from './Select';
export { Select, type SelectChangeEvent } from './Select';

import brandUrl from '../assets/nh-studio-rounded.svg';
import { useStudio } from '../state/studio';

export function BrandMark({ size = 28 }: { size?: number }) {
  return <img className="brand-mark" src={brandUrl} width={size} height={size} alt="" aria-hidden="true" draggable={false} />;
}

export function StatusDot({ state, label }: { state: 'online' | 'offline' | 'connecting' | 'disabled' | 'maintenance'; label?: string }) {
  return <span className={`status-dot ${state}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export function Card({ title, copy, actions, children, className = '' }: { title?: ReactNode; copy?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {title || actions ? (
        <header className="card-head">
          <div>
            {title ? <h3>{title}</h3> : null}
            {copy ? <p className="card-copy">{copy}</p> : null}
          </div>
          {actions ? <div className="actions">{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

export type SegmentOption<V extends string | number> = { value: V; label: ReactNode; disabled?: boolean };

/** A radio group drawn as the Desktop's segmented control (arrow keys move the choice). */
export function Segmented<V extends string | number>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: V | null;
  options: readonly SegmentOption<V>[];
  onChange: (value: V) => void;
  label: string;
  disabled?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (from: number, delta: number) => {
    const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
    const at = enabled.indexOf(from);
    const next = enabled[(at + delta + enabled.length) % enabled.length];
    if (next === undefined) return;
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    refs.current[next]?.focus();
  };
  return (
    <div className="segmented-control" role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active || (value === null && index === 0) ? 0 : -1}
            className={active ? 'active' : ''}
            disabled={disabled || option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                move(index, 1);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                move(index, -1);
              }
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A labelled on/off switch row (checkbox with role="switch"). */
export function SwitchRow({ checked, onChange, title, copy, disabled }: { checked: boolean; onChange: (next: boolean) => void; title: ReactNode; copy?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <label className="switch-row" htmlFor={id}>
      <input id={id} className="nh-switch" type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <strong>{title}</strong>
      {copy ? <small>{copy}</small> : null}
    </label>
  );
}

/** An on/off setting as a select ("On" / "Off"). It edits a draft only: the
 * setting reaches the device with its card's Apply button. */
/** A switch for an on/off setting. It only edits a draft: the setting reaches
 * the device with an Apply button (the card's, or OnOffApply's), never on the
 * flip itself. Same markup and classes as the Desktop's Switch.tsx Toggle. */
export function Toggle({ id, checked, onChange, label, disabled }: { id?: string; checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  const { t } = useStudio();
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-track" aria-hidden="true">
        <span className="toggle-thumb" />
      </span>
      <span className="toggle-text">{checked ? t('valueOn') : t('valueOff')}</span>
    </button>
  );
}

export function OnOffRow({ checked, onChange, title, copy, disabled }: { checked: boolean; onChange: (next: boolean) => void; title: string; copy?: ReactNode; disabled?: boolean }) {
  return (
    <Field label={title} hint={copy}>
      {(id) => <Toggle id={id} checked={checked} disabled={disabled} label={title} onChange={onChange} />}
    </Field>
  );
}

/** On/off with its own Apply button, for a setting with no card button (an
 * app on a device): nothing is sent until Apply. */
export function OnOffApply({ checked, disabled, pending, label, onApply }: { checked: boolean; disabled?: boolean; pending?: boolean; label: string; onApply: (next: boolean) => void }) {
  const { t } = useStudio();
  const [draft, setDraft] = useState(checked);
  useEffect(() => setDraft(checked), [checked]);
  return (
    <span className={`onoff-apply${pending ? ' pending' : ''}`} onClick={(event) => event.stopPropagation()}>
      <Toggle checked={draft} disabled={disabled || pending} label={label} onChange={setDraft} />
      <button type="button" className="button compact" title={label} disabled={disabled || pending || draft === checked} onClick={() => onApply(draft)}>
        {t('apply')}
      </button>
    </span>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <span className="field-error" role="alert">{error}</span> : hint ? <span className="field-note">{hint}</span> : null}
    </div>
  );
}

export function Disclosure({ summary, children, defaultOpen = false }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="disclosure" open={defaultOpen}>
      <summary>{summary}</summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}

export function Facts({ items }: { items: readonly (readonly [ReactNode, ReactNode])[] }) {
  return (
    <dl className="facts">
      {items.map(([label, value], index) => (
        <div key={index}>
          <dt>{label}</dt>
          <dd>{value === null || value === undefined || value === '' ? '-' : value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warning' | 'error' | 'success'; children: ReactNode }) {
  const Icon = kind === 'error' ? CircleAlert : kind === 'warning' ? AlertTriangle : kind === 'success' ? Check : Info;
  return (
    <div className={`notice ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={15} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** The charging bolt, nearly the battery's full height (viewBox 0 0 28 22); same as the Desktop's BatteryStatusIndicator. */
const BATTERY_BOLT_PATH = 'M14.2 2.6 7.4 12.3h4.5l-1.6 7.1 6.9-10h-4.6Z';

/**
 * The battery drawn the Desktop's way (BatteryStatusIndicator): outline, fill
 * to the charge and, while charging, a bolt inside it -- solid in the
 * battery's colour, ringed in the background so it shows over the fill and
 * the empty part alike. Colour comes from `color`; size from the CSS width.
 */
export function BatteryGlyph({ percent, charging, className = '' }: { percent: number | null; charging: boolean; className?: string }) {
  const maskId = useId();
  const fillWidth = percent === null ? 0 : (16 * Math.max(0, Math.min(100, percent))) / 100;
  return (
    <svg className={`battery-glyph${charging ? ' is-charging' : ''} ${className}`.trim()} viewBox="0 0 28 22" aria-hidden="true" focusable="false">
      {charging ? (
        // A gap cut around the bolt, so it stands clear on any background.
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="28" height="22">
          <rect x="0" y="0" width="28" height="22" fill="#fff" />
          <path d={BATTERY_BOLT_PATH} fill="#000" stroke="#000" strokeWidth="3" strokeLinejoin="round" />
        </mask>
      ) : null}
      <g mask={charging ? `url(#${CSS.escape(maskId)})` : undefined}>
        <rect className="battery-glyph-outline" x="2" y="3" width="20" height="16" rx="3" />
        <rect className="battery-glyph-terminal" x="23" y="8" width="3" height="6" rx="1" />
        {fillWidth > 0 ? <rect className="battery-glyph-fill" x="4" y="5" width={fillWidth} height="12" rx="1" /> : null}
      </g>
      {charging ? <path className="battery-glyph-bolt" d={BATTERY_BOLT_PATH} /> : null}
    </svg>
  );
}

export function BatteryIndicator({ percent, charging, label }: { percent: number | null; charging: boolean; label: string }) {
  if (percent === null) return null;
  const fill = Math.max(0, Math.min(100, percent));
  const low = fill <= 15 && !charging;
  return (
    <span className={`battery${low ? ' low' : ''}${charging ? ' charging' : ''}`} role="img" aria-label={label} title={label}>
      <BatteryGlyph percent={fill} charging={charging} />
      <span className="battery-text" aria-hidden="true">{Math.round(fill)}%</span>
    </span>
  );
}

// ---- Confirm dialog -------------------------------------------------------------

export type ConfirmRequest = { title: string; message: ReactNode; confirmLabel: string; danger?: boolean };

export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest; onClose: (ok: boolean) => void }) {
  const { t } = useStudio();
  const titleId = useId();
  const messageId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => previous?.focus?.();
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose(false);
      }}
    >
      <div
        ref={panelRef}
        className="modal-panel confirm-modal-panel"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose(false);
          } else if (event.key === 'Tab') {
            const focusable = panelRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)');
            if (!focusable || focusable.length === 0) return;
            const first = focusable[0]!;
            const last = focusable[focusable.length - 1]!;
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
        }}
      >
        <div className={`modal-icon${request.danger ? ' danger' : ''}`} aria-hidden="true">
          <AlertTriangle size={34} />
        </div>
        <h3 id={titleId}>{request.title}</h3>
        <p id={messageId}>{request.message}</p>
        <div className="actions">
          <button ref={cancelRef} className="button" type="button" onClick={() => onClose(false)}>
            {t('cancel')}
          </button>
          <button className={`button ${request.danger ? 'danger-solid' : 'primary'}`} type="button" onClick={() => onClose(true)}>
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** [dialog element, ask()] — ask resolves true when confirmed. */
export function useConfirm(): [ReactNode, (request: ConfirmRequest) => Promise<boolean>] {
  const [pending, setPending] = useState<{ request: ConfirmRequest; resolve: (ok: boolean) => void } | null>(null);
  const ask = useCallback((request: ConfirmRequest) => new Promise<boolean>((resolve) => setPending({ request, resolve })), []);
  const element = pending ? (
    <ConfirmDialog
      request={pending.request}
      onClose={(ok) => {
        pending.resolve(ok);
        setPending(null);
      }}
    />
  ) : null;
  return [element, ask];
}

// ---- Toasts ----------------------------------------------------------------------

export function Toasts() {
  const { toasts, dismissToast, t } = useStudio();
  return (
    <div className="toast-stack" aria-live="polite" aria-relevant="additions">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
          <span className="toast-icon" aria-hidden="true">
            {toast.kind === 'error' ? <CircleAlert size={14} /> : toast.kind === 'success' ? <Check size={14} /> : <Info size={14} />}
          </span>
          <span className="toast-text">{toast.text}</span>
          <button className="toast-close" type="button" aria-label={t('dismiss')} onClick={() => dismissToast(toast.id)}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ---- Form controls (no native look) -----------------------------------------------

type BaseInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>;

/** A checkbox with the app's own mark (the native input stays for a11y, drawn with appearance: none). */
export function Checkbox({ className = '', label, ...rest }: BaseInputProps & { label?: ReactNode }) {
  const box = <input {...rest} type="checkbox" className={`nh-checkbox ${className}`.trim()} />;
  if (label === undefined) return box;
  return (
    <label className="nh-checkbox-label">
      {box}
      <span>{label}</span>
    </label>
  );
}

/** A switch (role="switch") drawn as a pill toggle. */
export function Switch({ className = '', ...rest }: BaseInputProps) {
  return <input {...rest} type="checkbox" role="switch" className={`nh-switch ${className}`.trim()} />;
}

/** A radio button with the app's own mark. */
export function Radio({ className = '', ...rest }: BaseInputProps) {
  return <input {...rest} type="radio" className={`nh-radio ${className}`.trim()} />;
}

/** A range slider with a custom track and thumb. */
export function Slider({ className = '', ...rest }: BaseInputProps) {
  return <input {...rest} type="range" className={`nh-range ${className}`.trim()} />;
}

/** Text-like input (text, password, search, url) with the app's field look. */
export function TextInput({ type = 'text', className = '', ...rest }: BaseInputProps & { type?: 'text' | 'password' | 'search' | 'url' | 'email' }) {
  return <input {...rest} type={type} className={`nh-input ${className}`.trim()} />;
}

function decimals(step: number): number {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/**
 * A number field: native spinners hidden, our own up/down steppers. Arrow
 * keys still step (the browser does that for type="number"); the buttons fire
 * a synthetic change by setting the value through the native setter.
 */
export function NumberInput({ className = '', step, min, max, disabled, readOnly, ...rest }: BaseInputProps) {
  const ref = useRef<HTMLInputElement | null>(null);
  const bump = (direction: 1 | -1) => {
    const input = ref.current;
    if (!input || disabled || readOnly) return;
    const stepNum = step === undefined || step === 'any' ? 1 : Number(step) || 1;
    const current = input.value === '' ? 0 : Number(input.value);
    let next = (Number.isFinite(current) ? current : 0) + direction * stepNum;
    if (min !== undefined && min !== '' && next < Number(min)) next = Number(min);
    if (max !== undefined && max !== '' && next > Number(max)) next = Number(max);
    const text = next.toFixed(decimals(stepNum));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  };
  return (
    <span className={`nh-number${disabled ? ' disabled' : ''} ${className}`.trim()}>
      <input {...rest} ref={ref} type="number" step={step} min={min} max={max} disabled={disabled} readOnly={readOnly} />
      <span className="nh-number-steppers" aria-hidden="true">
        <button type="button" tabIndex={-1} disabled={disabled || readOnly} onMouseDown={(e) => e.preventDefault()} onClick={() => bump(1)}>
          <ChevronUp size={11} strokeWidth={2.4} />
        </button>
        <button type="button" tabIndex={-1} disabled={disabled || readOnly} onMouseDown={(e) => e.preventDefault()} onClick={() => bump(-1)}>
          <ChevronDown size={11} strokeWidth={2.4} />
        </button>
      </span>
    </span>
  );
}
