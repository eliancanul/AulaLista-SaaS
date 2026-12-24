import { useId, useMemo, useRef, useState, type DragEvent } from "react";
import type { AcentaApi } from "./api";
import type { SchoolContextSnapshot, SchoolContextStore } from "./school-context";
import { localTodayISO, type HttpGroupDocument } from "./grupo";
import {
  MAX_ROSTER_STUDENTS,
  parseStudentRosterText,
} from "./roster-parser";
import { UiIcon } from "./ui";
import "./onboarding.css";

const SHIFTS = ["Matutino", "Vespertino", "Tiempo completo"] as const;
const PRESET_GRADES = ["1.º", "2.º", "3.º", "4.º", "5.º", "6.º"] as const;
const PRESET_GROUPS = ["A", "B", "C", "D", "E", "F"] as const;
const MAX_LOCAL_FILE_BYTES = 2 * 1024 * 1024;

export interface SchoolDraft {
  name: string;
  shift: string;
  grade: string;
  customGrade: string;
  group: string;
  customGroup: string;
  createdGroupId: string | null;
  createdSchoolId: string | null;
}

export interface PeriodDraft {
  n: 1 | 2 | 3;
  start: string;
  end: string;
}

export interface CycleDraft {
  startOn: string;
  endOn: string;
  periods: [PeriodDraft, PeriodDraft, PeriodDraft];
}

export function buildDefaultCycleDraft(now: Date = new Date()): CycleDraft {
  const year = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  const next = year + 1;
  return {
    startOn: `${year}-08-31`,
    endOn: `${next}-07-16`,
    periods: [
      { n: 1, start: `${year}-08-31`, end: `${year}-11-27` },
      { n: 2, start: `${year}-11-30`, end: `${next}-03-12` },
      { n: 3, start: `${next}-03-15`, end: `${next}-07-16` },
    ],
  };
}

function emptySchoolDraft(defaultShift = "Matutino"): SchoolDraft {
  return {
    name: "",
    shift: defaultShift,
    grade: "4.º",
    customGrade: "",
    group: "A",
    customGroup: "",
    createdGroupId: null,
    createdSchoolId: null,
  };
}

function resolvedGrade(draft: SchoolDraft): string {
  const g = draft.grade === "__other__" ? draft.customGrade.trim() : draft.grade;
  const grp = draft.group === "__other__" ? draft.customGroup.trim() : draft.group;
  return [g, grp].filter(Boolean).join(" ").trim();
}

function shortMonthLabel(iso: string): string {
  const months = [
    "ene", "feb", "mar", "abr", "may", "jun",
    "jul", "ago", "sep", "oct", "nov", "dic",
  ];
  const m = Number(iso.slice(5, 7));
  return m >= 1 && m <= 12 ? months[m - 1]! : "";
}

function daysBetween(start: string, end: string): number {
  if (!start || !end || start > end) return 1;
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}

export function validateCycleDraft(cycle: CycleDraft): string | null {
  if (!cycle.startOn || !cycle.endOn) {
    return "Indica el inicio y el fin del ciclo escolar.";
  }
  if (cycle.startOn > cycle.endOn) {
    return "El inicio del ciclo debe ser anterior o igual al fin.";
  }
  const labels = ["1.er trimestre", "2.º trimestre", "3.er trimestre"];
  for (let i = 0; i < 3; i++) {
    const p = cycle.periods[i]!;
    if (!p.start || !p.end) {
      return `Completa las fechas del ${labels[i]}.`;
    }
    if (p.start > p.end) {
      return `El inicio del ${labels[i]} debe ser anterior o igual a su fin.`;
    }
    if (p.start < cycle.startOn || p.end > cycle.endOn) {
      return `El ${labels[i]} debe quedar dentro del ciclo escolar.`;
    }
    if (i > 0 && p.start <= cycle.periods[i - 1]!.end) {
      return `El ${labels[i]} no puede encimarse con el ${labels[i - 1]}.`;
    }
  }
  return null;
}

export async function saveOnboardingCycle(
  api: AcentaApi,
  groupIds: readonly string[],
  cycle: CycleDraft,
): Promise<void> {
  for (const groupId of groupIds) {
    const doc = (await api.scopedJson(`groups/${groupId}`)) as HttpGroupDocument;
    const periodRevs = new Map<number, number>(
      (doc.school_year.periods ?? []).map((p) => [p.n, p.revision]),
    );
    const steps: Record<string, unknown>[] = [
      {
        type: "school_year.bounds",
        start_on: cycle.startOn,
        end_on: cycle.endOn,
        expected_revision: doc.school_year.revision,
      },
      ...cycle.periods.map((p) => ({
        type: "period.set",
        n: p.n,
        start_on: p.start,
        end_on: p.end,
        expected_revision: periodRevs.get(p.n) ?? 0,
      })),
    ];
    await api.scopedJson(
      `groups/${groupId}/operations`,
      "POST",
      { steps },
      15000,
      crypto.randomUUID(),
    );
  }
}

/**
 * Determina si debe mostrarse el asistente de incorporación inicial «Barro».
 *
 * - Nunca en modo demo.
 * - Si el flujo ya fue iniciado en esta sesión (`onboardingActive`), permanece montado
 *   para avanzar por Paso 2 y Paso 3 aunque la primera escuela ya exista o `syncStatus`
 *   pase por `"saving"` / `"error"`.
 * - En reposo, únicamente se muestra cuando la carga inicial terminó con éxito
 *   (`syncStatus === "synced"`) y la cuenta tiene 0 escuelas y sin `groupRepo`.
 */
export function shouldShowBarroOnboarding(params: {
  isDemo: boolean;
  onboardingActive: boolean;
  syncStatus: SchoolContextSnapshot["syncStatus"];
  schoolsCount: number;
  hasGroupRepo: boolean;
}): boolean {
  if (params.isDemo) return false;
  if (params.onboardingActive) return true;
  return (
    params.syncStatus === "synced" &&
    params.schoolsCount === 0 &&
    !params.hasGroupRepo
  );
}

/**
 * Determina si debe mostrarse el aviso de error de carga de escuelas con botón «Reintentar»
 * en lugar del asistente de alta (evita crear escuelas duplicadas cuando `/schools` falla).
 */
export function shouldShowSchoolsLoadError(params: {
  isDemo: boolean;
  onboardingActive: boolean;
  syncStatus: SchoolContextSnapshot["syncStatus"];
  schoolsCount: number;
  hasGroupRepo: boolean;
}): boolean {
  if (params.isDemo || params.onboardingActive) return false;
  return (
    params.syncStatus === "error" &&
    params.schoolsCount === 0 &&
    !params.hasGroupRepo
  );
}

export interface RosterBatchAttempt {
  fingerprint: string;
  operationId: string;
  studentIds: string[];
}

export interface RosterSaveState {
  attempts: Map<string, RosterBatchAttempt>;
  savedGroupIds: Set<string>;
}

export function createRosterSaveState(): RosterSaveState {
  return {
    attempts: new Map(),
    savedGroupIds: new Set(),
  };
}

export async function saveOnboardingRosters(
  api: AcentaApi,
  rosters: readonly { groupId: string; names: readonly string[] }[],
  cycleStartOn: string,
  today: string = localTodayISO(),
  state: RosterSaveState = createRosterSaveState(),
): Promise<void> {
  // El backend rechaza altas con fecha futura (spec 0018, decisión 13).
  const joinedOn = cycleStartOn && cycleStartOn <= today ? cycleStartOn : today;
  for (const entry of rosters) {
    if (state.savedGroupIds.has(entry.groupId)) continue;
    const names = entry.names.slice(0, MAX_ROSTER_STUDENTS);
    if (names.length === 0) continue;
    const fingerprint = JSON.stringify({ joinedOn, names });
    let attempt = state.attempts.get(entry.groupId);
    if (!attempt || attempt.fingerprint !== fingerprint) {
      attempt = {
        fingerprint,
        operationId: crypto.randomUUID(),
        studentIds: names.map(() => crypto.randomUUID()),
      };
      state.attempts.set(entry.groupId, attempt);
    }
    const steps = names.map((name, idx) => ({
      type: "student.add",
      id: attempt.studentIds[idx]!,
      name,
      joined_on: joinedOn,
    }));
    await api.scopedJson(
      `groups/${entry.groupId}/operations`,
      "POST",
      { steps },
      20000,
      attempt.operationId,
    );
    state.savedGroupIds.add(entry.groupId);
  }
}

function SchoolEditorFields({
  idPrefix,
  draft,
  busy,
  labelSchool,
  placeholderSchool,
  onChange,
}: {
  idPrefix: string;
  draft: SchoolDraft;
  busy: boolean;
  labelSchool: string;
  placeholderSchool: string;
  onChange: (next: SchoolDraft) => void;
}) {
  return (
    <>
      <div className="ob-field">
        <label className="ob-label" htmlFor={`${idPrefix}-name`}>
          {labelSchool}
        </label>
        <input
          id={`${idPrefix}-name`}
          className="ob-input"
          type="text"
          maxLength={120}
          placeholder={placeholderSchool}
          value={draft.name}
          disabled={busy}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </div>

      <div className="ob-field">
        <span className="ob-label" id={`${idPrefix}-shift-label`}>
          Turno
        </span>
        <div
          className="barro-seg"
          role="group"
          aria-labelledby={`${idPrefix}-shift-label`}
        >
          {SHIFTS.map((shift) => (
            <button
              key={shift}
              type="button"
              className={draft.shift === shift ? "on" : ""}
              aria-pressed={draft.shift === shift}
              disabled={busy}
              onClick={() => onChange({ ...draft, shift })}
            >
              {shift}
            </button>
          ))}
        </div>
      </div>

      <div className="ob-row-2">
        <div className="ob-field">
          <span className="ob-label" id={`${idPrefix}-grade-label`}>
            Grado
          </span>
          <div
            className="ob-pills"
            role="group"
            aria-labelledby={`${idPrefix}-grade-label`}
          >
            {PRESET_GRADES.map((g) => (
              <button
                key={g}
                type="button"
                className={`ob-pill${draft.grade === g ? " is-on" : ""}`}
                aria-pressed={draft.grade === g}
                disabled={busy}
                onClick={() => onChange({ ...draft, grade: g })}
              >
                {g}
              </button>
            ))}
            <button
              type="button"
              className={`ob-pill${draft.grade === "__other__" ? " is-on" : ""}`}
              aria-pressed={draft.grade === "__other__"}
              disabled={busy}
              onClick={() => onChange({ ...draft, grade: "__other__" })}
            >
              Otro
            </button>
          </div>
          {draft.grade === "__other__" && (
            <input
              aria-label="Otro grado"
              className="ob-input"
              type="text"
              maxLength={24}
              placeholder="Ej. Preescolar 3.º o Multigrado"
              value={draft.customGrade}
              disabled={busy}
              onChange={(e) => onChange({ ...draft, customGrade: e.target.value })}
            />
          )}
        </div>

        <div className="ob-field">
          <span className="ob-label" id={`${idPrefix}-group-label`}>
            Grupo
          </span>
          <div
            className="ob-pills"
            role="group"
            aria-labelledby={`${idPrefix}-group-label`}
          >
            {PRESET_GROUPS.map((grp) => (
              <button
                key={grp}
                type="button"
                className={`ob-pill${draft.group === grp ? " is-on" : ""}`}
                aria-pressed={draft.group === grp}
                disabled={busy}
                onClick={() => onChange({ ...draft, group: grp })}
              >
                {grp}
              </button>
            ))}
            <button
              type="button"
              className={`ob-pill${draft.group === "__other__" ? " is-on" : ""}`}
              aria-pressed={draft.group === "__other__"}
              disabled={busy}
              onClick={() => onChange({ ...draft, group: "__other__" })}
            >
              Otro
            </button>
          </div>
          {draft.group === "__other__" && (
            <input
              aria-label="Otro grupo"
              className="ob-input"
              type="text"
              maxLength={14}
              placeholder="Ej. Único"
              value={draft.customGroup}
              disabled={busy}
              onChange={(e) => onChange({ ...draft, customGroup: e.target.value })}
            />
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Asistente de incorporación inicial «Barro» en 3 pasos con soporte hasta 2 escuelas
 * y lectura 100 % local de listas de alumnos (spec 0018, decisión 27).
 * Todo el estado vive únicamente en memoria (cero localStorage, sessionStorage o URL).
 */
export function BarroOnboardingWizard({
  api,
  schools,
  visible = true,
  compact = false,
  onStepStarted,
  onOpenSchools,
  onComplete,
}: {
  api: AcentaApi;
  schools: SchoolContextStore;
  visible?: boolean;
  compact?: boolean;
  onStepStarted?: () => void;
  onOpenSchools?: () => void;
  onComplete: () => void;
}) {
  const uid = useId();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [school1, setSchool1] = useState<SchoolDraft>(() => emptySchoolDraft("Matutino"));
  const [hasSecondSchool, setHasSecondSchool] = useState(false);
  const [editingSchool1, setEditingSchool1] = useState(true);
  const [school2, setSchool2] = useState<SchoolDraft>(() => ({
    ...emptySchoolDraft("Vespertino"),
    grade: "2.º",
    group: "B",
  }));
  const [cycle, setCycle] = useState<CycleDraft>(() => buildDefaultCycleDraft());

  // Paso 3: una lista independiente por escuela (índice 0 y 1).
  const [activeRosterTab, setActiveRosterTab] = useState<0 | 1>(0);
  const [rosterTexts, setRosterTexts] = useState<[string, string]>(["", ""]);
  const [rosterFiles, setRosterFiles] = useState<[string | null, string | null]>([null, null]);
  const [rosterNotices, setRosterNotices] = useState<[string, string]>(["", ""]);
  const [dragOver, setDragOver] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedRosterGroupIds, setSavedRosterGroupIds] = useState<string[]>([]);
  const rosterSaveStateRef = useRef<RosterSaveState>(createRosterSaveState());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const [joinColumns, setJoinColumns] = useState<[boolean, boolean]>([false, false]);
  const parsed1 = useMemo(
    () => parseStudentRosterText(rosterTexts[0], { joinColumns: joinColumns[0] }),
    [rosterTexts[0], joinColumns[0]],
  );
  const parsed2 = useMemo(
    () => parseStudentRosterText(rosterTexts[1], { joinColumns: joinColumns[1] }),
    [rosterTexts[1], joinColumns[1]],
  );
  const activeParsed = activeRosterTab === 0 ? parsed1 : parsed2;
  const activeRosterText = rosterTexts[activeRosterTab];
  const activeFileName = rosterFiles[activeRosterTab];
  const activeNotice = rosterNotices[activeRosterTab];
  const activeGroupId =
    activeRosterTab === 0 ? school1.createdGroupId : school2.createdGroupId;
  const activeRosterSaved = Boolean(
    activeGroupId && savedRosterGroupIds.includes(activeGroupId),
  );
  const totalStudentsReady = parsed1.names.length + (hasSecondSchool ? parsed2.names.length : 0);

  const lineCount = Math.max(8, activeRosterText.split("\n").length);

  const enableSecondSchool = () => {
    setError("");
    const preferredShift = school1.shift === "Matutino" ? "Vespertino" : "Matutino";
    setSchool2((prev) => ({
      ...prev,
      shift: prev.name ? prev.shift : preferredShift,
    }));
    setHasSecondSchool(true);
    setEditingSchool1(false);
  };

  const removeSecondSchool = () => {
    setError("");
    setHasSecondSchool(false);
    setEditingSchool1(true);
    setActiveRosterTab(0);
  };

  const handleStep1Continue = async () => {
    if (busy) return;
    setError("");

    const s1Name = school1.name.trim();
    const s1Grade = resolvedGrade(school1);
    if (!s1Name) {
      setEditingSchool1(true);
      setError("Escribe el nombre de tu escuela para continuar.");
      return;
    }
    if (!s1Grade) {
      setEditingSchool1(true);
      setError("Indica el grado y grupo de tu primera escuela.");
      return;
    }

    if (hasSecondSchool) {
      const s2Name = school2.name.trim();
      const s2Grade = resolvedGrade(school2);
      if (!s2Name) {
        setError("Escribe el nombre de tu segunda escuela o quítala para continuar.");
        return;
      }
      if (!s2Grade) {
        setError("Indica el grado y grupo de tu segunda escuela.");
        return;
      }
    }

    setBusy(true);
    onStepStarted?.();
    try {
      let next1 = school1;
      if (!next1.createdGroupId) {
        const res1 = await schools.createSchoolAndGroup({
          shortName: s1Name,
          grade: s1Grade,
          shift: next1.shift,
          startOn: cycle.startOn,
          endOn: cycle.endOn,
        });
        if (!res1.ok) {
          setError(res1.error);
          return;
        }
        next1 = {
          ...next1,
          createdGroupId: res1.group.id,
          createdSchoolId: res1.group.schoolId,
        };
        setSchool1(next1);
      }

      if (hasSecondSchool && !school2.createdGroupId) {
        const res2 = await schools.createSchoolAndGroup({
          shortName: school2.name.trim(),
          grade: resolvedGrade(school2),
          shift: school2.shift,
          startOn: cycle.startOn,
          endOn: cycle.endOn,
        });
        if (!res2.ok) {
          setError(res2.error);
          return;
        }
        setSchool2((prev) => ({
          ...prev,
          createdGroupId: res2.group.id,
          createdSchoolId: res2.group.schoolId,
        }));
      }

      if (next1.createdGroupId) {
        schools.switchSchool(next1.createdGroupId);
      }
      setStep(2);
    } finally {
      setBusy(false);
    }
  };

  const handleStep2Continue = async () => {
    if (busy) return;
    const validationError = validateCycleDraft(cycle);
    if (validationError) {
      setError(validationError);
      return;
    }
    const targetGroupIds = [
      school1.createdGroupId,
      ...(hasSecondSchool ? [school2.createdGroupId] : []),
    ].filter((id): id is string => Boolean(id));

    if (targetGroupIds.length === 0) {
      setError("Primero guarda tu escuela y grupo.");
      setStep(1);
      return;
    }

    setBusy(true);
    setError("");
    try {
      await saveOnboardingCycle(api, targetGroupIds, cycle);
      setStep(3);
    } catch {
      setError(
        "No pudimos guardar el ciclo escolar y los trimestres. Revisa las fechas e inténtalo de nuevo.",
      );
    } finally {
      setBusy(false);
    }
  };

  const ingestLocalFile = async (file: File) => {
    if (busy || activeRosterSaved) return;
    setError("");
    if (file.size > MAX_LOCAL_FILE_BYTES) {
      setError("El archivo supera 2 MB. Usa un archivo CSV o TXT con tu lista de alumnos.");
      return;
    }
    try {
      const content = await file.text();
      const parsed = parseStudentRosterText(content);
      if (parsed.names.length === 0) {
        setError(
          "No encontramos nombres de alumnos en ese archivo. Verifica que sea CSV o texto (.txt) o pega los nombres abajo.",
        );
        return;
      }
      const idx = activeRosterTab;
      setRosterTexts((prev) => {
        const next: [string, string] = [prev[0], prev[1]];
        next[idx] = parsed.splitText ?? parsed.names.join("\n");
        return next;
      });
      // Otro archivo puede traer otras columnas, como la de la tutora: se vuelve a preguntar.
      setJoinColumns((prev) => (idx === 0 ? [false, prev[1]] : [prev[0], false]));
      setRosterFiles((prev) => {
        const next: [string | null, string | null] = [prev[0], prev[1]];
        next[idx] = file.name;
        return next;
      });
      const notes: string[] = [];
      notes.push(`${parsed.names.length} ${parsed.names.length === 1 ? "nombre cargado" : "nombres cargados"} en tu navegador.`);
      if (parsed.droppedExtraColumns) {
        notes.push("Columnas adicionales (como CURP, teléfono o correo) fueron descartadas por privacidad.");
      }
      if (parsed.truncated > 0) {
        notes.push(`Se aplicó el límite de ${MAX_ROSTER_STUDENTS} alumnos por grupo (${parsed.truncated} omitidos).`);
      }
      setRosterNotices((prev) => {
        const next: [string, string] = [prev[0], prev[1]];
        next[idx] = notes.join(" ");
        return next;
      });
    } catch {
      setError("No pudimos leer ese archivo en el navegador. Intenta con CSV o TXT.");
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (busy || activeRosterSaved) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void ingestLocalFile(file);
  };

  const handleStep3Save = async () => {
    if (busy) return;
    setError("");
    const entries: { groupId: string; names: readonly string[] }[] = [];
    if (school1.createdGroupId && parsed1.names.length > 0) {
      entries.push({ groupId: school1.createdGroupId, names: parsed1.names });
    }
    if (hasSecondSchool && school2.createdGroupId && parsed2.names.length > 0) {
      entries.push({ groupId: school2.createdGroupId, names: parsed2.names });
    }

    setBusy(true);
    try {
      if (entries.length > 0) {
        await saveOnboardingRosters(
          api,
          entries,
          cycle.startOn,
          undefined,
          rosterSaveStateRef.current,
        );
      }
      if (school1.createdGroupId) {
        schools.switchSchool(school1.createdGroupId);
      }
      onComplete();
    } catch {
      setError(
        "No pudimos guardar la lista de alumnos. Tu lista sigue aquí; vuelve a intentarlo o elige «Hacerlo después».",
      );
    } finally {
      setSavedRosterGroupIds(Array.from(rosterSaveStateRef.current.savedGroupIds));
      setBusy(false);
    }
  };

  const handleSkipStudents = () => {
    if (busy) return;
    if (school1.createdGroupId) {
      schools.switchSchool(school1.createdGroupId);
    }
    onComplete();
  };

  const updatePeriod = (idx: 0 | 1 | 2, key: "start" | "end", value: string) => {
    setCycle((prev) => {
      const periods: [PeriodDraft, PeriodDraft, PeriodDraft] = [
        { ...prev.periods[0] },
        { ...prev.periods[1] },
        { ...prev.periods[2] },
      ];
      periods[idx] = { ...periods[idx]!, [key]: value };
      return { ...prev, periods };
    });
  };

  const school1Label = `${resolvedGrade(school1) || "Grupo"} · ${school1.name.trim() || "Escuela 1"}`;
  const school2Label = `${resolvedGrade(school2) || "Grupo"} · ${school2.name.trim() || "Escuela 2"}`;

  const p1Weight = daysBetween(cycle.periods[0].start, cycle.periods[0].end);
  const p2Weight = daysBetween(cycle.periods[1].start, cycle.periods[1].end);
  const p3Weight = daysBetween(cycle.periods[2].start, cycle.periods[2].end);

  const cycleLabel =
    cycle.startOn && cycle.endOn
      ? `${cycle.startOn.slice(0, 4)}–${cycle.endOn.slice(0, 4)}`
      : "Ciclo escolar";

  if (!visible) return null;

  return (
    <section
      className={`ob-wizard${compact ? " is-compact" : ""}`}
      aria-label="Primeros pasos para configurar tu grupo"
    >
      <ol className="ob-steps" aria-label="Pasos de incorporación">
        <li className={`ob-step${step === 1 ? " is-on" : " is-done"}`}>
          <span className="ob-step-dot" aria-hidden="true">
            {step > 1 ? <UiIcon name="check" size={11} /> : "1"}
          </span>
          <span>{hasSecondSchool ? "Tus grupos" : "Tu grupo"}</span>
        </li>
        <li className="ob-step-sep" aria-hidden="true" />
        <li className={`ob-step${step === 2 ? " is-on" : step > 2 ? " is-done" : ""}`}>
          <span className="ob-step-dot" aria-hidden="true">
            {step > 2 ? <UiIcon name="check" size={11} /> : "2"}
          </span>
          <span>Ciclo escolar</span>
        </li>
        <li className="ob-step-sep" aria-hidden="true" />
        <li className={`ob-step${step === 3 ? " is-on" : ""}`}>
          <span className="ob-step-dot" aria-hidden="true">3</span>
          <span>Alumnos</span>
        </li>
      </ol>

      {step === 1 && (
        <>
          <div className="ob-head">
            <div className="ob-head-copy">
              <h2>{hasSecondSchool ? "Tus escuelas y grupos" : "Tu escuela y grupo"}</h2>
              <p>
                {hasSecondSchool
                  ? "Configura tus 2 escuelas ahora. Cada una conservará su propia lista, bitácora y fichas."
                  : "Tu cuenta empieza en limpio, sin datos inventados. Si atiendes otro salón, puedes sumarlo aquí o después."}
              </p>
            </div>
            {hasSecondSchool && (
              <span className="ob-badge is-clay">
                <i aria-hidden="true" />2 escuelas
              </span>
            )}
          </div>

          {hasSecondSchool && !editingSchool1 ? (
            <div className="ob-school-summary">
              <span className="ob-ok-dot" aria-hidden="true">
                <UiIcon name="check" size={13} />
              </span>
              <div className="ob-school-summary-copy">
                <strong>{school1Label}</strong>
                <small>Turno {school1.shift.toLowerCase()}</small>
              </div>
              <button
                type="button"
                className="ob-btn is-sm"
                disabled={busy || Boolean(school1.createdGroupId)}
                onClick={() => setEditingSchool1(true)}
              >
                Editar
              </button>
            </div>
          ) : (
            <div className={hasSecondSchool ? "ob-school-card" : "ob-field"}>
              {hasSecondSchool && (
                <div className="ob-school-card-head">
                  <strong>Primera escuela</strong>
                  <button
                    type="button"
                    className="ob-btn is-ghost is-sm"
                    onClick={() => setEditingSchool1(false)}
                  >
                    Listo
                  </button>
                </div>
              )}
              <SchoolEditorFields
                idPrefix={`${uid}-s1`}
                draft={school1}
                busy={busy || Boolean(school1.createdGroupId)}
                labelSchool="Nombre de la escuela"
                placeholderSchool="Ej. Primaria Emiliano Zapata"
                onChange={setSchool1}
              />
            </div>
          )}

          {!hasSecondSchool ? (
            <button
              type="button"
              className="ob-add-school-btn"
              disabled={busy}
              onClick={enableSecondSchool}
            >
              <span className="ob-plus-ic" aria-hidden="true">
                <UiIcon name="plus" size={14} />
              </span>
              <span>+ Agregar segunda escuela</span>
              <small>Doble plaza / otro turno</small>
            </button>
          ) : (
            <div className="ob-school-card">
              <div className="ob-school-card-head">
                <strong>Segunda escuela</strong>
                {!school2.createdGroupId && (
                  <button
                    type="button"
                    className="ob-btn is-ghost is-sm"
                    disabled={busy}
                    onClick={removeSecondSchool}
                  >
                    Quitar
                  </button>
                )}
              </div>
              <SchoolEditorFields
                idPrefix={`${uid}-s2`}
                draft={school2}
                busy={busy || Boolean(school2.createdGroupId)}
                labelSchool="Nombre de la segunda escuela"
                placeholderSchool="Ej. Primaria Niños Héroes"
                onChange={setSchool2}
              />
            </div>
          )}

          {error && (
            <p className="ob-error" role="alert">
              {error}
            </p>
          )}

          <div className="ob-actions">
            <span className="ob-hint">
              Paso 1 de 3{hasSecondSchool ? " · 2 escuelas" : ""}
            </span>
            <div className="ob-actions-right">
              <button
                type="button"
                className="ob-btn is-primary"
                disabled={busy}
                onClick={() => void handleStep1Continue()}
              >
                {busy ? "Guardando…" : "Continuar"}
              </button>
            </div>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <div className="ob-head">
            <div className="ob-head-copy">
              <h2>Ciclo escolar y trimestres</h2>
              <p>
                {hasSecondSchool
                  ? "Confirma el inicio, fin y los tres trimestres para tus dos grupos."
                  : `Confirma el ciclo y los tres trimestres de ${resolvedGrade(school1) || "tu grupo"}.`}
              </p>
            </div>
            <span className="ob-badge is-ok">
              <i aria-hidden="true" />
              {cycleLabel}
            </span>
          </div>

          <div className="ob-tri-track" aria-hidden="true">
            <div className="ob-tri-track-head">
              <strong>Ciclo {cycleLabel}</strong>
              <span>
                {cycle.startOn} – {cycle.endOn}
              </span>
            </div>
            <div className="ob-tri-bars">
              <div className="ob-tri-seg t1" style={{ flex: p1Weight }}>
                1.º <small>{shortMonthLabel(cycle.periods[0].start)}–{shortMonthLabel(cycle.periods[0].end)}</small>
              </div>
              <div className="ob-tri-seg t2" style={{ flex: p2Weight }}>
                2.º <small>{shortMonthLabel(cycle.periods[1].start)}–{shortMonthLabel(cycle.periods[1].end)}</small>
              </div>
              <div className="ob-tri-seg t3" style={{ flex: p3Weight }}>
                3.º <small>{shortMonthLabel(cycle.periods[2].start)}–{shortMonthLabel(cycle.periods[2].end)}</small>
              </div>
            </div>
          </div>

          <div className="ob-row-2">
            <div className="ob-field">
              <label className="ob-label" htmlFor={`${uid}-cycle-start`}>
                Inicio del ciclo escolar
              </label>
              <input
                id={`${uid}-cycle-start`}
                className="ob-input"
                type="date"
                value={cycle.startOn}
                disabled={busy}
                onChange={(e) => setCycle((prev) => ({ ...prev, startOn: e.target.value }))}
              />
            </div>
            <div className="ob-field">
              <label className="ob-label" htmlFor={`${uid}-cycle-end`}>
                Fin del ciclo escolar
              </label>
              <input
                id={`${uid}-cycle-end`}
                className="ob-input"
                type="date"
                value={cycle.endOn}
                disabled={busy}
                onChange={(e) => setCycle((prev) => ({ ...prev, endOn: e.target.value }))}
              />
            </div>
          </div>

          <div className="ob-tri-list">
            {(
              [
                { idx: 0 as const, title: "1.er trimestre", desc: "Primer corte y diagnóstico", dot: "t1" },
                { idx: 1 as const, title: "2.º trimestre", desc: "Segundo corte de calificaciones", dot: "t2" },
                { idx: 2 as const, title: "3.er trimestre", desc: "Cierre del ciclo escolar", dot: "t3" },
              ] as const
            ).map((item) => {
              const p = cycle.periods[item.idx];
              return (
                <div key={item.idx} className="ob-tri-row">
                  <div className="ob-tri-meta">
                    <span className={`ob-tri-dot ${item.dot}`} aria-hidden="true" />
                    <div>
                      <strong>{item.title}</strong>
                      <small>{item.desc}</small>
                    </div>
                  </div>
                  <div className="ob-tri-dates">
                    <input
                      type="date"
                      className="ob-date-input"
                      aria-label={`Inicio del ${item.title}`}
                      value={p.start}
                      min={cycle.startOn}
                      max={cycle.endOn}
                      disabled={busy}
                      onChange={(e) => updatePeriod(item.idx, "start", e.target.value)}
                    />
                    <span className="ob-hint" aria-hidden="true">–</span>
                    <input
                      type="date"
                      className="ob-date-input"
                      aria-label={`Fin del ${item.title}`}
                      value={p.end}
                      min={cycle.startOn}
                      max={cycle.endOn}
                      disabled={busy}
                      onChange={(e) => updatePeriod(item.idx, "end", e.target.value)}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <p className="ob-hint">
            Puedes ajustar cualquier fecha o marcar CTE y días sin clase después en Ciclo escolar.
          </p>

          {error && (
            <p className="ob-error" role="alert">
              {error}
            </p>
          )}

          <div className="ob-actions">
            <button
              type="button"
              className="ob-btn is-ghost"
              disabled={busy}
              onClick={() => {
                setError("");
                setStep(1);
              }}
            >
              Atrás
            </button>
            <div className="ob-actions-right">
              <button
                type="button"
                className="ob-btn is-primary"
                disabled={busy}
                onClick={() => void handleStep2Continue()}
              >
                {busy ? "Guardando…" : "Continuar"}
              </button>
            </div>
          </div>
        </>
      )}

      {step === 3 && (
        <>
          <div className="ob-head">
            <div className="ob-head-copy">
              <h2>{hasSecondSchool ? "Listas de alumnos" : "Lista de alumnos"}</h2>
              <p>
                {hasSecondSchool
                  ? "Elige cada escuela para cargar o pegar su lista sin mezclar alumnos."
                  : "Carga tu archivo CSV/TXT en tu navegador o pega los nombres aquí. Puedes hacerlo después si prefieres."}
              </p>
            </div>
            <span
              className={`ob-badge${totalStudentsReady > 0 ? " is-ok" : " is-clay"}`}
              aria-live="polite"
            >
              <i aria-hidden="true" />
              {totalStudentsReady} {totalStudentsReady === 1 ? "listo" : "listos"}
            </span>
          </div>

          {hasSecondSchool && (
            <div
              className="ob-school-tabs"
              role="tablist"
              aria-label="Seleccionar escuela para cargar lista"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeRosterTab === 0}
                className={`ob-school-tab${activeRosterTab === 0 ? " is-on" : ""}`}
                onClick={() => {
                  setActiveRosterTab(0);
                  setError("");
                }}
              >
                <span className="ob-school-tab-label">{school1Label}</span>
                <span className="ob-school-tab-count">{parsed1.names.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeRosterTab === 1}
                className={`ob-school-tab${activeRosterTab === 1 ? " is-on" : ""}`}
                onClick={() => {
                  setActiveRosterTab(1);
                  setError("");
                }}
              >
                <span className="ob-school-tab-label">{school2Label}</span>
                <span className="ob-school-tab-count">{parsed2.names.length}</span>
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.txt,text/csv,text/plain"
            className="sr-only"
            tabIndex={-1}
            aria-label="Elegir archivo de lista de alumnos"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void ingestLocalFile(file);
              e.target.value = "";
            }}
          />

          <div
            className={`ob-dropzone${activeFileName ? " is-active" : ""}${dragOver ? " is-drag" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
          >
            <span className="ob-drop-ic" aria-hidden="true">
              <UiIcon name="document" size={17} />
            </span>
            <div className="ob-drop-copy">
              <strong>
                {activeFileName ?? "Arrastra aquí tu archivo de lista"}
              </strong>
              <small>
                {activeFileName
                  ? `${activeParsed.names.length} nombres detectados · lectura local en tu navegador`
                  : "CSV (.csv) o texto (.txt) · se lee en tu navegador, sin subir el archivo"}
              </small>
            </div>
            <button
              type="button"
              className="ob-btn is-sm"
              disabled={busy || activeRosterSaved}
              onClick={() => fileInputRef.current?.click()}
            >
              {activeFileName ? "Cambiar" : "Elegir archivo"}
            </button>
          </div>

          <div className="ob-or-line" aria-hidden="true">
            <span className="ln" />
            <span>o escribe o pega un nombre por línea</span>
            <span className="ln" />
          </div>

          <div className="ob-field">
            <label className="sr-only" htmlFor={`${uid}-roster-${activeRosterTab}`}>
              Lista de alumnos para {activeRosterTab === 0 ? school1Label : school2Label}
            </label>
            <div className="ob-roster-box">
              <div className="ob-roster-head">
                <span>
                  {hasSecondSchool
                    ? activeRosterTab === 0
                      ? school1Label
                      : school2Label
                    : "Un alumno por renglón"}
                </span>
                <span>
                  {activeParsed.names.length} / {MAX_ROSTER_STUDENTS} alumnos
                </span>
              </div>
              <div className="ob-roster-body">
                <div className="ob-roster-nums" ref={gutterRef} aria-hidden="true">
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i + 1}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  id={`${uid}-roster-${activeRosterTab}`}
                  className="ob-roster-textarea"
                  placeholder={"1. Apellidos y nombre\n2. Pega directo desde Excel o WhatsApp"}
                  value={activeRosterText}
                  disabled={busy || activeRosterSaved}
                  onScroll={(e) => {
                    if (gutterRef.current) {
                      gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                    }
                  }}
                  onChange={(e) => {
                    const value = e.target.value;
                    const idx = activeRosterTab;
                    // Lo pegado puede ser otra lista, con otras columnas.
                    if (!value.trim() || (e.nativeEvent as InputEvent).inputType === "insertFromPaste") {
                      setJoinColumns((prev) => (idx === 0 ? [false, prev[1]] : [prev[0], false]));
                    }
                    setRosterTexts((prev) => {
                      const next: [string, string] = [prev[0], prev[1]];
                      next[idx] = value;
                      return next;
                    });
                  }}
                />
              </div>
            </div>
          </div>

          {activeParsed.splitName && !activeRosterSaved && (
            <label className="ob-roster-join">
              <input
                type="checkbox"
                checked={joinColumns[activeRosterTab]}
                disabled={busy}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setJoinColumns((prev) => (activeRosterTab === 0 ? [checked, prev[1]] : [prev[0], checked]));
                }}
              />
              <span>Mi lista trae apellidos y nombre en columnas separadas</span>
            </label>
          )}

          {activeParsed.names.length > 0 && !activeRosterSaved && (
            <div className="ob-roster-check">
              <p id={`${uid}-roster-check`}>Así se van a guardar. Revisa que estén completos:</p>
              <ol tabIndex={0} aria-labelledby={`${uid}-roster-check`}>
                {activeParsed.names.map((name, i) => (
                  <li key={i}>{name}</li>
                ))}
              </ol>
            </div>
          )}

          {activeRosterSaved && (
            <p className="ob-notice" role="status">
              Esta lista ya se guardó en tu cuenta. Reintenta para completar la otra escuela sin duplicar alumnos.
            </p>
          )}

          {activeNotice && (
            <p className="ob-notice" role="status">
              {activeNotice}
            </p>
          )}

          {activeParsed.truncated > 0 && (
            <p className="ob-notice is-warn" role="status">
              Detectamos {activeParsed.totalDetected} nombres. Por el límite de {MAX_ROSTER_STUDENTS} alumnos por grupo, se guardarán los primeros {MAX_ROSTER_STUDENTS}.
            </p>
          )}

          {error && (
            <p className="ob-error" role="alert">
              {error}
            </p>
          )}

          <div className="ob-actions">
            <button
              type="button"
              className="ob-btn is-ghost"
              disabled={busy}
              onClick={handleSkipStudents}
            >
              Hacerlo después
            </button>
            <div className="ob-actions-right">
              <button
                type="button"
                className="ob-btn is-ghost"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setStep(2);
                }}
              >
                Atrás
              </button>
              <button
                type="button"
                className="ob-btn is-primary"
                disabled={busy}
                onClick={() => void handleStep3Save()}
              >
                {busy
                  ? "Guardando…"
                  : totalStudentsReady > 0
                    ? hasSecondSchool
                      ? `Guardar ${totalStudentsReady} alumnos y entrar`
                      : `Guardar ${totalStudentsReady} ${totalStudentsReady === 1 ? "alumno" : "alumnos"} y entrar`
                    : "Guardar y entrar a Acenta"}
              </button>
            </div>
          </div>
        </>
      )}

      <div className="ob-foot-meta">
        <span>Tu grupo y tus alumnos solo los ves tú.</span>
        {onOpenSchools && (
          <button
            type="button"
            className="ob-text-link"
            disabled={busy}
            onClick={onOpenSchools}
          >
            Abrir Escuelas y grupos
          </button>
        )}
      </div>
    </section>
  );
}
