import type { PendingGroupOperation } from "./store";

/** Repositorio abierto del que se rescata lo que falta por enviar. */
interface OutboxSource {
  owner: string;
  groupId: string;
  takeUnsent: () => PendingGroupOperation[];
  /** El servidor no aceptó algo que la docente aún no corrige. */
  hasRejected: () => boolean;
}

/** «unsent»: sigue guardado y sale al abrir ese grupo. «rejected»: el servidor no lo aceptó; se quita al leerlo. */
export type OutboxNotice = "unsent" | "rejected";

/**
 * Lo que faltaba por enviar cuando se cerró el espacio de trabajo: venció la sesión o se está comprobando
 * (spec 0018, decisión 29). Vive sólo en la memoria de esta pestaña: se reenvía si sigue la misma cuenta y
 * se descarta si entra otra o si se cierra sesión.
 */
class GroupOutbox {
  private sources = new Map<string, OutboxSource>();
  private owner: string | null = null;
  private held = new Map<string, PendingGroupOperation[]>();
  private noticed: ReadonlyMap<string, OutboxNotice> = new Map();
  private listeners = new Set<() => void>();

  static ownerOf(session: { actorId: string; scopeId: string }): string {
    return `${session.actorId}|${session.scopeId}`;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  notices = (): ReadonlyMap<string, OutboxNotice> => this.noticed;

  report(groupId: string, notice: OutboxNotice | null): void {
    if ((this.noticed.get(groupId) ?? null) === notice) return;
    const next = new Map(this.noticed);
    if (notice) next.set(groupId, notice);
    else next.delete(groupId);
    this.noticed = next;
    for (const listener of this.listeners) listener();
  }

  /** La docente leyó que algo se rechazó; si además falta enviar algo de ese grupo, queda dicho. */
  dismiss(groupId: string): void {
    this.report(groupId, this.held.has(groupId) ? "unsent" : null);
  }

  watch(source: OutboxSource): void {
    this.sources.set(source.groupId, source);
  }

  /** La docente eligió dejarlo sin guardar. */
  forget(groupId: string): void {
    this.sources.delete(groupId);
  }

  /** Antes de cerrar repositorios, uno o todos: guarda lo que falta. Devuelve si hay algo que conservar. */
  capture(groupId?: string): boolean {
    for (const source of [...this.sources.values()]) {
      if (groupId !== undefined && source.groupId !== groupId) continue;
      this.sources.delete(source.groupId);
      const unsent = source.takeUnsent();
      if (this.owner !== source.owner) this.held.clear();
      this.owner = source.owner;
      // La copia nueva de una misma operación reemplaza a la anterior; las demás se suman en orden.
      const merged = new Map([...(this.held.get(source.groupId) ?? []), ...unsent].map((op) => [op.operationId, op]));
      if (merged.size) this.held.set(source.groupId, [...merged.values()]);
      if (source.hasRejected()) this.report(source.groupId, "rejected");
    }
    return this.isHolding();
  }

  isHolding(): boolean {
    return this.held.size > 0;
  }

  /** Entró una cuenta. Devuelve si hubo que descartar lo de otra. */
  admit(owner: string): boolean {
    if (this.owner === null || this.owner === owner) return false;
    const foreign = this.isHolding();
    this.discard();
    return foreign;
  }

  groups(owner: string): string[] {
    return this.owner === owner ? [...this.held.keys()] : [];
  }

  take(owner: string, groupId: string): PendingGroupOperation[] {
    if (this.owner !== owner) return [];
    const operations = this.held.get(groupId) ?? [];
    this.held.delete(groupId);
    return operations;
  }

  discard(): void {
    this.sources.clear();
    this.owner = null;
    this.held.clear();
    for (const groupId of [...this.noticed.keys()]) this.report(groupId, null);
  }
}

export const ownerOf = GroupOutbox.ownerOf;
export const groupOutbox = new GroupOutbox();
