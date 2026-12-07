import { useId, useState, type FormEvent } from "react";
import { Dialog, UiIcon } from "../ui";
import { formatGroupLabel, monthLabel, monthName, monthOf, monthlyDelivery, monthsIn, type MonthKey } from "./model";
import { DeliverySectionView, SECTION_TITLES, printDelivery, type DeliveryInput, type DeliverySection } from "./DeliveryDocument";
import { PageHead, SavedPill, useGroup, useKept } from "./shared";

const STATUS_TEXT = { complete: "Completa", partial: "Incompleta", empty: "Vacía" } as const;

export function DeliveryView() {
  const { state, repo, readOnly } = useGroup();
  const months = monthsIn({ start: state.schoolYear.start, end: state.today });
  const [month, setMonth] = useKept<MonthKey>("entrega:month", months.at(-2) ?? monthOf(state.today));
  const [preview, setPreview] = useKept<DeliverySection>("entrega:preview", "attendance");
  const [attach, setAttach] = useState(false);
  const [printing, setPrinting] = useState(false);
  const monthId = useId();
  const delivery = monthlyDelivery(state, month);
  const input: DeliveryInput = {
    delivery,
    group: state.group,
    contents: state.contents,
    annexMarks: state.annexMarks,
    attendance: state.attendance,
  };
  const graded = delivery.instruments.reduce((n, t) => Math.min(n, t.graded), delivery.students.length);
  const rows: { id: DeliverySection; detail: string; badge: string; status: "complete" | "partial" | "empty" }[] = [
    {
      id: "attendance",
      status: delivery.status.attendance,
      badge: STATUS_TEXT[delivery.status.attendance],
      detail: `Total de asistencias, inasistencias y retardos por alumno · ${delivery.attendance.classDays} días de clase`,
    },
    {
      id: "planning",
      status: delivery.status.planning,
      badge: delivery.planning.length ? `${delivery.planning.length} ${delivery.planning.length === 1 ? "adjunta" : "adjuntas"}` : "Sin adjuntos",
      detail: "Tus planeaciones del mes (proyectos y secuencias), adjuntas como link de Drive o archivo",
    },
    {
      id: "instruments",
      status: delivery.status.instruments,
      badge: delivery.instruments.length ? `${graded} / ${delivery.students.length} alumnos` : "Sin instrumentos",
      detail: `Niveles de cada alumno por contenido, agrupados por campo formativo · ${delivery.instruments.length} ${delivery.instruments.length === 1 ? "instrumento" : "instrumentos"}`,
    },
    {
      id: "annexes",
      status: delivery.status.annexes,
      badge: delivery.pendingAnnexMarks ? `${delivery.pendingAnnexMarks} sin registrar` : STATUS_TEXT[delivery.status.annexes],
      detail: `Cumplió / no cumplió por alumno y por día · ${delivery.annexes.length} anexos · una tabla por semana`,
    },
    {
      id: "behavior",
      status: "complete",
      badge: "Completa",
      detail: `Cosas a mejorar del mes por fecha · ${delivery.behavior.length} ${delivery.behavior.length === 1 ? "registro" : "registros"}`,
    },
  ];
  const print = async () => {
    setPrinting(true);
    try {
      await printDelivery(input);
    } finally {
      setPrinting(false);
    }
  };
  return (
    <section className="gp-page" aria-label="Entrega del mes">
      <PageHead
        crumbs={["Entrega del mes"]}
        title={`Entrega de ${monthName(month).toLowerCase()}`}
        subtitle={[
          formatGroupLabel(state.group),
          "Para dirección y supervisión",
          "Documento Carta con las 5 secciones, sin marcas externas",
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <>
            <SavedPill />
            <label className="gp-sr" htmlFor={monthId}>
              Mes de la entrega
            </label>
            <select id={monthId} className="gp-select" value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="gp-btn is-primary"
              disabled={printing}
              onClick={print}
              title="Abre el diálogo de impresión en tamaño Carta; ahí también puedes «Guardar como PDF»"
            >
              <UiIcon name="printer" size={16} /> Imprimir o guardar PDF
            </button>
          </>
        }
      />
      <div className="gp-cols is-delivery">
        <div className="gp-col">
          <ol className="gp-card gp-sections" aria-label="Secciones de la entrega">
            {rows.map((r) => (
              <li key={r.id} className={r.id === preview ? "is-on" : ""}>
                <span className={`gp-num is-${r.status}`} aria-hidden="true">
                  {r.status === "complete" ? "✓" : r.status === "partial" ? "!" : "–"}
                </span>
                <div className="gp-section-text">
                  <h2>{SECTION_TITLES[r.id]}</h2>
                  <p className="gp-muted">{r.detail}</p>
                  {r.id === "planning" && delivery.planning.length > 0 && (
                    <ul className="gp-attachments">
                      {delivery.planning.map((p) => (
                        <li key={p.id}>
                          <a href={p.url} target="_blank" rel="noreferrer noopener">
                            {p.title} ↗
                          </a>
                          {!readOnly && (
                            <button type="button" className="gp-x" aria-label={`Quitar ${p.title}`} onClick={() => repo.removeAttachment(p.id)}>
                              ×
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="gp-section-actions">
                  <span className={`gp-tag is-${r.status === "complete" ? "sage" : r.status === "partial" ? "ochre" : "muted"}`}>{r.badge}</span>
                  {r.id === "planning" && !readOnly && (
                    <button type="button" className="gp-btn" onClick={() => setAttach(true)}>
                      + Adjuntar
                    </button>
                  )}
                  <button type="button" className="gp-btn" aria-pressed={r.id === preview} onClick={() => setPreview(r.id)}>
                    Ver<span className="gp-sr"> {SECTION_TITLES[r.id]}</span>
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <p className="gp-note">La impresión usa tamaño Carta sobre papel blanco, lista para entregar a dirección o supervisión.</p>
        </div>
        <aside className="gp-preview" aria-label="Vista previa">
          <div className="gp-sheet">
            <DeliverySectionView input={input} section={preview} />
          </div>
        </aside>
      </div>
      {attach && <AttachDialog month={month} onClose={() => setAttach(false)} />}
    </section>
  );
}

function AttachDialog({ month, onClose }: { month: MonthKey; onClose: () => void }) {
  const { repo } = useGroup();
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const ids = { title: useId(), url: useId() };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Escribe un título para la planeación.");
      return;
    }
    if (!/^https:\/\/\S+$/.test(url.trim())) {
      setError("Pega un link que empiece con https://");
      return;
    }
    repo.addAttachment(month, title, url);
    onClose();
  };
  return (
    <Dialog title="Adjuntar planeación" onClose={onClose} className="gp-dialog">
      <form className="gp-form-body" onSubmit={submit}>
        <h2 className="gp-dialog-title">Adjuntar planeación · {monthLabel(month)}</h2>
        <p className="gp-muted">Adjunta el link de Google Drive o archivo de tu planeación del mes.</p>
        <label htmlFor={ids.title}>Título</label>
        <input id={ids.title} className="gp-input" placeholder="Proyecto: …" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        <label htmlFor={ids.url}>Link de Google Drive</label>
        <input
          id={ids.url}
          className="gp-input"
          type="url"
          inputMode="url"
          placeholder="https://drive.google.com/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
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
            Adjuntar
          </button>
        </div>
      </form>
    </Dialog>
  );
}
