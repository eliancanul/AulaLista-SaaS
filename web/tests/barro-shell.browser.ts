import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";
import { openSection } from "./barro-nav";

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

  // Dos destinos fijos y nada más: ni menú lateral, ni lista de conversaciones, ni ⌘K
  const nav = page.getByRole("navigation", { name: "Secciones" });
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("button")).toHaveText(["Inicio", "Escuela"]);
  await expect(page.locator("aside")).toHaveCount(0);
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
  await openSection(page, "Bitácora");
  await expect(page.getByRole("region", { name: "Bitácora" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Escuela", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Volver a Escuela" }).click();
  await expect(page.getByRole("region", { name: "Escuela", exact: true })).toBeVisible();
  // Composer remains mounted in DOM (hidden) with exact value intact
  await expect(composer).toHaveValue("Borrador que debe seguir vivo al cambiar de vista");

  await openSection(page, "Alumnos");
  await expect(page.getByRole("region", { name: "Alumnos" })).toBeVisible();

  await openSection(page, "Documentos");
  await expect(page.locator(".barro-viewbar-title")).toHaveText("Documentos");

  await openSection(page, "Inicio");
  await expect(composer).toBeVisible();
  await expect(composer).toHaveValue("Borrador que debe seguir vivo al cambiar de vista");
});

test("supports ?menu=original, mobile 390x844 and reduced-motion preference", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });

  // Mobile 390x844: los dos destinos caben sin desborde horizontal
  await page.setViewportSize({ width: 390, height: 844 });
  await mountBarro(page);
  const mobileOverflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(mobileOverflow.scrollWidth).toBeLessThanOrEqual(mobileOverflow.innerWidth);
  await expect(page.getByRole("navigation", { name: "Secciones" })).toBeVisible();

  // ?menu=original restores legacy sidebar
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?menu=original");
  await expect(page.locator(".workspace.barro-shell")).toHaveCount(0);
  await expect(page.locator(".sidebar")).toBeVisible();
});

for (const width of [1440, 390]) {
  test(`el selector del compositor y el de Escuela cambian el mismo grupo (${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await mountBarro(page);
    const chip = page.getByRole("button", { name: /^Cambiar grupo activo/ });
    await expect(chip).toHaveAccessibleName("Cambiar grupo activo: 4.º A · Benito Juárez");
    await page.screenshot({ path: testInfo.outputPath(`inicio-${width}.png`) });

    // Escape cierra y devuelve el foco; elegir cambia el grupo sin salir de Inicio.
    await chip.click();
    const list = page.getByRole("listbox", { name: "Escuelas y grupos" });
    await expect(list.getByRole("option")).toHaveCount(2);
    await expect(list).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await page.screenshot({ path: testInfo.outputPath(`selector-${width}.png`) });
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);
    await expect(chip).toBeFocused();
    await chip.click();
    await list.getByRole("option", { name: /3\.º B · Miguel Hidalgo/ }).click();
    await expect(chip).toHaveAccessibleName("Cambiar grupo activo: 3.º B · Miguel Hidalgo");
    await expect(page.locator("#chat-message")).toBeVisible();

    await openSection(page, "Escuela");
    const school = page.getByRole("region", { name: "Escuela", exact: true });
    await expect(school.getByRole("button", { name: /^Cambiar grupo activo/ })).toHaveAccessibleName(
      "Cambiar grupo activo: 3.º B · Miguel Hidalgo",
    );
    await expect(school.getByRole("heading", { name: /^Entrega de / })).toBeVisible();
    await expect(school.locator(".sc-rows").first().locator("li")).toHaveCount(5);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath(`escuela-${width}.png`), fullPage: true });
  });
}

test("el compositor no alterna entre una y varias líneas cuando el texto apenas cabe", async ({ page }) => {
  const loops: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Maximum update depth")) loops.push(message.text());
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await mountBarro(page);
  const input = page.locator("#chat-message");
  await input.fill("faltó Mateo");
  await input.press("Enter");
  await expect(page.getByRole("article", { name: "Respuesta de Luna" }).first()).toBeVisible();

  // Cada largo pasa por el punto donde cabe a lo ancho, pero no junto al selector.
  const text = "Borrador privado que nadie ha enviado todavía a Luna";
  for (let length = 1; length <= text.length; length++) await input.fill(text.slice(0, length));
  await expect(page.locator(".chat-composer")).toHaveClass(/is-multiline/);
  expect(loops).toEqual([]);

  await input.fill("");
  await expect(page.locator(".chat-composer")).not.toHaveClass(/is-multiline/);
});

for (const width of [320, 360]) {
  test(`en un teléfono angosto nada tapa la barra ni corta el selector (${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 640 });
    await mountBarro(page);
    const boxes = await page
      .locator(".barro-brand-btn, .barro-nav, .barro-topbar-right")
      .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect()).map((r) => [r.left, r.right]));
    expect(boxes).toHaveLength(3);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]![0]).toBeGreaterThanOrEqual(boxes[i - 1]![1]!);
    expect(boxes[2]![1]).toBeLessThanOrEqual(width);

    await page.getByRole("button", { name: /^Cambiar grupo activo/ }).click();
    const menu = page.locator(".school-chip-menu");
    await expect(menu).toBeVisible();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`angosto-${width}.png`) });
    await page.keyboard.press("Escape");
    await openSection(page, "Escuela");
  });
}

test("el selector se maneja con teclado y Escape no cierra nada más", async ({ page }) => {
  await mountBarro(page);
  const chip = page.getByRole("button", { name: /^Cambiar grupo activo/ });
  const list = page.getByRole("listbox", { name: "Escuelas y grupos" });
  await chip.press("Enter");
  await expect(list.getByRole("option", { selected: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(list.getByRole("option").last()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(list.getByRole("option").first()).toBeFocused();
  // Salir con Tab también lo cierra.
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(list).toHaveCount(0);

  await page.getByRole("button", { name: "Opciones del chat", exact: true }).click();
  await page.getByRole("menuitem", { name: "Planear", exact: true }).click();
  const panel = page.locator(".workspace-panel");
  await expect(panel).toBeVisible();
  await chip.click();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(chip).toBeFocused();
});

test("los controles de cada vista conservan su estilo en la barra de detalle", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mountBarro(page);
  await openSection(page, "Bitácora");
  const tabs = page.locator(".barro-viewbar .bt-seg").first();
  await expect(tabs).toHaveCSS("display", "flex");
  await expect(tabs).toHaveCSS("border-radius", "999px");
  await openSection(page, "Entrega del mes");
  const month = page.locator(".barro-viewbar .en-month");
  const [select, arrow] = await Promise.all([month.locator("select").boundingBox(), month.locator("svg").boundingBox()]);
  expect(arrow!.y).toBeGreaterThanOrEqual(select!.y);
  expect(arrow!.y + arrow!.height).toBeLessThanOrEqual(select!.y + select!.height);
});

test("un registro pendiente sin red no pasa a otro grupo al cambiar y reconectar", async ({ page, context }) => {
  await mountBarro(page);
  const input = page.locator("#chat-message");
  // Sin la primera carga del chat y del grupo no hay registro que dejar pendiente.
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await input.fill("Hoy faltó Mateo");
  await input.press("Enter");
  const cards = page.getByRole("article", { name: "Respuesta de Luna" });
  await expect(cards).toHaveCount(1);
  await expect(cards.getByText("Pendiente de enviar")).toBeVisible();

  const chip = page.getByRole("button", { name: /^Cambiar grupo activo/ });
  const list = page.getByRole("listbox", { name: "Escuelas y grupos" });
  await chip.click();
  await list.getByRole("option", { name: /3\.º B/ }).click();
  await expect(cards).toHaveCount(0);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(cards).toHaveCount(0);
  await chip.click();
  await list.getByRole("option", { name: /4\.º A/ }).click();
  // De vuelta en su grupo, y sólo ahí, se guarda sin pedirlo otra vez.
  await expect(cards).toHaveCount(1);
  await expect(cards.getByText("Pendiente de enviar")).toHaveCount(0);
  await expect(cards).toContainText("Mateo");
});
