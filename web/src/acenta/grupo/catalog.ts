import type { Content } from "./model";

/**
 * Catálogo base versionado de contenidos curriculares (spec 0018, decisión 3).
 * Vive en código de producción con claves estables (`c-plantas`, etc.); la
 * docente únicamente agrega contenidos propios (`custom:<uuid>`).
 */
export const BASE_CONTENTS: Content[] = [
  { id: "c-narracion", field: "lenguajes", title: "Narración de sucesos del pasado y del presente", short: "Narración", grade: "4" },
  { id: "c-exposicion", field: "lenguajes", title: "Exposición sobre temas diversos", short: "Exposición", grade: "4" },
  { id: "c-lectura", field: "lenguajes", title: "Lectura de textos narrativos", short: "Lectura", grade: "4" },
  { id: "c-escritura", field: "lenguajes", title: "Escritura de textos expositivos", short: "Escritura", grade: "4" },
  { id: "c-plantas", field: "saberes", title: "Estructura y funcionamiento de las plantas", short: "Plantas", grade: "4" },
  { id: "c-suma", field: "saberes", title: "Suma y resta de números naturales", short: "Suma y resta", grade: "4" },
  { id: "c-multiplicacion", field: "saberes", title: "Multiplicación con números naturales", short: "Multiplicación", grade: "4" },
  { id: "c-medicion", field: "saberes", title: "Medición de longitudes", short: "Medición", grade: "4" },
  { id: "c-agua", field: "saberes", title: "Ciclo del agua", short: "Ciclo del agua", grade: "4" },
  { id: "c-mapas", field: "etica", title: "Representación de la comunidad en mapas", short: "Mapas", grade: "4" },
  { id: "c-diversidad", field: "etica", title: "Diversidad cultural de México", short: "Diversidad", grade: "4" },
  { id: "c-convivencia", field: "humano", title: "Convivencia y acuerdos en el aula", short: "Convivencia", grade: "4" },
  { id: "c-salud", field: "humano", title: "Cuidado de la salud", short: "Salud", grade: "4" },
  { id: "c-arte", field: "humano", title: "Expresión artística", short: "Expresión", grade: "4" },
];
