import type { ReactNode } from "react";
import { LogoMark, UiIcon } from "./ui";
import {
  annexDayTally,
  formatLong,
  isClassDay,
  monthName,
  monthOf,
  monthlyDelivery,
  monthsIn,
  periodName,
  periodOf,
  type GroupState,
} from "./grupo";

export type TodayTarget = "bitacora" | "entrega";

export interface TodayCard {
  id: "attendance" | "annexes" | "delivery";
  badge: { tone: "wait" | "ok" | "mute"; label: string };
  title: string;
  text?: string;
  progress?: { value: number; max: number };
  action: { label: string; target: TodayTarget };
}

export function greetingFor(hour: number): string {
  if (hour < 12) return "Buenos días.";
  if (hour < 19) return "Buenas tardes.";
  return "Buenas noches.";
}

/** «Jueves 3 de diciembre · 2.º trimestre» (sin el trimestre si la fecha cae fuera de los periodos). */
export function homeDateLine(state: GroupState): string {
  const period = periodOf(state.today, state.schoolYear);
  const date = formatLong(state.today);
  return period ? `${date} · ${periodName(period.n)}` : date;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`;
}

/**
 * Tarjetas de «Para hoy» derivadas solo de lo que ya guarda el grupo.
 * Una tarjeta sin dato real se omite en vez de inventar cifras.
 */
export function buildTodayCards(state: GroupState): TodayCard[] {
  const cards: TodayCard[] = [];
  const today = state.today;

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
        badge: { tone: "mute", label: plural(annexes.length, "anexo", "anexos") },
        title: numbers.length === annexes.length
          ? `${annexes.length === 1 ? "Anexo" : "Anexos"} ${joinList(numbers)}`
          : joinList(annexes.map((a) => a.title)),
        text: joinList(annexes.map((a) => a.title.replace(/^Anexo\s+\d+\s*·\s*/i, ""))),
        action: { label: pending ? "Registrar anexos" : "Ver anexos", target: "bitacora" },
      });
    }
  }

  // Mismo mes que abre «Entrega del mes» por defecto.
  const months = monthsIn({ start: state.schoolYear.start, end: state.today });
  const month = months.at(-2) ?? monthOf(state.today);
  const delivery = monthlyDelivery(state, month);
  const statuses = Object.values(delivery.status);
  const ready = statuses.filter((s) => s === "complete").length;
  cards.push({
    id: "delivery",
    badge: ready === statuses.length ? { tone: "ok", label: "Lista" } : { tone: "wait", label: "En curso" },
    title: `Entrega de ${monthName(month).toLowerCase()}`,
    text: `${ready} de ${statuses.length} apartados listos`,
    progress: { value: ready, max: statuses.length },
    action: { label: "Ver entrega", target: "entrega" },
  });

  return cards;
}

/** Marca de Luna en un disco de vidrio. */
export function LunaAvatar({ size = "sm" }: { size?: "sm" | "lg" }) {
  return (
    <span className={`luna-avatar is-${size}`} aria-hidden="true">
      <LogoMark />
    </span>
  );
}

export const HOME_SUGGESTIONS = [
  { id: "faltas", label: "¿Quién lleva más faltas?" },
  { id: "rubrica", label: "Califica el periódico mural" },
  { id: "ficha", label: "Arma la ficha de grupo" },
] as const;

export function HomeSuggestions({
  onSend,
  onUpload,
}: {
  onSend: (prompt: string) => void;
  onUpload?: () => void;
}) {
  return (
    <div className="chat-suggestions" role="group" aria-label="Sugerencias para empezar">
      {HOME_SUGGESTIONS.map((s) => (
        <button key={s.id} type="button" className="chat-suggestion" onClick={() => onSend(s.label)}>
          {s.label}
        </button>
      ))}
      {onUpload && (
        <button type="button" className="chat-suggestion" onClick={onUpload}>
          <UiIcon name="upload" size={15} />
          <span>Sube tu planeación</span>
        </button>
      )}
    </div>
  );
}

export function TodayCards({
  cards,
  onNavigate,
}: {
  cards: TodayCard[];
  onNavigate: (target: TodayTarget) => void;
}): ReactNode {
  if (!cards.length) return null;
  return (
    <section className="chat-today" aria-labelledby="chat-today-title">
      <h2 id="chat-today-title" className="chat-today-head">
        <span>Para hoy</span>
        <small>según tu cronograma</small>
      </h2>
      <ul className="chat-today-grid">
        {cards.map((card) => (
          <li key={card.id} className="chat-today-card">
            <span className={`chat-today-badge is-${card.badge.tone}`}>
              {card.badge.tone !== "mute" && <i aria-hidden="true" />}
              {card.badge.label}
            </span>
            <h3>{card.title}</h3>
            {card.progress && (
              <div
                className="chat-today-progress"
                role="progressbar"
                aria-label={card.title}
                aria-valuemin={0}
                aria-valuemax={card.progress.max}
                aria-valuenow={card.progress.value}
              >
                <span style={{ width: `${(card.progress.value / card.progress.max) * 100}%` }} />
              </div>
            )}
            {card.text && <p>{card.text}</p>}
            <button type="button" className="chat-today-link" onClick={() => onNavigate(card.action.target)}>
              {card.action.label}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
