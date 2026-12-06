import { expect, test, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";

async function mountApp(page: Page) {
  const identity = {
    principal_id: session.actorId,
    scope_id: session.scopeId,
    recovery_context_id: crypto.randomUUID(),
    csrf_token: "synthetic-b4-csrf",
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

test.describe("Bloque 4 · Ficha de grupo (#160), Informe de rezago (#161) y Documentos sin marca (#162)", () => {
  test("flujo completo de Ficha de grupo (#160) e Informe de rezago (#161) sin marca (#162) en 1440px y 390px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mountApp(page);

    const composer = page.locator("#chat-message");
    await expect(composer).toBeVisible();

    // 1. Ficha de grupo de zona por chat (#160)
    await composer.fill("Arma la ficha de grupo");
    await composer.press("Enter");

    const fichaCard = page.locator(".luna-card", { hasText: "Ficha de grupo · Zona escolar" }).first();
    await expect(fichaCard).toBeVisible();
    await expect(fichaCard.locator(".luna-ficha-tile")).toHaveCount(18);
    await expect(fichaCard).toContainText("Oculto por privacidad (opt-in)");

    // Cambiar momento CTE a Abr–may: usa sus propios datos de m2 (27 alfabéticos · 3 en proceso)
    await fichaCard.getByRole("tab", { name: "Abr–may" }).click();
    await expect(fichaCard).toContainText("27 alfabéticos · 3 en proceso");

    // Cambiar momento CTE a Junio: no cae a octubre, pide niveles de escritura de Junio
    await fichaCard.getByRole("tab", { name: "Junio" }).click();
    await expect(fichaCard).toContainText("Faltan niveles de escritura (Junio)");

    // Capturar Expresión oral en línea (Producción y Cálculo ya salen de Alumnos; avanza el progreso)
    const beforeProgress = await fichaCard.locator(".luna-ficha-progress").innerText();
    await fichaCard.getByLabel("Expresión oral · Requiere apoyo").fill("4");
    await expect(fichaCard.locator(".luna-ficha-progress")).not.toHaveText(beforeProgress);

    // Expandir ficha completa: promedio 1–4 de apoyo, tabla manual 5–10, alumnos en riesgo y dimensiones
    await fichaCard.getByRole("button", { name: "Ver ficha completa" }).click();
    await expect(fichaCard).toContainText("Calificaciones por campo formativo (3.er trimestre)");
    await expect(fichaCard).toContainText("Prom. niveles (1–4 · apoyo)");
    await expect(fichaCard).toContainText("nunca se convierte automáticamente");
    await expect(fichaCard).toContainText("Alumnos en riesgo y apoyo requerido");
    // En defaultSchoolYear, abril–mayo cae en el 3.er periodo (2027-03-15..2027-07-16)
    await fichaCard.getByRole("tab", { name: "Abr–may" }).click();
    await expect(fichaCard).toContainText("Calificaciones por campo formativo (3.er trimestre)");
    await fichaCard.getByRole("tab", { name: "Oct–nov" }).click();
    await expect(fichaCard).toContainText("Calificaciones por campo formativo (1.er trimestre)");
    await fichaCard.getByLabel("Lenguajes rango 9 a 10").fill("14");
    await fichaCard.getByLabel("Acciones · Dimensión Aprendizaje").fill("Lectura guiada en parejas");

    // Vaciar el apoyo de un alumno en riesgo mantiene el campo vacío (no regresa al texto por defecto)
    const firstRiskInput = fichaCard.locator(".luna-risk-item input").first();
    await firstRiskInput.fill("");
    await expect(firstRiskInput).toHaveValue("");

    // Copiar devuelve feedback inmediato
    await fichaCard.getByRole("button", { name: "Copiar" }).click();
    await expect(fichaCard.getByRole("button", { name: "Copiado" })).toBeVisible();

    // 2. Informe de rezago por chat (#161)
    await composer.fill("Informe de rezago de diciembre");
    await composer.press("Enter");

    const rezagoCard = page.locator(".luna-card", { hasText: "Informe de rezago · diciembre" }).first();
    await expect(rezagoCard).toBeVisible();
    await expect(rezagoCard.locator(".luna-paper-sheet")).toContainText("Informe de rezago académico");
    await expect(rezagoCard.locator(".luna-paper-sheet")).toContainText("Lectura");
    await expect(rezagoCard.locator(".luna-paper-sheet")).toContainText("Escritura");
    await expect(rezagoCard.locator(".luna-paper-sheet")).toContainText("Matemáticas");
    await expect(rezagoCard.locator(".luna-paper-sheet")).toContainText("Anexo 4 · Sumas con llevar");
    await expect(rezagoCard.locator(".luna-paper-sheet")).toContainText("Socioemocional y convivencia");
    await expect(rezagoCard.locator(".luna-paper-sheet")).toContainText("Asistencia y factores familiares");
    await expect(rezagoCard.locator(".luna-rezago-sources")).toContainText("De dónde salió cada dato");

    // Ninguna mención de Acenta/AulaLista en la hoja del informe
    const paperText = await rezagoCard.locator(".luna-paper-sheet").innerText();
    expect(paperText).not.toMatch(/acenta|aulalista/i);

    // Tocar cita [3] resalta fuente 3 (anexo más reciente de Matemáticas) y llenar huecos editables en ocre
    await rezagoCard.getByRole("button", { name: "Ver fuente 3" }).click();
    await expect(rezagoCard.locator(".luna-source-item.is-active")).toContainText("Anexo 4 · Sumas con llevar");
    await rezagoCard.getByLabel("Resultado de cálculo mental").fill("5 alumnos requieren apoyo en cálculo mental.");
    await rezagoCard.getByLabel("Factores familiares").fill("Traslado escolar largo; familia comprometida.");

    // 3. Sin desborde horizontal en 1440px y 390px (tema oscuro y claro)
    const checkNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `Sin desborde horizontal en ${label}`).toBeLessThanOrEqual(2);
    };

    await checkNoOverflow("Luna 1440 oscuro");

    // Cambiar a modo claro desde el menú de cuenta
    await page.locator(".barro-account-trigger").click();
    await page.locator(".barro-account-menu").getByRole("button", { name: /Claro/i }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await checkNoOverflow("Luna 1440 claro");

    // Probar 390×844 (móvil) con Ficha e Informe de rezago abiertos
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(150);
    await checkNoOverflow("Luna 390 con Ficha y Rezago");
  });
});
