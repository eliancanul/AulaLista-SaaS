import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";

const DIST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
};

async function startProdStaticServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer(async (req, res) => {
    try {
      const reqPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
      const filePath = path.resolve(DIST_DIR, rel);
      if (!filePath.startsWith(DIST_DIR)) {
        res.writeHead(403).end();
        return;
      }
      const data = await readFile(filePath);
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
      res.end(data);
    } catch {
      try {
        const index = await readFile(path.join(DIST_DIR, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(index);
      } catch {
        res.writeHead(404).end("dist not built");
      }
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not bind static server");
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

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
    email: "docente.sintetico@example.test",
    chatAvailable: false,
  });
  const accountBtn = page.getByRole("button", { name: "Menú de cuenta" });
  await expect(accountBtn).toContainText("Docente Sintetico");
  await expect(accountBtn).toContainText("DS");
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

test("Bloqueante 3 · Una sola instancia del asistente Barro (sin duplicar escuelas al navegar) y aviso con Reintentar si falla /schools", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const prod = await startProdStaticServer();
  try {
    const identity = {
      principal_id: session.actorId,
      scope_id: session.scopeId,
      recovery_context_id: crypto.randomUUID(),
      csrf_token: "synthetic-onboarding-qa-csrf",
      email: "docente.sintetico@example.test",
    };
    let failSchoolsLoad = true;
    let schoolPosts = 0;

    await page.route("**/auth/session", (route) => route.fulfill({ json: identity }));
    await page.route("**/scopes/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      const rawBody = req.postData();
      const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : undefined;

      if (url.pathname.endsWith("/chat-capability")) {
        await route.fulfill({ status: 200, json: { available: false } });
        return;
      }
      if (url.pathname.endsWith("/schools") && method === "GET") {
        if (failSchoolsLoad) {
          await route.fulfill({ status: 503, json: { detail: "unavailable" } });
          return;
        }
        await route.fulfill({ status: 200, json: { items: [] } });
        return;
      }
      if (url.pathname.endsWith("/groups") && method === "GET") {
        await route.fulfill({ status: 200, json: { items: [] } });
        return;
      }
      if (url.pathname.endsWith("/workspace-selection")) {
        await route.fulfill({
          status: 200,
          json: { group_id: null, subject_id: null, agent_mode: "orchestrator", revision: 0 },
        });
        return;
      }
      if (url.pathname.endsWith("/schools") && method === "POST") {
        schoolPosts += 1;
        const id = req.headers()["idempotency-key"] ?? crypto.randomUUID();
        await route.fulfill({
          status: 201,
          json: { id, name: String(body?.name ?? ""), shift: String(body?.shift ?? "Matutino"), color: "#964e3b", revision: 1 },
        });
        return;
      }
      if (url.pathname.endsWith("/groups") && method === "POST") {
        const id = req.headers()["idempotency-key"] ?? crypto.randomUUID();
        await route.fulfill({
          status: 201,
          json: {
            id,
            school_id: String(body?.school_id ?? ""),
            grade: String(body?.grade ?? ""),
            name: String(body?.name ?? ""),
            revision: 1,
            subjects: [],
          },
        });
        return;
      }
      await route.fulfill({ status: 200, json: { items: [] } });
    });

    await page.goto(prod.url);
    // 1. Con error en /schools NO aparece el asistente; aparece el aviso con «Reintentar»
    await expect(page.getByRole("alert")).toContainText("No pudimos cargar tus escuelas");
    await expect(page.locator(".ob-wizard")).toHaveCount(0);

    // 2. Al reintentar y responder 200 con 0 escuelas, aparece UNA sola instancia del asistente en Paso 1
    failSchoolsLoad = false;
    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.locator(".ob-wizard")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Tu escuela y grupo" })).toBeVisible();
    // El compositor general de Luna sigue disponible en reposo antes de iniciar Paso 1
    await expect(page.getByLabel("Mensaje para Luna", { exact: true })).toBeVisible();

    // 3. Completar Paso 1 en Luna -> avanza a Paso 2
    await page.getByLabel("Nombre de la escuela").fill("Primaria Reforma");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: "Ciclo escolar y trimestres" })).toBeVisible();
    expect(schoolPosts).toBe(1);

    // 4. Navegar a Alumnos y Bitácora tras Paso 1 -> conserva Paso 2 y NUNCA abre otro Paso 1 vacío
    const nav = page.getByRole("navigation", { name: "Secciones" });
    await nav.getByRole("button", { name: "Alumnos", exact: true }).click();
    await expect(page.locator(".ob-wizard")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Ciclo escolar y trimestres" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Tu escuela y grupo" })).toHaveCount(0);

    await nav.getByRole("button", { name: "Bitácora", exact: true }).click();
    await expect(page.locator(".ob-wizard")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Ciclo escolar y trimestres" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Tu escuela y grupo" })).toHaveCount(0);
    expect(schoolPosts).toBe(1);
  } finally {
    await prod.close();
  }
});
