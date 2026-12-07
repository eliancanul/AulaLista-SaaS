import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import {
  FIELDS,
  LEVELS,
  annexCompliance,
  attendanceTotals,
  behaviorIn,
  byList,
  enrolledDuring,
  enrolledOn,
  fieldAverages,
  fieldLabel,
  formatGroupLabel,
  formatShort,
  gradeOf,
  instrumentDates,
  instrumentKindLabel,
  instrumentTable,
  levelCounts,
  participationTotals,
  periodLongName,
  periodName,
  periodOf,
  shortName,
  type Field,
  type Instrument,
  type InstrumentKind,
  type Period,
  type Score,
  type Student,
} from "./model";
import { ScoreTableView } from "./DeliveryDocument";
import { PageHead, SavedPill, Tabs, Toast, avg, pct, useGroup, useKept } from "./shared";

type Screen =
  | { kind: "list" }
  | { kind: "edit"; id: string }
  | { kind: "grade"; id: string }
  | { kind: "totals"; id: string }
  | { kind: "report-student" }
  | { kind: "report-group" };

export function EvaluarView() {
  const [screen, setScreen] = useKept<Screen>("evaluar:screen", { kind: "list" });
  const top = screen.kind === "report-student" ? "student" : screen.kind === "report-group" ? "group" : "instruments";
  const tabs = (
    <Tabs
      label="Secciones de evaluar"
      value={top}
      onChange={(next) =>
        setScreen(next === "student" ? { kind: "report-student" } : next === "group" ? { kind: "report-group" } : { kind: "list" })
      }
      options={[
        { id: "instruments", label: "Mis instrumentos" },
        { id: "student", label: "Reportes por alumno" },
        { id: "group", label: "Resumen del grupo" },
      ]}
    />
  );
  return (
    <section className="gp-page" aria-label="Evaluar">
      {screen.kind === "report-student" ? (
        <StudentReport tabs={tabs} />
      ) : screen.kind === "report-group" ? (
        <GroupReport tabs={tabs} />
      ) : screen.kind === "edit" ? (
        <InstrumentEditor id={screen.id} go={setScreen} />
      ) : screen.kind === "grade" ? (
        <InstrumentGrader id={screen.id} go={setScreen} />
      ) : screen.kind === "totals" ? (
        <InstrumentTotals id={screen.id} go={setScreen} />
      ) : (
        <InstrumentList tabs={tabs} go={setScreen} />
      )}
    </section>
  );
}

const fieldClass = (f: Field) => `gp-field-${f}`;

function InstrumentList({ tabs, go }: { tabs: React.ReactNode; go: (s: Screen) => void }) {
  const { state, repo, readOnly } = useGroup();
  const students = state.students.filter((s) => enrolledOn(s, state.today));
  const create = (kind: InstrumentKind) => {
    const month = new Intl.DateTimeFormat("es-MX", { month: "long", timeZone: "UTC" }).format(new Date(`${state.today}T12:00:00Z`));
    const prefix = kind === "rubric" ? "Rúbrica" : kind === "checklist" ? "Lista de cotejo" : "Escala valorativa";
    const id = repo.createInstrument(kind, `${prefix} de ${month}`);
    go({ kind: "edit", id });
  };
  return (
    <>
      <PageHead
        crumbs={["Evaluar"]}
        title="Evaluar"
        subtitle="Rúbricas de 4 niveles, listas de cotejo y escalas valorativas ligadas a proyecto y campo formativo"
        actions={
          <>
            <SavedPill />
            <button type="button" className="gp-btn" disabled={readOnly} onClick={() => create("checklist")}>
              + Lista de cotejo
            </button>
            <button type="button" className="gp-btn" disabled={readOnly} onClick={() => create("scale")}>
              + Escala valorativa
            </button>
            <button type="button" className="gp-btn is-primary" disabled={readOnly} onClick={() => create("rubric")}>
              + Nueva rúbrica
            </button>
          </>
        }
      />
      {tabs}
      <ul className="gp-instruments">
        {state.instruments
          .slice()
          .reverse()
          .map((i) => {
            const t = instrumentTable(i, students, state.grades);
            const dates = instrumentDates(i, state.grades);
            return (
              <li key={i.id} className="gp-card gp-instrument">
                <div>
                  <p className="gp-kicker">
                    {instrumentKindLabel(i.kind)}
                    {i.project ? ` · Proyecto: ${i.project}` : ""} · {i.items.length} contenidos
                    {dates.length
                      ? ` · aplicada ${formatShort(dates[0])}${dates.at(-1) !== dates[0] ? ` – ${formatShort(dates.at(-1)!)}` : ""}`
                      : " · sin aplicar"}
                  </p>
                  <h2>{i.title}</h2>
                  <p className="gp-muted">
                    {FIELDS.filter((f) => i.items.some((x) => x.field === f.id))
                      .map((f) => f.label)
                      .join(" · ") || "Sin contenidos todavía"}
                  </p>
                </div>
                <span className={`gp-tag ${t.graded === students.length && i.items.length ? "is-sage" : "is-muted"}`}>
                  {t.graded} / {students.length} alumnos
                </span>
                <div className="gp-instrument-actions">
                  <button type="button" className="gp-btn" onClick={() => go({ kind: "edit", id: i.id })}>
                    Contenidos
                  </button>
                  <button type="button" className="gp-btn" disabled={!i.items.length} onClick={() => go({ kind: "totals", id: i.id })}>
                    Totales
                  </button>
                  <button
                    type="button"
                    className="gp-btn is-primary"
                    disabled={!i.items.length || readOnly}
                    onClick={() => go({ kind: "grade", id: i.id })}
                  >
                    Calificar
                  </button>
                </div>
              </li>
            );
          })}
      </ul>
      <p className="gp-note">
        Los niveles cualitativos (1–4) no se convierten automáticamente a calificación 5–10; la calificación de boleta la define la docente.
      </p>
    </>
  );
}

function InstrumentEditor({ id, go }: { id: string; go: (s: Screen) => void }) {
  const { state, repo, readOnly } = useGroup();
  const instrument = state.instruments.find((i) => i.id === id);
  const [adding, setAdding] = useState<Field | null>(null);
  const [draft, setDraft] = useState("");
  const titleId = useId();
  const projectId = useId();
  if (!instrument) return null;
  const graded = state.grades.some((g) => g.instrumentId === id);
  const content = (cid: string) => state.contents.find((c) => c.id === cid)!;
  const catalog = state.contents.filter((c) => !c.custom);
  const addCustom = (e: FormEvent) => {
    e.preventDefault();
    if (!adding || !draft.trim()) return;
    repo.toggleInstrumentContent(id, repo.addCustomContent(adding, draft));
    setDraft("");
    setAdding(null);
  };
  return (
    <>
      <PageHead
        crumbs={[{ label: "Evaluar", onClick: () => go({ kind: "list" }) }, "Mis instrumentos"]}
        title={instrument.title}
        subtitle={
          instrument.kind === "rubric"
            ? "Rúbrica de 4 niveles (Muy bien 4 · Bien 3 · Suficiente 2 · Insuficiente 1)"
            : instrument.kind === "scale"
              ? "Escala valorativa de 4 grados (Siempre · Casi siempre · Algunas veces · Requiere apoyo)"
              : "Lista de cotejo (Sí / No) por criterio"
        }
        actions={
          <>
            <SavedPill />
            <button type="button" className="gp-btn" onClick={() => go({ kind: "list" })}>
              ‹ Mis instrumentos
            </button>
            <button
              type="button"
              className="gp-btn is-primary"
              disabled={!instrument.items.length || readOnly}
              onClick={() => go({ kind: "grade", id })}
            >
              Calificar al grupo →
            </button>
          </>
        }
      />
      <div className="gp-tabs-row">
        <div className="gp-levels">
          {LEVELS[instrument.kind].map((l) => (
            <span key={l.score} className={`gp-level is-${l.tone}`}>
              ● {l.label} · {l.score}
            </span>
          ))}
        </div>
        <Tabs
          label="Tipo de instrumento"
          size="sm"
          value={instrument.kind}
          onChange={(kind) => repo.updateInstrument(id, { kind })}
          options={[
            { id: "rubric", label: "Rúbrica (4 niveles)" },
            { id: "checklist", label: "Lista de cotejo (Sí / No)" },
            { id: "scale", label: "Escala valorativa" },
          ]}
        />
      </div>
      {graded && <p className="gp-muted gp-hint">El tipo ya no cambia porque el instrumento tiene evaluaciones capturadas.</p>}
      <div className="gp-title-edit-row">
        <div className="gp-title-edit">
          <label htmlFor={titleId}>Nombre del instrumento</label>
          <input
            id={titleId}
            className="gp-input"
            value={instrument.title}
            disabled={readOnly}
            onChange={(e) => repo.updateInstrument(id, { title: e.target.value })}
          />
        </div>
        <div className="gp-title-edit">
          <label htmlFor={projectId}>Proyecto asociado (opcional)</label>
          <input
            id={projectId}
            className="gp-input"
            placeholder="Ej. El huerto escolar"
            value={instrument.project ?? ""}
            disabled={readOnly}
            onChange={(e) => repo.updateInstrument(id, { project: e.target.value })}
          />
        </div>
      </div>
      <div className="gp-fields">
        {FIELDS.map((f) => (
          <div key={f.id} className={`gp-field-card ${fieldClass(f.id)}`}>
            <h2>{f.label}</h2>
            <ul>
              {instrument.items
                .filter((i) => i.field === f.id)
                .map((i) => (
                  <li key={i.contentId}>
                    <span>{content(i.contentId).title}</span>
                    <button
                      type="button"
                      className="gp-x"
                      disabled={readOnly}
                      aria-label={`Quitar ${content(i.contentId).title}`}
                      onClick={() => repo.toggleInstrumentContent(id, i.contentId)}
                    >
                      ×
                    </button>
                  </li>
                ))}
            </ul>
            {adding === f.id ? (
              <form onSubmit={addCustom} className="gp-inline-form">
                <input
                  className="gp-input"
                  aria-label={`Nuevo contenido de ${f.label}`}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  autoFocus
                  placeholder="Escribe el contenido…"
                />
                <div className="gp-two">
                  <button type="button" className="gp-btn" onClick={() => setAdding(null)}>
                    Cancelar
                  </button>
                  <button type="submit" className="gp-btn is-primary">
                    Agregar
                  </button>
                </div>
              </form>
            ) : (
              !readOnly && (
                <button
                  type="button"
                  className="gp-dashed"
                  onClick={() => {
                    setAdding(f.id);
                    setDraft("");
                  }}
                >
                  + Agregar contenido
                </button>
              )
            )}
          </div>
        ))}
      </div>
      <div className="gp-card gp-catalog">
        <h2 className="gp-card-title">
          Contenidos de {state.group.grade} grado <span className="gp-muted">— toca para agregar o quitar</span>
        </h2>
        <div className="gp-chips">
          {catalog.map((c) => {
            const on = instrument.items.some((i) => i.contentId === c.id);
            return (
              <button
                key={c.id}
                type="button"
                className={`gp-chip${on ? " is-on" : ""}`}
                aria-pressed={on}
                disabled={readOnly}
                title={fieldLabel(c.field)}
                onClick={() => repo.toggleInstrumentContent(id, c.id)}
              >
                {on ? "✓ " : ""}
                {c.title}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

function InstrumentGrader({ id, go }: { id: string; go: (s: Screen) => void }) {
  const { state, repo, readOnly } = useGroup();
  const instrument = state.instruments.find((i) => i.id === id)!;
  const items = FIELDS.flatMap((f) => instrument.items.filter((i) => i.field === f.id));
  const [index, setIndex] = useKept(`calificar:${id}:index`, 0);
  const levels = LEVELS[instrument.kind];
  const [brush, setBrush] = useKept<Score>(`calificar:${id}:brush`, levels[0].score);
  const [focus, setFocus] = useState<string | null>(null);
  const item = items[Math.min(index, items.length - 1)];
  const students = state.students.filter((s) => enrolledOn(s, state.today)).sort(byList);

  // Teclas 1–4 eligen nivel (o 0/1 en lista de cotejo); si hay alumno enfocado, lo califican al instante.
  useEffect(() => {
    if (readOnly || !item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      const match = levels.find((l) => l.key === e.key);
      if (!match) return;
      e.preventDefault();
      setBrush(match.score);
      if (focus) {
        repo.setGrade(id, focus, item.contentId, match.score);
        const pos = students.findIndex((s) => s.id === focus);
        if (pos >= 0 && pos < students.length - 1) setFocus(students[pos + 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, id, item, levels, readOnly, repo, setBrush, students]);

  if (!item) return null;
  const content = state.contents.find((c) => c.id === item.contentId)!;
  const counts = levelCounts(instrument, item.contentId, students, state.grades);
  const done = (cid: string) => students.every((s) => gradeOf(state.grades, id, s.id, cid));
  const top = levels[0];
  const paint = (studentId: string) => {
    const current = gradeOf(state.grades, id, studentId, item.contentId)?.score ?? null;
    repo.setGrade(id, studentId, item.contentId, current === brush ? null : brush);
    setFocus(studentId);
  };
  const focused = students.find((s) => s.id === focus);

  return (
    <>
      <nav className="gp-content-tabs" aria-label="Contenidos del instrumento">
        {items.map((it, i) => {
          const c = state.contents.find((x) => x.id === it.contentId)!;
          return (
            <button
              key={it.contentId}
              type="button"
              className={`${fieldClass(it.field)}${i === index ? " is-on" : ""}`}
              aria-current={i === index ? "step" : undefined}
              onClick={() => setIndex(i)}
            >
              {done(it.contentId) ? "✓ " : ""}
              {c.short}
            </button>
          );
        })}
      </nav>
      <PageHead
        crumbs={[
          { label: "Evaluar", onClick: () => go({ kind: "list" }) },
          { label: instrument.title, onClick: () => go({ kind: "edit", id }) },
          ...(formatGroupLabel(state.group) ? [formatGroupLabel(state.group)] : []),
        ]}
        title={
          <>
            <span className={`gp-kicker ${fieldClass(item.field)}`}>
              {fieldLabel(item.field)} · contenido {index + 1} de {items.length}
            </span>
            <br />
            {content.title}
          </>
        }
        actions={
          <>
            <SavedPill />
            <button type="button" className="gp-btn" onClick={() => (index > 0 ? setIndex(index - 1) : go({ kind: "edit", id }))}>
              ‹ Anterior
            </button>
            {index < items.length - 1 ? (
              <button type="button" className="gp-btn is-primary" onClick={() => setIndex(index + 1)}>
                Siguiente contenido ›
              </button>
            ) : (
              <button type="button" className="gp-btn is-primary" onClick={() => go({ kind: "totals", id })}>
                Ver totales ›
              </button>
            )}
          </>
        }
      />
      <div className="gp-tabs-row">
        <div className="gp-brush" role="radiogroup" aria-label="1. Elige un nivel (teclas 1–4)">
          <span className="gp-muted">1. Elige nivel ({instrument.kind === "checklist" ? "0–1" : "teclas 1–4"})</span>
          {levels.map((l) => (
            <button
              key={l.score}
              type="button"
              role="radio"
              aria-checked={brush === l.score}
              className={`gp-level is-${l.tone}${brush === l.score ? " is-selected" : ""}`}
              onClick={() => setBrush(l.score)}
            >
              ● {l.label} ({l.score})
            </button>
          ))}
          <span className="gp-muted">2. Toca a los alumnos</span>
        </div>
        <button type="button" className="gp-btn is-soft" disabled={readOnly} onClick={() => repo.fillUngraded(id, item.contentId, top.score)}>
          Pintar faltantes como «{top.label}»
        </button>
      </div>
      <div className="gp-cols">
        <ul className="gp-cards gp-col" aria-label={`Alumnos · ${content.title}`}>
          {students.map((s) => {
            const score = gradeOf(state.grades, id, s.id, item.contentId)?.score ?? null;
            const level = levels.find((l) => l.score === score);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className={`gp-student is-${level?.tone ?? "pending"}${focus === s.id ? " is-focused" : ""}`}
                  disabled={readOnly}
                  aria-label={`${s.name}: ${level?.label ?? "Sin calificar"}`}
                  onClick={() => paint(s.id)}
                >
                  <span className="gp-student-n">{s.listNumber}</span>
                  <span className="gp-student-name">{shortName(s)}</span>
                  <span className="gp-student-state">{level ? `${level.label} (${level.score})` : "Sin calificar"}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">Este contenido</h2>
            <dl className="gp-kv">
              {levels.map((l) => (
                <div key={l.score}>
                  <dt>
                    <span className={`gp-dot is-${l.tone}`} />
                    {l.label}
                  </dt>
                  <dd>{counts.get(l.score) ?? 0}</dd>
                </div>
              ))}
              <div>
                <dt>
                  <span className="gp-dot is-pending" />
                  Sin calificar
                </dt>
                <dd>{counts.get(null) ?? 0}</dd>
              </div>
            </dl>
          </div>
          {focused ? (
            <div className="gp-card">
              <h2 className="gp-card-title">{focused.name}</h2>
              <dl className="gp-kv">
                {items.map((it) => {
                  const sc = gradeOf(state.grades, id, focused.id, it.contentId)?.score;
                  return (
                    <div key={it.contentId}>
                      <dt>{state.contents.find((c) => c.id === it.contentId)!.short}</dt>
                      <dd>{levels.find((l) => l.score === sc)?.label ?? "—"}</dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          ) : (
            <p className="gp-note">
              Toca a un alumno para asignar el nivel elegido o usa las teclas 1–4 para avanzar rápido. Los niveles 1–4 nunca se convierten a 5–10.
            </p>
          )}
        </aside>
      </div>
    </>
  );
}

function InstrumentTotals({ id, go }: { id: string; go: (s: Screen) => void }) {
  const { state } = useGroup();
  const instrument = state.instruments.find((i) => i.id === id)!;
  const students = state.students
    .filter((s) => enrolledOn(s, state.today) || state.grades.some((g) => g.instrumentId === id && g.studentId === s.id))
    .sort(byList);
  return (
    <>
      <PageHead
        crumbs={[{ label: "Evaluar", onClick: () => go({ kind: "list" }) }, instrument.title]}
        title={`${instrument.title} · Totales`}
        subtitle={`${instrumentKindLabel(instrument.kind)} · nivel por alumno y contenido, agrupado por campo formativo (sin conversión a 5–10)`}
        actions={
          <>
            <button type="button" className="gp-btn" onClick={() => go({ kind: "list" })}>
              ‹ Mis instrumentos
            </button>
            <button type="button" className="gp-btn is-primary" onClick={() => go({ kind: "grade", id })}>
              Seguir calificando
            </button>
          </>
        }
      />
      <div className="gp-card gp-scroll">
        <ScoreTable instrument={instrument} students={students} />
      </div>
    </>
  );
}

function ScoreTable({ instrument, students }: { instrument: Instrument; students: Student[] }) {
  const { state } = useGroup();
  const t = instrumentTable(instrument, students, state.grades);
  const content = (cid: string) => state.contents.find((c) => c.id === cid)!;
  const levels = LEVELS[instrument.kind];
  const cell = (score: Score | null) => {
    const l = levels.find((x) => x.score === score);
    return <span className={`gp-score is-${l?.tone ?? "pending"}`}>{score ?? "—"}</span>;
  };
  return <ScoreTableView t={t} content={content} student={(sid) => students.find((s) => s.id === sid)!} cell={cell} />;
}

// ------------------------------------------------------------------ reportes

function usePeriod(): [Period, (p: Period) => void] {
  const { state } = useGroup();
  const current = periodOf(state.today, state.schoolYear) ?? state.schoolYear.periods[0];
  const [n, setN] = useKept<1 | 2 | 3>("reportes:period", current.n);
  const period = state.schoolYear.periods.find((p) => p.n === n) ?? current;
  return [period, (p) => setN(p.n)];
}

function PeriodSelect({ period, onChange }: { period: Period; onChange: (p: Period) => void }) {
  const { state } = useGroup();
  const id = useId();
  return (
    <>
      <label className="gp-sr" htmlFor={id}>
        Trimestre
      </label>
      <select
        id={id}
        className="gp-select"
        value={period.n}
        onChange={(e) => onChange(state.schoolYear.periods.find((p) => p.n === Number(e.target.value))!)}
      >
        {state.schoolYear.periods.map((p) => (
          <option key={p.n} value={p.n}>
            {periodName(p.n)}
          </option>
        ))}
      </select>
    </>
  );
}

function useReportData(period: Period) {
  const { state } = useGroup();
  const range = { start: period.start, end: period.end < state.today ? period.end : state.today };
  const students = state.students.filter((s) => enrolledDuring(s, range)).sort(byList);
  const attendance = attendanceTotals(students, state.attendance, range, state.schoolYear);
  const annexes = annexCompliance(students, state.annexes, state.annexMarks, state.attendance, range, state.schoolYear);
  const participation = participationTotals(students, state.participation, range);
  const behavior = behaviorIn(state.behavior, range);
  return { range, students, attendance, annexes, participation, behavior };
}

function StudentReport({ tabs }: { tabs: React.ReactNode }) {
  const { state, repo, readOnly } = useGroup();
  const [period, setPeriod] = usePeriod();
  const data = useReportData(period);
  const [index, setIndex] = useKept("reportes:index", 0);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const student = data.students[Math.min(index, Math.max(0, data.students.length - 1))];
  const key = `${period.n}:${student?.id ?? ""}`;
  const draft =
    state.savedComments[key] ??
    state.drafts.student[student?.id ?? ""] ??
    state.drafts.studentFallback.replace("{nombre}", student ? shortName(student) : "");
  const [text, setText] = useState(draft);
  useEffect(() => {
    setText(draft);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const textId = useId();
  if (!student) return null;

  const a = data.attendance.rows.find((r) => r.studentId === student.id)!;
  const x = data.annexes.rows.find((r) => r.studentId === student.id)!;
  const fields = fieldAverages([student.id], state.instruments, state.grades, data.range);
  const behaviorCount = data.behavior.filter((b) => b.studentId === student.id).length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setToast("✓ Copiado. Pégalo en SISEP.");
    } catch {
      setToast("No se pudo copiar; selecciona el texto y cópialo.");
    }
  };
  return (
    <>
      <PageHead
        crumbs={["Evaluar", "Reportes", "Por alumno"]}
        title={student.name}
        subtitle={`${periodLongName(period.n)} · ${formatShort(period.start)} – ${formatShort(period.end)} · Alumno ${index + 1} de ${data.students.length}`}
        actions={
          <>
            <PeriodSelect period={period} onChange={setPeriod} />
            <button type="button" className="gp-btn" disabled={index === 0} onClick={() => setIndex(index - 1)}>
              ‹ Anterior
            </button>
            <button type="button" className="gp-btn" disabled={index >= data.students.length - 1} onClick={() => setIndex(index + 1)}>
              Siguiente ›
            </button>
          </>
        }
      />
      {tabs}
      <div className="gp-cols is-report">
        <div className="gp-card gp-report-data">
          <h2 className="gp-card-title">Datos del trimestre</h2>
          <dl className="gp-kv">
            <div>
              <dt>Asistencia</dt>
              <dd>
                {pct(a.rate)} · {a.absent} faltas · {a.late} retardos
              </dd>
            </div>
            <div>
              <dt>Participaciones</dt>
              <dd>
                {data.participation.per.get(student.id)} (grupo: {Math.round(data.participation.average)})
              </dd>
            </div>
            <div>
              <dt>Conducta</dt>
              <dd>{behaviorCount === 1 ? "1 cosa a mejorar" : `${behaviorCount} cosas a mejorar`}</dd>
            </div>
            <div>
              <dt>Anexos cumplidos</dt>
              <dd>
                {x.done} de {x.done + x.notDone}
              </dd>
            </div>
            {FIELDS.map((f) => (
              <div key={f.id}>
                <dt>{f.short}</dt>
                <dd>{avg(fields[f.id])} / 4</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="gp-col">
          <p className="gp-ai">
            Borrador editable armado con los datos del trimestre. Revísalo antes de copiarlo a SISEP (los niveles 1–4 no se convierten a 5–10).
          </p>
          <div className="gp-card">
            <div className="gp-card-title">
              <label htmlFor={textId}>Comentario para SISEP</label>
              <span className={`gp-muted${text.length > 500 ? " gp-error" : ""}`}>{text.length} / 500 caracteres</span>
            </div>
            <textarea id={textId} className="gp-comment" rows={6} value={text} disabled={readOnly} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="gp-actions-row">
            <button type="button" className="gp-btn" disabled={readOnly || text === draft} onClick={() => repo.saveComment(key, text)}>
              Guardar cambios
            </button>
            <span className="gp-flex" />
            <button type="button" className="gp-btn is-primary" onClick={copy}>
              Copiar para SISEP
            </button>
          </div>
        </div>
      </div>
      <Toast message={toast} onDone={clearToast} />
    </>
  );
}

function GroupReport({ tabs }: { tabs: React.ReactNode }) {
  const { state } = useGroup();
  const [period, setPeriod] = usePeriod();
  const data = useReportData(period);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  const ids = data.students.map((s) => s.id);
  const fields = fieldAverages(ids, state.instruments, state.grades, data.range);
  const scaledGrades = state.grades.filter(
    (g) =>
      g.date >= data.range.start &&
      g.date <= data.range.end &&
      (state.instruments.find((i) => i.id === g.instrumentId)?.kind === "rubric" ||
        state.instruments.find((i) => i.id === g.instrumentId)?.kind === "scale"),
  );
  const overall = scaledGrades.length ? scaledGrades.reduce((n, g) => n + g.score, 0) / scaledGrades.length : null;
  const annexDone = data.annexes.rows.reduce((n, r) => n + r.done, 0);
  const annexAll = data.annexes.rows.reduce((n, r) => n + r.done + r.notDone, 0);
  const needs = data.students
    .map((s) => {
      const a = data.attendance.rows.find((r) => r.studentId === s.id)!;
      const x = data.annexes.rows.find((r) => r.studentId === s.id)!;
      const b = data.behavior.filter((n) => n.studentId === s.id).length;
      const mine = scaledGrades.filter((g) => g.studentId === s.id);
      const rubric = mine.length ? mine.reduce((n, g) => n + g.score, 0) / mine.length : null;
      const flags: { text: string; tone: "danger" | "ochre" }[] = [];
      if (a.absent >= 5) flags.push({ text: `${a.absent} inasistencias`, tone: "danger" });
      if (b >= 2) flags.push({ text: `${b} cosas a mejorar`, tone: "danger" });
      if (x.notDone >= 5) flags.push({ text: `${x.notDone} anexos sin cumplir`, tone: "danger" });
      if (rubric !== null && rubric < 2.2) flags.push({ text: `Rúbricas ${rubric.toFixed(1)} / 4`, tone: "ochre" });
      return { s, flags, weight: flags.length * 100 + a.absent + x.notDone };
    })
    .filter((n) => n.flags.length)
    .sort((p, q) => q.weight - p.weight)
    .slice(0, 5);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(state.drafts.group);
      setToast("✓ Resumen copiado.");
    } catch {
      setToast("No se pudo copiar; selecciona el texto y cópialo.");
    }
  };

  return (
    <>
      <PageHead
        crumbs={["Evaluar", "Reportes", "Grupo"]}
        title="Resumen del grupo"
        subtitle={`${periodLongName(period.n)} · ${data.students.length} alumnos · Para dirección, familias y supervisión`}
        actions={
          <>
            <PeriodSelect period={period} onChange={setPeriod} />
            <button type="button" className="gp-btn is-primary" onClick={copy}>
              Copiar
            </button>
          </>
        }
      />
      {tabs}
      <div className="gp-stats">
        <span className="gp-stat is-sage">Asistencia {pct(data.attendance.group.rate)}</span>
        <span className="gp-stat is-sage">Anexos {pct(annexAll ? annexDone / annexAll : null)} cumplidos</span>
        <span className="gp-stat is-muted">Participación {Math.round(data.participation.average)} por alumno</span>
        <span className="gp-stat is-ochre">Nivel rúbricas {avg(overall)} / 4</span>
      </div>
      <div className="gp-cols">
        <div className="gp-col">
          {state.drafts.group && (
            <div className="gp-card">
              <p className="gp-card-body gp-lead">{state.drafts.group}</p>
            </div>
          )}
          <div className="gp-card gp-scroll">
            <table className="gp-table">
              <thead>
                <tr>
                  <th>Campo formativo</th>
                  <th className="gp-c">Nivel (1–4)</th>
                  <th className="gp-c">Alumnos en nivel 1</th>
                </tr>
              </thead>
              <tbody>
                {FIELDS.map((f) => {
                  const low = new Set(
                    scaledGrades
                      .filter(
                        (g) =>
                          g.score === 1 &&
                          state.instruments.find((i) => i.id === g.instrumentId)!.items.some((i) => i.contentId === g.contentId && i.field === f.id),
                      )
                      .map((g) => g.studentId),
                  );
                  return (
                    <tr key={f.id}>
                      <td>{f.label}</td>
                      <td className="gp-c">{avg(fields[f.id])}</td>
                      <td className="gp-c">{low.size}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">Necesitan atención</h2>
            {needs.length === 0 ? (
              <p className="gp-empty">Nadie destaca en este trimestre.</p>
            ) : (
              <ul className="gp-events">
                {needs.map(({ s, flags }) => (
                  <li key={s.id}>
                    <strong>{s.name}</strong>
                    <p className="gp-flags">
                      {flags.map((f) => (
                        <span key={f.text} className={`gp-tag is-${f.tone}`}>
                          {f.text}
                        </span>
                      ))}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
      <Toast message={toast} onDone={clearToast} />
    </>
  );
}
