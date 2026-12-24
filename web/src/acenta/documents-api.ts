/** Typed client for secure real documents, OCR extraction and revocation/purge. */

import type { AcentaApi } from "./api";

export interface TeacherDocumentItem {
  id: string;
  scope_id: string;
  filename: string;
  detected_mime: string;
  size_bytes: number;
  sha256: string;
  status: "pending" | "ready" | "failed" | "revoked";
  page_count: number;
  ocr_engine: string;
  error_code: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
  text_preview?: string;
  extracted_text?: string | null;
}

/** Archivo original; el navegador lo pide con la cookie de sesión. */
export function documentFileUrl(api: AcentaApi, docId: string): string {
  return `/scopes/${api.session.scopeId}/documents/${docId}/file`;
}

export class DocumentsClient {
  constructor(private readonly api: AcentaApi) {}

  async listDocuments(): Promise<TeacherDocumentItem[]> {
    const res = (await this.api.scopedJson("documents")) as {
      items: TeacherDocumentItem[];
    };
    return res.items;
  }

  async readDocument(docId: string): Promise<TeacherDocumentItem> {
    return (await this.api.scopedJson(
      `documents/${docId}`,
    )) as TeacherDocumentItem;
  }

  async uploadDocument(
    filename: string,
    contentBase64: string,
  ): Promise<TeacherDocumentItem> {
    return (await this.api.scopedJson(
      "documents",
      "POST",
      { filename, content_base64: contentBase64 },
      45000,
    )) as TeacherDocumentItem;
  }

  async revokeDocument(docId: string): Promise<TeacherDocumentItem> {
    return (await this.api.scopedJson(
      `documents/${docId}/revoke`,
      "POST",
    )) as TeacherDocumentItem;
  }
}
