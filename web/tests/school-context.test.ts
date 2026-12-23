import { describe, expect, it } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import { AcentaController } from "../src/acenta/controller";
import { SchoolContextStore } from "../src/acenta/school-context";
import { json, session } from "./acenta-fixtures";
import { exampleSchoolApi, seedExampleSchools } from "./school-fixtures";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function seeded() {
  const store = new SchoolContextStore();
  seedExampleSchools(store);
  return store;
}

interface Call {
  url: string;
  method: string;
  body?: string;
  key: string | null;
}

/** Servidor mínimo de la API de 0018 para probar la tienda sin red. */
function schoolServer(initial = exampleSchoolApi()) {
  const calls: Call[] = [];
  const state = structuredClone(initial);
  const api = new AcentaApi(session, (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : undefined;
    const key = new Headers(init?.headers).get("Idempotency-Key");
    calls.push({ url, method, body, key });
    const path = url.split(`/scopes/${session.scopeId}/`)[1];
    const parsed = body ? JSON.parse(body) : {};
    if (method === "GET" && path === "schools") return Promise.resolve(json(state.schools));
    if (method === "GET" && path === "groups") return Promise.resolve(json(state.groups));
    if (path === "workspace-selection") {
      if (method === "PUT") Object.assign(state.selection, parsed);
      return Promise.resolve(json(state.selection));
    }
    if (method === "POST" && path === "schools") {
      const school = { id: key!, name: parsed.name, shift: parsed.shift, color: "#3d6b59", revision: 1, created_at: "" };
      state.schools.items.push(school);
      return Promise.resolve(json(school, 201));
    }
    if (method === "POST" && path === "groups") {
      const group = {
        id: key!,
        school_id: parsed.school_id,
        grade: parsed.grade,
        name: "",
        revision: 1,
        created_at: "",
        subjects: (parsed.subjects as string[]).map((name, position) => ({
          id: crypto.randomUUID(),
          name,
          active_topic: "",
          position,
          revision: 1,
        })),
      };
      state.groups.items.push(group);
      return Promise.resolve(json(group, 201));
    }
    const subjects = path?.match(/^groups\/([^/]+)\/subjects$/);
    if (method === "POST" && subjects) {
      if (parsed.name === "Rechazada") return Promise.resolve(json({ detail: "limit_reached" }, 422));
      return Promise.resolve(json({ id: key, name: parsed.name, active_topic: "", position: 9, revision: 1 }, 201));
    }
    return Promise.resolve(json({ detail: "not_found" }, 404));
  });
  return { api, calls, state };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("SchoolContextStore", () => {
  it("starts empty: no fictitious schools without data", () => {
    const store = new SchoolContextStore();
    const snap = store.snapshot();
    expect(snap.schools).toEqual([]);
    expect(store.hasGroups()).toBe(false);
    expect(store.getActiveChannelKey()).toBe("");
    expect(JSON.stringify(snap)).not.toMatch(/Benito|Hidalgo/);
    expect(store.switchSchool("benito")).toBe(false);
    expect(store.addSubject("benito", "Geografía")).toBeNull();
  });

  it("an account whose API has no schools stays empty after load", async () => {
    const { api } = schoolServer({
      schools: { items: [] },
      groups: { items: [] },
      selection: { group_id: null, subject_id: null, agent_mode: "orchestrator", revision: 0 },
    } as unknown as ReturnType<typeof exampleSchoolApi>);
    const store = new SchoolContextStore(api);
    expect(await store.load()).toBe(true);
    expect(store.snapshot().schools).toEqual([]);
    expect(store.snapshot().syncStatus).toBe("synced");
    expect(store.getActiveSchool().id).toBe("");
  });

  it("no da la cuenta por vacía hasta que la carga termina bien", async () => {
    const { api } = schoolServer({
      schools: { items: [] },
      groups: { items: [] },
      selection: { group_id: null, subject_id: null, agent_mode: "orchestrator", revision: 0 },
    } as unknown as ReturnType<typeof exampleSchoolApi>);
    const store = new SchoolContextStore(api);
    const loading = store.load();
    expect(store.groupsKnown()).toBe(false);
    await loading;
    expect(store.groupsKnown()).toBe(true);

    const failing = new SchoolContextStore(new AcentaApi(session, () => Promise.reject(new Error("red"))));
    expect(await failing.load()).toBe(false);
    expect(failing.groupsKnown()).toBe(false);
  });

  it("remembers each school's last active subject when switching schools", () => {
    const store = seeded();
    expect(store.selectSubject("benito", "benito-cie")).toBe(true);
    expect(store.getActiveSubject().name).toBe("Ciencias Naturales");

    expect(store.switchSchool("hidalgo")).toBe(true);
    expect(store.getActiveSchool().shortName).toBe("Miguel Hidalgo");
    expect(store.getActiveSubject().name).toBe("Matemáticas");

    expect(store.selectSubject("hidalgo", "hidalgo-con")).toBe(true);
    expect(store.getActiveSubject().name).toBe("Conocimiento del Medio");

    expect(store.switchSchool("benito")).toBe(true);
    expect(store.getActiveSubject().name).toBe("Ciencias Naturales");

    expect(store.switchSchool("hidalgo")).toBe(true);
    expect(store.getActiveSubject().name).toBe("Conocimiento del Medio");
  });

  it("adds subjects with client UUIDs, deduplicates case-insensitively, and rejects blanks", () => {
    const store = seeded();
    expect(store.addSubject("benito", "   ")).toBeNull();

    const created = store.addSubject("benito", "  Geografía  ");
    expect(created?.name).toBe("Geografía");
    expect(created?.id).toMatch(UUID);
    expect(store.getActiveSubject().id).toBe(created?.id);

    const countBefore = store.getActiveSchool().subjects.length;
    const duplicate = store.addSubject("benito", "geografía");
    expect(duplicate?.id).toBe(created?.id);
    expect(store.getActiveSchool().subjects).toHaveLength(countBefore);
  });

  it("creates a school and group locally with initials, expanded grade, and starter subjects", () => {
    const store = new SchoolContextStore();
    const added = store.addSchool({
      shortName: "Niños Héroes",
      grade: "5.º B",
      shift: "Vespertino",
    });
    expect(added?.initials).toBe("NH");
    expect(added?.gradeLong).toBe("5.º de primaria");
    expect(added?.shift).toBe("Vespertino");
    expect(added?.id).toMatch(UUID);
    expect(added?.subjects.map((s) => s.name)).toEqual(["Matemáticas", "Español"]);
    expect(store.getActiveSchool().id).toBe(added?.id);
    expect(store.getActiveSubject().name).toBe("Matemáticas");
    expect(store.getActiveChannelKey()).toBe(`orchestrator:${added?.id}`);

    expect(store.addSchool({ shortName: "  ", grade: "1.º A" })).toBeNull();
    expect(store.addSchool({ shortName: "Sin grado", grade: " " })).toBeNull();
  });

  it("tracks scheduled print indicator and notifies subscribers once per change", () => {
    const store = new SchoolContextStore();
    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });
    store.setHasScheduledPrint(true);
    store.setHasScheduledPrint(true);
    expect(store.snapshot().hasScheduledPrint).toBe(true);
    expect(notifications).toBe(1);

    store.setHasScheduledPrint(false);
    expect(store.snapshot().hasScheduledPrint).toBe(false);
    expect(notifications).toBe(2);
    unsub();
  });

  it("purges session-scoped school and subject names on controller closeSession", () => {
    const api = new AcentaApi(session, () =>
      Promise.resolve(json({ items: [], next_cursor: null })),
    );
    const controller = new AcentaController(api);
    controller.schools.addSchool({
      shortName: "Escuela Privada Confidencial",
      grade: "6.º C",
    });
    controller.schools.addSubject(
      controller.schools.getActiveSchool().id,
      "Materia Privada",
    );
    controller.schools.setHasScheduledPrint(true);

    controller.closeSession();

    const serialized = JSON.stringify(controller.schools.snapshot());
    expect(serialized).not.toContain("Escuela Privada Confidencial");
    expect(serialized).not.toContain("Materia Privada");
    expect(controller.schools.snapshot().schools).toEqual([]);
    expect(controller.schools.snapshot().hasScheduledPrint).toBe(false);
    expect(controller.schools.addSubject("benito", "Post cierre")).toBeNull();
  });

  it("hydrates from the 0018 API and persists mutations once loaded", async () => {
    const { api, calls } = schoolServer();
    const store = new SchoolContextStore(api);
    // Antes de load() todo queda en memoria: ninguna llamada.
    store.addSchool({ shortName: "Local", grade: "1.º A" });
    expect(calls).toHaveLength(0);

    expect(await store.load()).toBe(true);
    expect(calls.map((c) => `${c.method} ${c.url.split("/").pop()}`).sort()).toEqual([
      "GET groups",
      "GET schools",
      "GET workspace-selection",
    ]);
    expect(store.snapshot().schools.map((sc) => sc.shortName)).toEqual([
      "Benito Juárez",
      "Miguel Hidalgo",
    ]);
    expect(store.getActiveSchool().id).toBe("benito");
    expect(store.getActiveSubject().id).toBe("benito-mat");
    calls.length = 0;

    store.selectSubject("hidalgo", "hidalgo-esp");
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("PUT");
    expect(JSON.parse(calls[0].body!)).toEqual({
      group_id: "hidalgo",
      subject_id: "hidalgo-esp",
      agent_mode: "subject",
    });

    calls.length = 0;
    const geo = store.addSubject("hidalgo", "Geografía");
    await flush();
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toContain("/groups/hidalgo/subjects");
    expect(calls[0].key).toBe(geo?.id);
    expect(JSON.parse(calls[0].body!)).toEqual({ name: "Geografía" });

    // Un rechazo del servidor retira la materia optimista.
    const rejected = store.addSubject("hidalgo", "Rechazada");
    await flush();
    await flush();
    expect(store.getActiveSchool().subjects.some((sub) => sub.id === rejected?.id)).toBe(false);
    expect(store.snapshot().syncStatus).toBe("error");
  });

  it("creates school, group and selection through the API with the same client UUIDs", async () => {
    const { api, calls, state } = schoolServer();
    const store = new SchoolContextStore(api);
    await store.load();
    calls.length = 0;

    const added = store.addSchool({ shortName: "Niños Héroes", grade: "5.º B" });
    for (let i = 0; i < 6; i += 1) await flush();
    const [school, group, selection] = calls;
    expect(school.method).toBe("POST");
    expect(school.url).toMatch(/\/schools$/);
    expect(school.key).toBe(added?.schoolId);
    expect(group.url).toMatch(/\/groups$/);
    expect(group.key).toBe(added?.id);
    expect(JSON.parse(group.body!)).toEqual({
      school_id: added?.schoolId,
      grade: "5.º B",
      subjects: ["Matemáticas", "Español"],
    });
    expect(selection.method).toBe("PUT");
    const serverSubjects = state.groups.items.at(-1)!.subjects.map((s) => s.id);
    expect(store.getActiveSchool().subjects.map((s) => s.id)).toEqual(serverSubjects);
    expect(store.getActiveSchool().color).toBe("#3d6b59");
    expect(store.getActiveChannelKey()).toBe(`orchestrator:${added?.id}`);
  });
});
