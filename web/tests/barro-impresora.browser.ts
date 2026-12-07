import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";

const settings = {
  scope_id: session.scopeId,
  printer_email: "salon-4a@print.epsonconnect.com",
  default_copies: 25,
  default_print_time: "06:30",
  timezone: "America/Cancun",
  smtp_configured: true,
  updated_at: "2026-11-20T10:00:00Z",
};

function job(id: string, title: string, status: string, copies: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    scope_id: session.scopeId,
    job_kind: "annex",
    annex_id: `annex-${id}`,
    annex_revision: 1,
    annex_title: title,
    printer_email: settings.printer_email,
    copies,
    scheduled_for: "2026-12-07T12:30:00Z",
    status,
    attempts: 0,
    last_error: null,
    idempotency_key: `idem-${id}`,
    sent_at: status === "sent" ? "2026-12-05T15:00:00Z" : null,
    created_at: "2026-12-05T10:00:00Z",
    ...extra,
  };
}

const jobs = [
  job("1", "Anexo 10 · Partes de la planta", "sent", 30),
  job("2", "Entrega de noviembre", "sent", 1),
  job("3", "Rúbrica del periódico mural", "pending", 30),
  job("4", "Ficha de fracciones", "failed", 25, { last_error: "smtp_send_failed" }),
];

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
  // La Impresora la sirve el backend real; aquí se simula (registrada después, tiene prioridad).
  await page.route("**/scopes/*/print-settings", async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: settings });
    return route.fulfill({ json: { ...settings, ...JSON.parse(req.postData() ?? "{}") } });
  });
  await page.route("**/scopes/*/print-jobs", (route) => route.fulfill({ json: { items: jobs } }));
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
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
}

const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const;

for (const vp of viewports) {
  for (const theme of ["dark", "light"] as const) {
    test(`Barro Impresora ${vp.width}x${vp.height} ${theme}`, async ({ page }, testInfo) => {
      // Se carga ya al ancho final: el menú lateral es de escritorio o de celular desde el inicio.
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await mountLuna(page);
      await setTheme(page, theme);
      await page.evaluate(() => document.fonts.ready);

      const noOverflow = async () => {
        const { sw, cw } = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          cw: document.documentElement.clientWidth,
        }));
        expect(sw).toBeLessThanOrEqual(cw);
      };

      if (vp.width < 800) await page.getByRole("button", { name: "Abrir menú" }).click();
      await page.getByRole("button", { name: "Menú de cuenta" }).click();
      await page.getByRole("menu", { name: "Menú de cuenta" }).getByRole("menuitem", { name: "Impresora", exact: true }).click();

      await expect(page.getByRole("heading", { name: "Impresora", level: 1 })).toBeVisible();
      await expect(page.locator(".barro-topbar-title")).toHaveText("Impresora");
      await expect(page.getByLabel("Correo de tu impresora")).toHaveValue(settings.printer_email);
      await expect(page.getByText("Epson conectada")).toBeVisible();
      await expect(page.locator(".ps-row")).toHaveCount(jobs.length);
      await expect(page.locator(".ps-chip.is-failed")).toHaveText("Error");
      await noOverflow();
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.scrollTo(0, 0);
      });
      await page.screenshot({ path: testInfo.outputPath(`impresora-${vp.width}-${theme}.png`) });

      // Validación del correo: no se guarda y el error se muestra junto al campo.
      const email = page.getByLabel("Correo de tu impresora");
      await email.fill("no-es-un-correo");
      await page.getByRole("button", { name: "Guardar", exact: true }).click();
      await expect(page.locator("#printer-email-error")).toHaveText(/Escribe un correo válido/);
      await expect(email).toHaveAttribute("aria-invalid", "true");
      await expect(page.getByText("Configuración guardada.")).toHaveCount(0);
      await noOverflow();

      // Un correo válido guarda.
      await email.fill("otra-4a@print.epsonconnect.com");
      await expect(page.locator("#printer-email-error")).toHaveCount(0);
      await page.getByRole("button", { name: "Guardar", exact: true }).click();
      await expect(page.getByText("Configuración guardada.")).toBeVisible();
      await noOverflow();
    });
  }
}
