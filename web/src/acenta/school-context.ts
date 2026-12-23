/**
 * Escuelas, grupos y materias de la cuenta sobre la API de la spec 0018 (se purga al cerrar sesión).
 *
 * Cada `SchoolSpace` es un grupo persistido con su escuela: `id` es el UUID del grupo,
 * `schoolId` el de la escuela y cada materia lleva su UUID. Una cuenta sin datos
 * empieza vacía: no hay escuelas por defecto. Los ejemplos sólo existen en las
 * pruebas (`web/tests/school-fixtures.ts`), que los cargan con `seed()`.
 */

import type { AcentaApi } from "./api";
import { primaryGrade } from "./curriculum-api";

export interface SubjectSpace {
  id: string;
  name: string;
  activeTopic?: string;
}

export interface SchoolSpace {
  id: string;
  schoolId: string;
  shortName: string;
  grade: string;
  gradeLong: string;
  shift: string;
  color: string;
  initials: string;
  lastSubjectId: string;
  subjects: SubjectSpace[];
}

export type AgentMode = "orchestrator" | "subject";

export interface SchoolContextSnapshot {
  schools: SchoolSpace[];
  activeSchoolId: string;
  activeSubjectId: string;
  activeAgentMode: AgentMode;
  hasScheduledPrint: boolean;
  syncStatus: "idle" | "loading" | "synced" | "saving" | "error";
}

interface SchoolDoc {
  id: string;
  name: string;
  shift: string;
  color: string;
}

interface GroupDoc {
  id: string;
  school_id: string;
  grade: string;
  name: string;
  subjects: { id: string; name: string; active_topic: string }[];
}

interface SelectionDoc {
  group_id: string | null;
  subject_id: string | null;
  agent_mode: AgentMode;
}

/** Marcador neutro de la cuenta vacía: no es una escuela ni se persiste. */
const NO_SPACE: SchoolSpace = Object.freeze({
  id: "",
  schoolId: "",
  shortName: "Sin escuela",
  grade: "Sin grupo",
  gradeLong: "",
  shift: "",
  color: "#8b8378",
  initials: "",
  lastSubjectId: "",
  subjects: [],
}) as SchoolSpace;
const NO_SUBJECT: SubjectSpace = Object.freeze({ id: "", name: "Sin materia" });

export function deriveInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return (words[0] ?? "").slice(0, 2).toUpperCase();
}

export function expandGradeLong(grade: string, school: string): string {
  const primary = primaryGrade(grade, school);
  return primary ? `${primary}.º de primaria` : grade.trim();
}

function freshSnapshot(): SchoolContextSnapshot {
  return {
    schools: [],
    activeSchoolId: "",
    activeSubjectId: "",
    activeAgentMode: "orchestrator",
    hasScheduledPrint: false,
    syncStatus: "idle",
  };
}

function toSpace(group: GroupDoc, school: SchoolDoc): SchoolSpace {
  const subjects = group.subjects.map((sub) =>
    sub.active_topic
      ? { id: sub.id, name: sub.name, activeTopic: sub.active_topic }
      : { id: sub.id, name: sub.name },
  );
  const grade = group.name ? `${group.grade} ${group.name}` : group.grade;
  return {
    id: group.id,
    schoolId: school.id,
    shortName: school.name,
    grade,
    gradeLong: expandGradeLong(group.grade, school.name),
    shift: school.shift,
    color: school.color,
    initials: deriveInitials(school.name),
    lastSubjectId: subjects[0]?.id ?? "",
    subjects,
  };
}

/** `isCurrent` deja de ser cierto cuando la docente elige otro grupo o vuelve al actual. */
export type SwitchGuard = (proceed: () => void, isCurrent: () => boolean) => boolean;

export class SchoolContextStore {
  private state: SchoolContextSnapshot = freshSnapshot();
  private listeners = new Set<() => void>();
  private closed = false;
  private persistEnabled = false;
  private loaded = false;
  private pending = 0;
  private switchRequest = 0;
  private switchGuard: SwitchGuard | null = null;
  private readonly api?: AcentaApi;

  constructor(api?: AcentaApi) {
    this.api = api;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = (): SchoolContextSnapshot => this.state;

  private emit(next: SchoolContextSnapshot) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  /** Envía una escritura sólo después de `load()`; antes todo vive en memoria. */
  private send(
    path: string,
    method: "POST" | "PUT" | "DELETE",
    body: unknown,
    key?: string,
  ): Promise<unknown> | null {
    if (this.closed || !this.api || !this.persistEnabled) return null;
    this.pending += 1;
    this.emit({ ...this.state, syncStatus: "saving" });
    const done = (status: SchoolContextSnapshot["syncStatus"]) => {
      this.pending -= 1;
      if (this.closed) return;
      if (status === "error" || this.pending === 0) this.emit({ ...this.state, syncStatus: status });
    };
    return this.api.scopedJson(path, method, body, 15000, key).then(
      (value) => {
        done("synced");
        return value;
      },
      (error: unknown) => {
        done("error");
        throw error;
      },
    );
  }

  private persistSelection() {
    const school = this.state.schools.find((sc) => sc.id === this.state.activeSchoolId);
    void this.send("workspace-selection", "PUT", {
      group_id: school?.id ?? null,
      subject_id: school?.subjects.some((sub) => sub.id === this.state.activeSubjectId)
        ? this.state.activeSubjectId
        : null,
      agent_mode: this.state.activeAgentMode,
    })?.catch(() => undefined);
  }

  /** Carga de pruebas o de demostración; nunca la llama el código de producción. */
  seed(schools: SchoolSpace[]): void {
    if (this.closed) return;
    const first = schools[0];
    this.emit({
      ...this.state,
      schools: schools.map((sc) => ({ ...sc, subjects: [...sc.subjects] })),
      activeSchoolId: first?.id ?? "",
      activeSubjectId: first?.subjects[0]?.id ?? "",
    });
  }

  async load(): Promise<boolean> {
    if (this.closed || !this.api) return false;
    this.persistEnabled = true;
    this.emit({ ...this.state, syncStatus: "loading" });
    try {
      const [schoolsDoc, groupsDoc, selection] = (await Promise.all([
        this.api.scopedJson("schools"),
        this.api.scopedJson("groups"),
        this.api.scopedJson("workspace-selection"),
      ])) as [{ items: SchoolDoc[] }, { items: GroupDoc[] }, SelectionDoc];
      if (this.closed) return false;
      const bySchool = new Map(schoolsDoc.items.map((sc) => [sc.id, sc]));
      const schools = groupsDoc.items.flatMap((group) => {
        const school = bySchool.get(group.school_id);
        return school ? [toSpace(group, school)] : [];
      });
      const active = schools.find((sc) => sc.id === selection.group_id) ?? schools[0];
      const subject =
        active?.subjects.find((sub) => sub.id === selection.subject_id) ?? active?.subjects[0];
      if (active && subject) active.lastSubjectId = subject.id;
      this.loaded = true;
      this.emit({
        ...this.state,
        schools,
        activeSchoolId: active?.id ?? "",
        activeSubjectId: subject?.id ?? "",
        activeAgentMode: "orchestrator",
        syncStatus: "synced",
      });
      return true;
    } catch {
      if (!this.closed) this.emit({ ...this.state, syncStatus: "error" });
      return false;
    }
  }

  /** Falso mientras no se sepa si la cuenta tiene grupos: aún no carga o falló la carga. */
  groupsKnown(): boolean {
    return this.loaded || !this.api || this.hasGroups();
  }

  hasGroups(): boolean {
    return this.state.schools.length > 0;
  }

  getActiveSchool(): SchoolSpace {
    return this.state.schools.find((sc) => sc.id === this.state.activeSchoolId) ?? this.state.schools[0] ?? NO_SPACE;
  }

  getActiveSubject(): SubjectSpace {
    const school = this.getActiveSchool();
    return school.subjects.find((sub) => sub.id === this.state.activeSubjectId) ?? school.subjects[0] ?? NO_SUBJECT;
  }

  /** Clave canónica de 0020; vacía mientras la cuenta no tenga grupos. */
  getActiveChannelKey(): string {
    const school = this.getActiveSchool();
    if (!school.id) return "";
    const subject = this.getActiveSubject();
    if (this.state.activeAgentMode === "orchestrator" || !subject.id) {
      return `orchestrator:${school.id}`;
    }
    return `subject:${school.id}:${subject.id}`;
  }

  private targetSubject(school: SchoolSpace): string {
    return school.subjects.some((sub) => sub.id === school.lastSubjectId)
      ? school.lastSubjectId
      : (school.subjects[0]?.id ?? "");
  }

  /** Quien tiene cambios sin guardar decide si el cambio de grupo procede; si no, lo retoma con `proceed`. */
  setSwitchGuard(guard: SwitchGuard | null) {
    this.switchGuard = guard;
  }

  switchSchool(schoolId: string): boolean {
    if (this.closed) return false;
    // Elegir otro grupo, o volver al actual, deja sin efecto un cambio que seguía en espera.
    const request = ++this.switchRequest;
    const leaving = this.state.activeSchoolId !== "" && this.state.activeSchoolId !== schoolId;
    const isCurrent = () => !this.closed && request === this.switchRequest;
    const proceed = () => {
      if (isCurrent()) this.applySwitch(schoolId);
    };
    if (leaving && this.switchGuard && !this.switchGuard(proceed, isCurrent)) return false;
    return this.applySwitch(schoolId);
  }

  /** El grupo nuevo queda en la lista y se activa sólo si el actual no tiene cambios sin guardar. */
  private activateCreated(created: SchoolSpace) {
    this.emit({
      ...this.state,
      schools: [...this.state.schools, created],
      activeAgentMode: "orchestrator",
    });
    this.switchSchool(created.id);
  }

  private applySwitch(schoolId: string): boolean {
    if (this.closed) return false;
    const school = this.state.schools.find((sc) => sc.id === schoolId);
    if (!school) return false;
    this.emit({
      ...this.state,
      activeSchoolId: school.id,
      activeSubjectId: this.targetSubject(school),
    });
    this.persistSelection();
    return true;
  }

  selectOrchestrator(schoolId: string): boolean {
    if (this.closed) return false;
    const school = this.state.schools.find((sc) => sc.id === schoolId);
    if (!school) return false;
    this.emit({
      ...this.state,
      activeSchoolId: school.id,
      activeSubjectId: this.targetSubject(school),
      activeAgentMode: "orchestrator",
    });
    this.persistSelection();
    return true;
  }

  selectSubject(schoolId: string, subjectId: string): boolean {
    if (this.closed) return false;
    const school = this.state.schools.find((sc) => sc.id === schoolId);
    if (!school || !school.subjects.some((sub) => sub.id === subjectId)) {
      return false;
    }
    const schools = this.state.schools.map((sc) =>
      sc.id === schoolId ? { ...sc, lastSubjectId: subjectId } : sc,
    );
    this.emit({
      ...this.state,
      schools,
      activeSchoolId: schoolId,
      activeSubjectId: subjectId,
      activeAgentMode: "subject",
    });
    this.persistSelection();
    return true;
  }

  private patchSpace(id: string, patch: (sc: SchoolSpace) => SchoolSpace) {
    this.emit({
      ...this.state,
      schools: this.state.schools.map((sc) => (sc.id === id ? patch(sc) : sc)),
    });
  }

  addSubject(schoolId: string, rawName: string): SubjectSpace | null {
    if (this.closed) return null;
    const name = rawName.trim().slice(0, 60);
    if (!name) return null;
    const school = this.state.schools.find((sc) => sc.id === schoolId);
    if (!school) return null;
    const existing = school.subjects.find(
      (sub) => sub.name.toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      this.selectSubject(schoolId, existing.id);
      return existing;
    }
    // El UUID del cliente es el Idempotency-Key y el ID que guarda el servidor.
    const created: SubjectSpace = { id: crypto.randomUUID(), name };
    this.patchSpace(schoolId, (sc) => ({
      ...sc,
      lastSubjectId: created.id,
      subjects: [...sc.subjects, created],
    }));
    this.emit({
      ...this.state,
      activeSchoolId: schoolId,
      activeSubjectId: created.id,
      activeAgentMode: "subject",
    });
    const saved = this.send(`groups/${schoolId}/subjects`, "POST", { name }, created.id);
    if (saved) {
      void saved.then(
        () => this.persistSelection(),
        () => {
          if (this.closed) return;
          this.patchSpace(schoolId, (sc) => ({
            ...sc,
            subjects: sc.subjects.filter((sub) => sub.id !== created.id),
            lastSubjectId: sc.subjects.find((sub) => sub.id !== created.id)?.id ?? "",
          }));
          if (this.state.activeSubjectId === created.id) {
            this.emit({ ...this.state, activeSubjectId: this.targetSubject(this.getActiveSchool()), activeAgentMode: "orchestrator" });
          }
        },
      );
    }
    return created;
  }

  /**
   * Alta de escuela y grupo desde «Escuelas y grupos». Las materias iniciales son
   * las que ya ofrecía este formulario; la docente puede renombrarlas o quitarlas.
   */
  addSchool(input: {
    shortName: string;
    grade: string;
    groupName?: string;
    shift?: string;
    startOn?: string;
    endOn?: string;
    subjects?: string[];
  }): SchoolSpace | null {
    if (this.closed) return null;
    const shortName = input.shortName.trim().slice(0, 120);
    const grade = input.grade.trim().slice(0, 40);
    const groupName = input.groupName?.trim().slice(0, 40) ?? "";
    const shift = input.shift?.trim().slice(0, 40) || "Matutino";
    if (!shortName || !grade) return null;
    if (input.startOn && input.endOn && input.startOn > input.endOn) return null;
    const subjectNames = input.subjects ?? ["Matemáticas", "Español"];
    const schoolId = crypto.randomUUID();
    const groupId = crypto.randomUUID();
    const remote = Boolean(this.api && this.persistEnabled);
    const fullGrade = groupName ? `${grade} ${groupName}` : grade;
    const created: SchoolSpace = {
      id: groupId,
      schoolId,
      shortName,
      grade: fullGrade,
      gradeLong: expandGradeLong(grade, shortName),
      shift,
      color: "#964e3b",
      initials: deriveInitials(shortName),
      lastSubjectId: "",
      // Con API, las materias llegan con los UUID que asigna el servidor.
      subjects: remote ? [] : subjectNames.map((name) => ({ id: crypto.randomUUID(), name })),
    };
    created.lastSubjectId = created.subjects[0]?.id ?? "";
    this.emit({
      ...this.state,
      schools: [...this.state.schools, created],
      activeSchoolId: created.id,
      activeSubjectId: created.lastSubjectId,
      activeAgentMode: "orchestrator",
    });
    const savedSchool = this.send("schools", "POST", { name: shortName, shift }, schoolId);
    if (savedSchool) {
      void savedSchool
        .then((school) => {
          this.patchSpace(groupId, (sc) => ({ ...sc, color: (school as SchoolDoc).color }));
          return this.send(
            "groups",
            "POST",
            {
              school_id: schoolId,
              grade,
              ...(groupName ? { name: groupName } : {}),
              subjects: subjectNames,
              ...(input.startOn ? { start_on: input.startOn } : {}),
              ...(input.endOn ? { end_on: input.endOn } : {}),
            },
            groupId,
          );
        })
        .then((group) => {
          if (this.closed || !group) return;
          const doc = group as GroupDoc;
          this.patchSpace(groupId, (sc) => {
            const subjects = doc.subjects.map((sub) => ({ id: sub.id, name: sub.name }));
            return { ...sc, subjects, lastSubjectId: subjects[0]?.id ?? "" };
          });
          if (this.state.activeSchoolId === groupId) {
            this.emit({ ...this.state, activeSubjectId: this.getActiveSchool().lastSubjectId });
            this.persistSelection();
          }
        })
        .catch(() => {
          if (this.closed) return;
          // Sin grupo guardado no se muestra: la docente puede reintentar el alta.
          const schools = this.state.schools.filter((sc) => sc.id !== groupId);
          const fallback = schools[0];
          this.emit({
            ...this.state,
            schools,
            activeSchoolId: this.state.activeSchoolId === groupId ? (fallback?.id ?? "") : this.state.activeSchoolId,
            activeSubjectId: this.state.activeSchoolId === groupId ? (fallback?.lastSubjectId ?? "") : this.state.activeSubjectId,
            syncStatus: "error",
          });
        });
    }
    return created;
  }

  /**
   * Alta confirmada de escuela y grupo con fechas de ciclo escolar (spec 0018, decisión 23).
   * Espera la respuesta del servidor cuando hay API para devolver errores accionables al formulario.
   */
  async createSchoolAndGroup(input: {
    shortName: string;
    grade: string;
    groupName?: string;
    shift?: string;
    startOn: string;
    endOn: string;
    subjects?: string[];
  }): Promise<{ ok: true; group: SchoolSpace } | { ok: false; error: string }> {
    if (this.closed) return { ok: false, error: "La sesión está cerrada." };
    const shortName = input.shortName.trim().slice(0, 120);
    const grade = input.grade.trim().slice(0, 40);
    const groupName = input.groupName?.trim().slice(0, 40) ?? "";
    const shift = input.shift?.trim().slice(0, 40) || "Matutino";
    if (!shortName) return { ok: false, error: "Escribe el nombre de la escuela." };
    if (!grade) return { ok: false, error: "Escribe el grado y grupo." };
    if (!input.startOn || !input.endOn) {
      return { ok: false, error: "Indica el inicio y el fin del ciclo escolar." };
    }
    if (input.startOn > input.endOn) {
      return { ok: false, error: "El inicio del ciclo debe ser anterior o igual al fin." };
    }
    const subjectNames = input.subjects ?? ["Matemáticas", "Español"];
    const schoolId = crypto.randomUUID();
    const groupId = crypto.randomUUID();
    const fullGrade = groupName ? `${grade} ${groupName}` : grade;
    if (!this.api || !this.persistEnabled) {
      const subjects = subjectNames.map((name) => ({ id: crypto.randomUUID(), name }));
      const created: SchoolSpace = {
        id: groupId,
        schoolId,
        shortName,
        grade: fullGrade,
        gradeLong: expandGradeLong(grade, shortName),
        shift,
        color: "#964e3b",
        initials: deriveInitials(shortName),
        lastSubjectId: subjects[0]?.id ?? "",
        subjects,
      };
      this.emit({
        ...this.state,
        schools: [...this.state.schools, created],
        activeSchoolId: created.id,
        activeSubjectId: created.lastSubjectId,
        activeAgentMode: "orchestrator",
      });
      return { ok: true, group: created };
    }
    try {
      const schoolDoc = (await this.send("schools", "POST", { name: shortName, shift }, schoolId)) as SchoolDoc;
      const groupDoc = (await this.send(
        "groups",
        "POST",
        {
          school_id: schoolId,
          grade,
          ...(groupName ? { name: groupName } : {}),
          subjects: subjectNames,
          start_on: input.startOn,
          end_on: input.endOn,
        },
        groupId,
      )) as GroupDoc;
      if (this.closed) return { ok: false, error: "La sesión está cerrada." };
      const created = toSpace(groupDoc, schoolDoc);
      this.activateCreated(created);
      return { ok: true, group: created };
    } catch {
      return { ok: false, error: "No se pudo guardar la escuela y el grupo. Revisa los datos e intenta de nuevo." };
    }
  }

  /**
   * Alta de un grupo adicional dentro de una escuela existente (spec 0018, decisión 23).
   */
  async addGroupToSchool(
    schoolId: string,
    input: {
      grade: string;
      groupName?: string;
      startOn: string;
      endOn: string;
      subjects?: string[];
    },
  ): Promise<{ ok: true; group: SchoolSpace } | { ok: false; error: string }> {
    if (this.closed) return { ok: false, error: "La sesión está cerrada." };
    const existing = this.state.schools.find((sc) => sc.schoolId === schoolId);
    if (!existing) return { ok: false, error: "No se encontró la escuela seleccionada." };
    const grade = input.grade.trim().slice(0, 40);
    const groupName = input.groupName?.trim().slice(0, 40) ?? "";
    if (!grade) return { ok: false, error: "Escribe el grado y grupo." };
    if (!input.startOn || !input.endOn) {
      return { ok: false, error: "Indica el inicio y el fin del ciclo escolar." };
    }
    if (input.startOn > input.endOn) {
      return { ok: false, error: "El inicio del ciclo debe ser anterior o igual al fin." };
    }
    const subjectNames = input.subjects ?? ["Matemáticas", "Español"];
    const groupId = crypto.randomUUID();
    const fullGrade = groupName ? `${grade} ${groupName}` : grade;
    if (!this.api || !this.persistEnabled) {
      const subjects = subjectNames.map((name) => ({ id: crypto.randomUUID(), name }));
      const created: SchoolSpace = {
        id: groupId,
        schoolId,
        shortName: existing.shortName,
        grade: fullGrade,
        gradeLong: expandGradeLong(grade, existing.shortName),
        shift: existing.shift,
        color: existing.color,
        initials: existing.initials,
        lastSubjectId: subjects[0]?.id ?? "",
        subjects,
      };
      this.emit({
        ...this.state,
        schools: [...this.state.schools, created],
        activeSchoolId: created.id,
        activeSubjectId: created.lastSubjectId,
        activeAgentMode: "orchestrator",
      });
      return { ok: true, group: created };
    }
    try {
      const groupDoc = (await this.send(
        "groups",
        "POST",
        {
          school_id: schoolId,
          grade,
          ...(groupName ? { name: groupName } : {}),
          subjects: subjectNames,
          start_on: input.startOn,
          end_on: input.endOn,
        },
        groupId,
      )) as GroupDoc;
      if (this.closed) return { ok: false, error: "La sesión está cerrada." };
      const created = toSpace(groupDoc, {
        id: schoolId,
        name: existing.shortName,
        shift: existing.shift,
        color: existing.color,
      });
      this.activateCreated(created);
      return { ok: true, group: created };
    } catch {
      return { ok: false, error: "No se pudo guardar el grupo. Revisa los datos e intenta de nuevo." };
    }
  }

  /**
   * Elimina un grupo de forma permanente exigiendo confirmación exacta (spec 0018, decisiones 21 y 23).
   */
  async deleteGroup(
    groupId: string,
    confirmName: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.closed) return { ok: false, error: "La sesión está cerrada." };
    const target = this.state.schools.find((sc) => sc.id === groupId);
    if (!target) return { ok: false, error: "El grupo ya no existe." };
    if (confirmName.trim() !== target.grade) {
      return { ok: false, error: `Escribe exactamente «${target.grade}» para confirmar.` };
    }
    if (this.api && this.persistEnabled) {
      try {
        await this.send(`groups/${groupId}`, "DELETE", { confirm: confirmName.trim() });
      } catch {
        return { ok: false, error: "No se pudo eliminar el grupo. Verifica la confirmación e intenta de nuevo." };
      }
    }
    if (this.closed) return { ok: false, error: "La sesión está cerrada." };
    const schools = this.state.schools.filter((sc) => sc.id !== groupId);
    const fallback = schools[0];
    const nextActiveId = this.state.activeSchoolId === groupId ? (fallback?.id ?? "") : this.state.activeSchoolId;
    const nextActive = schools.find((sc) => sc.id === nextActiveId);
    this.emit({
      ...this.state,
      schools,
      activeSchoolId: nextActive?.id ?? "",
      activeSubjectId: nextActive ? this.targetSubject(nextActive) : "",
      activeAgentMode: "orchestrator",
    });
    if (this.api && this.persistEnabled) this.persistSelection();
    return { ok: true };
  }

  /**
   * Elimina una escuela y todos sus grupos exigiendo confirmación exacta (spec 0018, decisiones 21 y 23).
   */
  async deleteSchool(
    schoolId: string,
    confirmName: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.closed) return { ok: false, error: "La sesión está cerrada." };
    const target = this.state.schools.find((sc) => sc.schoolId === schoolId);
    if (!target) return { ok: false, error: "La escuela ya no existe." };
    if (confirmName.trim() !== target.shortName) {
      return { ok: false, error: `Escribe exactamente «${target.shortName}» para confirmar.` };
    }
    if (this.api && this.persistEnabled) {
      try {
        await this.send(`schools/${schoolId}`, "DELETE", { confirm: confirmName.trim() });
      } catch {
        return { ok: false, error: "No se pudo eliminar la escuela. Verifica la confirmación e intenta de nuevo." };
      }
    }
    if (this.closed) return { ok: false, error: "La sesión está cerrada." };
    const schools = this.state.schools.filter((sc) => sc.schoolId !== schoolId);
    const nextActive = schools.find((sc) => sc.id === this.state.activeSchoolId) ?? schools[0];
    this.emit({
      ...this.state,
      schools,
      activeSchoolId: nextActive?.id ?? "",
      activeSubjectId: nextActive ? this.targetSubject(nextActive) : "",
      activeAgentMode: "orchestrator",
    });
    if (this.api && this.persistEnabled) this.persistSelection();
    return { ok: true };
  }

  setHasScheduledPrint(hasScheduled: boolean) {
    if (this.closed || this.state.hasScheduledPrint === hasScheduled) return;
    this.emit({ ...this.state, hasScheduledPrint: hasScheduled });
  }

  close() {
    this.closed = true;
    this.persistEnabled = false;
    this.state = freshSnapshot();
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
}
