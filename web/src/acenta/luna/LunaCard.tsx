import { useEffect, useMemo, useState } from "react";
import {
  FIELDS,
  attendanceMarkOf,
  attendanceStatusOf,
  byList,
  enrolledOn,
  formatDayShort,
  formatGroupLabel,
  formatLong,
  gradeOf,
  LEVELS,
  type AttendanceStatus,
  type GroupRepository,
  type GroupState,
  type ISODate,
  type Score,
} from "../grupo";
import type { GroupNavTarget } from "../grupo/shared";
import { UiIcon } from "../ui";
import {
  FICHA_MOMENTS,
  REZAGO_GAP_LABELS,
  computeFichaSnapshot,
  computeRezagoSnapshot,
  createInitialFichaPayload,
  fichaToPlainText,
  fichaToPrintHtml,
  formatLevelAverageSupport,
  printUnbrandedDocument,
  rezagoToPlainText,
  rezagoToPrintHtml,
} from "./documents";
import { displayShortStudent } from "./lunaEngine";
import type {
  AnnexCardPayload,
  AttendanceCardPayload,
  DisambiguationChoice,
  FichaCardPayload,
  FichaMomentId,
  ImportCardPayload,
  InstrumentCardPayload,
  LunaCardStatus,
  LunaTurn,
  PrinterPrefs,
  QueryCardPayload,
  RezagoCardPayload,
  SettingsCardPayload,
} from "./types";

const STATUS_META: Record<
  LunaCardStatus,
  { label: string; tone: "ok" | "wait" | "no" | "mute" }
> = {
  saved: { label: "Guardado", tone: "ok" },
  corrected: { label: "Corregido", tone: "ok" },
  replaced: { label: "Versión anterior · ver abajo", tone: "mute" },
  pending: { label: "Pendiente de enviar", tone: "no" },
  suggestion: { label: "Sugerencia aplicada", tone: "wait" },
  query: { label: "Solo consulta", tone: "mute" },
};

const ATT_LABEL: Record<AttendanceStatus, string> = {
  present: "Asistió",
  absent: "Faltó",
  late: "Retardo",
};

export interface LunaCardHandlers {
  onUndo: (turnId: string) => void;
  onRetry: (turnId: string) => void;
  onOpenSideBySide: (view: GroupNavTarget, label: string, turnId: string) => void;
  onSendFollowUp: (prompt: string) => void;
  onSwapDisambiguation: (turnId: string, choiceIndex: number, newStudentId: string) => void;
  onRevertPrinter: (turnId: string) => void;
  onUpdateImportDay: (turnId: string, projectId: string, signalId: string, newDate: ISODate) => void;
  onAttachFile: () => void;
  onCancelImport: (turnId: string) => void;
  onSelectInstrumentStudent: (turnId: string, studentIndex: number) => void;
  onSelectInstrumentContent: (turnId: string, contentId: string) => void;
  onUpdateFicha?: (turnId: string, updater: (prev: FichaCardPayload) => FichaCardPayload) => void;
  onUpdateRezago?: (turnId: string, updater: (prev: RezagoCardPayload) => RezagoCardPayload) => void;
  onFlushDocumentFields?: () => void;
}

/** Renderiza el texto del mensaje de la docente subrayando nombres reconocidos (y en ocre los ambiguos). */
export function HighlightedUserText({
  text,
  mentions,
}: {
  text: string;
  mentions: LunaTurn["mentions"];
}) {
  if (!mentions.length) return <p>{text}</p>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const m of mentions) {
    if (m.start > cursor) parts.push(text.slice(cursor, m.start));
    parts.push(
      <mark
        key={`${m.start}-${m.studentId}`}
        className={`luna-entity${m.ambiguous ? " is-ambiguous" : ""}`}
        title={m.ambiguous ? "Nombre repetido en el grupo (sugerencia aplicada en ocre)" : "Alumno reconocido"}
      >
        {text.slice(m.start, m.end)}
      </mark>,
    );
    cursor = m.end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <p>{parts}</p>;
}

function DisambiguationBar({
  choices,
  state,
  onSwap,
}: {
  choices: DisambiguationChoice[];
  state: GroupState;
  onSwap: (choiceIndex: number, newStudentId: string) => void;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  if (!choices.length) return null;

  return (
    <div className="luna-disambig-list">
      {choices.map((c, idx) => {
        const chosen = state.students.find((s) => s.id === c.chosenId);
        const others = c.candidates
          .filter((id) => id !== c.chosenId)
          .map((id) => state.students.find((s) => s.id === id))
          .filter((s): s is NonNullable<typeof s> => Boolean(s));
        return (
          <div key={`${c.mention}-${idx}`} className="luna-signal is-ochre">
            <span className="luna-signal-dot" aria-hidden="true" />
            <div className="luna-signal-text">
              <strong>
                «{c.mention}» aplicado a N.º {chosen?.listNumber} {chosen ? displayShortStudent(chosen) : ""}
              </strong>
              <small>{c.reason} · Ya quedó guardado.</small>
            </div>
            <div className="luna-signal-actions">
              <button
                type="button"
                className="luna-btn is-plain is-sm"
                aria-expanded={openIndex === idx}
                onClick={() => setOpenIndex((cur) => (cur === idx ? null : idx))}
              >
                Cambiar alumno
              </button>
            </div>
            {openIndex === idx && others.length > 0 && (
              <div className="luna-candidate-menu" role="group" aria-label={`Otros alumnos llamados ${c.mention}`}>
                {others.map((other) => (
                  <button
                    key={other.id}
                    type="button"
                    className="luna-btn is-ghost is-sm"
                    onClick={() => {
                      onSwap(idx, other.id);
                      setOpenIndex(null);
                    }}
                  >
                    Usar N.º {other.listNumber} {displayShortStudent(other)}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AttendanceCardBody({
  turn,
  payload,
  state,
  repo,
  handlers,
}: {
  turn: LunaTurn;
  payload: AttendanceCardPayload;
  state: GroupState;
  repo: GroupRepository;
  handlers: LunaCardHandlers;
}) {
  const [sheetOpen, setSheetOpen] = useState(false);
  // Quien se borró de la lista ya no tiene nombre que enseñar; nunca el de otro alumno.
  const corrected = state.students.find((s) => s.id === payload.correctionDiff?.studentId);
  const active = useMemo(
    () => state.students.filter((s) => enrolledOn(s, payload.date)).sort(byList),
    [state.students, payload.date],
  );
  const counts = useMemo(() => {
    let absent = 0;
    let late = 0;
    let pending = 0;
    for (const s of active) {
      const st = attendanceMarkOf(state, s.id, payload.date);
      if (st === "absent") absent++;
      else if (st === "late") late++;
      else if (st === "pending") pending++;
    }
    return { present: active.length - absent - late - pending, absent, late, pending };
  }, [active, state, payload.date]);

  const highlightedStudents = useMemo(() => {
    const idSet = new Set(payload.affectedIds);
    for (const s of active) {
      if (attendanceMarkOf(state, s.id, payload.date) === "absent" || attendanceMarkOf(state, s.id, payload.date) === "late") {
        idSet.add(s.id);
      }
    }
    return active.filter((s) => idSet.has(s.id));
  }, [active, payload.affectedIds, state, payload.date]);

  const setStatus = (studentId: string, status: AttendanceStatus) => {
    repo.setAttendanceStatus(studentId, payload.date, status);
  };

  return (
    <div className="luna-body">
      <div className="luna-kpi-strip">
        <span className="luna-pill is-ok">{counts.present} asistieron</span>
        <span className="luna-pill is-no">{counts.absent} faltaron</span>
        {counts.pending > 0 && <span className="luna-pill is-wait">{counts.pending} sin registro</span>}
        {counts.late > 0 && <span className="luna-pill is-wait">{counts.late} retardo{counts.late === 1 ? "" : "s"}</span>}
      </div>

      {payload.correctionDiff && (
        <div className="luna-diff-row">
          <span className="luna-diff-name">
            {corrected ? displayShortStudent(corrected) : "Alumno dado de baja"}
          </span>
          <span className="luna-old">{ATT_LABEL[payload.correctionDiff.from]}</span>
          <span className="luna-arrow" aria-hidden="true">→</span>
          <span className="luna-pill is-ok">{ATT_LABEL[payload.correctionDiff.to]}</span>
        </div>
      )}

      <DisambiguationBar
        choices={payload.disambiguations}
        state={state}
        onSwap={(idx, id) => handlers.onSwapDisambiguation(turn.id, idx, id)}
      />

      {/* Compact mobile summary chips + Revisar sheet button (chat/13) */}
      <div className="luna-mobile-compact">
        <div className="luna-chip-wrap">
          {highlightedStudents.map((s) => {
            const st = attendanceMarkOf(state, s.id, payload.date);
            return (
              <span key={s.id} className={`luna-pill ${st === "absent" ? "is-no" : st === "present" ? "is-ok" : "is-wait"}`}>
                {displayShortStudent(s)} · {st === "pending" ? "Sin registro" : ATT_LABEL[st]}
              </span>
            );
          })}
        </div>
        <button
          type="button"
          className="luna-btn is-plain luna-mobile-review-btn"
          onClick={() => setSheetOpen(true)}
        >
          Revisar ({highlightedStudents.length})
        </button>
      </div>

      {/* Desktop interactive 3-state rows */}
      <ul className="luna-rows luna-desktop-rows" aria-label={`Asistencia del ${formatDayShort(payload.date)}`}>
        {highlightedStudents.map((s) => {
          const st = attendanceMarkOf(state, s.id, payload.date);
          return (
            <li key={s.id} className="luna-row">
              <span className="luna-row-num">{s.listNumber}</span>
              <span className="luna-row-name">{displayShortStudent(s)}</span>
              <div className="luna-seg" role="group" aria-label={`Asistencia de ${s.name}`}>
                {(["present", "absent", "late"] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={st === opt}
                    className={`${st === opt ? `is-on is-${opt}` : ""}`}
                    onClick={() => setStatus(s.id, opt)}
                  >
                    {ATT_LABEL[opt]}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>

      {/* Mobile bottom sheet with >=44px touch controls (chat/13) */}
      {sheetOpen && (
        <div className="luna-sheet-backdrop" role="presentation" onClick={() => setSheetOpen(false)}>
          <div
            className="luna-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`Revisar asistencia · ${formatDayShort(payload.date)}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="luna-sheet-handle" aria-hidden="true" />
            <div className="luna-sheet-head">
              <strong>Asistencia · {formatDayShort(payload.date)}</strong>
              <span className="luna-badge is-ok">Guardado</span>
            </div>
            <ul className="luna-sheet-list">
              {highlightedStudents.map((s) => {
                const st = attendanceMarkOf(state, s.id, payload.date);
                return (
                  <li key={s.id} className="luna-sheet-row">
                    <span className="luna-sheet-name">
                      N.º {s.listNumber} · {displayShortStudent(s)}
                    </span>
                    <div className="luna-seg is-sheet" role="group" aria-label={`Asistencia móvil de ${s.name}`}>
                      {(["present", "absent", "late"] as const).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          aria-pressed={st === opt}
                          className={`${st === opt ? `is-on is-${opt}` : ""}`}
                          onClick={() => setStatus(s.id, opt)}
                        >
                          {ATT_LABEL[opt]}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              className="luna-btn is-plain is-block is-lg"
              onClick={() => setSheetOpen(false)}
            >
              Listo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AnnexCardBody({
  turn,
  payload,
  state,
  repo,
  handlers,
}: {
  turn: LunaTurn;
  payload: AnnexCardPayload;
  state: GroupState;
  repo: GroupRepository;
  handlers: LunaCardHandlers;
}) {
  const annex = state.annexes.find((a) => a.id === payload.annexId);
  // Quien se borró de la lista ya no tiene nombre que enseñar; nunca el de otro alumno.
  const corrected = state.students.find((s) => s.id === payload.correctionDiff?.studentId);
  const active = useMemo(
    () => state.students.filter((s) => enrolledOn(s, payload.date)).sort(byList),
    [state.students, payload.date],
  );
  const marksByStudent = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const m of state.annexMarks) {
      if (m.annexId === payload.annexId) map.set(m.studentId, m.done);
    }
    return map;
  }, [state.annexMarks, payload.annexId]);

  const tally = useMemo(() => {
    let done = 0;
    let notDone = 0;
    let absent = 0;
    for (const s of active) {
      if (attendanceStatusOf(state.attendance, s.id, payload.date) === "absent") {
        absent++;
      } else if (marksByStudent.get(s.id) === false) {
        notDone++;
      } else {
        done++;
      }
    }
    return { done, notDone, absent };
  }, [active, state.attendance, payload.date, marksByStudent]);

  const rows = useMemo(() => {
    const ids = new Set(payload.affectedIds);
    for (const s of active) {
      if (marksByStudent.get(s.id) === false) ids.add(s.id);
    }
    const list = active.filter((s) => ids.has(s.id));
    return list.length ? list : active.slice(0, 6);
  }, [active, payload.affectedIds, marksByStudent]);

  return (
    <div className="luna-body">
      <div className="luna-kpi-strip">
        <span className="luna-pill is-ok">{tally.done} cumplieron</span>
        <span className="luna-pill is-no">{tally.notDone} no lo hicieron</span>
        <span className="luna-pill is-mute">{tally.absent} faltaron (excluidos)</span>
      </div>

      {payload.correctionDiff && (
        <div className="luna-diff-row">
          <span className="luna-diff-name">
            {corrected ? displayShortStudent(corrected) : "Alumno dado de baja"}
          </span>
          <span className="luna-old">{payload.correctionDiff.from}</span>
          <span className="luna-arrow" aria-hidden="true">→</span>
          <span className="luna-pill is-ok">{payload.correctionDiff.to}</span>
        </div>
      )}

      <DisambiguationBar
        choices={payload.disambiguations}
        state={state}
        onSwap={(idx, id) => handlers.onSwapDisambiguation(turn.id, idx, id)}
      />

      <ul className="luna-rows" aria-label={annex?.title ?? `Anexo ${payload.annexNumber}`}>
        {rows.map((s) => {
          const isAbs = attendanceStatusOf(state.attendance, s.id, payload.date) === "absent";
          const isDone = marksByStudent.get(s.id) !== false;
          return (
            <li key={s.id} className="luna-row">
              <span className="luna-row-num">{s.listNumber}</span>
              <span className="luna-row-name">{displayShortStudent(s)}</span>
              {isAbs ? (
                <span className="luna-pill is-mute">Faltó</span>
              ) : (
                <div className="luna-seg" role="group" aria-label={`Anexo ${payload.annexNumber} de ${s.name}`}>
                  <button
                    type="button"
                    aria-pressed={isDone}
                    className={isDone ? "is-on is-present" : ""}
                    onClick={() => repo.setAnnexMark(payload.annexId, s.id, true)}
                  >
                    Cumplió
                  </button>
                  <button
                    type="button"
                    aria-pressed={!isDone}
                    className={!isDone ? "is-on is-absent" : ""}
                    onClick={() => repo.setAnnexMark(payload.annexId, s.id, false)}
                  >
                    No lo hizo
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {payload.nextAnnexNumber && (
        <div className="luna-inline-cta">
          <span className="luna-muted">Siguiente anexo programado para hoy:</span>
          <button
            type="button"
            className="luna-btn is-primary is-sm"
            onClick={() => handlers.onSendFollowUp(`El anexo ${payload.nextAnnexNumber}`)}
          >
            Seguir con el {payload.nextAnnexNumber}
          </button>
        </div>
      )}
    </div>
  );
}

function InstrumentCardBody({
  turn,
  payload,
  state,
  repo,
  handlers,
}: {
  turn: LunaTurn;
  payload: InstrumentCardPayload;
  state: GroupState;
  repo: GroupRepository;
  handlers: LunaCardHandlers;
}) {
  const instrument = state.instruments.find((i) => i.id === payload.instrumentId);
  const activeStudents = useMemo(
    () => state.students.filter((s) => enrolledOn(s, state.today)).sort(byList),
    [state.students, state.today],
  );
  const presentStudents = useMemo(
    () => activeStudents.filter((s) => attendanceStatusOf(state.attendance, s.id, state.today) !== "absent"),
    [activeStudents, state.attendance, state.today],
  );
  const absentCount = activeStudents.length - presentStudents.length;

  const contentId = payload.activeContentId || instrument?.items[0]?.contentId || "";
  const content = state.contents.find((c) => c.id === contentId);
  const levels = instrument ? LEVELS[instrument.kind] : [];
  const studentIndex = Math.min(Math.max(0, payload.activeStudentIndex), Math.max(0, presentStudents.length - 1));
  const currentStudent = presentStudents[studentIndex];

  const handleScore = (studentId: string, score: Score, advance = false) => {
    if (!instrument || !contentId) return;
    repo.setGrade(instrument.id, studentId, contentId, score, state.today);
    if (advance && studentIndex < presentStudents.length - 1) {
      handlers.onSelectInstrumentStudent(turn.id, studentIndex + 1);
    }
  };

  if (!instrument) return <p className="luna-muted">Instrumento no encontrado.</p>;

  // Checklist: quick grid with 1-tap Sí/No toggles (chat/06)
  if (instrument.kind === "checklist") {
    const sample = presentStudents.slice(0, 8);
    return (
      <div className="luna-body">
        {instrument.items.length > 1 && (
          <div className="luna-tab-strip" role="tablist" aria-label="Criterios de lista de cotejo">
            {instrument.items.map((item) => {
              const c = state.contents.find((x) => x.id === item.contentId);
              return (
                <button
                  key={item.contentId}
                  type="button"
                  role="tab"
                  aria-selected={item.contentId === contentId}
                  className={`luna-tab${item.contentId === contentId ? " is-on" : ""}`}
                  onClick={() => handlers.onSelectInstrumentContent(turn.id, item.contentId)}
                >
                  {c?.title ?? item.contentId}
                </button>
              );
            })}
          </div>
        )}
        <ul className="luna-rows" aria-label={`Lista de cotejo: ${instrument.title}`}>
          {sample.map((s) => {
            const current = gradeOf(state.grades, instrument.id, s.id, contentId)?.score ?? null;
            return (
              <li key={s.id} className="luna-row">
                <span className="luna-row-num">{s.listNumber}</span>
                <span className="luna-row-name">{displayShortStudent(s)}</span>
                <div className="luna-seg" role="group" aria-label={`${s.name} en ${content?.title ?? instrument.title}`}>
                  <button
                    type="button"
                    aria-pressed={current === 1}
                    className={current === 1 ? "is-on is-present" : ""}
                    onClick={() => handleScore(s.id, 1)}
                  >
                    Sí
                  </button>
                  <button
                    type="button"
                    aria-pressed={current === 0}
                    className={current === 0 ? "is-on is-absent" : ""}
                    onClick={() => handleScore(s.id, 0)}
                  >
                    No
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="luna-muted luna-note">
          {absentCount > 0 ? `${absentCount} alumnos faltaron hoy y quedan pendientes. ` : ""}
          Cada toque se guarda al instante.
        </p>
      </div>
    );
  }

  // Rubric & Rating scale: 1 student at a time + keyboard shortcuts 1–4 (chat/05)
  const currentScore = currentStudent
    ? gradeOf(state.grades, instrument.id, currentStudent.id, contentId)?.score ?? null
    : null;

  return (
    <div
      className="luna-body"
      tabIndex={0}
      aria-label={`Calificar ${instrument.title} con teclas 1 a 4`}
      onKeyDown={(e) => {
        if (!currentStudent) return;
        if (["1", "2", "3", "4"].includes(e.key)) {
          e.preventDefault();
          handleScore(currentStudent.id, Number(e.key) as Score, true);
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (studentIndex < presentStudents.length - 1) {
            handlers.onSelectInstrumentStudent(turn.id, studentIndex + 1);
          }
        }
      }}
    >
      {instrument.items.length > 1 && (
        <div className="luna-tab-strip" role="tablist" aria-label="Criterios del instrumento">
          {instrument.items.map((item) => {
            const c = state.contents.find((x) => x.id === item.contentId);
            return (
              <button
                key={item.contentId}
                type="button"
                role="tab"
                aria-selected={item.contentId === contentId}
                className={`luna-tab${item.contentId === contentId ? " is-on" : ""}`}
                onClick={() => handlers.onSelectInstrumentContent(turn.id, item.contentId)}
              >
                {c?.title ?? item.contentId}
              </button>
            );
          })}
        </div>
      )}

      {currentStudent && (
        <div className="luna-grader-box">
          <div className="luna-grader-head">
            <div>
              <span className="luna-muted">
                Alumno {studentIndex + 1} de {presentStudents.length}
                {absentCount > 0 ? ` · ${absentCount} faltaron (pendientes)` : ""}
              </span>
              <h4>
                N.º {currentStudent.listNumber} · {displayShortStudent(currentStudent)}
              </h4>
            </div>
            <div className="luna-grader-nav">
              <button
                type="button"
                className="luna-btn is-ghost is-sm"
                disabled={studentIndex === 0}
                onClick={() => handlers.onSelectInstrumentStudent(turn.id, studentIndex - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                className="luna-btn is-primary is-sm"
                disabled={studentIndex >= presentStudents.length - 1}
                onClick={() => handlers.onSelectInstrumentStudent(turn.id, studentIndex + 1)}
              >
                Siguiente alumno
              </button>
            </div>
          </div>

          <div className="luna-levels-grid" role="group" aria-label={`Niveles para ${currentStudent.name}`}>
            {levels.map((lvl) => (
              <button
                key={lvl.score}
                type="button"
                aria-pressed={currentScore === lvl.score}
                className={`luna-level-btn tone-${lvl.tone}${currentScore === lvl.score ? " is-selected" : ""}`}
                onClick={() => handleScore(currentStudent.id, lvl.score, true)}
              >
                <kbd>{lvl.score}</kbd>
                <span>{lvl.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="luna-muted luna-note">
        Teclas 1–4 eligen el nivel y guardan al instante. Los niveles cualitativos (1–4) no se convierten a 5–10.
      </p>
    </div>
  );
}

function QueryCardBody({
  payload,
  onSendFollowUp,
}: {
  payload: QueryCardPayload;
  onSendFollowUp: (prompt: string) => void;
}) {
  return (
    <div className="luna-body">
      <div className="luna-query-meta">
        <span className="luna-source-tag">{payload.source}</span>
        <span className="luna-threshold-tag">Umbral de asistencia: {payload.thresholdPct} %</span>
      </div>
      <ul className="luna-rows" aria-label={payload.title}>
        {payload.rows.map((r) => (
          <li key={r.studentId} className="luna-row">
            <span className="luna-row-num">{r.listNumber}</span>
            <span className="luna-row-name">{r.name}</span>
            <span className="luna-query-stats">
              <strong>{r.absences} faltas</strong>
              {r.lates > 0 && <small> · {r.lates} ret.</small>}
              {r.days !== undefined && <small> · {r.days} {r.days === 1 ? "día" : "días"} con lista</small>}
            </span>
            <span className={`luna-pill ${r.belowThreshold ? "is-no" : "is-ok"}`}>
              {r.ratePct === null ? "—" : `${r.ratePct.toFixed(1)} %`}
            </span>
          </li>
        ))}
      </ul>
      {payload.followUps.length > 0 && (
        <div className="luna-followups">
          {payload.followUps.map((f) => (
            <button
              key={f.label}
              type="button"
              className="luna-btn is-ghost is-sm"
              onClick={() => onSendFollowUp(f.prompt)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SettingsCardBody({
  turn,
  payload,
  onRevert,
}: {
  turn: LunaTurn;
  payload: SettingsCardPayload;
  onRevert: (turnId: string) => void;
}) {
  const copiesChanged = payload.before.copies !== payload.after.copies;
  const timeChanged = payload.before.time !== payload.after.time;

  return (
    <div className="luna-body">
      <div className="luna-settings-grid">
        <div className={`luna-setting-row${copiesChanged && !payload.reverted ? " is-ochre" : ""}`}>
          <span>Copias por anexo</span>
          <span className="luna-setting-diff">
            <span className="luna-old">{payload.before.copies}</span>
            <span className="luna-arrow" aria-hidden="true">→</span>
            <strong>{payload.reverted ? payload.before.copies : payload.after.copies}</strong>
          </span>
        </div>
        <div className={`luna-setting-row${timeChanged && !payload.reverted ? " is-ochre" : ""}`}>
          <span>Hora de envío automático</span>
          <span className="luna-setting-diff">
            <span className="luna-old">{payload.before.time}</span>
            <span className="luna-arrow" aria-hidden="true">→</span>
            <strong>{payload.reverted ? payload.before.time : payload.after.time}</strong>
          </span>
        </div>
      </div>
      <div className="luna-inline-cta">
        <span className="luna-muted">
          {payload.reverted ? "Ajuste revertido a los valores anteriores." : payload.note}
        </span>
        {!payload.reverted && (
          <button
            type="button"
            className="luna-btn is-plain is-sm"
            onClick={() => onRevert(turn.id)}
          >
            Revertir
          </button>
        )}
      </div>
    </div>
  );
}

function ImportCardBody({
  turn,
  payload,
  handlers,
}: {
  turn: LunaTurn;
  payload: ImportCardPayload;
  handlers: LunaCardHandlers;
}) {
  const [editingSignal, setEditingSignal] = useState<string | null>(null);

  if (payload.scenario === "unreadable") {
    return (
      <div className="luna-body">
        <div className="luna-signal is-error">
          <span className="luna-signal-dot" aria-hidden="true" />
          <div className="luna-signal-text">
            <strong>{payload.errorSummary}</strong>
            <small>{payload.errorHint}</small>
          </div>
          <div className="luna-signal-actions">
            <button type="button" className="luna-btn is-plain is-sm" onClick={handlers.onAttachFile}>
              Adjuntar otro
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="luna-body">
      {payload.scenario === "reading" && !payload.cancelled && (
        <div className="luna-reading-bar">
          <span className="luna-muted">{payload.progressText}</span>
          <button
            type="button"
            className="luna-btn is-ghost is-sm"
            onClick={() => handlers.onCancelImport(turn.id)}
          >
            Cancelar
          </button>
        </div>
      )}
      {payload.cancelled && (
        <p className="luna-muted luna-note">Lectura cancelada. No se guardó ningún proyecto.</p>
      )}

      <ul className="luna-projects" aria-label="Proyectos de la planeación">
        {payload.projects.map((pj) => (
          <li key={pj.id} className={`luna-project${pj.isCurrent ? " is-current" : ""}`}>
            <div className="luna-project-main">
              <div className="luna-project-head">
                <strong>{pj.title}</strong>
                {pj.isCurrent && <span className="luna-pill is-ok">En curso</span>}
                <span className="luna-project-dates">{pj.dateRange}</span>
              </div>
              <div className="luna-project-meta">
                <span>{pj.field}</span>
                <span>·</span>
                <span>Producto: {pj.product}</span>
                <span>·</span>
                <span>{pj.instrumentLabel ?? "Sin instrumento"}</span>
              </div>
              {pj.todayAnnexes && pj.todayAnnexes.length > 0 && (
                <p className="luna-project-today">
                  Anexos que tocan hoy: {pj.todayAnnexes.map((n) => `Anexo ${n}`).join(", ")}
                </p>
              )}
              {pj.changedSummary && (
                <p className="luna-project-changed">Cambio en esta versión: {pj.changedSummary}</p>
              )}
            </div>

            {pj.signals.map((sig) => (
              <div key={sig.id} className="luna-signal is-ochre">
                <span className="luna-signal-dot" aria-hidden="true" />
                <div className="luna-signal-text">
                  <strong>{sig.message}</strong>
                  <small>{sig.detail}</small>
                </div>
                <div className="luna-signal-actions">
                  {(sig.kind === "doubtful-date" || sig.kind === "calendar-collision") && (
                    <>
                      <button
                        type="button"
                        className="luna-btn is-plain is-sm"
                        onClick={() =>
                          setEditingSignal((cur) => (cur === sig.id ? null : sig.id))
                        }
                      >
                        Cambiar día
                      </button>
                      {editingSignal === sig.id && (
                        <input
                          type="date"
                          aria-label={`Cambiar día para ${pj.title}`}
                          defaultValue={sig.appliedDate ?? "2026-12-04"}
                          className="luna-date-input"
                          onChange={(e) => {
                            if (e.target.value) {
                              handlers.onUpdateImportDay(turn.id, pj.id, sig.id, e.target.value);
                              setEditingSignal(null);
                            }
                          }}
                        />
                      )}
                    </>
                  )}
                  {sig.kind === "missing-instrument" && (
                    <>
                      <button
                        type="button"
                        className="luna-btn is-plain is-sm"
                        onClick={handlers.onAttachFile}
                      >
                        Adjuntar
                      </button>
                      <button
                        type="button"
                        className="luna-btn is-ghost is-sm"
                        onClick={() => handlers.onOpenSideBySide("evaluar", "Evaluar", turn.id)}
                      >
                        Elegir en Evaluar
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

function FichaCardBody({
  turn,
  payload,
  state,
  handlers,
}: {
  turn: LunaTurn;
  payload: FichaCardPayload;
  state: GroupState;
  handlers: LunaCardHandlers;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const snap = useMemo(() => computeFichaSnapshot(state, payload), [state, payload]);
  const pct = Math.round((snap.completedCount / snap.totalSections) * 100);

  const patch = (updater: (prev: FichaCardPayload) => FichaCardPayload) => {
    handlers.onUpdateFicha?.(turn.id, updater);
  };

  const handleCopy = async () => {
    const text = fichaToPlainText(state, payload);
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // Clipboard may be unavailable in non-secure contexts; feedback still confirms copy prep.
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    const title = `Ficha de grupo · ${snap.groupLabel} · ${snap.moment.shortLabel}`;
    printUnbrandedDocument(title, fichaToPrintHtml(state, payload));
  };

  return (
    <div
      className="luna-body luna-ficha"
      onBlurCapture={() => handlers.onFlushDocumentFields?.()}
    >
      <div className="luna-ficha-top">
        <div className="luna-tab-strip" role="tablist" aria-label="Momento CTE de la ficha">
          {(["m1", "m2", "m3"] as FichaMomentId[]).map((mId) => {
            const m = FICHA_MOMENTS[mId];
            return (
              <button
                key={mId}
                type="button"
                role="tab"
                aria-selected={payload.moment === mId}
                className={`luna-tab${payload.moment === mId ? " is-on" : ""}`}
                onClick={() => {
                  handlers.onFlushDocumentFields?.();
                  patch((p) => {
                    const hydrated = createInitialFichaPayload(state, mId);
                    return {
                      ...hydrated,
                      moment: mId,
                      writingManual: {
                        ...(p.writingManual ?? hydrated.writingManual),
                        ...(state.fichaMoments?.[mId]?.writingManual
                          ? { [mId]: hydrated.writingManual?.[mId] }
                          : {}),
                      } as FichaCardPayload["writingManual"],
                    };
                  });
                }}
              >
                {m.shortLabel}
              </button>
            );
          })}
        </div>
        <div className="luna-ficha-progress" aria-label={`Avance: ${snap.completedCount} de ${snap.totalSections} apartados`}>
          <span className="luna-muted">
            {snap.completedCount} de {snap.totalSections}
          </span>
          <span className="luna-progress-track" aria-hidden="true">
            <span className="luna-progress-fill" style={{ width: `${pct}%` }} />
          </span>
        </div>
      </div>

      <div className="luna-ficha-tiles" role="list" aria-label="Apartados de la ficha de grupo">
        {snap.tiles.map((tile) => (
          <div key={tile.id} role="listitem" className={`luna-ficha-tile is-${tile.status}`}>
            <span className={`luna-tile-mark is-${tile.status}`} aria-hidden="true">
              {tile.status === "wait" ? "" : tile.status === "clay" ? "✦" : "✓"}
            </span>
            <div className="luna-tile-copy">
              <strong>{tile.title}</strong>
              <small>{tile.summary}</small>
            </div>
          </div>
        ))}
      </div>

      {/* Inline ochre quick-capture: solo pide lo que realmente falta en Alumnos (oscuro/14) */}
      <div className="luna-ficha-quick">
        <div className="luna-ficha-quick-head">
          <strong>Datos pendientes que solo tú tienes</strong>
          <small>
            {!snap.sisatProduccion.fromAlumnos
              ? "Producción de textos (SISAT) · ¿cuántos alumnos en cada rango?"
              : "Expresión oral · ¿cuántos alumnos en cada rango?"}
          </small>
        </div>
        {!snap.sisatProduccion.fromAlumnos ? (
          <div className="luna-triplet-grid">
            <label className="luna-field">
              <span>1 a 10 · Requiere apoyo</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={payload.sisatProduccion.apoyo}
                onChange={(e) =>
                  patch((p) => ({
                    ...p,
                    sisatProduccion: { ...p.sisatProduccion, apoyo: e.target.value },
                  }))
                }
              />
            </label>
            <label className="luna-field">
              <span>11 a 15 · En desarrollo</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={payload.sisatProduccion.desarrollo}
                onChange={(e) =>
                  patch((p) => ({
                    ...p,
                    sisatProduccion: { ...p.sisatProduccion, desarrollo: e.target.value },
                  }))
                }
              />
            </label>
            <label className="luna-field">
              <span>16 a 18 · Esperado</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={payload.sisatProduccion.esperado}
                onChange={(e) =>
                  patch((p) => ({
                    ...p,
                    sisatProduccion: { ...p.sisatProduccion, esperado: e.target.value },
                  }))
                }
              />
            </label>
          </div>
        ) : (
          <div className="luna-triplet-grid">
            <label className="luna-field">
              <span>Expresión oral · Requiere apoyo</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={payload.expresionOral.apoyo}
                onChange={(e) =>
                  patch((p) => ({
                    ...p,
                    expresionOral: { ...p.expresionOral, apoyo: e.target.value },
                  }))
                }
              />
            </label>
            <label className="luna-field">
              <span>Expresión oral · En desarrollo</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={payload.expresionOral.desarrollo}
                onChange={(e) =>
                  patch((p) => ({
                    ...p,
                    expresionOral: { ...p.expresionOral, desarrollo: e.target.value },
                  }))
                }
              />
            </label>
            <label className="luna-field">
              <span>Expresión oral · Esperado</span>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={payload.expresionOral.esperado}
                onChange={(e) =>
                  patch((p) => ({
                    ...p,
                    expresionOral: { ...p.expresionOral, esperado: e.target.value },
                  }))
                }
              />
            </label>
          </div>
        )}

        {snap.writingCaptured === 0 && (() => {
          const empty = { alfabetico: "", silabicoAlfabetico: "", silabico: "", presilabico: "" };
          const cur = payload.writingManual?.[payload.moment] ?? empty;
          const setW = (key: keyof typeof empty, val: string) =>
            patch((p) => ({
              ...p,
              writingManual: {
                m1: p.writingManual?.m1 ?? empty,
                m2: p.writingManual?.m2 ?? empty,
                m3: p.writingManual?.m3 ?? empty,
                [p.moment]: { ...(p.writingManual?.[p.moment] ?? empty), [key]: val },
              },
            }));
          return (
            <div className="luna-ficha-missing-moment" role="group" aria-label={`Niveles de escritura pendientes (${snap.moment.shortLabel})`}>
              <div className="luna-ficha-quick-head">
                <strong>Faltan niveles de escritura ({snap.moment.shortLabel})</strong>
                <small>Aún no hay captura en Alumnos para este momento; indícalos aquí o captúralos en Alumnos.</small>
              </div>
              <div className="luna-triplet-grid">
                <label className="luna-field">
                  <span>Alfabético ({snap.moment.shortLabel})</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={cur.alfabetico}
                    onChange={(e) => setW("alfabetico", e.target.value)}
                  />
                </label>
                <label className="luna-field">
                  <span>Silábico-alfabético ({snap.moment.shortLabel})</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={cur.silabicoAlfabetico}
                    onChange={(e) => setW("silabicoAlfabetico", e.target.value)}
                  />
                </label>
                <label className="luna-field">
                  <span>Silábico ({snap.moment.shortLabel})</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={cur.silabico}
                    onChange={(e) => setW("silabico", e.target.value)}
                  />
                </label>
                <label className="luna-field">
                  <span>Presilábico ({snap.moment.shortLabel})</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="0"
                    value={cur.presilabico}
                    onChange={(e) => setW("presilabico", e.target.value)}
                  />
                </label>
              </div>
            </div>
          );
        })()}
      </div>

      <label className="luna-privacy-toggle">
        <input
          type="checkbox"
          checked={payload.includeUsaerbap}
          onChange={(e) => patch((p) => ({ ...p, includeUsaerbap: e.target.checked }))}
        />
        <span>
          Incluir totales de USAER/BAP al copiar o imprimir{" "}
          <small>(oculto por defecto; solo la docente decide incluirlo)</small>
        </span>
      </label>

      {expanded && (
        <div className="luna-ficha-full">
          {(!snap.sisatCalculo.fromAlumnos || !snap.sisatProduccion.fromAlumnos) && (
            <section className="luna-ficha-section">
              <h4>SISAT pendiente de captura</h4>
              {!snap.sisatCalculo.fromAlumnos && (
                <div className="luna-triplet-grid">
                  <label className="luna-field">
                    <span>Cálculo · Requiere apoyo</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="0"
                      value={payload.sisatCalculo.apoyo}
                      onChange={(e) =>
                        patch((p) => ({
                          ...p,
                          sisatCalculo: { ...p.sisatCalculo, apoyo: e.target.value },
                        }))
                      }
                    />
                  </label>
                  <label className="luna-field">
                    <span>Cálculo · En desarrollo</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="0"
                      value={payload.sisatCalculo.desarrollo}
                      onChange={(e) =>
                        patch((p) => ({
                          ...p,
                          sisatCalculo: { ...p.sisatCalculo, desarrollo: e.target.value },
                        }))
                      }
                    />
                  </label>
                  <label className="luna-field">
                    <span>Cálculo · Esperado</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="0"
                      value={payload.sisatCalculo.esperado}
                      onChange={(e) =>
                        patch((p) => ({
                          ...p,
                          sisatCalculo: { ...p.sisatCalculo, esperado: e.target.value },
                        }))
                      }
                    />
                  </label>
                </div>
              )}
              {!snap.sisatProduccion.fromAlumnos && (
                <div className="luna-triplet-grid">
                  <label className="luna-field">
                    <span>Expresión oral · Apoyo</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="0"
                      value={payload.expresionOral.apoyo}
                      onChange={(e) =>
                        patch((p) => ({
                          ...p,
                          expresionOral: { ...p.expresionOral, apoyo: e.target.value },
                        }))
                      }
                    />
                  </label>
                  <label className="luna-field">
                    <span>Expresión oral · Desarrollo</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="0"
                      value={payload.expresionOral.desarrollo}
                      onChange={(e) =>
                        patch((p) => ({
                          ...p,
                          expresionOral: { ...p.expresionOral, desarrollo: e.target.value },
                        }))
                      }
                    />
                  </label>
                  <label className="luna-field">
                    <span>Expresión oral · Esperado</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="0"
                      value={payload.expresionOral.esperado}
                      onChange={(e) =>
                        patch((p) => ({
                          ...p,
                          expresionOral: { ...p.expresionOral, esperado: e.target.value },
                        }))
                      }
                    />
                  </label>
                </div>
              )}
            </section>
          )}

          <section className="luna-ficha-section">
            <h4>Calificaciones por campo formativo ({snap.trimesterLabel})</h4>
            <p className="luna-muted luna-note">
              Captura manual en rangos 5–6, 7–8 y 9–10. El promedio de niveles cualitativos 1–4 se
              muestra solo como apoyo y nunca se convierte automáticamente.
            </p>
            <div className="luna-grades-table-wrap">
              <table className="luna-grades-table">
                <thead>
                  <tr>
                    <th>Campo formativo</th>
                    <th>Prom. niveles (1–4 · apoyo)</th>
                    <th>5–6</th>
                    <th>7–8</th>
                    <th>9–10</th>
                  </tr>
                </thead>
                <tbody>
                  {FIELDS.map((field) => {
                    const row = payload.gradesByField[field.id];
                    const levelAvg = formatLevelAverageSupport(snap.levelAveragesByField[field.id]);
                    return (
                      <tr key={field.id}>
                        <td>{field.short}</td>
                        <td className="luna-muted">{levelAvg}</td>
                        {(["r56", "r78", "r910"] as const).map((col) => (
                          <td key={col}>
                            <input
                              type="text"
                              inputMode="numeric"
                              aria-label={`${field.label} rango ${col === "r56" ? "5 a 6" : col === "r78" ? "7 a 8" : "9 a 10"}`}
                              placeholder="0"
                              value={row[col]}
                              onChange={(e) =>
                                patch((p) => ({
                                  ...p,
                                  gradesByField: {
                                    ...p.gradesByField,
                                    [field.id]: { ...p.gradesByField[field.id], [col]: e.target.value },
                                  },
                                }))
                              }
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="luna-ficha-section">
            <h4>Alumnos en riesgo y apoyo requerido ({snap.riskStudents.length})</h4>
            <ul className="luna-risk-list">
              {snap.riskStudents.map((r) => {
                const hasCustomSupport = Object.prototype.hasOwnProperty.call(
                  payload.riskSupportNotes,
                  r.studentId,
                );
                const supportValue = hasCustomSupport
                  ? payload.riskSupportNotes[r.studentId]!
                  : r.suggestedSupport;
                return (
                  <li key={r.studentId} className="luna-risk-item">
                    <div className="luna-risk-head">
                      <strong>
                        N.º {r.listNumber} · {r.name}
                      </strong>
                      <span className="luna-pill is-wait">{r.reasons.join(" · ")}</span>
                    </div>
                    <input
                      type="text"
                      aria-label={`Apoyo requerido para ${r.name}`}
                      placeholder="Escribe el apoyo requerido…"
                      value={supportValue}
                      onChange={(e) =>
                        patch((p) => ({
                          ...p,
                          riskSupportNotes: { ...p.riskSupportNotes, [r.studentId]: e.target.value },
                        }))
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="luna-ficha-section">
            <h4>Fortalezas, áreas de oportunidad y acciones por dimensión</h4>
            <label className="luna-field">
              <span>Fortalezas del grupo</span>
              <textarea
                rows={2}
                value={payload.strengths}
                onChange={(e) => patch((p) => ({ ...p, strengths: e.target.value }))}
              />
            </label>
            <label className="luna-field">
              <span>Áreas de oportunidad</span>
              <textarea
                rows={2}
                value={payload.opportunities}
                onChange={(e) => patch((p) => ({ ...p, opportunities: e.target.value }))}
              />
            </label>
            <label className="luna-field">
              <span>Acciones · Dimensión Aprendizaje</span>
              <input
                type="text"
                placeholder="Ej. Lectura guiada diaria en parejas y banco de palabras"
                value={payload.actions.aprendizaje}
                onChange={(e) =>
                  patch((p) => ({ ...p, actions: { ...p.actions, aprendizaje: e.target.value } }))
                }
              />
            </label>
            <label className="luna-field">
              <span>Acciones · Dimensión Contexto</span>
              <input
                type="text"
                placeholder="Ej. Seguimiento de asistencia con familias y acuerdos de entrega"
                value={payload.actions.contexto}
                onChange={(e) =>
                  patch((p) => ({ ...p, actions: { ...p.actions, contexto: e.target.value } }))
                }
              />
            </label>
            <label className="luna-field">
              <span>Acciones · Dimensión Enseñanza</span>
              <input
                type="text"
                placeholder="Ej. Ajustar consignas paso a paso y tiempos de retroalimentación"
                value={payload.actions.ensenanza}
                onChange={(e) =>
                  patch((p) => ({ ...p, actions: { ...p.actions, ensenanza: e.target.value } }))
                }
              />
            </label>
          </section>
        </div>
      )}

      <div className="luna-doc-actions">
        <span className="luna-muted">Documento sin marca · {snap.moment.cteNote}.</span>
        <div className="luna-doc-btns">
          <button
            type="button"
            className="luna-btn is-ghost is-sm"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? "Contraer ficha" : "Ver ficha completa"}
          </button>
          <button type="button" className="luna-btn is-plain is-sm" onClick={() => void handleCopy()}>
            {copied ? "Copiado" : "Copiar"}
          </button>
          <button type="button" className="luna-btn is-primary is-sm" onClick={handlePrint}>
            Imprimir
          </button>
        </div>
      </div>
    </div>
  );
}

function RezagoCardBody({
  turn,
  payload,
  state,
  handlers,
}: {
  turn: LunaTurn;
  payload: RezagoCardPayload;
  state: GroupState;
  handlers: LunaCardHandlers;
}) {
  const [activeSourceId, setActiveSourceId] = useState<number | null>(1);
  const [copied, setCopied] = useState(false);
  const snap = useMemo(() => computeRezagoSnapshot(state, payload), [state, payload]);

  const patch = (updater: (prev: RezagoCardPayload) => RezagoCardPayload) => {
    handlers.onUpdateRezago?.(turn.id, updater);
  };

  const handleCopy = async () => {
    const text = rezagoToPlainText(state, payload);
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // Clipboard may be unavailable in test contexts.
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const handlePrint = () => {
    const title = `Informe de rezago · ${snap.groupLabel} · ${snap.periodLabel}`;
    printUnbrandedDocument(title, rezagoToPrintHtml(state, payload));
  };

  const CiteButton = ({ id }: { id: number }) => (
    <button
      type="button"
      className={`luna-cite-btn${activeSourceId === id ? " is-active" : ""}`}
      aria-label={`Ver fuente ${id}`}
      onClick={() => setActiveSourceId(id)}
    >
      {id}
    </button>
  );

  return (
    <div
      className="luna-body luna-rezago"
      onBlurCapture={() => handlers.onFlushDocumentFields?.()}
    >
      <div className="luna-rezago-layout">
        {/* White-paper Letter preview sheet (oscuro/16) */}
        <article className="luna-paper-sheet" aria-label="Borrador del informe de rezago">
          <header className="luna-paper-head">
            <h4>Informe de rezago académico</h4>
            <p>
              {snap.schoolLabel} · {snap.groupLabel} · Periodo: {snap.periodLabel} · corte al{" "}
              {snap.cutoffDate}
            </p>
          </header>

          <section className="luna-paper-sec">
            <h5>Lectura</h5>
            <p>
              {snap.lecturaParagraph} <CiteButton id={snap.sourceIds.lectura} />
            </p>
          </section>

          <section className="luna-paper-sec">
            <h5>Escritura</h5>
            {snap.sourceIds.escritura !== null ? (
              <p>
                {snap.escrituraParagraph} <CiteButton id={snap.sourceIds.escritura} />
              </p>
            ) : (
              <p className="luna-paper-gap-note">{snap.escrituraParagraph}</p>
            )}
          </section>

          <section className="luna-paper-sec">
            <h5>Matemáticas</h5>
            {snap.matematicasAuto ? (
              <p>
                {snap.matematicasAuto}{" "}
                {snap.sourceIds.matematicas !== null && (
                  <CiteButton id={snap.sourceIds.matematicas} />
                )}
              </p>
            ) : (
              <p className="luna-paper-gap-note">{REZAGO_GAP_LABELS.matematicasNoAnnex}</p>
            )}
            <input
              type="text"
              className={`luna-paper-gap${payload.manualFields.calculoMental.trim() ? " is-filled" : ""}`}
              aria-label="Resultado de cálculo mental"
              placeholder="[Escribe aquí el resultado de cálculo mental]"
              value={payload.manualFields.calculoMental}
              onChange={(e) =>
                patch((p) => ({
                  ...p,
                  manualFields: { ...p.manualFields, calculoMental: e.target.value },
                }))
              }
            />
          </section>

          <section className="luna-paper-sec">
            <h5>Socioemocional y convivencia</h5>
            <p>
              {snap.socioemocionalAuto} <CiteButton id={snap.sourceIds.socioemocional} />
            </p>
            <input
              type="text"
              className={`luna-paper-gap${payload.manualFields.socioemocional.trim() ? " is-filled" : ""}`}
              aria-label="Observaciones socioemocionales"
              placeholder="[Agrega observaciones socioemocionales si aplica]"
              value={payload.manualFields.socioemocional}
              onChange={(e) =>
                patch((p) => ({
                  ...p,
                  manualFields: { ...p.manualFields, socioemocional: e.target.value },
                }))
              }
            />
          </section>

          <section className="luna-paper-sec">
            <h5>Asistencia y factores familiares</h5>
            <p>
              {snap.asistenciaAuto} <CiteButton id={snap.sourceIds.asistencia} />
            </p>
            <input
              type="text"
              className={`luna-paper-gap${payload.manualFields.factoresFamiliares.trim() ? " is-filled" : ""}`}
              aria-label="Factores familiares"
              placeholder="[Agrega lo que sepas de la familia]"
              value={payload.manualFields.factoresFamiliares}
              onChange={(e) =>
                patch((p) => ({
                  ...p,
                  manualFields: { ...p.manualFields, factoresFamiliares: e.target.value },
                }))
              }
            />
          </section>

          {snap.usaerNote && (
            <section className="luna-paper-sec">
              <h5>Apoyo institucional</h5>
              <p>{snap.usaerNote}</p>
            </section>
          )}

          <section className="luna-paper-sec">
            <h5>Intervención propuesta</h5>
            <textarea
              rows={2}
              className="luna-paper-textarea"
              aria-label="Acciones de intervención propuesta"
              value={payload.manualFields.intervencion}
              onChange={(e) =>
                patch((p) => ({
                  ...p,
                  manualFields: { ...p.manualFields, intervencion: e.target.value },
                }))
              }
            />
          </section>
        </article>

        {/* Source attribution sidebar ("De dónde salió cada dato") */}
        <aside className="luna-rezago-sources" aria-label="De dónde salió cada dato">
          <div className="luna-sources-head">
            <strong>De dónde salió cada dato</strong>
            <small>Toca un número del texto para resaltar su origen. Lo que Luna no sabe queda en ocre.</small>
          </div>
          <ul className="luna-sources-list">
            {snap.sources.map((src) => (
              <li key={src.id}>
                <button
                  type="button"
                  className={`luna-source-item${activeSourceId === src.id ? " is-active" : ""}`}
                  onClick={() => setActiveSourceId(src.id)}
                >
                  <span className="luna-source-num">{src.id}</span>
                  <span>
                    <strong>{src.label}</strong>
                    <small>{src.detail}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <label className="luna-privacy-toggle is-compact">
            <input
              type="checkbox"
              checked={payload.includeUsaerbap}
              onChange={(e) => patch((p) => ({ ...p, includeUsaerbap: e.target.checked }))}
            />
            <span>Incluir USAER/BAP (opt-in)</span>
          </label>
          <div className="luna-rezago-notice">
            <strong>Sin IA.</strong> Armado con plantillas y tus registros reales; revísalo antes de entregarlo.
          </div>
        </aside>
      </div>

      <div className="luna-doc-actions">
        <span className="luna-muted">Hoja carta blanca · sin marca comercial.</span>
        <div className="luna-doc-btns">
          <button type="button" className="luna-btn is-plain is-sm" onClick={() => void handleCopy()}>
            {copied ? "Copiado" : "Copiar"}
          </button>
          <button type="button" className="luna-btn is-primary is-sm" onClick={handlePrint}>
            Imprimir
          </button>
        </div>
      </div>
    </div>
  );
}

export function LunaCard({
  turn,
  state,
  repo,
  activeSplitTurnId,
  handlers,
}: {
  turn: LunaTurn;
  state: GroupState;
  repo: GroupRepository;
  activeSplitTurnId: string | null;
  handlers: LunaCardHandlers;
}) {
  const [secondsLeft, setSecondsLeft] = useState<number>(() => {
    if (!turn.undoExpiresAt || turn.hasDirectControls || turn.undone) return 0;
    return Math.max(0, Math.ceil((turn.undoExpiresAt - Date.now()) / 1000));
  });

  useEffect(() => {
    if (!turn.undoExpiresAt || turn.hasDirectControls || turn.undone) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((turn.undoExpiresAt! - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [turn.undoExpiresAt, turn.hasDirectControls, turn.undone]);

  const meta = STATUS_META[turn.status];
  const isReplaced = turn.status === "replaced";
  const isSelectedForSplit = activeSplitTurnId === turn.id;

  const titleAndSub = useMemo((): { icon: string; title: string; subtitle: string } => {
    const p = turn.payload;
    const groupLabel = formatGroupLabel(state.group);
    if (p.kind === "attendance") {
      return {
        icon: "users",
        title: `Asistencia · ${formatLong(p.date)}`,
        subtitle: [groupLabel, state.group.school].filter(Boolean).join(" · "),
      };
    }
    if (p.kind === "annex") {
      const a = state.annexes.find((x) => x.id === p.annexId);
      return {
        icon: "worksheet",
        title: a?.title ?? `Anexo ${p.annexNumber}`,
        subtitle: `Cronograma · ${formatLong(p.date)}`,
      };
    }
    if (p.kind === "instrument") {
      const inst = state.instruments.find((x) => x.id === p.instrumentId);
      const kindLabel =
        p.instrumentKind === "rubric"
          ? "Rúbrica · 4 niveles"
          : p.instrumentKind === "checklist"
            ? "Lista de cotejo · Sí / No"
            : "Escala valorativa · 4 grados";
      return {
        icon: "document",
        title: inst?.title ?? "Instrumento de evaluación",
        subtitle: `${kindLabel}${inst?.project ? ` · ${inst.project}` : ""}`,
      };
    }
    if (p.kind === "query") {
      return { icon: "users", title: p.title, subtitle: p.subtitle };
    }
    if (p.kind === "settings") {
      return {
        icon: "printer",
        title: "Impresora automática",
        subtitle: "Ajuste aplicado al instante",
      };
    }
    if (p.kind === "import") {
      return {
        icon: "document",
        title: p.scenario === "unreadable" ? "No pude leer el cronograma" : p.fileName,
        subtitle:
          p.scenario === "unreadable"
            ? p.fileName
            : `${p.periodLabel} · ${p.instrumentsCount} de ${p.instrumentsTotal} instrumentos`,
      };
    }
    if (p.kind === "ficha") {
      const m = FICHA_MOMENTS[p.moment];
      return {
        icon: "document",
        title: "Ficha de grupo · Zona escolar",
        subtitle: [groupLabel, state.schoolYear.label ? `ciclo ${state.schoolYear.label}` : "", m.periodRange]
          .filter(Boolean)
          .join(" · "),
      };
    }
    if (p.kind === "rezago") {
      return {
        icon: "document",
        title: `Informe de rezago · ${p.periodLabel}`,
        subtitle: [groupLabel, "borrador editable con fuentes"].filter(Boolean).join(" · "),
      };
    }
    return {
      icon: "sparkles",
      title: "Qué puede hacer Luna",
      subtitle: "Herramientas disponibles para tu grupo",
    };
  }, [turn.payload, state]);

  const showUndo =
    !turn.hasDirectControls &&
    !turn.undone &&
    Boolean(turn.undoOperationId || turn.undoSnapshot) &&
    secondsLeft > 0 &&
    turn.status !== "replaced" &&
    turn.status !== "pending";

  return (
    <article
      className={`luna-card state-${turn.status}${isSelectedForSplit ? " is-split-active" : ""}${turn.undone ? " is-undone" : ""}`}
      aria-label={`${titleAndSub.title} · ${meta.label}`}
    >
      <header className="luna-card-head">
        <span className="luna-card-icon" aria-hidden="true">
          <UiIcon name={titleAndSub.icon as Parameters<typeof UiIcon>[0]["name"]} size={16} />
        </span>
        <div className="luna-card-titles">
          <h3>{titleAndSub.title}</h3>
          <small>{isSelectedForSplit ? "Abierta al lado →" : titleAndSub.subtitle}</small>
        </div>
        <span className={`luna-badge is-${meta.tone}`}>
          <i aria-hidden="true" />
          {turn.undone
            ? "Deshecho"
            : turn.status === "saved" || turn.status === "corrected"
              ? `${meta.label} · ${turn.createdAt}`
              : meta.label}
        </span>
      </header>

      {turn.status === "pending" && turn.payload.kind !== "import" && (
        <div className="luna-pending-banner" role="alert">
          <span>
            Sin conexión · Tus marcas siguen aquí. No cierres esta pestaña mientras se reintenta
            {turn.lastAttemptAt ? ` (último intento ${turn.lastAttemptAt})` : ""}.
          </span>
          <button
            type="button"
            className="luna-btn is-plain is-sm"
            onClick={() => handlers.onRetry(turn.id)}
          >
            Reintentar ahora
          </button>
        </div>
      )}

      {!isReplaced && !turn.undone && (
        <>
          {turn.payload.kind === "attendance" && (
            <AttendanceCardBody
              turn={turn}
              payload={turn.payload}
              state={state}
              repo={repo}
              handlers={handlers}
            />
          )}
          {turn.payload.kind === "annex" && (
            <AnnexCardBody
              turn={turn}
              payload={turn.payload}
              state={state}
              repo={repo}
              handlers={handlers}
            />
          )}
          {turn.payload.kind === "instrument" && (
            <InstrumentCardBody
              turn={turn}
              payload={turn.payload}
              state={state}
              repo={repo}
              handlers={handlers}
            />
          )}
          {turn.payload.kind === "query" && (
            <QueryCardBody payload={turn.payload} onSendFollowUp={handlers.onSendFollowUp} />
          )}
          {turn.payload.kind === "settings" && (
            <SettingsCardBody
              turn={turn}
              payload={turn.payload}
              onRevert={handlers.onRevertPrinter}
            />
          )}
          {turn.payload.kind === "import" && (
            <ImportCardBody turn={turn} payload={turn.payload} handlers={handlers} />
          )}
          {turn.payload.kind === "ficha" && (
            <FichaCardBody turn={turn} payload={turn.payload} state={state} handlers={handlers} />
          )}
          {turn.payload.kind === "rezago" && (
            <RezagoCardBody turn={turn} payload={turn.payload} state={state} handlers={handlers} />
          )}
          {turn.payload.kind === "limits" && (
            <div className="luna-body">
              <p className="luna-muted luna-note">{turn.payload.reason}</p>
              <div className="luna-followups">
                {turn.payload.suggestions.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    className="luna-btn is-ghost is-sm"
                    onClick={() => handlers.onSendFollowUp(s.prompt)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {turn.undoError && (
        <div className="luna-pending-banner" role="alert">
          <span>{turn.undoError}</span>
        </div>
      )}

      {(turn.openTarget || showUndo) && !isReplaced && (
        <footer className="luna-card-foot">
          {turn.openTarget && (
            <button
              type="button"
              className="luna-btn is-ghost is-sm"
              onClick={() =>
                handlers.onOpenSideBySide(turn.openTarget!.view, turn.openTarget!.label, turn.id)
              }
            >
              {turn.openTarget.label}
            </button>
          )}
          {showUndo && (
            <button
              type="button"
              className="luna-btn is-plain is-sm luna-undo-btn"
              onClick={() => handlers.onUndo(turn.id)}
            >
              Deshacer · {secondsLeft} s
            </button>
          )}
        </footer>
      )}
    </article>
  );
}

export type { PrinterPrefs };
