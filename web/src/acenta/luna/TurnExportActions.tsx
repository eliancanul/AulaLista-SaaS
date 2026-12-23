import { useMemo, useState } from "react";
import type { AcentaApi } from "../api";
import { ApiError } from "../api";
import { DocumentsClient } from "../documents-api";
import { UiIcon } from "../ui";

function pdfFilename(text: string): string {
  const heading = /^#{1,6}\s+(.+)$/m.exec(text)?.[1] ?? "Material de Luna";
  const plain = heading
    .replace(/[*_`#]/g, "")
    // Documentos conserva letras con acento; lo demás se vuelve espacio.
    .replace(/[^A-Za-z0-9áéíóúÁÉÍÓÚñÑüÜ]+/g, " ")
    .trim()
    .slice(0, 60);
  return `${plain || "Material de Luna"}.pdf`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("read_error"));
    reader.readAsDataURL(blob);
  });
}

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; name: string } | { kind: "error"; message: string };

/** «Abrir PDF» y «Guardar en Documentos» bajo una respuesta confirmada de Luna. */
export function TurnExportActions({
  api,
  channelKey,
  turnNumber,
  text,
  onOpenDocuments,
}: {
  api: AcentaApi;
  channelKey: string;
  turnNumber: number;
  text: string;
  onOpenDocuments?: () => void;
}) {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const documents = useMemo(() => new DocumentsClient(api), [api]);
  const pdfUrl = `/scopes/${api.session.scopeId}/agent-chat/channels/${encodeURIComponent(channelKey)}/turns/${turnNumber}/pdf`;

  const save = async () => {
    setState({ kind: "saving" });
    try {
      const response = await fetch(pdfUrl, { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new ApiError(response.status, "pdf_unavailable");
      const b64 = await blobToBase64(await response.blob());
      const name = pdfFilename(text);
      await documents.uploadDocument(name, b64);
      setState({ kind: "saved", name });
    } catch {
      setState({ kind: "error", message: "No se pudo guardar. Intenta de nuevo." });
    }
  };

  return (
    <div className="luna-export-actions">
      <a className="luna-export-btn" href={pdfUrl} target="_blank" rel="noopener noreferrer">
        <UiIcon name="download" size={15} />
        <span>Descargar PDF</span>
      </a>
      <button
        type="button"
        className="luna-export-btn"
        onClick={() => void save()}
        disabled={state.kind === "saving" || state.kind === "saved"}
      >
        <UiIcon name={state.kind === "saved" ? "check" : "folder"} size={15} />
        <span>
          {state.kind === "saving" ? "Guardando…" : state.kind === "saved" ? "Guardado en Documentos" : "Guardar en Documentos"}
        </span>
      </button>
      {state.kind === "saved" && onOpenDocuments && (
        <button type="button" className="luna-export-link" onClick={onOpenDocuments}>
          Ver en Documentos
        </button>
      )}
      <span role="status" className="luna-export-status">
        {state.kind === "error" ? state.message : state.kind === "saved" ? `«${state.name}» quedó en Documentos.` : ""}
      </span>
    </div>
  );
}
