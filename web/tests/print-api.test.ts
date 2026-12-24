import { expect, it } from "vitest";
import { AcentaApi, ApiError } from "../src/acenta/api";
import {
  PrintClient,
  printErrorMessage,
  humanizePrintError,
} from "../src/acenta/print-api";
import { json, session } from "./acenta-fixtures";

it("PrintClient imprime un documento y maneja la cola", async () => {
  const calls: { url: string; method: string; body?: string }[] = [];
  const documentId = "11111111-1111-4111-8111-111111111111";
  const api = new AcentaApi(session, async (url, init) => {
    const path = String(url);
    const method = init?.method ?? "GET";
    calls.push({ url: path, method, body: init?.body ? String(init.body) : undefined });
    if (path.endsWith("/print")) {
      return json(
        {
          id: "22222222-2222-4222-8222-222222222222",
          scope_id: session.scopeId,
          annex_id: null,
          document_id: documentId,
          job_kind: "document",
          annex_revision: null,
          annex_title: "Fracciones",
          printer_email: "l3250@print.epsonconnect.com",
          copies: 25,
          scheduled_for: "2026-11-20T12:00:00+00:00",
          status: "sent",
          attempts: 1,
          last_error: null,
          idempotency_key: "key-1",
          created_at: "2026-11-20T12:00:00+00:00",
          sent_at: "2026-11-20T12:00:01+00:00",
        },
        201,
      );
    }
    if (path.endsWith("/print-jobs?status=failed") && method === "DELETE") {
      return json({ deleted: 2, skipped_sending: 0 });
    }
    if (path.endsWith("/print-jobs") && method === "DELETE") {
      return json({ deleted: 3, skipped_sending: 0 });
    }
    if (path.includes("/print-jobs/") && method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    return json({ items: [] });
  });

  const client = new PrintClient(api);
  const job = await client.printDocument(documentId, {
    mode: "now",
    copies: 25,
    idempotency_key: "key-1",
  });
  expect(job.status).toBe("sent");

  await client.deletePrintJob(job.id);
  const clearedFailed = await client.clearPrintJobs("failed");
  expect(clearedFailed).toEqual({ deleted: 2, skipped_sending: 0 });
  const clearedAll = await client.clearPrintJobs("all");
  expect(clearedAll).toEqual({ deleted: 3, skipped_sending: 0 });

  expect(calls.map((c) => `${c.method} ${c.url.split("/").slice(-2).join("/")}`)).toEqual([
    `POST ${documentId}/print`,
    `DELETE print-jobs/${job.id}`,
    `DELETE ${session.scopeId}/print-jobs?status=failed`,
    `DELETE ${session.scopeId}/print-jobs`,
  ]);
});

it("humanizePrintError maps all backend print error codes and unknown fallbacks to Spanish", () => {
  expect(humanizePrintError("smtp_not_configured")).toContain("abre el PDF");
  expect(humanizePrintError("smtp_auth_failed")).toContain("contraseña de aplicación");
  expect(humanizePrintError("smtp_send_failed")).toContain("Epson");
  expect(humanizePrintError("smtp_send_failed: connection reset")).toContain("Epson");
  expect(humanizePrintError("smtp_timeout")).toContain("tardó demasiado");
  expect(humanizePrintError("pdf_exceeds_epson_limit")).toContain("20 MB");
  expect(humanizePrintError("printer_email_required")).toContain("@print.epsonconnect.com");
  expect(humanizePrintError("document_not_found")).toContain("no existe");
  expect(humanizePrintError("document_unreadable")).toContain("contraseña");
  expect(humanizePrintError("print_job_sending")).toContain("enviando");
  expect(humanizePrintError(null)).toContain("No se pudo completar el envío");
  expect(humanizePrintError("unexpected_code")).toContain("No se pudo completar el envío");
});

it("a print refused by the plan cap tells the teacher why, without an internal code or a retry prompt", () => {
  const text = printErrorMessage(new ApiError(402, "print_limit_reached"));
  expect(text).toContain("plan Gratis");
  expect(text).toContain("No se envió nada");
  expect(text).not.toContain("print_limit_reached");
  expect(text).not.toContain("Intenta de nuevo");
});
