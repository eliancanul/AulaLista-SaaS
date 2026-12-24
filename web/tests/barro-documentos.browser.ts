import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";
import { openSection } from "./barro-nav";

async function mountLuna(page: Page) {
  const identity = {
    principal_id: session.actorId,
    scope_id: session.scopeId,
    recovery_context_id: crypto.randomUUID(),
    csrf_token: "synthetic-luna-csrf",
  };
  const server = new GuidedServer();
  await page.route("**/auth/session", (route) => route.fulfill({ json: identity }));
  await page.route("**/scopes/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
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
  await expect(page.locator("#chat-message")).toBeVisible();
}

async function setTheme(page: Page, theme: "dark" | "light") {
  await page.evaluate((t) => {
    const root = document.documentElement;
    root.dataset.theme = t;
    root.classList.toggle("dark", t === "dark");
    root.classList.toggle("light", t === "light");
    root.style.colorScheme = t;
  }, theme);
  // Color transitions would otherwise be captured halfway through.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}



const DOCS = [
  ["Planeación de diciembre.pdf", 182_400, 6],
  ["Cronograma de diciembre.pdf", 96_200, 2],
  ["Instrumentos de evaluación.pdf", 144_800, 8],
  ["Cuadernillo de anexos · parte 1.pdf", 1_240_000, 32],
  ["Lectura del ciclo del agua.docx", 58_100, 3],
].map(([filename, size, pages], i) => ({
  id: `00000000-0000-4000-8000-00000000000${i + 1}`,
  scope_id: session.scopeId,
  filename,
  detected_mime: String(filename).endsWith(".docx")
    ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    : "application/pdf",
  size_bytes: size,
  sha256: "ab12cd34ef56".repeat(5) + "abcd",
  status: "ready",
  page_count: pages,
  ocr_engine: "pdf-text",
  error_code: null,
  revoked_at: null,
  created_at: "2026-12-04T10:00:00Z",
  updated_at: "2026-12-04T10:00:00Z",
  text_preview: "Texto sintético",
  extracted_text: "Texto sintético extraído del documento para pruebas de pantalla.",
}));

async function mockDocuments(page: Page) {
  await page.route(/\/documents(\/[^/]+)?$/, async (route) => {
    const req = route.request();
    if (req.method() !== "GET") return route.fallback();
    const id = new URL(req.url()).pathname.split("/").pop()!;
    const one = DOCS.find((d) => d.id === id);
    await route.fulfill({ json: one ?? { items: DOCS } });
  });
}

const viewports = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;

for (const vp of viewports) {
  for (const theme of ["dark", "light"] as const) {
    test(`Barro Documentos y Planeación ${vp.width}x${vp.height} ${theme}`, async ({ page }, testInfo) => {
      // Se carga ya al ancho final: la vista es de escritorio o de celular desde el inicio.
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await mountLuna(page);
      await mockDocuments(page);
      await setTheme(page, theme);
      await page.evaluate(() => document.fonts.ready);
      const mobile = vp.width < 800;

      const noOverflow = async () => {
        const { sw, cw } = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth,
        }));
        expect(sw).toBeLessThanOrEqual(cw);
      };
      const shot = async (name: string) => {
        await page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur();
          window.scrollTo(0, 0);
        });
        await page.screenshot({ path: testInfo.outputPath(`${name}-${vp.width}-${theme}.png`) });
      };

      await openSection(page, "Documentos");

      // ---------------------------------------------------------------- Documentos
      await expect(page.getByRole("heading", { name: "Documentos", level: 1 })).toBeVisible();
      const rows = page.locator(".dc-row");
      await expect(rows).toHaveCount(DOCS.length);
      await expect(page.getByText("Planeaciones y documentos")).toHaveCount(0);
      await noOverflow();
      await shot("documentos");

      // Interacción: el filtro de la barra reduce la lista y «Subir» abre el selector de archivos.
      const filter = page.getByRole("searchbox", { name: "Buscar en tus documentos" });
      await filter.fill("cronograma");
      await expect(rows).toHaveCount(1);
      await filter.fill("");
      await expect(rows).toHaveCount(DOCS.length);
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Subir", exact: true }).click();
      await chooser;

      // Interacción: elegir un documento abre su detalle con lo que Luna puede hacer con él.
      await rows.first().click();
      await expect(page.getByRole("article", { name: "Documento seleccionado" })).toContainText("Pídele a Luna material con este texto");
      await expect(page.getByRole("button", { name: "Hoja de ejercicios" })).toBeVisible();
      await noOverflow();

      // ---------------------------------------------------------------- Planeación
      const switcher = page.getByRole("group", { name: "Secciones de documentos" });
      await expect(switcher.getByRole("button")).toHaveText(["Documentos", "Planeación"]);
      await switcher.getByRole("button", { name: "Planeación", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Planeación de clase", level: 1 })).toBeVisible();
      await noOverflow();
      await shot("planeacion");

      await expect(page.getByRole("navigation", { name: "Secciones" })).toBeAttached();

      // Interacción: el formulario sigue conectado y la vista previa lo refleja.
      const topic = page.locator("#guided-topic");
      await topic.fill("¿Cómo mover objetos a lugares altos?");
      await expect(topic).toHaveValue("¿Cómo mover objetos a lugares altos?");
      if (!mobile) await expect(page.locator(".dc-sheet-title")).toHaveText("¿Cómo mover objetos a lugares altos?");
      // La modalidad «Programa analítico» sigue disponible desde la barra.
      await page.getByRole("group", { name: "Modalidad de Planeación" }).getByRole("button", { name: "Programa analítico" }).click();
      await expect(page.getByRole("heading", { name: "Programa analítico", level: 1 })).toBeVisible();
      await noOverflow();
    });
  }
}

test("Imprimir: copias guardadas, sin repetir un envío dudoso, y programado para mañana", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountLuna(page);
  await mockDocuments(page);
  const settings = { scope_id: session.scopeId, printer_email: null as string | null, default_copies: 28, default_print_time: "06:30", timezone: "America/Mexico_City", smtp_configured: true, updated_at: null };
  await page.route("**/print-settings", (route) => route.fulfill({ json: settings }));
  const sent: { mode: string; copies: number; scheduled_for: string | null; idempotency_key: string }[] = [];
  await page.route(/\/documents\/[^/]+\/print$/, async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    if (sent.length === 1) return route.abort();
    if (sent.length === 3) await new Promise((done) => setTimeout(done, 600));
    await route.fulfill({ status: 201, json: { annex_title: "Planeación de diciembre", copies: body.copies, scheduled_for: body.scheduled_for, status: body.mode === "now" ? "sent" : "pending", last_error: null, sent_at: body.mode === "now" ? new Date().toISOString() : null } });
  });
  await openSection(page, "Documentos");
  await page.locator(".dc-row").first().click();
  const open = page.getByRole("button", { name: "Imprimir", exact: true });
  const panel = page.getByRole("group", { name: "Imprimir" });

  await open.click();
  await expect(panel.getByRole("button", { name: "Configurar impresora" })).toBeVisible();
  await open.click();
  await expect(panel).toHaveCount(0);

  settings.printer_email = "maestra@print.epsonconnect.com";
  await open.click();
  await expect(panel.getByLabel("Copias", { exact: true })).toHaveValue("28");
  await panel.getByRole("button", { name: "Menos copias" }).click();
  await panel.getByRole("button", { name: "Mandar a mi impresora" }).click();
  await expect(panel.getByRole("alert")).toContainText("no sale dos veces");
  // Cerrar y reabrir el panel sigue siendo el mismo envío.
  await open.click();
  await expect(panel).toHaveCount(0);
  await open.click();
  await expect(panel.getByLabel("Copias", { exact: true })).toHaveValue("28");
  await panel.getByLabel("Copias", { exact: true }).fill("");
  await panel.getByRole("button", { name: "Mandar a mi impresora" }).click();
  await expect(panel.getByRole("alert")).toContainText("de 1 a 50");
  await panel.getByLabel("Copias", { exact: true }).pressSequentially("27");
  await panel.getByRole("button", { name: "Mandar a mi impresora" }).click();
  await expect(page.getByText(/«Planeación de diciembre» .* · 27 copias/)).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(sent.map((s) => [s.mode, s.copies])).toEqual([["now", 27], ["now", 27]]);
  expect(sent[1].idempotency_key).toBe(sent[0].idempotency_key);

  await open.click();
  await panel.getByRole("button", { name: "Mañana 6:30" }).click();
  await expect(panel.getByLabel("Día y hora de impresión")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await panel.getByRole("button", { name: "Programar impresión" }).click();
  // Se elige otro documento antes de la respuesta: el aviso no aparece como suyo.
  await page.locator(".dc-row").nth(1).click();
  await expect(page.getByText(/«Planeación de diciembre» se imprime el .* · 28 copias/)).toBeVisible();
  await expect(page.getByRole("article", { name: "Documento seleccionado" })).not.toContainText("se imprime el");
  expect(sent[2].idempotency_key).not.toBe(sent[0].idempotency_key);
  expect(new Date(sent[2].scheduled_for!).getTime()).toBeGreaterThan(Date.now());
});
