import { useId, useState, type FormEvent } from "react";
import { ExactConfirmDialog } from "../ExactConfirmDialog";
import { MAX_ROSTER_STUDENTS, parseStudentRosterText } from "../roster-parser";
import { Dialog } from "../ui";
import {
  NOTEBOOKS_LABELS,
  OWN_NAME_LABELS,
  SISAT_LABELS,
  WRITING_LEVEL_LABELS,
  annexCompliance,
  attendanceTotals,
  byList,
  canSaveUsaerBap,
  enrolledOn,
  formatGroupLabel,
  formatWithYear,
  schoolYearRange,
  type ISODate,
  type NotebooksStatus,
  type OwnNameLevel,
  type SisatLevel,
  type Student,
  type StudentSex,
  type WritingLevel,
} from "./model";
import type { GroupRepository } from "./store";
import { PageHead, SavedPill, pct, useGroup } from "./shared";

export function StudentsView() {
  const { state, repo, readOnly } = useGroup();
  const [dialog, setDialog] = useState<
    null | "add" | { withdraw: string } | { profile: string } | { remove: Student }
  >(null);
  const range = {
    start: state.schoolYear.start,
    end: state.today < state.schoolYear.end ? state.today : state.schoolYear.end,
  };
  const all = state.students.slice().sort(byList);
  const active = all.filter((s) => enrolledOn(s, state.today) || s.joinedOn > state.today);
  const withdrawn = all.filter((s) => s.leftOn && s.leftOn <= state.today);
  const attendance = attendanceTotals(all, state, range);
  const annexes = annexCompliance(all, state.annexes, state.annexMarks, state.attendance, schoolYearRange(state.schoolYear), state.schoolYear);
  const behavior = (id: string) => state.behavior.filter((b) => b.studentId === id).length;

  const women = active.filter((s) => s.sex === "F").length;
  const men = active.filter((s) => s.sex === "M").length;
  const repeaters = active.filter((s) => s.repeater).length;
  const usaerCount = active.filter((s) => Boolean(s.usaerBap?.trim())).length;

  const row = (s: Student, actions: boolean) => {
    const a = attendance.rows.find((r) => r.studentId === s.id)!;
    const x = annexes.rows.find((r) => r.studentId === s.id)!;
    const latestWriting = s.writingLevel?.m3 ?? s.writingLevel?.m2 ?? s.writingLevel?.m1;
    const sisatRisk =
      s.sisat?.lectura === "requiere_apoyo" ||
      s.sisat?.escritura === "requiere_apoyo" ||
      s.sisat?.calculo === "requiere_apoyo";
    return (
      <tr key={s.id} className="gp-student-row">
        <td className="gp-n gp-student-cell-num" data-label="#">{s.listNumber}</td>
        <td className="gp-student-cell-name">
          <div className="gp-student-row-name">
            <span className="gp-student-mobile-num" aria-hidden="true">#{s.listNumber}</span>
            <span>{s.name}</span>
            {s.sex && <span className="gp-tag is-muted">{s.sex === "F" ? "M" : "H"}</span>}
            {s.repeater && <span className="gp-tag is-ochre">Repetidor</span>}
            {s.usaerBap && (
              <span className="gp-tag is-ochre" title="Visible solo para ti; se borra al terminar el ciclo">
                USAER/BAP
              </span>
            )}
            {s.joinedOn > state.schoolYear.start && <span className="gp-tag is-sage">Alta {formatWithYear(s.joinedOn)}</span>}
            {s.leftOn && <span className="gp-tag is-muted">Baja {formatWithYear(s.leftOn)}</span>}
          </div>
          {(latestWriting || sisatRisk) && (
            <div className="gp-student-row-meta">
              {latestWriting && <span>Escritura: {WRITING_LEVEL_LABELS[latestWriting]}</span>}
              {sisatRisk && <span> · SISAT: requiere apoyo</span>}
            </div>
          )}
        </td>
        <td className="gp-c gp-student-cell-metric" data-label="Asistencia">{pct(a.rate)}</td>
        <td className="gp-c gp-student-cell-metric" data-label="Anexos">
          {x.done} / {x.done + x.notDone}
        </td>
        <td className="gp-c gp-student-cell-metric" data-label="Conducta">{behavior(s.id) || "—"}</td>
        <td className="gp-c gp-row-actions gp-student-cell-actions">
          <button
            type="button"
            className="gp-link"
            onClick={() => setDialog({ profile: s.id })}
            aria-label={`Editar ficha de ${s.name}`}
          >
            Ficha
          </button>
          {actions && !readOnly && (
            <button
              type="button"
              className="gp-link"
              onClick={() => setDialog({ withdraw: s.id })}
              aria-label={`Dar de baja a ${s.name}`}
            >
              Dar de baja
            </button>
          )}
          {!readOnly && repo.deleteStudent && (
            <button
              type="button"
              className="gp-link is-danger"
              onClick={() => setDialog({ remove: s })}
              aria-label={`Eliminar a ${s.name}`}
            >
              Eliminar
            </button>
          )}
        </td>
      </tr>
    );
  };

  const head = (
    <thead>
      <tr>
        <th className="gp-n">#</th>
        <th>Nombre y seguimiento</th>
        <th className="gp-c">Asistencia</th>
        <th className="gp-c">Anexos</th>
        <th className="gp-c">Conducta</th>
        <th className="gp-c">
          <span className="gp-sr">Acciones</span>
        </th>
      </tr>
    </thead>
  );

  return (
    <section className="gp-page" aria-label="Alumnos">
      <PageHead
        crumbs={["Mi grupo", "Alumnos"]}
        title={[formatGroupLabel(state.group), "Alumnos"].filter(Boolean).join(" · ")}
        subtitle={`${active.length} alumnos activos · Datos de grupo y ficha de zona · Solo tú ves USAER/BAP`}
        actions={
          <>
            <SavedPill />
            <button type="button" className="gp-btn" disabled={readOnly} onClick={() => setDialog({ withdraw: "" })}>
              Dar de baja
            </button>
            <button type="button" className="gp-btn is-primary" disabled={readOnly} onClick={() => setDialog("add")}>
              + Agregar alumnos
            </button>
          </>
        }
      />

      <div className="gp-stats" aria-label="Resumen del grupo">
        <span className="gp-stat is-sage">{active.length} activos</span>
        <span className="gp-stat is-muted">
          {women} mujeres · {men} hombres
        </span>
        <span className="gp-stat is-ochre">{repeaters} repetidores</span>
        <span className="gp-stat is-ochre" title="Visible solo para la cuenta propietaria">
          {usaerCount} USAER/BAP (privado)
        </span>
      </div>

      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-card gp-scroll gp-students-card">
            <table className="gp-table gp-students-table">
              <caption className="gp-sr">Alumnos activos</caption>
              {head}
              <tbody>{active.map((s) => row(s, true))}</tbody>
            </table>
          </div>
          {withdrawn.length > 0 && (
            <>
              <h2 className="gp-kicker">Dados de baja · conservan su historial</h2>
              <div className="gp-card gp-scroll gp-students-card">
                <table className="gp-table gp-students-table">
                  <caption className="gp-sr">Alumnos dados de baja</caption>
                  {head}
                  <tbody>{withdrawn.map((s) => row(s, false))}</tbody>
                </table>
              </div>
            </>
          )}
        </div>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">Datos para ficha de zona</h2>
            <div className="gp-card-body">
              <p>
                Toca <b>Ficha</b> en cualquier alumno para capturar sexo, repetidor, nombre propio, nivel de escritura (3 momentos CTE), SISAT y libretas.
              </p>
              <p className="gp-muted">
                USAER/BAP es privado para tu cuenta, requiere fecha de fin en Ciclo escolar y se borra automáticamente al cerrar el ciclo.
              </p>
              <p className="gp-muted">
                Sin CURP, fotos, domicilio ni datos de padres. Dar de baja conserva el historial y saca al alumno de la captura diaria.
              </p>
            </div>
          </div>
        </aside>
      </div>

      {dialog === "add" && <AddStudentDialog onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === "object" && "withdraw" in dialog && (
        <WithdrawDialog initial={dialog.withdraw} onClose={() => setDialog(null)} />
      )}
      {dialog && typeof dialog === "object" && "profile" in dialog && (
        <StudentProfileDialog studentId={dialog.profile} onClose={() => setDialog(null)} />
      )}
      {dialog && typeof dialog === "object" && "remove" in dialog && repo.deleteStudent && (
        <ExactConfirmDialog
          title="Eliminar alumno"
          entityName={dialog.remove.name}
          impactSummary="Dar de baja conserva el historial; eliminar borra al alumno, toda su asistencia, anexos, conducta, evaluaciones, USAER/BAP y su historial."
          confirmLabel="Eliminar alumno"
          onConfirm={async (typed) => {
            try {
              await repo.deleteStudent!(dialog.remove.id, typed);
              return { ok: true };
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : "No se pudo eliminar al alumno.",
              };
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}

function StudentProfileDialog({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const { state, repo, readOnly, navigate } = useGroup();
  const student = state.students.find((s) => s.id === studentId);
  const usaerAllowed = canSaveUsaerBap(state.schoolYear);
  const [sex, setSex] = useState<StudentSex>(student?.sex ?? "F");
  const [repeater, setRepeater] = useState(Boolean(student?.repeater));
  const [usaerBap, setUsaerBap] = useState(student?.usaerBap ?? "");
  const [ownName, setOwnName] = useState<OwnNameLevel>(student?.ownName ?? "si");
  const [m1, setM1] = useState<WritingLevel | "">(student?.writingLevel?.m1 ?? "");
  const [m2, setM2] = useState<WritingLevel | "">(student?.writingLevel?.m2 ?? "");
  const [m3, setM3] = useState<WritingLevel | "">(student?.writingLevel?.m3 ?? "");
  const [lectura, setLectura] = useState<SisatLevel | "">(student?.sisat?.lectura ?? "");
  const [escritura, setEscritura] = useState<SisatLevel | "">(student?.sisat?.escritura ?? "");
  const [calculo, setCalculo] = useState<SisatLevel | "">(student?.sisat?.calculo ?? "");
  const [notebooks, setNotebooks] = useState<NotebooksStatus>(student?.notebooks ?? "al_dia");
  const [error, setError] = useState("");

  const ids = {
    sex: useId(),
    repeater: useId(),
    usaer: useId(),
    ownName: useId(),
    m1: useId(),
    m2: useId(),
    m3: useId(),
    lectura: useId(),
    escritura: useId(),
    calculo: useId(),
    notebooks: useId(),
  };

  if (!student) return null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const res = repo.updateStudentProfile(student.id, {
      sex,
      repeater,
      usaerBap,
      ownName,
      writingLevel: {
        ...(m1 ? { m1 } : {}),
        ...(m2 ? { m2 } : {}),
        ...(m3 ? { m3 } : {}),
      },
      sisat: {
        ...(lectura ? { lectura } : {}),
        ...(escritura ? { escritura } : {}),
        ...(calculo ? { calculo } : {}),
      },
      notebooks,
    });
    if (!res.ok) {
      setError(res.reason);
      return;
    }
    onClose();
  };

  return (
    <Dialog title={`Ficha de ${student.name}`} onClose={onClose} className="gp-dialog gp-dialog-wide">
      <form className="gp-form-body" onSubmit={submit}>
        <h2 className="gp-dialog-title">
          #{student.listNumber} · {student.name}
        </h2>
        <p className="gp-muted">Datos para la ficha de grupo de zona (3 momentos CTE). Solo tú ves USAER/BAP.</p>

        <div className="gp-form-grid">
          <div>
            <label htmlFor={ids.sex}>Sexo</label>
            <select id={ids.sex} className="gp-input" value={sex} disabled={readOnly} onChange={(e) => setSex(e.target.value as StudentSex)}>
              <option value="F">Mujer</option>
              <option value="M">Hombre</option>
            </select>
          </div>
          <div>
            <label htmlFor={ids.ownName}>Nombre propio</label>
            <select
              id={ids.ownName}
              className="gp-input"
              value={ownName}
              disabled={readOnly}
              onChange={(e) => setOwnName(e.target.value as OwnNameLevel)}
            >
              {(Object.keys(OWN_NAME_LABELS) as OwnNameLevel[]).map((k) => (
                <option key={k} value={k}>
                  {OWN_NAME_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.notebooks}>Libretas</label>
            <select
              id={ids.notebooks}
              className="gp-input"
              value={notebooks}
              disabled={readOnly}
              onChange={(e) => setNotebooks(e.target.value as NotebooksStatus)}
            >
              {(Object.keys(NOTEBOOKS_LABELS) as NotebooksStatus[]).map((k) => (
                <option key={k} value={k}>
                  {NOTEBOOKS_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="gp-checkbox" htmlFor={ids.repeater}>
          <input
            id={ids.repeater}
            type="checkbox"
            checked={repeater}
            disabled={readOnly}
            onChange={(e) => setRepeater(e.target.checked)}
          />
          <span>Alumno repetidor</span>
        </label>

        <label htmlFor={ids.usaer}>USAER / BAP (privado · se borra al fin del ciclo)</label>
        <input
          id={ids.usaer}
          className="gp-input"
          value={usaerBap}
          disabled={readOnly || !usaerAllowed}
          placeholder={usaerAllowed ? "Opcional: apoyo o seguimiento…" : "Configura fecha de fin en Ciclo escolar para habilitar"}
          onChange={(e) => setUsaerBap(e.target.value)}
        />
        {!usaerAllowed && (
          <p className="gp-muted">
            Sin fecha de fin del ciclo no se puede guardar USAER/BAP.{" "}
            <button
              type="button"
              className="gp-link"
              onClick={() => {
                onClose();
                navigate("ciclo");
              }}
            >
              Configurar Ciclo escolar
            </button>
          </p>
        )}

        <p className="gp-kicker">Nivel de escritura (3 momentos CTE)</p>
        <div className="gp-form-grid">
          <div>
            <label htmlFor={ids.m1}>1.er momento (oct–nov)</label>
            <select id={ids.m1} className="gp-input" value={m1} disabled={readOnly} onChange={(e) => setM1(e.target.value as WritingLevel | "")}>
              <option value="">Sin capturar</option>
              {(Object.keys(WRITING_LEVEL_LABELS) as WritingLevel[]).map((k) => (
                <option key={k} value={k}>
                  {WRITING_LEVEL_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.m2}>2.º momento (abr–may)</label>
            <select id={ids.m2} className="gp-input" value={m2} disabled={readOnly} onChange={(e) => setM2(e.target.value as WritingLevel | "")}>
              <option value="">Sin capturar</option>
              {(Object.keys(WRITING_LEVEL_LABELS) as WritingLevel[]).map((k) => (
                <option key={k} value={k}>
                  {WRITING_LEVEL_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.m3}>3.er momento (jun)</label>
            <select id={ids.m3} className="gp-input" value={m3} disabled={readOnly} onChange={(e) => setM3(e.target.value as WritingLevel | "")}>
              <option value="">Sin capturar</option>
              {(Object.keys(WRITING_LEVEL_LABELS) as WritingLevel[]).map((k) => (
                <option key={k} value={k}>
                  {WRITING_LEVEL_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="gp-kicker">SISAT</p>
        <div className="gp-form-grid">
          <div>
            <label htmlFor={ids.lectura}>Lectura</label>
            <select id={ids.lectura} className="gp-input" value={lectura} disabled={readOnly} onChange={(e) => setLectura(e.target.value as SisatLevel | "")}>
              <option value="">Sin capturar</option>
              {(Object.keys(SISAT_LABELS) as SisatLevel[]).map((k) => (
                <option key={k} value={k}>
                  {SISAT_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.escritura}>Escritura</label>
            <select id={ids.escritura} className="gp-input" value={escritura} disabled={readOnly} onChange={(e) => setEscritura(e.target.value as SisatLevel | "")}>
              <option value="">Sin capturar</option>
              {(Object.keys(SISAT_LABELS) as SisatLevel[]).map((k) => (
                <option key={k} value={k}>
                  {SISAT_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.calculo}>Cálculo mental</label>
            <select id={ids.calculo} className="gp-input" value={calculo} disabled={readOnly} onChange={(e) => setCalculo(e.target.value as SisatLevel | "")}>
              <option value="">Sin capturar</option>
              {(Object.keys(SISAT_LABELS) as SisatLevel[]).map((k) => (
                <option key={k} value={k}>
                  {SISAT_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <p className="gp-error" role="alert">
            {error}
          </p>
        )}
        <div className="gp-two">
          <button type="button" className="gp-btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="gp-btn is-primary" disabled={readOnly}>
            Guardar ficha
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** La lista entra completa o no entra: una sola operación, y sin inventar sexo ni otros datos. */
export function addRoster(repo: Pick<GroupRepository, "addStudent" | "runBatch">, names: string[], joinedOn: ISODate) {
  const addAll = () => names.forEach((name) => repo.addStudent(name, joinedOn));
  if (repo.runBatch) repo.runBatch(addAll);
  else addAll();
}

const sameName = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f,]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

function AddStudentDialog({ onClose }: { onClose: () => void }) {
  const { state, repo } = useGroup();
  const active = state.students.filter((s) => !s.leftOn || s.leftOn > state.today).length;
  // Con el grupo vacío lo normal es traer la lista completa; después, a quien llega.
  const empty = state.students.length === 0;
  const [mode, setMode] = useState<"one" | "list">(empty ? "list" : "one");
  const [roster, setRoster] = useState("");
  const [joinColumns, setJoinColumns] = useState(false);
  const [surnames, setSurnames] = useState("");
  const [given, setGiven] = useState("");
  const [sex, setSex] = useState<StudentSex | "">("");
  const [joinedOn, setJoinedOn] = useState(
    empty && state.schoolYear.start && state.schoolYear.start <= state.today ? state.schoolYear.start : state.today,
  );
  const [error, setError] = useState("");
  const ids = { surnames: useId(), given: useId(), sex: useId(), date: useId(), roster: useId() };
  const parsed = parseStudentRosterText(roster, { maxStudents: Math.max(0, MAX_ROSTER_STUDENTS - active), joinColumns });
  const count = parsed.names.length;
  // Un nombre repetido puede ser cierto: se avisa, no se quita.
  const known = new Set(state.students.map((s) => sameName(s.name)));
  const repeated = parsed.names.filter((name) => {
    const key = sameName(name);
    if (known.has(key)) return true;
    known.add(key);
    return false;
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const room = MAX_ROSTER_STUDENTS - active;
    if (room <= 0) {
      setError(`Un grupo tiene hasta ${MAX_ROSTER_STUDENTS} alumnos y éste ya está lleno.`);
      return;
    }
    if (mode === "one" ? !surnames.trim() || !given.trim() : !count) {
      setError(mode === "one" ? "Escribe apellidos y nombre." : "Pega un nombre por renglón.");
      return;
    }
    if (mode === "list" && parsed.truncated) {
      setError(`Un grupo tiene hasta ${MAX_ROSTER_STUDENTS} alumnos: sobran ${parsed.truncated}.`);
      return;
    }
    if (joinedOn < state.schoolYear.start || joinedOn > state.schoolYear.end) {
      setError("La fecha de alta debe estar dentro del ciclo.");
      return;
    }
    if (mode === "one") {
      repo.addStudent(`${surnames.trim()}, ${given.trim()}`, joinedOn, sex ? { sex } : undefined);
    } else {
      addRoster(repo, parsed.names, joinedOn);
    }
    onClose();
  };
  return (
    <Dialog title="Agregar alumnos" onClose={onClose} className="gp-dialog">
      <form className="gp-form-body" onSubmit={submit}>
        <h2 className="gp-dialog-title">Agregar alumnos</h2>
        <div className="gp-tabs is-small" role="group" aria-label="Cómo agregar">
          {([["one", "Un alumno"], ["list", "Pegar la lista"]] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`gp-tab${mode === id ? " is-on" : ""}`}
              aria-pressed={mode === id}
              onClick={() => {
                setMode(id);
                setError("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === "list" ? (
          <>
            <label htmlFor={ids.roster}>Un nombre por renglón, como en tu lista de Excel o WhatsApp</label>
            <textarea
              id={ids.roster}
              className="gp-input"
              rows={9}
              value={roster}
              placeholder={"1. Apellidos y nombre\n2. Apellidos y nombre"}
              onChange={(e) => setRoster(e.target.value)}
              autoFocus
            />
            <p className="gp-muted" role="status">
              {count === 0 ? "Se agregan al final, en este orden." : `${count} ${count === 1 ? "alumno" : "alumnos"}. Revisa que los nombres estén completos:`}
              {parsed.droppedExtraColumns && " Sólo se toman los nombres; lo demás no se guarda."}
              {parsed.truncated > 0 && ` Sobran ${parsed.truncated}: un grupo tiene hasta ${MAX_ROSTER_STUDENTS}.`}
              {repeated.length > 0 && ` Repetidos: ${repeated.join(", ")}.`}
            </p>
            {parsed.splitName && (
              <label className="gp-checkbox">
                <input type="checkbox" checked={joinColumns} onChange={(e) => setJoinColumns(e.target.checked)} />
                <span>Mi lista trae apellidos y nombre en columnas separadas</span>
              </label>
            )}
            {count > 0 && (
              <ol className="gp-roster-preview" tabIndex={0} aria-label="Nombres que se van a agregar">
                {parsed.names.map((name, i) => <li key={i}>{name}</li>)}
              </ol>
            )}
          </>
        ) : (
          <>
        <label htmlFor={ids.surnames}>Apellidos</label>
        <input id={ids.surnames} className="gp-input" value={surnames} onChange={(e) => setSurnames(e.target.value)} autoFocus />
        <label htmlFor={ids.given}>Nombre(s)</label>
        <input id={ids.given} className="gp-input" value={given} onChange={(e) => setGiven(e.target.value)} />
        <label htmlFor={ids.sex}>Sexo</label>
        <select id={ids.sex} className="gp-input" value={sex} onChange={(e) => setSex(e.target.value as StudentSex)}>
          <option value="">Sin indicar</option>
          <option value="F">Mujer</option>
          <option value="M">Hombre</option>
        </select>
          </>
        )}
        <label htmlFor={ids.date}>Fecha de alta</label>
        <input
          id={ids.date}
          className="gp-input"
          type="date"
          value={joinedOn}
          min={state.schoolYear.start}
          max={state.schoolYear.end}
          onChange={(e) => setJoinedOn(e.target.value)}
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
            {mode === "list" && count > 1 ? `Agregar ${count}` : "Agregar"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function WithdrawDialog({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { state, repo } = useGroup();
  const active = state.students.filter((s) => enrolledOn(s, state.today)).sort(byList);
  const [studentId, setStudentId] = useState(initial);
  const [leftOn, setLeftOn] = useState(state.today);
  const [error, setError] = useState("");
  const ids = { student: useId(), date: useId() };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const s = active.find((x) => x.id === studentId);
    if (!s) {
      setError("Elige al alumno.");
      return;
    }
    if (leftOn <= s.joinedOn || leftOn > state.today) {
      setError("La fecha de baja debe ser posterior al alta y no después de hoy.");
      return;
    }
    repo.withdrawStudent(studentId, leftOn);
    onClose();
  };
  return (
    <Dialog title="Dar de baja" onClose={onClose} className="gp-dialog">
      <form className="gp-form-body" onSubmit={submit}>
        <h2 className="gp-dialog-title">Dar de baja a un alumno</h2>
        <p className="gp-muted">Desde esa fecha deja de aparecer en la captura diaria. Su historial y las entregas de meses anteriores se conservan.</p>
        <label htmlFor={ids.student}>Alumno</label>
        <select id={ids.student} className="gp-input" value={studentId} onChange={(e) => setStudentId(e.target.value)} autoFocus>
          <option value="">Elige un alumno…</option>
          {active.map((s) => (
            <option key={s.id} value={s.id}>
              {s.listNumber}. {s.name}
            </option>
          ))}
        </select>
        <label htmlFor={ids.date}>Fecha de baja</label>
        <input id={ids.date} className="gp-input" type="date" value={leftOn} max={state.today} onChange={(e) => setLeftOn(e.target.value)} />
        {error && (
          <p className="gp-error" role="alert">
            {error}
          </p>
        )}
        <div className="gp-two">
          <button type="button" className="gp-btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="gp-btn is-danger">
            Dar de baja
          </button>
        </div>
      </form>
    </Dialog>
  );
}
