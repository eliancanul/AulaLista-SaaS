import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog, UiIcon } from "../ui";
import { defaultDeliveryMonth, formatGroupLabel, monthLabel, monthName, monthlyDelivery, monthsIn, type MonthKey } from "./model";
import { DeliverySectionView, SECTION_TITLES, printDelivery, type DeliveryInput, type DeliverySection } from "./DeliveryDocument";
import { useGroup, useKept } from "./shared";
import "./entrega.css";

const STATUS_TEXT = { complete: "Completa", partial: "Incompleta", empty: "Vacía" } as const;

/** Igual que en Bitácora: en celular el menú ocupa el lugar de la barra, así que los controles van en la vista. */
function useNarrow(query = "(max-width: 640px)") {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

/** El selector de mes vive en la barra superior de Barro (`topbarSlot`); en celular o en el panel de Luna, arriba de la vista. */
export function DeliveryView({ topbarSlot }: { topbarSlot?: HTMLElement | null }) {
  const { state, repo, readOnly } = useGroup();
  const months = monthsIn({ start: state.schoolYear.start, end: state.today });
  const [month, setMonth] = useKept<MonthKey>("entrega:month", defaultDeliveryMonth(state));
  const [preview, setPreview] = useKept<DeliverySection>("entrega:preview", "attendance");
  const [attach, setAttach] = useState(false);
  const [printing, setPrinting] = useState(false);
  const monthId = useId();
  const narrow = useNarrow();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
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
      detail: `Total de asistencias, inasistencias y retardos por alumno · lista tomada ${delivery.daysTaken} de ${delivery.attendance.classDays} días de clase`,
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
      status: delivery.status.behavior,
      badge: STATUS_TEXT[delivery.status.behavior],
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
  const monthPicker = (
    <div className="en-bar en-scope">
      <div className="en-month">
        <label className="en-sr" htmlFor={monthId}>
          Mes de la entrega
        </label>
        <select id={monthId} value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <UiIcon name="chevron-down" size={16} />
      </div>
    </div>
  );
  const placed =
    topbarSlot === undefined || narrow ? <div className="en-bar-inline">{monthPicker}</div> : topbarSlot ? createPortal(monthPicker, topbarSlot) : null;
  return (
    <section className="en-page en-scope" aria-label="Entrega del mes">
      {placed}
      <div className="en-grid">
        <div className="en-side">
          <header className="en-head">
            <h1 ref={heading} tabIndex={-1}>
              Entrega de {monthName(month).toLowerCase()}
            </h1>
            <p>
              {[formatGroupLabel(state.group), "Se arma sola con lo que registraste. Revisa y descarga."]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </header>
          <ol className="en-card en-list" aria-label="Secciones de la entrega">
            {rows.map((r) => (
              <li key={r.id} className={r.id === preview ? "is-on" : ""}>
                <span className={`en-mark is-${r.status}`} aria-hidden="true">
                  <UiIcon name={r.status === "complete" ? "check" : r.status === "partial" ? "alert" : "minus"} size={14} />
                </span>
                <div className="en-text">
                  <div className="en-title">
                    <h2>{SECTION_TITLES[r.id]}</h2>
                    <span className={`en-tag is-${r.status}`}>{r.badge}</span>
                  </div>
                  <p>{r.detail}</p>
                  {r.id === "planning" && delivery.planning.length > 0 && (
                    <ul className="en-attach">
                      {delivery.planning.map((p) => (
                        <li key={p.id}>
                          <a href={p.url} target="_blank" rel="noreferrer noopener">
                            {p.title} ↗
                          </a>
                          {!readOnly && (
                            <button type="button" className="en-x" aria-label={`Quitar ${p.title}`} onClick={() => repo.removeAttachment(p.id)}>
                              ×
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {r.id === "planning" && !readOnly && (
                    <div>
                      <button type="button" className="en-btn is-soft" onClick={() => setAttach(true)}>
                        + Adjuntar
                      </button>
                    </div>
                  )}
                </div>
                <div className="en-actions">
                  <button type="button" className="en-btn" aria-pressed={r.id === preview} onClick={() => setPreview(r.id)}>
                    Ver<span className="en-sr"> {SECTION_TITLES[r.id]}</span>
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <div className="en-print">
            <button
              type="button"
              className="en-print-btn"
              disabled={printing}
              onClick={print}
              title="Abre el diálogo de impresión en tamaño Carta; ahí también puedes «Guardar como PDF»"
            >
              <UiIcon name="printer" size={18} /> Imprimir o guardar PDF
            </button>
            <p>Tamaño Carta · papel blanco, sin marcas externas</p>
          </div>
        </div>
        <aside className="en-desk en-preview" aria-label="Vista previa">
          <div className="en-paper light">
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
