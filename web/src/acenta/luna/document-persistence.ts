import type { GroupRepository } from "../grupo";
import { rezagoPeriodKey } from "./documents";
import type { FichaCardPayload, FichaMomentId, RezagoCardPayload } from "./types";

export const DOCUMENT_DEBOUNCE_MS = 800;

export interface FichaFieldChange {
  moment: FichaMomentId;
  field: string;
  value: unknown;
  immediate: boolean;
}

export interface RezagoFieldChange {
  periodKey: string;
  field: string;
  value: unknown;
  immediate: boolean;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Calcula los campos manuales modificados de Ficha de grupo para persistir con `ficha.set`. */
export function diffFichaChanges(
  prev: FichaCardPayload,
  next: FichaCardPayload,
): FichaFieldChange[] {
  if (prev.moment !== next.moment) return [];
  const moment = next.moment;
  const changes: FichaFieldChange[] = [];

  if (prev.includeUsaerbap !== next.includeUsaerbap) {
    changes.push({ moment, field: "includeUsaerbap", value: next.includeUsaerbap, immediate: true });
  }
  if (!sameJson(prev.sisatProduccion, next.sisatProduccion)) {
    changes.push({ moment, field: "sisatProduccion", value: next.sisatProduccion, immediate: false });
  }
  if (!sameJson(prev.sisatCalculo, next.sisatCalculo)) {
    changes.push({ moment, field: "sisatCalculo", value: next.sisatCalculo, immediate: false });
  }
  if (!sameJson(prev.expresionOral, next.expresionOral)) {
    changes.push({ moment, field: "expresionOral", value: next.expresionOral, immediate: false });
  }
  const prevWriting = prev.writingManual?.[moment];
  const nextWriting = next.writingManual?.[moment];
  if (nextWriting && !sameJson(prevWriting, nextWriting)) {
    changes.push({ moment, field: "writingManual", value: nextWriting, immediate: false });
  }
  if (!sameJson(prev.gradesByField, next.gradesByField)) {
    changes.push({ moment, field: "gradesByField", value: next.gradesByField, immediate: false });
  }
  if (prev.strengths !== next.strengths) {
    changes.push({ moment, field: "strengths", value: next.strengths, immediate: false });
  }
  if (prev.opportunities !== next.opportunities) {
    changes.push({ moment, field: "opportunities", value: next.opportunities, immediate: false });
  }
  if (!sameJson(prev.actions, next.actions)) {
    changes.push({ moment, field: "actions", value: next.actions, immediate: false });
  }
  if (!sameJson(prev.riskSupportNotes, next.riskSupportNotes)) {
    changes.push({ moment, field: "riskSupportNotes", value: next.riskSupportNotes, immediate: false });
  }
  return changes;
}

/** Calcula los campos manuales modificados del Informe de rezago para persistir con `rezago.set`. */
export function diffRezagoChanges(
  prev: RezagoCardPayload,
  next: RezagoCardPayload,
): RezagoFieldChange[] {
  const periodKey = rezagoPeriodKey(next.periodLabel);
  const changes: RezagoFieldChange[] = [];

  if (prev.includeUsaerbap !== next.includeUsaerbap) {
    changes.push({ periodKey, field: "includeUsaerbap", value: next.includeUsaerbap, immediate: true });
  }
  const fields = ["calculoMental", "socioemocional", "factoresFamiliares", "intervencion"] as const;
  for (const field of fields) {
    if (prev.manualFields[field] !== next.manualFields[field]) {
      changes.push({ periodKey, field, value: next.manualFields[field], immediate: false });
    }
  }
  return changes;
}

/**
 * Acumula escrituras de campos de texto durante 800 ms y las envía al salir
 * del campo o al desmontar (spec 0018, decisión 25).
 */
export class DocumentFieldDebouncer {
  private pending = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; repo?: GroupRepository; commit: () => void }
  >();
  private readonly delayMs: number;

  constructor(delayMs: number = DOCUMENT_DEBOUNCE_MS) {
    this.delayMs = delayMs;
  }

  schedule(key: string, immediate: boolean, commit: () => void, repo?: GroupRepository): void {
    const existing = this.pending.get(key);
    if (existing) {
      clearTimeout(existing.timer);
      this.pending.delete(key);
    }
    if (immediate) {
      commit();
      return;
    }
    const timer = setTimeout(() => {
      this.pending.delete(key);
      commit();
    }, this.delayMs);
    this.pending.set(key, { timer, repo, commit });
  }

  flushAll(): void {
    const entries = Array.from(this.pending.values());
    this.pending.clear();
    for (const entry of entries) {
      clearTimeout(entry.timer);
    }
    const byRepo = new Map<GroupRepository | null, (() => void)[]>();
    for (const entry of entries) {
      const bucketKey = entry.repo ?? null;
      const list = byRepo.get(bucketKey);
      if (list) list.push(entry.commit);
      else byRepo.set(bucketKey, [entry.commit]);
    }
    for (const [repo, commits] of byRepo.entries()) {
      if (repo?.runBatch && commits.length > 1) {
        repo.runBatch(() => {
          for (const commit of commits) commit();
        });
      } else {
        for (const commit of commits) commit();
      }
    }
  }

  persistFichaDiff(repo: GroupRepository, prev: FichaCardPayload, next: FichaCardPayload): void {
    if (!repo.setFichaField) return;
    if (prev.moment !== next.moment) {
      this.flushAll();
      return;
    }
    for (const change of diffFichaChanges(prev, next)) {
      const key = `ficha:${change.moment}:${change.field}`;
      this.schedule(
        key,
        change.immediate,
        () => {
          repo.setFichaField?.(change.moment, change.field, change.value);
        },
        repo,
      );
    }
  }

  persistRezagoDiff(repo: GroupRepository, prev: RezagoCardPayload, next: RezagoCardPayload): void {
    if (!repo.setRezagoField) return;
    for (const change of diffRezagoChanges(prev, next)) {
      const key = `rezago:${change.periodKey}:${change.field}`;
      this.schedule(
        key,
        change.immediate,
        () => {
          repo.setRezagoField?.(change.periodKey, change.field, change.value);
        },
        repo,
      );
    }
  }
}
