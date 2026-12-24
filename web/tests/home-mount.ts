import { expect, type Page } from "@playwright/test";
import { GuidedServer } from "./guided-server";
import { session } from "./acenta-fixtures";
import { exampleSchoolApi } from "./school-fixtures";

/** Grupos de ejemplo: 4.º A (sin proyectos, activo al entrar) y 3.º B; `grade` cambia el primero. */
export async function mount(
  page: Page,
  firstGrade = "4.º A",
  /** Retiene la respuesta de una ruta hasta que se cumpla la promesa. */
  hold: (path: string) => Promise<void> | undefined = () => undefined,
) {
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
    await hold(url.pathname);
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
