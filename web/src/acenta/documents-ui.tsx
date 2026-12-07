import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { AcentaController } from "./controller";
import { UiIcon } from "./ui";
import "./documents.css";

/** Cápsula segmentada de Barro (spec 0017): la comparten Documentos, Planeación y el selector de secciones. */
export function Capsule<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { id: T; label: string; count?: number }[];
  onChange: (id: T) => void;
}) {
  return (
    <div className="dc-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`dc-seg-i${o.id === value ? " is-on" : ""}`}
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
        >
          {o.label}
          {o.count !== undefined && <span className="dc-seg-n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** En celular los controles de la barra superior se dibujan al inicio de la vista. */
export function useNarrow(query = "(max-width: 640px)") {
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

/**
 * Encabezado «Barro» de Planeación y Programa analítico: la modalidad y «Usar un apartado guardado»
 * viven en la barra superior (`slot`); en celular se dibujan al inicio de la vista.
 */
export function PlanningHead({
  controller,
  slot,
  mode,
  title,
  onSaved,
  savedDisabled,
}: {
  controller: AcentaController;
  slot: HTMLElement | null;
  mode: "clase" | "analitico";
  title: string;
  onSaved?: () => void;
  savedDisabled?: boolean;
}) {
  const narrow = useNarrow();
  const bar: ReactNode = (
    <div className="dc-bar dc-scope">
      <Capsule
        label="Modalidad de Planeación"
        value={mode}
        options={[
          { id: "clase", label: "Clase" },
          { id: "analitico", label: "Programa analítico" },
        ]}
        onChange={(id) => controller.navigate(id === "clase" ? "planning" : "analytic")}
      />
      {onSaved && (
        <button type="button" className="dc-btn" disabled={savedDisabled} onClick={onSaved}>
          <UiIcon name="folder" size={16} />
          Usar un apartado guardado
        </button>
      )}
    </div>
  );
  return (
    <>
      {narrow ? <div className="dc-bar-inline">{bar}</div> : slot ? createPortal(bar, slot) : null}
      <h1>{title}</h1>
    </>
  );
}
