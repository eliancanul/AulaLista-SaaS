import { expect, test, type Page } from "@playwright/test";
import { openSection } from "./barro-nav";

type AuthSession = {
  principal_id: string;
  scope_id: string;
  csrf_token: string;
  email?: string;
};

const TEACHER_EMAIL = "docente.recorrido@example.test";
const FORBIDDEN_PRIVACY_TOKENS = [
  "Alarcón",
  "Sofía",
  "Bautista",
  "Mateo",
  "Cárdenas",
  "Valentina",
  "Domínguez",
  "Diego",
  "Estrada",
  "Camila",
  "Reforma",
  "Juárez",
  "AAMS150512MDFRRL01",
  "CASV150809MDFRNN03",
  "DORD140301HDFRRL02",
  "5512345678",
  "5598765432",
  "5511223344",
  "Apoyo lectura sintetico",
];

async function loginWithEmailOtp(page: Page, email: string): Promise<AuthSession> {
  await page.getByRole("button", { name: "Continuar con correo", exact: true }).click();
  await page.getByLabel("Correo electrónico", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Enviar código", exact: true }).click();
  await expect(page.getByLabel("Código de un uso", { exact: true })).toBeVisible();

  const mailbox = await page.request.get(
    `/__test__/mailbox?email=${encodeURIComponent(email)}`,
  );
  expect(mailbox.status()).toBe(200);
  const { code } = (await mailbox.json()) as { code: string };
  try {
    await page.getByLabel("Código de un uso", { exact: true }).fill(code);
  } catch {
    throw new Error("Could not enter synthetic one-time code (value withheld).");
  }

  const verifiedPromise = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/auth/email/verify",
  );
  await page.getByRole("button", { name: "Verificar código", exact: true }).click();
  const verified = await verifiedPromise;
  expect(verified.status()).toBe(200);
  await expect(page.getByRole("button", { name: "Menú de cuenta", exact: true })).toBeVisible();
  return (await verified.json()) as AuthSession;
}

async function openCicloEscolar(page: Page) {
  await page.getByRole("button", { name: "Menú de cuenta", exact: true }).click();
  await page.getByRole("menuitem", { name: "Ciclo escolar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Ciclo escolar" })).toBeVisible();
}

// El grupo se elige desde Inicio (o Escuela); los detalles no repiten el selector.
async function switchSchool(page: Page, labelFragment: string) {
  await openSection(page, "Inicio");
  await page.getByRole("button", { name: /^Cambiar grupo activo/ }).click();
  const listbox = page.getByRole("listbox", { name: "Escuelas y grupos" });
  await expect(listbox).toBeVisible();
  await listbox.getByRole("option", { name: new RegExp(labelFragment) }).click();
}

function formatLocalISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

test("Spec 0018 connected journey: fail-closed, real OTP, 2-school Barro onboarding, reload, Bitácora + Luna, offline queue + beforeunload, exact delete, privacy and clean console", async ({
  page,
  context,
}) => {
  const pageErrors: string[] = [];
  const activeConversation404s: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    const pathname = new URL(res.url()).pathname;
    if (pathname.endsWith("/active-conversation") && res.status() === 404) {
      activeConversation404s.push(`${res.status()} ${pathname}`);
    }
  });

  // ------------------------------------------------------------------ (a) Fail-closed + cold visit + real OTP login
  await page.goto("/");
  expect((await page.request.get("/auth/session")).status()).toBe(401);
  expect(
    (
      await page.request.get(
        "/scopes/00000000-0000-4000-8000-000000000001/schools",
      )
    ).status(),
  ).toBe(401);

  await expect(page.getByRole("heading", { name: "Bienvenido" })).toBeVisible();
  await expect(page.getByText(/Si había un guardado sin confirmar/i)).toHaveCount(0);

  const firstCodeAt = Date.now();
  const auth = await loginWithEmailOtp(page, TEACHER_EMAIL);
  expect(auth.csrf_token).toBeTruthy();

  const cookies = await context.cookies();
  const sessionCookie = cookies.find((c) => c.name === "__Host-acenta-session");
  expect({
    secure: sessionCookie?.secure,
    httpOnly: sessionCookie?.httpOnly,
    sameSite: sessionCookie?.sameSite,
    path: sessionCookie?.path,
  }).toEqual({ secure: true, httpOnly: true, sameSite: "Lax", path: "/" });

  const accountBtn = page.getByRole("button", { name: "Menú de cuenta", exact: true });
  await expect(accountBtn).toHaveAttribute("title", "Docente Recorrido");
  await expect(accountBtn).toContainText("DR");
  await expect(page.getByText("Docente Ejemplo")).toHaveCount(0);
  await expect(page.getByText(/Datos de ejemplo/i)).toHaveCount(0);
  await expect(page.getByText("Benito Juárez")).toHaveCount(0);
  await expect(page.getByText("Miguel Hidalgo")).toHaveCount(0);

  // ------------------------------------------------------------------ (b) Barro 3-step onboarding with 2 schools
  const wizard = page.getByRole("region", {
    name: "Primeros pasos para configurar tu grupo",
  });
  await expect(wizard).toBeVisible();
  await expect(wizard.getByRole("heading", { name: "Tu escuela y grupo" })).toBeVisible();

  // Step 1: School 1 (Primaria Reforma, 4.º A, Matutino)
  await wizard.getByLabel("Nombre de la escuela", { exact: true }).fill("Primaria Reforma");
  await wizard
    .getByRole("group", { name: "Turno" })
    .getByRole("button", { name: "Matutino", exact: true })
    .click();
  await wizard
    .getByRole("group", { name: "Grado" })
    .getByRole("button", { name: "4.º", exact: true })
    .click();
  await wizard
    .getByRole("group", { name: "Grupo" })
    .getByRole("button", { name: "A", exact: true })
    .click();

  // Add second school (Primaria Juárez, 5.º B, Vespertino)
  await wizard.getByRole("button", { name: /\+ Agregar segunda escuela/ }).click();
  const secondCard = wizard.locator(".ob-school-card").filter({ hasText: "Segunda escuela" });
  await expect(secondCard).toBeVisible();
  await secondCard
    .getByLabel("Nombre de la segunda escuela", { exact: true })
    .fill("Primaria Juárez");
  await secondCard
    .getByRole("group", { name: "Turno" })
    .getByRole("button", { name: "Vespertino", exact: true })
    .click();
  await secondCard
    .getByRole("group", { name: "Grado" })
    .getByRole("button", { name: "5.º", exact: true })
    .click();
  await secondCard
    .getByRole("group", { name: "Grupo" })
    .getByRole("button", { name: "B", exact: true })
    .click();

  await wizard.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(
    wizard.getByRole("heading", { name: "Ciclo escolar y trimestres" }),
  ).toBeVisible();

  // Step 2: Confirm school year and edit trimester 1 end date so we prove persistence of edits.
  // Also ensure the school year always spans today even if CI runs during summer recess.
  const todayIso = formatLocalISO(new Date());
  const startInput = wizard.getByLabel("Inicio del ciclo escolar", { exact: true });
  const endInput = wizard.getByLabel("Fin del ciclo escolar", { exact: true });
  const p1StartInput = wizard.getByLabel("Inicio del 1.er trimestre", { exact: true });
  const p1EndInput = wizard.getByLabel("Fin del 1.er trimestre", { exact: true });
  const p3EndInput = wizard.getByLabel("Fin del 3.er trimestre", { exact: true });

  const initialStart = await startInput.inputValue();
  const initialEnd = await endInput.inputValue();
  if (todayIso < initialStart) {
    await startInput.fill(todayIso);
    await p1StartInput.fill(todayIso);
  }
  if (todayIso > initialEnd) {
    await endInput.fill(todayIso);
    await p3EndInput.fill(todayIso);
  }
  const expectedStart = await startInput.inputValue();
  const expectedEnd = await endInput.inputValue();
  const editedP1End = `${expectedStart.slice(0, 4)}-11-26`;
  await p1EndInput.fill(editedP1End);
  const expectedP2Start = await wizard
    .getByLabel("Inicio del 2.º trimestre", { exact: true })
    .inputValue();
  const expectedP3Start = await wizard
    .getByLabel("Inicio del 3.er trimestre", { exact: true })
    .inputValue();

  await wizard.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(wizard.getByRole("heading", { name: "Listas de alumnos" })).toBeVisible();

  // Step 3: Separate rosters per school with inline CURP & phone numbers that must be stripped.
  const tabSchool1 = wizard.getByRole("tab", { name: /4\.º A · Primaria Reforma/ });
  const tabSchool2 = wizard.getByRole("tab", { name: /5\.º B · Primaria Juárez/ });
  await expect(tabSchool1).toBeVisible();
  await expect(tabSchool2).toBeVisible();

  await tabSchool1.click();
  await wizard
    .getByLabel(/Lista de alumnos para 4\.º A · Primaria Reforma/)
    .fill(
      [
        "1. Alarcón Méndez, Sofía CURP AAMS150512MDFRRL01 Tel 55 1234 5678",
        "2. Bautista Cruz, Mateo (cel: 55-9876-5432)",
        "3. Cárdenas Soto, Valentina - CASV150809MDFRNN03",
      ].join("\n"),
    );
  await expect(wizard.getByText("3 / 60 alumnos")).toBeVisible();

  await tabSchool2.click();
  await wizard
    .getByLabel(/Lista de alumnos para 5\.º B · Primaria Juárez/)
    .fill(
      [
        "1. Domínguez Ruiz, Diego CURP DORD140301HDFRRL02",
        "2. Estrada Luna, Camila 5511223344",
      ].join("\n"),
    );
  await expect(wizard.getByText("2 / 60 alumnos")).toBeVisible();
  await expect(wizard.getByText("5 listos")).toBeVisible();

  const saveRostersBtn = wizard.getByRole("button", {
    name: "Guardar 5 alumnos y entrar",
    exact: true,
  });
  await saveRostersBtn.click();
  await expect(wizard).toHaveCount(0);

  // ------------------------------------------------------------------ (c) Full reload from PostgreSQL
  await page.reload();
  await expect(accountBtn).toBeVisible();
  await expect(accountBtn).toHaveAttribute("title", "Docente Recorrido");
  await expect(page.getByText("Docente Ejemplo")).toHaveCount(0);
  await expect(page.getByText(/Datos de ejemplo/i)).toHaveCount(0);

  // Check both schools exist in the switcher popover.
  await page.getByRole("button", { name: /^Cambiar grupo activo/ }).click();
  const switcher = page.getByRole("listbox", { name: "Escuelas y grupos" });
  await expect(switcher.getByRole("option", { name: /4\.º A · Primaria Reforma/ })).toBeVisible();
  await expect(switcher.getByRole("option", { name: /5\.º B · Primaria Juárez/ })).toBeVisible();
  await switcher.getByRole("option", { name: /4\.º A · Primaria Reforma/ }).click();

  // Verify School 1 roster survived cleaned (no CURP/phone, no School 2 students).
  await openSection(page, "Alumnos");
  const studentsRegion = page.getByRole("region", { name: "Alumnos" });
  await expect(studentsRegion).toBeVisible();
  await expect(studentsRegion.locator(".gp-students-table tbody tr")).toHaveCount(3);
  await expect(studentsRegion).toContainText("Alarcón Méndez, Sofía");
  await expect(studentsRegion).toContainText("Bautista Cruz, Mateo");
  await expect(studentsRegion).toContainText("Cárdenas Soto, Valentina");
  for (const forbidden of [
    "AAMS150512MDFRRL01",
    "CASV150809MDFRNN03",
    "55 1234 5678",
    "55-9876-5432",
    "Domínguez Ruiz, Diego",
    "Estrada Luna, Camila",
  ]) {
    await expect(studentsRegion).not.toContainText(forbidden);
  }

  // Elegir otro grupo desde Escuela deja el foco en el selector.
  await openSection(page, "Escuela");
  const schoolChip = page.getByRole("main").getByRole("button", { name: /^Cambiar grupo activo/ });
  await schoolChip.click();
  await page.getByRole("option", { name: /Primaria Juárez/ }).click();
  await expect(schoolChip).toHaveAccessibleName(/Primaria Juárez/);
  await expect(schoolChip).toBeFocused();

  // Verify School 2 roster survived cleaned and isolated from School 1.
  await switchSchool(page, "Primaria Juárez");
  await openSection(page, "Alumnos");
  await expect(studentsRegion.locator(".gp-students-table tbody tr")).toHaveCount(2);
  await expect(studentsRegion).toContainText("Domínguez Ruiz, Diego");
  await expect(studentsRegion).toContainText("Estrada Luna, Camila");
  for (const forbidden of [
    "DORD140301HDFRRL02",
    "5511223344",
    "Alarcón Méndez, Sofía",
    "Bautista Cruz, Mateo",
  ]) {
    await expect(studentsRegion).not.toContainText(forbidden);
  }

  // Switch back to School 1 and verify school year + 3 editable trimesters persisted.
  await switchSchool(page, "Primaria Reforma");
  await openSection(page, "Alumnos");
  await expect(studentsRegion.locator(".gp-students-table tbody tr")).toHaveCount(3);

  await openCicloEscolar(page);
  const cicloRegion = page.getByRole("region", { name: "Ciclo escolar" });
  await expect(cicloRegion.getByLabel("Inicio del ciclo", { exact: true })).toHaveValue(
    expectedStart,
  );
  await expect(
    cicloRegion.getByLabel("Fin del ciclo (requerido para USAER/BAP)", { exact: true }),
  ).toHaveValue(expectedEnd);
  await expect(
    cicloRegion.getByLabel("Fin del 1.er trimestre", { exact: true }),
  ).toHaveValue(editedP1End);
  await expect(
    cicloRegion.getByLabel("Inicio del 2.º trimestre", { exact: true }),
  ).toHaveValue(expectedP2Start);
  await expect(
    cicloRegion.getByLabel("Inicio del 3.er trimestre", { exact: true }),
  ).toHaveValue(expectedP3Start);

  // ------------------------------------------------------------------ (d) Bitácora + Luna over HttpGroupRepository + reload
  await openSection(page, "Bitácora");
  const bitacoraRegion = page.getByRole("region", { name: "Bitácora" });
  await expect(bitacoraRegion).toBeVisible();

  const sofiaAttGroup = bitacoraRegion.getByRole("group", {
    name: "Asistencia de Alarcón Méndez, Sofía",
  });
  const bitacoraWrite = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/operations") &&
      r.status() === 201,
  );
  await sofiaAttGroup.getByRole("button", { name: "Faltó", exact: true }).click();
  await bitacoraWrite;
  await expect(
    sofiaAttGroup.getByRole("button", { name: "Faltó", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  // Run Luna attendance command + Ficha de grupo manual field (ficha.set)
  await openSection(page, "Inicio");
  const composer = page.getByLabel("Mensaje para Luna", { exact: true });
  await expect(composer).toBeVisible();

  const lunaAttWrite = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/operations") &&
      r.status() === 201,
  );
  const decisionRequest = page.waitForRequest((r) => new URL(r.url()).pathname.endsWith("/decision"));
  // Ninguna regla de texto entiende esta frase: la decide el modelo, que nunca recibe el nombre.
  await composer.fill("A Bautista se le hizo tarde");
  await composer.press("Enter");
  expect((await decisionRequest).postDataJSON().text).toBe("A [A1] se le hizo tarde");
  await lunaAttWrite;
  await expect(
    page
      .getByRole("article", { name: "Respuesta de Luna" })
      .getByText(/Registré retardo para Mateo Bautista/),
  ).toBeVisible();

  await composer.fill("Arma la ficha de grupo");
  await composer.press("Enter");
  const fichaApoyoInput = page.getByLabel("1 a 10 · Requiere apoyo", { exact: true });
  await expect(fichaApoyoInput).toBeVisible();
  const fichaWrite = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/operations") &&
      r.status() === 201,
  );
  await fichaApoyoInput.fill("2");
  await fichaApoyoInput.blur();
  await fichaWrite;

  // Reload and confirm Bitácora attendance + Luna attendance + Luna ficha.set all survive!
  await page.reload();
  await expect(accountBtn).toBeVisible();
  await openSection(page, "Bitácora");
  await expect(
    bitacoraRegion
      .getByRole("group", { name: "Asistencia de Alarcón Méndez, Sofía" })
      .getByRole("button", { name: "Faltó", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    bitacoraRegion
      .getByRole("group", { name: "Asistencia de Bautista Cruz, Mateo" })
      .getByRole("button", { name: "Retardo", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  await openSection(page, "Inicio");
  await composer.fill("Arma la ficha de grupo");
  await composer.press("Enter");
  await expect(
    page.getByLabel("1 a 10 · Requiere apoyo", { exact: true }),
  ).toHaveValue("2");

  // Sin respuesta del modelo (el de prueba no conoce la frase), las reglas de texto la atienden.
  const retardos = page.getByRole("article", { name: "Respuesta de Luna" }).getByText(/Registré retardo para Mateo Bautista/);
  await expect(retardos).toHaveCount(0);
  await composer.fill("Bautista llegó tarde");
  await composer.press("Enter");
  await expect(retardos).toHaveCount(1);

  // Si cambia de grupo mientras Luna decide, no se guarda nada y el mensaje se conserva.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/decision", async (route) => { await held; await route.continue(); });
  const lateWrites: string[] = [];
  const countWrites = (r: { method(): string; url(): string }) => {
    if (r.method() === "POST" && r.url().endsWith("/operations")) lateWrites.push(r.url());
  };
  page.on("request", countWrites);
  await composer.fill("A Bautista se le hizo tarde");
  await composer.press("Enter");
  await expect(page.locator(".luna-typing")).toBeVisible();
  await switchSchool(page, "Primaria Juárez");
  const decided = page.waitForResponse((r) => r.url().endsWith("/decision"));
  release();
  await decided;
  await switchSchool(page, "Primaria Reforma");
  // Las tarjetas sólo se dibujan con el grupo ya cargado.
  await expect(page.locator(".luna-card").first()).toBeVisible();
  await expect(page.getByText(/Cambiaste de grupo antes de que Luna terminara/).first()).toBeVisible();
  await expect(composer).toHaveValue("A Bautista se le hizo tarde");
  await expect(retardos).toHaveCount(1);
  expect(lateWrites).toEqual([]);
  page.off("request", countWrites);
  await page.unroute("**/decision");
  await composer.fill("");

  // Sin red: lo pedido en 4.º A espera, aunque se cambie de grupo, y al reconectar se guarda sólo ahí.
  const operationPaths: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/operations")) operationPaths.push(new URL(r.url()).pathname);
  });
  await context.setOffline(true);
  await composer.fill("Sofía sí vino");
  await composer.press("Enter");
  await expect(page.getByText("Pendiente de enviar").first()).toBeVisible();
  await switchSchool(page, "Primaria Juárez");
  await expect(page.getByText("Pendiente de enviar")).toHaveCount(0);
  await switchSchool(page, "Primaria Reforma");
  await expect(page.getByText("Pendiente de enviar").first()).toBeVisible();
  expect(pageErrors).toEqual([]);
  const replayed = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/operations") && r.status() === 201,
  );
  await context.setOffline(false);
  await replayed;
  expect(operationPaths).toHaveLength(1);

  // La red vuelve estando en 5.º B, que también tiene un #1: lo pendiente espera y se guarda sólo en 4.º A.
  await context.setOffline(true);
  await composer.fill("#1 sí vino");
  await composer.press("Enter");
  await switchSchool(page, "Primaria Juárez");
  const otherLoaded = page.waitForResponse((r) => /\/groups\/[^/]+$/.test(new URL(r.url()).pathname) && r.ok());
  await context.setOffline(false);
  await otherLoaded;
  const back = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/operations") && r.status() === 201,
  );
  await switchSchool(page, "Primaria Reforma");
  await back;
  expect(new Set(operationPaths).size).toBe(1);
  expect(pageErrors).toEqual([]);
  await page.reload();
  await expect(accountBtn).toBeVisible();
  await openSection(page, "Bitácora");
  await expect(
    bitacoraRegion
      .getByRole("group", { name: "Asistencia de Alarcón Méndez, Sofía" })
      .getByRole("button", { name: "Asistió", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  // Una orden enviada antes de que carguen las escuelas no se pierde ni dice que no hay grupo (#230).
  let releaseSchools = () => {};
  const schoolsHeld = new Promise<void>((resolve) => { releaseSchools = resolve; });
  await page.route(/\/scopes\/[^/]+\/schools$/, async (route) => { await schoolsHeld; await route.continue(); });
  await page.reload();
  await openSection(page, "Inicio");
  await composer.fill("Hoy faltó Mateo");
  await composer.press("Enter");
  const stillLoading = page.getByText("Todavía no cargan tus grupos. Tu mensaje sigue aquí; envíalo en un momento.");
  await expect(stillLoading).toBeVisible();
  await expect(page.getByText(/Todavía no tienes un grupo creado/)).toHaveCount(0);
  await expect(composer).toHaveValue("Hoy faltó Mateo");
  releaseSchools();
  await expect(stillLoading).toHaveCount(0);
  await expect(composer).toHaveValue("Hoy faltó Mateo");
  await page.unroute(/\/scopes\/[^/]+\/schools$/);

  // Si esa carga falla, la pantalla lo dice y al reintentar el mensaje sigue escrito.
  let failSchools = () => {};
  const schoolsFail = new Promise<void>((resolve) => { failSchools = resolve; });
  await page.route(/\/scopes\/[^/]+\/schools$/, async (route) => { await schoolsFail; await route.abort("failed"); });
  await page.reload();
  await openSection(page, "Inicio");
  await composer.fill("Hoy faltó Mateo");
  await composer.press("Enter");
  await expect(stillLoading).toBeVisible();
  failSchools();
  await expect(page.getByRole("heading", { name: "No pudimos cargar tus escuelas" })).toBeVisible();
  await page.unroute(/\/scopes\/[^/]+\/schools$/);
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(composer).toHaveValue("Hoy faltó Mateo");
  await expect(stillLoading).toHaveCount(0);
  await composer.fill("");

  // ------------------------------------------------------------------ (e) Offline mode («Pendiente de enviar») + beforeunload + recovery
  await openSection(page, "Bitácora");
  await expect(bitacoraRegion).toBeVisible();

  await page.route("**/scopes/*/groups/*/operations", async (route) => {
    await route.abort("failed");
  });

  const valentinaAttGroup = bitacoraRegion.getByRole("group", {
    name: "Asistencia de Cárdenas Soto, Valentina",
  });
  await valentinaAttGroup.getByRole("button", { name: "Retardo", exact: true }).click();

  const syncStack = page.locator(".gp-root .gp-sync-stack");
  await expect(syncStack.getByText(/Pendiente de enviar/)).toBeVisible();
  await expect(
    syncStack.getByRole("button", { name: "Reintentar ahora", exact: true }),
  ).toBeVisible();

  const blockedUnload = await page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(blockedUnload).toBe(true);

  // Cambiar de grupo con eso pendiente avisa y no lo pierde.
  await switchSchool(page, "Primaria Juárez");
  const networkNotice = page.getByRole("dialog", { name: "Hay fallas de red" });
  await expect(networkNotice).toBeVisible();
  await networkNotice.getByRole("button", { name: "Quedarme en este grupo" }).click();
  await expect(networkNotice).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Cambiar grupo activo/ })).toContainText("4.º A");
  await openSection(page, "Bitácora");
  await expect(syncStack).toBeVisible();

  // Restore network and flush pending queue.
  await page.unroute("**/scopes/*/groups/*/operations");
  const recoveryWrite = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/operations") &&
      r.status() === 201,
  );
  await syncStack.getByRole("button", { name: "Reintentar ahora", exact: true }).click();
  await recoveryWrite;
  await expect(syncStack).toHaveCount(0);

  const allowedUnload = await page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(allowedUnload).toBe(false);

  // Reload to verify the queued offline mutation reached PostgreSQL.
  await page.reload();
  await expect(accountBtn).toBeVisible();
  await openSection(page, "Bitácora");
  await expect(
    bitacoraRegion
      .getByRole("group", { name: "Asistencia de Cárdenas Soto, Valentina" })
      .getByRole("button", { name: "Retardo", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");

  // «Cambiar sin guardar» descarta sólo lo pendiente; con red lenta, el cambio espera y sigue solo.
  const operationsUrl = "**/scopes/*/groups/*/operations";
  const activeGroup = page.getByRole("button", { name: /^Cambiar grupo activo/ });
  await page.route(operationsUrl, (route) => route.abort("failed"));
  await valentinaAttGroup.getByRole("button", { name: "Faltó", exact: true }).click();
  await switchSchool(page, "Primaria Juárez");
  await networkNotice.getByRole("button", { name: "Cambiar sin guardar" }).click();
  await expect(activeGroup).toContainText("5.º B");
  await page.unroute(operationsUrl);
  await switchSchool(page, "Primaria Reforma");
  await openSection(page, "Bitácora");
  const lateMark = valentinaAttGroup.getByRole("button", { name: "Retardo", exact: true });
  await expect(lateMark).toHaveAttribute("aria-pressed", "true");
  await page.route(operationsUrl, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await valentinaAttGroup.getByRole("button", { name: "Faltó", exact: true }).click();
  await switchSchool(page, "Primaria Juárez");
  await expect(activeGroup).toContainText("5.º B");
  await expect(networkNotice).toHaveCount(0);
  await page.unroute(operationsUrl);
  await switchSchool(page, "Primaria Reforma");
  await openSection(page, "Bitácora");
  await expect(valentinaAttGroup.getByRole("button", { name: "Faltó", exact: true })).toHaveAttribute("aria-pressed", "true");

  // ------------------------------------------------------------------ (e2) Material de Luna: escribiendo, tarjeta y panel con pestañas
  await openSection(page, "Inicio");
  await page.route("**/agent-chat/channels/*/turns", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  const docCards = page.locator(".turn-doc");
  for (const [i, topic] of ["fracciones", "el agua"].entries()) {
    await composer.fill(`Haz una planeación de ${topic}`);
    await composer.press("Enter");
    // El mensaje sale del composer enseguida y Luna aparece escribiendo.
    await expect(page.locator(".chat-turn.is-sending")).toContainText(topic);
    await expect(page.locator(".luna-typing i")).toHaveCount(3);
    await expect(composer).toHaveValue("");
    await expect(docCards).toHaveCount(i + 1);
    await expect(page.locator(".luna-typing")).toHaveCount(0);
  }
  const sidePanel = page.getByRole("complementary", { name: "Panel lateral" });
  for (const i of [0, 1]) {
    await docCards.nth(i).getByRole("button", { name: "Abrir" }).click();
    await expect(sidePanel.getByRole("tab")).toHaveCount(i + 1);
    await expect(sidePanel.getByRole("tabpanel").getByText(/^Página 1\. .*\S/)).toBeAttached();
  }
  await expect(composer).toBeVisible();
  // En Escuela, Esc no cierra pestañas que no se ven.
  await openSection(page, "Escuela");
  await page.keyboard.press("Escape");
  await openSection(page, "Inicio");
  await expect(sidePanel.getByRole("tab")).toHaveCount(2);
  // En celular el panel cubre el chat, se lee hasta el final y no deja foco detrás.
  await page.setViewportSize({ width: 390, height: 500 });
  await expect(page.locator(".chat-panel")).toHaveAttribute("inert", "");
  const body = sidePanel.getByRole("tabpanel");
  await expect.poll(() => body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop > 0 && el.getBoundingClientRect().bottom <= innerHeight;
  })).toBe(true);
  await expect(body.locator(".pdf-page").last()).toBeInViewport();
  // Cerrar pestañas a pantalla completa deja el foco en la que queda y, al final, en el composer.
  const closeInactive = sidePanel.locator(".side-tab:not(.is-active) .side-tab-close");
  await page.setViewportSize({ width: 320, height: 568 });
  await closeInactive.click();
  await expect(sidePanel.getByRole("tab", { selected: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sidePanel).toHaveCount(0);
  await expect(composer).toBeFocused();
  // «Cerrar todo» con un PDF y Contexto abiertos tampoco pierde el foco.
  await docCards.first().getByRole("button", { name: "Abrir" }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Opciones del chat", exact: true }).click();
  await page.getByRole("menuitem", { name: "Revisar contexto", exact: true }).click();
  await expect(sidePanel.getByRole("tab")).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 568 });
  await sidePanel.getByRole("button", { name: /^Cerrar todo/ }).click();
  await expect(sidePanel).toHaveCount(0);
  await expect(composer).toBeFocused();
  await page.setViewportSize({ width: 1700, height: 900 });
  await expect(page.locator(".chat-panel")).not.toHaveAttribute("inert");
  for (const i of [0, 1]) await docCards.nth(i).getByRole("button", { name: "Abrir" }).click();
  // El ancho elegido cede al reducir la ventana: el chat conserva su sitio.
  const grip = sidePanel.getByRole("separator", { name: "Ancho del panel" });
  await grip.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowLeft");
  await expect(grip).toHaveAttribute("aria-valuenow", "1280");
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(grip).toHaveAttribute("aria-valuenow", "680");
  expect(Math.round((await sidePanel.boundingBox())!.width)).toBeLessThanOrEqual(680);
  // Un diálogo abierto sigue usable si la ventana se estrecha.
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.id = "synthetic-dialog";
    document.querySelector("main")!.after(dialog);
  });
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(page.locator(".chat-panel")).toHaveAttribute("inert", "");
  await expect(page.locator("#synthetic-dialog")).not.toHaveAttribute("inert");
  await page.evaluate(() => document.getElementById("synthetic-dialog")!.remove());
  await page.setViewportSize({ width: 1280, height: 900 });
  await sidePanel.getByRole("tab").first().click();
  await sidePanel.getByRole("button", { name: /^Cerrar (?!todo|panel)/ }).first().click();
  await expect(sidePanel.getByRole("tab")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(sidePanel).toHaveCount(0);

  // ------------------------------------------------------------------ (f) Exact confirmation delete + privacy + clean console
  await openSection(page, "Alumnos");
  await expect(studentsRegion).toBeVisible();

  // Save a synthetic USAER/BAP note on Valentina before deleting her so we verify
  // both zero client-side storage/URL leakage AND permanent removal on delete.
  await studentsRegion
    .getByRole("button", { name: "Editar ficha de Cárdenas Soto, Valentina", exact: true })
    .click();
  const profileDialog = page.getByRole("dialog", {
    name: "Ficha de Cárdenas Soto, Valentina",
  });
  await expect(profileDialog).toBeVisible();
  await profileDialog
    .getByLabel("USAER / BAP (privado · se borra al fin del ciclo)", { exact: true })
    .fill("Apoyo lectura sintetico");
  const usaerWrite = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname.endsWith("/operations") &&
      r.status() === 201,
  );
  await profileDialog.getByRole("button", { name: "Guardar ficha", exact: true }).click();
  await usaerWrite;
  await expect(profileDialog).toHaveCount(0);

  // Exact confirmation delete dialog.
  await studentsRegion
    .getByRole("button", { name: "Eliminar a Cárdenas Soto, Valentina", exact: true })
    .click();
  const confirmDialog = page.getByRole("dialog", { name: "Eliminar alumno" });
  await expect(confirmDialog).toBeVisible();

  const confirmDeleteBtn = confirmDialog.getByRole("button", {
    name: "Eliminar alumno",
    exact: true,
  });
  await expect(confirmDeleteBtn).toBeDisabled();

  const confirmInput = confirmDialog.getByPlaceholder("Cárdenas Soto, Valentina");
  await confirmInput.fill("Valentina");
  await expect(confirmDeleteBtn).toBeDisabled();

  await confirmInput.fill("Cárdenas Soto, Valentina");
  await expect(confirmDeleteBtn).toBeEnabled();

  const deleteResponse = page.waitForResponse(
    (r) =>
      r.request().method() === "DELETE" &&
      new URL(r.url()).pathname.includes("/students/"),
  );
  await confirmDeleteBtn.click();
  expect((await deleteResponse).status()).toBe(204);
  await expect(confirmDialog).toHaveCount(0);
  await expect(studentsRegion).not.toContainText("Cárdenas Soto, Valentina");

  // Reload to confirm permanent deletion in PostgreSQL.
  await page.reload();
  await expect(accountBtn).toBeVisible();
  await openSection(page, "Alumnos");
  await expect(studentsRegion.locator(".gp-students-table tbody tr")).toHaveCount(2);
  await expect(studentsRegion).not.toContainText("Cárdenas Soto, Valentina");
  await expect(studentsRegion).toContainText("Alarcón Méndez, Sofía");
  await expect(studentsRegion).toContainText("Bautista Cruz, Mateo");

  // ------------------------------------------------------------------ (g) La sesión vence con una marca sin enviar (#225)
  await openSection(page, "Bitácora");
  const mateoRow = page.getByRole("group", { name: "Asistencia de Bautista Cruz, Mateo" });
  const wanted = "Faltó";
  await expect(mateoRow.getByRole("button", { name: wanted, exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.context().clearCookies();
  await mateoRow.getByRole("button", { name: wanted, exact: true }).click();
  await expect(page.getByText(/Entra con la misma cuenta en esta pestaña/)).toBeVisible();
  // El servidor no manda otro código al mismo correo antes de un minuto.
  await page.waitForTimeout(Math.max(0, 62_000 - (Date.now() - firstCodeAt)));
  const resent = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/operations") && r.status() === 201,
  );
  await loginWithEmailOtp(page, TEACHER_EMAIL);
  await resent;
  await page.reload();
  await expect(accountBtn).toBeVisible();
  await openSection(page, "Bitácora");
  await expect(mateoRow.getByRole("button", { name: wanted, exact: true })).toHaveAttribute("aria-pressed", "true");

  // ------------------------------------------------------------------ (h) Volver a la ventana con una marca sin enviar (#225)
  await page.route("**/operations", (route) => route.abort());
  await mateoRow.getByRole("button", { name: "Retardo", exact: true }).click();
  await expect(page.getByText(/[Pp]endiente de enviar/).filter({ visible: true }).first()).toBeVisible();
  // Cerrar sesión lo borraría: avisa antes.
  await accountBtn.click();
  await page.getByRole("menuitem", { name: "Cerrar sesión" }).click();
  await expect(page.getByRole("button", { name: "Salir sin guardar" })).toBeVisible();
  await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/salir.png` : undefined });
  await page.getByRole("button", { name: "Quedarme", exact: true }).click();
  const checked = page.waitForResponse((r) => new URL(r.url()).pathname === "/auth/session");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await checked;
  await page.unroute("**/operations");
  await expect(accountBtn).toBeVisible();
  await expect(mateoRow.getByRole("button", { name: "Retardo", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await page.reload();
  await expect(accountBtn).toBeVisible();
  await openSection(page, "Bitácora");
  await expect(mateoRow.getByRole("button", { name: "Retardo", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Zero private data in URL, localStorage, or sessionStorage.
  const clientSurfaces = await page.evaluate(() => ({
    url: window.location.href,
    localStorage: JSON.stringify({ ...localStorage }),
    sessionStorage: JSON.stringify({ ...sessionStorage }),
  }));
  const combined = `${clientSurfaces.url}\n${clientSurfaces.localStorage}\n${clientSurfaces.sessionStorage}`.toLowerCase();
  for (const token of FORBIDDEN_PRIVACY_TOKENS) {
    expect(combined).not.toContain(token.toLowerCase());
  }
  expect(combined).not.toContain("usaer");

  // Zero 404s on active-conversation and zero uncaught pageerrors.
  expect(activeConversation404s).toEqual([]);
  expect(pageErrors).toEqual([]);
});
