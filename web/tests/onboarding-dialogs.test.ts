import { describe, expect, it } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import { SchoolContextStore } from "../src/acenta/school-context";
import { MemoryGroupRepository, buildGroupState } from "../src/acenta/grupo/demo";
import { json, session } from "./acenta-fixtures";

describe("Incorporación, alta con ciclo y confirmaciones exactas (#189)", () => {
  it("crea escuela y grupo con fechas de ciclo escolar y rechaza fechas invertidas", async () => {
    const requests: { method: string; path: string; body: unknown }[] = [];
    const api = new AcentaApi(session, async (rawPath, init) => {
      const path = String(rawPath);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, path, body });
      if (path.endsWith("/schools") && method === "GET") return json({ items: [] });
      if (path.endsWith("/groups") && method === "GET") return json({ items: [] });
      if (path.endsWith("/workspace-selection") && method === "GET") {
        return json({ group_id: null, subject_id: null, agent_mode: "orchestrator", revision: 0 });
      }
      if (path.endsWith("/schools") && method === "POST") {
        const id = (init?.headers as Record<string, string>)?.["Idempotency-Key"] ?? "s-1";
        return json({ id, name: body.name, shift: body.shift, color: "#964e3b", revision: 1 }, 201);
      }
      if (path.endsWith("/groups") && method === "POST") {
        const id = (init?.headers as Record<string, string>)?.["Idempotency-Key"] ?? "g-1";
        return json(
          {
            id,
            school_id: body.school_id,
            grade: body.grade,
            name: body.name ?? "",
            revision: 1,
            subjects: (body.subjects ?? []).map((n: string, i: number) => ({
              id: `sub-${i}`,
              name: n,
              active_topic: "",
              position: i,
              revision: 1,
            })),
          },
          201,
        );
      }
      if (path.endsWith("/workspace-selection") && method === "PUT") {
        return json({ ...body, revision: 1 });
      }
      return json({ detail: "not_found" }, 404);
    });

    const store = new SchoolContextStore(api);
    await store.load();
    expect(store.hasGroups()).toBe(false);

    // Fechas invertidas rechazadas antes de tocar la API
    const badDates = await store.createSchoolAndGroup({
      shortName: "Emiliano Zapata",
      grade: "4.º A",
      shift: "Matutino",
      startOn: "2027-07-16",
      endOn: "2026-08-31",
    });
    expect(badDates.ok).toBe(false);
    expect(requests.filter((r) => r.method === "POST")).toHaveLength(0);

    // Alta válida envía start_on y end_on
    const created = await store.createSchoolAndGroup({
      shortName: "Emiliano Zapata",
      grade: "4.º A",
      shift: "Matutino",
      startOn: "2026-08-31",
      endOn: "2027-07-16",
    });
    expect(created.ok).toBe(true);
    expect(store.hasGroups()).toBe(true);
    const groupPost = requests.find((r) => r.method === "POST" && r.path.endsWith("/groups"));
    expect(groupPost?.body).toMatchObject({
      grade: "4.º A",
      start_on: "2026-08-31",
      end_on: "2027-07-16",
    });
  });

  it("exige confirmación exacta al eliminar grupo o escuela y envía DELETE con {confirm}", async () => {
    const deletes: { path: string; body: unknown }[] = [];
    const api = new AcentaApi(session, async (rawPath, init) => {
      const path = String(rawPath);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      if (path.endsWith("/schools") && method === "GET") {
        return json({
          items: [{ id: "11111111-1111-4111-8111-111111111111", name: "Zapata", shift: "Matutino", color: "#964e3b" }],
        });
      }
      if (path.endsWith("/groups") && method === "GET") {
        return json({
          items: [
            {
              id: "22222222-2222-4222-8222-222222222222",
              school_id: "11111111-1111-4111-8111-111111111111",
              grade: "4.º A",
              name: "",
              subjects: [],
            },
            {
              id: "33333333-3333-4333-8333-333333333333",
              school_id: "11111111-1111-4111-8111-111111111111",
              grade: "5.º B",
              name: "",
              subjects: [],
            },
          ],
        });
      }
      if (path.endsWith("/workspace-selection") && method === "GET") {
        return json({ group_id: "22222222-2222-4222-8222-222222222222", subject_id: null, agent_mode: "orchestrator" });
      }
      if (method === "DELETE") {
        deletes.push({ path, body });
        return new Response(null, { status: 204 });
      }
      if (path.endsWith("/workspace-selection") && method === "PUT") {
        return json(body);
      }
      return json({ detail: "not_found" }, 404);
    });

    const store = new SchoolContextStore(api);
    await store.load();
    expect(store.snapshot().schools).toHaveLength(2);

    // Confirmación incorrecta bloqueada
    const wrongGroup = await store.deleteGroup("22222222-2222-4222-8222-222222222222", "4.º B");
    expect(wrongGroup.ok).toBe(false);
    expect(deletes).toHaveLength(0);

    // Confirmación exacta borra el grupo
    const okGroup = await store.deleteGroup("22222222-2222-4222-8222-222222222222", "4.º A");
    expect(okGroup.ok).toBe(true);
    expect(store.snapshot().schools).toHaveLength(1);
    expect(deletes[0]).toMatchObject({ body: { confirm: "4.º A" } });

    // Confirmación incorrecta de escuela bloqueada
    const wrongSchool = await store.deleteSchool("11111111-1111-4111-8111-111111111111", "zapata");
    expect(wrongSchool.ok).toBe(false);

    // Confirmación exacta borra la escuela y sus grupos restantes
    const okSchool = await store.deleteSchool("11111111-1111-4111-8111-111111111111", "Zapata");
    expect(okSchool.ok).toBe(true);
    expect(store.hasGroups()).toBe(false);
    expect(deletes[1]).toMatchObject({ body: { confirm: "Zapata" } });
  });

  it("deleteStudent en MemoryGroupRepository exige nombre exacto y purga registros del alumno", async () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const target = repo.snapshot().students[0]!;
    await expect(repo.deleteStudent(target.id, "otro nombre")).rejects.toThrow(/confirmar/i);
    expect(repo.snapshot().students.some((s) => s.id === target.id)).toBe(true);

    await repo.deleteStudent(target.id, target.name);
    expect(repo.snapshot().students.some((s) => s.id === target.id)).toBe(false);
    expect(repo.snapshot().attendance.some((a) => a.studentId === target.id)).toBe(false);
  });
});
