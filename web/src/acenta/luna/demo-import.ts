// Simulación de importación de planeaciones exclusiva del build de demostración
// (spec 0018, decisiones 4 y 26). Nunca se importa en producción.
import { isClassDay, previousClassDay, type GroupState, type ISODate } from "../grupo";
import { formatClock, normalizeText } from "./lunaEngine";
import type { ImportCardPayload, ImportedProject, LunaTurn } from "./types";

let demoTurnSeq = 0;
const nextDemoTurnId = () => `luna-demo-${Date.now().toString(36)}-${(++demoTurnSeq).toString(36)}`;

/** Construye una tarjeta de importación de planeación (importar/01–08) respetando decisión 9 y ciclo escolar. */
export function buildImportPlanningTurn(
  state: GroupState,
  scenario: ImportCardPayload["scenario"],
  fileName: string,
  userText: string | null,
  previousSnapshot?: GroupState,
): LunaTurn {
  const baseProjects: ImportedProject[] = [
    {
      id: "pj-1",
      title: "Periódico mural de mi comunidad",
      field: "Lenguajes",
      product: "Periódico mural",
      dateRange: "30 nov – 4 dic",
      instrumentLabel: "Rúbrica · 4 niveles",
      instrumentKind: "rubric",
      isCurrent: true,
      todayAnnexes: [10, 11, 12],
      signals: [],
    },
    {
      id: "pj-2",
      title: "Fuerzas y rampas en la escuela",
      field: "Saberes y pensamiento científico",
      product: "Rampa experimental",
      dateRange: "7 – 11 dic",
      instrumentLabel: "Rúbrica y escala valorativa",
      instrumentKind: "scale",
      signals: [],
    },
    {
      id: "pj-3",
      title: "Obra artística comunitaria",
      field: "Ética, naturaleza y sociedades",
      product: "Obra artística",
      dateRange: "14 – 17 dic",
      instrumentLabel: "Lista de cotejo",
      instrumentKind: "checklist",
      signals: [],
    },
  ];

  // Detect real calendar collision from schoolYear (e.g., Dec 18 or any CTE/holiday in December)
  const dec18: ISODate = "2026-12-18";
  const collisionDate = !isClassDay(dec18, state.schoolYear)
    ? dec18
    : state.schoolYear.nonClassDays.find((d) => d.date.startsWith("2026-12"))?.date ?? "2026-12-18";
  const movedTo = previousClassDay(collisionDate, state.schoolYear) ?? "2026-12-17";

  if (scenario === "unreadable") {
    return {
      id: nextDemoTurnId(),
      createdAt: formatClock(),
      userText,
      mentions: [],
      assistantText:
        "No pude leer las fechas ni los anexos del archivo, así que no guardé nada. Puedes adjuntar el PDF original o escribir las fechas en Planeación.",
      status: "pending",
      hasDirectControls: false,
      payload: {
        kind: "import",
        scenario: "unreadable",
        fileName,
        periodLabel: "No se guardó",
        classDaysCount: 0,
        instrumentsCount: 0,
        instrumentsTotal: 0,
        projects: [],
        errorSummary: "Encontré 3 títulos de proyecto, pero ninguna fecha ni anexo legible.",
        errorHint: "Una foto más cercana o el PDF original suelen funcionar.",
      },
    };
  }

  if (scenario === "reading") {
    return {
      id: nextDemoTurnId(),
      createdAt: formatClock(),
      userText,
      mentions: [],
      assistantText: "Leyendo tu planeación… Los proyectos aparecen conforme los leo; puedes seguir escribiendo o cancelar.",
      status: "query",
      hasDirectControls: false,
      payload: {
        kind: "import",
        scenario: "reading",
        fileName,
        periodLabel: "Cronograma listo · instrumentos 5 de 8",
        classDaysCount: 14,
        instrumentsCount: 5,
        instrumentsTotal: 8,
        projects: baseProjects.slice(0, 2),
        progressText: "Leyendo instrumentos de los 3 proyectos…",
      },
    };
  }

  let status: LunaTurn["status"] = "saved";
  let assistantText =
    "Guardé tu planeación de diciembre en el ciclo escolar. Hoy jueves 3 de diciembre tocan los anexos 10, 11 y 12.";
  let instrumentsCount = 8;
  let replacesLabel: string | undefined;
  let changesCount: number | undefined;

  if (scenario === "doubtful-date") {
    status = "suggestion";
    assistantText =
      "Guardé la planeación. El cronograma no precisaba el día del anexo 13, así que lo acomodé el viernes 4 de diciembre; puedes moverlo desde su fila.";
    baseProjects[0]!.signals.push({
      id: "sig-date",
      kind: "doubtful-date",
      message: "Anexo 13 asignado al viernes 4 dic",
      detail: "El cronograma no indicaba el día exacto; queda guardado ahí.",
      appliedDate: "2026-12-04",
    });
  } else if (scenario === "missing-instrument") {
    status = "suggestion";
    assistantText =
      "Guardé los 3 proyectos. Al proyecto de la rampa le falta su rúbrica (no la inventé); puedes adjuntarla o elegir una en Evaluar.";
    instrumentsCount = 7;
    baseProjects[1]!.instrumentLabel = null;
    baseProjects[1]!.signals.push({
      id: "sig-inst",
      kind: "missing-instrument",
      message: "Falta la rúbrica de la rampa",
      detail: "El cronograma la pide para el 11 dic. Proyecto guardado sin instrumento.",
    });
  } else if (scenario === "calendar-collision") {
    status = "suggestion";
    assistantText = `Guardé la planeación. El anexo 37 caía el ${collisionDate} (día sin clase en tu ciclo), así que lo moví al día de clase anterior (${movedTo}).`;
    baseProjects[2]!.dateRange = `14 – ${movedTo.slice(8)} dic`;
    baseProjects[2]!.signals.push({
      id: "sig-cal",
      kind: "calendar-collision",
      message: `Anexo 37 movido de ${collisionDate} a ${movedTo}`,
      detail: "En tu ciclo escolar ese día no hay clase; quedó guardado el día de clase anterior.",
      originalDate: collisionDate,
      appliedDate: movedTo,
    });
  } else if (scenario === "new-version") {
    status = "corrected";
    replacesLabel = "Reemplaza la versión del 28 nov";
    changesCount = 2;
    assistantText =
      "Reemplacé la versión del 28 nov. Cambiaron 2 detalles y todos tus registros de asistencia, anexos y evaluaciones quedaron intactos.";
    baseProjects[0]!.changedSummary = "Anexo 12 pasa del 3 dic al 4 dic";
    baseProjects[2]!.changedSummary = "Cierre ajustado al 17 dic";
  }

  return {
    id: nextDemoTurnId(),
    createdAt: formatClock(),
    userText,
    mentions: [],
    assistantText,
    status,
    hasDirectControls: false,
    undoSnapshot: previousSnapshot,
    undoExpiresAt: Date.now() + 8000,
    openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
    payload: {
      kind: "import",
      scenario,
      fileName,
      periodLabel: replacesLabel
        ? `Nueva versión · ${replacesLabel.toLowerCase()}`
        : "30 nov – 17 dic · 14 días de clase",
      classDaysCount: 14,
      instrumentsCount,
      instrumentsTotal: 8,
      projects: baseProjects,
      replacesLabel,
      changesCount,
    },
  };
}

/** Verifica si el archivo adjunto corresponde a un escenario de importación reconocible. */
export function inferImportScenario(fileName: string): ImportCardPayload["scenario"] {
  const n = normalizeText(fileName);
  if (/\.(jpg|jpeg|png|webp)$/.test(n) || n.includes("escaneado") || n.includes("ilegible")) {
    return "unreadable";
  }
  if (n.includes("v2") || n.includes("version") || n.includes("corregida")) return "new-version";
  if (n.includes("cte") || n.includes("calendario") || n.includes("choca")) return "calendar-collision";
  if (n.includes("sin-rubrica") || n.includes("falta")) return "missing-instrument";
  if (n.includes("duda")) return "doubtful-date";
  return "clean";
}

export function isImportPlanningPrompt(rawText: string): boolean {
  const norm = normalizeText(rawText);
  return /\b(importa|importar|cronograma|planeacion.*\.pdf)\b/.test(norm);
}

export function runImportPlanningPrompt(rawText: string, state: GroupState): LunaTurn {
  const text = rawText.trim();
  const norm = normalizeText(text);
  const scenario: ImportCardPayload["scenario"] =
    norm.includes("ilegible") || norm.includes("escaneado")
      ? "unreadable"
      : norm.includes("nueva version") || norm.includes("v2")
        ? "new-version"
        : norm.includes("cte") || norm.includes("calendario") || norm.includes("choca")
          ? "calendar-collision"
          : norm.includes("falta") || norm.includes("sin rubrica")
            ? "missing-instrument"
            : norm.includes("duda") || norm.includes("dudosa")
              ? "doubtful-date"
              : "clean";
  return buildImportPlanningTurn(
    state,
    scenario,
    scenario === "unreadable" ? "Cronograma escaneado.jpg" : "Planeación de diciembre.pdf",
    text,
    state,
  );
}
