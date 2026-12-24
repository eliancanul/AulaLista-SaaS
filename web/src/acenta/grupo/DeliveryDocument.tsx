import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import tokens from "../tokens.css?raw";
import printCss from "./grupo-print.css?raw";
import {
  LEVELS,
  absenceIndex,
  annexStatus,
  fieldLabel,
  formatDayShort,
  formatGroupLabel,
  formatShort,
  instrumentKindLabel,
  monthLabel,
  type AnnexMark,
  type Attendance,
  type Content,
  type Group,
  type InstrumentTable,
  type MonthlyDelivery,
  type Score,
  type Student,
} from "./model";
import { avg } from "./shared";

export type DeliverySection = "attendance" | "planning" | "instruments" | "annexes" | "behavior";
export const SECTION_TITLES: Record<DeliverySection, string> = {
  attendance: "1. Lista de asistencia",
  planning: "2. Planeaciones del mes",
  instruments: "3. Instrumentos de evaluación",
  annexes: "4. Anexos del mes",
  behavior: "5. Registro de conducta",
};

export interface DeliveryInput {
  delivery: MonthlyDelivery;
  group: Group;
  contents: Content[];
  annexMarks: AnnexMark[];
  attendance: Attendance[];
}

export function ScoreTableView({
  t,
  content,
  student,
  cell,
}: {
  t: InstrumentTable;
  content: (id: string) => { short: string; title: string };
  student: (studentId: string) => { listNumber: number; name: string };
  cell: (score: Score | null) => React.ReactNode;
}) {
  return (
    <table className="gp-table gp-score-table">
      <caption className="gp-sr">{t.instrument.title}</caption>
      <thead>
        <tr>
          <th rowSpan={2} className="gp-n">
            #
          </th>
          <th rowSpan={2}>Alumno</th>
          {t.fields.map((f) => (
            <th key={f.field} colSpan={f.contentIds.length} className={`gp-c gp-field-${f.field}`}>
              {fieldLabel(f.field)}
            </th>
          ))}
          <th rowSpan={2} className="gp-c">
            Total
          </th>
        </tr>
        <tr>
          {t.fields.flatMap((f) =>
            f.contentIds.map((c) => (
              <th key={c} className="gp-c" title={content(c).title}>
                {content(c).short}
              </th>
            )),
          )}
        </tr>
      </thead>
      <tbody>
        {t.rows.map((r) => (
          <tr key={r.studentId}>
            <td className="gp-n">{student(r.studentId).listNumber}</td>
            <td>{student(r.studentId).name}</td>
            {t.fields.flatMap((f) =>
              f.contentIds.map((c) => (
                <td key={c} className="gp-c">
                  {cell(r.scores[c])}
                </td>
              )),
            )}
            <td className="gp-c">
              <b>{r.total}</b> / {t.max * t.instrument.items.length}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td />
          <th scope="row">Promedio</th>
          {t.fields.flatMap((f) =>
            f.contentIds.map((c) => (
              <td key={c} className="gp-c">
                {avg(t.contentAverages[c])}
              </td>
            )),
          )}
          <td />
        </tr>
      </tfoot>
    </table>
  );
}

function Header({ input, section }: { input: DeliveryInput; section: DeliverySection }) {
  return (
    <header className="gp-doc-head">
      <p>
        {[input.group.school, formatGroupLabel(input.group), monthLabel(input.delivery.month)].filter(Boolean).join(" · ")}
      </p>
      <h2>{SECTION_TITLES[section]}</h2>
    </header>
  );
}

const instrumentLegend = (kind: InstrumentTable["instrument"]["kind"]) =>
  LEVELS[kind].map((l) => `${l.score} ${l.label}`).join(" · ");

export function DeliverySectionView({ input, section }: { input: DeliveryInput; section: DeliverySection }) {
  const { delivery } = input;
  const byId = new Map<string, Student>(delivery.students.map((s) => [s.id, s]));
  const content = (id: string) => input.contents.find((c) => c.id === id) ?? { short: id, title: id };
  return (
    <section className={`gp-doc-section is-${section}`}>
      <Header input={input} section={section} />
      {section === "attendance" && (
        <table className="gp-table">
          <thead>
            <tr>
              <th className="gp-n">#</th>
              <th>Alumno</th>
              <th className="gp-c">Asist.</th>
              <th className="gp-c">Inasist.</th>
              <th className="gp-c">Retardos</th>
            </tr>
          </thead>
          <tbody>
            {delivery.attendance.rows.map((r) => {
              const s = byId.get(r.studentId)!;
              return (
                <tr key={s.id}>
                  <td className="gp-n">{s.listNumber}</td>
                  <td>
                    {s.name}
                    {s.leftOn && <small> · baja {formatShort(s.leftOn)}</small>}
                    {s.joinedOn > delivery.range.start && <small> · alta {formatShort(s.joinedOn)}</small>}
                  </td>
                  <td className="gp-c">{r.present}</td>
                  <td className="gp-c">{r.absent}</td>
                  <td className="gp-c">{r.late}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td />
              <th scope="row">Total del grupo · lista tomada en {delivery.daysTaken} de {delivery.attendance.classDays} días de clase</th>
              <td className="gp-c">{delivery.attendance.group.present}</td>
              <td className="gp-c">{delivery.attendance.group.absent}</td>
              <td className="gp-c">{delivery.attendance.group.late}</td>
            </tr>
          </tfoot>
        </table>
      )}
      {section === "planning" &&
        (delivery.planning.length === 0 ? (
          <p className="gp-doc-empty">Sin planeaciones adjuntas este mes.</p>
        ) : (
          <ol className="gp-doc-list">
            {delivery.planning.map((p) => (
              <li key={p.id}>
                <b>{p.title}</b>
                <br />
                <a href={p.url}>{p.url}</a>
              </li>
            ))}
          </ol>
        ))}
      {section === "instruments" &&
        (delivery.instruments.length === 0 ? (
          <p className="gp-doc-empty">Sin instrumentos aplicados este mes.</p>
        ) : (
          delivery.instruments.map((t) => (
            <div key={t.instrument.id} className="gp-doc-block">
              <h3>
                {t.instrument.title} · {instrumentKindLabel(t.instrument.kind)} ({instrumentLegend(t.instrument.kind)})
              </h3>
              <ScoreTableView
                t={t}
                content={content}
                student={(id) => byId.get(id)!}
                cell={(score) => {
                  const level = LEVELS[t.instrument.kind].find((l) => l.score === score);
                  return <span className={`gp-score is-${level?.tone ?? "pending"}`}>{score ?? "—"}</span>;
                }}
              />
            </div>
          ))
        ))}
      {section === "annexes" &&
        (delivery.weeks.length === 0 ? (
          <p className="gp-doc-empty">Sin anexos registrados este mes.</p>
        ) : (
          delivery.weeks.map((w) => {
            const columns = w.days.flatMap((d) => d.annexes);
            const absent = absenceIndex(input.attendance);
            return (
              <div key={w.start} className="gp-doc-block gp-doc-week">
                <h3>
                  Semana del {formatShort(w.days[0].date)} al {formatShort(w.days.at(-1)!.date)}
                </h3>
                <table className="gp-table gp-annex-table">
                  <thead>
                    <tr>
                      <th className="gp-n">#</th>
                      <th>Alumno</th>
                      {columns.map((a) => (
                        <th key={a.id} className="gp-c">
                          <span className="gp-doc-day">{formatDayShort(a.date)}</span>
                          <span className="gp-doc-annex">{a.title}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {delivery.students.map((s) => (
                      <tr key={s.id}>
                        <td className="gp-n">{s.listNumber}</td>
                        <td>{s.name}</td>
                        {columns.map((a) => {
                          const status = annexStatus(a, s, input.annexMarks, absent);
                          const text =
                            status === "done" ? "✓" : status === "notDone" ? "✗" : status === "absent" ? "NA" : status === "pending" ? "·" : "";
                          return (
                            <td key={a.id} className={`gp-c gp-mark is-${status ?? "none"}`}>
                              {text}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })
        ))}
      {section === "annexes" && delivery.weeks.length > 0 && (
        <p className="gp-doc-legend">✓ cumplió · ✗ no cumplió · NA no asistió · · sin registrar</p>
      )}
      {section === "behavior" &&
        (delivery.behavior.length === 0 ? (
          <p className="gp-doc-empty">Sin cosas a mejorar registradas este mes.</p>
        ) : (
          <table className="gp-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Alumno</th>
                <th>Qué pasó</th>
              </tr>
            </thead>
            <tbody>
              {delivery.behavior.map((b) => (
                <tr key={b.id}>
                  <td>{formatDayShort(b.date)}</td>
                  <td>{byId.get(b.studentId)?.name ?? ""}</td>
                  <td className="gp-wrap">{b.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </section>
  );
}

/** Documento de Entrega del mes en tamaño Carta, sin marca comercial ni referencias a la plataforma. */
export function DeliveryDocument({ input }: { input: DeliveryInput }) {
  return (
    <article className="gp-doc" lang="es">
      <header className="gp-doc-cover">
        <p>
          {[input.group.school, formatGroupLabel(input.group)].filter(Boolean).join(" · ")}
        </p>
        <h1>Entrega de {monthLabel(input.delivery.month).toLowerCase()}</h1>
        <p>
          Para dirección y supervisión · {input.delivery.students.length} alumnos · {input.delivery.attendance.classDays} días de clase
        </p>
      </header>
      {(Object.keys(SECTION_TITLES) as DeliverySection[]).map((s) => (
        <DeliverySectionView key={s} input={input} section={s} />
      ))}
    </article>
  );
}

/** Imprime con el diálogo del navegador en tamaño Carta (o «Guardar como PDF») siempre en tema claro sobre papel blanco. */
export async function printDelivery(input: DeliveryInput) {
  const frame = document.createElement("iframe");
  frame.title = "Entrega del mes para imprimir";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:8.5in;height:11in;border:0;";
  document.body.append(frame);
  const target = frame.contentDocument!;
  const win = frame.contentWindow!;
  const root = createRoot(target.body);
  const dispose = () => {
    frame.remove();
    queueMicrotask(() => root.unmount());
  };
  try {
    target.documentElement.lang = "es";
    target.documentElement.setAttribute("data-theme", "light");
    target.documentElement.classList.add("light");
    target.title = [`Entrega ${monthLabel(input.delivery.month)}`, formatGroupLabel(input.group)]
      .filter(Boolean)
      .join(" · ");
    const style = target.createElement("style");
    style.textContent = `${tokens}\n${printCss}`;
    target.head.append(style);
    flushSync(() => root.render(<DeliveryDocument input={input} />));
    await target.fonts.ready;
    win.print();
  } finally {
    dispose();
  }
}
