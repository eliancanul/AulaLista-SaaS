import { test, expect, type Page } from "@playwright/test";

async function openAccess(page: Page, emailAvailable = true, unavailable = false, googleAvailable = false) {
  await page.route("**/auth/session", (route) =>
    route.fulfill({ status: 401, json: { code: "unauthorized" } }),
  );
  await page.route("**/auth/bootstrap", (route) =>
    route.fulfill(unavailable
      ? { status: 503, json: { code: "unavailable" } }
      : { json: {
          csrf_token: "layout-fixture", google_nonce: "layout-fixture",
          google_client_id: googleAvailable ? "layout-fixture" : null, email_available: emailAvailable,
        } }),
  );
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Continuar con correo" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function accessGeometry(page: Page) {
  return page.evaluate(() => {
    const bounds = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const { top, bottom, left, right, width, height } =
        el.getBoundingClientRect();
      return { top, bottom, left, right, width, height };
    };
    const panel = bounds(".barro-access-panel")!;
    const card = bounds(".barro-access-card")!;
    const footer = bounds(".barro-access-legal")!;
    const brand = bounds(".barro-access-brand")!;
    const hero = bounds(".barro-access-hero")!;
    const tagline = document.querySelector(".barro-access-tagline");
    const taglineVisible =
      tagline !== null && getComputedStyle(tagline).display !== "none";
    return {
      panel,
      card,
      footer,
      brand,
      hero,
      taglineVisible,
      viewportHeight: innerHeight,
      viewportWidth: innerWidth,
      scrollHeight: document.documentElement.scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      headingSize: getComputedStyle(document.querySelector("h1")!).fontSize,
      headingFamily: getComputedStyle(document.querySelector("h1")!).fontFamily,
      panelBg: getComputedStyle(document.querySelector(".barro-access-panel")!)
        .backgroundColor,
    };
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1440, height: 960 },
  { width: 1470, height: 762 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 1201, height: 768 },
  { width: 1200, height: 768 },
  { width: 1024, height: 768 },
  { width: 801, height: 768 },
  { width: 800, height: 768 },
  { width: 390, height: 844 },
]) {
  for (const emailAvailable of [true, false]) {
    test(`access fits ${viewport.width}x${viewport.height}, email ${emailAvailable}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openAccess(page, emailAvailable);
      const layout = await accessGeometry(page);
      expect(layout.footer.top).toBeGreaterThanOrEqual(layout.card.bottom + 12);
      expect(layout.footer.bottom).toBeLessThanOrEqual(viewport.height);
      expect(layout.scrollHeight).toBeLessThanOrEqual(viewport.height);
      expect(layout.scrollWidth).toBeLessThanOrEqual(viewport.width);
      expect(layout.headingSize).toBe("34px");
      expect(layout.headingFamily).toContain("Instrument Serif");
      if (viewport.width > 800) {
        expect(layout.taglineVisible).toBe(true);
        expect(layout.panel.left).toBeGreaterThanOrEqual(layout.hero.right - 1);
      } else {
        expect(layout.panel.top).toBeGreaterThanOrEqual(layout.brand.bottom + 8);
      }
      await page.screenshot({ path: `${test.info().outputDir}/access.png` });
    });
  }
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  for (const theme of ["dark", "light"] as const) {
    test(`access renders Barro ${theme} theme at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await openAccess(page, true);
      await page.evaluate((nextTheme) => {
        document.documentElement.dataset.theme = nextTheme;
        document.documentElement.classList.toggle("dark", nextTheme === "dark");
        document.documentElement.classList.toggle("light", nextTheme === "light");
      }, theme);
      const layout = await accessGeometry(page);
      expect(layout.scrollWidth).toBeLessThanOrEqual(viewport.width);
      expect(layout.footer.bottom).toBeLessThanOrEqual(viewport.height);
      if (theme === "dark") {
        expect(layout.panelBg).toMatch(/rgba?\((38, 35, 32|31, 29, 27)/);
      } else {
        expect(layout.panelBg).toMatch(/rgba?\((255, 254, 251|255, 254, 252)/);
      }
      await page.screenshot({
        path: `${test.info().outputDir}/access-${theme}-${viewport.width}x${viewport.height}.png`,
      });
    });
  }
}

for (const viewport of [
  { width: 1280, height: 400 },
  { width: 320, height: 568 },
]) {
  test(`access actions remain reachable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openAccess(page, false, true);
    const layout = await accessGeometry(page);
    expect(layout.footer.top).toBeGreaterThanOrEqual(layout.card.bottom + 12);
    expect(layout.scrollWidth).toBeLessThanOrEqual(viewport.width);
    const terms = page.getByRole("button", { name: "Términos y condiciones" });
    for (let attempt = 0; attempt < 2; attempt++) {
      await terms.focus();
      await expect(terms).toBeInViewport();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: "Documentos en preparación" })).toBeVisible();
      await page.getByRole("button", { name: "Volver", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Bienvenido" })).toBeVisible();
    }
  });
}

test("short access scrolls naturally for errors without overlapping legal actions", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await openAccess(page, false, true);
  await expect(page.getByRole("alert").filter({
    hasText: "El acceso no está disponible ahora. Vuelve a intentarlo.",
  })).toBeVisible();
  const layout = await accessGeometry(page);
  expect(layout.footer.top).toBeGreaterThanOrEqual(layout.card.bottom + 12);
  expect(layout.scrollWidth).toBeLessThanOrEqual(1280);
  const terms = page.getByRole("button", { name: "Términos y condiciones" });
  await terms.scrollIntoViewIfNeeded();
  await expect(terms).toBeInViewport();
  await terms.click();
  await expect(page.getByRole("heading", { name: "Documentos en preparación" })).toBeVisible();
  await page.getByRole("button", { name: "Volver", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Bienvenido" })).toBeVisible();
});

test("email validation stays above the legal footer in a short window", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await openAccess(page);
  await page.getByRole("button", { name: "Continuar con correo" }).click();
  await page.getByRole("button", { name: "Enviar código" }).click();
  await expect(page.getByRole("alert").filter({
    hasText: "Escribe un correo válido para continuar.",
  })).toHaveText("Escribe un correo válido para continuar.");
  const layout = await accessGeometry(page);
  expect(layout.footer.top).toBeGreaterThanOrEqual(layout.card.bottom + 12);
  expect(layout.scrollWidth).toBeLessThanOrEqual(1280);
  await page.getByRole("button", { name: "Aviso de privacidad" }).click();
  await expect(page.getByRole("heading", { name: "Documentos en preparación" })).toBeVisible();
});

// SDK geometry fixture only: this does not certify Google's live widget or sign-in.
test("Google configured and email disabled keeps legal actions in view", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 762 });
  await page.addInitScript(() => {
    window.google = { accounts: { id: {
      initialize() {}, cancel() {},
      renderButton(element) {
        const button = document.createElement("button");
        button.textContent = "Continuar con Google";
        button.style.cssText = "width:320px;height:40px;padding:0";
        element.append(button);
      },
    } } };
  });
  await openAccess(page, false, false, true);
  await expect(page.getByRole("button", { name: "Continuar con Google" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continuar con correo" })).toBeDisabled();
  const layout = await accessGeometry(page);
  expect(layout.footer.top).toBeGreaterThanOrEqual(layout.card.bottom + 12);
  expect(layout.footer.bottom).toBeLessThanOrEqual(762);
  expect(layout.scrollHeight).toBe(762);
});
