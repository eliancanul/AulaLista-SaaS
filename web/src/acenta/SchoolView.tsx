import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AcentaController, View } from "./controller";
import { DocumentsClient, type TeacherDocumentItem } from "./documents-api";
import { fileBadge, formatWhen } from "./DocumentsView";
import {
  defaultDeliveryMonth,
  formatGroupLabel,
  monthName,
  monthlyDelivery,
  type GroupRepository,
  type GroupSaveState,
  type GroupState,
  type MonthlyDelivery,
} from "./grupo";
import { SchoolSwitcher } from "./SchoolSwitcher";
import { UiIcon } from "./ui";
import "./school-view.css";

const RECENT_DOCUMENTS = 4;
const LOADED = { loaded: true, phase: "synced" } as const;
const ALWAYS_LOADED = () => LOADED;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export interface DeliveryPart {
  id: keyof MonthlyDelivery["status"];
  title: string;
  detail: string;
  status: "complete" | "partial" | "empty";
  badge: string;
}

/** Los cinco apartados de la entrega, con lo que falta dicho en pocas palabras. */
export function deliveryParts(delivery: MonthlyDelivery): DeliveryPart[] {
  const { status, students, instruments } = delivery;
  const ungraded = instruments.filter((t) => t.graded < students.length).length;
  return [
    {
      id: "attendance",
      title: "Asistencia",
      detail: `Lista tomada ${delivery.daysTaken} de ${count(delivery.attendance.classDays, "día", "días")}`,
      status: status.attendance,
      badge: status.attendance === "complete" ? "Lista" : status.attendance === "partial" ? "Faltan días" : "Sin registros",
    },
    {
      id: "planning",
      title: "Planeaciones",
      detail: count(delivery.planning.length, "adjunta", "adjuntas"),
      status: status.planning,
      badge: status.planning === "complete" ? "Lista" : "Falta adjuntar",
    },
    {
      id: "instruments",
      title: "Evaluación",
      detail: ungraded
        ? count(ungraded, "instrumento sin terminar", "instrumentos sin terminar")
        : count(instruments.length, "instrumento", "instrumentos"),
      status: status.instruments,
      badge: status.instruments === "complete" ? "Lista" : "Falta calificar",
    },
    {
      id: "annexes",
      title: "Anexos",
      detail: delivery.pendingAnnexMarks
        ? count(delivery.pendingAnnexMarks, "marca pendiente", "marcas pendientes")
        : count(delivery.annexes.length, "anexo", "anexos"),
      status: status.annexes,
      badge: status.annexes === "complete" ? "Lista" : status.annexes === "partial" ? "Falta marcar" : "Sin anexos",
    },
    {
      id: "behavior",
      title: "Conducta",
      detail: delivery.behavior.length ? count(delivery.behavior.length, "registro", "registros") : "Sin incidentes",
      status: status.behavior,
      badge: "Lista",
    },
  ];
}

function DeliveryCard({ state, onOpen }: { state: GroupState; onOpen: () => void }) {
  const month = defaultDeliveryMonth(state);
  const parts = deliveryParts(monthlyDelivery(state, month));
  const ready = parts.filter((p) => p.status === "complete").length;
  return (
    <section className="sc-card" aria-labelledby="sc-delivery">
      <header className="sc-card-head">
        <h2 id="sc-delivery">Entrega de {monthName(month).toLowerCase()}</h2>
        <span>
          {ready} de {parts.length}
        </span>
      </header>
      <ul className="sc-rows">
        {parts.map((part) => (
          <li key={part.id}>
            <div>
              <strong>{part.title}</strong>
              <small>{part.detail}</small>
            </div>
            <span className={`sc-tag is-${part.status}`}>{part.badge}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="sc-primary" onClick={onOpen}>
        Revisar entrega
      </button>
    </section>
  );
}

/** Mientras el grupo no cargó no se afirma nada de él: ni conteos ni estados. */
function DeliveryUnavailable({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return (
    <section className="sc-card" aria-labelledby="sc-delivery">
      <header className="sc-card-head">
        <h2 id="sc-delivery">Entrega del mes</h2>
      </header>
      {failed ? (
        <div className="sc-empty" role="alert">
          <p>No pudimos cargar este grupo.</p>
          <button type="button" className="sc-link" onClick={onRetry}>
            Reintentar
          </button>
        </div>
      ) : (
        <p className="sc-empty" role="status">
          Cargando el grupo…
        </p>
      )}
    </section>
  );
}

function DocumentsCard({ controller, onOpen }: { controller: AcentaController; onOpen: () => void }) {
  const client = useMemo(() => new DocumentsClient(controller.api), [controller.api]);
  const [docs, setDocs] = useState<TeacherDocumentItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    client.listDocuments().then(
      (items) => live && setDocs(items.filter((d) => d.status !== "revoked")),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [client, attempt]);
  return (
    <section className="sc-card" aria-labelledby="sc-documents">
      <header className="sc-card-head">
        <h2 id="sc-documents">Documentos</h2>
      </header>
      {failed ? (
        <div className="sc-empty" role="alert">
          <p>No pudimos cargar tus documentos.</p>
          <button type="button" className="sc-link" onClick={() => setAttempt((n) => n + 1)}>
            Reintentar
          </button>
        </div>
      ) : docs === null ? (
        <p className="sc-empty" role="status">
          Cargando documentos…
        </p>
      ) : docs.length ? (
        <ul className="sc-rows">
          {docs.slice(0, RECENT_DOCUMENTS).map((doc) => (
            <li key={doc.id}>
              <span className="sc-file" aria-hidden="true">
                {fileBadge(doc.detected_mime, doc.filename)}
              </span>
              <div>
                <strong>{doc.filename}</strong>
              </div>
              <time dateTime={doc.created_at}>{formatWhen(doc.created_at)}</time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="sc-empty">Aún no tienes documentos.</p>
      )}
      <button type="button" className="sc-link" onClick={onOpen}>
        {docs && docs.length > RECENT_DOCUMENTS ? `Ver los ${docs.length} documentos` : "Abrir documentos"}
      </button>
    </section>
  );
}

/** Sin grupo todavía (alta en curso o cargando), Escuela conserva el acceso a los documentos de la cuenta. */
export function SchoolWithoutGroup({
  controller,
  onNavigate,
}: {
  controller: AcentaController;
  onNavigate: (view: View) => void;
}) {
  return (
    <section className="sc-page is-narrow" aria-label="Escuela">
      <DocumentsCard controller={controller} onOpen={() => onNavigate("documents")} />
    </section>
  );
}

/** «Escuela»: todo el papeleo del grupo en una página. El detalle se abre desde aquí. */
export function SchoolView({
  controller,
  repo,
  onNavigate,
  onAddSchool,
}: {
  controller: AcentaController;
  repo: GroupRepository;
  onNavigate: (view: View) => void;
  onAddSchool: () => void;
}) {
  const state = useSyncExternalStore(repo.subscribe, repo.snapshot, repo.snapshot);
  const getSave: () => Pick<GroupSaveState, "loaded" | "phase"> = repo.saveState ?? ALWAYS_LOADED;
  const save = useSyncExternalStore(repo.subscribe, getSave, getSave);
  const { schools } = useSyncExternalStore(
    controller.schools.subscribe,
    controller.schools.snapshot,
    controller.schools.snapshot,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const students = state.students.filter((s) => !s.leftOn || s.leftOn > state.today).length;
  return (
    <section className="sc-page" aria-label="Escuela">
      <header className="sc-head">
        <h1 ref={heading} tabIndex={-1}>
          Escuela
        </h1>
        <SchoolSwitcher
          schools={schools}
          active={controller.schools.getActiveSchool()}
          onSwitch={(id) => controller.schools.switchSchool(id)}
          onAdd={onAddSchool}
          align="end"
        />
      </header>
      <div className="sc-grid">
        {save.loaded ? (
          <DeliveryCard state={state} onOpen={() => onNavigate("entrega")} />
        ) : (
          <DeliveryUnavailable failed={save.phase === "error"} onRetry={() => void repo.load?.()} />
        )}
        <div className="sc-col">
          <DocumentsCard controller={controller} onOpen={() => onNavigate("documents")} />
          <button type="button" className="sc-card sc-open" onClick={() => onNavigate("bitacora")}>
            <span>
              <strong>Lista y calificaciones{formatGroupLabel(state.group) && ` de ${formatGroupLabel(state.group)}`}</strong>
              {save.loaded && <small>{count(students, "alumno", "alumnos")}</small>}
            </span>
            <UiIcon name="chevron-right" size={18} />
          </button>
        </div>
      </div>
    </section>
  );
}
