/** Typed API helpers for traceable SEP/NEM curricular profiles and annex revisions. */

import type { AcentaApi } from "./api";
import type { AnnexDocument } from "./annex-api";

export interface PdaItem {
  id: string;
  code: string;
  title: string;
  description: string;
  phase?: string;
  campo_formativo?: string;
}

export interface CurriculumCatalog {
  phases: Array<{ id: string; grades: string[] }>;
  campos_formativos: Array<{ id: string; name: string; subjects: string[] }>;
  ejes_articuladores: string[];
  pdas: PdaItem[];
}

export interface CurricularProfile {
  id: string;
  scope_id: string;
  group_id: string;
  /** UUID de la materia o `__school__` para todo el grupo. */
  subject_id: string;
  grade: string;
  phase: string;
  campo_formativo: string;
  pdas: PdaItem[];
  ejes_articuladores: string[];
  notes: string;
  updated_at: string;
}

export interface AnnexRevisionSummary {
  id: string;
  annex_id: string;
  scope_id: string;
  revision: number;
  title: string;
  subject: string;
  grade: string;
  topic: string;
  instructions: string;
  content: Record<string, unknown>;
  change_summary: string;
  curricular_trace: Record<string, unknown> | null;
  created_at: string;
}

const ORDINALS = ["primer", "segundo", "tercer", "cuarto", "quinto", "sexto"];
const ORDINAL = /([1-6])\s*\.?\s*(?:°|(?:o|ero|ro|er|do|to)(?![a-z0-9]))/g;
const PRIMARY = /\bprim(arias?)?\b/;
const OTHER_LEVEL =
  /\b(\w*secundaria|telesec\w*|sec|preescolar|jardin de (ninos|infantes)|j\.? ?n|kinder\w*|preprimaria|prepa|preparatoria|bachillerato|cbtis|cetis|cobach|conalep|cecyt\w*)\b/;
const fold = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const FILLER = new Set(["grado", "grupo", "unico", "de", "primaria", "turno", "matutino", "vespertino"]);

/**
 * Grado de primaria (1 a 6) escrito en «3.º A» o «tercer grado». Otro nivel o varios
 * grados dan null, nunca uno parecido; «2.º A» en una secundaria tampoco es primaria. Misma regla que `primary_grade` en el servidor.
 */
export function primaryGrade(label: string, school = ""): number | null {
  let words = fold(label).replace(ORDINAL, "$1 ");
  ORDINALS.forEach((ordinal, index) => {
    words = words.replace(new RegExp(`\\b${ordinal}o?\\b`, "g"), String(index + 1));
  });
  // «3A» y «3-A» son «3 A»; queda un grado y, si acaso, la letra del grupo.
  const left = words
    .replace(/\b([1-6])([a-z])\b/g, "$1 $2")
    .split(/[\s.,«»"'-]+/)
    .filter((word) => word && !FILLER.has(word));
  const found = left.join(" ").match(/^([1-6])(?: [a-z])?$/);
  const grade = found ? Number(found[1]) : null;
  return grade && isOtherLevel(grade, fold(label), fold(school)) ? null : grade;
}

function isOtherLevel(grade: number, label: string, school: string): boolean {
  if (PRIMARY.test(label)) return false;
  if (!PRIMARY.test(school)) return OTHER_LEVEL.test(school);
  // «Preescolar y Primaria»: sólo hasta 3.º hay duda. Con «Primaria», «J. N. Rovirosa» y
  // «Niños Héroes» son nombres de persona.
  return grade <= 3 && OTHER_LEVEL.test(school.replace(/\bj\.? ?n\b|\bninos heroes\b/g, ""));
}

/**
 * Con el grado conocido manda su fase: con otra guardada no saldría ningún PDA. Sin él,
 * la elige la docente: proponerle una daría PDA de primaria a otro nivel.
 */
export function phaseFor(grade: number | null, saved?: string): string {
  return grade ? `Fase ${Math.ceil(grade / 2) + 2}` : saved || "";
}

export async function getCurriculumCatalog(api: AcentaApi, grade: number | null): Promise<CurriculumCatalog> {
  return (await api.scopedJson(`curriculum/catalog${grade ? `?grade=${grade}` : ""}`)) as CurriculumCatalog;
}

export async function listCurricularProfiles(api: AcentaApi): Promise<CurricularProfile[]> {
  const res = (await api.scopedJson("curriculum/profiles")) as { items: CurricularProfile[] };
  return res.items;
}

export async function saveCurricularProfile(
  api: AcentaApi,
  schoolId: string,
  subjectId: string,
  payload: {
    grade: string;
    phase: string;
    campo_formativo: string;
    pdas: PdaItem[];
    ejes_articuladores: string[];
    notes: string;
  },
): Promise<CurricularProfile> {
  return (await api.scopedJson(
    `curriculum/profiles/${encodeURIComponent(schoolId)}/${encodeURIComponent(subjectId)}`,
    "PUT",
    payload,
  )) as CurricularProfile;
}

export async function listAnnexRevisions(
  api: AcentaApi,
  annexId: string,
): Promise<{ annex_id: string; current_revision: number; items: AnnexRevisionSummary[] }> {
  return (await api.scopedJson(`annexes/${annexId}/revisions`)) as {
    annex_id: string;
    current_revision: number;
    items: AnnexRevisionSummary[];
  };
}

export async function restoreAnnexRevision(
  api: AcentaApi,
  annexId: string,
  revision: number,
): Promise<AnnexDocument> {
  return (await api.scopedJson(
    `annexes/${annexId}/revisions/${revision}/restore`,
    "POST",
  )) as AnnexDocument;
}
