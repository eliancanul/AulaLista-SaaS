import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { UiIcon } from "../ui";
import { captureDayAtOrBefore, formatLong, nextClassDay, previousClassDay, type ISODate } from "./model";
import type { GroupRepository } from "./store";

export type GroupNavTarget = "bitacora" | "alumnos" | "evaluar" | "entrega" | "ciclo";

export interface GroupContextValue {
  repo: GroupRepository;
  navigate: (view: GroupNavTarget) => void;
  /** Memoria de la interfaz (pestaña, fecha elegida…) que sobrevive al cambiar de pantalla. */
  memory: Map<string, unknown>;
}
export const GroupContext = createContext<GroupContextValue | null>(null);

export function useGroup() {
  const ctx = useContext(GroupContext)!;
  const state = useSyncExternalStore(ctx.repo.subscribe, ctx.repo.snapshot, ctx.repo.snapshot);
  return { ...ctx, state, readOnly: state.schoolYear.status === "archived" };
}

export function useKept<T>(key: string, initial: T | (() => T)): [T, (next: T) => void] {
  const { memory } = useContext(GroupContext)!;
  const [value, setValue] = useState<T>(() =>
    memory.has(key) ? (memory.get(key) as T) : typeof initial === "function" ? (initial as () => T)() : initial,
  );
  return [
    value,
    (next: T) => {
      memory.set(key, next);
      setValue(next);
    },
  ];
}

export type Crumb = string | { label: string; onClick: () => void };
export function PageHead({ crumbs, title, subtitle, actions }: { crumbs: Crumb[]; title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <header className="gp-head">
      <div className="gp-head-text">
        <p className="gp-crumbs">
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && " › "}
              {typeof c === "string" ? c : (
                <button type="button" className="gp-link gp-crumb" onClick={c.onClick}>
                  {c.label}
                </button>
              )}
            </span>
          ))}
        </p>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {subtitle && <p className="gp-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="gp-head-actions">{actions}</div>}
    </header>
  );
}

export function SavedPill() {
  const { readOnly } = useGroup();
  return readOnly ? (
    <span className="gp-pill is-muted">Solo lectura · ciclo archivado</span>
  ) : (
    <span className="gp-pill is-sage" title="Guardado automático en esta sesión">
      ✓ Guardado
    </span>
  );
}

export function Tabs<T extends string>({
  label,
  value,
  options,
  onChange,
  size = "md",
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
  size?: "md" | "sm";
}) {
  return (
    <div className={`gp-tabs${size === "sm" ? " is-small" : ""}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`gp-tab${o.id === value ? " is-on" : ""}`}
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Navegador de días capturables: salta fines de semana y días sin clase, nunca pasa de hoy. */
export function useCaptureDate() {
  const { state } = useGroup();
  const [kept, setKept] = useKept<ISODate>("bitacora:date", state.today);
  const date = captureDayAtOrBefore(kept, state.schoolYear) ?? state.today;
  return [date, setKept] as const;
}

export function DateNav({ date, onChange }: { date: ISODate; onChange: (date: ISODate) => void }) {
  const { state } = useGroup();
  const prev = previousClassDay(date, state.schoolYear);
  const next = nextClassDay(date, state.schoolYear, state.today);
  return (
    <div className="gp-datenav" role="group" aria-label="Día de captura">
      <button type="button" className="gp-icon-btn" aria-label="Día de clase anterior" disabled={!prev} onClick={() => prev && onChange(prev)}>
        <UiIcon name="chevron-left" size={16} />
      </button>
      <span className="gp-datenav-label" aria-live="polite">
        {date === state.today ? `Hoy · ${formatLong(date)}` : formatLong(date)}
      </span>
      <button type="button" className="gp-icon-btn" aria-label="Día de clase siguiente" disabled={!next} onClick={() => next && onChange(next)}>
        <UiIcon name="chevron-right" size={16} />
      </button>
    </div>
  );
}

export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = window.setTimeout(onDone, 2600);
    return () => window.clearTimeout(t);
  }, [message, onDone]);
  return (
    <div className="gp-toast" role="status" aria-live="polite">
      {message}
    </div>
  );
}

export const pct = (rate: number | null) => (rate === null ? "—" : `${Math.round(rate * 100)}%`);
export const avg = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n.toFixed(1));
