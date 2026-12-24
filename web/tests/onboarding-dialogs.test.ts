import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import { SchoolContextStore } from "../src/acenta/school-context";
import { GroupWorkspaceView, formatGroupLabel, monthlyDelivery } from "../src/acenta/grupo";
import { DeliveryDocument } from "../src/acenta/grupo/DeliveryDocument";
import { applyPeriodEdit } from "../src/acenta/grupo/SchoolYearView";
import { MemoryGroupRepository, buildGroupState } from "../src/acenta/grupo/demo";
import { LunaCard, type LunaTurn } from "../src/acenta/luna";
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

  it("SchoolYearView renderiza los 3 trimestres editables cuando periods está vacío y llama a updatePeriod", () => {
    const base = buildGroupState();
    base.schoolYear.periods = [];
    const repo = new MemoryGroupRepository(base);
    const html = renderToStaticMarkup(
      createElement(GroupWorkspaceView, {
        view: "ciclo",
        repo,
        memory: new Map(),
        navigate: () => {},
      }),
    );

    expect(html).toContain("1.er trimestre");
    expect(html).toContain("2.º trimestre");
    expect(html).toContain("3.er trimestre");
    expect(html).toContain('aria-label="Inicio del 1.er trimestre"');
    expect(html).toContain('aria-label="Fin del 1.er trimestre"');
    expect(html).toContain('aria-label="Inicio del 2.º trimestre"');
    expect(html).toContain('aria-label="Fin del 2.º trimestre"');
    expect(html).toContain('aria-label="Inicio del 3.er trimestre"');
    expect(html).toContain('aria-label="Fin del 3.er trimestre"');
    // Un trimestre sin fechas no debe marcarse como "Cerrado".
    expect(html).not.toContain(">Cerrado<");

    const updateSpy = vi.spyOn(repo, "updatePeriod");
    expect(applyPeriodEdit(repo, 1, "2026-11-30", "2026-08-31").ok).toBe(false);
    expect(updateSpy).not.toHaveBeenCalled();

    expect(applyPeriodEdit(repo, 1, "2026-08-31", "2026-11-27").ok).toBe(true);
    expect(updateSpy).toHaveBeenCalledWith(1, "2026-08-31", "2026-11-27");
    expect(repo.snapshot().schoolYear.periods).toEqual([
      { n: 1, start: "2026-08-31", end: "2026-11-27" },
    ]);
  });

  it("formatGroupLabel y las vistas no dejan puntos colgantes cuando group.name es vacío", () => {
    expect(formatGroupLabel({ grade: "4.º A", name: "" })).toBe("4.º A");
    expect(formatGroupLabel({ grade: "4.º", name: "A" })).toBe("4.º A");
    expect(formatGroupLabel({ grade: "4.º", name: "4.º A" })).toBe("4.º A");
    expect(formatGroupLabel({ grade: "", name: "" })).toBe("");

    const base = buildGroupState();
    base.group = {
      ...base.group,
      school: "Primaria Reforma",
      grade: "4.º A",
      name: "",
    };
    const repo = new MemoryGroupRepository(base);
    const memory = new Map<string, unknown>();

    const studentsHtml = renderToStaticMarkup(
      createElement(GroupWorkspaceView, { view: "alumnos", repo, memory, navigate: () => {} }),
    );
    expect(studentsHtml).toContain("4.º A · Alumnos");
    expect(studentsHtml).not.toContain("> · Alumnos<");

    const deliveryViewHtml = renderToStaticMarkup(
      createElement(GroupWorkspaceView, { view: "entrega", repo, memory, navigate: () => {} }),
    );
    expect(deliveryViewHtml).toContain("4.º A · Se arma sola con lo que registraste");
    expect(deliveryViewHtml).not.toContain("> · Se arma");
    expect(deliveryViewHtml).not.toContain("·  ·");

    const deliveryDocHtml = renderToStaticMarkup(
      createElement(DeliveryDocument, {
        input: {
          delivery: monthlyDelivery(base, "2026-11"),
          group: base.group,
          contents: base.contents,
          annexMarks: base.annexMarks,
          attendance: base.attendance,
        },
      }),
    );
    expect(deliveryDocHtml).toContain("Primaria Reforma · 4.º A · Noviembre 2026");
    expect(deliveryDocHtml).toContain("Primaria Reforma · 4.º A");
    expect(deliveryDocHtml).not.toContain("·  ·");

    const attendance = { kind: "attendance" as const, date: base.today, affectedIds: [], disambiguations: [] };
    const gone = { studentId: "ya-no-esta" };
    const cardWith = (payload: LunaTurn["payload"], empty = false) => renderToStaticMarkup(
      createElement(LunaCard, {
        turn: {
          id: "t1",
          createdAt: "08:00",
          userText: "pasé lista",
          assistantText: "Listo.",
          mentions: [],
          status: "saved",
          payload,
          hasDirectControls: true,
        },
        state: empty ? { ...repo.snapshot(), students: [] } : repo.snapshot(),
        repo,
        activeSplitTurnId: null,
        handlers: {
          onUndo: () => {},
          onRetry: () => {},
          onOpenSideBySide: () => {},
          onSendFollowUp: () => {},
          onSwapDisambiguation: () => {},
          onRevertPrinter: () => {},
          onUpdateImportDay: () => {},
          onAttachFile: () => {},
          onCancelImport: () => {},
          onSelectInstrumentStudent: () => {},
          onSelectInstrumentContent: () => {},
        },
      }),
    );
    const lunaCardHtml = cardWith(attendance);
    // Una corrección de quien ya no está no enseña el nombre de otro alumno ni falla con el grupo vacío.
    for (const empty of [false, true]) {
      expect(cardWith({ ...attendance, correctionDiff: { ...gone, from: "absent", to: "present" } }, empty)).toContain("Alumno eliminado");
      expect(cardWith({ ...attendance, kind: "annex", annexId: base.annexes[0]!.id, annexNumber: 1, correctionDiff: { ...gone, from: "No cumplió", to: "Cumplió" } }, empty)).toContain("Alumno eliminado");
    }
    expect(lunaCardHtml).toContain("4.º A · Primaria Reforma");
    expect(lunaCardHtml).not.toContain("> · Primaria Reforma<");
  });
});
