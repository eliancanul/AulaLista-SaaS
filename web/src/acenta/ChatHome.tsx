import { LogoMark } from "./ui";
import {
  annexDayTally,
  defaultDeliveryMonth,
  isClassDay,
  monthName,
  monthlyDelivery,
  type GroupState,
} from "./grupo";

export type TodayTarget = "alumnos" | "bitacora" | "entrega";

export interface TodayCard {
  id: "students" | "attendance" | "annexes" | "delivery";
  badge: { tone: "wait" | "ok"; label: string };
  title: string;
  text?: string;
  action: { label: string; target: TodayTarget };
}

export function greetingFor(hour: number): string {
  if (hour < 12) return "Buenos días.";
  if (hour < 19) return "Buenas tardes.";
  return "Buenas noches.";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`;
}

/**
 * Pasos de «Lo que sigue» derivados solo de lo que ya guarda el grupo.
 * Una tarjeta sin dato real se omite en vez de inventar cifras.
 */
export function buildTodayCards(state: GroupState): TodayCard[] {
  const cards: TodayCard[] = [];
  const today = state.today;

  // Sin alumnos no hay lista que pasar ni entrega que revisar.
  if (!state.students.length) {
    return [{
      id: "students",
      badge: { tone: "wait", label: "Pendiente" },
      title: "Agrega a tus alumnos",
      text: "Pega tu lista y quedan todos de una vez.",
      action: { label: "Agregar alumnos", target: "alumnos" },
    }];
  }

  if (isClassDay(today, state.schoolYear)) {
    // Con la lista cerrada, quien no tiene fila asistió; abierta, solo hay lo anotado hasta ahora.
    const rows = state.attendance.filter((r) => r.date === today);
    const lates = rows.filter((r) => r.status === "late").length;
    const absences = rows.filter((r) => r.status === "absent" || (!r.status && r.present === false)).length;
    const parts = [
      absences ? plural(absences, "falta", "faltas") : "",
      lates ? plural(lates, "retardo", "retardos") : "",
    ].filter(Boolean);
    if (state.attendanceTaken.includes(today)) {
      cards.push({
        id: "attendance",
        badge: { tone: "ok", label: "Registrada" },
        title: "Lista",
        text: parts.length
          ? `${joinList(parts)} en la lista de hoy. El resto asistió.`
          : "Sin faltas ni retardos en la lista de hoy.",
        action: { label: "Revisar lista", target: "bitacora" },
      });
    } else {
      cards.push({
        id: "attendance",
        badge: { tone: "wait", label: "Pendiente" },
        title: "Pasar lista",
        text: parts.length
          ? `Aún no registras la asistencia de hoy. Llevas anotadas ${joinList(parts)}.`
          : "Aún no registras la asistencia de hoy.",
        action: { label: "Pasar lista", target: "bitacora" },
      });
    }

    const annexes = state.annexes.filter((a) => a.date === today);
    if (annexes.length) {
      const numbers = annexes.map((a) => /^Anexo\s+(\d+)/i.exec(a.title)?.[1]).filter((n): n is string => Boolean(n));
      const pending = annexes.reduce(
        (n, a) => n + annexDayTally(a, state.students, state.annexMarks, state.attendance).pending,
        0,
      );
      cards.push({
        id: "annexes",
        badge: { tone: pending ? "wait" : "ok", label: plural(annexes.length, "anexo", "anexos") },
        title: numbers.length === annexes.length
          ? `${annexes.length === 1 ? "Anexo" : "Anexos"} ${joinList(numbers)}`
          : joinList(annexes.map((a) => a.title)),
        text: joinList(annexes.map((a) => a.title.replace(/^Anexo\s+\d+\s*·\s*/i, ""))),
        action: { label: pending ? "Registrar anexos" : "Ver anexos", target: "bitacora" },
      });
    }
  }

  const month = defaultDeliveryMonth(state);
  const delivery = monthlyDelivery(state, month);
  const statuses = Object.values(delivery.status);
  const ready = statuses.filter((s) => s === "complete").length;
  cards.push({
    id: "delivery",
    badge: ready === statuses.length ? { tone: "ok", label: "Lista" } : { tone: "wait", label: "En curso" },
    title: `Entrega de ${monthName(month).toLowerCase()}`,
    text: `${ready} de ${statuses.length} apartados listos`,
    action: { label: "Ver entrega", target: "entrega" },
  });

  return cards;
}

/** Marca de Luna en un disco de vidrio. */
export function LunaAvatar() {
  return (
    <span className="luna-avatar" aria-hidden="true">
      <LogoMark />
    </span>
  );
}

/** Lo pendiente de hoy y la entrega en curso; lo ya terminado no se lista. */
export function NextSteps({
  cards,
  onNavigate,
}: {
  cards: TodayCard[];
  onNavigate: (target: TodayTarget) => void;
}) {
  const pending = cards.filter((card) => card.badge.tone !== "ok");
  if (!pending.length) return null;
  return (
    <section className="chat-next" aria-labelledby="chat-next-title">
      <h2 id="chat-next-title">Lo que sigue</h2>
      <ul>
        {pending.map((card) => (
          <li key={card.id}>
            <div>
              <h3>{card.title}</h3>
              {card.text && <p>{card.text}</p>}
            </div>
            <button type="button" className="chat-next-link" onClick={() => onNavigate(card.action.target)}>
              {card.action.label}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
