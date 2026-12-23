import { expect, type Page } from "@playwright/test";

export type Section = "Inicio" | "Escuela" | "Bitácora" | "Alumnos" | "Evaluar" | "Entrega del mes" | "Documentos";

/** Llega a una sección como lo hace un docente: por Inicio o Escuela y sus tarjetas (spec 0020). */
export async function openSection(page: Page, section: Section) {
  const nav = page.getByRole("navigation", { name: "Secciones" });
  if (section === "Inicio") {
    await nav.getByRole("button", { name: "Inicio", exact: true }).click();
    return;
  }
  await nav.getByRole("button", { name: "Escuela", exact: true }).click();
  const school = page.getByRole("region", { name: "Escuela", exact: true });
  await expect(school).toBeVisible();
  if (section === "Escuela") return;
  if (section === "Entrega del mes") {
    await school.getByRole("button", { name: "Revisar entrega" }).click();
  } else if (section === "Documentos") {
    await school.getByRole("button", { name: /^(Abrir documentos|Ver los \d+ documentos)$/ }).click();
  } else {
    await school.getByRole("button", { name: /^Lista y calificaciones/ }).click();
    if (section !== "Bitácora") {
      await page
        .getByRole("group", { name: "Lista y calificaciones" })
        .getByRole("button", { name: section, exact: true })
        .click();
    }
  }
}
