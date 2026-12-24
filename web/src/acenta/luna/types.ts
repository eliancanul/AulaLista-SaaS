import type {
  AttendanceStatus,
  Field,
  GroupState,
  ISODate,
  InstrumentKind,
  Score,
} from "../grupo";
import type { GroupNavTarget } from "../grupo/shared";

export type LunaCardStatus =
  | "saved"
  | "corrected"
  | "replaced"
  | "pending"
  | "suggestion"
  | "query";

export interface PrinterPrefs {
  copies: number;
  time: string; // "HH:MM"
  duplex: boolean;
}

export interface StudentMention {
  raw: string;
  start: number;
  end: number;
  studentId: string;
  ambiguous: boolean;
  candidates: string[];
}

export interface DisambiguationChoice {
  mention: string;
  chosenId: string;
  candidates: string[];
  reason: string;
  target:
    | { kind: "attendance"; status: AttendanceStatus; date: ISODate }
    | { kind: "annex"; annexId: string; done: boolean };
}

export interface ImportSignal {
  id: string;
  kind: "doubtful-date" | "missing-instrument" | "calendar-collision";
  message: string;
  detail: string;
  /** Applied choice shown in ochre (never asks for confirmation). */
  appliedDate?: ISODate;
  originalDate?: ISODate;
  resolved?: boolean;
}

export interface ImportedProject {
  id: string;
  title: string;
  field: string;
  product: string;
  dateRange: string;
  instrumentLabel: string | null;
  instrumentKind?: InstrumentKind;
  isCurrent?: boolean;
  todayAnnexes?: number[];
  signals: ImportSignal[];
  changedSummary?: string;
}

export interface ImportCardPayload {
  kind: "import";
  scenario:
    | "clean"
    | "doubtful-date"
    | "missing-instrument"
    | "calendar-collision"
    | "new-version"
    | "unreadable"
    | "reading";
  fileName: string;
  periodLabel: string;
  classDaysCount: number;
  instrumentsCount: number;
  instrumentsTotal: number;
  projects: ImportedProject[];
  replacesLabel?: string;
  changesCount?: number;
  errorSummary?: string;
  errorHint?: string;
  progressText?: string;
  cancelled?: boolean;
}

export interface AttendanceCardPayload {
  kind: "attendance";
  date: ISODate;
  affectedIds: string[];
  disambiguations: DisambiguationChoice[];
  correctionDiff?: { studentId: string; from: AttendanceStatus; to: AttendanceStatus };
}

export interface AnnexCardPayload {
  kind: "annex";
  date: ISODate;
  annexId: string;
  annexNumber: number;
  affectedIds: string[];
  disambiguations: DisambiguationChoice[];
  correctionDiff?: { studentId: string; from: string; to: string };
  nextAnnexNumber?: number | null;
}

export interface InstrumentCardPayload {
  kind: "instrument";
  instrumentId: string;
  instrumentKind: InstrumentKind;
  activeContentId: string;
  activeStudentIndex: number;
  defaultedYes?: boolean;
}

export interface QueryCardPayload {
  kind: "query";
  title: string;
  subtitle: string;
  source: string;
  thresholdPct: number;
  rows: {
    studentId: string;
    listNumber: number;
    name: string;
    absences: number;
    lates: number;
    /** Días con lista o marca: sin ellos, un «0 %» de un solo día parecería de todo el ciclo. */
    days?: number;
    /** `null` cuando no hay ningún día con lista para ese alumno. */
    ratePct: number | null;
    belowThreshold: boolean;
  }[];
  followUps: { label: string; prompt: string }[];
}

export interface SettingsCardPayload {
  kind: "settings";
  before: PrinterPrefs;
  after: PrinterPrefs;
  reverted?: boolean;
  note: string;
}

export type FichaMomentId = "m1" | "m2" | "m3";

export interface FichaTriplet {
  apoyo: string;
  desarrollo: string;
  esperado: string;
}

export interface FichaGradeRanges {
  r56: string;
  r78: string;
  r910: string;
}

export interface FichaWritingManual {
  alfabetico: string;
  silabicoAlfabetico: string;
  silabico: string;
  presilabico: string;
}

export interface FichaCardPayload {
  kind: "ficha";
  moment: FichaMomentId;
  /** USAER/BAP siempre excluido por defecto; solo se incluye si la docente lo activa explícitamente. */
  includeUsaerbap: boolean;
  sisatProduccion: FichaTriplet;
  sisatCalculo: FichaTriplet;
  expresionOral: FichaTriplet;
  /** Captura manual por momento si Alumnos aún no tiene niveles de escritura para ese momento. */
  writingManual?: Record<FichaMomentId, FichaWritingManual>;
  /** Calificaciones 5–10 por campo formativo en rangos 5–6, 7–8, 9–10. Nunca convertidas de 1–4. */
  gradesByField: Record<Field, FichaGradeRanges>;
  strengths: string;
  opportunities: string;
  actions: {
    aprendizaje: string;
    contexto: string;
    ensenanza: string;
  };
  riskSupportNotes: Record<string, string>;
}

export interface RezagoCardPayload {
  kind: "rezago";
  periodLabel: string;
  /** USAER/BAP siempre excluido por defecto; opt-in explícito de la docente. */
  includeUsaerbap: boolean;
  manualFields: {
    calculoMental: string;
    socioemocional: string;
    factoresFamiliares: string;
    intervencion: string;
  };
}

export interface LimitsCardPayload {
  kind: "limits";
  reason: string;
  suggestions: { label: string; prompt: string }[];
}

export type LunaCardPayload =
  | AttendanceCardPayload
  | AnnexCardPayload
  | InstrumentCardPayload
  | QueryCardPayload
  | SettingsCardPayload
  | ImportCardPayload
  | FichaCardPayload
  | RezagoCardPayload
  | LimitsCardPayload;

export interface LunaTurn {
  id: string;
  createdAt: string; // HH:MM
  /** Último turno guardado del chat cuando se agregó; la tarjeta queda después de él. */
  afterTurn?: number;
  userText: string | null;
  mentions: StudentMention[];
  assistantText: string;
  status: LunaCardStatus;
  /** Whether this card has direct interactive controls (if true, never show Deshacer). */
  hasDirectControls: boolean;
  /** ID de la operación atómica creada por esta tarjeta (spec 0018, decisiones 25 y 28). */
  undoOperationId?: string | null;
  /** Error al intentar deshacer (p. ej. 409 undo_conflict). */
  undoError?: string | null;
  /** Snapshot previo sólo para tarjetas de demostración sin operación en servidor. */
  undoSnapshot?: GroupState;
  undoPrinterSnapshot?: PrinterPrefs;
  undoExpiresAt?: number;
  undone?: boolean;
  /** Target full view for side-by-side «Abrir en …». */
  openTarget?: { view: GroupNavTarget; label: string };
  /** Pending offline retry tracking (strictly in memory). */
  retryCount?: number;
  lastAttemptAt?: string;
  payload: LunaCardPayload;
}

export type QuickToolAction = "attendance" | "annex";

export interface ScoreChange {
  instrumentId: string;
  studentId: string;
  contentId: string;
  score: Score;
}
