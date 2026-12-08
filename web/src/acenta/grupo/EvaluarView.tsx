import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { UiIcon } from "../ui";
import {
  FIELDS,
  LEVELS,
  annexCompliance,
  attendanceStatusOf,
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
  maxScore,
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
import { Capsule, useNarrow } from "./BitacoraView";
import {
  PageHead,
  SavedPill,
  Tabs,
  Toast,
  avg,
  pct,
  useGroup,
  useKept,
} from "./shared";
import "./evaluar.css";

type Screen =
  | { kind: "list" }
  | { kind: "edit"; id: string }
  | { kind: "grade"; id: string }
  | { kind: "totals"; id: string }
  | { kind: "report-student" }
  | { kind: "report-group" };

type Place = (bar: ReactNode) => ReactNode;

/**
 * Los controles de la pantalla viven en la barra superior de Barro (`topbarSlot`).
 * En celular, o en el panel lateral del chat (sin hueco), se dibujan al inicio de la vista.
 */
export function EvaluarView({
  topbarSlot,
}: {
  topbarSlot?: HTMLElement | null;
}) {
  const [screen, setScreen] = useKept<Screen>("evaluar:screen", {
    kind: "list",
  });
  const narrow = useNarrow();
  const place: Place = (bar) =>
    topbarSlot === undefined || narrow ? (
      <div className="ev-bar-inline">{bar}</div>
    ) : topbarSlot ? (
      createPortal(bar, topbarSlot)
    ) : null;
  const top: SectionId =
    screen.kind === "report-student"
      ? "student"
      : screen.kind === "report-group"
        ? "group"
        : "instruments";
  const open = (next: SectionId) =>
    setScreen(
      next === "student"
        ? { kind: "report-student" }
        : next === "group"
          ? { kind: "report-group" }
          : { kind: "list" },
    );
  const tabs = (
    <Tabs
      label="Secciones de evaluar"
      value={top}
      onChange={open}
      options={SECTIONS}
    />
  );
  return screen.kind === "list" || screen.kind === "grade" ? (
    <section className="bt-page bt-scope ev-page" aria-label="Evaluar">
      {screen.kind === "list" ? (
        <InstrumentList
          place={place}
          section={top}
          onSection={open}
          go={setScreen}
        />
      ) : (
        <InstrumentGrader
          id={screen.id}
          go={setScreen}
          place={place}
          narrow={narrow}
        />
      )}
    </section>
  ) : (
    <section className="gp-page" aria-label="Evaluar">
      {screen.kind === "report-student" ? (
        <StudentReport tabs={tabs} />
      ) : screen.kind === "report-group" ? (
        <GroupReport tabs={tabs} />
      ) : screen.kind === "edit" ? (
        <InstrumentEditor id={screen.id} go={setScreen} />
      ) : (
        <InstrumentTotals id={screen.id} go={setScreen} />
      )}
    </section>
  );
}

const fieldClass = (f: Field) => `gp-field-${f}`;

type SectionId = "instruments" | "student" | "group";
const SECTIONS: { id: SectionId; label: string }[] = [
  { id: "instruments", label: "Mis instrumentos" },
  { id: "student", label: "Reportes por alumno" },
  { id: "group", label: "Resumen del grupo" },
];

function InstrumentList({
  place,
  section,
  onSection,
  go,
}: {
  place: Place;
  section: SectionId;
  onSection: (id: SectionId) => void;
  go: (s: Screen) => void;
}) {
  const { state, repo, readOnly } = useGroup();
  const students = state.students.filter((s) => enrolledOn(s, state.today));
  const create = (kind: InstrumentKind) => {
    const month = new Intl.DateTimeFormat("es-MX", {
      month: "long",
      timeZone: "UTC",
    }).format(new Date(`${state.today}T12:00:00Z`));
    const prefix =
      kind === "rubric"
        ? "Rúbrica"
        : kind === "checklist"
          ? "Lista de cotejo"
          : "Escala valorativa";
    const id = repo.createInstrument(kind, `${prefix} de ${month}`);
    go({ kind: "edit", id });
  };
  const bar = (
    <div className="bt-bar bt-scope ev-bar">
      <Capsule
        label="Secciones de evaluar"
        value={section}
        onChange={onSection}
        options={SECTIONS}
      />
      <span className="ev-grow" />
      <button
        type="button"
        className="bt-btn is-glass"
        disabled={readOnly}
        onClick={() => create("checklist")}
      >
        + Lista de cotejo
      </button>
      <button
        type="button"
        className="bt-btn is-glass"
        disabled={readOnly}
        onClick={() => create("scale")}
      >
        + Escala valorativa
      </button>
      <button
        type="button"
        className="bt-btn is-primary"
        disabled={readOnly}
        onClick={() => create("rubric")}
      >
        + Nueva rúbrica
      </button>
    </div>
  );
  return (
    <>
      {place(bar)}
      <div className="bt-body">
        <header className="bt-head">
          <h1>Evaluar</h1>
          <span className="bt-note">
            Rúbricas de 4 niveles, listas de cotejo y escalas valorativas
            ligadas a proyecto y campo formativo
          </span>
          <div className="bt-head-actions">
            <SavedPill />
          </div>
        </header>
        <ul className="ev-instruments">
          {state.instruments
            .slice()
            .reverse()
            .map((i) => {
              const t = instrumentTable(i, students, state.grades);
              const dates = instrumentDates(i, state.grades);
              const complete =
                t.graded === students.length && i.items.length > 0;
              return (
                <li key={i.id} className="bt-card ev-instrument">
                  <div className="ev-instrument-main">
                    <p className="bt-cap">
                      {instrumentKindLabel(i.kind)}
                      {i.project ? ` · Proyecto: ${i.project}` : ""} ·{" "}
                      {i.items.length} contenidos
                      {dates.length
                        ? ` · aplicada ${formatShort(dates[0])}${dates.at(-1) !== dates[0] ? ` – ${formatShort(dates.at(-1)!)}` : ""}`
                        : " · sin aplicar"}
                    </p>
                    <h2>{i.title}</h2>
                    <p className="bt-sub">
                      {FIELDS.filter((f) =>
                        i.items.some((x) => x.field === f.id),
                      )
                        .map((f) => f.label)
                        .join(" · ") || "Sin contenidos todavía"}
                    </p>
                  </div>
                  <span className={`ev-count${complete ? " is-done" : ""}`}>
                    {t.graded} / {students.length} alumnos
                  </span>
                  <div className="ev-instrument-actions">
                    <button
                      type="button"
                      className="bt-btn is-plain"
                      onClick={() => go({ kind: "edit", id: i.id })}
                    >
                      Contenidos
                    </button>
                    <button
                      type="button"
                      className="bt-btn is-plain"
                      disabled={!i.items.length}
                      onClick={() => go({ kind: "totals", id: i.id })}
                    >
                      Totales
                    </button>
                    <button
                      type="button"
                      className="bt-btn is-primary"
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
        <p className="bt-foot">
          Los niveles cualitativos (1–4) no se convierten automáticamente a
          calificación 5–10; la calificación de boleta la define la docente.
        </p>
      </div>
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
        crumbs={[
          { label: "Evaluar", onClick: () => go({ kind: "list" }) },
          "Mis instrumentos",
        ]}
        title={instrument.title}
        subtitle={
          instrument.kind === "rubric"
            ? "Rúbrica de 4 niveles (Muy bien 4 · Bien 3 · Regular 2 · Insuficiente 1)"
            : instrument.kind === "scale"
              ? "Escala valorativa de 4 grados (Siempre · Casi siempre · Algunas veces · Requiere apoyo)"
              : "Lista de cotejo (Sí / No) por criterio"
        }
        actions={
          <>
            <SavedPill />
            <button
              type="button"
              className="gp-btn"
              onClick={() => go({ kind: "list" })}
            >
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
      {graded && (
        <p className="gp-muted gp-hint">
          El tipo ya no cambia porque el instrumento tiene evaluaciones
          capturadas.
        </p>
      )}
      <div className="gp-title-edit-row">
        <div className="gp-title-edit">
          <label htmlFor={titleId}>Nombre del instrumento</label>
          <input
            id={titleId}
            className="gp-input"
            value={instrument.title}
            disabled={readOnly}
            onChange={(e) =>
              repo.updateInstrument(id, { title: e.target.value })
            }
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
            onChange={(e) =>
              repo.updateInstrument(id, { project: e.target.value })
            }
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
                      onClick={() =>
                        repo.toggleInstrumentContent(id, i.contentId)
                      }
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
                  <button
                    type="button"
                    className="gp-btn"
                    onClick={() => setAdding(null)}
                  >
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
          {formatGroupLabel(state.group)
            ? `Contenidos de ${formatGroupLabel(state.group)}`
            : "Contenidos del grupo"}{" "}
          <span className="gp-muted">— toca para agregar o quitar</span>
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

function InstrumentGrader({
  id,
  go,
  place,
  narrow,
}: {
  id: string;
  go: (s: Screen) => void;
  place: Place;
  narrow: boolean;
}) {
  const { state, repo, readOnly } = useGroup();
  const instrument = state.instruments.find((i) => i.id === id)!;
  const items = FIELDS.flatMap((f) =>
    instrument.items.filter((i) => i.field === f.id),
  );
  const levels = LEVELS[instrument.kind];
  const max = maxScore(instrument.kind);
  const students = useMemo(
    () => state.students.filter((s) => enrolledOn(s, state.today)).sort(byList),
    [state.students, state.today],
  );
  const scoreOf = (studentId: string, contentId: string) =>
    gradeOf(state.grades, id, studentId, contentId)?.score ?? null;
  const firstOpen = (studentId: string) =>
    Math.max(
      0,
      items.findIndex((it) => scoreOf(studentId, it.contentId) === null),
    );
  const [kept, setKept] = useKept<string>(`calificar:${id}:student`, "");
  const student =
    students.find((s) => s.id === kept) ??
    students.find((s) =>
      items.some((it) => scoreOf(s.id, it.contentId) === null),
    ) ??
    students[0];
  const position = student ? students.indexOf(student) : -1;
  // El alumno inicial se fija: al completarlo no salta solo a otro.
  const startId = student?.id;
  useEffect(() => {
    if (!kept && startId) setKept(startId);
  }, [kept, startId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [active, setActive] = useState(() =>
    student ? firstOpen(student.id) : 0,
  );
  const [query, setQuery] = useState("");
  const searchId = useId();
  const pickId = useId();

  const select = (s: Student | undefined) => {
    if (!s) return;
    setKept(s.id);
    setActive(firstOpen(s.id));
  };
  const totalOf = (studentId: string) =>
    items.reduce((n, it) => n + (scoreOf(studentId, it.contentId) ?? 0), 0);
  const gradedOf = (studentId: string) =>
    items.filter((it) => scoreOf(studentId, it.contentId) !== null).length;
  const doneCount = students.filter(
    (s) => items.length > 0 && gradedOf(s.id) === items.length,
  ).length;

  // Teclas 1–4 (0–1 en lista de cotejo) califican el criterio activo del alumno en pantalla y avanzan.
  useEffect(() => {
    if (readOnly || !student || !items.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      )
        return;
      const match = levels.find((l) => l.key === e.key);
      const item = items[Math.min(active, items.length - 1)];
      if (!match || !item) return;
      e.preventDefault();
      repo.setGrade(id, student.id, item.contentId, match.score);
      if (active < items.length - 1) setActive(active + 1);
      else if (
        items.every(
          (it) =>
            it.contentId === item.contentId ||
            scoreOf(student.id, it.contentId) !== null,
        ) &&
        position < students.length - 1
      ) {
        select(students[position + 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!student || !items.length) return null;
  const fields = FIELDS.filter((f) =>
    instrument.items.some((x) => x.field === f.id),
  );
  const total = totalOf(student.id);
  const maxTotal = items.length * max;
  const graded = gradedOf(student.id);
  const level = levels.find(
    (l) => l.score === Math.round(total / items.length),
  );
  const kindLine =
    instrument.kind === "rubric"
      ? "Rúbrica · 4 niveles"
      : instrument.kind === "scale"
        ? "Escala valorativa · 4 grados"
        : "Lista de cotejo · Sí / No";
  const keys = instrument.kind === "checklist" ? "teclas 0–1" : "teclas 1–4";
  const shown = students.filter((s) =>
    s.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const bar = (
    <div className="bt-bar bt-scope ev-bar">
      <div className="ev-crumb">
        <button
          type="button"
          className="ev-back"
          aria-label="Volver a Mis instrumentos"
          onClick={() => go({ kind: "list" })}
        >
          <UiIcon name="chevron-left" size={16} />
        </button>
        <b title={instrument.title}>{instrument.title}</b>
        <span className="ev-badge">
          {fields.length === 1 ? fields[0].short : `${fields.length} campos`}
        </span>
      </div>
      <span
        className="bt-seg ev-progress"
        role="status"
        aria-label="Avance del grupo"
      >
        <span className="ev-progress-text">
          {doneCount} de {students.length}
        </span>
        <span className="ev-meter" aria-hidden="true">
          <i
            style={{
              width: `${students.length ? (doneCount / students.length) * 100 : 0}%`,
            }}
          />
        </span>
      </span>
      <button
        type="button"
        className="bt-btn is-glass"
        onClick={() => go({ kind: "edit", id })}
      >
        Contenidos
      </button>
      <button
        type="button"
        className="bt-btn is-glass"
        onClick={() => go({ kind: "totals", id })}
      >
        Ver totales
      </button>
    </div>
  );

  return (
    <>
      {place(bar)}
      <div className="ev-grade">
        {narrow ? (
          <div className="ev-pick-m">
            <label htmlFor={pickId}>Alumno</label>
            <select
              id={pickId}
              className="bt-select"
              value={student.id}
              onChange={(e) =>
                select(students.find((s) => s.id === e.target.value))
              }
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.listNumber}. {s.name}
                  {gradedOf(s.id) === items.length ? " ✓" : ""}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <aside className="bt-card ev-students" aria-label="Alumnos">
            <div className="ev-search">
              <UiIcon name="search" size={16} />
              <label className="gp-sr" htmlFor={searchId}>
                Buscar alumno
              </label>
              <input
                id={searchId}
                type="search"
                placeholder="Buscar"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
              />
            </div>
            <ul>
              {shown.map((s) => {
                const now = s.id === student.id;
                const done = gradedOf(s.id) > 0;
                const absent =
                  attendanceStatusOf(state.attendance, s.id, state.today) ===
                  "absent";
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      className={`ev-student${now ? " is-now" : ""}`}
                      aria-current={now ? "true" : undefined}
                      onClick={() => select(s)}
                    >
                      <span className="ev-student-n">{s.listNumber}</span>
                      <span className="ev-student-name">{s.name}</span>
                      {now ? (
                        <span className="ev-now">ahora</span>
                      ) : done ? (
                        <span className="ev-student-total">
                          {totalOf(s.id)}
                        </span>
                      ) : absent ? (
                        <span className="ev-student-absent">faltó</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
              {shown.length === 0 && (
                <li className="bt-empty">Sin coincidencias</li>
              )}
            </ul>
          </aside>
        )}
        <div className="ev-work">
          <header className="ev-who">
            <div>
              <p className="bt-cap">
                N.º {student.listNumber} · {kindLine} · {keys}
              </p>
              <h1>{student.name}</h1>
            </div>
            <div
              className="bt-seg ev-step"
              role="group"
              aria-label="Cambiar de alumno"
            >
              <button
                type="button"
                className="bt-seg-i"
                disabled={position <= 0}
                onClick={() => select(students[position - 1])}
              >
                <UiIcon name="chevron-left" size={15} />
                Anterior
              </button>
              <button
                type="button"
                className="bt-seg-i"
                disabled={position >= students.length - 1}
                onClick={() => select(students[position + 1])}
              >
                Siguiente
                <UiIcon name="chevron-right" size={15} />
              </button>
            </div>
          </header>
          <ol className="ev-criteria">
            {items.map((it, i) => {
              const c = state.contents.find((x) => x.id === it.contentId)!;
              const score = scoreOf(student.id, it.contentId);
              return (
                <li
                  key={it.contentId}
                  className={`bt-card ev-crit${i === active ? " is-active" : ""}`}
                  aria-current={i === active ? "step" : undefined}
                >
                  <p className="ev-crit-title">
                    <span className="ev-crit-n">{i + 1}</span>
                    {c.title}
                  </p>
                  <div
                    className="ev-levels"
                    role="radiogroup"
                    aria-label={`${c.title} de ${student.name}`}
                  >
                    {levels.map((l) => (
                      <button
                        key={l.score}
                        type="button"
                        role="radio"
                        aria-checked={score === l.score}
                        disabled={readOnly}
                        className={`ev-level${score === l.score ? " is-on" : ""}`}
                        onClick={() => {
                          repo.setGrade(
                            id,
                            student.id,
                            it.contentId,
                            score === l.score ? null : l.score,
                          );
                          setActive(i);
                        }}
                      >
                        {l.label}
                        <span>{l.score}</span>
                      </button>
                    ))}
                  </div>
                  <p className="ev-crit-field">{fieldLabel(it.field)}</p>
                </li>
              );
            })}
          </ol>
          <div className="ev-foot">
            <SavedPill />
            <div className="ev-total" aria-live="polite">
              <p className="bt-cap">Total</p>
              <p className="ev-total-v">
                {total}
                <small>/{maxTotal}</small>
                {graded === items.length && level ? (
                  <span>{level.label}</span>
                ) : graded > 0 ? (
                  <em>
                    {graded} de {items.length} criterios
                  </em>
                ) : null}
              </p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function InstrumentTotals({ id, go }: { id: string; go: (s: Screen) => void }) {
  const { state } = useGroup();
  const instrument = state.instruments.find((i) => i.id === id)!;
  const students = state.students
    .filter(
      (s) =>
        enrolledOn(s, state.today) ||
        state.grades.some((g) => g.instrumentId === id && g.studentId === s.id),
    )
    .sort(byList);
  return (
    <>
      <PageHead
        crumbs={[
          { label: "Evaluar", onClick: () => go({ kind: "list" }) },
          instrument.title,
        ]}
        title={`${instrument.title} · Totales`}
        subtitle={`${instrumentKindLabel(instrument.kind)} · nivel por alumno y contenido, agrupado por campo formativo (sin conversión a 5–10)`}
        actions={
          <>
            <button
              type="button"
              className="gp-btn"
              onClick={() => go({ kind: "list" })}
            >
              ‹ Mis instrumentos
            </button>
            <button
              type="button"
              className="gp-btn is-primary"
              onClick={() => go({ kind: "grade", id })}
            >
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

function ScoreTable({
  instrument,
  students,
}: {
  instrument: Instrument;
  students: Student[];
}) {
  const { state } = useGroup();
  const t = instrumentTable(instrument, students, state.grades);
  const content = (cid: string) => state.contents.find((c) => c.id === cid)!;
  const levels = LEVELS[instrument.kind];
  const cell = (score: Score | null) => {
    const l = levels.find((x) => x.score === score);
    return (
      <span className={`gp-score is-${l?.tone ?? "pending"}`}>
        {score ?? "—"}
      </span>
    );
  };
  return (
    <ScoreTableView
      t={t}
      content={content}
      student={(sid) => students.find((s) => s.id === sid)!}
      cell={cell}
    />
  );
}

// ------------------------------------------------------------------ reportes

function usePeriod(): [Period, (p: Period) => void] {
  const { state } = useGroup();
  const current =
    periodOf(state.today, state.schoolYear) ?? state.schoolYear.periods[0];
  const [n, setN] = useKept<1 | 2 | 3>("reportes:period", current.n);
  const period = state.schoolYear.periods.find((p) => p.n === n) ?? current;
  return [period, (p) => setN(p.n)];
}

function PeriodSelect({
  period,
  onChange,
}: {
  period: Period;
  onChange: (p: Period) => void;
}) {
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
        onChange={(e) =>
          onChange(
            state.schoolYear.periods.find(
              (p) => p.n === Number(e.target.value),
            )!,
          )
        }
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
  const range = {
    start: period.start,
    end: period.end < state.today ? period.end : state.today,
  };
  const students = state.students
    .filter((s) => enrolledDuring(s, range))
    .sort(byList);
  const attendance = attendanceTotals(
    students,
    state.attendance,
    range,
    state.schoolYear,
  );
  const annexes = annexCompliance(
    students,
    state.annexes,
    state.annexMarks,
    state.attendance,
    range,
    state.schoolYear,
  );
  const participation = participationTotals(
    students,
    state.participation,
    range,
  );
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
  const student =
    data.students[Math.min(index, Math.max(0, data.students.length - 1))];
  const key = `${period.n}:${student?.id ?? ""}`;
  const draft =
    state.savedComments[key] ??
    state.drafts.student[student?.id ?? ""] ??
    state.drafts.studentFallback.replace(
      "{nombre}",
      student ? shortName(student) : "",
    );
  const [text, setText] = useState(draft);
  useEffect(() => {
    setText(draft);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const textId = useId();
  if (!student) return null;

  const a = data.attendance.rows.find((r) => r.studentId === student.id)!;
  const x = data.annexes.rows.find((r) => r.studentId === student.id)!;
  const fields = fieldAverages(
    [student.id],
    state.instruments,
    state.grades,
    data.range,
  );
  const behaviorCount = data.behavior.filter(
    (b) => b.studentId === student.id,
  ).length;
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
            <button
              type="button"
              className="gp-btn"
              disabled={index === 0}
              onClick={() => setIndex(index - 1)}
            >
              ‹ Anterior
            </button>
            <button
              type="button"
              className="gp-btn"
              disabled={index >= data.students.length - 1}
              onClick={() => setIndex(index + 1)}
            >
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
                {data.participation.per.get(student.id)} (grupo:{" "}
                {Math.round(data.participation.average)})
              </dd>
            </div>
            <div>
              <dt>Conducta</dt>
              <dd>
                {behaviorCount === 1
                  ? "1 cosa a mejorar"
                  : `${behaviorCount} cosas a mejorar`}
              </dd>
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
            Borrador editable armado con los datos del trimestre. Revísalo antes
            de copiarlo a SISEP (los niveles 1–4 no se convierten a 5–10).
          </p>
          <div className="gp-card">
            <div className="gp-card-title">
              <label htmlFor={textId}>Comentario para SISEP</label>
              <span
                className={`gp-muted${text.length > 500 ? " gp-error" : ""}`}
              >
                {text.length} / 500 caracteres
              </span>
            </div>
            <textarea
              id={textId}
              className="gp-comment"
              rows={6}
              value={text}
              disabled={readOnly}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
          <div className="gp-actions-row">
            <button
              type="button"
              className="gp-btn"
              disabled={readOnly || text === draft}
              onClick={() => repo.saveComment(key, text)}
            >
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
  const fields = fieldAverages(
    ids,
    state.instruments,
    state.grades,
    data.range,
  );
  const scaledGrades = state.grades.filter(
    (g) =>
      g.date >= data.range.start &&
      g.date <= data.range.end &&
      (state.instruments.find((i) => i.id === g.instrumentId)?.kind ===
        "rubric" ||
        state.instruments.find((i) => i.id === g.instrumentId)?.kind ===
          "scale"),
  );
  const overall = scaledGrades.length
    ? scaledGrades.reduce((n, g) => n + g.score, 0) / scaledGrades.length
    : null;
  const annexDone = data.annexes.rows.reduce((n, r) => n + r.done, 0);
  const annexAll = data.annexes.rows.reduce(
    (n, r) => n + r.done + r.notDone,
    0,
  );
  const needs = data.students
    .map((s) => {
      const a = data.attendance.rows.find((r) => r.studentId === s.id)!;
      const x = data.annexes.rows.find((r) => r.studentId === s.id)!;
      const b = data.behavior.filter((n) => n.studentId === s.id).length;
      const mine = scaledGrades.filter((g) => g.studentId === s.id);
      const rubric = mine.length
        ? mine.reduce((n, g) => n + g.score, 0) / mine.length
        : null;
      const flags: { text: string; tone: "danger" | "ochre" }[] = [];
      if (a.absent >= 5)
        flags.push({ text: `${a.absent} inasistencias`, tone: "danger" });
      if (b >= 2) flags.push({ text: `${b} cosas a mejorar`, tone: "danger" });
      if (x.notDone >= 5)
        flags.push({ text: `${x.notDone} anexos sin cumplir`, tone: "danger" });
      if (rubric !== null && rubric < 2.2)
        flags.push({
          text: `Rúbricas ${rubric.toFixed(1)} / 4`,
          tone: "ochre",
        });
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
        <span className="gp-stat is-sage">
          Asistencia {pct(data.attendance.group.rate)}
        </span>
        <span className="gp-stat is-sage">
          Anexos {pct(annexAll ? annexDone / annexAll : null)} cumplidos
        </span>
        <span className="gp-stat is-muted">
          Participación {Math.round(data.participation.average)} por alumno
        </span>
        <span className="gp-stat is-ochre">
          Nivel rúbricas {avg(overall)} / 4
        </span>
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
                          state.instruments
                            .find((i) => i.id === g.instrumentId)!
                            .items.some(
                              (i) =>
                                i.contentId === g.contentId && i.field === f.id,
                            ),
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
