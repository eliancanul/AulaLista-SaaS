import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { captureDayAtOrBefore, type ISODate } from "./model";
import type { GroupRepository, GroupSaveState } from "./store";

const IDLE_SAVE_STATE: GroupSaveState = {
  phase: "synced",
  loaded: true,
  pendingCount: 0,
  hasUnsavedChanges: false,
  pending: [],
  conflicts: {},
  validationErrors: {},
  lastOperationId: null,
};
const EMPTY_SAVE_GETTER = () => IDLE_SAVE_STATE;

export function useRepoSaveState(repo: GroupRepository): GroupSaveState {
  const getter = repo.saveState ?? EMPTY_SAVE_GETTER;
  return useSyncExternalStore(repo.subscribe, getter, getter);
}

/** Mientras el grupo no cargó no se muestra ni se deja editar nada de él: su instantánea está vacía. */
export function GroupNotLoaded({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return failed ? (
    <div className="gp-not-loaded" role="alert">
      <p>No pudimos cargar este grupo.</p>
      <button type="button" onClick={onRetry}>
        Reintentar
      </button>
    </div>
  ) : (
    <p className="gp-not-loaded" role="status">
      Cargando el grupo…
    </p>
  );
}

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

export function useGroupSaveState(): GroupSaveState {
  const { repo } = useContext(GroupContext)!;
  const getter = repo.saveState ?? EMPTY_SAVE_GETTER;
  return useSyncExternalStore(repo.subscribe, getter, getter);
}

export function GroupSyncBanner() {
  const { repo } = useContext(GroupContext)!;
  const saveState = useGroupSaveState();
  const conflicts = Object.values(saveState.conflicts);
  const validationErrors = Object.values(saveState.validationErrors);
  if (
    saveState.phase !== "pending" &&
    saveState.phase !== "paused_auth" &&
    conflicts.length === 0 &&
    validationErrors.length === 0
  ) {
    return null;
  }
  return (
    <div className="gp-sync-stack" aria-label="Estado de guardado de Mi grupo">
      {saveState.phase === "pending" && (
        <div className="gp-banner gp-sync-banner" role="status">
          <span>
            Pendiente de enviar ({saveState.pendingCount}{" "}
            {saveState.pendingCount === 1 ? "cambio" : "cambios"}). No cierres esta pestaña.
          </span>
          <div className="gp-sync-actions">
            <button
              type="button"
              className="gp-btn"
              onClick={() => void repo.retryPending?.()}
            >
              Reintentar ahora
            </button>
          </div>
        </div>
      )}
      {saveState.phase === "paused_auth" && (
        <div className="gp-banner gp-sync-banner" role="alert">
          <span>Tu sesión venció. Inicia sesión para enviar los cambios pendientes.</span>
          <div className="gp-sync-actions">
            <button
              type="button"
              className="gp-btn"
              onClick={() => void repo.resumeAfterAuth?.()}
            >
              Reintentar
            </button>
          </div>
        </div>
      )}
      {conflicts.map((c) => (
        <div key={c.entityKey} className="gp-banner gp-sync-banner" role="alert">
          <span>
            Este dato cambió en otro dispositivo. Valor del servidor:{" "}
            <strong>{typeof c.serverValue === "string" ? c.serverValue : JSON.stringify(c.serverValue)}</strong> · Tuyo:{" "}
            <strong>{typeof c.localValue === "string" ? c.localValue : JSON.stringify(c.localValue)}</strong>.
          </span>
          <div className="gp-sync-actions">
            <button
              type="button"
              className="gp-btn"
              onClick={() => repo.resolveConflictUseMine?.(c.entityKey)}
            >
              Usar el mío
            </button>
            <button
              type="button"
              className="gp-btn"
              onClick={() => repo.resolveConflictKeepServer?.(c.entityKey)}
            >
              Conservar servidor
            </button>
          </div>
        </div>
      ))}
      {validationErrors.map((v) => (
        <p key={v.entityKey} className="gp-banner" role="alert">
          {v.message}
        </p>
      ))}
    </div>
  );
}

export function SavedPill() {
  const { readOnly } = useGroup();
  const saveState = useGroupSaveState();
  if (readOnly) {
    return <span className="gp-pill is-muted">Solo lectura · ciclo archivado</span>;
  }
  if (saveState.phase === "pending") {
    return (
      <span className="gp-pill is-ochre" role="status">
        Pendiente de enviar
      </span>
    );
  }
  if (saveState.phase === "saving") {
    return <span className="gp-pill is-muted">Guardando…</span>;
  }
  if (
    saveState.phase === "conflict" ||
    saveState.phase === "error" ||
    saveState.phase === "paused_auth"
  ) {
    return (
      <span className="gp-pill is-danger" role="status">
        Sin confirmar
      </span>
    );
  }
  return (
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
