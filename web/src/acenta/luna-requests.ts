/** Peticiones del menú «+» (spec 0030): se escriben en el cuadro y la docente completa el tema. */
export const TOPIC = "[tema]";

export const LUNA_REQUESTS = [
  { label: "Hoja de ejercicios", icon: "worksheet", message: `Hazme una hoja de ejercicios de ${TOPIC}` },
  { label: "Juego para repasar", icon: "worksheet", message: `Hazme un memorama, lotería o sopa de letras de ${TOPIC}` },
  { label: "Lectura con preguntas", icon: "worksheet", message: `Hazme una lectura corta con preguntas sobre ${TOPIC}` },
  { label: "Rúbrica o lista de cotejo", icon: "document", message: `Hazme una rúbrica o lista de cotejo para evaluar ${TOPIC}` },
  { label: "Planeación", icon: "document", message: `Haz una planeación de ${TOPIC} para mi grupo` },
] as const;

/** Una petición sin tocar se puede cambiar por otra sin preguntar: no hay nada escrito que perder. */
export const isUntouchedRequest = (draft: string) => LUNA_REQUESTS.some(({ message }) => message === draft.trim());
