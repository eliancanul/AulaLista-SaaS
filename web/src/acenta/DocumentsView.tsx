import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AcentaController } from "./controller";
import { ApiError } from "./api";
import { DOCUMENT_REQUESTS, documentRequest } from "./luna-requests";
import {
  DocumentsClient,
  documentFileUrl,
  type TeacherDocumentItem,
} from "./documents-api";
import { createPortal } from "react-dom";
import { UiIcon } from "./ui";
import { Capsule, useNarrow } from "./documents-ui";
import { PrintDocument } from "./PrintDocument";
import { PrintClient } from "./print-api";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("read_error"));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function fileBadge(mime: string, filename: string): string {
  if (mime === "application/pdf" || filename.toLowerCase().endsWith(".pdf")) {
    return "PDF";
  }
  if (
    mime.includes("wordprocessingml") ||
    filename.toLowerCase().endsWith(".docx")
  ) {
    return "DOCX";
  }
  if (mime.startsWith("image/")) {
    return "IMG";
  }
  return "DOC";
}

function statusLabel(status: TeacherDocumentItem["status"]): string {
  switch (status) {
    case "ready":
      return "Listo";
    case "failed":
      return "Sin texto";
    case "revoked":
      return "Purgado";
    default:
      return "Procesando";
  }
}

type DocKind = "todos" | "pdf" | "docx" | "img" | "purgados";

function kindOf(doc: TeacherDocumentItem): Exclude<DocKind, "todos" | "purgados"> {
  const badge = fileBadge(doc.detected_mime, doc.filename);
  return badge === "PDF" ? "pdf" : badge === "IMG" ? "img" : "docx";
}

export function formatWhen(iso: string, now = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const days = Math.floor((now.getTime() - then.getTime()) / 86_400_000);
  if (days < 1) return "hoy";
  if (days === 1) return "ayer";
  if (days < 7) return `hace ${days} días`;
  return then
    .toLocaleDateString("es-MX", { day: "numeric", month: "short" })
    .replace(".", "");
}

function docDetail(doc: TeacherDocumentItem): string {
  if (doc.status === "ready") {
    return `${doc.page_count > 0 ? `${doc.page_count} pág. · ` : ""}${formatBytes(doc.size_bytes)}`;
  }
  return statusLabel(doc.status);
}

/**
 * La búsqueda y «Subir» viven en la barra superior de Barro (`topbarSlot`).
 * En celular, o sin hueco (menú original), se dibujan al inicio de la vista.
 */
export function DocumentsView({
  controller,
  topbarSlot,
  onAskLuna,
}: {
  controller: AcentaController;
  topbarSlot?: HTMLElement | null;
  onAskLuna: (message: string) => void;
}) {
  const client = useMemo(
    () => new DocumentsClient(controller.api),
    [controller.api],
  );
  useSyncExternalStore(controller.schools.subscribe, controller.schools.snapshot);
  const school = controller.schools.getActiveSchool();
  const subject = controller.schools.getActiveSubject();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const [docs, setDocs] = useState<TeacherDocumentItem[]>([]);
  const [selected, setSelected] = useState<TeacherDocumentItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [kind, setKind] = useState<DocKind>("todos");
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printNotice, setPrintNotice] = useState("");
  const printButton = useRef<HTMLButtonElement>(null);
  // El envío tarda; al terminar puede haber otro documento elegido o abriéndose.
  const chosenId = useRef<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = async () => {
    setLoading(true);
    try {
      const list = await client.listDocuments();
      setDocs(list);
      setError("");
    } catch {
      setError("No se pudieron cargar los documentos.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const uploadFile = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      setError("El archivo supera el límite de 10 MB.");
      return;
    }
    setBusy("uploading");
    setError("");
    setNotice("");
    setConfirmRevokeId(null);
    try {
      const b64 = await fileToBase64(file);
      const uploaded = await client.uploadDocument(file.name, b64);
      setDocs((prev) => [uploaded, ...prev]);
      setPrinting(false);
      setPrintNotice("");
      chosenId.current = uploaded.id;
      setSelected(uploaded);
      setNotice(
        uploaded.status === "ready"
          ? `Documento «${uploaded.filename}» procesado correctamente (${uploaded.page_count || 1} pág.).`
          : `Archivo «${uploaded.filename}» guardado, pero no se pudo extraer texto legible (${uploaded.error_code ?? "sin texto"}).`,
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setError(
          `Archivo rechazado (${err.code}). Verifica que sea un PDF, DOCX, PNG o JPEG válido.`,
        );
      } else {
        setError("No se pudo subir el documento.");
      }
    } finally {
      setBusy(null);
    }
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) {
      await uploadFile(file);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (busy !== null) return;
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void uploadFile(file);
    }
  };

  const handleSelect = async (doc: TeacherDocumentItem) => {
    chosenId.current = doc.id;
    setPrinting(false);
    setPrintNotice("");
    setConfirmRevokeId(null);
    if (doc.status === "revoked") {
      setSelected(doc);
      return;
    }
    setBusy("reading");
    setError("");
    try {
      const full = await client.readDocument(doc.id);
      if (chosenId.current !== doc.id) return;
      setPrinting(false);
      setSelected(full);
    } catch {
      if (chosenId.current !== doc.id) return;
      chosenId.current = selected?.id ?? null;
      setError("No se pudo leer el contenido extraído del documento.");
    } finally {
      setBusy(null);
    }
  };

  // Eliminar cancela lo programado: el punto de «impresión pendiente» no puede quedarse.
  const refreshPrintDot = async () => {
    if (!controller.schools.snapshot().hasScheduledPrint) return;
    try {
      const jobs = await new PrintClient(controller.api).listPrintJobs();
      controller.schools.setHasScheduledPrint(jobs.some((j) => j.status === "pending" || j.status === "sending"));
    } catch {
      // Sin red se queda como estaba; Impresora lo corrige al abrirse.
    }
  };

  const handleRevoke = async (doc: TeacherDocumentItem) => {
    setBusy("revoking");
    setError("");
    setNotice("");
    try {
      const purged = await client.revokeDocument(doc.id);
      controller.agentChat.markDocumentRevoked(purged.id);
      void refreshPrintDot();
      setDocs((prev) => prev.map((d) => (d.id === purged.id ? purged : d)));
      if (selected?.id === purged.id) {
        setSelected(purged);
      }
      setConfirmRevokeId(null);
      setNotice(
        `Se eliminó «${purged.filename}».`,
      );
    } catch {
      setError("No se pudo eliminar el documento.");
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === key ? null : cur));
      }, 1800);
    } catch {
      setError("No se pudo copiar al portapapeles.");
    }
  };


  const needle = filterText.trim().toLowerCase();
  const visibleDocs = docs.filter((d) => {
    if (kind === "purgados") {
      if (d.status !== "revoked") return false;
    } else {
      if (d.status === "revoked") return false;
      if (kind !== "todos" && kindOf(d) !== kind) return false;
    }
    return !needle || d.filename.toLowerCase().includes(needle);
  });

  const activeDocs = docs.filter((d) => d.status !== "revoked");
  const activeCount = activeDocs.length;
  const revokedCount = docs.length - activeCount;
  const countKind = (k: DocKind) => activeDocs.filter((d) => kindOf(d) === k).length;
  const kindOptions: { id: DocKind; label: string; count?: number }[] = [
    { id: "todos", label: "Todos", count: activeCount },
    ...(countKind("pdf") ? [{ id: "pdf" as const, label: "PDF" }] : []),
    ...(countKind("docx") ? [{ id: "docx" as const, label: "Word" }] : []),
    ...(countKind("img") ? [{ id: "img" as const, label: "Imágenes" }] : []),
    ...(revokedCount ? [{ id: "purgados" as const, label: "Eliminados", count: revokedCount }] : []),
  ];
  const extractedText = selected?.extracted_text ?? "";
  const wordCount = extractedText.trim()
    ? extractedText.trim().split(/\s+/).length
    : 0;

  const narrow = useNarrow();
  const bar = (
    <div className="dc-bar dc-scope">
      <label className="dc-search">
        <UiIcon name="search" size={16} />
        <input
          type="search"
          aria-label="Buscar en tus documentos"
          placeholder="Buscar en tus documentos"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="dc-btn is-primary"
        disabled={busy !== null}
        onClick={() => fileInputRef.current?.click()}
      >
        <UiIcon name="upload" size={16} />
        Subir
      </button>
    </div>
  );
  const placed =
    topbarSlot === undefined || narrow ? (
      <div className="dc-bar-inline">{bar}</div>
    ) : topbarSlot ? (
      createPortal(bar, topbarSlot)
    ) : null;

  return (
    <section className="dc-page dc-scope" aria-label="Documentos">
      {placed}
      <h1>Documentos</h1>

      {error && (
        <p role="alert" className="dc-alert is-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="dc-alert is-ok">
          {notice}
        </p>
      )}

      <div
        className={`dc-drop${dragging ? " is-dragging" : ""}${busy === "uploading" ? " is-busy" : ""}`}
        onClick={() => {
          if (busy === null) fileInputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={handleDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          style={{ display: "none" }}
          disabled={busy !== null}
          onChange={(e) => void handleFileChange(e)}
        />
        <span className="dc-drop-icon" aria-hidden="true">
          <UiIcon name="upload" size={21} />
        </span>
        <div className="dc-drop-copy">
          <b>
            {busy === "uploading"
              ? "Leyendo tu documento…"
              : dragging
                ? "Suelta aquí tu planeación o documento"
                : "Arrastra tu planeación, lecturas o fotos del libro"}
          </b>
          <span>
            Puedes eliminarlo cuando quieras.
            PDF, Word, PNG o JPG · máx. 10 MB.
          </span>
        </div>
        <button
          type="button"
          className="dc-btn"
          disabled={busy !== null}
          onClick={(e) => {
            e.stopPropagation();
            fileInputRef.current?.click();
          }}
        >
          {busy === "uploading" ? "Procesando…" : "Elegir archivos"}
        </button>
      </div>

      {docs.length > 0 && (
        <Capsule label="Tipo de documento" value={kind} options={kindOptions} onChange={setKind} />
      )}

      <div className={`dc-split${selected ? " has-detail" : ""}`}>
        <div className="dc-card dc-table">
          {loading ? (
            <p className="dc-empty">Cargando documentos…</p>
          ) : visibleDocs.length === 0 ? (
            <p className="dc-empty">
              {docs.length === 0
                ? "Aún no hay documentos. Sube una planeación, dosificación o lectura para empezar."
                : "No hay documentos que coincidan con tu búsqueda."}
            </p>
          ) : (
            <>
              <div className="dc-thead" aria-hidden="true">
                <span>Nombre</span>
                <span>Tipo</span>
                <span>Contenido</span>
                <span>Modificado</span>
              </div>
              <ul className="dc-list" aria-label="Tus documentos">
                {visibleDocs.map((doc) => {
                  const badge = fileBadge(doc.detected_mime, doc.filename);
                  return (
                    <li key={doc.id}>
                      <button
                        type="button"
                        className={`dc-row${selected?.id === doc.id ? " is-selected" : ""}${doc.status === "revoked" ? " is-revoked" : ""}`}
                        aria-pressed={selected?.id === doc.id}
                        onClick={() => void handleSelect(doc)}
                      >
                        <span className="dc-row-name">
                          <span className="dc-file-icon" aria-hidden="true">
                            <UiIcon name="document" size={16} />
                          </span>
                          <span className="dc-row-title">{doc.filename}</span>
                        </span>
                        <span className={`dc-tag is-${badge.toLowerCase()}`}>{badge}</span>
                        <span className={`dc-row-detail${doc.status === "ready" ? "" : ` is-${doc.status}`}`}>
                          {docDetail(doc)}
                        </span>
                        <span className="dc-row-when">{formatWhen(doc.updated_at)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>

        {selected && (
          <article className="dc-card dc-detail" aria-label="Documento seleccionado">
            {selected.status === "revoked" ? (
              <>
                <h2>{selected.filename}</h2>
                <span className="dc-tag is-danger">Eliminado</span>
                <p className="dc-muted">
                  El archivo y su texto ya no existen.
                </p>
              </>
            ) : (
              <>
                <div className="dc-detail-head">
                  <div>
                    <h2>{selected.filename}</h2>
                    <p className="dc-muted">
                      {formatBytes(selected.size_bytes)}
                      {selected.page_count > 0 ? ` · ${selected.page_count} pág.` : ""}
                      {selected.ocr_engine === "luna" ? " · Hecho por Luna" : selected.ocr_engine ? ` · ${selected.ocr_engine}` : ""}
                    </p>
                  </div>
                  <div className="dc-actions">
                    {fileBadge(selected.detected_mime, selected.filename) === "PDF" && (
                      <>
                        <a
                          className="dc-btn is-primary"
                          href={documentFileUrl(controller.api, selected.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Abrir PDF
                        </a>
                        <button
                          ref={printButton}
                          type="button"
                          className="dc-btn"
                          aria-expanded={printing}
                          onClick={() => {
                            setPrintNotice("");
                            setPrinting(!printing);
                          }}
                        >
                          Imprimir
                        </button>
                      </>
                    )}
                    <a
                      className="dc-btn"
                      href={`${documentFileUrl(controller.api, selected.id)}?download=true`}
                      download
                    >
                      Descargar
                    </a>
                    {extractedText && (
                      <button
                        type="button"
                        className="dc-btn"
                        onClick={() => void handleCopy(extractedText, selected.id)}
                      >
                        {copiedId === selected.id ? "Texto copiado ✓" : "Copiar texto"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="dc-btn is-danger"
                      disabled={busy !== null}
                      onClick={() =>
                        setConfirmRevokeId(
                          confirmRevokeId === selected.id ? null : selected.id,
                        )
                      }
                    >
                      Eliminar
                    </button>
                  </div>
                </div>

                {printing && (
                  <PrintDocument
                    key={selected.id}
                    controller={controller}
                    document={selected}
                    onDone={(message) => {
                      if (chosenId.current !== selected.id) {
                        setNotice(message);
                        return;
                      }
                      setPrinting(false);
                      setPrintNotice(message);
                      // Sólo si el foco se quedaría sin sitio al cerrarse el panel.
                      const at = document.activeElement;
                      if (!at || at === document.body || at.closest(".dc-print")) printButton.current?.focus();
                    }}
                    onLateError={setError}
                  />
                )}
                {printNotice && (
                  <p role="status" className="dc-alert is-ok">
                    {printNotice}
                  </p>
                )}

                {confirmRevokeId === selected.id && (
                  <div className="dc-alert is-error dc-confirm" role="alert">
                    <p>
                      <strong>¿Eliminar «{selected.filename}»?</strong>{" "}
                      Se borran el archivo y su texto, y no se pueden recuperar.
                    </p>
                    <div className="dc-actions">
                      <button
                        type="button"
                        className="dc-btn is-solid-danger"
                        disabled={busy !== null}
                        onClick={() => void handleRevoke(selected)}
                      >
                        {busy === "revoking" ? "Eliminando…" : "Sí, eliminar"}
                      </button>
                      <button
                        type="button"
                        className="dc-btn"
                        onClick={() => setConfirmRevokeId(null)}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}

                {selected.status === "ready" ? (
                  <>
                    <div className="dc-meta-line">
                      <span>Texto extraído</span>
                      <span>
                        {wordCount} palabras · {extractedText.length} caracteres
                      </span>
                    </div>
                    <textarea
                      className="dc-text"
                      readOnly
                      rows={8}
                      aria-label="Texto extraído del documento"
                      value={extractedText}
                    />
                    <div className="dc-derive">
                      <div className="dc-derive-head">
                        <strong>Pídele a Luna material con este texto</strong>
                        <span className="dc-tag">
                          {school.shortName} · {school.grade}
                        </span>
                      </div>
                      <div className="dc-actions">
                        {DOCUMENT_REQUESTS.map(({ label, icon, ask }) => (
                          <button
                            key={label}
                            type="button"
                            className="dc-btn"
                            onClick={() => onAskLuna(documentRequest(selected.filename, extractedText, ask).message)}
                          >
                            <UiIcon name={icon} size={16} />
                            {label}
                          </button>
                        ))}
                      </div>
                      {documentRequest(selected.filename, extractedText, "").trimmed && (
                        <p className="dc-muted">Es un texto largo: Luna trabaja con el principio.</p>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="dc-muted">
                    No se detectó texto extraíble en este archivo ({selected.error_code ?? "sin texto"}).
                    Puedes subir un PDF con texto seleccionable o un archivo DOCX.
                  </p>
                )}
              </>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
