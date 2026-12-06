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
    test(`Barro Bitácora ${vp.width}x${vp.height} ${theme}`, async ({ page }, testInfo) => {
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

      const nav = page.getByRole("navigation", { name: "Secciones" });
      if (mobile) {
        expect((await nav.boundingBox())!.x + (await nav.boundingBox())!.width).toBeLessThanOrEqual(0);
        await page.getByRole("button", { name: "Abrir menú" }).click();
      } else {
        await expect(nav).toBeVisible();
      }
      await nav.getByRole("button", { name: "Bitácora", exact: true }).click();
      await expect(page.getByRole("region", { name: "Bitácora" })).toBeVisible();
      if (!mobile) {
        // Los controles viven en la barra superior de Barro, sin migas de pan ni pestañas cuadradas.
        await expect(page.locator(".barro-topbar").getByRole("group", { name: "Secciones de la bitácora" })).toBeVisible();
        await expect(page.locator(".barro-topbar").getByRole("group", { name: "Día de captura" })).toBeVisible();
      }
      await expect(page.getByText("Mi grupo ›")).toHaveCount(0);

      // ---------------------------------------------------------------- Asistencia
      await expect(page.getByRole("heading", { name: "Asistencia", level: 1 })).toBeVisible();
      const rows = page.locator(".bt-row");
      const total = await rows.count();
      expect(total).toBeGreaterThanOrEqual(20);
      const kpi = (label: string) => page.locator(".bt-kpi", { hasText: label }).locator(".bt-kpi-v");
      // Hoy la lista sigue abierta: faltas y retardo anotados, el resto sin marcar (ningún segmento elegido).
      const absentNow = await page.locator(".bt-pick .is-no[aria-pressed=true]").count();
      const lateNow = await page.locator(".bt-pick .is-late[aria-pressed=true]").count();
      const unmarkedNow = total - absentNow - lateNow;
      expect(unmarkedNow).toBeGreaterThan(0);
      await expect(page.locator(".bt-pick button[aria-pressed=true]")).toHaveCount(absentNow + lateNow);
      await expect(page.locator(".bt-row .gp-sr", { hasText: "Sin marcar" })).toHaveCount(unmarkedNow);
      await expect(kpi("Asistieron")).toContainText(`${total - absentNow - unmarkedNow}/${total}`);
      await expect(kpi("Asistieron")).toContainText(`${unmarkedNow} sin marcar`);
      await expect(kpi("Faltaron")).toHaveText(new RegExp(`^${absentNow}$`));
      await expect(page.locator(".bt-kpi.is-alert")).toContainText(/Para atender.*(lleva \d+ faltas este mes|sin registrar)/);
      const closeList = page.getByRole("button", { name: "Todos los demás asistieron" });
      await expect(closeList).toBeVisible();
      await noOverflow();
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.scrollTo(0, 0);
      });
      await page.screenshot({ path: testInfo.outputPath(`bitacora-asistencia-abierta-${vp.width}-${theme}.png`) });

      // «Todos los demás asistieron» cierra la lista: lo no marcado pasa a Asistió y el botón desaparece.
      await closeList.click();
      await expect(closeList).toHaveCount(0);
      await expect(page.getByText(/^Lista completa · Guardado a las \d{1,2}:\d{2}$/)).toBeVisible();
      await expect(page.locator(".bt-pick .is-ok[aria-pressed=true]")).toHaveCount(total - absentNow - lateNow);
      await expect(page.locator(".bt-row .gp-sr", { hasText: "Sin marcar" })).toHaveCount(0);
      await expect(kpi("Asistieron")).toContainText(`${total - absentNow}/${total}`);
      await expect(kpi("Asistieron")).not.toContainText("sin marcar");
      await expect(kpi("Faltaron")).toHaveText(new RegExp(`^${absentNow}$`));
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        window.scrollTo(0, 0);
      });
      await page.screenshot({ path: testInfo.outputPath(`bitacora-asistencia-${vp.width}-${theme}.png`) });

      // Marcar a alguien como «Faltó» sube el KPI y deja constancia de guardado.
      const ana = page.getByRole("group", { name: /^Asistencia de Estrada Luna, Regina$/ });
      await expect(ana.getByRole("button", { name: "Asistió", pressed: true })).toHaveCount(1);
      await ana.getByRole("button", { name: "Faltó", exact: true }).click();
      await expect(ana.getByRole("button", { name: "Faltó", pressed: true })).toHaveCount(1);
      await expect(kpi("Faltaron")).toHaveText(new RegExp(`^${absentNow + 1}$`));
      await expect(kpi("Asistieron")).toContainText(`${total - absentNow - 1}/${total}`);
      await expect(page.getByText(/^Lista completa · Guardado a las \d{1,2}:\d{2}$/)).toBeVisible();

      // Teclado: ↑↓ mueven entre filas y A / F cambian la fila enfocada.
      if (!mobile) {
        const first = rows.first();
        await first.focus();
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("f");
        const second = rows.nth(1);
        await expect(second.getByRole("button", { name: "Faltó", pressed: true })).toHaveCount(1);
        await page.keyboard.press("a");
        await expect(second.getByRole("button", { name: "Asistió", pressed: true })).toHaveCount(1);
        // Búsqueda: filtra la lista.
        await page.getByLabel("Buscar alumno").fill("zamora");
        await expect(rows).toHaveCount(1);
        await page.getByLabel("Buscar alumno").fill("");
        await expect(rows).toHaveCount(total);
      }
      // ---------------------------------------------------------------- Anexos · Semana
      await page.getByRole("group", { name: "Secciones de la bitácora" }).getByRole("button", { name: "Anexos" }).click();
      await page.getByRole("group", { name: "Vista de anexos" }).getByRole("button", { name: "Semana", exact: true }).click();
      const grid = page.locator(".bt-week");
      await expect(grid).toBeVisible();
      await expect(page.locator(".bt-panel")).toBeVisible();
      await noOverflow();
      if (mobile) {
        // La rejilla se desplaza dentro de su tarjeta y la columna de nombres queda fija.
        const sticky = await page.locator(".bt-week tbody .bt-wk-name").first().evaluate((el) => getComputedStyle(el).position);
        expect(sticky).toBe("sticky");
        const card = page.locator(".bt-gridcard");
        expect(await card.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      }

      // Una celda de la semana cambia de estado y el panel lo refleja.
      const tile = (label: string) => page.locator(".bt-tile", { hasText: label }).locator("b");
      const done0 = Number(await tile("cumplieron").innerText());
      const no0 = Number(await tile("no").innerText());
      const selected = page.locator(".bt-badge.is-on");
      await expect(selected).toHaveCount(1);
      const annexNo = (await selected.innerText()).trim();
      const cell = page.locator(`.bt-cell[aria-label$="anexo ${annexNo}: Cumplió"]`).first();
      const cellLabel = (await cell.getAttribute("aria-label"))!;
      await cell.click();
      await expect(page.locator(`.bt-cell[aria-label="${cellLabel.replace("Cumplió", "No cumplió")}"]`)).toHaveCount(1);
      await expect(tile("cumplieron")).toHaveText(String(done0 - 1));
      await expect(tile("no")).toHaveText(String(no0 + 1));
      await expect(page.locator(".bt-failed li")).toHaveCount(no0 + 1);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: testInfo.outputPath(`bitacora-anexos-${vp.width}-${theme}.png`) });
      await noOverflow();
    });
  }
}

test("«Hoy faltaron…» en el chat deja la lista del día completa en Bitácora", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mountLuna(page);
  const composer = page.locator("#chat-message");
  await composer.fill("Hoy faltaron Mateo, Ximena y Camila");
  await composer.press("Enter");
  await expect(page.locator(".luna-card").first()).toBeVisible();
  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("button", { name: "Bitácora", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Asistencia", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Todos los demás asistieron" })).toHaveCount(0);
  await expect(page.getByText(/^Lista completa/)).toBeVisible();
  await expect(page.locator(".bt-row .gp-sr", { hasText: "Sin marcar" })).toHaveCount(0);
  await expect(page.locator(".bt-pick .is-no[aria-pressed=true]")).toHaveCount(4); // 3 sembradas (Ana Sofía, Ximena, Camila) + Mateo
});
