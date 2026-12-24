import { addDays, attendanceMarkOf, byList, captureDayAtOrBefore, enrolledOn, formatLong, isClassDay, type GroupState, type Student } from "../grupo";
import { maskStudents } from "./decision";
import { buildNoticeTurn, displayFirstName, normalizeText } from "./lunaEngine";
import type { LunaTurn } from "./types";

const WHO = "(\\[a\\d+\\]|(?:#|el (?:numero )?)\\d{1,2})";
const DID = "(?:falto|vino|no vino|asistio|no asistio|llego(?: tarde)?|llego a tiempo)";
const WHEN = "(?: (?:hoy|ayer))?";
const ONE = new RegExp(`^(?:(?:hoy|ayer) )?(?:${DID} ${WHO}|${WHO} ${DID})${WHEN}$`);
const GROUP = new RegExp(
  `^(?:(?:hoy|ayer) )?(?:quien(?:es)?|cuant[oa]s(?: (?:nin[oa]s|alumn[oa]s))?) (?:falto|faltaron|no vino|no vinieron|llego tarde|llegaron tarde)${WHEN}$`,
);

const names = (students: Student[]) =>
  new Intl.ListFormat("es", { type: "conjunction" }).format(students.map(displayFirstName));

/** La respuesta ya lo dice todo: no necesita tarjeta. */
export const isPlainAnswer = ({ payload }: LunaTurn) =>
  payload.kind === "limits" && !payload.reason && !payload.suggestions.length;

/**
 * «¿Faltó Bruno?», «¿quién faltó hoy?»: se contesta con la lista del grupo, sin IA y sin guardar nada.
 * Sólo si la pregunta entera es ésa; cualquier otra frase sigue su camino.
 */
export function answerAttendance(text: string, state: GroupState): LunaTurn | null {
  const raw = text.normalize("NFC");
  const masked = maskStudents(raw, state.students);
  const said = normalizeText(masked.text)
    .replace(/[¿?¡!.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:oye|hola|luna) )+/, "")
    .replace(/ luna$/, "");
  const one = /[¿?]/.test(raw) ? ONE.exec(said) : null;
  if (!one && !GROUP.test(said)) return null;

  const yesterday = /\bayer\b/.test(said);
  const date = yesterday ? addDays(state.today, -1) : captureDayAtOrBefore(state.today, state.schoolYear) ?? state.today;
  const day = formatLong(date).toLowerCase();
  const reply = (answer: string, reason = "") => buildNoticeTurn(text, answer, reason, [], "bitacora");
  if (!isClassDay(date, state.schoolYear)) return reply(`El ${day} no fue día de clase.`);

  const enrolled = state.students.filter((s) => enrolledOn(s, date)).sort(byList);
  const statusOf = (s: Student) => attendanceMarkOf(state, s.id, date);
  if (one) {
    const ref = (one[1] ?? one[2])!;
    const mark = masked.marks[ref.replace(/[[\]]/g, "").toUpperCase()];
    const asked = enrolled.filter((s) =>
      ref.startsWith("[") ? mark?.candidates.includes(s.id) : s.listNumber === Number(/\d+/.exec(ref)![0]),
    );
    if (!asked.length) return reply("No encontré a ese alumno en la lista de ese día.", "Revisa el nombre o usa su número de lista.");
    const lines = asked.map((s) => {
      // Dos «Ana»: con el nombre solo no se sabría de cuál se habla.
      const name = asked.length > 1 ? `${displayFirstName(s)} (#${s.listNumber})` : displayFirstName(s);
      const status = statusOf(s);
      if (status === "absent") return `${name} faltó el ${day}.`;
      if (status === "late") return `${name} llegó tarde el ${day}.`;
      if (status === "present") return `${name} sí vino el ${day}.`;
      return `Todavía no pasas lista del ${day}, así que no sé si ${name} vino.`;
    });
    return reply(lines.join(" "));
  }

  const absent = enrolled.filter((s) => statusOf(s) === "absent");
  const late = enrolled.filter((s) => statusOf(s) === "late");
  const open = enrolled.some((s) => statusOf(s) === "pending");
  if (!enrolled.length) return reply("Este grupo todavía no tiene alumnos.", "Agrégalos en Alumnos.");
  if (open && !absent.length && !late.length) return reply(`Todavía no pasas lista del ${day}.`);
  const parts = [
    absent.length ? `El ${day} ${absent.length === 1 ? "faltó" : `faltaron ${absent.length}:`} ${names(absent)}.` : `El ${day} no faltó nadie.`,
    late.length ? `${late.length === 1 ? "Llegó" : "Llegaron"} tarde ${names(late)}.` : "",
    open ? "La lista de ese día aún no está completa." : "",
  ];
  if (open && !absent.length) parts[0] = `El ${day} no hay faltas anotadas.`;
  return reply(parts.filter(Boolean).join(" "));
}
