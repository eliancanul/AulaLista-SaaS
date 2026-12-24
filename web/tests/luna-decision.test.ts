import { describe, expect, it, vi } from "vitest";
import { AcentaApi, type Transport } from "../src/acenta/api";
import { AgentChatController, type ActiveAgentTarget } from "../src/acenta/agent-chat-controller";
import { attendanceStatusOf, type Student } from "../src/acenta/grupo";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import {
  DEFAULT_PRINTER_PREFS,
  maskStudents,
  runDecision,
  runLocalCommand,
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
    ["Faltó Elena, gracias Luna", "Faltó [A1], gracias Luna"],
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
    expect(mask("Vino el 3 de Julio de Soto").text).toBe("Vino el 3 de [A1]");
    for (const name of ["O’Brien", "O´Brien", "OBrien"]) {
      expect(maskStudents(`Faltó ${name}`, [student("1", "O'Brien, Ian")]).text).toBe("Faltó [A1]");
    }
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

  it.each([
    "Vinieron todos", "Todo el grupo vino hoy", "Asistencia completa hoy", "No faltó nadie", "Hoy no hubo faltas",
    "Nadie faltó", "Vinieron los 30", "Luna, hoy sí vinieron todos, gracias", "No faltó ninguno", "Vino todo mundo", "Marca que vinieron todos", "No faltó nadie, vinieron todos", "Todos estuvieron presentes", "Cero faltas",
  ])("«%s» es todo el grupo", (text) => {
    const { repo, status, run } = setup();
    repo.setAttendanceStatus(repo.snapshot().students[4]!.id, TODAY, "absent");
    expect(run(text, attendance({ estado: "presente", todos: true, alumnos: [] }))).not.toBeNull();
    expect(status("Regina")).toBe("present");
  });

  it.each(["Todo el salón entregó el anexo 6", "Todos trajeron el anexo número 6", "Hoy todos hicieron el anexo #6"])(
    "«%s» marca el anexo a todos",
    (text) => {
      const { run } = setup();
      const { turn } = run(text, annex({ numero: 6, alumnos_son: "entregaron", alumnos: [] }))!;
      expect(turn.payload).toMatchObject({ kind: "annex", annexNumber: 6 });
    },
  );

  it.each([
    "No vino el 5", "Faltó #5", "Faltaron 5 y 8", "Faltaron 3, 5 y 8", "No llegó el cinco", "Faltó el número 5",
    "Faltó Regina y 5", "Faltaron 5 y Regina", "El alumno 5 no vino", "La alumna 5 faltó", "Faltó 5", "Faltas: 5",
    "Faltaron 5, 8, y 12", "Faltaron 3 5 8", "Faltaron el cinco y el ocho", "Ponle falta al 5", "Faltó el n.º 5", "Faltó el 5: está enfermo",
  ])(
    "acepta números de lista: %s",
    (text) => {
      const { repo, run } = setup();
      run(text, attendance({ alumnos: ["#5"] }));
      const five = repo.snapshot().students.find((s) => s.listNumber === 5)!;
      expect(attendanceStatusOf(repo.snapshot().attendance, five.id, TODAY)).toBe("absent");
    },
  );

  it.each([
    "todo en sí menos #5", "todo en sí, menos el 5", "todo en sí excepto Regina, que no terminó",
    "todo en sí a excepción de Regina", "todo en sí con excepción del 5", "todo en sí menos el n.º 5",
    "todo en sí menos Regina, gracias", "todo en sí menos Regina, ¡gracias! 🙏", "todo en sí menos Regina, por favor", "todo en sí menos #5 por favor, Luna",
    "todo en sí menos Regina y Mateo, muchas gracias Luna", "todo en sí menos Regina en el huerto",
  ])(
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
      if (order.includes("Mateo")) expect(grade(id("Mateo"))).toBe(0);
      // «Gracias, Luna» no señala a quien se apellida Luna.
      expect(grade(id("Torres"))).toBe(1);
    },
  );

  it.each([
    "Lista de cotejo del huerto: todo en sí menos Kevin",
    "Huerto: todo en sí, pero Regina no",
    "Huerto: todo en sí, Regina en no",
    "Huerto: todo en sí, Kevin no",
    "Huerto: Regina no, los demás todo en sí",
    "Huerto: todo en sí menos Regina que no trajo nada y el 8",
    "Huerto: todo en sí menos Regina porque no trajo y Bruno",
    "Huerto: todo en sí menos Regina. Tampoco Bruno",
    "Huerto: todo en sí menos Regina y Kevin",
    "Huerto: todo en sí menos Regina y Kevin, gracias",
    "Huerto: a Luna todo en sí",
    "Huerto: todo en sí menos el equipo 2",
    "Huerto: todo en sí menos el equipo de Regina",
    "Ponle a Kevin todo en sí en el huerto",
    "Huerto: todo en sí para las niñas",
    "Huerto: el equipo rojo todo en sí",
    "Huerto: todo en sí, Kevin pendiente",
    "Califica el huerto de Regina, todo en sí",
  ])("«%s»: no califica a nadie si la excepción no es clara", (text) => {
    const { repo, run } = setup();
    const before = structuredClone(repo.snapshot());
    const { turn } = run(text, { kind: "calificar", tipo: "cotejo", producto: "huerto" })!;
    expect(turn.assistantText).toContain("no califiqué a nadie");
    expect(repo.snapshot()).toEqual(before);
  });

  describe("«todo en sí» sin decir de qué", () => {
    const asked = "Todo en sí menos Regina, gracias";
    // El modelo real la leyó como asistencia y le quitó la falta a Regina.
    const asAttendance = attendance({ estado: "presente" });
    const withChecklists = (count: number) => {
      const state = buildGroupState();
      const [first] = state.instruments.filter((i) => i.kind === "checklist");
      state.instruments = [
        ...state.instruments.filter((i) => i.kind !== "checklist"),
        ...Array.from({ length: count }, (_, n) => ({ ...first!, id: `cotejo-${n}`, title: `Lista ${n}` })),
      ];
      const repo = new MemoryGroupRepository(state);
      const run = (decision: GroupDecision) =>
        runDecision(decision, asked, maskStudents(asked, state.students), repo, DEFAULT_PRINTER_PREFS)!;
      return { repo, run };
    };

    it.each<GroupDecision>([
      asAttendance,
      { kind: "calificar", tipo: "cotejo", producto: "" },
      { kind: "calificar", tipo: "rubrica", producto: "" },
    ])("con una sola lista la llena y no toca la asistencia", (decision) => {
      const { repo, run } = withChecklists(1);
      const { attendance: before, students } = structuredClone(repo.snapshot());
      expect(run(decision).turn.payload).toMatchObject({ instrumentId: "cotejo-0", defaultedYes: true });
      const regina = students.find((s) => s.name.includes("Regina"))!.id;
      const score = (id: string) =>
        repo.snapshot().grades.find((g) => g.instrumentId === "cotejo-0" && g.studentId === id)?.score;
      expect(score(regina)).toBe(0);
      expect(score(students.find((s) => s.name.includes("Valeria"))!.id)).toBe(1);
      expect(repo.snapshot().attendance).toEqual(before);
    });

    it.each([
      [0, /Todavía no tienes una lista de cotejo/],
      [2, /¿En cuál lista de cotejo\? Tienes «Lista 0», «Lista 1»/],
    ])("con %i listas pregunta o avisa, sin guardar", (count, message) => {
      const { repo, run } = withChecklists(count);
      const before = structuredClone(repo.snapshot());
      expect(run(asAttendance).turn.assistantText).toMatch(message);
      expect(repo.snapshot()).toEqual(before);
    });
  });

  it.each<[string, GroupDecision]>([
    ["Todos trajeron el anexo 1 menos Regina", annex({ alumnos_son: "entregaron" })],
    ["Hoy vinieron todos menos Regina", attendance({ estado: "presente" })],
  ])("«%s» decidido al revés no se guarda", (text, decision) => {
    const { repo, run } = setup();
    const before = structuredClone(repo.snapshot());
    expect(run(text, decision)!.turn.assistantText).toContain("no guardé nada");
    expect(repo.snapshot()).toEqual(before);
  });

  const came = attendance({ estado: "presente" });
  const late = attendance({ estado: "retardo" });
  const gave = annex({ alumnos_son: "entregaron" });
  it.each<[string, GroupDecision]>([
    ["Excepto Regina, todos trajeron el anexo 1", gave],
    ["Menos Regina, todos vinieron", came],
    ["Todos vinieron\nmenos Regina", came],
    ["Hoy vinieron todos a excepción de Regina", came],
    ["Quitando a Regina, todos trajeron el anexo 1", gave],
    ["Todos trajeron el anexo 1, pero Regina no", gave],
    ["Todos trajeron el anexo 1, Regina no", gave],
    ["Todos trajeron el anexo 1 excepto Regina", gave],
    ["Todos trajeron el anexo 1 salvo Regina", gave],
    ["Vino el grupo completo menos Regina", came],
    ["Hoy faltaron todos menos Regina", attendance()],
    ["Todos, menos Regina, faltaron hoy", attendance()],
    ["Todos llegaron tarde menos Regina", late],
    ["Todos olvidaron el anexo 1 menos Regina", annex()],
    ["Nadie trajo el anexo 1, sólo Regina", annex()],
    ["Se enfermaron todos menos Regina", attendance()],
    ["Hoy todos se quedaron en su casa menos Regina", attendance()],
    ["Hoy no vino nadie más que Regina", attendance()],
    ["Faltó el grupo entero menos Regina", attendance()],
    ["Faltaron toditos menos Regina", attendance()],
    ["Faltaron las niñas menos Regina", attendance()],
    ["Todos menos Regina faltaron", attendance()],
    ["Todos menos Regina no vinieron", attendance()],
    ["Vino Regina, todos los demás faltaron", attendance()],
    ["A todos se les pasó el anexo 1 menos a Regina", annex()],
    ["Todos dejaron en casa el anexo 1 menos Regina", annex()],
    ["El anexo 1 nadie lo trajo más que Regina", annex()],
    ["Vinieron todos con la excepción de Regina", came],
    ["Vinieron todos sin contar a Regina", came],
    ["Todos vinieron, faltó Regina", came],
    ["Vino todo el grupo exceptuando a Regina", came],
    ["Vino todo el mundo fuera de Regina", came],
    ["Toda la clase vino, únicamente Regina no", came],
    ["Todos trajeron el anexo 1, a Regina se le olvidó", gave],
    ["Todos vinieron menos el 5", attendance({ estado: "presente", alumnos: ["#5"] })],
  ])("«%s» con la decisión al revés no se guarda", (text, decision) => {
    const { repo, run } = setup();
    const before = structuredClone(repo.snapshot());
    expect(run(text, decision)!.turn.assistantText).toContain("no guardé nada");
    expect(repo.snapshot()).toEqual(before);
  });

  it.each<[string, GroupDecision, string]>([
    ["Excepto Regina, todos vinieron", attendance(), "absent"],
    ["Vinieron todos, sólo faltó Regina", attendance(), "absent"],
    ["Sólo faltó Regina, nadie más", attendance(), "absent"],
    ["Todos sí vinieron, pero Regina no", attendance(), "absent"],
    ["Todos llegaron a tiempo menos Regina", late, "late"],
    ["No faltó nadie, sólo Regina", attendance(), "absent"],
    ["Nadie faltó excepto Regina", attendance(), "absent"],
    ["Todos menos Regina, que no vino", attendance(), "absent"],
    ["Todos menos Regina vinieron", attendance(), "absent"],
    ["Vino todo el grupo menos Regina", attendance(), "absent"],
    ["Faltó Regina, pero nadie me avisó", attendance(), "absent"],
    ["Regina no vino, todos los demás sí", attendance(), "absent"],
    ["Todos vinieron menos el 5", attendance({ alumnos: ["#5"] }), "absent"],
    ["No faltó nadie, pero Regina llegó tarde", late, "late"],
    ["Todos faltaron, sólo vino Regina", came, "present"],
    ["Vinieron todos, al menos Regina sí vino", came, "present"],
    ["Los demás faltaron, por lo menos Regina ya llegó", came, "present"],
  ])("«%s» bien decidida sí se guarda", (text, decision, expected) => {
    const { repo, id, status, run } = setup();
    repo.setAttendanceStatus(id("Regina"), TODAY, expected === "present" ? "absent" : "present");
    run(text, decision);
    expect(status("Regina")).toBe(expected);
  });

  describe("elige la lista de «todo en sí»", () => {
    const lists = (...titles: string[]) => {
      const state = buildGroupState();
      const [first] = state.instruments.filter((i) => i.kind === "checklist");
      state.instruments = [
        ...state.instruments.filter((i) => i.kind !== "checklist"),
        ...titles.map((title, n) => ({ ...first!, id: `cotejo-${n}`, title, project: undefined })),
      ];
      const repo = new MemoryGroupRepository(state);
      const decide = (text: string, decision: GroupDecision) =>
        runDecision(decision, text, maskStudents(text, state.students), repo, DEFAULT_PRINTER_PREFS)!;
      const local = (text: string, offline = false) =>
        runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS, { offline });
      return { repo, decide, local };
    };
    const cotejo = (producto: string): GroupDecision => ({ kind: "calificar", tipo: "cotejo", producto });
    const two = ["Experimento del agua", "Lectura en voz alta"];

    it.each(["", "lista de cotejo", "cotejo", "todo en sí", "la lista", "Regina"])(
      "«%s» no dice cuál: pregunta",
      (producto) => {
        const { repo, decide } = lists(...two);
        const before = structuredClone(repo.snapshot());
        expect(decide("Todo en sí menos Regina", cotejo(producto)).turn.assistantText).toContain("¿En cuál lista de cotejo?");
        expect(repo.snapshot()).toEqual(before);
      },
    );

    it.each<GroupDecision>([came, cotejo("experimento"), cotejo("lista de cotejo"), cotejo("")])(
      "la que nombró en la frase manda aunque la decisión no la repita",
      (decision) => {
        const { decide } = lists(...two);
        const { turn } = decide("Lista de cotejo del experimento: todo en sí menos Regina", decision);
        expect(turn.payload).toMatchObject({ instrumentId: "cotejo-0", defaultedYes: true });
      },
    );

    it.each([
      "Todo en sí menos Regina porque no trajo agua",
      "Todo en sí menos Regina, que no terminó la lectura",
      "Lista de cotejo: todo en sí menos Regina porque habla en voz baja",
      "Todo en sí menos Regina, le faltó la lectura",
    ])("el motivo no elige la lista: «%s»", (text) => {
      const { repo, decide, local } = lists(...two);
      const before = structuredClone(repo.snapshot());
      expect(decide(text, cotejo("")).turn.assistantText).toContain("¿En cuál");
      expect(local(text).turn.assistantText).toContain("¿En cuál");
      expect(repo.snapshot()).toEqual(before);
    });

    it.each(["le faltó la conclusión", "le falta el título", "que entregó tarde", "porque faltó a entregar la lectura", "que faltó de terminar", "que faltó por hacer la tarea", "que llegó tarde con el trabajo"])(
      "«…menos Regina, %s» habla del trabajo y no toca la asistencia",
      (why) => {
        const { repo, decide, local } = lists("Experimento del agua");
        const { attendance: before } = structuredClone(repo.snapshot());
        decide(`Todo en sí menos Regina, ${why}`, attendance());
        local(`Todo en sí menos Regina, ${why}`);
        expect(repo.snapshot().attendance).toEqual(before);
      },
    );

    it.each(["Rúbrica: todo en sí", "Todo en sí en la rúbrica", "Escala valorativa: todo en sí"])(
      "«%s» no llena la lista de cotejo",
      (text) => {
        const { repo, decide, local } = lists("Experimento del agua");
        const before = structuredClone(repo.snapshot());
        decide(text, { kind: "calificar", tipo: "rubrica", producto: "" });
        decide(text, cotejo(""));
        local(text);
        expect(repo.snapshot()).toEqual(before);
      },
    );

    it.each(["Rúbrica: todo en sí", "Todo en sí en la escala", "Escala: todo en sí", "Rúbrica del experimento: todo en sí"])(
      "«%s» avisa si el grupo sólo tiene listas de cotejo",
      (text) => {
        const { repo, decide, local } = lists("Experimento del agua");
        repo.snapshot().instruments.splice(0, Infinity, ...repo.snapshot().instruments.filter((i) => i.kind === "checklist"));
        expect(repo.snapshot().instruments).toHaveLength(1);
        const before = structuredClone(repo.snapshot());
        for (const tipo of ["rubrica", "cotejo", "escala"] as const) {
          expect(decide(text, { kind: "calificar", tipo, producto: "" }).turn.assistantText).toContain("Todavía no tienes una");
        }
        local(text);
        expect(repo.snapshot()).toEqual(before);
      },
    );

    it.each([
      ["que faltó por estar enferma", "falta", "absent"],
      ["que faltó por ir al dentista", "falta", "absent"],
      ["que faltó por hacer su examen médico", "falta", "absent"],
      ["que faltó por hacer un viaje", "falta", "absent"],
      ["que llegó tarde el jueves", "retardo", "late"],
      ["que llegó tarde con su mamá", "retardo", "late"],
    ] as const)("«…menos Regina %s» sí es asistencia", (why, estado, expected) => {
      const text = `Todo en sí menos Regina ${why}`;
      // Sin IA sólo se anota hoy: «el jueves» se pregunta.
      for (const withAi of /jueves/.test(why) ? [true] : [true, false]) {
        const { repo, decide, local } = lists("Experimento del agua");
        const { grades } = structuredClone(repo.snapshot());
        const regina = repo.snapshot().students.find((s) => s.name.includes("Regina"))!.id;
        if (withAi) decide(text, { ...attendance(), estado } as GroupDecision);
        else local(text);
        expect(attendanceStatusOf(repo.snapshot().attendance, regina, TODAY)).toBe(expected);
        expect(repo.snapshot().grades).toEqual(grades);
      }
    });

    it("sin IA, la falta dicha junto a «todo en sí» también se guarda", () => {
      const { repo, local } = lists(...two);
      local("Hoy faltó Regina y todo en sí en la lista de cotejo");
      const regina = repo.snapshot().students.find((s) => s.name.includes("Regina"))!.id;
      expect(attendanceStatusOf(repo.snapshot().attendance, regina, TODAY)).toBe("absent");
    });

    it.each(["Hoy faltaron todos menos Regina", "Todos llegaron tarde menos Regina", "Nadie trajo el anexo 1, sólo Regina"])(
      "sin IA, «%s» no se guarda al revés",
      (text) => {
        const { repo, local } = lists(...two);
        const before = structuredClone(repo.snapshot());
        expect(local(text).turn.assistantText).toContain("no guardé nada");
        expect(repo.snapshot()).toEqual(before);
      },
    );

    it("sin IA, las órdenes claras siguen igual", () => {
      const { repo, local } = lists(...two);
      const status = (name: string) =>
        attendanceStatusOf(repo.snapshot().attendance, repo.snapshot().students.find((s) => s.name.includes(name))!.id, TODAY);
      local("Vinieron todos, sólo faltó Regina");
      expect(status("Regina")).toBe("absent");
      local("Mateo llegó tarde");
      expect(status("Mateo")).toBe("late");
    });

    it("dos listas con el mismo tema se preguntan", () => {
      const { decide } = lists("Lectura de cuentos", "Lectura en voz alta");
      expect(decide("Lectura: todo en sí", cotejo("lectura")).turn.assistantText).toContain("¿En cuál");
    });

    it("la falta dicha junto a «todo en sí» se guarda y lo dice", () => {
      const { repo, decide } = lists(...two);
      const { grades } = structuredClone(repo.snapshot());
      const text = "Hoy faltó Regina y todo en sí en la lista de cotejo";
      const { turn } = decide(text, attendance());
      const regina = repo.snapshot().students.find((s) => s.name.includes("Regina"))!.id;
      expect(attendanceStatusOf(repo.snapshot().attendance, regina, TODAY)).toBe("absent");
      expect(turn).toMatchObject({ userText: text });
      expect(turn.assistantText).toContain("La lista de cotejo quedó igual");
      expect(repo.snapshot().grades).toEqual(grades);
    });

    it("sin IA sigue las mismas reglas y nunca llena una rúbrica", () => {
      for (const [titles, message] of [
        [two, "¿En cuál lista de cotejo?"],
        [[], "Todavía no tienes una lista de cotejo"],
      ] as const) {
        const { repo, local } = lists(...titles);
        const before = structuredClone(repo.snapshot());
        expect(local("Todo en sí menos Regina").turn.assistantText).toContain(message);
        expect(repo.snapshot()).toEqual(before);
      }
      const { repo, local } = lists("Experimento del agua");
      const regina = repo.snapshot().students.find((s) => s.name.includes("Regina"))!.id;
      expect(local("Todo en sí menos Regina", true).turn.status).toBe("pending");
      expect(repo.snapshot().grades.some((g) => g.instrumentId === "cotejo-0")).toBe(false);
      expect(local("Todo en sí menos Regina").turn.payload).toMatchObject({ instrumentId: "cotejo-0", defaultedYes: true });
      expect(repo.snapshot().grades.find((g) => g.instrumentId === "cotejo-0" && g.studentId === regina)?.score).toBe(0);
    });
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
      "Califica la maqueta del volcán, todo en sí",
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
    ...["Vinieron todas las niñas", "Vinieron todos, Kevin no", "Vinieron todos quitando a Kevin", "Nadie vino", "Faltaron todos", "Todos llegaron tarde", "Vinieron los 12", "Todos los que vinieron llegaron a tiempo", "¿Vinieron todos?", "No faltaron todos", "Todos los alumnos que vinieron llegaron a tiempo", "Todos los niños que vinieron llegaron", "Todos los presentes llegaron a tiempo", "No faltaron hoy todos", "Cero asistencia de todos"].map(
      (text): [string, GroupDecision] => [text, attendance({ estado: "presente", todos: true, alumnos: [] })],
    ),
    ...["Todos olvidaron el anexo 44", "Todos deben el anexo 44", "Todas las niñas entregaron el anexo 44", "Todo el equipo rojo entregó el anexo 44", "Anexo 44", "¿Todos entregaron el anexo 44?"].map(
      (text): [string, GroupDecision] => [text, annex({ numero: 44, alumnos: [] })],
    ),
    ["El 14 no trajo el anexo", annex({ numero: 14, alumnos: ["#14"] })],
    ["Regina no trajo el anexo del 14 de octubre", annex({ numero: 14 })],
    ["Regina no trajo los anexos 3 y 4", annex({ numero: 3 })],
    ...["los anexos 3, 4 y 5", "el anexo 3, 4 y 5", "los anexos tres, cuatro y cinco", "los anexos 3 al 5"].map(
      (which): [string, GroupDecision] => [`Regina no trajo ${which}`, annex({ numero: 3 })],
    ),
    ["Faltaron los 5 del equipo rojo", attendance({ alumnos: ["#5"] })],
    ["Regina no trajo el anexo 5", attendance({ alumnos: ["#5"] })],
    ["Regina, del 5.º A, no vino", attendance({ alumnos: ["#5"] })],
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

  it("acepta el anexo dictado con dos puntos", () => {
    const { run } = setup();
    expect(run("Anexo 3: no lo hizo Regina", annex({ numero: 3 }))!.turn.payload).toMatchObject({ annexNumber: 3 });
  });

  it.each([
    "Califica el huerto: todo en sí", "Lista de cotejo del proyecto del huerto, todo en sí para todos",
    "Voy a calificar el huerto, todo en sí", "Vamos a calificar el huerto: todo en sí", "Pon todo en sí a los alumnos",
    "Abre la lista de cotejo del huerto, todo en sí", "Lista de cotejo del huerto: todos los niños todo en sí",
    "Huerto: todo en sí, gracias", "Buenos días Luna, huerto todo en sí", "Me pones todo en sí en el huerto",
    "Quiero calificar el huerto, todo en sí menos Regina",
    "Ayúdame a calificar el huerto, todo en sí", "Huerto todo en sí a todos mis alumnos", "Ok Luna, huerto todo en sí",
    "Ya terminamos el huerto, todo en sí", "Quiero que pongas todo en sí en el huerto",
  ])(
    "«%s» califica al grupo",
    (text) => {
      const { run } = setup();
      const { turn } = run(text, { kind: "calificar", tipo: "cotejo", producto: "huerto" })!;
      expect(turn.payload).toMatchObject({ kind: "instrument", defaultedYes: true });
    },
  );

  it.each(["Cotejo de Regina: a Regina todo en sí", "Cotejo de Regina: el equipo 2 todo en sí", "Cotejo de Regina: todo en sí al 2"])(
    "«%s»: el título no hace grupo a quien se señala",
    (text) => {
      const { repo, run } = setup();
      repo.createInstrument("checklist", "Lista de cotejo: cuento de Regina, equipo 2");
      const before = structuredClone(repo.snapshot().grades);
      const decision = { kind: "calificar", tipo: "cotejo", producto: "cuento de Regina" } as const;
      expect(run(text, decision)!.turn.payload.kind).toBe("limits");
      expect(repo.snapshot().grades).toEqual(before);
      expect(run("Cuento de Regina: todo en sí", decision)!.turn.payload).toMatchObject({ defaultedYes: true });
    },
  );

  it.each(["menos Regina, Mateo, Luna", "menos Mateo, Luna.", "menos Mateo, Luna, gracias", "menos Mateo y Luna, porfa 🙏", "menos Mateo, Luna, gracias Luna"])(
    "una alumna Luna también queda en «No»: %s",
    (order) => {
      const state = buildGroupState();
      const luna = state.students.find((s) => s.name.startsWith("Torres"))!;
      luna.name = "Torres Gómez, Luna";
      const repo = new MemoryGroupRepository(state);
      const text = `Huerto: todo en sí ${order}`;
      const { turn } = runDecision(
        { kind: "calificar", tipo: "cotejo", producto: "huerto" },
        text,
        maskStudents(text, repo.snapshot().students),
        repo,
        DEFAULT_PRINTER_PREFS,
      )!;
      const { instrumentId, activeContentId } = turn.payload as { instrumentId: string; activeContentId: string };
      const grade = repo
        .snapshot()
        .grades.find((g) => g.instrumentId === instrumentId && g.studentId === luna.id && g.contentId === activeContentId);
      expect(grade!.score).toBe(0);
    },
  );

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
