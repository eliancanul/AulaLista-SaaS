import type { GroupRepository } from "../grupo";
import { runLocalCommand } from "./decision";
import type { runLunaCommand } from "./lunaEngine";
import type { LunaTurn, PrinterPrefs } from "./types";

/** Una corrección tapa la tarjeta anterior, salvo que siga pendiente: esa aún debe enviarse, en su orden. */
export function appendTurn(
  turns: readonly LunaTurn[],
  { turn, replacesKind }: Pick<ReturnType<typeof runLunaCommand>, "turn" | "replacesKind">,
): LunaTurn[] {
  const updated = turns.map((t) =>
    replacesKind && t.payload.kind === replacesKind && t.status !== "pending" ? { ...t, status: "replaced" as const } : t,
  );
  return [...updated, turn];
}

/** Con red y con el grupo ya cargado: antes, la orden correría contra un grupo vacío y se perdería. */
export function canReplay(repo: GroupRepository | null | undefined, online: boolean): repo is GroupRepository {
  return Boolean(repo) && online && repo?.saveState?.().loaded !== false;
}

/** Ejecuta los turnos pendientes de un grupo (o sólo `onlyId`) en su orden; los demás no cambian. */
export function replayPendingTurns(turns: readonly LunaTurn[], repo: GroupRepository, printer: PrinterPrefs, onlyId?: string) {
  const announcements: string[] = [];
  let nextPrinter = printer;
  let next: LunaTurn[] = [];
  for (const turn of turns) {
    const waiting = turn.status === "pending" && (!onlyId || turn.id === onlyId);
    const unreadable = turn.payload.kind === "import" && turn.payload.scenario === "unreadable";
    if (!waiting || unreadable || !turn.userText) {
      next.push(waiting && !unreadable && onlyId ? { ...turn, status: "saved" } : turn);
      continue;
    }
    const result = runLocalCommand(turn.userText, repo, nextPrinter, { offline: false });
    if (result.nextPrinter) nextPrinter = result.nextPrinter;
    announcements.push(result.turn.assistantText);
    next = appendTurn(next, { turn: { ...result.turn, id: turn.id }, replacesKind: result.replacesKind });
  }
  return { turns: next, printer: nextPrinter, announcements };
}
