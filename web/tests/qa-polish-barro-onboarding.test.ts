import { addRoster } from "../src/acenta/grupo/StudentsView";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useSyncExternalStore: <T,>(_subscribe: unknown, snapshot: () => T) =>
      snapshot(),
  };
});
import { AcentaApi, type Transport } from "../src/acenta/api";
import { AcentaApp } from "../src/acenta/App";
import { AuthApi, AuthController, parseSession } from "../src/acenta/auth";
import { Chat } from "../src/acenta/Chat";
import { AcentaController } from "../src/acenta/controller";
import { BarroTopBar, resolveTeacherDisplay } from "../src/acenta/BarroNav";
import {
  BarroOnboardingWizard,
  buildDefaultCycleDraft,
  createRosterSaveState,
  saveOnboardingCycle,
  saveOnboardingRosters,
  shouldShowBarroOnboarding,
  shouldShowSchoolsLoadError,
  validateCycleDraft,
} from "../src/acenta/BarroOnboardingWizard";
import {
  EditorRecovery,
  GENERATION_RECOVERY_KEY,
  RECOVERY_KEY,
  uncertainPurgeNotice,
} from "../src/acenta/editor-recovery";
import {
  MAX_ROSTER_STUDENTS,
  parseStudentRosterText,
} from "../src/acenta/roster-parser";
import { SchoolContextStore } from "../src/acenta/school-context";
import { ChatServer } from "./chat-fixtures";
import { json, session } from "./acenta-fixtures";

function browserLikeStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  let getCalls = 0;
  let removeCalls = 0;
  const storage: Storage = {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k: string) {
      getCalls += 1;
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      removeCalls += 1;
      map.delete(k);
    },
  };
  return {
    storage,
    map,
    get getCalls() {
      return getCalls;
    },
    get removeCalls() {
      return removeCalls;
    },
  };
}

describe("QA #2b · Sin aviso residual de recovery en visita fría limpia", () => {
  const bootstrap = {
    csrf_token: "pre-csrf",
    google_nonce: "nonce",
    google_client_id: null,
    email_available: true,
  };

  it("no muestra uncertainPurgeNotice en una visita fría con sessionStorage vacío ni con claves ajenas", async () => {
    const store = browserLikeStorage({ "acenta:selected-tool": "sopa-letras" });
    const transport: Transport = async (input) => {
      if (input === "/auth/session") return json({ detail: "unauthorized" }, 401);
      if (input === "/auth/bootstrap") return json(bootstrap);
      return json({ detail: "not_found" }, 404);
    };
    const auth = new AuthController(
      new AuthApi(transport),
      new EditorRecovery(() => store.storage),
    );
    await auth.start();
    expect(auth.snapshot().phase).toBe("access");
    expect(auth.snapshot().recoveryWarning).toBe("");
    expect(auth.snapshot().error).toBe("");
    expect(store.getCalls).toBe(0);
    expect(store.map.get("acenta:selected-tool")).toBe("sopa-letras");
  });

  it("sí muestra uncertainPurgeNotice cuando existía un respaldo real en sessionStorage y llega 401 sin leerlo con getItem", async () => {
    for (const key of [RECOVERY_KEY, GENERATION_RECOVERY_KEY]) {
      const store = browserLikeStorage({ [key]: '{"schema":1,"opaque":"backup"}' });
      const transport: Transport = async (input) => {
        if (input === "/auth/session") return json({ detail: "unauthorized" }, 401);
        if (input === "/auth/bootstrap") return json(bootstrap);
        return json({ detail: "not_found" }, 404);
      };
      const auth = new AuthController(
        new AuthApi(transport),
        new EditorRecovery(() => store.storage),
      );
      await auth.start();
      expect(auth.snapshot().phase).toBe("access");
      expect(auth.snapshot().recoveryWarning).toContain(uncertainPurgeNotice);
      expect(store.getCalls).toBe(0);
      expect(store.map.has(RECOVERY_KEY)).toBe(false);
      expect(store.map.has(GENERATION_RECOVERY_KEY)).toBe(false);
    }
  });
});

describe("QA #6 · BarroTopBar usa cuenta autenticada real y nunca Docente Ejemplo", () => {
  it("deriva nombre e iniciales reales desde el correo de sesión", () => {
    expect(resolveTeacherDisplay({ email: "docente.sintetico@example.test" })).toEqual({
      name: "Docente Sintetico",
      initials: "DS",
      email: "docente.sintetico@example.test",
    });
    expect(resolveTeacherDisplay({ email: "profa_martha-gomez@sep.gob.mx" })).toEqual({
      name: "Profa Martha Gomez",
      initials: "PM",
      email: "profa_martha-gomez@sep.gob.mx",
    });
    expect(resolveTeacherDisplay({ email: "docente@escuela.mx" })).toEqual({
      name: "Docente",
      initials: "DO",
      email: "docente@escuela.mx",
    });
    expect(resolveTeacherDisplay({ isDemo: true })).toEqual({
      name: "Docente demo",
      initials: "DD",
    });
    expect(resolveTeacherDisplay({ isDemo: false })).toEqual({
      name: "Mi cuenta",
      initials: "MC",
    });
  });

  it("parseSession acepta email opcional y BarroTopBar nunca renderiza Docente Ejemplo", () => {
    const parsed = parseSession({
      principal_id: session.actorId,
      scope_id: session.scopeId,
      csrf_token: "csrf-real",
      email: "laura.mendez@sep.gob.mx",
    });
    expect(parsed.email).toBe("laura.mendez@sep.gob.mx");

    const html = renderToStaticMarkup(
      createElement(BarroTopBar, {
        view: "home",
        panelOpen: false,
        activeSchool: {
          id: "",
          schoolId: "",
          shortName: "Sin escuela",
          grade: "Sin grupo",
          gradeLong: "",
          shift: "",
          color: "#8b8378",
          initials: "",
          lastSubjectId: "",
          subjects: [],
        },
        schools: [],
        hasScheduledPrint: false,
        teacherEmail: parsed.email,
        isDemo: false,
        onNavigate: () => {},
        onAddSchool: () => {},
        onOpenSupport: () => {},
        onRequestLogout: () => {},
      }),
    );
    expect(html).toContain("Laura Mendez");
    expect(html).toContain(">LM<");
    expect(html).not.toContain("Docente Ejemplo");
    expect(html).not.toContain(">DE<");
  });
});

describe("QA #7 · Sin llamadas redundantes a active-conversation cuando chat IA está desactivado", () => {
  it("dispara 0 llamadas GET a active-conversation cuando chat-capability devuelve available=false", async () => {
    const server = new ChatServer();
    server.available = false;
    const c = new AcentaController(new AcentaApi(session, server.transport));

    const available = await c.chat.loadAvailability();
    expect(available).toBe(false);
    await c.chat.openActive();
    c.navigate("home");
    c.navigate("bitacora");
    c.navigate("home");
    c.navigate("alumnos");
    c.navigate("home");

    const activeCalls = server.calls.filter((call) => call.path === "active-conversation");
    expect(activeCalls).toHaveLength(0);
  });

  it("deduplica llamadas concurrentes a openActive cuando chat IA sí está activo y no repite tras 404", async () => {
    const server = new ChatServer();
    server.available = true;
    const c = new AcentaController(new AcentaApi(session, server.transport));

    expect(await c.chat.loadAvailability()).toBe(true);
    await Promise.all([c.chat.openActive(), c.chat.openActive(), c.chat.openActive()]);
    await c.chat.openActive();
    c.navigate("home");

    const activeCalls = server.calls.filter((call) => call.path === "active-conversation");
    expect(activeCalls).toHaveLength(1);
  });
});

describe("Parte 2 · parseStudentRosterText (100 % local, privacidad y tope de 60)", () => {
  it.each([
    ["tres columnas", "Pech\tUc\tLucía María\nTun\tMay\tJoel", ["Pech Uc Lucía María", "Tun May Joel"]],
    ["apellidos y nombre", "1\tPech Uc\tLucía\tF\n2\tTun May\tJoel\tM", ["Pech Uc Lucía", "Tun May Joel"]],
    ["dos nombres en columnas", "Pech\tUc\tLucía\tMaría\nTun\tMay\tJoel\tIván", ["Pech Uc Lucía María", "Tun May Joel Iván"]],
  ])("columnas de Excel sin encabezado, %s: se unen sólo si la docente lo pide", (_, text, names) => {
    const alone = parseStudentRosterText(text);
    expect(alone.splitName).toBe(true);
    expect(alone.names).not.toEqual(names);
    expect(parseStudentRosterText(text, { joinColumns: true }).names).toEqual(names);
  });

  it.each([
    ["tutora", "Pech Uc Lucía\tCarmen Uc\nTun May Joel\tRosa May\nKu Inés\tMarta Ku", ["Pech Uc Lucía", "Tun May Joel", "Ku Inés"]],
    ["colonia", "Pech Uc Lucía\tCentro\nTun May Joel\tCentro\nKu Inés\tCentro", ["Pech Uc Lucía", "Tun May Joel", "Ku Inés"]],
    ["apoyo", "Pech Uc Lucía\tNinguno\nTun May Joel\tUSAER\nKu Inés\tNinguno", ["Pech Uc Lucía", "Tun May Joel", "Ku Inés"]],
    ["tutora con encabezado", "No.\tAlumnos\tTutor\n1\tLucía Pech\tCarmen Uc\n2\tJoel Tun\tRosa May", ["Lucía Pech", "Joel Tun"]],
  ])("la columna de %s nunca entra en el nombre", (_, text, names) => {
    for (const joinColumns of [false, true]) expect(parseStudentRosterText(text, { joinColumns }).names).toEqual(names);
  });

  it.each(["Alumnos", "ALUMNAS", "Estudiantes", "Lista de alumnos"])("un título «%s» no parte «Apellidos, Nombre»", (title) => {
    expect(parseStudentRosterText(`${title}\n1. Pech Uc, Lucía\n2. Tun May, Joel`).names).toEqual(["Pech Uc, Lucía", "Tun May, Joel"]);
  });

  it("un CSV con el título en su propia fila conserva a todos", () => {
    expect(parseStudentRosterText("Alumnos,\nNo.,Nombre\n1,Pech Uc Lucía\n2,Tun May Joel\n3,Ku Chan Inés").names).toEqual(["Pech Uc Lucía", "Tun May Joel", "Ku Chan Inés"]);
  });

  it.each(["Nombre del alumno(a)", "Nombres y apellidos", "Alumno(a)", "Apellido paterno, materno y nombre"])(
    "el encabezado «%s» no entra como alumno",
    (header) => {
      const rows = "1\tPech Uc Lucía\tF\n2\tTun May Joel\tM";
      expect(parseStudentRosterText(`No.\t${header}\tSexo\n${rows}`).names).toEqual(["Pech Uc Lucía", "Tun May Joel"]);
    },
  );

  it("sin encabezado, «USAER» en la primera fila no borra a esa alumna", () => {
    expect(parseStudentRosterText("Pech Uc Lucía\tUSAER\nTun May Joel\t\nKu Chan Inés\tBAP").names).toEqual(["Pech Uc Lucía", "Tun May Joel", "Ku Chan Inés"]);
    expect(parseStudentRosterText("Nombre de la alumna\tUSAER\nPech Uc Lucía\tUSAER\nTun May Inés\t").names).toEqual(["Pech Uc Lucía", "Tun May Inés"]);
  });

  it("una primera celda vacía no recorre las columnas ni pierde al alumno", () => {
    expect(parseStudentRosterText("USAER\tPech Uc Lucía\n\tTun May Joel\nBAP\tKu Chan Inés").names).toEqual(["Pech Uc Lucía", "Tun May Joel", "Ku Chan Inés"]);
    expect(parseStudentRosterText("Pech Uc Lucía\n\tTun May Joel").names).toEqual(["Pech Uc Lucía", "Tun May Joel"]);
  });

  it.each([
    ["\tNombre\tMamá\n\tLucía\tCarmen Uc May\n\tJoel\tRosa Ku Tun", ["Lucía", "Joel"]],
    ["\tNo.\tNombre\tMamá\tFirma\n\t1\tLucía\tCarmen Uc May\n\t2\tJoel\tRosa Ku Tun", ["Lucía", "Joel"]],
    ["\tNombre y apellidos\tEscuela\n\tPech Uc Lucía\tSol\n\tTun May Joel\tSol", ["Pech Uc Lucía", "Tun May Joel"]],
    ["Lista 3A\n\tNombre\tMamá\n\tLucía\tCarmen Uc May\n\tJoel\tRosa Ku Tun", ["Lucía", "Joel"]],
    ["Apellidos\tTutora\nPech Uc\tCarmen Uc May\nTun May\tRosa Ku Tun", ["Pech Uc", "Tun May"]],
    ["\tNombre\tMamá\n1\tLucía\tCarmen Uc May\n2\tJoel\tRosa Ku Tun", ["Lucía", "Joel"]],
  ])("con la columna A vacía no guarda a las mamás: %j", (text, names) => {
    expect(parseStudentRosterText(text).names).toEqual(names);
  });

  it("un título arriba de los encabezados no cambia la lectura ni deja pasar a la tutora", () => {
    const table = "No.\tPaterno\tMaterno\tNombre\tTutora\n1\tPech\tUc\tLucía\tCarmen\n2\tTun\tMay\tJoel\tRosa";
    expect(parseStudentRosterText(`Lista 3A\n${table}`)).toMatchObject({ names: ["Pech Uc Lucía", "Tun May Joel"], splitText: undefined });
    expect(parseStudentRosterText("Alumno,\nNo.,Nombre\n1,Pech Uc Lucía").names).toEqual(["Pech Uc Lucía"]);
    expect(parseStudentRosterText("Pech\tUc\tLucía\tPEUL800101AB1\nTun\tMay\tJoel\tTUMJ800101AB2", { joinColumns: true }).names).toEqual(["Pech Uc Lucía", "Tun May Joel"]);
  });

  it.each([
    "Grupo\t3A\nNombre\tMamá\nPech Uc Lucía\tCarmen Uc May\nTun May Joel\tRosa Ku Tun",
    "Grupo,3A\nNombre,Tutor\nPech Uc Lucía,Carmen Uc May\nTun May Joel,Rosa Ku Tun",
    "Turno\tMatutino\nAlumnos\tObservaciones\nPech Uc Lucía\tUsa lentes\nTun May Joel\t",
    "No.\tLista\tEdad\n1\tPech Uc Lucía\t8\n2\tTun May Joel\t8",
    "Pech Uc Lucía\tMamá\nTun May Joel\tPapá",
    "1\tPech Uc Lucía\tMamá\tUSAER\n2\tTun May Joel\tAbuela\t",
  ])("ni los datos del grupo ni el parentesco esconden a los alumnos: %j", (text) => {
    expect(parseStudentRosterText(text).names).toEqual(["Pech Uc Lucía", "Tun May Joel"]);
  });

  it("«Alumno,» como título sobre una tabla numerada conserva a todos", () => {
    expect(parseStudentRosterText("Alumno,\n1,Pech Uc Lucía\n2,Tun May Joel").names).toEqual(["Pech Uc Lucía", "Tun May Joel"]);
    // Con otro encabezado no es un título: no se toman los nombres de los tutores.
    expect(parseStudentRosterText("Alumno,Tutor\n1,Carmen Uc\n2,Rosa May").names).toEqual([]);
  });

  it("un archivo con el nombre en columnas conserva los apellidos y deja fuera lo demás", () => {
    const { splitText } = parseStudentRosterText("1\tPech\tUc\tLucía\t9991234567\n2\tTun\tMay\tJoel\t9997654321");
    expect(splitText).toBe("Pech\tUc\tLucía\nTun\tMay\tJoel");
    expect(parseStudentRosterText(splitText!, { joinColumns: true }).names).toEqual(["Pech Uc Lucía", "Tun May Joel"]);
  });

  it("agrega la lista en una sola operación y sin inventar datos del alumno", () => {
    const calls: string[] = [];
    const repo = {
      addStudent: (...args: unknown[]) => { calls.push(JSON.stringify(args)); return ""; },
      runBatch: (run: () => void) => { calls.push("abre"); run(); calls.push("cierra"); return ""; },
    };
    addRoster(repo as never, ["Pech Uc Lucía", "Tun May Joel"], "2026-09-01");
    expect(calls).toEqual(["abre", '["Pech Uc Lucía","2026-09-01"]', '["Tun May Joel","2026-09-01"]', "cierra"]);
  });

  it("descarta columnas sensibles (CURP, teléfono, correo) y encabezados de un CSV", () => {
    const csv = [
      "\uFEFFNo.,Nombre completo,CURP,Teléfono,Correo",
      "1,Sofía Martínez Pérez,MAPS150101MDFRRF01,5512345678,familia1@ejemplo.com",
      "2,\"Cruz López, Diego\",CULD150312HDFRRG02,5598765432,familia2@ejemplo.com",
      "3,Valentina Ruiz Torres,RUTV150822MDFRRH03,5511223344,familia3@ejemplo.com",
    ].join("\n");

    const res = parseStudentRosterText(csv);
    expect(res.names).toEqual([
      "Sofía Martínez Pérez",
      "Cruz López, Diego",
      "Valentina Ruiz Torres",
    ]);
    expect(res.droppedExtraColumns).toBe(true);
    expect(res.skippedHeaders).toBe(1);
    expect(res.truncated).toBe(0);
    expect(res.names.join(" ")).not.toMatch(/MAPS|551234|familia1/);
  });

  it("combina columnas separadas de apellidos y nombre descartando CURP", () => {
    const csv = [
      "No.,Apellido paterno,Apellido materno,Nombre(s),CURP",
      "1,Navarro,Jiménez,Lucas,NAJL150505HDFRRA01",
      "2,Estrada,Ríos,Regina,ESRR150719MDFRRB02",
    ].join("\n");
    const res = parseStudentRosterText(csv);
    expect(res.names).toEqual(["Navarro Jiménez Lucas", "Estrada Ríos Regina"]);
    expect(res.droppedExtraColumns).toBe(true);
  });

  it("limpia numeración, viñetas, tabs, líneas vacías y encabezados en texto pegado", () => {
    const pasted = [
      "Nombre",
      "",
      "1. Mateo Cruz Hernández",
      "2) Ximena López Vargas",
      "03 - Sebastián Ramírez Flores",
      "• Camila Torres Mendoza",
      "   ",
      "No.",
      "4.\tEmiliano Vargas Soto",
      "Acosta Ruiz, Andrea",
    ].join("\n");

    const res = parseStudentRosterText(pasted);
    expect(res.names).toEqual([
      "Mateo Cruz Hernández",
      "Ximena López Vargas",
      "Sebastián Ramírez Flores",
      "Camila Torres Mendoza",
      "Emiliano Vargas Soto",
      "Acosta Ruiz, Andrea",
    ]);
    expect(res.skippedHeaders).toBe(2);
  });

  it("respeta el tope de 60 alumnos por grupo e informa cuántos se omitieron", () => {
    const lines = Array.from({ length: 72 }, (_, i) => `${i + 1}. Alumno Prueba ${i + 1}`).join("\n");
    const res = parseStudentRosterText(lines);
    expect(res.names).toHaveLength(MAX_ROSTER_STUDENTS);
    expect(res.totalDetected).toBe(72);
    expect(res.truncated).toBe(12);
    expect(res.names[0]).toBe("Alumno Prueba 1");
    expect(res.names[59]).toBe("Alumno Prueba 60");
  });

  it("limpia CURP, correo y teléfono en la misma línea del nombre y descarta líneas vacías tras limpiar", () => {
    const pdfCopyPaste = [
      "Mateo Cruz Pérez CUPM100101HDFRRT09",
      "Sofía López - sofia.lopez@correo.mx - 55 1234 5678",
      "1. Carlos Díaz +52 (999) 123-4567",
      "Ana Torres | CURP: TORA120304XYZ98765 · 5512345678",
      "2. Bautista Cruz, Mateo (cel: 55-9876-5432)",
      "CUPM100101HDFRRT09 - 55 1234 5678 - solo.correo@example.test",
      "Acosta Ruiz, Andrea",
    ].join("\n");

    const res = parseStudentRosterText(pdfCopyPaste);
    expect(res.names).toEqual([
      "Mateo Cruz Pérez",
      "Sofía López",
      "Carlos Díaz",
      "Ana Torres",
      "Bautista Cruz, Mateo",
      "Acosta Ruiz, Andrea",
    ]);
    expect(res.names.join(" ")).not.toMatch(/CUPM|TORA|correo\.mx|example\.test|1234|123-4567/);
  });
});

describe("Parte 2 · Flujo del asistente de incorporación Barro (1 escuela, 2 escuelas, trimestres y «Hacerlo después»)", () => {
  function mockOnboardingServer() {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const groupDocs = new Map<string, { school_year_rev: number; students: string[] }>();
    const api = new AcentaApi(session, async (rawPath, init) => {
      const path = String(rawPath);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (path.endsWith("/schools") && method === "GET") return json({ items: [] });
      if (path.endsWith("/groups") && method === "GET") return json({ items: [] });
      if (path.endsWith("/workspace-selection") && method === "GET") {
        return json({ group_id: null, subject_id: null, agent_mode: "orchestrator", revision: 0 });
      }
      if (path.endsWith("/schools") && method === "POST") {
        const id = new Headers(init?.headers).get("Idempotency-Key") ?? crypto.randomUUID();
        return json({ id, name: body.name, shift: body.shift, color: "#964e3b", revision: 1 }, 201);
      }
      if (path.endsWith("/groups") && method === "POST") {
        const id = new Headers(init?.headers).get("Idempotency-Key") ?? crypto.randomUUID();
        groupDocs.set(id, { school_year_rev: 1, students: [] });
        return json(
          {
            id,
            school_id: body.school_id,
            grade: body.grade,
            name: body.name ?? "",
            revision: 1,
            subjects: [],
          },
          201,
        );
      }
      if (path.endsWith("/workspace-selection") && method === "PUT") {
        return json({ ...body, revision: 1 });
      }
      const getGroupMatch = path.match(/\/groups\/([^/]+)$/);
      if (getGroupMatch && method === "GET") {
        const gid = getGroupMatch[1]!;
        const meta = groupDocs.get(gid) ?? { school_year_rev: 1, students: [] };
        return json({
          group: { id: gid, school_id: "s1", school: "", grade: "", name: "", revision: 1 },
          school_year: {
            group_id: gid,
            start_on: "2026-08-31",
            end_on: "2027-07-16",
            status: "active",
            archived_at: null,
            revision: meta.school_year_rev,
            periods: [],
            non_class_days: [],
          },
          students: [],
          attendance: [],
          attendance_taken: [],
          participations: [],
          behavior_notes: [],
          annexes: [],
          annex_marks: [],
          custom_contents: [],
          instruments: [],
          grades: [],
          attachments: [],
          saved_comments: [],
          ficha_moments: [],
          rezago_reports: [],
        });
      }
      const opsMatch = path.match(/\/groups\/([^/]+)\/operations$/);
      if (opsMatch && method === "POST") {
        const gid = opsMatch[1]!;
        const meta = groupDocs.get(gid);
        const steps = (body?.steps ?? []) as Array<Record<string, unknown>>;
        if (meta) {
          for (const st of steps) {
            if (st.type === "school_year.bounds") meta.school_year_rev += 1;
            if (st.type === "student.add") meta.students.push(String(st.name));
          }
        }
        return json({ operation_id: crypto.randomUUID(), group_revision: 2, changes: [] }, 201);
      }
      return json({ detail: "not_found" }, 404);
    });
    return { api, calls, groupDocs };
  }

  it("persiste 2 escuelas en Paso 1, aplica ciclo+3 trimestres a ambas en Paso 2 y guarda listas separadas en 1 lote atómico por grupo en Paso 3", async () => {
    const { api, calls, groupDocs } = mockOnboardingServer();
    const store = new SchoolContextStore(api);
    await store.load();
    const cycle = buildDefaultCycleDraft(new Date("2026-09-10T12:00:00Z"));
    expect(validateCycleDraft(cycle)).toBeNull();

    // Paso 1: 2 escuelas
    const g1 = await store.createSchoolAndGroup({
      shortName: "Primaria Reforma",
      grade: "4.º A",
      shift: "Matutino",
      startOn: cycle.startOn,
      endOn: cycle.endOn,
    });
    const g2 = await store.createSchoolAndGroup({
      shortName: "Primaria Niños Héroes",
      grade: "2.º B",
      shift: "Vespertino",
      startOn: cycle.startOn,
      endOn: cycle.endOn,
    });
    expect(g1.ok && g2.ok).toBe(true);
    if (!g1.ok || !g2.ok) return;

    // Paso 2: ciclo y 3 trimestres para ambos grupos
    await saveOnboardingCycle(api, [g1.group.id, g2.group.id], cycle);
    const cycleOps = calls.filter(
      (c) =>
        c.method === "POST" &&
        c.path.endsWith("/operations") &&
        ((c.body as { steps: { type: string }[] }).steps[0]?.type === "school_year.bounds"),
    );
    expect(cycleOps).toHaveLength(2);
    for (const op of cycleOps) {
      const types = (op.body as { steps: { type: string }[] }).steps.map((s) => s.type);
      expect(types).toEqual(["school_year.bounds", "period.set", "period.set", "period.set"]);
    }

    // Paso 3: listas separadas por escuela, enviadas en 1 lote atómico por grupo
    await saveOnboardingRosters(
      api,
      [
        { groupId: g1.group.id, names: ["Ana López", "Bruno Díaz"] },
        { groupId: g2.group.id, names: ["Camila Mora", "Diego Soto", "Elena Cruz"] },
      ],
      cycle.startOn,
      "2026-09-10",
    );

    expect(groupDocs.get(g1.group.id)?.students).toEqual(["Ana López", "Bruno Díaz"]);
    expect(groupDocs.get(g2.group.id)?.students).toEqual([
      "Camila Mora",
      "Diego Soto",
      "Elena Cruz",
    ]);

    const studentOps = calls.filter(
      (c) =>
        c.method === "POST" &&
        c.path.endsWith("/operations") &&
        ((c.body as { steps: { type: string }[] }).steps[0]?.type === "student.add"),
    );
    expect(studentOps).toHaveLength(2);
    expect((studentOps[0]!.body as { steps: unknown[] }).steps).toHaveLength(2);
    expect((studentOps[1]!.body as { steps: unknown[] }).steps).toHaveLength(3);
  });

  it("«Hacerlo después» (listas vacías) no envía POST de student.add y rechaza trimestres solapados", async () => {
    const { api, calls } = mockOnboardingServer();
    await saveOnboardingRosters(
      api,
      [{ groupId: "11111111-1111-4111-8111-111111111111", names: [] }],
      "2026-08-31",
      "2026-09-10",
    );
    expect(calls).toHaveLength(0);

    const overlapping = buildDefaultCycleDraft(new Date("2026-09-10T12:00:00Z"));
    overlapping.periods[1].start = overlapping.periods[0].end; // se encima con el 1.er trimestre
    expect(validateCycleDraft(overlapping)).toMatch(/encimarse/i);
  });

  it("renderiza el asistente Barro en Paso 1 con opción de segunda escuela y sin marcadores de ejemplo", () => {
    const { api } = mockOnboardingServer();
    const store = new SchoolContextStore(api);
    const html = renderToStaticMarkup(
      createElement(BarroOnboardingWizard, {
        api,
        schools: store,
        onOpenSchools: vi.fn(),
        onComplete: vi.fn(),
      }),
    );
    expect(html).toContain("Tu escuela y grupo");
    expect(html).toContain("+ Agregar segunda escuela");
    expect(html).toContain("Ciclo escolar");
    expect(html).toContain("Alumnos");
    expect(html).toContain("Abrir Escuelas y grupos");
    expect(html).not.toContain("Benito Juárez");
    expect(html).not.toContain("Miguel Hidalgo");
    expect(html).not.toContain("Docente Ejemplo");
    expect(html).not.toContain("Adjuntar");
  });

  it("Paso 3 idempotente (2 escuelas): si Escuela 1 guarda y Escuela 2 falla, el reintento no reenvía Escuela 1", async () => {
    const g1 = "11111111-1111-4111-8111-111111111111";
    const g2 = "22222222-2222-4222-8222-222222222222";
    const calls: { groupId: string; idempotencyKey: string | null; studentIds: string[] }[] = [];
    let failG2Once = true;

    const api = new AcentaApi(session, async (rawPath, init) => {
      const path = String(rawPath);
      const match = path.match(/\/groups\/([^/]+)\/operations$/);
      if (!match) return json({ detail: "not_found" }, 404);
      const gid = match[1]!;
      const body = JSON.parse(String(init?.body ?? "{}")) as { steps: { id: string }[] };
      const key = new Headers(init?.headers).get("Idempotency-Key");
      calls.push({
        groupId: gid,
        idempotencyKey: key,
        studentIds: body.steps.map((s) => s.id),
      });
      if (gid === g2 && failG2Once) {
        failG2Once = false;
        return json({ detail: "unavailable" }, 503);
      }
      return json({ operation_id: key ?? crypto.randomUUID(), group_revision: 2, changes: [] }, 201);
    });

    const rosterState = createRosterSaveState();
    const rosters = [
      { groupId: g1, names: ["Ana López", "Bruno Díaz"] },
      { groupId: g2, names: ["Camila Mora", "Diego Soto"] },
    ];

    await expect(
      saveOnboardingRosters(api, rosters, "2026-08-31", "2026-09-10", rosterState),
    ).rejects.toThrow();

    expect(rosterState.savedGroupIds.has(g1)).toBe(true);
    expect(rosterState.savedGroupIds.has(g2)).toBe(false);
    expect(calls.filter((c) => c.groupId === g1)).toHaveLength(1);
    expect(calls.filter((c) => c.groupId === g2)).toHaveLength(1);

    // Reintento: NO debe reenviar Escuela 1 y debe reutilizar la misma clave/IDs para Escuela 2
    await saveOnboardingRosters(api, rosters, "2026-08-31", "2026-09-10", rosterState);

    const g1Calls = calls.filter((c) => c.groupId === g1);
    const g2Calls = calls.filter((c) => c.groupId === g2);
    expect(g1Calls).toHaveLength(1);
    expect(g2Calls).toHaveLength(2);
    expect(g2Calls[1]!.idempotencyKey).toBe(g2Calls[0]!.idempotencyKey);
    expect(g2Calls[1]!.studentIds).toEqual(g2Calls[0]!.studentIds);
    expect(rosterState.savedGroupIds.has(g2)).toBe(true);
  });

  it("Paso 3 idempotente (timeout/red en Escuela 1): el reintento reutiliza exactamente la misma Idempotency-Key y los mismos student.id", async () => {
    const g1 = "33333333-3333-4333-8333-333333333333";
    const attempts: { idempotencyKey: string | null; studentIds: string[] }[] = [];
    let simulateTimeout = true;

    const api = new AcentaApi(session, async (rawPath, init) => {
      const path = String(rawPath);
      if (!path.endsWith(`/groups/${g1}/operations`)) return json({ detail: "not_found" }, 404);
      const body = JSON.parse(String(init?.body ?? "{}")) as { steps: { id: string }[] };
      const key = new Headers(init?.headers).get("Idempotency-Key");
      attempts.push({
        idempotencyKey: key,
        studentIds: body.steps.map((s) => s.id),
      });
      if (simulateTimeout) {
        simulateTimeout = false;
        throw new DOMException("The operation was aborted.", "AbortError");
      }
      return json({ operation_id: key ?? crypto.randomUUID(), group_revision: 2, changes: [] }, 201);
    });

    const rosterState = createRosterSaveState();
    const rosters = [{ groupId: g1, names: ["Mateo Cruz", "Sofía López", "Carlos Díaz"] }];

    await expect(
      saveOnboardingRosters(api, rosters, "2026-08-31", "2026-09-10", rosterState),
    ).rejects.toThrow();
    expect(rosterState.savedGroupIds.has(g1)).toBe(false);

    await saveOnboardingRosters(api, rosters, "2026-08-31", "2026-09-10", rosterState);

    expect(attempts).toHaveLength(2);
    expect(attempts[0]!.idempotencyKey).toBeTruthy();
    expect(attempts[1]!.idempotencyKey).toBe(attempts[0]!.idempotencyKey);
    expect(attempts[1]!.studentIds).toEqual(attempts[0]!.studentIds);
    expect(rosterState.savedGroupIds.has(g1)).toBe(true);
  });

  it("Bloqueante 3: sólo muestra una única instancia del asistente cuando syncStatus === 'synced' (nunca en 'idle' ni 'error', y nunca en Chat)", async () => {
    // 1. Reglas de visibilidad por syncStatus
    expect(
      shouldShowBarroOnboarding({
        isDemo: false,
        onboardingActive: false,
        syncStatus: "idle",
        schoolsCount: 0,
        hasGroupRepo: false,
      }),
    ).toBe(false);
    expect(
      shouldShowBarroOnboarding({
        isDemo: false,
        onboardingActive: false,
        syncStatus: "loading",
        schoolsCount: 0,
        hasGroupRepo: false,
      }),
    ).toBe(false);
    expect(
      shouldShowBarroOnboarding({
        isDemo: false,
        onboardingActive: false,
        syncStatus: "error",
        schoolsCount: 0,
        hasGroupRepo: false,
      }),
    ).toBe(false);
    expect(
      shouldShowSchoolsLoadError({
        isDemo: false,
        onboardingActive: false,
        syncStatus: "error",
        schoolsCount: 0,
        hasGroupRepo: false,
      }),
    ).toBe(true);
    expect(
      shouldShowBarroOnboarding({
        isDemo: false,
        onboardingActive: false,
        syncStatus: "synced",
        schoolsCount: 0,
        hasGroupRepo: false,
      }),
    ).toBe(true);
    // Mientras el flujo de incorporación ya inició (Paso 2 / Paso 3), permanece montado aunque ya exista escuela
    expect(
      shouldShowBarroOnboarding({
        isDemo: false,
        onboardingActive: true,
        syncStatus: "synced",
        schoolsCount: 1,
        hasGroupRepo: true,
      }),
    ).toBe(true);

    // 2. Renderizado real de AcentaApp en idle -> NO renderiza BarroOnboardingWizard
    const idleController = new AcentaController(
      new AcentaApi(session, async () => json({ detail: "not_found" }, 404)),
    );
    const idleHtml = renderToStaticMarkup(createElement(AcentaApp, { controller: idleController }));
    expect(idleHtml).not.toContain("ob-wizard");
    expect(idleHtml).not.toContain("Tu escuela y grupo");

    // 3. Renderizado real de AcentaApp en error -> NO renderiza BarroOnboardingWizard, muestra aviso con Reintentar
    const errorController = new AcentaController(
      new AcentaApi(session, async () => json({ detail: "unavailable" }, 503)),
    );
    await errorController.schools.load();
    expect(errorController.schools.snapshot().syncStatus).toBe("error");
    const errorHtml = renderToStaticMarkup(createElement(AcentaApp, { controller: errorController }));
    expect(errorHtml).not.toContain("ob-wizard");
    expect(errorHtml).toContain("No pudimos cargar tus escuelas");
    expect(errorHtml).toContain("Reintentar");

    // 4. Renderizado real de AcentaApp en synced con 0 escuelas -> EXACTAMENTE UNA instancia de ob-wizard en home y en alumnos, y 0 en Chat
    const { api } = mockOnboardingServer();
    const syncedController = new AcentaController(api);
    await syncedController.schools.load();
    expect(syncedController.schools.snapshot().syncStatus).toBe("synced");

    const homeHtml = renderToStaticMarkup(createElement(AcentaApp, { controller: syncedController }));
    expect(homeHtml.match(/class="ob-wizard/g) ?? []).toHaveLength(1);

    syncedController.navigate("alumnos");
    const alumnosHtml = renderToStaticMarkup(createElement(AcentaApp, { controller: syncedController }));
    expect(alumnosHtml.match(/class="ob-wizard/g) ?? []).toHaveLength(1);

    // Chat por sí solo nunca monta BarroOnboardingWizard
    const chatHtml = renderToStaticMarkup(
      createElement(Chat, {
        controller: syncedController,
        onPlan: () => {},
        onContext: () => {},
      }),
    );
    expect(chatHtml).not.toContain("ob-wizard");
  });
});
