import { useEffect, useId, useState } from "react";
import { Dialog, UiIcon } from "../ui";
import {
  canSaveUsaerBap,
  classDaysIn,
  daysIn,
  formatDayShort,
  formatLong,
  isWeekend,
  monthLabel,
  monthOf,
  monthRange,
  monthsIn,
  nonClassDay,
  periodName,
  recordsOnNonClassDays,
  schoolYearRange,
  weekday,
  type ISODate,
  type NonClassReason,
  type Period,
} from "./model";
import { PageHead, SavedPill, useGroup, useKept } from "./shared";

const REASON: Record<NonClassReason, string> = { cte: "CTE", vacation: "Vacaciones", holiday: "Festivo" };
const CYCLE: (NonClassReason | null)[] = [null, "cte", "vacation", "holiday"];

export function SchoolYearView() {
  const { state, repo, readOnly } = useGroup();
  const sy = state.schoolYear;
  const months = monthsIn(schoolYearRange(sy));
  const [month, setMonth] = useKept("ciclo:month", monthOf(state.today));
  const [confirm, setConfirm] = useState(false);
  const [archiveAck, setArchiveAck] = useState(false);
  const [boundsError, setBoundsError] = useState("");
  const archiveAckId = useId();
  const canArchive = Boolean(sy.end && state.today > sy.end);
  const startId = useId();
  const endId = useId();
  const safeMonth = months.includes(month) ? month : (months[0] ?? monthOf(state.today));
  const index = months.indexOf(safeMonth);
  const range = monthRange(safeMonth);
  const days = daysIn(range);
  const lead = (weekday(range.start) + 6) % 7; // lunes primero
  const current = sy.periods.find((p) => state.today >= p.start && state.today <= p.end);
  const flagged = recordsOnNonClassDays(state);
  const flaggedByDate = new Map(flagged.map((f) => [f.date, f]));
  const usaerReady = canSaveUsaerBap(sy);

  const cycle = (date: ISODate) => {
    const now = nonClassDay(date, sy)?.reason ?? null;
    repo.setNonClassDay(date, CYCLE[(CYCLE.indexOf(now) + 1) % CYCLE.length]);
  };

  const updateBounds = (nextStart: ISODate, nextEnd: ISODate) => {
    if (nextStart && nextEnd && nextStart > nextEnd) {
      setBoundsError("El inicio del ciclo debe ser anterior al fin.");
      return;
    }
    setBoundsError("");
    repo.updateSchoolYearBounds(nextStart, nextEnd);
  };

  return (
    <section className="gp-page" aria-label="Ciclo escolar">
      <PageHead
        crumbs={["Ajustes", "Ciclo escolar"]}
        title={`Ciclo escolar ${sy.label || "sin fechas"}`}
        subtitle="Define inicio y fin del ciclo, los tres trimestres y toca cualquier día para marcar CTE, vacaciones o festivos"
        actions={
          <>
            <SavedPill />
            <span className={`gp-pill ${readOnly ? "is-muted" : "is-sage"}`}>{readOnly ? "Archivado" : "En curso"}</span>
            <button
              type="button"
              className="gp-btn"
              disabled={readOnly}
              onClick={() => {
                setArchiveAck(false);
                setConfirm(true);
              }}
            >
              Archivar ciclo
            </button>
          </>
        }
      />

      {!usaerReady && (
        <div className="gp-banner is-ochre" role="status">
          <strong>Falta la fecha de fin del ciclo.</strong> Sin fecha de fin configurada, los datos de USAER/BAP no se pueden guardar porque se borran al terminar el ciclo.
        </div>
      )}

      <div className="gp-cols">
        <div className="gp-col">
          <div className="gp-card">
            <h2 className="gp-card-title">Fechas del ciclo escolar</h2>
            <div className="gp-card-body gp-bounds-grid">
              <div>
                <label htmlFor={startId} className="gp-field-label">Inicio del ciclo</label>
                <input
                  id={startId}
                  className="gp-input"
                  type="date"
                  value={sy.start}
                  disabled={readOnly}
                  onChange={(e) => updateBounds(e.target.value, sy.end)}
                />
              </div>
              <div>
                <label htmlFor={endId} className="gp-field-label">Fin del ciclo (requerido para USAER/BAP)</label>
                <input
                  id={endId}
                  className="gp-input"
                  type="date"
                  value={sy.end}
                  disabled={readOnly}
                  onChange={(e) => updateBounds(sy.start, e.target.value)}
                />
              </div>
              <div className="gp-bounds-total">
                <span className="gp-field-label">Total del ciclo</span>
                <strong>{classDaysIn(schoolYearRange(sy), sy).length} días de clase</strong>
              </div>
            </div>
            {boundsError && (
              <p className="gp-error gp-pad-x" role="alert">
                {boundsError}
              </p>
            )}
          </div>

          <div className="gp-card">
            <h2 className="gp-card-title">Periodos de evaluación (trimestres)</h2>
            <div className="gp-scroll">
              <table className="gp-table">
                <thead>
                  <tr>
                    <th>Periodo</th>
                    <th>Inicia</th>
                    <th>Termina</th>
                    <th className="gp-c">Días de clase</th>
                    <th>
                      <span className="gp-sr">Estado</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {([1, 2, 3] as const).map((n) => {
                    const existing = sy.periods.find((p) => p.n === n);
                    const period: Period = existing ?? { n, start: "", end: "" };
                    return <PeriodRow key={n} period={period} current={current?.n === n} />;
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="gp-card">
            <div className="gp-card-title gp-cal-head">
              <div className="gp-cal-nav">
                <button
                  type="button"
                  className="gp-icon-btn"
                  aria-label="Mes anterior"
                  disabled={index <= 0}
                  onClick={() => setMonth(months[index - 1])}
                >
                  <UiIcon name="chevron-left" size={16} />
                </button>
                <h2 aria-live="polite">{monthLabel(safeMonth)}</h2>
                <button
                  type="button"
                  className="gp-icon-btn"
                  aria-label="Mes siguiente"
                  disabled={index < 0 || index >= months.length - 1}
                  onClick={() => setMonth(months[index + 1])}
                >
                  <UiIcon name="chevron-right" size={16} />
                </button>
              </div>
              <span className="gp-muted">{classDaysIn(range, sy).length} días de clase · toca un día para marcarlo sin clase</span>
            </div>
            <div className="gp-cal" role="grid" aria-label={`Calendario de ${monthLabel(safeMonth)}`}>
              <div role="row" className="gp-cal-row">
                {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d) => (
                  <span key={d} role="columnheader" className="gp-cal-dow">
                    {d}
                  </span>
                ))}
              </div>
              {Array.from({ length: Math.ceil((lead + days.length) / 7) }, (_, w) => (
                <div role="row" className="gp-cal-row" key={w}>
                  {Array.from({ length: 7 }, (_, d) => {
                    const date = days[w * 7 + d - lead];
                    if (!date) return <span key={d} role="gridcell" className="gp-cal-day is-blank" />;
                    const inYear = Boolean(sy.start && sy.end) && date >= sy.start && date <= sy.end;
                    const off = nonClassDay(date, sy);
                    const weekend = isWeekend(date);
                    const hasRecords = flaggedByDate.has(date);
                    const kind = !inYear || weekend ? "weekend" : off ? (off.reason === "cte" ? "cte" : "off") : "class";
                    const label = `${formatLong(date)}: ${
                      kind === "class" ? "día de clase" : kind === "weekend" ? "sin clase" : REASON[off!.reason]
                    }${hasRecords ? " · conserva registros capturados" : ""}`;
                    const body = (
                      <>
                        <b>{Number(date.slice(8))}</b>
                        {off && <small>{off.label ?? REASON[off.reason]}</small>}
                        {hasRecords && <span className="gp-cal-flag" title="Conserva registros capturados">● registros</span>}
                      </>
                    );
                    return (
                      <span key={d} role="gridcell" className={`gp-cal-cell${date === state.today ? " is-today" : ""}`}>
                        {weekend || !inYear ? (
                          <span className={`gp-cal-day is-${kind}${hasRecords ? " has-records" : ""}`} aria-label={label}>
                            {body}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className={`gp-cal-day is-${kind}${hasRecords ? " has-records" : ""}`}
                            aria-label={label}
                            disabled={readOnly}
                            onClick={() => cycle(date)}
                          >
                            {body}
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="gp-legend">
              <span className="gp-cal-key is-class">Día de clase</span>
              <span className="gp-cal-key is-cte">Consejo Técnico (CTE)</span>
              <span className="gp-cal-key is-off">Vacaciones / festivo</span>
              <span className="gp-cal-key is-today">Hoy</span>
            </div>
          </div>
        </div>

        <aside className="gp-aside">
          {flagged.length > 0 && (
            <div className="gp-card">
              <h2 className="gp-card-title">Registros conservados en días sin clase</h2>
              <div className="gp-card-body">
                <p className="gp-muted">
                  Mover fechas o marcar un día sin clase nunca borra tus capturas. Quedan conservadas y marcadas aquí:
                </p>
                <ul className="gp-events">
                  {flagged.map((f) => (
                    <li key={f.date}>
                      <div className="gp-event-head">
                        <strong>{formatDayShort(f.date)}</strong>
                        <span className="gp-tag is-ochre">
                          {f.reason === "outside" ? "Fuera del ciclo" : REASON[f.reason]}
                        </span>
                      </div>
                      <p className="gp-muted">
                        {f.total} {f.total === 1 ? "registro conservado" : "registros conservados"}
                        {f.counts.attendance ? ` · ${f.counts.attendance} asist.` : ""}
                        {f.counts.annexes ? ` · ${f.counts.annexes} anexos` : ""}
                        {f.counts.grades ? ` · ${f.counts.grades} eval.` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <div className="gp-card">
            <h2 className="gp-card-title">Cómo funcionan las fechas</h2>
            <div className="gp-card-body gp-prose">
              <p>
                <b>Cada registro guarda solo su fecha.</b> Asistencia, anexos, conducta y evaluaciones dicen «3 de diciembre», no «2.º trimestre».
              </p>
              <p>
                <b>El trimestre y el mes se calculan solos.</b> Si cambia una fecha de periodo, todo se reacomoda sin perder datos ni volver a capturar.
              </p>
              <p>
                <b>Los días sin clase no cuentan.</b> No piden asistencia ni bajan el porcentaje de nadie; si ya tenían registros, se conservan marcados.
              </p>
              <p>
                <b>USAER/BAP depende de la fecha de fin.</b> Al archivar el ciclo, esos datos se borran automáticamente y el resto queda en solo lectura.
              </p>
            </div>
          </div>
        </aside>
      </div>

      {confirm && (
        <Dialog title="Archivar ciclo" onClose={() => setConfirm(false)} className="gp-dialog barro-confirm-dialog">
          <div className="gp-form-body">
            <h2 className="gp-dialog-title">¿Archivar el ciclo {sy.label || "actual"}?</h2>
            {!canArchive ? (
              <>
                <p className="gp-banner is-ochre" role="alert">
                  {sy.end
                    ? `Sólo puedes archivar el ciclo cuando ya pasó su fecha de fin (${sy.end}).`
                    : "Configura primero la fecha de fin del ciclo escolar antes de archivarlo."}
                </p>
                <div className="gp-two">
                  <button type="button" className="gp-btn" onClick={() => setConfirm(false)} autoFocus>
                    Entendido
                  </button>
                  <button type="button" className="gp-btn is-danger" disabled>
                    Archivar ciclo
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="barro-confirm-impact">
                  El ciclo quedará en solo lectura: no podrás capturar asistencia, anexos ni calificaciones. Los registros de USAER/BAP se borran al momento, y el grupo archivado se elimina automáticamente tras 1 año.
                </p>
                <p className="barro-confirm-warning" role="note">
                  Esta acción es irreversible y no admite Deshacer.
                </p>
                <label className="barro-archive-check" htmlFor={archiveAckId}>
                  <input
                    id={archiveAckId}
                    type="checkbox"
                    checked={archiveAck}
                    onChange={(e) => setArchiveAck(e.target.checked)}
                  />
                  <span>Entiendo que archivar no se puede deshacer y borrará USAER/BAP de inmediato.</span>
                </label>
                <div className="gp-two">
                  <button type="button" className="gp-btn" onClick={() => setConfirm(false)} autoFocus>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className="gp-btn is-danger"
                    disabled={!archiveAck}
                    onClick={() => {
                      repo.archiveSchoolYear();
                      setConfirm(false);
                    }}
                  >
                    Archivar ciclo
                  </button>
                </div>
              </>
            )}
          </div>
        </Dialog>
      )}
    </section>
  );
}

export function applyPeriodEdit(
  repo: { updatePeriod: (n: 1 | 2 | 3, start: ISODate, end: ISODate) => void },
  n: 1 | 2 | 3,
  start: ISODate,
  end: ISODate,
): { ok: true } | { ok: false; error: string } {
  if (!start || !end) return { ok: true };
  if (start > end) {
    return { ok: false, error: "El inicio debe ser antes del fin." };
  }
  repo.updatePeriod(n, start, end);
  return { ok: true };
}

function PeriodRow({ period, current }: { period: Period; current: boolean }) {
  const { state, repo, readOnly } = useGroup();
  const [draftStart, setDraftStart] = useState(period.start);
  const [draftEnd, setDraftEnd] = useState(period.end);
  const [error, setError] = useState("");

  useEffect(() => {
    setDraftStart(period.start);
  }, [period.start]);

  useEffect(() => {
    setDraftEnd(period.end);
  }, [period.end]);

  const update = (start: ISODate, end: ISODate) => {
    setDraftStart(start);
    setDraftEnd(end);
    const res = applyPeriodEdit(repo, period.n, start, end);
    setError(res.ok ? "" : res.error);
  };
  const configured = Boolean(period.start && period.end);
  const closed = configured && period.end < state.today;
  return (
    <tr>
      <th scope="row">
        {periodName(period.n)}
        {error && (
          <p className="gp-error" role="alert">
            {error}
          </p>
        )}
      </th>
      <td>
        <input
          className="gp-input is-compact"
          type="date"
          aria-label={`Inicio del ${periodName(period.n)}`}
          value={draftStart}
          disabled={readOnly}
          onChange={(e) => update(e.target.value, draftEnd)}
        />
      </td>
      <td>
        <input
          className="gp-input is-compact"
          type="date"
          aria-label={`Fin del ${periodName(period.n)}`}
          value={draftEnd}
          disabled={readOnly}
          onChange={(e) => update(draftStart, e.target.value)}
        />
      </td>
      <td className="gp-c">{configured ? classDaysIn(period, state.schoolYear).length : "—"}</td>
      <td>
        {current ? <span className="gp-tag is-sage">Actual</span> : closed ? <span className="gp-tag is-muted">Cerrado</span> : null}
      </td>
    </tr>
  );
}
