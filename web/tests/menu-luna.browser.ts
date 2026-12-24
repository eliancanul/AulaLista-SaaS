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

test("si el grupo termina de cargar con el menú abierto, el menú sigue entero en pantalla", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await mount(page, "3.º A", (path) => (/\/groups$/.test(path) ? held : undefined));
  await openMenu(page);
  const before = (await composer(page).boundingBox())!.y;
  release();
  await expect.poll(async () => (await composer(page).boundingBox())!.y).not.toBe(before);
  const box = await menu(page).boundingBox();
  // Queda donde se abriría ahora, no donde cabía antes de moverse el cuadro.
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await openMenu(page);
  expect(box).toEqual(await menu(page).boundingBox());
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

test("volver atrás a Proyectos con la pregunta abierta no traba la app", async ({ page }) => {
  await mount(page, "3.º A");
  await page.getByRole("button", { name: "Proyectos", exact: true }).click();
  await page.getByRole("button", { name: /^Elegir / }).first().click();
  await pick(page, "Planeación");
  await expect(page.getByRole("dialog", { name: "¿Cambiar tu mensaje?" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: /^Proyectos para/ })).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await openSection(page, "Escuela");
});

/** Chat por grupo con respuestas que llegan cuando la prueba lo dice. */
async function heldLuna(page: Page, saved = 0, loading?: Promise<void>) {
  await mount(page, "3.º A");
  let number = saved;
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/agent-chat/**", async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (path.endsWith("/capability")) return route.fulfill({ json: { available: true, model: "sintético" } });
    if (path.endsWith("/channels")) return route.fulfill({ json: { items: [] } });
    const at = "2026-11-22T03:01:00Z";
    const key = decodeURIComponent(path.split("/")[path.split("/").indexOf("channels") + 1]!);
    const channel = {
      id: "ch", channel_key: key, agent_kind: "orchestrator", school_id: key.split(":")[1],
      subject_id: null, subject_name: null, version: number, context_revision: 0, through_turn: 0, context_notes: "",
      summary_topic: "", digest: "", created_at: at, updated_at: at,
    };
    const turn = (n: number, text: string) => ({
      operation_id: crypto.randomUUID(), number: n, context_revision: 0, user_text: text, assistant_text: `Respuesta lista ${n}`,
      state: "succeeded", error_code: null, model: "sintético", delegated_subject_id: null, usage: { input_tokens: 1, output_tokens: 1, estimated_cost_usd: null }, created_at: at,
    });
    if (!path.endsWith("/turns")) await loading;
    if (!path.endsWith("/turns"))
      return route.fulfill({ json: { channel, turns: Array.from({ length: saved }, (_, i) => turn(i + 1, `Mensaje ${i + 1}`)), subject_digests: [], orchestrator_brief: "" } });
    const body = req.postDataJSON();
    await held;
    number += 1;
    await route.fulfill({
      status: 201,
      json: {
        channel: { ...channel, version: number },
        turn: turn(number, body.text),
      },
    });
  });
  await page.reload();
  return release;
}

const say = async (page: Page, text: string) => {
  await composer(page).fill(text);
  await page.keyboard.press("Enter");
};

/** Una petición del menú que espera a que Luna termine de contestar. */
async function slowLuna(page: Page) {
  const release = await heldLuna(page);
  await say(page, "Hola");
  await pick(page, "Planeación");
  await expect(page.getByText("En cuanto Luna termine")).toBeVisible();
  return release;
}

test("con una conversación abierta se llega a Proyectos desde «+» y se vuelve al chat", async ({ page }) => {
  await heldLuna(page, 3);
  await expect(page.getByText("Respuesta lista 3")).toBeInViewport();
  await page.getByRole("button", { name: "Más opciones" }).click();
  await expect(page.getByRole("menuitem")).toHaveCount(8);
  await page.getByRole("menuitem", { name: /^Proyectos/ }).click();
  await expect(page.getByRole("heading", { name: /Proyectos/ }).first()).toBeVisible();
  await page.goBack();
  await expect(page.getByText("Respuesta lista 3")).toBeInViewport();
});

test("la petición en espera no se escribe en otro grupo", async ({ page }) => {
  const release = await slowLuna(page);
  await page.getByRole("button", { name: /^Cambiar grupo activo/ }).click();
  await page.getByRole("option", { name: /^3\.º B/ }).click();
  await expect(page.getByText("En cuanto Luna termine")).toHaveCount(0);
  await expect(composer(page)).toHaveValue("");
  release();
  await page.waitForTimeout(300);
  await expect(composer(page)).toHaveValue("");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("la petición en espera no quita el foco a otro control", async ({ page }) => {
  const release = await slowLuna(page);
  const other = page.getByRole("button", { name: "Opciones del chat", exact: true });
  await other.focus();
  release();
  await expect(composer(page)).toHaveValue(LUNA_REQUESTS[4].message);
  await expect(other).toBeFocused();
});

test("la respuesta de Luna queda debajo de la tarjeta de asistencia que se pidió antes", async ({ page }) => {
  const release = await heldLuna(page);
  release();
  const turns = page.locator(".chat-turn");
  await say(page, "Hola");
  await expect(turns.last()).toContainText("Respuesta lista 1");
  await say(page, "Hoy faltó Mateo");
  await expect(turns.last()).toContainText("Asistencia ·");
  await say(page, "Haz una hoja de sumas");
  await expect(turns).toHaveCount(3);
  await expect(turns.last()).toContainText("Respuesta lista 2");
  await expect(turns.nth(1)).toContainText("Asistencia ·");
  // Cambiar algo en la tarjeta no la mueve.
  await turns.nth(1).getByRole("button", { name: "Retardo" }).first().click();
  await expect(turns.last()).toContainText("Respuesta lista 2");
});

test("lo que se dijo mientras cargaba el chat queda después de lo guardado y antes de lo que sigue", async ({ page }) => {
  let loaded = () => {};
  const release = await heldLuna(page, 2, new Promise<void>((resolve) => (loaded = resolve)));
  release();
  const turns = page.locator(".chat-turn");
  await say(page, "¿Quién faltó hoy?");
  await expect(turns).toHaveCount(1);
  loaded();
  await expect(turns).toHaveCount(3);
  await say(page, "Haz una hoja de sumas");
  await expect(turns.last()).toContainText("Respuesta lista 3");
  await expect(turns.nth(2)).toContainText("¿Quién faltó hoy?");
});

test("una conversación guardada se abre en su último mensaje, también al volver de Escuela", async ({ page }) => {
  await heldLuna(page, 25);
  await expect(page.getByText("Respuesta lista 25")).toBeInViewport();
  await page.getByRole("button", { name: "Escuela", exact: true }).click();
  await expect(page.getByText("Respuesta lista 25")).toBeHidden();
  await page.getByRole("button", { name: "Inicio", exact: true }).click();
  await expect(page.getByText("Respuesta lista 25")).toBeInViewport();
});
