import { useId, useState, type FormEvent } from "react";
import { Dialog, UiIcon } from "../ui";
import {
  absenceIndex,
  annexCompliance,
  annexDayTally,
  annexStatus,
  attendanceStatusOf,
  attendanceTotals,
  behaviorIn,
  byList,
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
  participationOn,
  participationTotals,
  periodName,
  periodOf,
  schoolYearRange,
  shortName,
  type Annex,
  type AnnexStatus,
  type DateRange,
} from "./model";
import { DateNav, PageHead, SavedPill, Tabs, pct, useCaptureDate, useGroup, useKept } from "./shared";

type Tab = "asistencia" | "anexos" | "participacion" | "conducta";
const SUBJECTS = ["Español", "Matemáticas", "Ciencias", "Geografía", "Historia", "Formación cívica", "Artes"];

export function BitacoraView() {
  const [tab, setTab] = useKept<Tab>("bitacora:tab", "asistencia");
  const tabs = (
    <Tabs
      label="Secciones de la bitácora"
      value={tab}
      onChange={setTab}
      options={[
        { id: "asistencia", label: "Asistencia" },
        { id: "anexos", label: "Anexos" },
        { id: "participacion", label: "Participación" },
        { id: "conducta", label: "Conducta" },
      ]}
    />
  );
  return (
    <section className="gp-page" aria-label="Bitácora">
      {tab === "asistencia" ? (
        <AttendanceTab tabs={tabs} />
      ) : tab === "anexos" ? (
        <AnnexesTab tabs={tabs} />
      ) : tab === "participacion" ? (
        <ParticipationTab tabs={tabs} />
      ) : (
        <BehaviorTab tabs={tabs} />
      )}
    </section>
  );
}

function useDayStudents(date: string) {
  const { state } = useGroup();
  return state.students.filter((s) => enrolledOn(s, date)).sort(byList);
}

// ------------------------------------------------------------------ asistencia

function AttendanceTab({ tabs }: { tabs: React.ReactNode }) {
  const { state, repo, readOnly, navigate, memory } = useGroup();
  const [date, setDate] = useCaptureDate();
  const students = useDayStudents(date);
  const month = monthRange(monthOf(date));
  const monthToDate: DateRange = { start: month.start, end: month.end < state.today ? month.end : state.today };
  const totals = attendanceTotals(students, state.attendance, monthToDate, state.schoolYear);

  let missing = 0;
  let tardy = 0;
  for (const s of students) {
    const st = attendanceStatusOf(state.attendance, s.id, date);
    if (st === "absent") missing++;
    else if (st === "late") tardy++;
  }
  const presentCount = students.length - missing;

  return (
    <>
      <PageHead
        crumbs={["Mi grupo", "Bitácora"]}
        title="Asistencia"
        subtitle="Todos inician en «Asistió»; marca solo a quien faltó o llegó con retardo"
        actions={
          <>
            <SavedPill />
            <DateNav date={date} onChange={setDate} />
          </>
        }
      />
      {tabs}
      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-stats">
            <span className="gp-stat is-sage">{presentCount} asistieron</span>
            <span className="gp-stat is-danger">{missing} faltaron</span>
            <span className="gp-stat is-ochre">{tardy} {tardy === 1 ? "retardo" : "retardos"}</span>
          </div>
          <div className="gp-card gp-scroll">
            <table className="gp-table">
              <caption className="gp-sr">Asistencia del {formatDayShort(date)}</caption>
              <thead>
                <tr>
                  <th className="gp-n">#</th>
                  <th>Nombre</th>
                  <th>{date === state.today ? "Hoy" : formatDayShort(date)}</th>
                  <th className="gp-c">Asist. mes</th>
                  <th className="gp-c">Faltas mes</th>
                  <th className="gp-c">Retardos</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => {
                  const status = attendanceStatusOf(state.attendance, s.id, date);
                  const row = totals.rows.find((r) => r.studentId === s.id)!;
                  return (
                    <tr key={s.id}>
                      <td className="gp-n">{s.listNumber}</td>
                      <td>{s.name}</td>
                      <td>
                        <div className="gp-seg" role="group" aria-label={`Asistencia de ${s.name}`}>
                          <button
                            type="button"
                            disabled={readOnly}
                            className={status === "present" ? "is-on is-good" : ""}
                            aria-pressed={status === "present"}
                            onClick={() => repo.setAttendanceStatus(s.id, date, "present")}
                          >
                            Asistió
                          </button>
                          <button
                            type="button"
                            disabled={readOnly}
                            className={status === "absent" ? "is-on is-bad" : ""}
                            aria-pressed={status === "absent"}
                            onClick={() => repo.setAttendanceStatus(s.id, date, "absent")}
                          >
                            Faltó
                          </button>
                          <button
                            type="button"
                            disabled={readOnly}
                            className={status === "late" ? "is-on is-mid" : ""}
                            aria-pressed={status === "late"}
                            onClick={() => repo.setAttendanceStatus(s.id, date, "late")}
                          >
                            Retardo
                          </button>
                        </div>
                      </td>
                      <td className="gp-c">{row.present}</td>
                      <td className="gp-c">{row.absent}</td>
                      <td className="gp-c">{row.late || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">{monthName(monthOf(date))} · totales del grupo</h2>
            <dl className="gp-kv">
              <div>
                <dt>Días de clase</dt>
                <dd>{totals.classDays}</dd>
              </div>
              <div>
                <dt>Asistencias</dt>
                <dd>{totals.group.present}</dd>
              </div>
              <div>
                <dt>Inasistencias</dt>
                <dd>{totals.group.absent}</dd>
              </div>
              <div>
                <dt>Retardos</dt>
                <dd>{totals.group.late}</dd>
              </div>
            </dl>
            <div className="gp-card-foot">
              <button
                type="button"
                className="gp-btn is-soft is-block"
                onClick={() => {
                  memory.set("entrega:month", monthOf(date));
                  navigate("entrega");
                }}
              >
                Ver entrega del mes
              </button>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ participación

function ParticipationTab({ tabs }: { tabs: React.ReactNode }) {
  const { state, repo, readOnly } = useGroup();
  const [date, setDate] = useCaptureDate();
  const absent = absenceIndex(state.attendance);
  const present = useDayStudents(date).filter((s) => !isAbsent(absent, s.id, date));
  const month = participationTotals(present, state.participation, monthRange(monthOf(date)));
  const today = present.map((s) => participationOn(state.participation, s.id, date));
  return (
    <>
      <PageHead
        crumbs={["Mi grupo", "Bitácora"]}
        title="Participación"
        subtitle="Un toque = una participación · Quienes faltaron no aparecen"
        actions={
          <>
            <SavedPill />
            <DateNav date={date} onChange={setDate} />
          </>
        }
      />
      {tabs}
      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-card gp-scroll">
            <table className="gp-table">
              <caption className="gp-sr">Participación del {formatDayShort(date)}</caption>
              <thead>
                <tr>
                  <th className="gp-n">#</th>
                  <th>Nombre</th>
                  <th>Hoy</th>
                  <th className="gp-c">Este mes</th>
                </tr>
              </thead>
              <tbody>
                {present.map((s, i) => (
                  <tr key={s.id}>
                    <td className="gp-n">{s.listNumber}</td>
                    <td>{s.name}</td>
                    <td>
                      <div className="gp-counter">
                        <button
                          type="button"
                          className="gp-counter-minus"
                          aria-label={`Quitar una participación a ${s.name}`}
                          disabled={readOnly || today[i] === 0}
                          onClick={() => repo.bumpParticipation(s.id, date, -1)}
                        >
                          <UiIcon name="minus" size={14} />
                        </button>
                        <span className="gp-counter-value" aria-label={`${today[i]} participaciones`}>
                          {today[i]}
                        </span>
                        <button
                          type="button"
                          className="gp-counter-plus"
                          aria-label={`Sumar una participación a ${s.name}`}
                          disabled={readOnly}
                          onClick={() => repo.bumpParticipation(s.id, date, 1)}
                        >
                          +1
                        </button>
                      </div>
                    </td>
                    <td className="gp-c">{month.per.get(s.id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">{date === state.today ? "Hoy" : formatDayShort(date)}</h2>
            <dl className="gp-kv">
              <div>
                <dt>Participaciones</dt>
                <dd>{today.reduce((a, b) => a + b, 0)}</dd>
              </div>
              <div>
                <dt>Alumnos sin participar</dt>
                <dd>{today.filter((n) => n === 0).length}</dd>
              </div>
            </dl>
          </div>
          <p className="gp-note">La participación alimenta los resúmenes del grupo; no forma parte de la entrega mensual.</p>
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ conducta

function BehaviorTab({ tabs }: { tabs: React.ReactNode }) {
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
    <>
      <PageHead
        crumbs={["Mi grupo", "Bitácora"]}
        title="Conducta"
        subtitle="Solo cosas a mejorar · Fechadas para la entrega mensual y el seguimiento"
        actions={
          <>
            <SavedPill />
            <label className="gp-sr" htmlFor={ids.who}>
              Filtrar por alumno
            </label>
            <select id={ids.who} className="gp-select" value={who} onChange={(e) => setWho(e.target.value)}>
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
            <select id={ids.month} className="gp-select" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </>
        }
      />
      {tabs}
      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-card">
            <h2 className="gp-card-title">
              {monthLabel(month)} · {notes.length} {notes.length === 1 ? "registro" : "registros"}
            </h2>
            {notes.length === 0 ? (
              <p className="gp-empty">Sin registros a mejorar en {monthName(month).toLowerCase()}.</p>
            ) : (
              <ul className="gp-events">
                {notes.map((n) => (
                  <li key={n.id}>
                    <div className="gp-event-head">
                      <strong>{name(n.studentId)}</strong>
                      <time dateTime={n.date}>{formatDayShort(n.date)}</time>
                    </div>
                    <p>{n.note}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <aside className="gp-aside">
          <form className="gp-card gp-form" onSubmit={submit}>
            <h2 className="gp-card-title">Registrar cosa a mejorar</h2>
            <div className="gp-form-body">
              <label htmlFor={ids.student}>Alumno</label>
              <select
                id={ids.student}
                className="gp-input"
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
                className="gp-input"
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
                className="gp-input"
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
              <div className="gp-two">
                <button
                  type="button"
                  className="gp-btn"
                  disabled={readOnly}
                  onClick={() => {
                    setNote("");
                    setStudentId("");
                    setError("");
                  }}
                >
                  Cancelar
                </button>
                <button type="submit" className="gp-btn is-primary" disabled={readOnly}>
                  Guardar
                </button>
              </div>
            </div>
          </form>
        </aside>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ anexos

function AnnexesTab({ tabs }: { tabs: React.ReactNode }) {
  const [mode, setMode] = useKept<"dia" | "resumen">("anexos:mode", "dia");
  const modeTabs = (
    <Tabs
      label="Vista de anexos"
      size="sm"
      value={mode}
      onChange={setMode}
      options={[
        { id: "dia", label: "Día" },
        { id: "resumen", label: "Resumen" },
      ]}
    />
  );
  return mode === "dia" ? <AnnexDay tabs={tabs} modeTabs={modeTabs} /> : <AnnexSummary tabs={tabs} modeTabs={modeTabs} />;
}

const STATUS_LABEL: Record<AnnexStatus, string> = {
  done: "✓ Cumplió",
  notDone: "✗ No cumplió",
  pending: "Sin registrar",
  absent: "No asistió",
};
const nextMark = (status: AnnexStatus): boolean | null => (status === "pending" ? true : status === "done" ? false : null);

function AnnexDay({ tabs, modeTabs }: { tabs: React.ReactNode; modeTabs: React.ReactNode }) {
  const { state, repo, readOnly } = useGroup();
  const [date, setDate] = useCaptureDate();
  const students = useDayStudents(date);
  const absent = absenceIndex(state.attendance);
  const dayAnnexes = state.annexes.filter((a) => a.date === date);
  const [selected, setSelected] = useKept<string>("anexos:selected", "");
  const annex = dayAnnexes.find((a) => a.id === selected) ?? dayAnnexes[0];
  const [adding, setAdding] = useState(false);
  const [noteFor, setNoteFor] = useState<string | null>(null);
  return (
    <>
      <PageHead
        crumbs={["Mi grupo", "Bitácora"]}
        title="Anexos"
        subtitle="Registra los anexos del día · Quienes faltaron se excluyen automáticamente"
        actions={
          <>
            <SavedPill />
            <DateNav date={date} onChange={setDate} />
          </>
        }
      />
      <div className="gp-tabs-row">
        {tabs}
        {modeTabs}
      </div>
      <div className="gp-cols">
        <div className="gp-annex-list">
          <h2 className="gp-kicker">{date === state.today ? "Anexos de hoy" : `Anexos del ${formatDayShort(date)}`}</h2>
          {dayAnnexes.map((a) => {
            const t = annexDayTally(a, students, state.annexMarks, state.attendance);
            const counted = t.done + t.notDone + t.pending;
            return (
              <div key={a.id} className={`gp-annex-card${a.id === annex?.id ? " is-on" : ""}`}>
                <button type="button" className="gp-annex-select" aria-pressed={a.id === annex?.id} onClick={() => setSelected(a.id)}>
                  <strong>{a.title}</strong>
                </button>
                <p className="gp-muted">
                  {a.subject ?? "Sin materia"}
                  {a.driveUrl && (
                    <>
                      {" "}
                      ·{" "}
                      <a href={a.driveUrl} target="_blank" rel="noreferrer noopener">
                        Drive ↗
                      </a>
                    </>
                  )}
                </p>
                <div className="gp-bar" aria-hidden="true">
                  <span style={{ width: `${counted ? (t.done / counted) * 100 : 0}%` }} />
                </div>
                <p className="gp-muted">
                  {t.done + t.notDone === 0 ? "Sin registrar" : `${t.done} cumplieron · ${t.notDone} no · ${t.pending} pendientes`}
                </p>
              </div>
            );
          })}
          {!readOnly && (
            <button type="button" className="gp-dashed" onClick={() => setAdding(true)}>
              + Agregar anexo {date === state.today ? "de hoy" : "del día"}
            </button>
          )}
          <p className="gp-note">Al agregar: título, materia y link de Drive (opcional). Puedes repetir uno de días anteriores.</p>
        </div>
        <div className="gp-col">
          {!annex ? (
            <div className="gp-card">
              <p className="gp-empty">Aún no hay anexos este día. Agrega el primero para registrar quién cumplió.</p>
            </div>
          ) : (
            <>
              <div className="gp-grid-head">
                <h2>{annex.title}</h2>
                <div className="gp-grid-actions">
                  <button type="button" className="gp-btn is-soft" disabled={readOnly} onClick={() => repo.markAllDone(annex.id)}>
                    ✓ Todos cumplieron
                  </button>
                  <span className="gp-muted">y luego toca a quien no</span>
                </div>
              </div>
              <ul className="gp-cards" aria-label={`Alumnos · ${annex.title}`}>
                {students.map((s) => {
                  const status = annexStatus(annex, s, state.annexMarks, absent)!;
                  const mark = state.annexMarks.find((m) => m.annexId === annex.id && m.studentId === s.id);
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        className={`gp-student is-${status}`}
                        disabled={readOnly || status === "absent"}
                        aria-label={`${s.name}: ${STATUS_LABEL[status].replace(/^[✓✗] /, "")}`}
                        onClick={() => repo.setAnnexMark(annex.id, s.id, nextMark(status))}
                      >
                        <span className="gp-student-n">{s.listNumber}</span>
                        <span className="gp-student-name">{shortName(s)}</span>
                        <span className="gp-student-state">
                          {STATUS_LABEL[status]}
                          {mark?.note ? " · nota" : ""}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="gp-muted gp-hint">
                Toca para cambiar: sin registrar → cumplió → no cumplió.{" "}
                <button type="button" className="gp-link" disabled={readOnly} onClick={() => setNoteFor("")}>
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
    </>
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

function AnnexSummary({ tabs, modeTabs }: { tabs: React.ReactNode; modeTabs: React.ReactNode }) {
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
    <>
      <PageHead
        crumbs={["Mi grupo", "Bitácora", "Anexos"]}
        title="Anexos · Resumen"
        subtitle="Una fila por alumno · Ordenado por menor cumplimiento (umbral 80 %)"
        actions={
          <Tabs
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
      <div className="gp-tabs-row">
        {tabs}
        {modeTabs}
      </div>
      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-card gp-scroll">
            <table className="gp-table">
              <caption className="gp-sr">Cumplimiento de anexos · {label}</caption>
              <thead>
                <tr>
                  <th className="gp-n">#</th>
                  <th>Nombre</th>
                  <th>Cumplimiento</th>
                  <th className="gp-c">Cumplió</th>
                  <th className="gp-c">No cumplió</th>
                  <th className="gp-c">No asistió</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => {
                  const s = byId.get(r.studentId)!;
                  const low = r.rate !== null && r.rate < 0.8;
                  return (
                    <tr key={r.studentId}>
                      <td className="gp-n">{s.listNumber}</td>
                      <td>
                        {s.name}
                        {s.leftOn && <span className="gp-tag is-muted">Baja</span>}
                      </td>
                      <td>
                        <span className={`gp-meter${low ? " is-low" : ""}`}>
                          <span className="gp-bar">
                            <span style={{ width: `${(r.rate ?? 0) * 100}%` }} />
                          </span>
                          <b>{pct(r.rate)}</b>
                        </span>
                      </td>
                      <td className="gp-c">{r.done}</td>
                      <td className="gp-c">{r.notDone}</td>
                      <td className="gp-c gp-muted">{r.absent}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">
              Anexos · {label} <span className="gp-muted">{annexes.length}</span>
            </h2>
            <dl className="gp-kv">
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
              <div className="gp-card-foot">
                <button type="button" className="gp-btn is-block" onClick={() => setAll(!all)}>
                  {all ? "Ver menos" : "Ver todos"}
                </button>
              </div>
            )}
          </div>
          <p className="gp-note">En la Entrega del mes sale la tabla día por día, dividida por semanas para que quepa en hoja Carta.</p>
        </aside>
      </div>
    </>
  );
}
