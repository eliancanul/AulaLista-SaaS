import { expect, test, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";

async function mountApp(
  page: Page,
  options: { email?: string; chatAvailable?: boolean } = {},
) {
  const identity = {
    principal_id: session.actorId,
    scope_id: session.scopeId,
    recovery_context_id: crypto.randomUUID(),
    csrf_token: "synthetic-qa-csrf",
    ...(options.email ? { email: options.email } : {}),
  };
  const server = new GuidedServer();
  const activeConversationHits: string[] = [];

  await page.route("**/auth/session", (route) => route.fulfill({ json: identity }));
  await page.route("**/scopes/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.endsWith("/chat-capability")) {
      await route.fulfill({
        status: 200,
        json: { available: options.chatAvailable ?? false },
      });
      return;
    }
    if (url.pathname.endsWith("/active-conversation")) {
      activeConversationHits.push(url.pathname);
      await route.fulfill({ status: 404, json: { detail: "not_found" } });
      return;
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
  return { activeConversationHits };
}

test("QA Ronda 1 (#2b, #4, #6, #7, #9): acceso frío limpio, sidebar real, 0x 404 active-conversation, tarjeta Ficha visible sobre compositor y Alumnos legible en 390×844", async ({
  page,
}) => {
  // QA #2b: visita fría con 401 no muestra el aviso residual de guardado sin confirmar
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/auth/session", (route) =>
    route.fulfill({ status: 401, json: { detail: "unauthorized" } }),
  );
  await page.route("**/auth/bootstrap", (route) =>
    route.fulfill({
      status: 200,
      json: {
        csrf_token: "pre-csrf",
        google_nonce: "nonce",
        google_client_id: null,
        email_available: true,
      },
    }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Bienvenido" })).toBeVisible();
  await expect(page.getByText(/Si había un guardado sin confirmar/i)).toHaveCount(0);
  await page.unroute("**/auth/session");
  await page.unroute("**/auth/bootstrap");

  // QA #6 & #7: perfil real del sidebar + 0 llamadas 404 a active-conversation cuando chat IA está apagado
  const { activeConversationHits } = await mountApp(page, {
    email: "elian.canul@escuela.mx",
    chatAvailable: false,
  });
  const accountBtn = page.getByRole("button", { name: "Menú de cuenta" });
  await expect(accountBtn).toContainText("Elian Canul");
  await expect(accountBtn).toContainText("EC");
  await expect(page.getByText("Docente Ejemplo")).toHaveCount(0);

  // QA #4: Ficha de grupo en Luna tiene espacio inferior suficiente para que el pie no quede tapado por el compositor
  await page.getByRole("button", { name: "Arma la ficha de grupo" }).click();
  await expect(page.locator(".luna-card").first()).toBeVisible();
  await page.evaluate(() => {
    for (const el of document.querySelectorAll(".chat-history-area, .chat-panel, main")) {
      el.scrollTop = el.scrollHeight;
    }
    window.scrollTo(0, document.body.scrollHeight);
  });
  await page.waitForTimeout(150);
  const clearance = await page.evaluate(() => {
    const card = document.querySelector(".luna-card")!.getBoundingClientRect();
    const composer = document.querySelector(".chat-composer")!.getBoundingClientRect();
    return { cardBottom: card.bottom, composerTop: composer.top };
  });
  expect(clearance.cardBottom).toBeLessThanOrEqual(clearance.composerTop);

  // QA #9: Alumnos en móvil 390×844 sin desborde horizontal y con Conducta + acciones visibles y tocables
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Abrir menú" }).click();
  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("button", { name: "Alumnos", exact: true })
    .click();
  await expect(page.getByRole("region", { name: "Alumnos" })).toBeVisible();

  const mobileMetrics = await page.evaluate(() => {
    const sw = document.documentElement.scrollWidth;
    const cw = document.documentElement.clientWidth;
    const firstRow = document.querySelector(".gp-students-table tbody tr.gp-student-row");
    const conductaCell = firstRow?.querySelector('td[data-label="Conducta"]');
    const actionsCell = firstRow?.querySelector(".gp-student-cell-actions");
    const conductaRect = conductaCell?.getBoundingClientRect();
    const actionsRect = actionsCell?.getBoundingClientRect();
    return {
      sw,
      cw,
      conductaRight: conductaRect?.right ?? 9999,
      conductaWidth: conductaRect?.width ?? 0,
      actionsRight: actionsRect?.right ?? 9999,
      actionsVisible: Boolean(actionsRect && actionsRect.width > 0 && actionsRect.height > 0),
    };
  });
  expect(mobileMetrics.sw).toBeLessThanOrEqual(mobileMetrics.cw);
  expect(mobileMetrics.conductaWidth).toBeGreaterThan(60);
  expect(mobileMetrics.conductaRight).toBeLessThanOrEqual(390);
  expect(mobileMetrics.actionsVisible).toBe(true);
  expect(mobileMetrics.actionsRight).toBeLessThanOrEqual(390);
  await expect(page.locator(".gp-students-table tbody tr").first().getByRole("button", { name: /Editar ficha de/ })).toBeVisible();
  await expect(page.locator(".gp-students-table tbody tr").first().getByRole("button", { name: /Dar de baja a/ })).toBeVisible();
  await expect(page.locator(".gp-students-table tbody tr").first().getByRole("button", { name: /Eliminar a/ })).toBeVisible();

  // QA #7 verificación final tras navegar por varias vistas
  expect(activeConversationHits).toEqual([]);
});
