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

/** Una petición sin tocar se puede cambiar por otra sin preguntar: no hay nada escrito que perder. */
export const isUntouchedRequest = (draft: string) =>
  [...LUNA_REQUESTS.map(({ message }) => message), ...Object.values(TOOL_REQUESTS)].includes(draft.trim());
