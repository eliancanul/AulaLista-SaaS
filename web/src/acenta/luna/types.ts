import type {
  AttendanceStatus,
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
    ratePct: number;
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
  | LimitsCardPayload;

export interface LunaTurn {
  id: string;
  createdAt: string; // HH:MM
  userText: string | null;
  mentions: StudentMention[];
  assistantText: string;
  status: LunaCardStatus;
  /** Whether this card has direct interactive controls (if true, never show Deshacer). */
  hasDirectControls: boolean;
  /** Snapshot before this turn, used ONLY when !hasDirectControls for 8 s Deshacer. */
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

export type QuickToolAction =
  | "attendance"
  | "annex"
  | "rubric"
  | "checklist"
  | "scale"
  | "query-absences"
  | "import-planning"
  | "ficha-grupo"
  | "informe-rezago";

export interface ScoreChange {
  instrumentId: string;
  studentId: string;
  contentId: string;
  score: Score;
}
