import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import type { AcentaController } from "./controller";
import {
  AnnexPrintClient,
  annexErrorMessage,
  humanizePrintError,
  type PrintJob,
  type PrintSettings,
} from "./annex-api";
import { UiIcon, type UiIconName } from "./ui";
import "./print-settings.css";

type QueueFilter = "all" | "pending" | "sent" | "errors";

const statusLabel: Record<PrintJob["status"], string> = {
  pending: "Programado",
  sending: "Enviando…",
  sent: "Enviado",
  failed: "Error",
  cancelled: "Cancelado",
};

const EMPTY_QUEUE_STATE: Record<
  QueueFilter,
  { icon: UiIconName; title: string; copy: string }
> = {
  all: {
    icon: "printer",
    title: "Sin envíos todavía",
    copy: "Cuando imprimas una ficha desde Anexos o envíes una hoja de prueba, aparecerá aquí.",
  },
  pending: {
    icon: "clock",
    title: "Sin envíos programados",
    copy: "No hay trabajos pendientes en cola.",
  },
  sent: {
    icon: "check",
    title: "Sin envíos completados",
    copy: "Aún no se ha enviado ningún trabajo.",
  },
  errors: {
    icon: "check",
    title: "Sin errores",
    copy: "Todo está al día.",
  },
};

// Mismo criterio que validate_printer_email del servidor.
const PRINTER_EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,63}$/;
const EMAIL_ERROR =
  "Escribe un correo válido, por ejemplo mi-impresora@print.epsonconnect.com.";

function isValidPrinterEmail(value: string): boolean {
  const cleaned = value.trim();
  if (!cleaned) return true;
  if (cleaned.length > 320 || cleaned.includes("..")) return false;
  if (!PRINTER_EMAIL_RE.test(cleaned)) return false;
  const local = cleaned.slice(0, cleaned.lastIndexOf("@"));
  return !local.startsWith(".") && !local.endsWith(".");
}

function clampCopies(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(50, Math.round(value)));
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("es-MX", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function matchesFilter(job: PrintJob, filter: QueueFilter): boolean {
  if (filter === "all") return true;
  if (filter === "pending")
    return job.status === "pending" || job.status === "sending";
  if (filter === "sent") return job.status === "sent";
  return job.status === "failed" || job.status === "cancelled";
}

export function PrintSettingsView({
  controller,
  initialSettings,
  initialJobs,
}: {
  controller: AcentaController;
  initialSettings?: PrintSettings | null;
  initialJobs?: PrintJob[];
}) {
  const client = useMemo(
    () => new AnnexPrintClient(controller.api),
    [controller.api],
  );
  useSyncExternalStore(controller.schools.subscribe, controller.schools.snapshot);
  const activeSchool = controller.schools.getActiveSchool();

  const [settings, setSettings] = useState<PrintSettings | null>(
    initialSettings ?? null,
  );
  const [printerEmail, setPrinterEmail] = useState(
    initialSettings?.printer_email ?? "",
  );
  const [defaultCopies, setDefaultCopies] = useState(
    initialSettings?.default_copies ?? 25,
  );
  const [defaultTime, setDefaultTime] = useState(
    initialSettings?.default_print_time ?? "06:30",
  );
  const [timezone, setTimezone] = useState(
    initialSettings?.timezone ?? "America/Mexico_City",
  );
  const [jobs, setJobs] = useState<PrintJob[]>(initialJobs ?? []);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [initialLoading, setInitialLoading] = useState(
    initialSettings === undefined && initialJobs === undefined,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [emailError, setEmailError] = useState("");

  const syncDot = (list: PrintJob[]) => {
    controller.schools.setHasScheduledPrint(
      list.some((job) => job.status === "pending" || job.status === "sending"),
    );
  };

  const pendingCount = jobs.filter(
    (j) => j.status === "pending" || j.status === "sending",
  ).length;
  const failedCount = jobs.filter((j) => j.status === "failed").length;
  const deletableCount = jobs.filter((j) => j.status !== "sending").length;
  const filteredJobs = jobs.filter((j) => matchesFilter(j, queueFilter));

  const isReady = Boolean(settings?.printer_email && settings?.smtp_configured);
  const readinessLabel = initialLoading
    ? "Cargando estado…"
    : isReady
      ? "Epson conectada"
      : settings?.smtp_configured
        ? "Falta correo Epson"
        : "SMTP pendiente en servidor";

  const load = async () => {
    try {
      const [s, list] = await Promise.all([
        client.getPrintSettings(),
        client.listPrintJobs(),
      ]);
      setSettings(s);
      setPrinterEmail(s.printer_email ?? "");
      setDefaultCopies(s.default_copies);
      setDefaultTime(s.default_print_time);
      setTimezone(s.timezone);
      setJobs(list);
      syncDot(list);
      setError("");
    } catch (err) {
      setError(annexErrorMessage(err));
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    if (initialSettings !== undefined || initialJobs !== undefined) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const handleRefresh = async () => {
    setBusy("refresh");
    setError("");
    try {
      await load();
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!isValidPrinterEmail(printerEmail)) {
      setEmailError(EMAIL_ERROR);
      setNotice("");
      return;
    }
    setEmailError("");
    setBusy("saving");
    setError("");
    setNotice("");
    try {
      const saved = await client.savePrintSettings({
        printer_email: printerEmail.trim() || null,
        default_copies: clampCopies(defaultCopies),
        default_print_time: defaultTime,
        timezone,
      });
      setSettings(saved);
      setPrinterEmail(saved.printer_email ?? "");
      setDefaultCopies(saved.default_copies);
      setDefaultTime(saved.default_print_time);
      setTimezone(saved.timezone);
      setNotice("Configuración guardada.");
    } catch (err) {
      setError(annexErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleTestPage = async () => {
    if (!isValidPrinterEmail(printerEmail)) {
      setEmailError(EMAIL_ERROR);
      setNotice("");
      return;
    }
    setEmailError("");
    setBusy("test");
    setError("");
    setNotice("");
    try {
      const job = await client.sendTestPage(printerEmail.trim() || null);
      setJobs((prev) => {
        const next = [job, ...prev];
        syncDot(next);
        return next;
      });
      if (job.status === "sent") {
        setNotice(`Hoja de prueba enviada a ${job.printer_email}.`);
      } else {
        setError(humanizePrintError(job.last_error));
      }
    } catch (err) {
      setError(annexErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCancel = async (jobId: string) => {
    setBusy(jobId);
    setError("");
    setNotice("");
    try {
      const updated = await client.cancelPrintJob(jobId);
      setJobs((prev) => {
        const next = prev.map((j) => (j.id === jobId ? updated : j));
        syncDot(next);
        return next;
      });
      setNotice("Envío programado cancelado.");
    } catch (err) {
      setError(annexErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleRetry = async (jobId: string) => {
    setBusy(jobId);
    setError("");
    setNotice("");
    try {
      const updated = await client.retryPrintJob(jobId);
      setJobs((prev) => {
        const next = prev.map((j) => (j.id === jobId ? updated : j));
        syncDot(next);
        return next;
      });
      if (updated.status === "sent") {
        setNotice(`Trabajo reenviado a ${updated.printer_email}.`);
      } else {
        setError(humanizePrintError(updated.last_error));
      }
    } catch (err) {
      setError(annexErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    setBusy(jobId);
    setError("");
    setNotice("");
    try {
      await client.deletePrintJob(jobId);
      setJobs((prev) => {
        const next = prev.filter((j) => j.id !== jobId);
        syncDot(next);
        return next;
      });
      setNotice("Trabajo eliminado.");
    } catch (err) {
      setError(annexErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleClearQueue = async (status: "all" | "failed") => {
    setBusy(`clear-${status}`);
    setError("");
    setNotice("");
    try {
      const result = await client.clearPrintJobs(status);
      setConfirmClear(false);
      await load();
      if (result.deleted === 0 && result.skipped_sending === 0) {
        setNotice("No había trabajos por eliminar.");
      } else if (result.skipped_sending > 0) {
        setNotice(
          `Se eliminaron ${result.deleted} ${result.deleted === 1 ? "trabajo" : "trabajos"}. ${result.skipped_sending} en curso se conservaron.`,
        );
      } else {
        setNotice(
          status === "failed"
            ? `Se limpiaron ${result.deleted} ${result.deleted === 1 ? "error" : "errores"}.`
            : `Cola vaciada (${result.deleted} ${result.deleted === 1 ? "trabajo" : "trabajos"}).`,
        );
      }
    } catch (err) {
      setError(annexErrorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const filterTabs: { id: QueueFilter; label: string }[] = [
    { id: "all", label: "Todos" },
    { id: "pending", label: "Programados" },
    { id: "sent", label: "Enviados" },
    { id: "errors", label: "Errores" },
  ];

  return (
    <section className="ps-page ps-scope" aria-label="Impresora">
      <div className="ps-inner">
        <header className="ps-head">
          <div className="ps-head-text">
            <h1>Impresora</h1>
            <p className="ps-lede">
              Acenta manda tus documentos por correo a tu impresora Epson con
              Email Print.
            </p>
          </div>
          <p className="ps-status">
            <span
              className={`ps-dot ${isReady ? "is-ready" : "is-pending"}`}
              aria-hidden="true"
            />
            <span>{readinessLabel}</span>
            <span aria-hidden="true">·</span>
            <span>
              {activeSchool.shortName} · {activeSchool.grade}
            </span>
          </p>
        </header>

        {error && (
          <div role="alert" className="ps-banner is-error">
            <UiIcon name="alert" size={18} />
            <span>{error}</span>
            {!settings && !initialLoading && (
              <button
                type="button"
                className="ps-btn is-quiet"
                disabled={busy !== null}
                onClick={() => void handleRefresh()}
              >
                Reintentar
              </button>
            )}
          </div>
        )}
        {notice && (
          <div role="status" className="ps-banner is-success">
            <UiIcon name="check" size={18} />
            <span>{notice}</span>
          </div>
        )}

        <form
          className="ps-card ps-form"
          noValidate
          onSubmit={(e) => void handleSave(e)}
        >
          <div className="ps-field">
            <label htmlFor="printer-email">Correo de tu impresora</label>
            <input
              id="printer-email"
              type="email"
              className="ps-input"
              value={printerEmail}
              onChange={(e) => {
                setPrinterEmail(e.target.value);
                setEmailError("");
              }}
              placeholder="mi-impresora@print.epsonconnect.com"
              autoComplete="email"
              aria-invalid={emailError ? true : undefined}
              aria-describedby={
                emailError ? "printer-email-error" : "printer-email-hint"
              }
            />
            {emailError ? (
              <p
                id="printer-email-error"
                className="ps-field-error"
                role="alert"
              >
                {emailError}
              </p>
            ) : (
              <p id="printer-email-hint" className="ps-hint">
                Lo encuentras en Epson Connect, en la sección Email Print.{" "}
                {settings?.smtp_configured ? "SMTP listo." : "SMTP pendiente."}
              </p>
            )}
          </div>

          <div className="ps-defaults">
            <div className="ps-field">
              <label htmlFor="default-copies">Copias por defecto</label>
              <div className="ps-copies">
                <button
                  type="button"
                  aria-label="Menos copias"
                  disabled={defaultCopies <= 1}
                  onClick={() =>
                    setDefaultCopies((prev) => clampCopies(prev - 1))
                  }
                >
                  <UiIcon name="minus" size={14} />
                </button>
                <input
                  id="default-copies"
                  type="number"
                  min={1}
                  max={50}
                  value={defaultCopies}
                  onChange={(e) =>
                    setDefaultCopies(clampCopies(Number(e.target.value)))
                  }
                />
                <button
                  type="button"
                  aria-label="Más copias"
                  disabled={defaultCopies >= 50}
                  onClick={() =>
                    setDefaultCopies((prev) => clampCopies(prev + 1))
                  }
                >
                  <UiIcon name="plus" size={14} />
                </button>
              </div>
            </div>

            <div className="ps-field">
              <label htmlFor="default-time">Hora programada</label>
              <input
                id="default-time"
                type="time"
                className="ps-input"
                value={defaultTime}
                onChange={(e) => setDefaultTime(e.target.value)}
              />
            </div>

            <div className="ps-field">
              <label htmlFor="printer-tz">Zona horaria</label>
              <select
                id="printer-tz"
                className="ps-input"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              >
                <option value="America/Mexico_City">
                  Ciudad de México / Centro
                </option>
                <option value="America/Cancun">Cancún / Sureste</option>
                <option value="America/Monterrey">Monterrey</option>
                <option value="America/Hermosillo">Sonora / Pacífico</option>
                <option value="America/Tijuana">Tijuana / Noroeste</option>
              </select>
            </div>
          </div>

          <details className="ps-guide">
            <summary>
              <UiIcon name="chevron-down" size={15} />
              <span>Cómo encontrar el correo Epson</span>
            </summary>
            <ol>
              <li>
                En <strong>Epson Connect</strong>, activa{" "}
                <strong>Email Print</strong> y copia tu dirección{" "}
                <code>@print.epsonconnect.com</code>.
              </li>
              <li>
                Agrega tu remitente SMTP en la lista de remitentes aprobados.
              </li>
              <li>
                Desactiva <strong>Imprimir el cuerpo del correo</strong> para
                que salga solo la ficha PDF.
              </li>
            </ol>
          </details>

          <div className="ps-actions">
            <button
              type="button"
              className="ps-btn"
              disabled={busy !== null || !printerEmail.trim()}
              onClick={() => void handleTestPage()}
            >
              <UiIcon name="printer" size={14} />
              <span>{busy === "test" ? "Enviando…" : "Hoja de prueba"}</span>
            </button>
            <button
              type="submit"
              className="ps-btn is-primary"
              disabled={busy !== null}
            >
              {busy === "saving" ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </form>

        <section className="ps-queue" aria-label="Cola de impresión">
          <div className="ps-queue-head">
            <div className="ps-queue-title">
              <h2>Cola de impresión</h2>
              {pendingCount > 0 && (
                <span className="ps-hint">
                  {pendingCount}{" "}
                  {pendingCount === 1 ? "programado" : "programados"}
                </span>
              )}
            </div>
            <div className="ps-queue-tools">
              <button
                type="button"
                className="ps-btn is-icon"
                aria-label="Actualizar cola"
                title="Actualizar cola"
                disabled={busy !== null}
                onClick={() => void handleRefresh()}
              >
                <UiIcon name="refresh" size={16} />
              </button>
              {failedCount > 0 && (
                <button
                  type="button"
                  className="ps-btn is-quiet"
                  disabled={busy !== null}
                  onClick={() => void handleClearQueue("failed")}
                >
                  {busy === "clear-failed" ? "Limpiando…" : "Limpiar errores"}
                </button>
              )}
              {deletableCount > 0 && !confirmClear && (
                <button
                  type="button"
                  className="ps-btn is-icon is-danger"
                  aria-label="Vaciar cola"
                  title="Vaciar cola"
                  disabled={busy !== null}
                  onClick={() => setConfirmClear(true)}
                >
                  <UiIcon name="trash" size={16} />
                </button>
              )}
            </div>
          </div>

          {confirmClear && deletableCount > 0 && (
            <div
              className="ps-confirm"
              role="region"
              aria-label="Confirmar vaciado de cola"
            >
              <span>
                ¿Vaciar{" "}
                {deletableCount === 1
                  ? "el trabajo"
                  : `los ${deletableCount} trabajos`}{" "}
                de la cola?
              </span>
              <div className="ps-confirm-actions">
                <button
                  type="button"
                  className="ps-btn is-danger-solid"
                  disabled={busy !== null}
                  onClick={() => void handleClearQueue("all")}
                >
                  {busy === "clear-all" ? "Vaciando…" : "Sí, vaciar"}
                </button>
                <button
                  type="button"
                  className="ps-btn"
                  disabled={busy !== null}
                  onClick={() => setConfirmClear(false)}
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          <div
            className="ps-seg"
            role="tablist"
            aria-label="Filtrar cola de impresión"
          >
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={queueFilter === tab.id}
                className={queueFilter === tab.id ? "is-on" : ""}
                onClick={() => setQueueFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {initialLoading ? (
            <div className="ps-card ps-empty" role="status" aria-live="polite">
              <UiIcon name="printer" size={22} />
              <h3>Cargando cola de impresión…</h3>
              <p>Recuperando la configuración de Epson y los envíos recientes.</p>
            </div>
          ) : !filteredJobs.length ? (
            <div className="ps-card ps-empty">
              <UiIcon name={EMPTY_QUEUE_STATE[queueFilter].icon} size={22} />
              <h3>{EMPTY_QUEUE_STATE[queueFilter].title}</h3>
              <p>{EMPTY_QUEUE_STATE[queueFilter].copy}</p>
            </div>
          ) : (
            <ul className="ps-card ps-list">
              {filteredJobs.map((job) => (
                <li key={job.id} className="ps-row">
                  <UiIcon name="document" size={16} className="ps-row-icon" />
                  <div className="ps-row-main">
                    <strong>{job.annex_title}</strong>
                    <p className="ps-row-meta">
                      <span>
                        {job.copies} {job.copies === 1 ? "copia" : "copias"}
                      </span>
                      <span aria-hidden="true">·</span>
                      <time dateTime={job.sent_at ?? job.scheduled_for}>
                        {formatDateTime(job.sent_at ?? job.scheduled_for)}
                      </time>
                    </p>
                    {(job.status === "failed" ||
                      (job.status !== "sent" && Boolean(job.last_error))) && (
                      <p className="ps-row-error" role="alert">
                        {humanizePrintError(job.last_error)}
                      </p>
                    )}
                  </div>
                  <span className={`ps-chip is-${job.status}`}>
                    {statusLabel[job.status]}
                  </span>
                  <div className="ps-row-actions">
                    {job.status === "pending" && (
                      <button
                        type="button"
                        className="ps-btn is-quiet"
                        disabled={busy !== null}
                        onClick={() => void handleCancel(job.id)}
                      >
                        Cancelar
                      </button>
                    )}
                    {job.status === "failed" && (
                      <button
                        type="button"
                        className="ps-btn is-quiet"
                        disabled={busy !== null}
                        onClick={() => void handleRetry(job.id)}
                      >
                        Reintentar
                      </button>
                    )}
                    {job.status !== "sending" && (
                      <button
                        type="button"
                        className="ps-btn is-icon is-danger"
                        aria-label={`Eliminar trabajo ${job.annex_title}`}
                        title="Eliminar"
                        disabled={busy !== null}
                        onClick={() => void handleDeleteJob(job.id)}
                      >
                        <UiIcon name="trash" size={15} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  );
}
