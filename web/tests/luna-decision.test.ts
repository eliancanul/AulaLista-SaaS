import { describe, expect, it, vi } from "vitest";
import { AcentaApi, type Transport } from "../src/acenta/api";
import { AgentChatController, type ActiveAgentTarget } from "../src/acenta/agent-chat-controller";
import { attendanceStatusOf, type Student } from "../src/acenta/grupo";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import {
  DEFAULT_PRINTER_PREFS,
  maskStudents,
  runDecision,
  type GroupDecision,
} from "../src/acenta/luna";
import { session } from "./acenta-fixtures";

const setup = () => {
  const repo = new MemoryGroupRepository(buildGroupState());
  const id = (name: string) => repo.snapshot().students.find((s) => s.name.includes(name))!.id;
  const status = (name: string, date = TODAY) => attendanceStatusOf(repo.snapshot().attendance, id(name), date);
  const run = (text: string, decision: GroupDecision) =>
    runDecision(decision, text, maskStudents(text, repo.snapshot().students), repo, DEFAULT_PRINTER_PREFS);
  return { repo, id, status, run };
};
const attendance = (over: Partial<Extract<GroupDecision, { kind: "asistencia" }>> = {}): GroupDecision => ({
  kind: "asistencia",
  estado: "falta",
  todos: false,
  alumnos: ["A1"],
  no_encontrados: [],
  fecha: TODAY,
  ...over,
});
const annex = (over: Partial<Extract<GroupDecision, { kind: "anexo" }>> = {}): GroupDecision => ({
  kind: "anexo",
  numero: 1,
  alumnos_son: "no_entregaron",
  alumnos: ["A1"],
  no_encontrados: [],
  ...over,
});
const student = (id: string, name: string, over: Partial<Student> = {}) =>
  ({ id, name, listNumber: Number(id), joinedOn: "2026-08-01", ...over }) as Student;

describe("nombres de la lista fuera del mensaje", () => {
  const { students } = buildGroupState();

  it.each([
    ["Hoy no llegó la Regina, anda mala", "Hoy no llegó la [A1], anda mala"],
    ["FALTARON MATEO Y SOFIA", "FALTARON [A1] Y [A2]"],
    ["Ana Sofía Cano y Mateo Acosta Ruiz", "[A1] y [A2]"],
    ["faltó Mateo; Mateo sí avisó", "faltó [A1]; [A1] sí avisó"],
    ["Faltó Kevin", "Faltó Kevin"],
    ["Luna, faltó Elena", "Luna, faltó [A1]"],
    ["¿Qué tal la mamá de Regina Luna?", "¿Qué tal la mamá de [A1]?"],
  ])("%s", (text, expected) => {
    expect(maskStudents(text, students).text).toBe(expected);
  });

  it("no deja pasar ningún nombre ni apellido, escrito como sea", () => {
    for (const { name } of students) {
      const [surnames, given] = name.split(", ") as [string, string];
      for (const text of [`${given} ${surnames}`, name, `la mamá de ${given}`, `faltó ${surnames.toUpperCase()}`]) {
        const masked = maskStudents(text, students).text.toLowerCase();
        for (const word of name.toLowerCase().split(/[\s,]+/)) {
          expect(masked.split(/[^\p{L}]+/u), `${text} → ${masked}`).not.toContain(word);
        }
      }
    }
  });

  it("oculta también a quien ya no está inscrito y respeta apellidos con «de la»", () => {
    const roster = [
      student("1", "De la Cruz Pérez, María José", { leftOn: "2026-10-01" }),
      student("2", "Abril Soto, Julio"),
    ];
    expect(maskStudents("Faltó María José de la Cruz de nuevo", roster).text).toBe("Faltó [A1] de nuevo");
    expect(maskStudents("Faltó Julio el 3 de julio", roster).text).toBe("Faltó [A1] el 3 de julio");
    expect(maskStudents("Informe de rezago de abril", roster).text).toBe("Informe de rezago de abril");
    expect(maskStudents("Faltó Jose\u0301", roster).text).toBe("Faltó [A1]");
  });

  it("una alumna Luna, o un Julio y una Abril, no se confunden con la asistente ni con la fecha", () => {
    const roster = [student("1", "Pérez López, Ana"), student("2", "Pérez, Luna"), student("3", "Soto, Julio"), student("4", "Ruiz, Abril")];
    const mask = (text: string) => maskStudents(text, roster);
    expect(mask("Luna no vino").text).toBe("[A1] no vino");
    expect(mask("Luna Pérez no vino")).toMatchObject({ text: "[A1] no vino", marks: { A1: { candidates: ["2"] } } });
    expect(mask("No entregó el anexo 3 de Abril").text).toBe("No entregó el anexo 3 de [A1]");
    expect(mask("El anexo 3 de Julio Soto no está").text).toBe("El anexo 3 de [A1] no está");
    expect(mask("Faltó el 3 de Julio Soto").text).toBe("Faltó el 3 de [A1]");
    expect(maskStudents("Luna Martínez no vino", [student("1", "Luna Martínez, Diego")]).text).toBe("[A1] no vino");
    expect(maskStudents("Faltó O’Brien", [student("1", "O'Brien, Ian")]).text).toBe("Faltó [A1]");
  });

  it("separa nombres seguidos sin coma, pero no inventa a quien no existe", () => {
    const seguidos = maskStudents("Faltaron Mateo Regina", students);
    expect(seguidos.text).toBe("Faltaron [A1] [A2]");
    // Hay un Mateo y hay un Rivas, pero ningún Mateo Rivas.
    expect(maskStudents("Faltó Mateo Rivas", students).marks.A1!.candidates).toEqual([]);
  });
});

describe("ejecutar la decisión", () => {
  it("registra la falta dicha con otras palabras, en una operación, y resalta el nombre original", () => {
    const { status, run } = setup();
    const text = "Hoy no llegó la Regina, anda mala";
    const { turn } = run(text, attendance())!;
    expect(status("Regina")).toBe("absent");
    expect(turn.userText).toBe(text);
    expect(turn.mentions.map((m) => text.slice(m.start, m.end))).toEqual(["Regina"]);
    expect(turn.assistantText).toContain("faltas de hoy");
  });

  it("anota en la fecha que dijo la docente y no en hoy", () => {
    const { repo, status, run } = setup();
    const date = repo.snapshot().schoolYear.start;
    const before = status("Regina");
    const result = run("El primer día faltó Regina", attendance({ fecha: date }));
    expect(status("Regina", date)).toBe("absent");
    expect(status("Regina")).toBe(before);
    expect(result!.turn.assistantText).not.toContain("de hoy");
  });

  it("aplica la mejor coincidencia de un nombre repetido y deja cambiarla", () => {
    const { run } = setup();
    const { turn } = run("No vino Sofía", attendance())!;
    expect(turn.status).toBe("suggestion");
    expect(turn.payload.kind === "attendance" && turn.payload.disambiguations[0]!.candidates).toHaveLength(2);
  });

  it("«vinieron todos» cierra la lista y corrige las faltas del día", () => {
    const { repo, status, run } = setup();
    run("Faltó Regina", attendance());
    run("Siempre sí vinieron todos", attendance({ estado: "presente", todos: true, alumnos: [] }));
    expect(status("Regina")).toBe("present");
    expect(repo.snapshot().attendanceTaken).toContain(TODAY);
  });

  it("dice a quién nombró y no anotó", () => {
    const { status, run } = setup();
    const { turn } = run("Faltó Regina y Bruno llegó tarde", attendance())!;
    expect(status("Regina")).toBe("absent");
    expect(status("Zamora")).toBe("present");
    expect(turn.assistantText).toContain("De «Bruno» no anoté nada");
  });

  it.each(["No vino el 5", "Faltó #5", "Faltaron 5 y 8", "Faltaron 3, 5 y 8", "No llegó el cinco", "Faltó el número 5"])(
    "acepta números de lista: %s",
    (text) => {
      const { repo, run } = setup();
      run(text, attendance({ alumnos: ["#5"] }));
      const five = repo.snapshot().students.find((s) => s.listNumber === 5)!;
      expect(attendanceStatusOf(repo.snapshot().attendance, five.id, TODAY)).toBe("absent");
    },
  );

  it.each(["todo en sí menos #5", "todo en sí, menos el 5", "todo en sí excepto Regina, que no terminó"])(
    "«%s» deja al número 5 en No",
    (order) => {
      const { repo, id, run } = setup();
      const { turn } = run(`Lista de cotejo del huerto: ${order}`, { kind: "calificar", tipo: "cotejo", producto: "huerto" })!;
      const payload = turn.payload.kind === "instrument" ? turn.payload : null;
      const grade = (studentId: string) =>
        repo.snapshot().grades.find(
          (g) => g.instrumentId === payload!.instrumentId && g.studentId === studentId && g.contentId === payload!.activeContentId,
        )?.score;
      expect(id("Regina")).toBe(repo.snapshot().students.find((s) => s.listNumber === 5)!.id);
      expect(grade(id("Regina"))).toBe(0);
      expect(grade(id("Valeria"))).toBe(1);
    },
  );

  it("no califica a nadie si no reconoce la excepción", () => {
    const { repo, run } = setup();
    const before = structuredClone(repo.snapshot());
    const { turn } = run("Lista de cotejo del huerto: todo en sí menos Kevin", { kind: "calificar", tipo: "cotejo", producto: "huerto" })!;
    expect(turn.assistantText).toContain("Kevin");
    expect(repo.snapshot()).toEqual(before);
  });

  it("«Sofía y Ana Sofía» son dos alumnas", () => {
    const { repo, run } = setup();
    const { turn } = run("Faltaron Sofía y Ana Sofía", attendance({ alumnos: ["A1", "A2"] }))!;
    expect(new Set(turn.payload.kind === "attendance" ? turn.payload.affectedIds : []).size).toBe(2);
    expect(repo.snapshot().students.length).toBeGreaterThan(2);
  });

  it.each<[string, string, GroupDecision, RegExp]>([
    ["un nombre desconocido", "Faltaron Regina y Kevin", attendance({ no_encontrados: ["Kevin"] }), /«Kevin»/],
    ["un número que no existe", "Faltó el 88", attendance({ alumnos: ["#88"] }), /«88»/],
    ["un alumno que nadie tiene completo", "Faltó Mateo Rivas", attendance(), /«Mateo Rivas»/],
    ["una fecha futura", "Mañana falta Regina", attendance({ fecha: "2027-01-29" }), /todavía no llega/],
    ["un domingo", "El domingo faltó Regina", attendance({ fecha: "2026-11-29" }), /no hubo clases/],
    [
      "un anexo que no existe",
      "Regina sí entregó el anexo 77",
      annex({ numero: 77, alumnos_son: "entregaron" }),
      /anexo 77/,
    ],
    [
      "un instrumento que no existe",
      "Califica la maqueta del volcán",
      { kind: "calificar", tipo: "rubrica", producto: "maqueta del volcán" },
      /maqueta del volcán/,
    ],
  ])("con %s avisa y no guarda nada", (_case, text, decision, message) => {
    const { repo, run } = setup();
    const before = structuredClone(repo.snapshot());
    const { turn } = run(text, decision)!;
    expect(turn.assistantText).toMatch(message);
    expect(turn.payload.kind).toBe("limits");
    expect(repo.snapshot()).toEqual(before);
  });

  it.each<[string, GroupDecision]>([
    ["Faltó Regina", attendance({ alumnos: ["A7"] })],
    ["Vinieron todos menos Regina", attendance({ estado: "presente", todos: true })],
    ["No vino nadie", attendance({ todos: true, alumnos: [] })],
    ["Nadie entregó el anexo 1", annex({ alumnos: [] })],
    ["Vinieron todos menos Regina", attendance({ estado: "presente", todos: true, alumnos: [] })],
    ["Vinieron todos menos el 5", attendance({ estado: "presente", todos: true, alumnos: [] })],
    ["No vinieron todos", attendance({ estado: "presente", todos: true, alumnos: [] })],
    ["Todos entregaron el anexo 1 menos Regina", annex({ alumnos_son: "entregaron", alumnos: [] })],
    ["Faltó Regina", attendance({ alumnos: ["#5"] })],
    ["Hoy faltaron 5 niños", attendance({ alumnos: ["#5"] })],
    ["Hoy faltaron 5", attendance({ alumnos: ["#5"] })],
    ["Faltó alguien el 5 de octubre", attendance({ alumnos: ["#5"] })],
    ["Regina no trajo la tarea", annex({ numero: 77 })],
    ["Regina no trajo el anexo", annex({ numero: 77 })],
    ["La impresora", { kind: "impresora", copias: null, hora: null }],
    ["Algo nuevo", { kind: "del_futuro" } as unknown as GroupDecision],
  ])("«%s» sin una orden clara sigue como conversación y no guarda nada", (text, decision) => {
    const { repo, run } = setup();
    const before = structuredClone(repo.snapshot());
    expect(run(text, decision)).toBeNull();
    expect(repo.snapshot()).toEqual(before);
  });

  it("marca el anexo pedido: el 1 no es el 10", () => {
    const { repo, id, run } = setup();
    const { turn } = run("Regina no trajo el anexo 1", annex())!;
    const annexId = turn.payload.kind === "annex" ? turn.payload.annexId : "";
    const { annexes, annexMarks } = repo.snapshot();
    expect(annexes.find((a) => a.id === annexId)!.title).toMatch(/^Anexo 1 /);
    expect(annexMarks.find((m) => m.annexId === annexId && m.studentId === id("Regina"))!.done).toBe(false);
  });

  it("abre el instrumento que nombró aunque sea de otro tipo", () => {
    const { run } = setup();
    const { turn } = run("Voy a calificar la exposición", { kind: "calificar", tipo: "rubrica", producto: "exposición" })!;
    expect(turn.payload).toMatchObject({ kind: "instrument", instrumentKind: "scale" });
  });

  it("calificar un anexo o pedir rezago no dispara otra regla por sus palabras", () => {
    const { repo, run } = setup();
    const before = structuredClone(repo.snapshot());
    const { turn } = run("¿Cómo va el rezago? 3 copias del anexo 2 por favor", { kind: "rezago", periodo: "noviembre" })!;
    expect(turn.payload).toMatchObject({ kind: "rezago" });
    expect(repo.snapshot()).toEqual(before);
  });

  it("cambia la impresora con lo decidido", () => {
    const { run } = setup();
    const result = run("Que salgan dos y tempranito", { kind: "impresora", copias: 2, hora: "06:00" })!;
    expect(result.nextPrinter).toMatchObject({ copies: 2, time: "06:00" });
  });
});

describe("envío con decisión previa", () => {
  const target: ActiveAgentTarget = {
    channelKey: "orchestrator:g1",
    agentKind: "orchestrator",
    schoolId: "g1",
    schoolName: "Escuela",
    grade: "4.º A",
    shift: "",
    subjectId: null,
    subjectName: null,
  };
  const connect = async (decision: () => Response) => {
    const sent: { path: string; body: Record<string, unknown> }[] = [];
    const transport: Transport = async (url, init) => {
      const path = new URL(String(url), "https://acenta.test").pathname;
      if (path.endsWith("/capability")) return Response.json({ available: true, model: "fake" });
      if (init?.method !== "POST") return Response.json({ items: [] });
      sent.push({ path: path.split("/").at(-1)!, body: JSON.parse(String(init.body)) });
      if (path.endsWith("/decision")) return decision();
      return Response.json({ channel: { version: 1 }, turn: { number: 1 } }, { status: 201 });
    };
    const chat = new AgentChatController(new AcentaApi(session, transport));
    await chat.loadAvailability();
    chat.setDraft(target.channelKey, "Faltó Regina");
    return { chat, sent, thread: () => chat.threadFor(target.channelKey) };
  };
  const step = (apply: (d: unknown) => boolean | string) => ({ text: "Faltó [A1]", today: TODAY, apply: vi.fn(apply) });

  it("una acción se aplica una vez y no llega a la conversación", async () => {
    const { chat, sent, thread } = await connect(() => Response.json({ decision: attendance() }));
    const decide = step(() => true);
    const sending = chat.submit(target, decide);
    expect(thread()).toMatchObject({ status: "sending", sendingText: "Faltó Regina" });
    // Un segundo envío mientras decide no repite nada.
    expect(await chat.submit(target, decide)).toBe(false);
    expect(await sending).toBe(true);
    expect(decide.apply).toHaveBeenCalledExactlyOnceWith(attendance());
    expect(sent).toEqual([{ path: "decision", body: { text: "Faltó [A1]", today: TODAY } }]);
    expect(thread()).toMatchObject({ status: "idle", draft: "", sendingText: undefined });
  });

  it("lo que no es una acción llega a la conversación una sola vez", async () => {
    const { chat, sent } = await connect(() => Response.json({ decision: null }));
    expect(await chat.submit(target, step(() => false))).toBe(true);
    expect(sent.map((s) => s.path)).toEqual(["decision", "turns"]);
    expect(sent[1]!.body.text).toBe("Faltó Regina");
  });

  it("si la IA no puede decidir, quien envía usa su respaldo", async () => {
    const { chat, sent } = await connect(() => Response.json({ detail: "chat_budget_exhausted" }, { status: 429 }));
    const decide = step(() => true);
    expect(await chat.submit(target, decide)).toBe(true);
    expect(decide.apply).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(sent.map((s) => s.path)).toEqual(["decision"]);
  });

  it("si cambió el grupo, conserva el mensaje y explica que no guardó", async () => {
    const { chat, sent, thread } = await connect(() => Response.json({ decision: attendance() }));
    expect(await chat.submit(target, step(() => "Cambiaste de grupo"))).toBe(false);
    expect(sent.map((s) => s.path)).toEqual(["decision"]);
    expect(thread()).toMatchObject({ status: "error", error: "Cambiaste de grupo", draft: "Faltó Regina" });
    expect(thread().sendingText).toBeUndefined();
  });

  it("si la sesión terminó mientras decidía, no aplica nada", async () => {
    const { chat } = await connect(() => Response.json({ decision: attendance() }));
    const decide = step(() => true);
    const sending = chat.submit(target, decide);
    chat.close();
    expect(await sending).toBe(false);
    expect(decide.apply).not.toHaveBeenCalled();
  });
});
