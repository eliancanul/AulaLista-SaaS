import { test, expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";
import { exampleSchoolApi } from "./school-fixtures";
import { openSection } from "./barro-nav";
import { PROJECTS, OWN_PROJECT_MESSAGE, projectMessage } from "../src/acenta/projects";

/** Grupos de ejemplo: 4.º A (sin proyectos, activo al entrar) y 3.º B; `grade` cambia el primero. */
async function mount(page: Page, firstGrade = "4.º A") {
  const identity = {
    principal_id: session.actorId,
    scope_id: session.scopeId,
    recovery_context_id: crypto.randomUUID(),
    csrf_token: "synthetic-projects-csrf",
  };
  const server = new GuidedServer();
  const posts: string[] = [];
  await page.route("**/auth/session", (route) => route.fulfill({ json: identity }));
  await page.route("**/scopes/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "POST") posts.push(url.pathname);
    if (req.method() === "GET" && url.pathname.endsWith("/groups")) {
      const { groups } = exampleSchoolApi();
      groups.items[0]!.grade = firstGrade;
      return route.fulfill({ json: groups });
    }
    const res = await server.transport(url.pathname + url.search, {
      method: req.method(),
      headers: req.headers(),
      body: req.postData(),
    });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() });
  });
  await page.goto("/");
  await expect(page.locator("#chat-message")).toBeVisible();
  return posts;
}

async function switchGroup(page: Page, grade: string) {
  await page.getByRole("button", { name: /^Cambiar grupo activo/ }).click();
  await page.getByRole("option", { name: new RegExp(`^${grade.replace(".", "\\.")}`) }).click();
}

const entry = (page: Page) => page.getByRole("button", { name: "Proyectos", exact: true });
const heading = (page: Page, group: string) => page.getByRole("heading", { level: 1, name: `Proyectos para ${group}` });
const composer = (page: Page) => page.locator("#chat-message");
const caretAtEnd = (page: Page) =>
  composer(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart === el.value.length);
const first = (grade: number) => PROJECTS.find((p) => p.grado === grade)!;

test("un grado sin catálogo no muestra la entrada y el de 3.º sí", async ({ page }) => {
  await mount(page);
  await expect(entry(page)).toHaveCount(0);
  await switchGroup(page, "3.º B");
  await expect(entry(page)).toBeVisible();
});

test("elegir escribe el mensaje, enfoca al final y no envía; con teclado y atrás", async ({ page }) => {
  const posts = await mount(page, "1.º A");
  await entry(page).focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "1.º A")).toBeFocused();
  await expect(page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /^Elegir / }) })).toHaveCount(6);
  await expect(composer(page)).toBeHidden();

  await page.goBack();
  await expect(composer(page)).toBeVisible();
  await expect(entry(page)).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(heading(page, "1.º A")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: `Elegir ${first(1).titulo}` })).toBeFocused();
  const before = posts.length;
  await page.keyboard.press("Enter");

  await expect(composer(page)).toHaveValue(projectMessage(first(1)));
  await expect(composer(page)).toBeFocused();
  expect(await caretAtEnd(page)).toBe(true);
  expect((await composer(page).boundingBox())!.height).toBeGreaterThan(48);
  expect(posts.slice(before).filter((p) => /turns|decision/.test(p))).toEqual([]);
});

test("con algo escrito pregunta antes de cambiarlo; cancelar lo conserva", async ({ page }) => {
  await mount(page, "3.º A");
  await composer(page).fill("Mi borrador");
  await entry(page).click();
  const dialog = page.getByRole("dialog", { name: "¿Cambiar tu mensaje?" });

  await page.getByRole("button", { name: `Elegir ${first(3).titulo}` }).click();
  await dialog.getByRole("button", { name: "Conservar mi mensaje" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(heading(page, "3.º A")).toBeVisible();
  await page.goBack();
  await expect(composer(page)).toHaveValue("Mi borrador");

  await entry(page).click();
  await page.getByRole("button", { name: "Crear uno con lo que vive mi grupo" }).click();
  await dialog.getByRole("button", { name: "Cambiarlo" }).click();
  await expect(composer(page)).toHaveValue(OWN_PROJECT_MESSAGE);
  await expect(composer(page)).toBeFocused();
  expect(await caretAtEnd(page)).toBe(true);
});

test("al cambiar de grupo sin salir del historial no quedan proyectos de otro grado", async ({ page }) => {
  await mount(page, "1.º A");
  await entry(page).click();
  await openSection(page, "Escuela");
  await switchGroup(page, "3.º B");
  await page.goBack();
  await expect(heading(page, "3.º B")).toBeVisible();
  await expect(page.getByRole("button", { name: `Elegir ${first(3).titulo}` })).toBeVisible();

  await openSection(page, "Escuela");
  await switchGroup(page, "1.º A");
  await page.goBack();
  await expect(heading(page, "1.º A")).toBeVisible();
});

test("si el grupo nuevo no tiene catálogo, atrás lleva a Inicio", async ({ page }) => {
  await mount(page);
  await switchGroup(page, "3.º B");
  await entry(page).click();
  await openSection(page, "Escuela");
  await switchGroup(page, "4.º A");
  await page.goBack();
  await expect(composer(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Proyectos para/ })).toHaveCount(0);
  await expect(entry(page)).toHaveCount(0);
});

test("a 320 px no hay desbordes", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mount(page, "3.º A");
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await entry(page).click();
  await expect(heading(page, "3.º A")).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(0);
  for (const button of await page.getByRole("button", { name: /^Elegir / }).all())
    expect((await button.boundingBox())!.height, "«Elegir» en un solo renglón").toBeLessThan(50);
  await page.getByRole("button", { name: `Elegir ${first(3).titulo}` }).click();
  await expect(composer(page)).toBeFocused();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

test("salir de la app y volver no deja «Elegir» sin respuesta", async ({ page }) => {
  await mount(page, "3.º A");
  await entry(page).click();
  await expect(heading(page, "3.º A")).toBeVisible();
  for (const state of ["hidden", "visible"])
    await page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => value === "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
  await expect(heading(page, "3.º A")).toBeVisible();
  await page.getByRole("button", { name: `Elegir ${first(3).titulo}` }).dblclick();
  await expect(composer(page)).toHaveValue(projectMessage(first(3)));
  await expect(composer(page)).toBeFocused();
});

test("dejar Enter pulsado sobre «Elegir» no envía el mensaje", async ({ page }) => {
  await mount(page, "3.º A");
  await entry(page).click();
  const pick = page.getByRole("button", { name: `Elegir ${first(3).titulo}` });
  await pick.focus();
  await page.keyboard.down("Enter");
  await expect(composer(page)).toBeFocused();
  for (let n = 0; n < 5; n += 1) await page.keyboard.down("Enter"); // sin soltar: `repeat`
  await page.keyboard.up("Enter");
  await expect(composer(page)).toHaveValue(projectMessage(first(3)));
  await page.keyboard.press("Enter");
  await expect(composer(page)).toHaveValue("");
});
