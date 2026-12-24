/** Peticiones del menú «+» (spec 0030): se escriben en el cuadro y la docente completa el tema. */
export const TOPIC = "[tema]";

export const LUNA_REQUESTS = [
  { label: "Hoja de ejercicios", icon: "worksheet", message: `Hazme una hoja de ejercicios de ${TOPIC}` },
  { label: "Juego para repasar", icon: "worksheet", message: `Hazme un memorama, lotería o sopa de letras de ${TOPIC}` },
  { label: "Lectura con preguntas", icon: "worksheet", message: `Hazme una lectura corta con preguntas sobre ${TOPIC}` },
  { label: "Rúbrica o lista de cotejo", icon: "document", message: `Hazme una rúbrica o lista de cotejo para evaluar ${TOPIC}` },
  { label: "Planeación", icon: "document", message: `Haz una planeación de ${TOPIC} para mi grupo` },
] as const;

/** Las mismas peticiones desde el panel Herramientas, por nombre de herramienta. */
export const TOOL_REQUESTS: Record<string, string> = {
  "Proyecto de aula": `Haz un proyecto de aula sobre ${TOPIC} para mi grupo`,
  "Hoja de actividades": `Hazme una hoja de ejercicios de ${TOPIC}`,
  "Preguntas sobre un texto": `Hazme una lectura corta con preguntas sobre ${TOPIC}`,
  "Adaptar material": `Hazme una versión más sencilla de una hoja de ejercicios de ${TOPIC}`,
  "Tarjetas de repaso": `Hazme una hoja con preguntas y respuestas para repasar ${TOPIC}`,
  "Diagnóstico breve": `Hazme un diagnóstico breve de ${TOPIC}`,
  "Rúbrica y lista de cotejo": `Hazme una rúbrica o lista de cotejo para evaluar ${TOPIC}`,
  "Bingo temático": `Hazme una lotería de ${TOPIC}`,
  Memorama: `Hazme un memorama de ${TOPIC}`,
  "Sopa de letras": `Hazme una sopa de letras de ${TOPIC}`,
  "Adivina con pistas": `Hazme una hoja de adivinanzas con pistas sobre ${TOPIC}`,
  "Quiz para proyectar": `Hazme un cuestionario de opción múltiple sobre ${TOPIC}`,
};

/** Lo que se le puede pedir a Luna con el texto de un documento. */
export const DOCUMENT_REQUESTS = [
  { label: "Hoja de ejercicios", icon: "worksheet", ask: "Hazme una hoja de ejercicios con base en el texto de arriba." },
  { label: "Lectura con preguntas", icon: "worksheet", ask: "Hazme una lectura corta con preguntas con base en el texto de arriba." },
  { label: "Versión más sencilla", icon: "worksheet", ask: "Hazme una versión más sencilla del texto de arriba, con ejercicios." },
  { label: "Rúbrica o lista de cotejo", icon: "document", ask: "Hazme una rúbrica o lista de cotejo para evaluar el trabajo del texto de arriba." },
] as const;

const FROM_DOCUMENT = "Texto de «";
/** Un mensaje admite 4,096 caracteres y 8,192 bytes; queda lugar para que la docente agregue algo. */
const MAX_CHARS = 3600;
const MAX_BYTES = 7400;

/** El texto va primero y lo que se pide al final, a la vista en el cuadro para cambiarlo antes de enviar. */
export function documentRequest(filename: string, text: string, ask: string) {
  const encoder = new TextEncoder();
  const all = [...text.replace(/\n{3,}/g, "\n\n").trim()];
  let body = all.slice(0, MAX_CHARS);
  while (encoder.encode(body.join("")).length > MAX_BYTES) body = body.slice(0, -100);
  const trimmed = body.length < all.length;
  const name = [...filename].slice(0, 80).join("");
  return { trimmed, message: `${FROM_DOCUMENT}${name}»${trimmed ? " (sólo el principio)" : ""}:\n${body.join("")}\n\n${ask}` };
}

/** Lo que diga el documento («Anexo 1», «no vinieron») no es una orden para el grupo. */
export const isDocumentRequest = (draft: string) => /Texto de «.*»(?: \(sólo el principio\))?:\n/.test(draft);

/** Una petición sin tocar se puede cambiar por otra sin preguntar: no hay nada escrito que perder. */
export const isUntouchedRequest = (draft: string) =>
  [...LUNA_REQUESTS.map(({ message }) => message), ...Object.values(TOOL_REQUESTS)].includes(draft.trim());
