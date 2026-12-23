import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AcentaController } from "./controller";
import { ApiError } from "./api";
import type { DidacticToolId } from "./annex-api";
import {
  DocumentsClient,
  documentFileUrl,
  type CitedWebResult,
  type TeacherDocumentItem,
} from "./documents-api";
import { createPortal } from "react-dom";
import { UiIcon } from "./ui";
import { Capsule, useNarrow } from "./documents-ui";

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

const TOOL_OPTIONS: { id: DidacticToolId; label: string }[] = [
  { id: "comprension-lectora", label: "Preguntas de comprensión lectora" },
  { id: "adaptar-material", label: "Adaptar material (lectura fácil)" },
  { id: "diagnostico-breve", label: "Diagnóstico breve" },
  { id: "tarjetas-repaso", label: "Tarjetas de repaso recortables" },
  { id: "quiz-proyectar", label: "Quiz interactivo para proyectar" },
  { id: "sopa-de-letras", label: "Sopa de letras" },
  { id: "rubrica-cotejo", label: "Rúbrica y lista de cotejo" },
  { id: "proyecto-aula", label: "Proyecto de aula" },
];

/**
 * La búsqueda y «Subir» viven en la barra superior de Barro (`topbarSlot`).
 * En celular, o sin hueco (menú original), se dibujan al inicio de la vista.
 */
export function DocumentsView({
  controller,
  topbarSlot,
}: {
  controller: AcentaController;
  topbarSlot?: HTMLElement | null;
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
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Annex derivation options
  const [toolId, setToolId] = useState<DidacticToolId>("comprension-lectora");
  const [customTopic, setCustomTopic] = useState("");

  // Optional cited web search
  const [query, setQuery] = useState("");
  const [citations, setCitations] = useState<CitedWebResult[]>([]);
  const [searchError, setSearchError] = useState("");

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
      setSelected(uploaded);
      setCustomTopic("");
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
    setConfirmRevokeId(null);
    setCustomTopic("");
    if (doc.status === "revoked") {
      setSelected(doc);
      return;
    }
    setBusy("reading");
    setError("");
    try {
      const full = await client.readDocument(doc.id);
      setSelected(full);
    } catch {
      setError("No se pudo leer el contenido extraído del documento.");
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async (doc: TeacherDocumentItem) => {
    setBusy("revoking");
    setError("");
    setNotice("");
    try {
      const purged = await client.revokeDocument(doc.id);
      controller.agentChat.markDocumentRevoked(purged.id);
      setDocs((prev) => prev.map((d) => (d.id === purged.id ? purged : d)));
      if (selected?.id === purged.id) {
        setSelected(purged);
      }
      setConfirmRevokeId(null);
      setNotice(
        `Acceso revocado y archivo binario purgado permanentemente («${purged.filename}»).`,
      );
    } catch {
      setError("No se pudo revocar y purgar el documento.");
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

  const handleGenerateAnnex = async () => {
    if (!selected || selected.status !== "ready") return;
    setBusy("generating");
    setError("");
    setNotice("");
    try {
      await client.generateAnnexFromDocument(selected.id, {
        tool_id: toolId,
        subject: subject.name,
        grade: school.gradeLong,
        topic: customTopic.trim() || undefined,
      });
      setNotice("Ficha editable creada en Anexos a partir de tu documento.");
      controller.navigate("annexes");
    } catch {
      setError("No se pudo generar una ficha desde este documento.");
    } finally {
      setBusy(null);
    }
  };

  const handleSearch = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setBusy("searching");
    setSearchError("");
    try {
      const res = await client.webSearch(query.trim());
      setCitations(res.citations);
      if (res.citations.length === 0) {
        setSearchError("No se encontraron fuentes verificables para esa consulta.");
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "web_search_unavailable") {
        setSearchError(
          "La búsqueda web con citas está desactivada por configuración (AULALISTA_WEB_SEARCH_ENABLED=true).",
        );
      } else {
        setSearchError("No se pudo realizar la búsqueda en este momento.");
      }
    } finally {
      setBusy(null);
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
    ...(revokedCount ? [{ id: "purgados" as const, label: "Purgados", count: revokedCount }] : []),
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
              ? "Validando y extrayendo texto de tu documento…"
              : dragging
                ? "Suelta aquí tu planeación o documento"
                : "Arrastra tu planeación, lecturas o fotos del libro"}
          </b>
          <span>
            El texto se extrae en un proceso aislado y puedes purgarlo cuando quieras.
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
                <span className="dc-tag is-danger">Purgado permanentemente</span>
                <p className="dc-muted">
                  El archivo binario y su texto extraído fueron eliminados de forma
                  irreversible y bloqueados contra restauración.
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
                      {selected.ocr_engine === "luna" ? " · Hecho por Luna" : selected.ocr_engine ? ` · ${selected.ocr_engine}` : ""} · SHA-256{" "}
                      <code>{selected.sha256.slice(0, 12)}…</code>
                    </p>
                  </div>
                  <div className="dc-actions">
                    {fileBadge(selected.detected_mime, selected.filename) === "PDF" && (
                      <a
                        className="dc-btn is-primary"
                        href={documentFileUrl(controller.api, selected.id)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Abrir PDF
                      </a>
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
                      Revocar y purgar
                    </button>
                  </div>
                </div>

                {confirmRevokeId === selected.id && (
                  <div className="dc-alert is-error dc-confirm" role="alert">
                    <p>
                      <strong>¿Purgar permanentemente «{selected.filename}»?</strong>{" "}
                      Se borrará el archivo binario y el texto extraído sin posibilidad de
                      recuperarlo.
                    </p>
                    <div className="dc-actions">
                      <button
                        type="button"
                        className="dc-btn is-solid-danger"
                        disabled={busy !== null}
                        onClick={() => void handleRevoke(selected)}
                      >
                        {busy === "revoking" ? "Purgando…" : "Sí, purgar ahora"}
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
                        <strong>Convertir en material editable</strong>
                        <span className="dc-tag">
                          {school.shortName} · {school.grade} · {subject.name}
                        </span>
                      </div>
                      <div className="dc-fields">
                        <label className="dc-field">
                          <span>Herramienta didáctica</span>
                          <select
                            aria-label="Herramienta destino"
                            value={toolId}
                            onChange={(e) => setToolId(e.target.value as DidacticToolId)}
                          >
                            {TOOL_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="dc-field">
                          <span>Tema o título (opcional)</span>
                          <input
                            type="text"
                            placeholder={selected.filename.replace(/\.[^.]+$/, "")}
                            value={customTopic}
                            onChange={(e) => setCustomTopic(e.target.value)}
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        className="dc-btn is-primary"
                        disabled={busy !== null}
                        onClick={() => void handleGenerateAnnex()}
                      >
                        {busy === "generating"
                          ? "Creando ficha en Anexos…"
                          : "Crear ficha editable en Anexos"}
                      </button>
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

      <article className="dc-card dc-search-card">
        <div>
          <h2>Búsqueda web con citas verificables</h2>
          <p className="dc-muted">
            Devuelve únicamente enlaces HTTPS verificables con fecha de consulta para
            respaldar tus planeaciones.
          </p>
        </div>
        <form className="dc-search-form" onSubmit={(e) => void handleSearch(e)}>
          <input
            type="search"
            aria-label="Consulta de búsqueda con citas"
            placeholder="Ej. Ciclo del agua primaria México SEP"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="submit"
            className="dc-btn"
            disabled={busy !== null || !query.trim()}
          >
            {busy === "searching" ? "Buscando…" : "Buscar citas"}
          </button>
        </form>
        <div className="dc-chips" aria-label="Ejemplos rápidos de búsqueda">
          {[
            "Ciclo del agua primaria SEP",
            "Fracciones equivalentes 4° primaria NEM",
            "Revolución Mexicana lectura primaria",
          ].map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="dc-chip"
              onClick={() => setQuery(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
        {searchError && <p className="dc-muted">{searchError}</p>}
        {citations.length > 0 && (
          <ul className="dc-citations">
            {citations.map((c, idx) => {
              const citeKey = `cite-${idx}`;
              const formattedCitation = `${c.title} (${c.domain}) — ${c.url}`;
              return (
                <li key={idx} className="dc-citation">
                  <div>
                    <div className="dc-citation-title">
                      <a href={c.url} target="_blank" rel="noreferrer">
                        <strong>{c.title}</strong>
                      </a>
                      <span className="dc-tag">{c.domain}</span>
                    </div>
                    <p className="dc-muted">{c.snippet}</p>
                  </div>
                  <button
                    type="button"
                    className="dc-btn"
                    onClick={() => void handleCopy(formattedCitation, citeKey)}
                  >
                    {copiedId === citeKey ? "Copiada ✓" : "Copiar cita"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </article>
    </section>
  );
}
