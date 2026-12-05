import { useId, useState, type FormEvent } from "react";
import { Dialog } from "../ui";
import {
  annexCompliance, attendanceTotals, byList, enrolledOn, formatWithYear, schoolYearRange, type Student,
} from "./model";
import { PageHead, SavedPill, pct, useGroup } from "./shared";

export function StudentsView() {
  const { state, readOnly } = useGroup();
  const [dialog, setDialog] = useState<null | "add" | { withdraw: string }>(null);
  const range = { start: state.schoolYear.start, end: state.today < state.schoolYear.end ? state.today : state.schoolYear.end };
  const all = state.students.slice().sort(byList);
  const active = all.filter((s) => enrolledOn(s, state.today) || s.joinedOn > state.today);
  const withdrawn = all.filter((s) => s.leftOn && s.leftOn <= state.today);
  const attendance = attendanceTotals(all, state.attendance, range, state.schoolYear);
  const annexes = annexCompliance(all, state.annexes, state.annexMarks, state.attendance, schoolYearRange(state.schoolYear), state.schoolYear);
  const behavior = (id: string) => state.behavior.filter((b) => b.studentId === id).length;
  const row = (s: Student, actions: boolean) => {
    const a = attendance.rows.find((r) => r.studentId === s.id)!;
    const x = annexes.rows.find((r) => r.studentId === s.id)!;
    return (
      <tr key={s.id}>
        <td className="gp-n">{s.listNumber}</td>
        <td>{s.name}{s.joinedOn > state.schoolYear.start && <span className="gp-tag is-sage">Alta {formatWithYear(s.joinedOn)}</span>}{s.leftOn && <span className="gp-tag is-muted">Baja {formatWithYear(s.leftOn)}</span>}</td>
        <td className="gp-c">{pct(a.rate)}</td>
        <td className="gp-c">{x.done} / {x.done + x.notDone}</td>
        <td className="gp-c">{behavior(s.id) || "—"}</td>
        <td className="gp-c">{actions && !readOnly && <button type="button" className="gp-link" onClick={() => setDialog({ withdraw: s.id })} aria-label={`Dar de baja a ${s.name}`}>Dar de baja</button>}</td>
      </tr>
    );
  };
  const head = <thead><tr><th className="gp-n">#</th><th>Nombre</th><th className="gp-c">Asistencia del ciclo</th><th className="gp-c">Anexos cumplidos</th><th className="gp-c">Cosas a mejorar</th><th><span className="gp-sr">Acciones</span></th></tr></thead>;
  return (
    <section className="gp-page" aria-label="Alumnos">
      <PageHead crumbs={["Mi grupo", "Alumnos"]} title={`${state.group.name} · Alumnos`}
        subtitle={`${active.length} alumnos · Lista cargada por el administrador · Solo tú ves estos datos`}
        actions={<>
          <SavedPill />
          <button type="button" className="gp-btn" disabled={readOnly} onClick={() => setDialog({ withdraw: "" })}>Dar de baja</button>
          <button type="button" className="gp-btn is-primary" disabled={readOnly} onClick={() => setDialog("add")}>+ Agregar alumno</button>
        </>} />
      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-card">
            <table className="gp-table">
              <caption className="gp-sr">Alumnos activos</caption>
              {head}
              <tbody>{active.map((s) => row(s, true))}</tbody>
            </table>
          </div>
          {withdrawn.length > 0 && <>
            <h2 className="gp-kicker">Dados de baja · conservan su historial</h2>
            <div className="gp-card">
              <table className="gp-table">
                <caption className="gp-sr">Alumnos dados de baja</caption>
                {head}
                <tbody>{withdrawn.map((s) => row(s, false))}</tbody>
              </table>
            </div>
          </>}
        </div>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">Qué se guarda</h2>
            <div className="gp-card-body">
              <p>Nombre y número de lista.<br />Sin CURP, fotos, domicilio ni datos de padres.</p>
              <p className="gp-muted">La baja conserva el historial y saca al alumno de la captura diaria. Al cerrar el ciclo, el grupo se archiva con su historial en solo lectura.</p>
            </div>
          </div>
        </aside>
      </div>
      {dialog === "add" && <AddStudentDialog onClose={() => setDialog(null)} />}
      {dialog && dialog !== "add" && <WithdrawDialog initial={dialog.withdraw} onClose={() => setDialog(null)} />}
    </section>
  );
}

function AddStudentDialog({ onClose }: { onClose: () => void }) {
  const { state, repo } = useGroup();
  const [surnames, setSurnames] = useState("");
  const [given, setGiven] = useState("");
  const [joinedOn, setJoinedOn] = useState(state.today);
  const [error, setError] = useState("");
  const ids = { surnames: useId(), given: useId(), date: useId() };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!surnames.trim() || !given.trim()) { setError("Escribe apellidos y nombre."); return; }
    if (joinedOn < state.schoolYear.start || joinedOn > state.schoolYear.end) { setError("La fecha de alta debe estar dentro del ciclo."); return; }
    repo.addStudent(`${surnames.trim()}, ${given.trim()}`, joinedOn);
    onClose();
  };
  return (
    <Dialog title="Agregar alumno" onClose={onClose} className="gp-dialog">
      <form className="gp-form-body" onSubmit={submit}>
        <h2 className="gp-dialog-title">Agregar alumno que llega</h2>
        <p className="gp-muted">Se agrega al final de la lista con el siguiente número.</p>
        <label htmlFor={ids.surnames}>Apellidos</label>
        <input id={ids.surnames} className="gp-input" value={surnames} onChange={(e) => setSurnames(e.target.value)} autoFocus />
        <label htmlFor={ids.given}>Nombre(s)</label>
        <input id={ids.given} className="gp-input" value={given} onChange={(e) => setGiven(e.target.value)} />
        <label htmlFor={ids.date}>Fecha de alta</label>
        <input id={ids.date} className="gp-input" type="date" value={joinedOn} min={state.schoolYear.start} max={state.schoolYear.end} onChange={(e) => setJoinedOn(e.target.value)} />
        {error && <p className="gp-error" role="alert">{error}</p>}
        <div className="gp-two">
          <button type="button" className="gp-btn" onClick={onClose}>Cancelar</button>
          <button type="submit" className="gp-btn is-primary">Agregar</button>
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
    if (!s) { setError("Elige al alumno."); return; }
    if (leftOn <= s.joinedOn || leftOn > state.today) { setError("La fecha de baja debe ser posterior al alta y no después de hoy."); return; }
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
          {active.map((s) => <option key={s.id} value={s.id}>{s.listNumber}. {s.name}</option>)}
        </select>
        <label htmlFor={ids.date}>Fecha de baja</label>
        <input id={ids.date} className="gp-input" type="date" value={leftOn} max={state.today} onChange={(e) => setLeftOn(e.target.value)} />
        {error && <p className="gp-error" role="alert">{error}</p>}
        <div className="gp-two">
          <button type="button" className="gp-btn" onClick={onClose}>Cancelar</button>
          <button type="submit" className="gp-btn is-danger">Dar de baja</button>
        </div>
      </form>
    </Dialog>
  );
}
