import type { AcentaApi } from "../api";
import type { AgentTurnDocument } from "../agent-chat-controller";
import { documentFileUrl } from "../documents-api";
import { UiIcon } from "../ui";

/** Material terminado de un turno: Luna lo guardó en Documentos como PDF (spec 0021). */
export function TurnDocumentCard({ api, document }: { api: AcentaApi; document: AgentTurnDocument }) {
  const title = document.filename.replace(/\.pdf$/i, "");
  const url = documentFileUrl(api, document.id);
  return (
    <section className={`turn-doc${document.revoked ? " is-revoked" : ""}`} aria-label={`Documento: ${title}`}>
      <span className="turn-doc-icon" aria-hidden="true">
        <UiIcon name="document" size={20} />
      </span>
      <div className="turn-doc-copy">
        <strong>{title}</strong>
        <span>
          {document.revoked
            ? "Lo eliminaste de Documentos"
            : `PDF · ${document.page_count} ${document.page_count === 1 ? "página" : "páginas"} · Guardado en Documentos`}
        </span>
      </div>
      {!document.revoked && (
        <div className="turn-doc-actions">
          <a className="luna-export-btn" href={url} target="_blank" rel="noopener noreferrer">
            Abrir
          </a>
          <a className="luna-export-btn is-quiet" href={`${url}?download=true`} download>
            <UiIcon name="download" size={15} />
            <span>Descargar</span>
          </a>
        </div>
      )}
    </section>
  );
}

/** Respuestas anteriores a la spec 0021: su texto sigue en el chat y se abre como PDF. */
export function TurnPdfLink({ api, channelKey, turnNumber }: { api: AcentaApi; channelKey: string; turnNumber: number }) {
  return (
    <a
      className="luna-export-btn"
      href={`/scopes/${api.session.scopeId}/agent-chat/channels/${encodeURIComponent(channelKey)}/turns/${turnNumber}/pdf`}
      target="_blank"
      rel="noopener noreferrer"
    >
      Abrir PDF
    </a>
  );
}
