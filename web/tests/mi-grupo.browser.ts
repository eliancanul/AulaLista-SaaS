import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";
import { openSection } from "./barro-nav";

async function mountApp(page: Page) {
  const identity = {
    principal_id: session.actorId,
    scope_id: session.scopeId,
    recovery_context_id: crypto.randomUUID(),
    csrf_token: "synthetic-grupo-csrf",
  };
  const server = new GuidedServer();
  await page.route("**/auth/session", (route) => route.fulfill({ json: identity }));
  const groupApiCalls: string[] = [];
  await page.route("**/scopes/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.includes("/groups/")) {
      groupApiCalls.push(`${req.method()} ${url.pathname}`);
    }
    const res = await server.transport(url.pathname + url.search, {
      method: req.method(),
      headers: req.headers(),
      body: req.postData(),
    });
    await route.fulfill({
      status: res.status,
      headers: Object.fromEntries(res.headers),
      body: await res.text(),
    });
  });
  await page.goto("/");
  await expect(page.locator(".barro-topbar")).toBeVisible();
  await expect(page.getByText("Datos de ejemplo · no se guardan")).toBeVisible();
  return groupApiCalls;
}

test("Bloque 2 (#158 y #159): Bitácora, Alumnos, Evaluar, Entrega del mes y Ciclo escolar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const groupApiCalls = await mountApp(page);

  // 1. Bitácora: 3-state attendance, Anexos, Participación hiding absents, Conducta
  await openSection(page, "Bitácora");
  await expect(page.getByRole("region", { name: "Bitácora" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Asistencia", level: 1 })).toBeVisible();

  const mateoGroup = page.getByRole("group", { name: "Asistencia de Acosta Ruiz, Mateo" });
  await mateoGroup.getByRole("button", { name: "Faltó", exact: true }).click();
  await expect(mateoGroup.getByRole("button", { name: "Faltó", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // Switch to Participación: absent student is hidden
  const bitTabs = page.getByRole("group", { name: "Secciones de la bitácora" });
  await bitTabs.getByRole("button", { name: "Participación", exact: true }).click();
  await expect(page.getByText("Acosta Ruiz, Mateo")).toHaveCount(0);

  // Switch back to Asistencia, mark Retardo -> appears in Participación
  await bitTabs.getByRole("button", { name: "Asistencia", exact: true }).click();
  await mateoGroup.getByRole("button", { name: "Retardo", exact: true }).click();
  await bitTabs.getByRole("button", { name: "Participación", exact: true }).click();
  await expect(page.getByText("Acosta Ruiz, Mateo")).toBeVisible();

  // Anexos Día + Mes (antes «Resumen»; la vista Semana es la de entrada)
  await bitTabs.getByRole("button", { name: /^Anexos/ }).click();
  await expect(page.getByRole("heading", { name: /Anexos/i, level: 1 })).toBeAttached();
  await page.getByRole("button", { name: "Día", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Anexos/i, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Mes", exact: true }).click();
  await expect(page.getByRole("table")).toBeVisible();

  // Conducta (solo «a mejorar»)
  await bitTabs.getByRole("button", { name: /^Conducta/ }).click();
  await expect(page.getByText(/a mejorar/i).first()).toBeVisible();

  // 2. Alumnos + Ficha de zona
  await openSection(page, "Alumnos");
  await expect(page.getByRole("region", { name: "Alumnos" })).toBeVisible();
  await page.getByRole("button", { name: /Editar ficha de Acosta Ruiz, Mateo/i }).click();
  const fichaDialog = page.getByRole("dialog");
  await expect(fichaDialog).toBeVisible();
  await fichaDialog.locator("input[placeholder*='apoyo']").fill("USAER · Apoyo en lectura");
  await fichaDialog.getByRole("button", { name: /Guardar/i }).click();
  await expect(fichaDialog).toBeHidden();

  // 3. Evaluar: 4-level rubric + keyboard 1-4 + explicit non-conversion note
  await openSection(page, "Evaluar");
  await expect(page.getByRole("region", { name: "Evaluar" })).toBeVisible();
  await expect(page.getByText(/no se convierten automáticamente a calificación 5–10/i)).toBeVisible();
  await page.getByRole("button", { name: /Calificar/i }).first().click();
  await expect(page.getByText(/teclas 1–4/i).first()).toBeVisible();
  await page.keyboard.press("4");
  await expect(page.getByText(/Guardado/i).first()).toBeVisible();

  // 4. Entrega del mes: Letter document without any Acenta/AulaLista branding
  await openSection(page, "Entrega del mes");
  await expect(page.getByRole("region", { name: "Entrega del mes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Entrega de/i, level: 1 })).toBeVisible();
  const deliveryText = await page.locator(".en-preview").textContent();
  expect(deliveryText).toContain("Primaria Ejemplo");
  expect(deliveryText).toContain("Lista de asistencia");
  expect(deliveryText).not.toMatch(/acenta|aulalista/i);

  // 5. Ciclo escolar via account menu: toggle non-class day & verify preserved flagged records
  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  await page.getByRole("menuitem", { name: "Ciclo escolar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Ciclo escolar" })).toBeVisible();
  await expect(page.getByLabel("Inicio del 1.er trimestre")).toBeVisible();
  await expect(page.getByLabel("Inicio del 2.º trimestre")).toBeVisible();
  await expect(page.getByLabel("Inicio del 3.er trimestre")).toBeVisible();

  // Toggle a class day with records (Jueves 3 de diciembre) -> marks as CTE and flags preserved records without deleting them
  await page.getByRole("button", { name: /Jueves 3 de diciembre/i }).click();
  await expect(page.getByRole("heading", { name: "Registros conservados en días sin clase" })).toBeVisible();

  // Desktop zero horizontal overflow
  const desktopOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(desktopOverflow).toBe(false);

  // Mobile 390×844 zero horizontal overflow across views
  await page.setViewportSize({ width: 390, height: 844 });
  for (const label of ["Bitácora", "Alumnos", "Evaluar", "Entrega del mes"] as const) {
    await openSection(page, label);
    await expect(page.getByRole("region", { name: label })).toBeVisible();
    const mobileMetrics = await page.evaluate(() => {
      const sw = document.documentElement.scrollWidth;
      const iw = window.innerWidth;
      const culprits = Array.from(document.querySelectorAll<HTMLElement>("*"))
        .filter((el) => el.getBoundingClientRect().right > iw + 1)
        .slice(0, 5)
        .map((el) => `${el.tagName.toLowerCase()}.${el.className}(r=${Math.round(el.getBoundingClientRect().right)})`);
      return { overflow: sw > iw, sw, iw, culprits };
    });
    expect(mobileMetrics.overflow, `${label}: ${JSON.stringify(mobileMetrics)}`).toBe(false);
  }
  // En el build de demostración (VITE_ACENTA_DEMO=true) nunca se llama a la API de /groups/{id}
  expect(groupApiCalls.filter((c) => /\/groups\/[^/]+(\/operations|$)/.test(c))).toEqual([]);
});

test("Alumnos: pegar la lista agrega a todos de una vez y en orden", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountApp(page);
  await openSection(page, "Alumnos");
  const rows = page.locator(".gp-student-row");
  const before = await rows.count();
  await page.getByRole("button", { name: "+ Agregar alumnos" }).click();
  const dialog = page.getByRole("dialog", { name: "Agregar alumnos" });
  await dialog.getByRole("button", { name: "Pegar la lista" }).click();
  await dialog.getByRole("button", { name: "Agregar", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Pega un nombre por renglón.");
  await dialog.getByRole("textbox", { name: /Un nombre por renglón/ }).fill("Nombre\n1. Pech Uc Lucía\n2. Tun May Joel\n3. Zapata Ku Inés");
  await dialog.getByRole("button", { name: "Agregar 3" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows).toHaveCount(before + 3);
  await expect(rows.nth(before)).toContainText("Pech Uc Lucía");
  await expect(rows.nth(before + 2)).toContainText("Zapata Ku Inés");
});

test("Alumnos: la lista pegada se revisa antes de agregar y no se pierde al soltar el ratón fuera", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mountApp(page);
  await openSection(page, "Alumnos");
  await page.getByRole("button", { name: "+ Agregar alumnos" }).click();
  const dialog = page.getByRole("dialog", { name: "Agregar alumnos" });
  await dialog.getByRole("button", { name: "Pegar la lista" }).click();
  const box = dialog.getByRole("textbox", { name: /Un nombre por renglón/ });
  await box.fill("Pech\tUc\tLucía\nTun\tMay\tJoel\nTun\tMay\tJoel");
  await dialog.getByRole("checkbox", { name: /columnas separadas/ }).check();
  await expect(dialog.getByRole("list", { name: "Nombres que se van a agregar" }).getByRole("listitem")).toHaveText(["Pech Uc Lucía", "Tun May Joel", "Tun May Joel"]);
  await expect(dialog.getByRole("status")).toContainText("Repetidos: Tun May Joel");

  const inside = (await box.boundingBox())!;
  await page.mouse.move(inside.x + 40, inside.y + 20);
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(box).toHaveValue(/Lucía/);

  await box.fill(Array.from({ length: 61 }, (_, i) => `Pech Uc Alumno ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${"xyz"[Math.floor(i / 26)]}`).join("\n"));
  await expect(dialog.getByRole("status")).toContainText(/Sobran \d+: un grupo tiene hasta 60/);
  await dialog.getByRole("button", { name: /^Agregar \d+$/ }).click();
  await expect(dialog.getByRole("alert")).toContainText("un grupo tiene hasta 60 alumnos", { ignoreCase: true });
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
});
