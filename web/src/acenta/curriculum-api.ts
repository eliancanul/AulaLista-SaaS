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

/** Grado de primaria (1 a 6) escrito en «3.º A» o «3.º de primaria». */
export function primaryGrade(grade: string): number | null {
  const found = /secundaria/i.test(grade) ? null : grade.match(/[1-6]/);
  return found ? Number(found[0]) : null;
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
