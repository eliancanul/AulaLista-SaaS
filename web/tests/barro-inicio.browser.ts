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
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;

for (const vp of viewports) {
  for (const theme of ["dark", "light"] as const) {
    test(`Barro inicio y conversación ${vp.width}x${vp.height} ${theme}`, async ({ page }, testInfo) => {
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

      // Inicio
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/Buen(os días|as tardes|as noches)\./);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(/¿Qué pasó hoy en .+\?/);
      for (const chip of ["¿Quién lleva más faltas?", "Califica el periódico mural", "Arma la ficha de grupo", "Sube tu planeación"]) {
        await expect(page.getByRole("button", { name: chip })).toBeVisible();
      }
      await expect(page.getByText("Luna en modo de ejemplo: entiende frases cortas y no usa IA.")).toBeVisible();
      await noOverflow();
      await page.screenshot({ path: testInfo.outputPath(`inicio-${vp.width}-${theme}.png`) });

      if (vp.width >= 1440) {
        const navButtons = page.locator(".barro-nav-item");
        const count = await navButtons.count();
        expect(count).toBeGreaterThanOrEqual(6);
        for (let i = 0; i < count; i++) {
          const box = await navButtons.nth(i).boundingBox();
          expect(box?.width ?? 0).toBeGreaterThanOrEqual(180);
        }
      }

      // Conversación
      const composer = page.locator("#chat-message");
      await composer.fill("Hoy faltaron Mateo, Ximena y Camila");
      await composer.press("Enter");
      await expect(page.locator(".luna-card").first()).toBeVisible();
      await composer.fill("El anexo 10 no lo hicieron Diego y Paula");
      await composer.press("Enter");
      await expect(page.locator(".luna-card")).toHaveCount(2);

      // «Faltó» queda seleccionado (aria-pressed) y relleno con --danger en los tres alumnos nombrados.
      // En escritorio las filas están en la tarjeta; en móvil se abren en la hoja «Revisar».
      const mobile = vp.width < 800;
      const card = page.locator(".luna-card").first();
      if (mobile) await card.getByRole("button", { name: /^Revisar/ }).click();
      const scope = mobile ? page.locator(".luna-sheet") : card.locator(".luna-desktop-rows");
      const prefix = mobile ? "Asistencia móvil de" : "Asistencia de";
      const danger = await page.evaluate(() => {
        const probe = document.createElement("i");
        probe.style.color = "var(--danger)";
        document.body.append(probe);
        const c = getComputedStyle(probe).color;
        probe.remove();
        return c;
      });
      for (const name of ["Mateo", "Ximena", "Camila"]) {
        const seg = scope.getByRole("group", { name: new RegExp(`^${prefix} .*${name}$`) });
        const absent = seg.getByRole("button", { name: "Faltó", pressed: true });
        await expect(absent).toHaveCount(1);
        await expect(seg.getByRole("button", { name: "Asistió", pressed: false })).toHaveCount(1);
        expect(await absent.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(danger);
      }
      if (mobile) await page.getByRole("button", { name: "Listo", exact: true }).click();

      await page.evaluate(() => {
        for (const el of document.querySelectorAll(".chat-history-area, .chat-panel, main")) el.scrollTop = el.scrollHeight;
        window.scrollTo(0, document.body.scrollHeight);
      });
      await page.waitForTimeout(200);
      const geo = await page.evaluate(() => {
        const cards = document.querySelectorAll(".luna-card");
        const last = cards[cards.length - 1]!.getBoundingClientRect();
        const comp = document.querySelector(".chat-composer")!.getBoundingClientRect();
        return { lastBottom: last.bottom, compTop: comp.top };
      });
      expect(geo.lastBottom).toBeLessThanOrEqual(geo.compTop);
      await noOverflow();
      await page.screenshot({ path: testInfo.outputPath(`conversacion-${vp.width}-${theme}.png`) });
    });
  }
}
