/**
 * Escuelas de ejemplo SÓLO para pruebas (spec 0018, decisión 26).
 *
 * El código de producción no tiene escuelas por defecto: una cuenta real empieza
 * vacía. Las pruebas unitarias las cargan con `SchoolContextStore.seed()` y los
 * servidores de prueba las sirven por `/schools`, `/groups` y `/workspace-selection`.
 */
import type { SchoolContextStore, SchoolSpace } from "../src/acenta/school-context";

export function exampleSchoolSpaces(): SchoolSpace[] {
  return [
    {
      id: "benito",
      schoolId: "school-benito",
      shortName: "Benito Juárez",
      grade: "4.º A",
      gradeLong: "4.º de primaria",
      shift: "Matutino",
      color: "#964e3b",
      initials: "BJ",
      lastSubjectId: "benito-mat",
      subjects: [
        { id: "benito-mat", name: "Matemáticas" },
        { id: "benito-esp", name: "Español" },
        { id: "benito-cie", name: "Ciencias Naturales" },
        { id: "benito-his", name: "Historia" },
      ],
    },
    {
      id: "hidalgo",
      schoolId: "school-hidalgo",
      shortName: "Miguel Hidalgo",
      grade: "3.º B",
      gradeLong: "3.º de primaria",
      shift: "Vespertino",
      color: "#3d6b59",
      initials: "MH",
      lastSubjectId: "hidalgo-mat",
      subjects: [
        { id: "hidalgo-mat", name: "Matemáticas" },
        { id: "hidalgo-esp", name: "Español" },
        { id: "hidalgo-con", name: "Conocimiento del Medio" },
      ],
    },
  ];
}

export function seedExampleSchools(store: SchoolContextStore): void {
  store.seed(exampleSchoolSpaces());
}

/** Documentos de la API de 0018 para los mismos ejemplos. */
export function exampleSchoolApi() {
  const spaces = exampleSchoolSpaces();
  return {
    schools: {
      items: spaces.map((sc) => ({
        id: sc.schoolId,
        name: sc.shortName,
        shift: sc.shift,
        color: sc.color,
        revision: 1,
        created_at: "2026-12-01T00:00:00+00:00",
      })),
    },
    groups: {
      items: spaces.map((sc) => ({
        id: sc.id,
        school_id: sc.schoolId,
        grade: sc.grade,
        name: "",
        revision: 1,
        created_at: "2026-12-01T00:00:00+00:00",
        subjects: sc.subjects.map((sub, position) => ({
          id: sub.id,
          name: sub.name,
          active_topic: "",
          position,
          revision: 1,
        })),
      })),
    },
    selection: {
      group_id: spaces[0].id,
      subject_id: spaces[0].subjects[0].id,
      agent_mode: "orchestrator",
      revision: 1,
    },
  };
}

/** Respuesta de un servidor de prueba para las rutas de escuelas; `null` si no aplica. */
export function exampleSchoolRoute(path: string, method: string, body: unknown): { status: number; body: unknown } | null {
  const api = exampleSchoolApi();
  if (method === "GET" && path === "schools") return { status: 200, body: api.schools };
  if (method === "GET" && path === "groups") return { status: 200, body: api.groups };
  if (path === "workspace-selection") {
    return { status: 200, body: method === "PUT" ? { ...api.selection, ...(body as object) } : api.selection };
  }
  return null;
}
