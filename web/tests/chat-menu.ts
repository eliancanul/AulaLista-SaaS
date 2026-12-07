import type { Page } from "@playwright/test";

// «Revisar contexto», «Planear» y «Consultar archivo anterior» viven en el menú «···» del chat (Spec 0017).
export const chatMenu = (page: Page) => page.getByRole("button", { name: "Opciones del chat", exact: true });

export async function openChatMenuItem(page: Page, name: string) {
  await chatMenu(page).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
