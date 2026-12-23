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

test("Bloque 3 (#151–#154 + Importar): tarjetas 6 estados, desambiguación sin confirmar, Tab, +, teclado 1-4, split y offline", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mountLuna(page);

  const composer = page.locator("#chat-message");

  // 1. Composer Tab autocomplete (chat/11)
  await composer.fill("Hoy faltaron Mateo y Xi");
  await expect(page.getByRole("listbox", { name: "Sugerencias de alumnos" })).toBeVisible();
  await composer.press("Tab");
  await expect(composer).toHaveValue("Hoy faltaron Mateo y Ximena ");

  // 2. Attendance with ambiguous «Sofía» -> applied immediately in ochre, NO confirmation buttons!
  await composer.fill("Hoy faltaron Mateo y Sofía");
  await composer.press("Enter");
  const attCard = page.locator(".luna-card").first();
  await expect(attCard).toBeVisible();
  await expect(attCard.getByText("Sugerencia aplicada")).toBeVisible();
  await expect(attCard.getByRole("button", { name: "Cambiar alumno" })).toBeVisible();
  // Verify NO confirmation buttons exist (Decision 9) and NO Deshacer on card with direct controls
  await expect(attCard.getByRole("button", { name: /^Sí$|^Aplicar cambios$|^Cancelar$/ })).toHaveCount(0);
  await expect(attCard.getByRole("button", { name: /^Deshacer/ })).toHaveCount(0);

  // Swap ambiguous student via «Cambiar alumno»
  await attCard.getByRole("button", { name: "Cambiar alumno" }).click();
  await attCard.getByRole("button", { name: /Usar N\.º/ }).first().click();
  await expect(attCard.getByText(/Corregido/)).toBeVisible();

  // 3. Correction by chat dims previous card as «Versión anterior · ver abajo»
  await composer.fill("Mateo sí vino");
  await composer.press("Enter");
  await expect(attCard).toHaveClass(/state-replaced/);
  await expect(attCard.getByText("Versión anterior · ver abajo")).toBeVisible();

  // 4. Side-by-side «Abrir en Bitácora» keeps chat & composer mounted; Esc closes it
  await page.locator(".luna-card").nth(1).getByRole("button", { name: "Abrir en Bitácora" }).click();
  const sidePanel = page.getByRole("complementary", { name: "Panel lateral" });
  await expect(sidePanel.getByRole("tab", { name: "Bitácora" })).toHaveAttribute("aria-selected", "true");
  await expect(composer).toBeVisible();
  // El contexto del grupo es otra pestaña; cada una se cierra por separado.
  await page.getByRole("button", { name: "Más opciones" }).click();
  await page.getByRole("menuitem", { name: /Contexto de mi grupo/ }).click();
  await expect(sidePanel.getByRole("tab")).toHaveCount(2);
  // Pedirlo otra vez con otra pestaña al frente vuelve a la suya.
  await sidePanel.getByRole("tab", { name: "Bitácora" }).click();
  await page.getByRole("button", { name: "Más opciones" }).click();
  await page.getByRole("menuitem", { name: /Contexto de mi grupo/ }).click();
  const contextTab = sidePanel.getByRole("tab", { name: "Contexto del chat" });
  await expect(contextTab).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#workspace-panel-title")).toBeFocused();
  // Esc cierra la pestaña que se ve, no la del contexto.
  await sidePanel.getByRole("tab", { name: "Bitácora" }).click();
  await page.keyboard.press("Escape");
  await expect(sidePanel.getByRole("tab")).toHaveText(["Contexto del chat"]);
  await page.locator(".luna-card").nth(1).getByRole("button", { name: "Abrir en Bitácora" }).click();
  await sidePanel.getByRole("button", { name: "Cerrar panel" }).click();
  await expect(sidePanel.getByRole("tab")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(sidePanel).toHaveCount(0);

  // 5. Rubric in chat (#153) with keyboard 1–4
  await composer.fill("Califica el periódico mural");
  await composer.press("Enter");
  const rubricCard = page.locator(".luna-card").last();
  await expect(rubricCard.getByText(/Teclas 1–4/)).toBeVisible();
  const graderBox = rubricCard.locator(".luna-body");
  await graderBox.focus();
  await page.keyboard.press("4");
  await expect(rubricCard.getByText(/Alumno 2 de/)).toBeVisible();

  // 6. Query (#154): Solo consulta, source, 80% threshold, zero USAER/BAP
  await composer.fill("¿Quién lleva más faltas?");
  await composer.press("Enter");
  const queryCard = page.locator(".luna-card").last();
  await expect(queryCard.getByText("Solo consulta")).toBeVisible();
  await expect(queryCard.getByText(/Fuente: Bitácora/)).toBeVisible();
  await expect(queryCard.getByText(/80 %/)).toBeVisible();
  expect(await queryCard.textContent()).not.toMatch(/usaer|bap/i);

  // 7. Instant printer settings (#154): applies immediately + Revertir (NO confirmation!)
  await composer.fill("2 copias, a las 7");
  await composer.press("Enter");
  const settingsCard = page.locator(".luna-card").last();
  await expect(settingsCard.getByText("Sugerencia aplicada")).toBeVisible();
  await expect(settingsCard.getByRole("button", { name: "Revertir" })).toBeVisible();
  await expect(settingsCard.getByRole("button", { name: /Aplicar cambios|Cancelar/ })).toHaveCount(0);
  await settingsCard.getByRole("button", { name: "Revertir" }).click();
  await expect(settingsCard.getByText(/Ajuste revertido/)).toBeVisible();

  // 8. Limits response (#154) + aria-live="polite" announcement
  await composer.fill("Manda un WhatsApp a los papás");
  await composer.press("Enter");
  await expect(page.getByText(/No puedo enviar mensajes a familias/i).first()).toBeVisible();
  await expect(page.locator('[role="status"][aria-live="polite"]')).toContainText(
    /No puedo enviar mensajes a familias/i,
  );

  // 9. Importar planeación with calendar collision + Deshacer (card without direct controls)
  await composer.fill("Importar planeación choca con calendario");
  await composer.press("Enter");
  const importCard = page.locator(".luna-card").last();
  await expect(importCard.getByRole("button", { name: "Cambiar día" })).toBeVisible();
  const undoBtn = importCard.getByRole("button", { name: /^Deshacer/ });
  await expect(undoBtn).toBeVisible();
  await undoBtn.click();
  await expect(importCard.getByText("Deshecho")).toBeVisible();

  // 10. Grouped «+» menu opens a card without typing (chat/12)
  await page.getByRole("button", { name: "Más opciones" }).click();
  const menu = page.getByRole("menu", { name: "Acciones rápidas" });
  await expect(menu.getByText("Registrar hoy")).toBeVisible();
  await expect(menu.getByText("Evaluar")).toBeVisible();
  await expect(menu.getByText("Documentos")).toBeVisible();
  await menu.getByRole("menuitem", { name: /Lista de cotejo/ }).click();
  await expect(page.locator(".luna-card").last().getByRole("heading", { name: /Lista de cotejo/ })).toBeVisible();

  // 11. Offline queue in memory (zero localStorage/sessionStorage writes) + auto-retry online
  await context.setOffline(true);
  await composer.fill("Diego llegó tarde");
  await composer.press("Enter");
  const pendingCard = page.locator(".luna-card").last();
  await expect(pendingCard.getByText("Pendiente de enviar")).toBeVisible();
  await expect(pendingCard.getByRole("button", { name: "Reintentar ahora" })).toBeVisible();
  const storageCounts = await page.evaluate(() => [localStorage.length, sessionStorage.length]);
  expect(storageCounts).toEqual([0, 0]);

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(pendingCard.getByText(/Guardado/)).toBeVisible();

  // 12. Mobile 390×844 compact card + Revisar bottom sheet with >=44px touch targets (chat/13)
  await page.setViewportSize({ width: 390, height: 844 });
  const reviewBtn = page.locator(".luna-mobile-review-btn").last();
  await expect(reviewBtn).toBeVisible();
  await reviewBtn.click();
  const sheet = page.getByRole("dialog", { name: /Revisar asistencia/ });
  await expect(sheet).toBeVisible();
  const sheetBtnHeight = await sheet
    .locator(".luna-seg.is-sheet button")
    .first()
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(sheetBtnHeight).toBeGreaterThanOrEqual(44);
  await sheet.getByRole("button", { name: "Listo" }).click();
  await expect(sheet).toHaveCount(0);

  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(mobileOverflow).toBe(false);
});
