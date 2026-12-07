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
    test(`Barro Evaluar ${vp.width}x${vp.height} ${theme}`, async ({ page }, testInfo) => {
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
      const shot = async (name: string) => {
        await page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur();
          window.scrollTo(0, 0);
        });
        await page.screenshot({ path: testInfo.outputPath(name) });
      };

      const nav = page.getByRole("navigation", { name: "Secciones" });
      if (mobile) await page.getByRole("button", { name: "Abrir menú" }).click();
      await nav.getByRole("button", { name: "Evaluar", exact: true }).click();
      await expect(page.getByRole("region", { name: "Evaluar" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Evaluar", level: 1 })).toBeVisible();
      await noOverflow();

      // Lista de instrumentos → Calificar (rúbrica de 4 niveles, un alumno a la vez).
      await page.getByRole("button", { name: "Calificar", exact: true }).first().click();
      const student = page.locator(".ev-who h1");
      await expect(student).toBeVisible();
      await expect(page.locator(".ev-crit").first()).toBeVisible();
      if (!mobile) {
        // Avance, totales y lista de alumnos: barra superior de Barro y tarjeta sólida.
        await expect(page.locator(".barro-topbar").getByRole("button", { name: "Ver totales" })).toBeVisible();
        await expect(page.locator(".barro-topbar").getByRole("status", { name: "Avance del grupo" })).toBeVisible();
        await expect(page.locator(".ev-students")).toBeVisible();
      } else {
        await expect(page.getByLabel("Alumno", { exact: true })).toBeVisible();
      }
      await noOverflow();
      await shot(`evaluar-${vp.width}-${theme}.png`);

      // Calificar todos los criterios del alumno en pantalla: el total y el avance reflejan el cambio.
      const name = (await student.textContent())!;
      const progress = page.getByRole("status", { name: "Avance del grupo" });
      const before = Number(((await progress.textContent()) ?? "").match(/(\d+) de/)![1]);
      const crits = page.locator(".ev-crit");
      const n = await crits.count();
      for (let i = 0; i < n; i++) {
        const top = crits.nth(i).getByRole("radio", { name: /^Muy bien/ });
        if ((await top.getAttribute("aria-checked")) !== "true") await top.click();
        await expect(top).toHaveAttribute("aria-checked", "true");
      }
      await expect(page.locator(".ev-total-v")).toContainText(`${n * 4}/${n * 4}`);
      await expect(page.locator(".ev-total-v")).toContainText("Muy bien");
      const after = Number(((await progress.textContent()) ?? "").match(/(\d+) de/)![1]);
      expect(after).toBeGreaterThanOrEqual(before);
      await expect(student).toHaveText(name);
      if (!mobile) {
        // Al pasar al siguiente alumno, el anterior muestra su total en la lista.
        await page.getByRole("button", { name: "Siguiente" }).click();
        await expect(student).not.toHaveText(name);
        await expect(page.locator(".ev-student", { hasText: name }).locator(".ev-student-total")).toHaveText(String(n * 4));
      }
      await noOverflow();
    });
  }
}
