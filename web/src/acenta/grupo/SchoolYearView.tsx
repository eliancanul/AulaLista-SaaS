import { useState } from "react";
import { Dialog, UiIcon } from "../ui";
import {
  classDaysIn, daysIn, formatLong, isWeekend, monthLabel, monthOf, monthRange, monthsIn, nonClassDay, periodName,
  schoolYearRange, weekday, type ISODate, type NonClassReason, type Period,
} from "./model";
import { PageHead, SavedPill, useGroup, useKept } from "./shared";

const REASON: Record<NonClassReason, string> = { cte: "CTE", holiday: "Festivo", vacation: "Vacaciones" };
// Clic en un día hábil: clase → CTE → vacaciones → festivo → clase.
const CYCLE: (NonClassReason | null)[] = [null, "cte", "vacation", "holiday"];

export function SchoolYearView() {
  const { state, repo, readOnly } = useGroup();
  const sy = state.schoolYear;
  const months = monthsIn(schoolYearRange(sy));
  const [month, setMonth] = useKept("ciclo:month", monthOf(state.today));
  const [confirm, setConfirm] = useState(false);
  const index = months.indexOf(month);
  const range = monthRange(month);
  const days = daysIn(range);
  const lead = (weekday(range.start) + 6) % 7; // lunes primero
  const current = sy.periods.find((p) => state.today >= p.start && state.today <= p.end);
  const cycle = (date: ISODate) => {
    const now = nonClassDay(date, sy)?.reason ?? null;
    repo.setNonClassDay(date, CYCLE[(CYCLE.indexOf(now) + 1) % CYCLE.length]);
  };
  return (
    <section className="gp-page" aria-label="Ciclo escolar">
      <PageHead crumbs={["Mi grupo", "Ciclo escolar"]} title={`Ciclo escolar ${sy.label}`}
        subtitle="El administrador lo carga al inicio con el calendario de la SEP · Tú solo ajustas"
        actions={<>
          <SavedPill />
          <span className={`gp-pill ${readOnly ? "is-muted" : "is-sage"}`}>{readOnly ? "Archivado" : "En curso"}</span>
          <button type="button" className="gp-btn" disabled={readOnly} onClick={() => setConfirm(true)}>Archivar ciclo</button>
        </>} />
      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-card">
            <h2 className="gp-card-title">Periodos de evaluación</h2>
            <table className="gp-table">
              <thead><tr><th>Periodo</th><th>Inicia</th><th>Termina</th><th className="gp-c">Días de clase</th><th><span className="gp-sr">Estado</span></th></tr></thead>
              <tbody>
                {sy.periods.map((p) => <PeriodRow key={p.n} period={p} current={current?.n === p.n} />)}
              </tbody>
            </table>
          </div>
          <div className="gp-card">
            <div className="gp-card-title gp-cal-head">
              <div className="gp-cal-nav">
                <button type="button" className="gp-icon-btn" aria-label="Mes anterior" disabled={index <= 0} onClick={() => setMonth(months[index - 1])}><UiIcon name="chevron-left" size={16} /></button>
                <h2 aria-live="polite">{monthLabel(month)}</h2>
                <button type="button" className="gp-icon-btn" aria-label="Mes siguiente" disabled={index >= months.length - 1} onClick={() => setMonth(months[index + 1])}><UiIcon name="chevron-right" size={16} /></button>
              </div>
              <span className="gp-muted">{classDaysIn(range, sy).length} días de clase · clic en un día para marcarlo sin clase</span>
            </div>
            <div className="gp-cal" role="grid" aria-label={`Calendario de ${monthLabel(month)}`}>
              <div role="row" className="gp-cal-row">
                {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d) => <span key={d} role="columnheader" className="gp-cal-dow">{d}</span>)}
              </div>
              {Array.from({ length: Math.ceil((lead + days.length) / 7) }, (_, w) => (
                <div role="row" className="gp-cal-row" key={w}>
                  {Array.from({ length: 7 }, (_, d) => {
                    const date = days[w * 7 + d - lead];
                    if (!date) return <span key={d} role="gridcell" className="gp-cal-day is-blank" />;
                    const inYear = date >= sy.start && date <= sy.end;
                    const off = nonClassDay(date, sy);
                    const weekend = isWeekend(date);
                    const kind = !inYear || weekend ? "weekend" : off ? (off.reason === "cte" ? "cte" : "off") : "class";
                    const label = `${formatLong(date)}: ${kind === "class" ? "día de clase" : kind === "weekend" ? "sin clase" : REASON[off!.reason]}`;
                    const body = <><b>{Number(date.slice(8))}</b>{off && <small>{off.label ?? REASON[off.reason]}</small>}</>;
                    return (
                      <span key={d} role="gridcell" className={`gp-cal-cell${date === state.today ? " is-today" : ""}`}>
                        {weekend || !inYear ? <span className={`gp-cal-day is-${kind}`} aria-label={label}>{body}</span> : (
                          <button type="button" className={`gp-cal-day is-${kind}`} aria-label={label} disabled={readOnly} onClick={() => cycle(date)}>{body}</button>
                        )}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="gp-legend">
              <span className="gp-cal-key is-class">Día de clase</span>
              <span className="gp-cal-key is-cte">Consejo Técnico</span>
              <span className="gp-cal-key is-off">Vacaciones / festivo</span>
              <span className="gp-cal-key is-today">Hoy</span>
            </div>
          </div>
        </div>
        <aside className="gp-aside">
          <div className="gp-card">
            <h2 className="gp-card-title">Cómo funcionan las fechas</h2>
            <div className="gp-card-body gp-prose">
              <p><b>Cada registro guarda solo su fecha.</b> Asistencia, anexos, conducta y calificaciones dicen «3 de diciembre», no «2.º trimestre».</p>
              <p><b>El trimestre y el mes se calculan solos.</b> Si cambia una fecha de periodo, todo se reacomoda sin volver a capturar.</p>
              <p><b>Los días sin clase no cuentan.</b> No piden asistencia ni bajan el porcentaje de nadie.</p>
              <p><b>La Entrega del mes</b> usa el mes del calendario; los reportes, el trimestre.</p>
              <p className="gp-muted">Al archivar, el ciclo queda en solo lectura y el siguiente empieza con lista nueva.</p>
            </div>
          </div>
        </aside>
      </div>
      {confirm && (
        <Dialog title="Archivar ciclo" onClose={() => setConfirm(false)} className="gp-dialog">
          <div className="gp-form-body">
            <h2 className="gp-dialog-title">¿Archivar el ciclo {sy.label}?</h2>
            <p>Todo queda en solo lectura: no podrás capturar asistencia, anexos ni calificaciones de este ciclo. El ciclo siguiente empieza con una lista nueva.</p>
            <p className="gp-muted">En el prototipo se deshace recargando la página.</p>
            <div className="gp-two">
              <button type="button" className="gp-btn" onClick={() => setConfirm(false)} autoFocus>Cancelar</button>
              <button type="button" className="gp-btn is-danger" onClick={() => { repo.archiveSchoolYear(); setConfirm(false); }}>Archivar</button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}

function PeriodRow({ period, current }: { period: Period; current: boolean }) {
  const { state, repo, readOnly } = useGroup();
  const [error, setError] = useState("");
  const update = (start: ISODate, end: ISODate) => {
    if (!start || !end) return;
    if (start > end) { setError("El inicio debe ser antes del fin."); return; }
    setError("");
    repo.updatePeriod(period.n, start, end);
  };
  const closed = period.end < state.today;
  return (
    <tr>
      <th scope="row">{periodName(period.n)}{error && <p className="gp-error" role="alert">{error}</p>}</th>
      <td><input className="gp-input is-compact" type="date" aria-label={`Inicio del ${periodName(period.n)}`} value={period.start} disabled={readOnly} onChange={(e) => update(e.target.value, period.end)} /></td>
      <td><input className="gp-input is-compact" type="date" aria-label={`Fin del ${periodName(period.n)}`} value={period.end} disabled={readOnly} onChange={(e) => update(period.start, e.target.value)} /></td>
      <td className="gp-c">{classDaysIn(period, state.schoolYear).length}</td>
      <td>{current ? <span className="gp-tag is-sage">Actual</span> : closed ? <span className="gp-tag is-muted">Cerrado</span> : null}</td>
    </tr>
  );
}
