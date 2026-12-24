import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dialog, UiIcon } from "../ui";
import {
  absenceIndex,
  addDays,
  annexCompliance,
  annexDayTally,
  annexStatus,
  attendanceMarkOf,
  attendanceTotals,
  behaviorIn,
  byList,
  clampRange,
  classDaysIn,
  enrolledDuring,
  enrolledOn,
  formatDayShort,
  formatShort,
  isAbsent,
  monthLabel,
  monthName,
  monthOf,
  monthRange,
  monthsIn,
  nextClassDay,
  participationOn,
  participationTotals,
  periodName,
  periodOf,
  previousClassDay,
  schoolYearRange,
  weekday,
  type Annex,
  type AnnexStatus,
  type AttendanceMark,
  type AttendanceStatus,
  type DateRange,
  type ISODate,
  type Student,
} from "./model";
import { pct, useCaptureDate, useGroup, useKept } from "./shared";
import "./bitacora.css";

type Tab = "asistencia" | "participacion" | "conducta" | "anexos";
type AnnexMode = "dia" | "semana" | "mes";
const SUBJECTS = ["Español", "Matemáticas", "Ciencias", "Geografía", "Historia", "Formación cívica", "Artes"];

const norm = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const mondayOf = (date: ISODate) => addDays(date, -((weekday(date) + 6) % 7));
const dayHead = (date: ISODate) => formatDayShort(date).split(" ").slice(0, 2).join(" ");
const savedLabel = () => {
  const now = new Date();
  return `${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`;
};
/** «Anexo 10 · El ciclo del agua» → número y nombre; otros títulos se muestran completos. */
function annexParts(annex: Annex, fallback: number) {
  const m = /^Anexo\s+(\d+)\s*[·:–-]\s*(.+)$/i.exec(annex.title);
  return m ? { n: m[1], name: m[2], numbered: true } : { n: String(fallback), name: annex.title, numbered: false };
}

export function useNarrow(query = "(max-width: 640px)") {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

function useDayStudents(date: string) {
  const { state } = useGroup();
  return state.students.filter((s) => enrolledOn(s, date)).sort(byList);
}

// ------------------------------------------------------------------ marco

/**
 * Los controles de sección, vista y fecha viven en la barra superior de Barro (`topbarSlot`).
 * En celular, o en el panel lateral del chat (sin hueco), se dibujan al inicio de la vista.
 */
export function BitacoraView({ topbarSlot }: { topbarSlot?: HTMLElement | null }) {
  const { state } = useGroup();
  const [tab, setTab] = useKept<Tab>("bitacora:tab", "asistencia");
  const [rawMode, setMode] = useKept<string>("anexos:view", "semana");
  const mode: AnnexMode = rawMode === "dia" || rawMode === "mes" ? rawMode : "semana";
  const [date, setDateRaw] = useCaptureDate();
  const [weekKept, setWeekKept] = useKept<string>("anexos:week", "");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const narrow = useNarrow();

  const setDate = (next: ISODate) => {
    setDateRaw(next);
    setWeekKept("");
  };
  const weekStart = weekKept || mondayOf(date);
  const weekEnd = addDays(weekStart, 4);
  const prevWeek = addDays(weekStart, -7);
  const canPrevWeek = addDays(prevWeek, 4) >= state.schoolYear.start;
  const canNextWeek = addDays(weekStart, 7) <= state.today;

  const dayCount = state.annexes.filter((a) => a.date === date).length;
  const behaviorCount = behaviorIn(state.behavior, monthRange(monthOf(date))).length;

  const bar = (
    <div className="bt-bar bt-scope">
      <Capsule
        label="Secciones de la bitácora"
        value={tab}
        onChange={setTab}
        options={[
          { id: "asistencia", label: "Asistencia" },
          { id: "participacion", label: "Participación" },
          { id: "conducta", label: "Conducta", count: behaviorCount },
          { id: "anexos", label: "Anexos", count: dayCount },
        ]}
      />
      {tab === "anexos" && (
        <Capsule
          label="Vista de anexos"
          value={mode}
          onChange={setMode}
          options={[
            { id: "dia", label: "Día" },
            { id: "semana", label: "Semana" },
            { id: "mes", label: "Mes" },
          ]}
        />
      )}
      {(tab === "asistencia" || tab === "participacion" || (tab === "anexos" && mode === "dia")) && (
        <DayStepper date={date} onChange={setDate} />
      )}
      {tab === "anexos" && mode === "semana" && (
        <Stepper
          label="Semana de anexos"
          prevLabel="Semana anterior"
          nextLabel="Semana siguiente"
          onPrev={canPrevWeek ? () => setWeekKept(prevWeek) : undefined}
          onNext={canNextWeek ? () => setWeekKept(addDays(weekStart, 7)) : undefined}
        >
          {formatShort(weekStart)} – {formatShort(weekEnd)}
        </Stepper>
      )}
    </div>
  );
  const placed =
    topbarSlot === undefined || narrow ? (
      <div className="bt-bar-inline">{bar}</div>
    ) : topbarSlot ? (
      createPortal(bar, topbarSlot)
    ) : null;

  const markSaved = () => setSavedAt(savedLabel());

  return (
    <section className="bt-page bt-scope" aria-label="Bitácora">
      {placed}
      {tab === "asistencia" ? (
        <AttendanceTab date={date} savedAt={savedAt} onSaved={markSaved} />
      ) : tab === "participacion" ? (
        <ParticipationTab date={date} savedAt={savedAt} onSaved={markSaved} />
      ) : tab === "conducta" ? (
        <BehaviorTab />
      ) : mode === "dia" ? (
        <AnnexDay date={date} savedAt={savedAt} onSaved={markSaved} />
      ) : mode === "semana" ? (
        <AnnexWeek date={date} weekStart={weekStart} onSaved={markSaved} />
      ) : (
        <AnnexSummary />
      )}
    </section>
  );
}

export function Capsule<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string; count?: number }[];
  onChange: (id: T) => void;
}) {
  return (
    <div className="bt-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`bt-seg-i${o.id === value ? " is-on" : ""}`}
          aria-pressed={o.id === value}
          aria-label={o.count ? o.label : undefined}
          title={o.count ? `${o.label} · ${o.count}` : undefined}
          onClick={() => onChange(o.id)}
        >
          {o.label}
          {o.count ? (
            <span className="bt-seg-n" aria-hidden="true">
              {o.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

function Stepper({
  label,
  prevLabel,
  nextLabel,
  onPrev,
  onNext,
  children,
}: {
  label: string;
  prevLabel: string;
  nextLabel: string;
  onPrev?: () => void;
  onNext?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="bt-seg bt-stepper" role="group" aria-label={label}>
      <button type="button" className="bt-seg-i bt-seg-icon" aria-label={prevLabel} disabled={!onPrev} onClick={onPrev}>
        <UiIcon name="chevron-left" size={16} />
      </button>
      <span className="bt-seg-label" aria-live="polite">
        {children}
      </span>
      <button type="button" className="bt-seg-i bt-seg-icon" aria-label={nextLabel} disabled={!onNext} onClick={onNext}>
        <UiIcon name="chevron-right" size={16} />
      </button>
    </div>
  );
}

/** Navegador de días capturables: salta fines de semana y días sin clase, nunca pasa de hoy. */
function DayStepper({ date, onChange }: { date: ISODate; onChange: (date: ISODate) => void }) {
  const { state } = useGroup();
  const prev = previousClassDay(date, state.schoolYear);
  const next = nextClassDay(date, state.schoolYear, state.today);
  return (
    <Stepper
      label="Día de captura"
      prevLabel="Día de clase anterior"
      nextLabel="Día de clase siguiente"
      onPrev={prev ? () => onChange(prev) : undefined}
      onNext={next ? () => onChange(next) : undefined}
    >
      {formatDayShort(date)}
    </Stepper>
  );
}

function BtHead({
  title,
  note,
  actions,
  srOnly = false,
}: {
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  srOnly?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className={srOnly ? "bt-head is-sr" : "bt-head"}>
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {note && (
        <span className="bt-note" aria-live="polite">
          {note}
        </span>
      )}
      {actions && <div className="bt-head-actions">{actions}</div>}
    </div>
  );
}

function ReadOnlyPill() {
  const { readOnly } = useGroup();
  return readOnly ? <span className="bt-pill">Solo lectura · ciclo archivado</span> : null;
}

function Kpi({ label, tone, children }: { label: string; tone?: "danger"; children: ReactNode }) {
  return (
    <div className="bt-kpi">
      <div className="bt-kpi-l">{label}</div>
      <div className={`bt-kpi-v${tone ? ` is-${tone}` : ""}`}>{children}</div>
    </div>
  );
}

// ------------------------------------------------------------------ asistencia

const STATUS_KEYS: Record<string, AttendanceStatus> = { a: "present", f: "absent", r: "late" };

function AttendanceTab({ date, savedAt, onSaved }: { date: ISODate; savedAt: string | null; onSaved: () => void }) {
  const { state, repo, readOnly, navigate } = useGroup();
  const students = useDayStudents(date);
  const month = monthRange(monthOf(date));
  const monthToDate: DateRange = { start: month.start, end: month.end < state.today ? month.end : state.today };
  const totals = attendanceTotals(students, state, monthToDate);
  const [query, setQuery] = useState("");
  const list = useRef<HTMLUListElement>(null);

  // Lista abierta: quien no tiene marca está «sin marcar». Cerrada: sin marca = asistió.
  const open = !state.attendanceTaken.includes(date);
  let missing = 0;
  let tardy = 0;
  let unmarked = 0;
  const statusOf = new Map<string, AttendanceMark>();
  for (const s of students) {
    const st = attendanceMarkOf(state, s.id, date);
    statusOf.set(s.id, st);
    if (st === "absent") missing++;
    else if (st === "late") tardy++;
    else if (st === "pending") unmarked++;
  }
  const presentCount = students.length - missing - unmarked;
  const byId = new Map(totals.rows.map((r) => [r.studentId, r]));
  const worst = totals.rows
    .filter((r) => r.absent >= 2)
    .sort((a, b) => b.absent - a.absent || (students.find((s) => s.id === a.studentId)!.listNumber - students.find((s) => s.id === b.studentId)!.listNumber))[0];
  const worstStudent = worst && students.find((s) => s.id === worst.studentId);
  // «Para atender»: quien lleva 2 o más faltas en el mes; si no hay, un anexo del día que quedó sin registrar.
  const pendingAnnex = state.annexes
    .filter((a) => a.date === date)
    .map((a) => ({ annex: a, pending: annexDayTally(a, students, state.annexMarks, state.attendance).pending }))
    .find((x) => x.pending > 0);
  const attention = worst && worstStudent
    ? `${worstStudent.name} lleva ${worst.absent} faltas este mes`
    : pendingAnnex
      ? `${pendingAnnex.annex.title} tiene ${pendingAnnex.pending} ${pendingAnnex.pending === 1 ? "alumno" : "alumnos"} sin registrar`
      : null;
  const complete = () => {
    if (readOnly) return;
    repo.completeAttendance(date);
    onSaved();
  };
  const visible = query.trim() ? students.filter((s) => norm(s.name).includes(norm(query.trim()))) : students;

  const set = (s: Student, status: AttendanceStatus) => {
    if (readOnly) return;
    repo.setAttendanceStatus(s.id, date, status);
    onSaved();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement;
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-bt-row]") ?? []);
    if (target.matches("input[data-bt-search]")) {
      if (e.key === "ArrowDown" && rows[0]) {
        e.preventDefault();
        rows[0].focus();
      } else if (e.key === "Escape") setQuery("");
      return;
    }
    if (target.closest("input, select, textarea, [contenteditable]")) return;
    const current = rows.findIndex((r) => r.contains(document.activeElement));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!rows.length) return;
      e.preventDefault();
      const next = e.key === "ArrowDown" ? Math.min(current + 1, rows.length - 1) : Math.max(current - 1, 0);
      rows[next].focus();
      return;
    }
    const status = STATUS_KEYS[e.key.toLowerCase()];
    if (status && current >= 0 && visible[current]) {
      e.preventDefault();
      set(visible[current], status);
    }
  };

  return (
    <div className="bt-body" onKeyDown={onKeyDown}>
      <BtHead
        title="Asistencia"
        note={
          open
            ? savedAt
              ? `Guardado a las ${savedAt}`
              : "Marca a quien faltó o llegó con retardo, o cierra la lista con «Todos los demás asistieron»"
            : savedAt
              ? `Lista completa · Guardado a las ${savedAt}`
              : "Lista completa"
        }
        actions={
          <>
            <ReadOnlyPill />
            {open && !readOnly && students.length > 0 && (
              <button type="button" className="bt-btn is-outline" onClick={complete}>
                Todos los demás asistieron
              </button>
            )}
          </>
        }
      />
      <div className="bt-kpis">
        <Kpi label="Asistieron">
          {presentCount}
          <small>/{students.length}</small>
          {unmarked > 0 && <span className="bt-kpi-sub">{unmarked} sin marcar</span>}
          {tardy > 0 && <span className="bt-kpi-sub">{tardy} con retardo</span>}
        </Kpi>
        <Kpi label="Faltaron" tone={missing ? "danger" : undefined}>
          {missing}
        </Kpi>
        <Kpi label={`Asistencia de ${monthName(monthOf(date)).toLowerCase()}`}>
          {totals.group.rate === null ? "—" : (totals.group.rate * 100).toFixed(1)}
          {totals.group.rate !== null && <small> %</small>}
        </Kpi>
        {attention && (
          <div className="bt-kpi is-alert">
            <div className="bt-kpi-l">
              <UiIcon name="alert" size={14} /> Para atender
            </div>
            <p className="bt-alert-text">{attention}</p>
          </div>
        )}
      </div>
      <div className="bt-card bt-listwrap">
        {students.length === 0 ? (
          <div className="bt-empty">
            <p>Este grupo aún no tiene alumnos.</p>
            {!readOnly && (
              <button type="button" className="bt-btn is-primary" onClick={() => navigate("alumnos")}>
                Agregar alumnos
              </button>
            )}
          </div>
        ) : visible.length === 0 ? (
          <p className="bt-empty">Ningún alumno coincide con «{query}».</p>
        ) : (
          <ul className="bt-list" ref={list} aria-label={`Asistencia del ${formatDayShort(date)}`}>
            {visible.map((s) => {
              const status = statusOf.get(s.id)!;
              const row = byId.get(s.id)!;
              return (
                <li
                  key={s.id}
                  data-bt-row
                  tabIndex={-1}
                  className={`bt-row${status === "absent" ? " is-absent" : ""}`}
                >
                  <span className="bt-n">{s.listNumber}</span>
                  <span
                    className="bt-name"
                    title={`${monthName(monthOf(date))}: ${row.present} asistencias · ${row.absent} faltas · ${row.late} retardos`}
                  >
                    {s.name}
                  </span>
                  {status === "pending" && <span className="gp-sr">Sin marcar</span>}
                  <div className="bt-pick" role="group" aria-label={`Asistencia de ${s.name}`}>
                    <button
                      type="button"
                      disabled={readOnly}
                      className={status === "present" ? "is-on is-ok" : ""}
                      aria-pressed={status === "present"}
                      onClick={() => set(s, "present")}
                    >
                      Asistió
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      className={status === "absent" ? "is-on is-no" : ""}
                      aria-pressed={status === "absent"}
                      onClick={() => set(s, "absent")}
                    >
                      Faltó
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      className={status === "late" ? "is-on is-late" : ""}
                      aria-pressed={status === "late"}
                      onClick={() => set(s, "late")}
                    >
                      Retardo
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {students.length > 0 && <div className="bt-hint">
        <UiIcon name="search" size={15} />
        <input
          data-bt-search
          type="search"
          className="bt-hint-input"
          placeholder="Buscar"
          aria-label="Buscar alumno"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="bt-hint-keys">↑↓ moverte · A asistió · F faltó · R retardo</span>
      </div>}
    </div>
  );
}

// ------------------------------------------------------------------ participación

function ParticipationTab({ date, savedAt, onSaved }: { date: ISODate; savedAt: string | null; onSaved: () => void }) {
  const { state, repo, readOnly } = useGroup();
  const absent = absenceIndex(state.attendance);
  const present = useDayStudents(date).filter((s) => !isAbsent(absent, s.id, date));
  const month = participationTotals(present, state.participation, monthRange(monthOf(date)));
  const today = present.map((s) => participationOn(state.participation, s.id, date));
  const bump = (id: string, delta: 1 | -1) => {
    repo.bumpParticipation(id, date, delta);
    onSaved();
  };
  return (
    <div className="bt-body">
      <BtHead
        title="Participación"
        note={savedAt ? `Guardado a las ${savedAt}` : "Un toque = una participación · Quienes faltaron no aparecen"}
        actions={<ReadOnlyPill />}
      />
      <div className="bt-kpis">
        <Kpi label="Participaciones hoy">{today.reduce((a, b) => a + b, 0)}</Kpi>
        <Kpi label="Sin participar">{today.filter((n) => n === 0).length}</Kpi>
        <Kpi label={`Participaciones de ${monthName(monthOf(date)).toLowerCase()}`}>{month.total}</Kpi>
      </div>
      <div className="bt-card bt-listwrap">
        <ul className="bt-list" aria-label={`Participación del ${formatDayShort(date)}`}>
          {present.map((s, i) => (
            <li key={s.id} className="bt-row">
              <span className="bt-n">{s.listNumber}</span>
              <span className="bt-name">{s.name}</span>
              <span className="bt-month" title="Participaciones este mes">
                {month.per.get(s.id)} <span aria-hidden="true">mes</span>
                <span className="gp-sr"> este mes</span>
              </span>
              <div className="bt-count">
                <button
                  type="button"
                  className="bt-count-minus"
                  aria-label={`Quitar una participación a ${s.name}`}
                  disabled={readOnly || today[i] === 0}
                  onClick={() => bump(s.id, -1)}
                >
                  <UiIcon name="minus" size={14} />
                </button>
                <span className="bt-count-value" aria-label={`${today[i]} participaciones`}>
                  {today[i]}
                </span>
                <button
                  type="button"
                  className="bt-count-plus"
                  aria-label={`Sumar una participación a ${s.name}`}
                  disabled={readOnly}
                  onClick={() => bump(s.id, 1)}
                >
                  +1
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <p className="bt-foot">La participación alimenta los resúmenes del grupo; no forma parte de la entrega mensual.</p>
    </div>
  );
}

// ------------------------------------------------------------------ conducta

function BehaviorTab() {
  const { state, repo, readOnly } = useGroup();
  const [captureDate] = useCaptureDate();
  const months = monthsIn({ start: state.schoolYear.start, end: state.today });
  const [month, setMonth] = useKept("conducta:month", monthOf(state.today));
  const [who, setWho] = useKept("conducta:who", "");
  const active = state.students.filter((s) => enrolledOn(s, state.today)).sort(byList);
  const [studentId, setStudentId] = useState("");
  const [date, setDate] = useState(captureDate);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const ids = { student: useId(), date: useId(), note: useId(), who: useId(), month: useId() };
  const notes = behaviorIn(state.behavior, monthRange(month)).filter((n) => !who || n.studentId === who);
  const name = (id: string) => state.students.find((s) => s.id === id)?.name ?? "";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!studentId || !note.trim()) {
      setError("Elige un alumno y describe qué pasó.");
      return;
    }
    if (date > state.today || date < state.schoolYear.start) {
      setError("La fecha debe estar dentro del ciclo y no después de hoy.");
      return;
    }
    repo.addBehaviorNote(studentId, date, note);
    setNote("");
    setStudentId("");
    setError("");
    setMonth(monthOf(date));
  };
  return (
    <div className="bt-body">
      <BtHead
        title="Conducta"
        note="Solo cosas a mejorar · Fechadas para la entrega mensual y el seguimiento"
        actions={
          <>
            <ReadOnlyPill />
            <label className="gp-sr" htmlFor={ids.who}>
              Filtrar por alumno
            </label>
            <select id={ids.who} className="bt-select" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Todos los alumnos</option>
              {active.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.listNumber}. {s.name}
                </option>
              ))}
            </select>
            <label className="gp-sr" htmlFor={ids.month}>
              Filtrar por mes
            </label>
            <select id={ids.month} className="bt-select" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </>
        }
      />
      <div className="bt-split">
        <div className="bt-card bt-main">
          <h2 className="bt-card-title">
            {monthLabel(month)} · {notes.length} {notes.length === 1 ? "registro" : "registros"}
          </h2>
          {notes.length === 0 ? (
            <p className="bt-empty">Sin registros a mejorar en {monthName(month).toLowerCase()}.</p>
          ) : (
            <ul className="bt-events">
              {notes.map((n) => (
                <li key={n.id}>
                  <div className="bt-event-head">
                    <strong>{name(n.studentId)}</strong>
                    <time dateTime={n.date}>{formatDayShort(n.date)}</time>
                  </div>
                  <p>{n.note}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
        <form className="bt-card bt-side" onSubmit={submit}>
          <h2 className="bt-card-title">Registrar cosa a mejorar</h2>
          <div className="bt-form">
            <label htmlFor={ids.student}>Alumno</label>
            <select
              id={ids.student}
              className="bt-input"
              value={studentId}
              disabled={readOnly}
              onChange={(e) => setStudentId(e.target.value)}
            >
              <option value="">Elige un alumno…</option>
              {active.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <label htmlFor={ids.date}>Fecha</label>
            <input
              id={ids.date}
              className="bt-input"
              type="date"
              value={date}
              min={state.schoolYear.start}
              max={state.today}
              disabled={readOnly}
              onChange={(e) => setDate(e.target.value)}
            />
            <label htmlFor={ids.note}>Qué pasó</label>
            <textarea
              id={ids.note}
              className="bt-input is-area"
              rows={4}
              placeholder="Descripción breve…"
              value={note}
              disabled={readOnly}
              onChange={(e) => setNote(e.target.value)}
            />
            {error && (
              <p className="gp-error" role="alert">
                {error}
              </p>
            )}
            <div className="bt-form-actions">
              <button
                type="button"
                className="bt-btn is-plain"
                disabled={readOnly}
                onClick={() => {
                  setNote("");
                  setStudentId("");
                  setError("");
                }}
              >
                Cancelar
              </button>
              <button type="submit" className="bt-btn is-primary" disabled={readOnly}>
                Registrar
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ anexos

const STATUS_LABEL: Record<AnnexStatus, string> = {
  done: "Cumplió",
  notDone: "No cumplió",
  pending: "Sin registrar",
  absent: "No asistió",
};
const nextMark = (status: AnnexStatus): boolean | null => (status === "pending" ? true : status === "done" ? false : null);

function Mark({ status }: { status: AnnexStatus | null }) {
  return (
    <span className={`bt-mark is-${status ?? "none"}`} aria-hidden="true">
      {status === "done" ? <UiIcon name="check" size={12} /> : status === "notDone" ? <UiIcon name="close" size={12} /> : status === "absent" ? "F" : null}
    </span>
  );
}

function AddAnnexButton({ date, onClick, className = "bt-btn is-dashed" }: { date: ISODate; onClick: () => void; className?: string }) {
  const { state, readOnly } = useGroup();
  if (readOnly) return null;
  return (
    <button type="button" className={className} onClick={onClick}>
      + Agregar anexo {date === state.today ? "de hoy" : "del día"}
    </button>
  );
}

function AnnexDay({ date, savedAt, onSaved }: { date: ISODate; savedAt: string | null; onSaved: () => void }) {
  const { state, repo, readOnly } = useGroup();
  const students = useDayStudents(date);
  const absent = absenceIndex(state.attendance);
  const dayAnnexes = state.annexes.filter((a) => a.date === date);
  const [selected, setSelected] = useKept<string>("anexos:selected", "");
  const annex = dayAnnexes.find((a) => a.id === selected) ?? dayAnnexes[0];
  const [adding, setAdding] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const setMark = (annexId: string, studentId: string, done: boolean | null) => {
    repo.setAnnexMark(annexId, studentId, done);
    onSaved();
  };
  return (
    <div className="bt-body">
      <BtHead
        title="Anexos"
        note={savedAt ? `Guardado a las ${savedAt}` : "Registra los anexos del día · Quienes faltaron se excluyen automáticamente"}
        actions={<ReadOnlyPill />}
      />
      <div className="bt-split">
        <div className="bt-side bt-annex-list">
          <h2 className="bt-cap">{date === state.today ? "Anexos de hoy" : `Anexos del ${formatDayShort(date)}`}</h2>
          {dayAnnexes.map((a) => {
            const t = annexDayTally(a, students, state.annexMarks, state.attendance);
            const counted = t.done + t.notDone + t.pending;
            return (
              <div key={a.id} className={`bt-annex-card${a.id === annex?.id ? " is-on" : ""}`}>
                <button type="button" className="bt-annex-select" aria-pressed={a.id === annex?.id} onClick={() => setSelected(a.id)}>
                  {a.title}
                </button>
                <p className="bt-sub">
                  {a.subject ?? "Sin materia"}
                  {a.driveUrl && (
                    <>
                      {" · "}
                      <a href={a.driveUrl} target="_blank" rel="noreferrer noopener">
                        Drive ↗
                      </a>
                    </>
                  )}
                </p>
                <div className="bt-bar-fill" aria-hidden="true">
                  <span style={{ width: `${counted ? (t.done / counted) * 100 : 0}%` }} />
                </div>
                <p className="bt-sub">
                  {t.done + t.notDone === 0 ? "Sin registrar" : `${t.done} cumplieron · ${t.notDone} no · ${t.pending} pendientes`}
                </p>
              </div>
            );
          })}
          <AddAnnexButton date={date} onClick={() => setAdding(true)} />
          <p className="bt-foot">Al agregar: título, materia y link de Drive (opcional). Puedes repetir uno de días anteriores.</p>
        </div>
        <div className="bt-main">
          {!annex ? (
            <div className="bt-card">
              <p className="bt-empty">Aún no hay anexos este día. Agrega el primero para registrar quién cumplió.</p>
            </div>
          ) : (
            <>
              <div className="bt-subhead">
                <h2>{annex.title}</h2>
                <div className="bt-head-actions">
                  <button
                    type="button"
                    className="bt-btn is-glass"
                    disabled={readOnly}
                    onClick={() => {
                      repo.markAllDone(annex.id);
                      onSaved();
                    }}
                  >
                    ✓ Todos cumplieron
                  </button>
                  <span className="bt-sub">y luego toca a quien no</span>
                </div>
              </div>
              <div className="bt-card bt-listwrap">
                <ul className="bt-list" aria-label={`Alumnos · ${annex.title}`}>
                  {students.map((s) => {
                    const status = annexStatus(annex, s, state.annexMarks, absent)!;
                    const mark = state.annexMarks.find((m) => m.annexId === annex.id && m.studentId === s.id);
                    return (
                      <li key={s.id} className="bt-row">
                        <span className="bt-n">{s.listNumber}</span>
                        <span className={`bt-name${status === "absent" ? " is-muted" : ""}`}>{s.name}</span>
                        <button
                          type="button"
                          className={`bt-state is-${status}`}
                          disabled={readOnly || status === "absent"}
                          aria-label={`${s.name}: ${STATUS_LABEL[status]}`}
                          onClick={() => setMark(annex.id, s.id, nextMark(status))}
                        >
                          <Mark status={status} />
                          <span>
                            {STATUS_LABEL[status]}
                            {mark?.note ? " · nota" : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <p className="bt-foot">
                Toca para cambiar: sin registrar → cumplió → no cumplió.{" "}
                <button type="button" className="bt-link" disabled={readOnly} onClick={() => setNoteFor("")}>
                  Agregar nota a un alumno
                </button>
              </p>
            </>
          )}
        </div>
      </div>
      {adding && (
        <AddAnnexDialog
          date={date}
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            setSelected(id);
            setAdding(false);
          }}
        />
      )}
      {noteFor !== null && annex && <AnnexNoteDialog annex={annex} onClose={() => setNoteFor(null)} />}
    </div>
  );
}

/** Semana: alumnos por días, con los anexos de cada día como columnas y el anexo elegido a la derecha. */
function AnnexWeek({ date, weekStart, onSaved }: { date: ISODate; weekStart: ISODate; onSaved: () => void }) {
  const { state, repo, readOnly } = useGroup();
  const range: DateRange = { start: weekStart, end: addDays(weekStart, 4) };
  const days = classDaysIn(range, state.schoolYear).map((d) => ({ date: d, annexes: state.annexes.filter((a) => a.date === d) }));
  const weekAnnexes = days.flatMap((d) => d.annexes);
  const students = state.students.filter((s) => enrolledDuring(s, range)).sort(byList);
  const absent = absenceIndex(state.attendance);
  const [selected, setSelected] = useKept<string>("anexos:selected", "");
  const annex = weekAnnexes.find((a) => a.id === selected) ?? weekAnnexes.find((a) => a.date === date) ?? weekAnnexes[0];
  const [adding, setAdding] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);

  const monthKey = monthOf(days.at(-1)?.date ?? weekStart);
  const monthSoFar = clampRange(monthRange(monthKey), { start: state.schoolYear.start, end: state.today });
  const monthRates = new Map(
    annexCompliance(students, state.annexes, state.annexMarks, state.attendance, monthSoFar, state.schoolYear).rows.map((r) => [r.studentId, r.rate]),
  );

  const setMark = (annexId: string, studentId: string, done: boolean | null) => {
    repo.setAnnexMark(annexId, studentId, done);
    onSaved();
  };

  const index = annex ? weekAnnexes.indexOf(annex) : -1;
  const parts = annex ? annexParts(annex, index + 1) : null;
  const next = index >= 0 ? weekAnnexes[index + 1] : undefined;
  const nextParts = next ? annexParts(next, index + 2) : null;
  const tally = annex ? annexDayTally(annex, students, state.annexMarks, state.attendance) : null;
  const failed = annex ? students.filter((s) => annexStatus(annex, s, state.annexMarks, absent) === "notDone") : [];
  const numberOf = new Map(weekAnnexes.map((a, i) => [a.id, annexParts(a, i + 1).n]));

  return (
    <div className="bt-body">
      <BtHead title="Anexos" srOnly />
      {weekAnnexes.length === 0 ? (
        <div className="bt-card bt-emptycard">
          <p className="bt-empty">No hay anexos esta semana. Agrega el primero para registrar quién cumplió.</p>
          <AddAnnexButton date={date} onClick={() => setAdding(true)} />
        </div>
      ) : (
        <div className="bt-split is-week">
          <div className="bt-card bt-gridcard">
            <table className="bt-week">
              <caption className="gp-sr">
                Cumplimiento de anexos · {formatShort(range.start)} – {formatShort(range.end)}
              </caption>
              <thead>
                <tr>
                  <th className="bt-wk-name" rowSpan={2} scope="col">
                    Alumno
                  </th>
                  {days.map((d) => (
                    <th key={d.date} scope="colgroup" colSpan={Math.max(d.annexes.length, 1)} className="bt-wk-day">
                      {dayHead(d.date)}
                    </th>
                  ))}
                  <th className="bt-wk-month" rowSpan={2} scope="col">
                    Mes
                  </th>
                </tr>
                <tr>
                  {days.flatMap((d) =>
                    d.annexes.length ? (
                      d.annexes.map((a) => (
                        <th key={a.id} scope="col" className="bt-wk-annex">
                          <button
                            type="button"
                            className={`bt-badge${a.id === annex?.id ? " is-on" : ""}`}
                            aria-pressed={a.id === annex?.id}
                            aria-label={`Anexo ${numberOf.get(a.id)}, ${formatDayShort(a.date)}`}
                            title={a.title}
                            onClick={() => setSelected(a.id)}
                          >
                            {numberOf.get(a.id)}
                          </button>
                        </th>
                      ))
                    ) : (
                      <th key={d.date} scope="col" className="bt-wk-annex is-none">
                        <span aria-label="Sin anexos">—</span>
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {students.map((s) => {
                  const rate = monthRates.get(s.id) ?? null;
                  return (
                    <tr key={s.id}>
                      <th scope="row" className="bt-wk-name">
                        <span className="bt-n">{s.listNumber}</span>
                        {s.name}
                      </th>
                      {days.flatMap((d) =>
                        d.annexes.length
                          ? d.annexes.map((a) => {
                              const status = annexStatus(a, s, state.annexMarks, absent);
                              return (
                                <td key={a.id} className={a.id === annex?.id ? "is-sel" : undefined}>
                                  {status && (
                                    <button
                                      type="button"
                                      className="bt-cell"
                                      disabled={readOnly || status === "absent"}
                                      aria-label={`${s.name}, anexo ${numberOf.get(a.id)}: ${STATUS_LABEL[status]}`}
                                      onClick={() => setMark(a.id, s.id, nextMark(status))}
                                    >
                                      <Mark status={status} />
                                    </button>
                                  )}
                                </td>
                              );
                            })
                          : [<td key={d.date} />],
                      )}
                      <td className={`bt-wk-month${rate !== null && rate < 0.9 ? " is-low" : ""}`}>{pct(rate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {annex && parts && tally && (
            <aside className="bt-panel" aria-label="Detalle del anexo">
              <div>
                <p className="bt-cap">
                  {formatDayShort(annex.date).toUpperCase()}
                  {parts.numbered ? ` · ANEXO ${parts.n}` : ""}
                </p>
                <h2 className="bt-serif">{parts.name}</h2>
                {annex.subject && <p className="bt-sub">{annex.subject}</p>}
              </div>
              <div className="bt-tiles">
                <div className="bt-tile is-ok">
                  <b>{tally.done}</b>
                  <span>cumplieron</span>
                </div>
                <div className="bt-tile is-no">
                  <b>{tally.notDone}</b>
                  <span>no</span>
                </div>
                <div className="bt-tile">
                  <b>{tally.absent}</b>
                  <span>faltaron</span>
                </div>
              </div>
              {tally.pending > 0 && <p className="bt-sub">{tally.pending} sin registrar</p>}
              {failed.length > 0 && (
                <div>
                  <h3 className="bt-label">No lo hicieron</h3>
                  <ul className="bt-failed">
                    {failed.map((s) => (
                      <li key={s.id}>
                        <Mark status="notDone" />
                        {s.name}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="bt-panel-actions">
                <button
                  type="button"
                  className="bt-btn is-glass"
                  disabled={readOnly}
                  onClick={() => {
                    repo.markAllDone(annex.id);
                    onSaved();
                  }}
                >
                  ✓ Todos cumplieron
                </button>
                <button type="button" className="bt-link" disabled={readOnly} onClick={() => setNoteFor("")}>
                  Agregar nota a un alumno
                </button>
                {annex.driveUrl && (
                  <a className="bt-btn is-plain" href={annex.driveUrl} target="_blank" rel="noreferrer noopener">
                    Ver en el cuadernillo
                  </a>
                )}
                {next && nextParts && (
                  <button type="button" className="bt-btn is-primary" onClick={() => setSelected(next.id)}>
                    {nextParts.numbered ? `Pasar al anexo ${nextParts.n}` : "Pasar al siguiente anexo"}
                  </button>
                )}
                <AddAnnexButton date={date} onClick={() => setAdding(true)} />
              </div>
            </aside>
          )}
        </div>
      )}
      {adding && (
        <AddAnnexDialog
          date={date}
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            setSelected(id);
            setAdding(false);
          }}
        />
      )}
      {noteFor !== null && annex && <AnnexNoteDialog annex={annex} onClose={() => setNoteFor(null)} />}
    </div>
  );
}

function AddAnnexDialog({ date, onClose, onAdded }: { date: string; onClose: () => void; onAdded: (id: string) => void }) {
  const { state, repo } = useGroup();
  const previous = [...new Map(state.annexes.filter((a) => a.date < date).reverse().map((a) => [a.title, a])).values()].slice(0, 12);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [driveUrl, setDriveUrl] = useState("");
  const [error, setError] = useState("");
  const ids = { repeat: useId(), title: useId(), subject: useId(), url: useId() };
  const repeat = (id: string) => {
    const a = previous.find((x) => x.id === id);
    if (!a) return;
    setTitle(a.title);
    setSubject(a.subject ?? "");
    setDriveUrl(a.driveUrl ?? "");
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Escribe el título del anexo.");
      return;
    }
    if (driveUrl.trim() && !/^https:\/\//.test(driveUrl.trim())) {
      setError("El link debe empezar con https://");
      return;
    }
    onAdded(repo.addAnnex(date, { title, subject, driveUrl }));
  };
  return (
    <Dialog title="Agregar anexo" onClose={onClose} className="gp-dialog">
      <form className="gp-form-body" onSubmit={submit}>
        <h2 className="gp-dialog-title">Agregar anexo · {formatDayShort(date)}</h2>
        {previous.length > 0 && (
          <>
            <label htmlFor={ids.repeat}>Repetir uno anterior (opcional)</label>
            <select id={ids.repeat} className="gp-input" defaultValue="" onChange={(e) => repeat(e.target.value)}>
              <option value="">Elige un anexo anterior…</option>
              {previous.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title} · {formatShort(a.date)}
                </option>
              ))}
            </select>
          </>
        )}
        <label htmlFor={ids.title}>Título</label>
        <input id={ids.title} className="gp-input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        <label htmlFor={ids.subject}>Materia</label>
        <select id={ids.subject} className="gp-input" value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">Sin materia</option>
          {SUBJECTS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label htmlFor={ids.url}>Link de Google Drive (opcional)</label>
        <input
          id={ids.url}
          className="gp-input"
          type="url"
          inputMode="url"
          placeholder="https://drive.google.com/…"
          value={driveUrl}
          onChange={(e) => setDriveUrl(e.target.value)}
        />
        {error && (
          <p className="gp-error" role="alert">
            {error}
          </p>
        )}
        <div className="gp-two">
          <button type="button" className="gp-btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="gp-btn is-primary">
            Agregar
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function AnnexNoteDialog({ annex, onClose }: { annex: Annex; onClose: () => void }) {
  const { state, repo } = useGroup();
  const absent = absenceIndex(state.attendance);
  const marked = state.students
    .filter((s) => {
      const status = annexStatus(annex, s, state.annexMarks, absent);
      return status === "done" || status === "notDone";
    })
    .sort(byList);
  const [studentId, setStudentId] = useState(marked[0]?.id ?? "");
  const mark = state.annexMarks.find((m) => m.annexId === annex.id && m.studentId === studentId);
  const [note, setNote] = useState(mark?.note ?? "");
  const ids = { student: useId(), note: useId() };
  return (
    <Dialog title="Nota del anexo" onClose={onClose} className="gp-dialog">
      <form
        className="gp-form-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (mark) repo.setAnnexMark(annex.id, studentId, mark.done, note);
          onClose();
        }}
      >
        <h2 className="gp-dialog-title">Nota · {annex.title}</h2>
        {marked.length === 0 ? (
          <p className="gp-muted">Primero marca si el alumno cumplió o no.</p>
        ) : (
          <>
            <label htmlFor={ids.student}>Alumno</label>
            <select
              id={ids.student}
              className="gp-input"
              value={studentId}
              onChange={(e) => {
                setStudentId(e.target.value);
                setNote(state.annexMarks.find((m) => m.annexId === annex.id && m.studentId === e.target.value)?.note ?? "");
              }}
            >
              {marked.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <label htmlFor={ids.note}>Nota (opcional)</label>
            <textarea id={ids.note} className="gp-input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </>
        )}
        <div className="gp-two">
          <button type="button" className="gp-btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="gp-btn is-primary" disabled={!mark}>
            Guardar nota
          </button>
        </div>
      </form>
    </Dialog>
  );
}

type Scope = "mes" | "trimestre" | "ciclo";
export function useScopeRange(scope: Scope): { range: DateRange; label: string } {
  const { state } = useGroup();
  const period = periodOf(state.today, state.schoolYear);
  if (scope === "mes") return { range: monthRange(monthOf(state.today)), label: monthName(monthOf(state.today)) };
  if (scope === "trimestre" && period) return { range: period, label: periodName(period.n) };
  return { range: schoolYearRange(state.schoolYear), label: "Todo el ciclo" };
}

/** Mes: cumplimiento por alumno en el periodo elegido (antes «Resumen»). */
function AnnexSummary() {
  const { state } = useGroup();
  const [scope, setScope] = useKept<Scope>("anexos:scope", "trimestre");
  const [all, setAll] = useState(false);
  const { range, label } = useScopeRange(scope);
  const period = periodOf(state.today, state.schoolYear);
  const students = state.students.filter((s) => enrolledDuring(s, range));
  const { annexes, rows } = annexCompliance(students, state.annexes, state.annexMarks, state.attendance, range, state.schoolYear);
  const sorted = rows.slice().sort((a, b) => (a.rate ?? 2) - (b.rate ?? 2));
  const recent = annexes.slice().reverse();
  const byId = new Map(state.students.map((s) => [s.id, s]));
  return (
    <div className="bt-body">
      <BtHead
        title="Anexos"
        note="Una fila por alumno · Ordenado por menor cumplimiento (umbral 80 %)"
        actions={
          <Capsule
            label="Periodo del resumen"
            value={scope}
            onChange={setScope}
            options={[
              { id: "mes", label: monthName(monthOf(state.today)) },
              { id: "trimestre", label: period ? periodName(period.n) : "Trimestre" },
              { id: "ciclo", label: "Todo el ciclo" },
            ]}
          />
        }
      />
      <div className="bt-split">
        <div className="bt-card bt-main bt-tablecard">
          <table className="bt-table">
            <caption className="gp-sr">Cumplimiento de anexos · {label}</caption>
            <thead>
              <tr>
                <th className="bt-th-n">#</th>
                <th>Nombre</th>
                <th>Cumplimiento</th>
                <th className="bt-c">Cumplió</th>
                <th className="bt-c">No cumplió</th>
                <th className="bt-c">No asistió</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const s = byId.get(r.studentId)!;
                const low = r.rate !== null && r.rate < 0.8;
                return (
                  <tr key={r.studentId}>
                    <td className="bt-th-n">{s.listNumber}</td>
                    <td>
                      {s.name}
                      {s.leftOn && <span className="bt-tag">Baja</span>}
                    </td>
                    <td>
                      <span className={`bt-meter${low ? " is-low" : ""}`}>
                        <span className="bt-bar-fill">
                          <span style={{ width: `${(r.rate ?? 0) * 100}%` }} />
                        </span>
                        <b>{pct(r.rate)}</b>
                      </span>
                    </td>
                    <td className="bt-c">{r.done}</td>
                    <td className="bt-c">{r.notDone}</td>
                    <td className="bt-c is-muted">{r.absent}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <aside className="bt-card bt-side">
          <h2 className="bt-card-title">
            Anexos · {label} <span className="bt-sub">{annexes.length}</span>
          </h2>
          <dl className="bt-kv">
            {(all ? recent : recent.slice(0, 5)).map((a) => {
              const t = annexDayTally(a, students, state.annexMarks, state.attendance);
              return (
                <div key={a.id}>
                  <dt>
                    {a.title} · {formatShort(a.date)}
                  </dt>
                  <dd>{pct(t.rate)}</dd>
                </div>
              );
            })}
          </dl>
          {recent.length > 5 && (
            <div className="bt-card-foot">
              <button type="button" className="bt-btn is-plain is-block" onClick={() => setAll(!all)}>
                {all ? "Ver menos" : "Ver todos"}
              </button>
            </div>
          )}
          <p className="bt-foot bt-pad">En la Entrega del mes sale la tabla día por día, dividida por semanas para que quepa en hoja Carta.</p>
        </aside>
      </div>
    </div>
  );
}
