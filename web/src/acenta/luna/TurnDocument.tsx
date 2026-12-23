import type { AcentaApi } from "../api";
import type { AgentTurnDocument } from "../agent-chat-controller";
import { documentFileUrl } from "../documents-api";
import { UiIcon } from "../ui";

export type OpenPdf = (pdf: { id: string; title: string; url: string; downloadUrl?: string }) => void;

/** Material terminado de un turno: Luna lo guardó en Documentos como PDF (spec 0021). */
export function TurnDocumentCard({
  api,
  document,
  onOpen,
}: {
  api: AcentaApi;
  document: AgentTurnDocument;
  onOpen: OpenPdf;
}) {
  const title = document.filename.replace(/\.pdf$/i, "");
  const url = documentFileUrl(api, document.id);
  return (
    <section className={`turn-doc${document.revoked ? " is-revoked" : ""}`} aria-label={`Documento: ${title}`}>
      <span className="turn-doc-icon" aria-hidden="true">
        PDF
      </span>
      <div className="turn-doc-copy">
        <strong>{title}</strong>
        <span>
          {document.revoked
            ? "Lo eliminaste de Documentos"
            : `${document.page_count} ${document.page_count === 1 ? "página" : "páginas"}`}
        </span>
        {!document.revoked && (
          <span className="turn-doc-saved">
            <UiIcon name="check" size={14} /> Guardado en Documentos
          </span>
        )}
      </div>
      {!document.revoked && (
        <div className="turn-doc-actions">
          <button
            type="button"
            className="luna-export-btn is-primary"
            onClick={() => onOpen({ id: document.id, title, url, downloadUrl: `${url}?download=true` })}
          >
            Abrir
          </button>
          <a className="luna-export-btn is-quiet" href={`${url}?download=true`} download>
            <UiIcon name="download" size={15} />
            <span>Descargar</span>
          </a>
        </div>
      )}
    </section>
  );
}

/** Las tarjetas de un turno: el material y, si las hay, las hojas y sus respuestas. */
export function TurnDocumentCards({
  api,
  documents,
  onOpen,
}: {
  api: AcentaApi;
  documents: AgentTurnDocument[];
  onOpen: OpenPdf;
}) {
  return documents.map((document) => (
    <TurnDocumentCard key={document.id} api={api} document={document} onOpen={onOpen} />
  ));
}

/** Respuestas anteriores a la spec 0021: su texto sigue en el chat y se abre como PDF. */
export function TurnPdfLink({
  api,
  channelKey,
  turnNumber,
  onOpen,
}: {
  api: AcentaApi;
  channelKey: string;
  turnNumber: number;
  onOpen: OpenPdf;
}) {
  const url = `/scopes/${api.session.scopeId}/agent-chat/channels/${encodeURIComponent(channelKey)}/turns/${turnNumber}/pdf`;
  return (
    <button
      type="button"
      className="luna-export-btn"
      onClick={() => onOpen({ id: `${channelKey}:${turnNumber}`, title: `Respuesta ${turnNumber}`, url })}
    >
      Abrir PDF
    </button>
  );
}
