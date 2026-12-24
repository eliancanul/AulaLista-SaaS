/** Impresora Epson (Email Print): ajustes, envío de documentos y cola. */

import { AcentaApi, ApiError } from "./api";

export interface PrintSettings {
  scope_id: string;
  printer_email: string | null;
  default_copies: number;
  default_print_time: string;
  timezone: string;
  smtp_configured: boolean;
  updated_at: string | null;
}

export interface PrintJob {
  id: string;
  scope_id: string;
  annex_id: string | null;
  document_id?: string | null;
  /** "annex": envíos anteriores a que las fichas pasaran a Documentos. */
  job_kind: "annex" | "document" | "test_page";
  annex_revision: number | null;
  annex_title: string;
  printer_email: string;
  copies: number;
  scheduled_for: string;
  status: "pending" | "sending" | "sent" | "failed" | "cancelled";
  attempts: number;
  last_error: string | null;
  idempotency_key: string;
  created_at: string;
  sent_at: string | null;
}

export interface PrintInput {
  mode: "now" | "scheduled";
  copies: number;
  scheduled_for?: string | null;
  printer_email?: string | null;
  idempotency_key?: string;
}

export class PrintClient {
  constructor(private readonly api: AcentaApi) {}

  async getPrintSettings(): Promise<PrintSettings> {
    return (await this.api.scopedJson("print-settings")) as PrintSettings;
  }

  async savePrintSettings(input: {
    printer_email: string | null;
    default_copies: number;
    default_print_time: string;
    timezone: string;
  }): Promise<PrintSettings> {
    return (await this.api.scopedJson(
      "print-settings",
      "PUT",
      input,
    )) as PrintSettings;
  }

  async sendTestPage(printer_email?: string | null): Promise<PrintJob> {
    return (await this.api.scopedJson(
      "print-settings/test-page",
      "POST",
      printer_email ? { printer_email } : {},
      45000,
    )) as PrintJob;
  }

  async printDocument(documentId: string, input: PrintInput): Promise<PrintJob> {
    return (await this.api.scopedJson(
      `documents/${documentId}/print`,
      "POST",
      input,
      45000,
    )) as PrintJob;
  }

  async listPrintJobs(): Promise<PrintJob[]> {
    const res = (await this.api.scopedJson("print-jobs")) as {
      items: PrintJob[];
    };
    return res.items;
  }

  async cancelPrintJob(jobId: string): Promise<PrintJob> {
    return (await this.api.scopedJson(
      `print-jobs/${jobId}/cancel`,
      "POST",
    )) as PrintJob;
  }

  async retryPrintJob(jobId: string): Promise<PrintJob> {
    return (await this.api.scopedJson(
      `print-jobs/${jobId}/retry`,
      "POST",
      undefined,
      45000,
    )) as PrintJob;
  }

  async deletePrintJob(jobId: string): Promise<void> {
    await this.api.scopedJson(`print-jobs/${jobId}`, "DELETE");
  }

  async clearPrintJobs(
    status?: "all" | "failed" | "finished" | "sent" | "cancelled" | "pending",
  ): Promise<{ deleted: number; skipped_sending: number }> {
    const query = status && status !== "all" ? `?status=${encodeURIComponent(status)}` : "";
    return (await this.api.scopedJson(`print-jobs${query}`, "DELETE")) as {
      deleted: number;
      skipped_sending: number;
    };
  }
}

export const PRINT_ERROR_MESSAGES: Record<string, string> = {
  smtp_not_configured:
    "Acenta todavía no puede mandar correos a tu impresora. Mientras tanto, abre el PDF e imprímelo desde ahí.",
  smtp_auth_failed:
    "El correo remitente rechazó el acceso. Revisa el usuario y la contraseña de aplicación SMTP.",
  smtp_send_failed:
    "No se pudo entregar el correo a Epson. Verifica tu conexión y que el correo Epson sea correcto.",
  smtp_timeout:
    "El servidor de correo tardó demasiado en responder. Intenta reenviar en un momento.",
  pdf_exceeds_epson_limit:
    "El PDF con tantas copias supera el límite de 20 MB de Epson. Reduce las copias e intenta de nuevo.",
  too_many_pages:
    "Son demasiadas páginas para un solo envío. Pide menos copias o manda el documento por partes.",
  printer_email_required:
    "Falta guardar el correo @print.epsonconnect.com de tu impresora.",
  annex_not_found: "La hoja de este envío ya no existe.",
  document_not_found: "El documento de este envío ya no existe.",
  document_unreadable:
    "No se pudieron preparar las copias de este PDF: está dañado o tiene contraseña. Ábrelo e imprímelo desde tu computadora.",
  print_job_sending:
    "Este trabajo se está enviando en este momento y no se puede modificar todavía.",
};

export function humanizePrintError(code: string | null | undefined): string {
  if (!code) {
    return "No se pudo completar el envío. Puedes intentar reenviarlo o verificar la configuración de la impresora.";
  }
  const normalized = code.trim();
  if (PRINT_ERROR_MESSAGES[normalized]) {
    return PRINT_ERROR_MESSAGES[normalized];
  }
  for (const [key, message] of Object.entries(PRINT_ERROR_MESSAGES)) {
    if (normalized.startsWith(`${key}:`) || normalized.includes(key)) {
      return message;
    }
  }
  return "No se pudo completar el envío. Puedes intentar reenviarlo o verificar la configuración de la impresora.";
}

export function printErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) {
    return "No se pudo completar la operación. Intenta de nuevo.";
  }
  const map: Record<string, string> = {
    printer_email_required: PRINT_ERROR_MESSAGES.printer_email_required,
    too_many_pages: PRINT_ERROR_MESSAGES.too_many_pages,
    document_not_printable: "Sólo se pueden imprimir archivos PDF.",
    document_revoked: "Este documento ya se eliminó.",
    scheduled_for_required:
      "Elige una fecha y hora para programar la impresión.",
    pdf_exceeds_epson_limit: PRINT_ERROR_MESSAGES.pdf_exceeds_epson_limit,
    smtp_not_configured: PRINT_ERROR_MESSAGES.smtp_not_configured,
    smtp_auth_failed: PRINT_ERROR_MESSAGES.smtp_auth_failed,
    smtp_send_failed: PRINT_ERROR_MESSAGES.smtp_send_failed,
    smtp_timeout: PRINT_ERROR_MESSAGES.smtp_timeout,
    print_job_sending: PRINT_ERROR_MESSAGES.print_job_sending,
    print_limit_reached:
      "Ya usaste las impresiones remotas de este mes en el plan Gratis. No se envió nada a la impresora. Se renuevan el próximo mes; con Pro Docente la impresión es ilimitada.",
  };
  return map[error.code] ?? `Ocurrió un error (${error.code}). Intenta de nuevo.`;
}
