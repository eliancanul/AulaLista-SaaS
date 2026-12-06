import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";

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
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
}

const viewports = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const;

for (const vp of viewports) {
  for (const theme of ["dark", "light"] as const) {
    test(`Barro Entrega del mes ${vp.width}x${vp.height} ${theme}`, async ({ page }, testInfo) => {
      // Se carga ya al ancho final: el menú lateral es de escritorio o de celular desde el inicio.
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await mountLuna(page);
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

      if (mobile) await page.getByRole("button", { name: "Abrir menú" }).click();
      await page
        .getByRole("navigation", { name: "Secciones" })
        .getByRole("button", { name: "Entrega del mes", exact: true })
        .click();
      await expect(page.getByRole("region", { name: "Entrega del mes" })).toBeVisible();
      if (mobile) {
        // El menú se cierra solo al elegir; esperamos a que termine de deslizarse.
        const nav = page.getByRole("navigation", { name: "Secciones" });
        await expect.poll(async () => (await nav.boundingBox())!.x + (await nav.boundingBox())!.width).toBeLessThanOrEqual(0);
      }
      await expect(page.getByRole("heading", { name: /^Entrega de /, level: 1 })).toBeVisible();
      if (!mobile) {
        // El selector de mes vive en la barra superior de Barro, sin migas de pan ni «Guardado».
        await expect(page.locator(".barro-topbar").getByLabel("Mes de la entrega")).toBeVisible();
      }
      await expect(page.getByText("Entrega del mes ›")).toHaveCount(0);
      await expect(page.getByText("✓ Guardado")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Imprimir o guardar PDF" })).toBeEnabled();

      // Los cinco apartados y la hoja Carta sin marcas.
      const rows = page.locator(".en-list > li");
      await expect(rows).toHaveCount(5);
      const paper = page.locator(".en-paper");
      await expect(paper).toContainText("Lista de asistencia");
      expect(await paper.textContent()).not.toMatch(/acenta|aulalista/i);
      await noOverflow();

      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.scrollTo(0, 0);
      });
      await page.screenshot({ path: testInfo.outputPath(`entrega-${vp.width}-${theme}.png`) });

      // «Ver» cambia la hoja al apartado elegido y marca la fila.
      await rows.nth(3).getByRole("button", { name: /^Ver/ }).click();
      await expect(rows.nth(3)).toHaveClass(/is-on/);
      await expect(rows.nth(3).getByRole("button", { name: /^Ver/ })).toHaveAttribute("aria-pressed", "true");
      await expect(rows.nth(0).getByRole("button", { name: /^Ver/ })).toHaveAttribute("aria-pressed", "false");
      await expect(paper).toContainText("Anexos del mes");
      await expect(paper).not.toContainText("Lista de asistencia");

      // Cambiar de mes reescribe el título.
      const select = page.getByLabel("Mes de la entrega");
      expect(await select.locator("option").count()).toBeGreaterThan(1);
      const before = await page.getByRole("heading", { level: 1 }).innerText();
      await select.selectOption({ index: 0 });
      await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(before);
      await noOverflow();
    });
  }
}
