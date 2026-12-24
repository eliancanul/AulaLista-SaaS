import { test, expect, type Page } from "@playwright/test";
import { mount } from "./home-mount";
import { openSection } from "./barro-nav";
import { LUNA_REQUESTS, TOPIC } from "../src/acenta/luna-requests";

const composer = (page: Page) => page.locator("#chat-message");
const menu = (page: Page) => page.getByRole("menu", { name: "Acciones rápidas" });
const openMenu = (page: Page) => page.getByRole("button", { name: "Más opciones" }).click();
const pick = async (page: Page, label: string) => {
  await openMenu(page);
  await menu(page).getByRole("menuitem", { name: label }).click();
};
const selected = (page: Page) =>
  composer(page).evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd));

for (const [width, height] of [[1280, 720], [1280, 560], [390, 844], [390, 500], [320, 480]] as const)
  test(`el menú cabe entero en ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await mount(page, "3.º A");
    await openMenu(page);
    const box = (await menu(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const items = menu(page).getByRole("menuitem");
    await expect(items).toHaveCount(8);
    // La primera y la última se alcanzan; si hace falta, desplazando el menú.
    for (const item of [items.first(), items.last()]) {
      await item.scrollIntoViewIfNeeded();
      const row = (await item.boundingBox())!;
      expect(row.y).toBeGreaterThanOrEqual(box.y - 1);
      expect(row.y + row.height).toBeLessThanOrEqual(box.y + box.height + 1);
    }
  });

test("elegir escribe la petición con el tema seleccionado y no la envía sin tema", async ({ page }) => {
  await mount(page, "3.º A");
  await pick(page, "Hoja de ejercicios");
  await expect(menu(page)).toHaveCount(0);
  await expect(composer(page)).toHaveValue(LUNA_REQUESTS[0].message);
  await expect(composer(page)).toBeFocused();
  expect(await selected(page)).toBe(TOPIC);

  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Escribe el tema donde dice/)).toBeVisible();
  await expect(composer(page)).toHaveValue(LUNA_REQUESTS[0].message);
  expect(await selected(page)).toBe(TOPIC);

  await page.keyboard.type("sumas de dos cifras");
  await expect(composer(page)).toHaveValue("Hazme una hoja de ejercicios de sumas de dos cifras");
  await expect(page.getByText(/Escribe el tema donde dice/)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(composer(page)).toHaveValue("");
  await expect(page.getByText("Hazme una hoja de ejercicios de sumas de dos cifras")).toBeVisible();
});

test("una petición sin tocar se cambia sin preguntar; lo escrito por la docente no", async ({ page }) => {
  await mount(page, "3.º A");
  const dialog = page.getByRole("dialog", { name: "¿Cambiar tu mensaje?" });
  await pick(page, "Planeación");
  await pick(page, "Juego para repasar");
  await expect(dialog).toHaveCount(0);
  await expect(composer(page)).toHaveValue(LUNA_REQUESTS[1].message);
  expect(await selected(page)).toBe(TOPIC);

  await composer(page).fill("Mi borrador");
  await pick(page, "Lectura con preguntas");
  await dialog.getByRole("button", { name: "Conservar mi mensaje" }).click();
  await expect(composer(page)).toHaveValue("Mi borrador");
  await pick(page, "Lectura con preguntas");
  await dialog.getByRole("button", { name: "Cambiarlo" }).click();
  await expect(composer(page)).toHaveValue(LUNA_REQUESTS[2].message);
  await expect(composer(page)).toBeFocused();
  expect(await selected(page)).toBe(TOPIC);
});

test("Anexos y Herramientas piden a Luna en lugar de llenar una plantilla", async ({ page }) => {
  await mount(page, "3.º A");
  await openSection(page, "Documentos");
  await page.getByRole("tab", { name: "Anexos" }).or(page.getByRole("button", { name: "Anexos", exact: true })).or(page.getByRole("radio", { name: "Anexos" })).first().click();
  await page.getByRole("button", { name: "Pedir una ficha a Luna" }).click();
  await expect(composer(page)).toHaveValue(LUNA_REQUESTS[0].message);
  await expect(composer(page)).toBeFocused();
  expect(await selected(page)).toBe(TOPIC);

  await composer(page).fill("");
  await openSection(page, "Documentos");
  await page.getByRole("button", { name: "Herramientas", exact: true }).click();
  await page.getByRole("tab", { name: "Juegos y repaso" }).click();
  await page.getByRole("button", { name: "Memorama", exact: true }).click();
  await expect(composer(page)).toHaveValue(`Hazme un memorama de ${TOPIC}`);
  await expect(composer(page)).toBeFocused();
  expect(await selected(page)).toBe(TOPIC);
});

test("salir con la pregunta abierta la cierra; conservar devuelve el foco al cuadro", async ({ page }) => {
  await mount(page, "3.º A");
  await composer(page).fill("Mi borrador");
  await openSection(page, "Documentos");
  await page.getByRole("button", { name: "Herramientas", exact: true }).click();
  await page.getByRole("tab", { name: "Juegos y repaso" }).click();
  await page.getByRole("button", { name: "Memorama", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "¿Cambiar tu mensaje?" });
  await expect(dialog).toBeVisible();
  await openSectionBehind(page);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await openSection(page, "Escuela");
  await openSection(page, "Inicio");
  await expect(composer(page)).toHaveValue("Mi borrador");

  await pick(page, "Planeación");
  await dialog.getByRole("button", { name: "Conservar mi mensaje" }).click();
  await expect(composer(page)).toBeFocused();
});

/** Atrás hasta salir de Inicio: el historial puede pasar antes por el panel. */
async function openSectionBehind(page: Page) {
  for (let n = 0; n < 4 && (await composer(page).isVisible()); n += 1) {
    await page.goBack();
    await page.waitForTimeout(100);
  }
  await expect(composer(page)).toBeHidden();
}

test("pedir una rúbrica nueva no abre una guardada para calificar", async ({ page }) => {
  await mount(page, "3.º A");
  await pick(page, "Rúbrica o lista de cotejo");
  await page.keyboard.type("una exposición oral");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Hazme una rúbrica o lista de cotejo para evaluar una exposición oral")).toBeVisible();
  await expect(page.getByText("proyecto del huerto")).toHaveCount(0);
});

for (const [width, height] of [[1280, 560], [390, 560], [320, 480]] as const)
  test(`en una conversación con varias líneas la barra no tapa el menú a ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await mount(page, "3.º A");
    await composer(page).fill("Hoy faltó Mateo");
    await page.keyboard.press("Enter");
    await expect(composer(page)).toHaveValue("");
    await composer(page).fill("a\nb\nc\nd\ne\nf\ng");
    await openMenu(page);
    const bar = (await page.locator(".barro-topbar").boundingBox())!;
    const box = (await menu(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  });
