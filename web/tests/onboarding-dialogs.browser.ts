import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";

async function mountApp(page: Page) {
  const identity = {
    principal_id: session.actorId,
    scope_id: session.scopeId,
    recovery_context_id: crypto.randomUUID(),
    csrf_token: "synthetic-onboarding-csrf",
  };
  const server = new GuidedServer();
  await page.route("**/auth/session", (route) => route.fulfill({ json: identity }));
  const createdSchools = new Map<string, { id: string; name: string; shift: string; color: string }>();
  const createdGroups = new Map<
    string,
    { id: string; school_id: string; grade: string; name: string; subjects: { id: string; name: string; active_topic: string }[] }
  >();
  await page.route("**/scopes/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const rawBody = req.postData();
    const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : undefined;
    if (method === "POST" && url.pathname.endsWith("/schools")) {
      const id = req.headers()["idempotency-key"] ?? crypto.randomUUID();
      const doc = { id, name: String(parsed?.name ?? ""), shift: String(parsed?.shift ?? "Matutino"), color: "#964e3b", revision: 1 };
      createdSchools.set(id, doc);
      await route.fulfill({ status: 201, json: doc });
      return;
    }
    if (method === "POST" && url.pathname.endsWith("/groups")) {
      const id = req.headers()["idempotency-key"] ?? crypto.randomUUID();
      const subjects = ((parsed?.subjects as string[] | undefined) ?? []).map((n, i) => ({
        id: crypto.randomUUID(),
        name: n,
        active_topic: "",
        position: i,
        revision: 1,
      }));
      const doc = {
        id,
        school_id: String(parsed?.school_id ?? ""),
        grade: String(parsed?.grade ?? ""),
        name: String(parsed?.name ?? ""),
        revision: 1,
        subjects,
      };
      createdGroups.set(id, doc);
      await route.fulfill({ status: 201, json: doc });
      return;
    }
    if (method === "DELETE" && /\/groups\/[^/]+$/.test(url.pathname)) {
      const id = url.pathname.split("/").pop()!;
      const grp = createdGroups.get(id);
      if (grp && parsed?.confirm !== grp.grade) {
        await route.fulfill({ status: 422, json: { detail: "confirmation_required" } });
        return;
      }
      createdGroups.delete(id);
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    if (method === "DELETE" && /\/schools\/[^/]+$/.test(url.pathname)) {
      const id = url.pathname.split("/").pop()!;
      createdSchools.delete(id);
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    const res = await server.transport(url.pathname + url.search, {
      method,
      headers: req.headers(),
      body: rawBody,
    });
    await route.fulfill({
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: await res.text(),
    });
  });
  await page.goto("/");
  await expect(page.locator(".barro-topbar")).toBeVisible();
}

test("Spec 0018·12 (#189): Escuelas y grupos, confirmación exacta al eliminar y bloqueo al archivar antes del fin", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mountApp(page);

  // 1. Abrir «Escuelas y grupos» desde el menú de cuenta y dar de alta escuela + grupo con ciclo
  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  await page.getByRole("menuitem", { name: /^Escuelas y grupos/ }).click();
  const dialog = page.getByRole("dialog", { name: "Escuelas y grupos" });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Nombre de la escuela").fill("Primaria Reforma");
  await dialog.getByLabel("Grado y grupo").fill("3.º C");
  await dialog.getByLabel("Inicio del ciclo escolar").fill("2026-08-31");
  await dialog.getByLabel("Fin del ciclo escolar").fill("2027-07-16");
  await dialog.getByRole("button", { name: "Crear escuela y grupo" }).click();
  await expect(dialog).toHaveCount(0);

  // 2. Reabrir «Escuelas y grupos» y probar confirmación exacta al eliminar grupo
  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  await page.getByRole("menuitem", { name: /^Escuelas y grupos/ }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Eliminar grupo" }).last().click();

  const confirmGroup = page.getByRole("dialog", { name: "Eliminar grupo" });
  await expect(confirmGroup).toBeVisible();
  await expect(confirmGroup.getByText("Esta acción es inmediata y no se puede deshacer.")).toBeVisible();
  const submitDeleteGroup = confirmGroup.getByRole("button", { name: "Eliminar grupo" });
  await expect(submitDeleteGroup).toBeDisabled();
  await confirmGroup.locator("input").fill("3.º X");
  await expect(submitDeleteGroup).toBeDisabled();
  await confirmGroup.locator("input").fill("3.º C");
  await expect(submitDeleteGroup).toBeEnabled();
  await submitDeleteGroup.click();
  await expect(confirmGroup).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cerrar" }).click();

  // 3. Eliminar alumno en Alumnos con confirmación exacta
  const nav = page.getByRole("navigation", { name: "Secciones" });
  await nav.getByRole("button", { name: "Alumnos", exact: true }).click();
  await expect(page.getByRole("region", { name: "Alumnos" })).toBeVisible();
  await page.getByRole("button", { name: "Eliminar a Acosta Ruiz, Mateo" }).click();
  const confirmStudent = page.getByRole("dialog", { name: "Eliminar alumno" });
  await expect(confirmStudent).toBeVisible();
  const submitDeleteStudent = confirmStudent.getByRole("button", { name: "Eliminar alumno" });
  await expect(submitDeleteStudent).toBeDisabled();
  await confirmStudent.locator("input").fill("Acosta Ruiz, Mateo");
  await expect(submitDeleteStudent).toBeEnabled();
  await submitDeleteStudent.click();
  await expect(confirmStudent).toHaveCount(0);
  await expect(page.getByText("Acosta Ruiz, Mateo")).toHaveCount(0);

  // 4. Archivar ciclo escolar: bloqueado antes del fin del ciclo, habilitado con confirmación tras el fin
  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  await page.getByRole("menuitem", { name: "Ciclo escolar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Ciclo escolar" })).toBeVisible();

  // Hoy en demo es 2026-12-03, fin del ciclo es 2027-07-16 -> bloqueado
  await page.getByRole("button", { name: "Archivar ciclo" }).click();
  const archiveDialog = page.getByRole("dialog", { name: "Archivar ciclo" });
  await expect(archiveDialog).toContainText("Sólo puedes archivar el ciclo cuando ya pasó su fecha de fin");
  await expect(archiveDialog.getByRole("button", { name: "Archivar ciclo" })).toBeDisabled();
  await archiveDialog.getByRole("button", { name: "Entendido" }).click();

  // Ajustar fin del ciclo a una fecha anterior a hoy (2026-12-01) -> habilita confirmación irreversible
  await page.getByLabel(/Fin del ciclo/).fill("2026-12-01");
  await page.getByRole("button", { name: "Archivar ciclo" }).click();
  await expect(archiveDialog.getByText("Esta acción es irreversible y no admite Deshacer.")).toBeVisible();
  const confirmArchiveBtn = archiveDialog.getByRole("button", { name: "Archivar ciclo" });
  await expect(confirmArchiveBtn).toBeDisabled();
  await archiveDialog.getByRole("checkbox").check();
  await expect(confirmArchiveBtn).toBeEnabled();
  await confirmArchiveBtn.click();
  await expect(page.getByText("Archivado", { exact: true })).toBeVisible();
});
