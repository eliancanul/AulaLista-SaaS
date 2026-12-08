import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AcentaApi, type Transport } from "../src/acenta/api";
import { AuthApi, AuthController, parseSession } from "../src/acenta/auth";
import { AcentaController } from "../src/acenta/controller";
import { BarroSidebar, resolveTeacherDisplay } from "../src/acenta/BarroSidebar";
import {
  BarroOnboardingWizard,
  buildDefaultCycleDraft,
  saveOnboardingCycle,
  saveOnboardingRosters,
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

describe("QA #6 · BarroSidebar usa cuenta autenticada real y nunca Docente Ejemplo", () => {
  it("deriva nombre e iniciales reales desde el correo de sesión", () => {
    expect(resolveTeacherDisplay({ email: "elian.canul@escuela.mx" })).toEqual({
      name: "Elian Canul",
      initials: "EC",
      email: "elian.canul@escuela.mx",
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

  it("parseSession acepta email opcional y BarroSidebar nunca renderiza Docente Ejemplo", () => {
    const parsed = parseSession({
      principal_id: session.actorId,
      scope_id: session.scopeId,
      csrf_token: "csrf-real",
      email: "laura.mendez@sep.gob.mx",
    });
    expect(parsed.email).toBe("laura.mendez@sep.gob.mx");

    const html = renderToStaticMarkup(
      createElement(BarroSidebar, {
        mode: "lista",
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
        onSwitchSchool: () => {},
        onAddSchool: () => {},
        onOpenSupport: () => {},
        onRequestLogout: () => {},
        onCloseMobile: () => {},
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
});
