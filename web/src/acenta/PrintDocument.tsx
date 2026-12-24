import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "./api";
import type { AcentaController } from "./controller";
import type { TeacherDocumentItem } from "./documents-api";
import { PrintClient, humanizePrintError, printErrorMessage, type PrintSettings } from "./print-api";
import { UiIcon } from "./ui";

/** Mañana a la hora que la docente guardó en Impresora, en el formato de `datetime-local`. */
export function tomorrowAt(time: string, now = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}T${time}`;
}

/** Las respuestas son para la docente: una copia, no una por alumno. */
export function startingCopies(filename: string, defaultCopies: number): number {
  return /^respuestas\b/i.test(filename) ? 1 : Math.max(1, Math.min(50, defaultCopies));
}

/**
 * Envíos sin respuesta confirmada, por documento. Viven fuera del panel: cerrarlo o cambiar
 * de vista no debe convertir un reintento en otras 28 copias. Pasado el plazo es un envío nuevo.
 */
const ATTEMPT_MS = 10 * 60_000;
const attempts = new Map<string, { request: string; key: string; at: number }>();

export function attemptKey(documentId: string, request: string, now = Date.now()): string {
  const last = attempts.get(documentId);
  if (last && last.request === request && now - last.at < ATTEMPT_MS) return last.key;
  const key = `ui-${documentId}-${crypto.randomUUID()}`;
  attempts.set(documentId, { request, key, at: now });
  return key;
}

/** Copias, hora y envío de un PDF a la impresora configurada. */
export function PrintDocument({
  controller,
  document,
  onDone,
  onLateError,
}: {
  controller: AcentaController;
  document: TeacherDocumentItem;
  onDone: (notice: string) => void;
  /** Falló con el panel ya cerrado: alguien tiene que decirlo. */
  onLateError: (message: string) => void;
}) {
  const client = useMemo(() => new PrintClient(controller.api), [controller.api]);
  const [settings, setSettings] = useState<PrintSettings | null>(null);
  const [copiesText, setCopiesText] = useState("1");
  const copies = /^\d+$/.test(copiesText) ? Number(copiesText) : 0;
  const [scheduled, setScheduled] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = async () => {
    setError("");
    try {
      const saved = await client.getPrintSettings();
      setSettings(saved);
      setCopiesText(String(startingCopies(document.filename, saved.default_copies)));
    } catch (err) {
      setError(printErrorMessage(err));
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, document.id]);

  const send = async () => {
    if (copies < 1 || copies > 50) {
      setError("Escribe cuántas copias quieres, de 1 a 50.");
      return;
    }
    const when = scheduled === null ? null : new Date(scheduled);
    if (when && !(when.getTime() > Date.now())) {
      setError("Elige una fecha y hora que todavía no pasen.");
      return;
    }
    const key = attemptKey(document.id, `${copies}|${scheduled}`);
    const fail = (message: string) =>
      mounted.current ? setError(message) : onLateError(`«${document.filename}»: ${message}`);
    setSending(true);
    setError("");
    try {
      const job = await client.printDocument(document.id, {
        mode: when ? "scheduled" : "now",
        copies,
        scheduled_for: when?.toISOString() ?? null,
        idempotency_key: key,
      });
      const amount = `${job.copies} ${job.copies === 1 ? "copia" : "copias"}`;
      attempts.delete(document.id);
      if (job.status === "failed") {
        fail(humanizePrintError(job.last_error));
      } else if (job.status === "pending") {
        controller.schools.setHasScheduledPrint(true);
        onDone(
          `«${job.annex_title}» se imprime el ${new Date(job.scheduled_for).toLocaleString("es-MX", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })} · ${amount}. Puedes cancelarlo en Impresora.`,
        );
      } else {
        onDone(`«${job.annex_title}» va camino a tu impresora · ${amount}.`);
      }
    } catch (err) {
      const unsure = !(err instanceof ApiError) || err.status === 0 || err.status >= 500;
      if (!unsure) attempts.delete(document.id);
      fail(
        unsure
          ? "Se cortó la conexión y no sabemos si se mandó. Puedes repetirlo igual: no sale dos veces."
          : printErrorMessage(err),
      );
    } finally {
      setSending(false);
    }
  };

  const problem = error && <p role="alert" className="dc-alert is-error">{error}</p>;
  if (!settings) {
    return (
      <div className="dc-print" role="group" aria-label="Imprimir">
        {problem || <p role="status" className="dc-muted">Buscando tu impresora…</p>}
        {error && <button type="button" className="dc-btn" onClick={() => void load()}>Reintentar</button>}
      </div>
    );
  }
  if (!settings.printer_email) {
    return (
      <div className="dc-print" role="group" aria-label="Imprimir">
        <p className="dc-muted">Primero dinos el correo de tu impresora Epson. Sólo se hace una vez.</p>
        <button type="button" className="dc-btn is-primary" onClick={() => controller.navigate("printer")}>
          Configurar impresora
        </button>
      </div>
    );
  }
  const defaultTime = settings.default_print_time;
  return (
    <div className="dc-print" role="group" aria-label="Imprimir">
      <div className="dc-print-row">
        <label htmlFor="dc-print-copies">Copias</label>
        <span className="dc-print-copies">
          <button type="button" className="dc-btn" aria-label="Menos copias" disabled={sending || copies <= 1} onClick={() => setCopiesText(String(copies - 1))}>
            <UiIcon name="minus" size={14} />
          </button>
          <input
            id="dc-print-copies"
            type="number"
            inputMode="numeric"
            min={1}
            max={50}
            disabled={sending}
            value={copiesText}
            onChange={(e) => setCopiesText(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
          <button type="button" className="dc-btn" aria-label="Más copias" disabled={sending || copies >= 50} onClick={() => setCopiesText(String(copies + 1))}>
            <UiIcon name="plus" size={14} />
          </button>
        </span>
      </div>
      <div className="dc-print-row">
        <span id="dc-print-when">Cuándo</span>
        <span className="dc-print-when" role="group" aria-labelledby="dc-print-when">
          <button type="button" className="dc-btn" aria-pressed={scheduled === null} disabled={sending} onClick={() => setScheduled(null)}>
            Ahora
          </button>
          <button type="button" className="dc-btn" aria-pressed={scheduled !== null} disabled={sending} onClick={() => setScheduled(tomorrowAt(defaultTime))}>
            Mañana {defaultTime.replace(/^0/, "")}
          </button>
        </span>
      </div>
      {scheduled !== null && (
        <input
          type="datetime-local"
          className="dc-print-date"
          aria-label="Día y hora de impresión"
          disabled={sending}
          value={scheduled}
          onChange={(e) => setScheduled(e.target.value)}
        />
      )}
      {problem}
      <button type="button" className="dc-btn is-primary" disabled={sending} onClick={() => void send()}>
        <UiIcon name="printer" size={16} />
        {sending ? "Enviando…" : scheduled === null ? "Mandar a mi impresora" : "Programar impresión"}
      </button>
    </div>
  );
}
