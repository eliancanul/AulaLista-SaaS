import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";

async function mountBarro(page: Page, query = "") {
  const identity = {
    principal_id: session.actorId,
    scope_id: session.scopeId,
    recovery_context_id: crypto.randomUUID(),
    csrf_token: "synthetic-barro-csrf",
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
  await page.goto(`/${query}`);
  await expect(page.locator(".barro-topbar")).toBeVisible();
}

test("Barro starts in dark mode without polluting localStorage and switches appearance cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mountBarro(page);

  const initial = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute("data-theme"),
    hasDarkClass: document.documentElement.classList.contains("dark"),
    storageKeys: Object.keys(localStorage),
    canvasBg: getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim(),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(initial.theme).toBe("dark");
  expect(initial.hasDarkClass).toBe(true);
  expect(initial.storageKeys).toEqual([]);
  expect(initial.canvasBg).toBe("#141312");
  expect(initial.scrollWidth).toBeLessThanOrEqual(initial.innerWidth);

  // Verify the 6 fixed entries and absence of conversation list / ⌘K
  const nav = page.getByRole("navigation", { name: "Secciones" });
  await expect(nav).toBeVisible();
  for (const label of ["Luna", "Bitácora", "Alumnos", "Evaluar", "Entrega del mes", "Documentos"]) {
    await expect(nav.getByRole("button", { name: label, exact: true })).toBeVisible();
  }
  await expect(page.getByText("⌘K")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Nueva conversación" })).toHaveCount(0);

  // Open account menu and verify required items + switch to light mode
  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  const menu = page.getByRole("menu", { name: "Menú de cuenta" });
  await expect(menu.getByRole("menuitem", { name: /^Escuelas y grupos/ })).toBeVisible();
  for (const item of ["Ciclo escolar", "Impresora", "Cuenta y plan", "Soporte", "Cerrar sesión"]) {
    await expect(menu.getByRole("menuitem", { name: item, exact: true })).toBeVisible();
  }
  await menu.getByRole("group", { name: "Apariencia" }).getByRole("button", { name: "Claro", exact: true }).click();
  await expect.poll(() =>
    page.evaluate(() => document.documentElement.getAttribute("data-theme")),
  ).toBe("light");
  const lightCanvas = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim(),
  );
  expect(lightCanvas).toBe("#f6f4ef");

  // Reload persists explicit light preference
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Secciones" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe("light");
});

test("chat and composer stay mounted while switching between Barro views", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mountBarro(page);

  const composer = page.locator("textarea").first();
  await expect(composer).toBeVisible();
  await composer.fill("Borrador que debe seguir vivo al cambiar de vista");

  const nav = page.getByRole("navigation", { name: "Secciones" });
  await nav.getByRole("button", { name: "Bitácora", exact: true }).click();
  await expect(page.locator(".barro-topbar-title")).toHaveText("Bitácora");
  // Composer remains mounted in DOM (hidden) with exact value intact
  await expect(composer).toHaveValue("Borrador que debe seguir vivo al cambiar de vista");

  await nav.getByRole("button", { name: "Alumnos", exact: true }).click();
  await expect(page.locator(".barro-topbar-title")).toHaveText("Alumnos");

  await nav.getByRole("button", { name: "Documentos", exact: true }).click();
  await expect(page.locator(".barro-topbar-title")).toHaveText("Documentos");

  await nav.getByRole("button", { name: "Luna", exact: true }).click();
  await expect(composer).toBeVisible();
  await expect(composer).toHaveValue("Borrador que debe seguir vivo al cambiar de vista");
});

test("supports ?menu=riel, ?menu=original, mobile 390x844 and reduced-motion preference", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mountBarro(page, "?menu=riel");
  await expect(page.locator(".workspace.barro-menu-riel")).toBeVisible();
  const railWidth = await page.locator(".barro-sidebar").evaluate((el) => el.getBoundingClientRect().width);
  expect(railWidth).toBeLessThanOrEqual(96);

  // Mobile 390x844 drawer + zero horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await mountBarro(page);
  const mobileOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.innerWidth);
  await page.getByRole("button", { name: "Abrir menú" }).click();
  await expect(page.getByRole("navigation", { name: "Secciones" })).toBeVisible();

  // ?menu=original restores legacy sidebar
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?menu=original");
  await expect(page.locator(".workspace.barro-shell")).toHaveCount(0);
  await expect(page.locator(".sidebar")).toBeVisible();
});
