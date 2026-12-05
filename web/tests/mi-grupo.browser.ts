// Smoke del prototipo «Mi grupo»: recorre cada pantalla del harness con teclado y ratón.
import { expect, test, type Page } from "@playwright/test";

const shots = process.env.MI_GRUPO_EVIDENCE_DIR;
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const nav = (page: Page) => page.getByRole("complementary", { name: "Navegación principal" });

test.use({ viewport: { width: 1440, height: 900 }, locale: "es-MX" });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/tests/mi-grupo.html");
  await expect(page.getByRole("heading", { level: 1, name: "Asistencia" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  test.info().annotations.push({ type: "errors", description: errors.join("\n") });
});

test("sidebar del prototipo: Mi grupo, Evaluar y Entrega; sin plan ni uso", async ({ page }) => {
  for (const label of ["Inicio", "Bitácora", "Alumnos", "Ciclo escolar", "Evaluar", "Entrega del mes", "Mis recursos"])
    await expect(nav(page).getByRole("button", { name: label, exact: true })).toBeVisible();
  await expect(page.getByText("Plan y uso")).toHaveCount(0);
  await expect(page.getByText("Mi plan")).toHaveCount(0);
  await expect(page.getByText("Uso", { exact: true })).toHaveCount(0);
});

test("bitácora: asistencia, participación, anexos y conducta", async ({ page }) => {
  await expect(page.getByText("27 asistieron")).toBeVisible();
  await shot(page, "02-bitacora-asistencia");
  const row = page.getByRole("row", { name: /Acosta Ruiz, Mateo/ });
  const monthAbsences = row.getByRole("cell").nth(4);
  const before = Number(await monthAbsences.textContent());
  await row.getByRole("button", { name: "No asistió" }).press("Enter");
  await expect(page.getByText("26 asistieron")).toBeVisible();
  await expect(monthAbsences).toHaveText(String(before + 1));

  await page.getByRole("button", { name: "Participación", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Participación" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Acosta Ruiz, Mateo/ })).toHaveCount(0);
  const plus = page.getByRole("button", { name: "Sumar una participación a Beltrán Soto, Valeria" });
  const value = page.getByRole("row", { name: /Beltrán Soto, Valeria/ }).locator(".gp-counter-value");
  const start = Number(await value.textContent());
  await plus.click();
  await expect(value).toHaveText(String(start + 1));
  await shot(page, "03-bitacora-participacion");

  await page.getByRole("button", { name: "Anexos", exact: true }).click();
  await expect(page.getByRole("button", { name: "Acosta Ruiz, Mateo: No asistió" })).toBeDisabled();
  await page.getByRole("button", { name: "Sumas con llevar" }).click();
  await page.getByRole("button", { name: "✓ Todos cumplieron" }).click();
  await page.getByRole("button", { name: "Beltrán Soto, Valeria: Cumplió" }).click();
  await expect(page.getByRole("button", { name: "Beltrán Soto, Valeria: No cumplió" })).toBeVisible();
  await page.getByRole("button", { name: "+ Agregar anexo de hoy" }).click();
  const dialog = page.getByRole("dialog", { name: "Agregar anexo" });
  await dialog.getByLabel("Título").fill("Lectura en voz alta");
  await dialog.getByLabel("Materia").selectOption("Español");
  await dialog.getByRole("button", { name: "Agregar" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Lectura en voz alta" })).toBeVisible();
  await page.getByRole("button", { name: "Partes de la planta" }).click();
  await shot(page, "05a-anexos-del-dia");

  await page.getByRole("button", { name: "Resumen", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Anexos · Resumen" })).toBeVisible();
  const columns = await page.locator(".gp-col .gp-table thead th").count();
  expect(columns).toBe(6); // una fila por alumno, sin columnas por anexo
  await shot(page, "05b-anexos-resumen");
  await page.getByRole("button", { name: "Día", exact: true }).click();

  await page.getByRole("button", { name: "Conducta", exact: true }).click();
  await page.getByLabel("Alumno", { exact: true }).last().selectOption({ label: "Domínguez Paz, Leonardo" });
  await page.getByLabel("Qué pasó").fill("Olvidó la libreta.");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Olvidó la libreta.")).toBeVisible();
  await shot(page, "04-bitacora-conducta");

  // Lo capturado se conserva al navegar entre pantallas.
  await nav(page).getByRole("button", { name: "Alumnos", exact: true }).click();
  await nav(page).getByRole("button", { name: "Bitácora", exact: true }).click();
  await expect(page.getByText("Olvidó la libreta.")).toBeVisible();
  await page.getByRole("button", { name: "Asistencia", exact: true }).click();
  await expect(page.getByText("26 asistieron")).toBeVisible();
});

test("alumnos: alta y baja conservan el historial", async ({ page }) => {
  await nav(page).getByRole("button", { name: "Alumnos", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "4.º A · Alumnos" })).toBeVisible();
  await shot(page, "01-grupo-alumnos");
  await page.getByRole("button", { name: "+ Agregar alumno" }).click();
  const add = page.getByRole("dialog", { name: "Agregar alumno" });
  await add.getByLabel("Apellidos").fill("Ruiz Campos");
  await add.getByLabel("Nombre(s)").fill("Tadeo");
  await add.getByRole("button", { name: "Agregar" }).click();
  await expect(page.getByRole("row", { name: /31 Ruiz Campos, Tadeo/ })).toBeVisible();
  await page.getByRole("button", { name: "Dar de baja a Estrada Luna, Regina" }).click();
  await page.getByRole("dialog", { name: "Dar de baja" }).getByRole("button", { name: "Dar de baja" }).click();
  await expect(page.getByRole("table", { name: "Alumnos dados de baja" }).getByText("Estrada Luna, Regina")).toBeVisible();
  await nav(page).getByRole("button", { name: "Bitácora", exact: true }).click();
  await expect(page.getByRole("row", { name: /Estrada Luna, Regina/ })).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Ruiz Campos, Tadeo/ })).toBeVisible();
  await nav(page).getByRole("button", { name: "Entrega del mes" }).click();
  await expect(page.getByLabel("Vista previa").getByText("Estrada Luna, Regina")).toBeVisible(); // noviembre
});

test("ciclo escolar: días sin clase y trimestres editables", async ({ page }) => {
  await nav(page).getByRole("button", { name: "Ciclo escolar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Ciclo escolar 2026/ })).toBeVisible();
  await shot(page, "11-ciclo-escolar-periodos");
  // Marcar el 3 dic como CTE lo saca de la captura: la bitácora vuelve al día de clase anterior.
  await page.getByRole("button", { name: "Jueves 3 de diciembre: día de clase" }).click();
  await nav(page).getByRole("button", { name: "Bitácora", exact: true }).click();
  await expect(page.getByText("Miércoles 2 de diciembre")).toBeVisible();
  await nav(page).getByRole("button", { name: "Ciclo escolar" }).click();
  await page.getByRole("button", { name: "Jueves 3 de diciembre: CTE" }).click();
  await page.getByRole("button", { name: "Jueves 3 de diciembre: Vacaciones" }).click();
  await page.getByRole("button", { name: "Jueves 3 de diciembre: Festivo" }).click();
  await expect(page.getByRole("button", { name: "Jueves 3 de diciembre: día de clase" })).toBeVisible();

  // Mover el fin del T1 cambia lo que muestra el filtro por trimestre.
  await nav(page).getByRole("button", { name: "Bitácora", exact: true }).click();
  await page.getByRole("button", { name: "Anexos", exact: true }).click();
  await page.getByRole("button", { name: "Resumen", exact: true }).click();
  await page.getByRole("button", { name: "2.º trimestre" }).click();
  const count = page.locator(".gp-aside .gp-card-title .gp-muted");
  const before = Number(await count.textContent());
  expect(before).toBeGreaterThan(0);
  await nav(page).getByRole("button", { name: "Ciclo escolar" }).click();
  await page.getByLabel("Fin del 1.er trimestre").fill("2026-12-04");
  await page.getByLabel("Inicio del 2.º trimestre").fill("2026-12-07");
  await nav(page).getByRole("button", { name: "Bitácora", exact: true }).click();
  await expect(page.getByRole("button", { name: "1.er trimestre" })).toBeVisible();
  await page.getByRole("button", { name: "1.er trimestre" }).click();
  await expect(count).not.toHaveText(String(before));
});

test("evaluar: crear rúbrica con dos campos, calificar y ver totales; reportes en pausa", async ({ page }) => {
  await nav(page).getByRole("button", { name: "Evaluar" }).click();
  await page.getByRole("button", { name: "+ Nueva rúbrica" }).click();
  await page.getByRole("button", { name: "Lectura de textos narrativos" }).click();
  await page.getByRole("button", { name: "Ciclo del agua" }).click();
  const humano = page.locator(".gp-field-humano");
  await humano.getByRole("button", { name: "+ Agregar contenido" }).click();
  await page.getByLabel("Nuevo contenido de De lo humano y lo comunitario").fill("Trabajo en equipo");
  await page.getByLabel("Nuevo contenido de De lo humano y lo comunitario").press("Enter");
  await expect(humano.getByText("Trabajo en equipo")).toBeVisible();
  await shot(page, "06-instrumento-captura");
  await page.getByRole("button", { name: "Calificar al grupo →" }).click();
  await page.getByRole("button", { name: "Pintar a todos de verde" }).click();
  await page.getByRole("radio", { name: "● Requiere apoyo" }).click();
  await page.getByRole("button", { name: "Acosta Ruiz, Mateo: Logrado" }).click();
  await expect(page.getByRole("button", { name: "Acosta Ruiz, Mateo: Requiere apoyo" })).toBeVisible();
  await shot(page, "07-instrumento-calificar");
  await page.getByRole("button", { name: "Siguiente contenido ›" }).click();
  await page.getByRole("button", { name: "Pintar a todos de verde" }).click();
  await page.getByRole("button", { name: "Siguiente contenido ›" }).click();
  await page.getByRole("button", { name: "Ver totales ›" }).click();
  const mateo = page.getByRole("row", { name: /Acosta Ruiz, Mateo/ });
  await expect(mateo).toContainText("4 / 9"); // 1 (requiere apoyo) + 3 (logrado) + sin calificar

  await page.getByRole("button", { name: "‹ Mis instrumentos" }).click();
  await page.getByRole("button", { name: "+ Lista de cotejo" }).click();
  await page.getByRole("button", { name: "Medición de longitudes" }).click();
  await page.getByRole("button", { name: "Calificar al grupo →" }).click();
  await expect(page.getByRole("radio", { name: "● Sí" })).toBeVisible();
  await page.getByRole("radio", { name: "● No" }).click();
  await page.getByRole("button", { name: "Beltrán Soto, Valeria: Sin calificar" }).click();
  await expect(page.getByRole("button", { name: "Beltrán Soto, Valeria: No" })).toBeVisible();

  await page.getByRole("main").getByRole("button", { name: "Evaluar", exact: true }).click();
  await page.getByRole("button", { name: "Reporte por alumno" }).click();
  await expect(page.getByText("Función en pausa")).toBeVisible();
  await expect(page.getByText(/Borrador generado con IA/)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Cano Díaz, Ana Sofía" })).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copiar para SISEP" }).click();
  await expect(page.getByText("✓ Copiado. Pégalo en SISEP.")).toBeVisible();
  await shot(page, "08-reporte-alumno-ia");
  await page.getByRole("button", { name: "Resumen del grupo" }).click();
  await expect(page.getByRole("heading", { name: "Necesitan atención" })).toBeVisible();
  await shot(page, "09-reporte-grupo-ia");
});

test("entrega del mes: 5 secciones, adjuntar planeación e imprimir", async ({ page }) => {
  await nav(page).getByRole("button", { name: "Entrega del mes" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Entrega de noviembre" })).toBeVisible();
  for (const title of ["1. Lista de asistencia", "2. Planeación", "3. Instrumentos de evaluación", "4. Registro diario de anexos", "5. Bitácora de conducta"])
    await expect(page.getByRole("heading", { level: 2, name: title }).first()).toBeVisible();
  await shot(page, "10-entrega-del-mes");
  await page.getByLabel("Mes de la entrega").selectOption("2026-12");
  await expect(page.getByText("Sin adjuntos")).toBeVisible();
  await page.getByRole("button", { name: "+ Adjuntar" }).click();
  const dialog = page.getByRole("dialog", { name: "Adjuntar planeación" });
  await dialog.getByLabel("Título").fill("Proyecto: Las plantas");
  await dialog.getByLabel("Link de Google Drive").fill("https://drive.google.com/file/d/ejemplo-plantas");
  await dialog.getByRole("button", { name: "Adjuntar" }).click();
  await expect(page.getByText("1 adjunta")).toBeVisible();
  await page.getByRole("button", { name: "Ver 4. Registro diario de anexos" }).click();
  await expect(page.getByLabel("Vista previa").getByRole("heading", { level: 3, name: /^Semana del/ })).toHaveCount(1);

  // Imprimir: capturamos el documento que llega al diálogo del navegador.
  await page.evaluate(() => {
    (window as unknown as { printed: string[] }).printed = [];
    const observer = new MutationObserver(() => {
      for (const frame of document.querySelectorAll("iframe")) {
        const w = frame.contentWindow as (Window & { __patched?: boolean }) | null;
        if (w && !w.__patched) {
          w.__patched = true;
          w.print = () => { (window as unknown as { printed: string[] }).printed.push(frame.contentDocument!.body.innerText); };
        }
      }
    });
    observer.observe(document.body, { childList: true });
  });
  await page.getByRole("button", { name: "Imprimir o guardar PDF" }).click();
  const printed = await page.waitForFunction(() => (window as unknown as { printed: string[] }).printed[0]);
  const text = String(await printed.jsonValue());
  for (const title of ["1. Lista de asistencia", "2. Planeación", "3. Instrumentos de evaluación", "4. Registro diario de anexos", "5. Bitácora de conducta"])
    expect(text).toContain(title);
  expect(text).toContain("Proyecto: Las plantas");
});
