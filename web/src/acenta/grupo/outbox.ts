import type { PendingGroupOperation } from "./store";

/** Repositorio abierto del que se rescata lo que falta por enviar. */
interface OutboxSource {
  owner: string;
  groupId: string;
  takeUnsent: () => PendingGroupOperation[];
}

/**
 * Lo que faltaba por enviar cuando la sesión venció (spec 0018, decisión 29). Vive sólo en la memoria de
 * esta pestaña: se reenvía si vuelve a entrar la misma cuenta y se descarta si entra otra o si se cierra sesión.
 */
class GroupOutbox {
  private source: OutboxSource | null = null;
  private owner: string | null = null;
  private held = new Map<string, PendingGroupOperation[]>();

  static ownerOf(session: { actorId: string; scopeId: string }): string {
    return `${session.actorId}|${session.scopeId}`;
  }

  watch(source: OutboxSource | null): void {
    this.source = source;
  }

  /** Al vencer la sesión, antes de desmontar nada. Devuelve si hay algo que conservar. */
  capture(): boolean {
    const source = this.source;
    this.source = null;
    if (source) {
      const unsent = source.takeUnsent();
      if (this.owner !== source.owner) this.held.clear();
      this.owner = source.owner;
      if (unsent.length) this.held.set(source.groupId, [...(this.held.get(source.groupId) ?? []), ...unsent]);
    }
    return this.held.size > 0;
  }

  /** Entró una cuenta. Devuelve si hubo que descartar lo de otra. */
  admit(owner: string): boolean {
    const foreign = this.held.size > 0 && this.owner !== owner;
    if (foreign) this.discard();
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

  /** No se pudo enviar todavía: se guarda para el siguiente intento. */
  putBack(owner: string, groupId: string, operations: PendingGroupOperation[]): void {
    if (this.owner === owner && operations.length) this.held.set(groupId, operations);
  }

  discard(): void {
    this.source = null;
    this.owner = null;
    this.held.clear();
  }
}

export const ownerOf = GroupOutbox.ownerOf;
export const groupOutbox = new GroupOutbox();
