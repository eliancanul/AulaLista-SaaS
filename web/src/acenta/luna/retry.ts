import type { GroupRepository } from "../grupo";
import { runLunaCommand } from "./lunaEngine";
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
  const next = turns.map((turn): LunaTurn => {
    if (turn.status !== "pending" || (onlyId && turn.id !== onlyId)) return turn;
    if (turn.payload.kind === "import" && turn.payload.scenario === "unreadable") return turn;
    if (!turn.userText) return onlyId ? { ...turn, status: "saved" } : turn;
    const result = runLunaCommand(turn.userText, repo, nextPrinter, { offline: false });
    if (result.nextPrinter) nextPrinter = result.nextPrinter;
    announcements.push(result.turn.assistantText);
    return { ...result.turn, id: turn.id };
  });
  return { turns: next, printer: nextPrinter, announcements };
}
