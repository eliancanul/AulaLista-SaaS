import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { AcentaController, PanelView } from "./controller";
import type { ChatUsage } from "./chat-contracts";
import { turnDocuments, type ActiveAgentTarget, type AgentChatTurn, type DecisionStep } from "./agent-chat-controller";
import type { SchoolSpace } from "./school-context";
import { UiIcon } from "./ui";
import { CurricularContextPanel } from "./CurricularContextPanel";
import { ProjectsView } from "./ProjectsView";
import { ReplaceDraftDialog } from "./ReplaceDraftDialog";
import { LUNA_REQUESTS, TOPIC, isDocumentRequest, isUntouchedRequest } from "./luna-requests";
import { projectsFor } from "./projects";
import { LunaAvatar, NextSteps, buildTodayCards, greetingFor, type TodayTarget } from "./ChatHome";
import { SchoolSwitcher } from "./SchoolSwitcher";
import { panelTitles } from "./WorkspacePanels";
import { GroupWorkspaceView, formatGroupLabel, type GroupRepository, type GroupSaveState, type GroupState } from "./grupo";
import type { GroupNavTarget } from "./grupo/shared";
import { DocumentFieldDebouncer } from "./luna/document-persistence";
import {
  DEFAULT_PRINTER_PREFS,
  HighlightedUserText,
  LunaCard,
  displayFirstName,
  extractAutocompleteWord,
  answerAttendance,
  isPlainAnswer,
  maskStudents,
  matchesLunaRule,
  runDecision,
  runLocalCommand,
  runLunaCommand,
  runQuickTool,
  suggestStudents,
  type LunaCardHandlers,
  type LunaTurn,
  type PrinterPrefs,
  type QuickToolAction,
} from "./luna";
import { LunaMarkdown, isExportableReply } from "./luna/markdown";
import { TurnDocumentCards, TurnPdfLink, type OpenPdf } from "./luna/TurnDocument";
import { PdfPages } from "./side-panel/PdfPages";
import { SidePanel } from "./side-panel/SidePanel";
import { NO_TABS, closeTab, openTab, replaceTab, visibleTabs, type SideTab } from "./side-panel/tabs";
import { appendTurn, canReplay, replayPendingTurns } from "./luna/retry";
import "./chat.css";
import "./luna/luna.css";

const IS_DEMO = import.meta.env.VITE_ACENTA_DEMO === "true";
type DemoImportModule = typeof import("./luna/demo-import");
const NO_LUNA_TURNS: LunaTurn[] = [];
/** Las tarjetas se guardan sólo en pantalla: recuerdan tras qué turno del chat van, para no quedar debajo de lo que sigue. */
const placeAfter = (turns: LunaTurn[], last: number | undefined) =>
  last === undefined ? turns : turns.map((turn) => (turn.afterTurn === undefined ? { ...turn, afterTurn: last } : turn));
const WORKSPACE_TAB = "workspace";
const VIEW_TITLES: Record<GroupNavTarget, string> = {
  bitacora: "Bitácora",
  alumnos: "Alumnos",
  evaluar: "Evaluar",
  entrega: "Entrega del mes",
  ciclo: "Ciclo escolar",
};
let demoImportCache: DemoImportModule | null = null;
const demoImportPromise: Promise<DemoImportModule> | null = IS_DEMO
  ? import("./luna/demo-import").then((mod) => {
      demoImportCache = mod;
      return mod;
    })
  : null;

const STANDARD_SUBJECT_SLUGS: Record<string, string> = {
  mat: "Matemáticas",
  esp: "Español",
  cie: "Ciencias Naturales",
  his: "Historia",
  geo: "Geografía",
  fce: "Formación Cívica y Ética",
  art: "Artes",
  ing: "Inglés",
  con: "Conocimiento del Medio",
};

function resolveDetectedSubjectLabel(
  subjectId: string | null,
  school: SchoolSpace,
): string | null {
  if (!subjectId) return null;
  const configured = school.subjects.find((sub) => sub.id === subjectId);
  if (configured) return configured.name;
  const slug = subjectId.split("-").pop()?.toLowerCase() ?? "";
  return STANDARD_SUBJECT_SLUGS[slug] ?? null;
}

function buildSchoolChatTarget(school: SchoolSpace): ActiveAgentTarget {
  return {
    channelKey: `orchestrator:${school.id}`,
    agentKind: "orchestrator",
    schoolId: school.id,
    schoolName: school.shortName,
    grade: school.grade,
    shift: school.shift,
    subjectId: null,
    subjectName: null,
  };
}

export function ChatExitGuard({controller, onReview, onExit}: {
  controller: AcentaController; onReview: () => void; onExit: () => void;
}) {
  const pending = controller.chat.hasPending() || controller.agentChat.hasPending();
  return <section className="exit-guard">
    <h2>¿Salir con mensajes pendientes?</h2>
    <p>El mensaje y los cambios de contexto sin guardar sólo están en esta pestaña. El historial confirmado permanece en tu cuenta.</p>
    {pending && <p>Hay un envío sin confirmar. Al cerrar sesión perderás el texto y el estado local de este intento. Cerrar sesión no cancela el procesamiento ni elimina los registros o reservas del servidor.</p>}
    <div className="actions">
      <button autoFocus onClick={onReview}>Revisar mensajes pendientes</button>
      {pending
        ? <button onClick={onExit}>Continuar cierre de sesión sin confirmar el envío</button>
        : <button onClick={() => {
          const okLegacy = !controller.chat.hasUnsavedChanges() || controller.chat.discardDrafts();
          const okAgent = !controller.agentChat.hasUnsavedChanges() || controller.agentChat.discardDrafts();
          if (okLegacy && okAgent) onExit();
        }}>Descartar mensajes sin enviar y continuar salida</button>}
    </div>
  </section>;
}

export function ChatUsageDetails({usage}: {usage: ChatUsage}) {
  return <details className="chat-usage">
    <summary>Consumo de este turno</summary>
    <dl>
      <dt>Tokens de entrada observados</dt><dd>{usage.input_tokens ?? "Desconocidos"}</dd>
      <dt>Tokens de salida observados</dt><dd>{usage.output_tokens ?? "Desconocidos"}</dd>
      <dt>Costo estimado</dt><dd>{usage.estimated_cost_usd === null ? "Desconocido" : `${usage.estimated_cost_usd} USD`}</dd>
      <dt>Reserva del intento</dt><dd>{usage.reserved_usd} USD</dd>
    </dl>
    <p>La reserva limita el intento; no es consumo observado ni una factura. El saldo disponible no está informado.</p>
  </details>;
}

function AgentUsageDetails({turn}: {turn: AgentChatTurn}) {
  const { usage } = turn;
  if (usage.input_tokens === null && usage.output_tokens === null && usage.estimated_cost_usd === null) {
    return null;
  }
  return <details className="chat-usage">
    <summary>Consumo de este turno</summary>
    <dl>
      <dt>Tokens de entrada</dt><dd>{usage.input_tokens ?? "—"}</dd>
      <dt>Tokens de salida</dt><dd>{usage.output_tokens ?? "—"}</dd>
      <dt>Costo estimado</dt><dd>{usage.estimated_cost_usd === null ? "—" : `${usage.estimated_cost_usd} USD`}</dd>
      {turn.model && <><dt>Modelo</dt><dd>{turn.model}</dd></>}
    </dl>
  </details>;
}

export function ChatContextEditor({controller}: {controller: AcentaController}) {
  useSyncExternalStore(controller.chat.subscribe, controller.chat.snapshot);
  const agentState = useSyncExternalStore(controller.agentChat.subscribe, controller.agentChat.snapshot);
  useSyncExternalStore(controller.schools.subscribe, controller.schools.snapshot);

  if (agentState.availability === "available" && controller.schools.hasGroups()) {
    const activeSchool = controller.schools.getActiveSchool();
    const target = buildSchoolChatTarget(activeSchool);
    const agentThread = controller.agentChat.threadFor(target.channelKey);
    const channel = agentThread.channel;
    const savedNotes = channel?.context_notes ?? "";
    const busy = agentThread.status === "sending" || agentThread.status === "loading";
    const dirty = agentThread.contextDraft !== null && agentThread.contextDraft !== savedNotes;
    const activeDigests = agentThread.subjectDigests.filter(
      (item) => item.turn_count > 0 || Boolean(item.summary_topic || item.digest),
    );

    return <div className="chat-context-editor">
      <p className="agent-context-scope">
        <strong>{activeSchool.shortName} · {activeSchool.grade}</strong>
      </p>
      <p>
        Luna adapta sus respuestas a tu grupo y separa automáticamente el contexto de cada materia conforme conversan.
      </p>
      {activeDigests.length > 0 && (
        <div className="agent-context-brief">
          <span className="agent-context-brief-label">Materias con contexto activo</span>
          <ul className="agent-digest-list">
            {activeDigests.map((item) => (
              <li key={item.subject_id}>
                <strong>{item.subject_name}</strong>: {item.summary_topic || item.digest}
              </li>
            ))}
          </ul>
        </div>
      )}
      {channel && (
        <p className="field-hint">
          Revisión guardada {channel.context_revision} · Turnos anteriores al {channel.through_turn} archivados.
        </p>
      )}
      <label htmlFor="chat-context-notes">
        Notas generales del grupo ({activeSchool.grade})
      </label>
      <textarea
        id="chat-context-notes"
        value={agentThread.contextDraft ?? savedNotes}
        disabled={busy}
        placeholder="Ej.: Grupo de 28 alumnos, proyecto escolar de la semana, evaluaciones los viernes…"
        onChange={event => controller.agentChat.setContextDraft(target.channelKey, event.target.value)}
      />
      <p className="field-hint">
        Hasta 4096 caracteres. Al guardar o reiniciar, los mensajes anteriores quedan archivados sin borrar tus documentos ni anexos.
      </p>
      {dirty && <p role="status">Cambios de contexto sin guardar en esta pestaña.</p>}
      {agentThread.error && <p role="alert">{agentThread.error}</p>}
      {agentThread.contextNotice && <p role="status">{agentThread.contextNotice}</p>}
      <div className="actions">
        <button disabled={busy || !dirty} onClick={() => controller.agentChat.discardContextDraft(target.channelKey)}>
          Descartar cambios
        </button>
        <button disabled={busy} onClick={() => void controller.agentChat.updateContext(target, true)}>
          Reiniciar chat
        </button>
        <button
          className="primary"
          disabled={busy || agentThread.contextDraft === null || !agentThread.contextDraft.trim()}
          onClick={() => void controller.agentChat.updateContext(target, false)}
        >
          Guardar notas
        </button>
      </div>
      <CurricularContextPanel
        api={controller.api}
        schoolId={activeSchool.id}
        schoolName={activeSchool.shortName}
        grade={activeSchool.gradeLong}
        subjectId="__school__"
        subjectName="Toda la escuela"
      />
    </div>;
  }

  const thread = controller.chat.current(), doc = thread.document;
  if (!doc) return <p role="status">El contexto estará disponible después de recuperar o iniciar tu chat. Puedes seguir preparando tu mensaje.</p>;
  const busy = thread.status === "sending" || thread.status === "loading";
  const disabled = busy || !!thread.pending || thread.needsRefresh;
  return <div className="chat-context-editor">
    <p>Revisión guardada {doc.context.revision} · Historial anterior hasta el turno {doc.context.through_turn} excluido del contexto activo.</p>
    <p>Al guardar, el siguiente mensaje usará estas notas y los turnos posteriores al {doc.conversation.version}. Los mensajes anteriores seguirán visibles, pero dejarán de enviarse al modelo. No se genera un resumen automático.</p>
    <p>Reiniciar aplica notas vacías con el mismo corte. Ambas acciones conservan historial, recursos y reservas; no cancelan operaciones.</p>
    <label htmlFor="chat-context-notes">Notas para el próximo contexto</label>
    <textarea id="chat-context-notes" value={thread.contextDraft ?? doc.context.notes} disabled={!!thread.pending}
      onChange={event => controller.chat.setContextDraft(event.target.value)} />
    <p className="field-hint">Texto manual · hasta 4096 caracteres y 8192 bytes. Se enviará sólo cuando decidas enviar otro mensaje. Las notas no modifican tus recursos.</p>
    {thread.contextDraft !== null && thread.contextDraft !== doc.context.notes && <p role="status">Cambios de contexto sin guardar en esta pestaña.</p>}
    {thread.error && <p role="alert">{thread.error}</p>}
    {thread.contextNotice && <p role="status">{thread.contextNotice}</p>}
    {thread.needsRefresh && <button disabled={busy} onClick={() => void controller.chat.refresh()}>Actualizar historial y contexto</button>}
    {thread.pending?.kind === "context" && <button disabled={busy} onClick={() => void controller.chat.recover()}>Consultar estado del cambio de contexto</button>}
    <div className="actions">
      <button disabled={disabled} onClick={() => controller.chat.discardContextDraft()}>Descartar cambios de notas</button>
      <button disabled={disabled} onClick={() => void controller.chat.updateContext(true)}>Reiniciar contexto sin borrar historial</button>
      <button className="primary" disabled={disabled || thread.contextDraft === null || !thread.contextDraft.trim()}
        onClick={() => void controller.chat.updateContext()}>Guardar notas y comenzar contexto</button>
    </div>
  </div>;
}

const NOOP_SUBSCRIBE = () => () => {};
const EMPTY_GROUP_SNAPSHOT = () => null as GroupState | null;
const EMPTY_GROUP_SAVE_STATE = () => null as GroupSaveState | null;

export function Chat({
  controller,
  onPlan: requestPlan,
  onContext: requestContext,
  onboardingVisible = false,
  panel,
  panelView = null,
  onPanelClose,
  visible = true,
  groupRepo,
  groupMemory,
  topbarSlot = null,
  onAddSchool,
  projectsOpen = false,
  request = null,
  onRequestTaken,
}: {
  controller: AcentaController;
  onPlan: () => void;
  onContext: () => void;
  onboardingVisible?: boolean;
  panel?: ReactNode;
  panelView?: PanelView | null;
  onPanelClose?: () => void;
  /** Falso mientras otra sección tapa el chat, que sigue montado para conservar su estado. */
  visible?: boolean;
  groupRepo?: GroupRepository;
  groupMemory?: Map<string, unknown>;
  /** Barra superior del shell Barro: el encabezado del chat se proyecta ahí en lugar de abrir otra barra. */
  topbarSlot?: HTMLElement | null;
  /** Con él, el compositor muestra el selector de escuela y grupo; el menú original trae el suyo. */
  onAddSchool?: () => void;
  /** Inicio muestra los proyectos del grupo en lugar del chat (spec 0028). */
  projectsOpen?: boolean;
  /** Petición elegida fuera del chat (Herramientas, Anexos): se escribe en el cuadro y se da por tomada. */
  request?: string | null;
  onRequestTaken?: () => void;
}) {
  const state = useSyncExternalStore(controller.chat.subscribe, controller.chat.snapshot);
  const agentState = useSyncExternalStore(controller.agentChat.subscribe, controller.agentChat.snapshot);
  useSyncExternalStore(controller.schools.subscribe, controller.schools.snapshot);
  const groupState = useSyncExternalStore(
    groupRepo ? groupRepo.subscribe : NOOP_SUBSCRIBE,
    groupRepo ? groupRepo.snapshot : EMPTY_GROUP_SNAPSHOT,
    groupRepo ? groupRepo.snapshot : EMPTY_GROUP_SNAPSHOT,
  );
  const groupSaveState = useSyncExternalStore(
    groupRepo ? groupRepo.subscribe : NOOP_SUBSCRIBE,
    groupRepo?.saveState ? groupRepo.saveState : EMPTY_GROUP_SAVE_STATE,
    groupRepo?.saveState ? groupRepo.saveState : EMPTY_GROUP_SAVE_STATE,
  );
  const activeSchool = controller.schools.getActiveSchool();
  const thread = controller.chat.current();
  const archive = controller.chat.isArchive();
  // Luna por grupo necesita un grupo persistido; una cuenta vacía usa el chat general.
  const hasGroup = controller.schools.hasGroups();
  const useAgentChat = !archive && agentState.availability === "available" && hasGroup;
  const activeTarget = buildSchoolChatTarget(activeSchool);
  const projects = hasGroup && !archive ? projectsFor(activeSchool.grade, activeSchool.shortName) : [];
  const showProjects = projectsOpen && projects.length > 0;
  const agentThread = controller.agentChat.threadFor(activeTarget.channelKey);

  const input = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeStatus = useAgentChat ? agentThread.status : thread.status;
  const activeDraft = useAgentChat ? agentThread.draft : thread.draft;
  // Lo escrito antes de que cargaran los grupos pasa a la conversación del grupo; si no, desaparecería.
  const earlyDraft = useAgentChat && !agentThread.draft && !thread.pending ? thread.draft : "";
  useLayoutEffect(() => {
    if (earlyDraft && controller.agentChat.setDraft(activeTarget.channelKey, earlyDraft)) controller.chat.setDraft("");
  }, [controller, activeTarget.channelKey, earlyDraft]);
  const previous = useRef(activeStatus);
  const overflowRef = useRef<HTMLDivElement>(null);
  const overflowTriggerRef = useRef<HTMLButtonElement>(null);
  const plusRef = useRef<HTMLDivElement>(null);
  const plusTriggerRef = useRef<HTMLButtonElement>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const [plusSpace, setPlusSpace] = useState<{ below: boolean; height?: number }>({ below: false });
  // El menú se abre hacia donde quepa y, si no cabe entero, se desplaza por dentro.
  // Se recalcula en cada render: si lo de alrededor termina de cargar con el menú abierto, el cuadro se mueve.
  useLayoutEffect(() => {
    if (!plusOpen) return;
    const place = () => {
      const shell = plusRef.current?.getBoundingClientRect();
      const menu = plusMenuRef.current;
      if (!shell || !menu) return;
      const bar = document.querySelector(".barro-topbar")?.getBoundingClientRect().bottom ?? 0;
      const above = shell.top - bar - 18, under = window.innerHeight - shell.bottom - 18;
      const below = menu.scrollHeight > above && under > above;
      const height = Math.max(below ? under : above, 120);
      setPlusSpace((cur) => (cur.below === below && cur.height === height ? cur : { below, height }));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  });
  const [isMultiline, setIsMultiline] = useState(false);

  // Luna local cards, printer prefs, autocomplete & side-by-side split pane (strictly in memory)
  // Cada grupo tiene los suyos: un turno pendiente de 4.º A nunca se reintenta ni se deshace en 3.º B.
  const [lunaTurnsByGroup, setLunaTurnsByGroup] = useState<Record<string, LunaTurn[]>>({});
  const lunaGroupId = activeSchool.id;
  const lunaTurns = lunaTurnsByGroup[lunaGroupId] ?? NO_LUNA_TURNS;
  const setLunaTurns = (next: LunaTurn[] | ((prev: LunaTurn[]) => LunaTurn[])) =>
    setLunaTurnsByGroup((all) => ({
      ...all,
      [lunaGroupId]: placeAfter(
        typeof next === "function" ? next(all[lunaGroupId] ?? NO_LUNA_TURNS) : next,
        lastTurnRef.current,
      ),
    }));
  /** Número del último turno del chat; sin definir mientras no haya cargado. */
  const lastTurnRef = useRef<number | undefined>(undefined);
  const lunaTurnsRef = useRef<LunaTurn[]>(lunaTurns);
  lunaTurnsRef.current = lunaTurns;
  const [printerPrefs, setPrinterPrefs] = useState<PrinterPrefs>(() => ({ ...DEFAULT_PRINTER_PREFS }));
  const [sideTabs, setSideTabs] = useState(NO_TABS);
  const tabsShown = visibleTabs(sideTabs, lunaGroupId);
  const activeTab = tabsShown.tabs.find((t) => t.id === tabsShown.activeId);
  const viewTab = (view: GroupNavTarget, turnId: string): SideTab => ({
    id: `view-${lunaGroupId}-${view}`,
    kind: "view",
    title: VIEW_TITLES[view],
    view,
    groupId: lunaGroupId,
    turnId,
  });
  const openPdf: OpenPdf = ({ id, ...pdf }) => setSideTabs((cur) => openTab(cur, { id: `pdf-${id}`, kind: "pdf", ...pdf }));
  const closeSideTab = (id: string) => {
    if (id === WORKSPACE_TAB) return onPanelClose?.();
    setSideTabs((cur) => closeTab(cur, id));
    focusComposer();
  };
  // Con el panel a pantalla completa, el chat no admite foco hasta que se cierra la última pestaña.
  // Contexto y herramientas no pasan por aquí: App devuelve el foco a donde se abrieron.
  const composerWantsFocus = useRef(false);
  const focusComposer = () => {
    composerWantsFocus.current = true;
    input.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (composerWantsFocus.current && document.activeElement === document.body) input.current?.focus({ preventScroll: true });
    composerWantsFocus.current = false;
  }, [sideTabs]);
  // Con el menú Barro, contexto y herramientas son una pestaña más; el menú original conserva su columna.
  const tabbedPanel = Boolean(onAddSchool);
  const inlinePanel = tabbedPanel ? null : panel;
  useLayoutEffect(() => {
    if (!tabbedPanel) return;
    setSideTabs((cur) =>
      panelView
        ? openTab(cur, { id: WORKSPACE_TAB, kind: "workspace", title: panelTitles[panelView] })
        : closeTab(cur, WORKSPACE_TAB),
    );
  }, [tabbedPanel, panelView]);
  // Pedir de nuevo un panel ya abierto lo trae al frente, aunque App no cambie de vista.
  const openWorkspace = (request: () => void) => () => {
    request();
    if (!tabsShown.tabs.some((t) => t.id === WORKSPACE_TAB)) return;
    setSideTabs((cur) => ({ ...cur, activeId: WORKSPACE_TAB }));
  };
  const onContext = openWorkspace(requestContext);
  const onPlan = openWorkspace(requestPlan);
  const activeTabId = activeTab?.id;
  useEffect(() => {
    if (!activeTabId || !visible || showProjects) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], [role=menu], [role=listbox]")) return;
      closeSideTab(activeTabId);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, visible, panelView, showProjects]);
  const [lunaAnnouncement, setLunaAnnouncement] = useState("");
  const [acIndex, setAcIndex] = useState(0);
  const docDebouncerRef = useRef<DocumentFieldDebouncer | null>(null);
  if (!docDebouncerRef.current) docDebouncerRef.current = new DocumentFieldDebouncer();
  useEffect(() => {
    const debouncer = docDebouncerRef.current;
    const detachBeforeClose = groupRepo?.onBeforeClose?.(() => debouncer?.flushAll());
    return () => {
      detachBeforeClose?.();
      debouncer?.flushAll();
    };
  }, [groupRepo]);

  const setDraftValue = (value: string) =>
    useAgentChat ? controller.agentChat.setDraft(activeTarget.channelKey, value) : controller.chat.setDraft(value);

  /** Deja «[tema]» seleccionado para escribir encima; falso si ya no está. */
  const selectTopic = () => {
    const at = input.current?.value.indexOf(TOPIC) ?? -1;
    if (at < 0) return false;
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(at, at + TOPIC.length);
    return true;
  };
  const [topicMissing, setTopicMissing] = useState(false);
  const [replacement, setReplacement] = useState<string | null>(null);
  const [pickedCount, setPickedCount] = useState(0);
  const writeRequest = (message: string) => {
    picked.current = message;
    setReplacement(null);
    setTopicMissing(false);
    setPickedCount((n) => n + 1);
  };
  // Mientras Luna responde el cuadro no admite texto: la petición espera a que termine.
  const composerBusy = useAgentChat
    ? agentThread.status === "sending"
    : !archive && (thread.status === "sending" || Boolean(thread.pending));
  const [queued, setQueued] = useState<{ channelKey: string; message: string } | null>(null);
  const requestFromMenu = (message: string) => {
    setPlusOpen(false);
    if (composerBusy) return setQueued({ channelKey: activeTarget.channelKey, message });
    if (activeDraft.trim() && activeDraft !== message && !isUntouchedRequest(activeDraft)) setReplacement(message);
    else writeRequest(message);
  };

  // Nada de esto pasa a otro grupo, ni queda un diálogo abierto sobre otra sección.
  useEffect(() => {
    setQueued(null);
    setTopicMissing(false);
    setReplacement(null);
  }, [activeTarget.channelKey]);
  useEffect(() => {
    if (!visible || showProjects) setReplacement(null);
  }, [visible, showProjects]);
  useEffect(() => {
    if (queued === null || composerBusy || !visible || showProjects) return;
    setQueued(null);
    if (queued.channelKey !== activeTarget.channelKey) return;
    // Quien ya está en otro control sigue ahí: lo que teclea no debe caer sobre la petición.
    const active = document.activeElement;
    keepFocus.current = Boolean(active && active !== document.body && !composer.current?.contains(active));
    requestFromMenu(queued.message);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued, composerBusy, visible, showProjects]);
  useEffect(() => {
    if (!request || !visible) return;
    onRequestTaken?.();
    requestFromMenu(request);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, visible]);

  // El mensaje elegido se escribe ya de vuelta en Inicio: oculto, el cuadro no se puede medir ni enfocar.
  const picked = useRef<string | null>(null);
  const keepFocus = useRef(false);
  useEffect(() => {
    const message = picked.current;
    if (projectsOpen || message === null) return;
    // Si el cuadro no admite texto ahora, se suelta: no debe pisar lo que se escriba después.
    if (activeDraft !== message && setDraftValue(message)) return;
    picked.current = null;
    if (activeDraft !== message) return;
    if (keepFocus.current) {
      keepFocus.current = false;
      return;
    }
    focusComposer();
    if (selectTopic()) return;
    input.current?.setSelectionRange(message.length, message.length);
    if (input.current) input.current.scrollTop = input.current.scrollHeight;
  }, [projectsOpen, activeDraft, pickedCount]);

  const autocomplete = useMemo(() => {
    if (!groupState || archive) return null;
    const hit = extractAutocompleteWord(activeDraft);
    if (!hit) return null;
    const items = suggestStudents(hit.word, groupState.students, groupState.today);
    if (!items.length) return null;
    return { ...hit, items };
  }, [groupState, archive, activeDraft]);

  useEffect(() => {
    setAcIndex(0);
  }, [autocomplete?.word]);

  useEffect(() => {
    void controller.chat.loadAvailability().then((available) => {
      if (available && !controller.chat.snapshot().activeId) {
        void controller.chat.openActive();
      }
    });
    void controller.agentChat.loadAvailability();
  }, [controller]);

  useEffect(() => {
    if (useAgentChat) {
      void controller.agentChat.openChannel(activeTarget.channelKey);
    }
  }, [controller, useAgentChat, activeTarget.channelKey]);

  useEffect(() => {
    // Completion may happen after the teacher moves to a panel or a modal.
    // Return focus only while it still belongs to this composer.
    if (previous.current === "sending" && activeStatus !== "sending" && !panelView &&
      input.current?.closest("form")?.contains(document.activeElement) && !document.querySelector("dialog[open]")) input.current.focus();
    previous.current = activeStatus;
  }, [activeStatus, panelView]);

  // Rock-solid prototype caret & pill-to-multiline auto-grow math (24px line-height, max 6 lines = 144px)
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const raw = agentThread.sendingText !== undefined && useAgentChat ? "" : activeDraft;
    if (!raw.length) {
      el.style.height = "24px";
      el.style.overflowY = "hidden";
      setIsMultiline(false);
      return;
    }
    el.style.height = "24px";
    const natural = el.scrollHeight;
    const nextMultiline = raw.includes("\n") || natural > 30;
    // Una vez en varias líneas se queda ahí hasta vaciarse: el texto puede caber a lo ancho
    // y no caber junto al selector, y volver atrás alternaría sin fin.
    if (nextMultiline) setIsMultiline(true);
    const clamped = Math.max(24, Math.min(144, natural));
    el.style.height = `${clamped}px`;
    el.style.overflowY = natural > 144 ? "auto" : "hidden";
  }, [activeDraft, isMultiline, useAgentChat, agentThread.sendingText]);

  useEffect(() => {
    if (!overflowOpen && !plusOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (overflowOpen && overflowRef.current && !overflowRef.current.contains(target)) {
        setOverflowOpen(false);
      }
      if (plusOpen && plusRef.current && !plusRef.current.contains(target)) {
        setPlusOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (overflowOpen) {
          setOverflowOpen(false);
          overflowTriggerRef.current?.focus();
        }
        if (plusOpen) {
          setPlusOpen(false);
          plusTriggerRef.current?.focus();
        }
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [overflowOpen, plusOpen]);

  const groupLoaded = groupSaveState?.loaded !== false;
  const replayPending = (onlyId?: string) => {
    if (!canReplay(groupRepo, navigator.onLine)) return;
    const result = replayPendingTurns(lunaTurnsRef.current, groupRepo, printerPrefs, onlyId);
    if (result.printer !== printerPrefs) setPrinterPrefs(result.printer);
    if (result.turns.every((turn, i) => turn === lunaTurnsRef.current[i])) return;
    lunaTurnsRef.current = result.turns;
    setLunaTurns(result.turns);
    if (result.announcements.length) {
      setLunaAnnouncement(`Guardado al recuperar conexión: ${result.announcements.join(" ")}`);
    }
  };

  const retryPendingTurn = (turnId: string) => {
    if (navigator.onLine) {
      if (!groupLoaded && groupSaveState?.phase === "error") void groupRepo?.load?.();
      replayPending(turnId);
      return;
    }
    setLunaTurns((prev) =>
      prev.map((t) => (t.id === turnId && t.status === "pending" ? { ...t, retryCount: (t.retryCount ?? 1) + 1 } : t)),
    );
  };

  // Lo pendiente se envía solo al volver la red o al terminar de cargar su grupo (cola en memoria).
  useEffect(() => {
    if (!groupRepo) return;
    replayPending();
    const onOnline = () => {
      // Sin la primera carga no hay contra qué aplicar: al terminar, este efecto corre de nuevo.
      if (groupLoaded) replayPending();
      else void groupRepo.load?.();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupRepo, lunaGroupId, groupLoaded, printerPrefs]);

  const busy = activeStatus === "sending" || activeStatus === "loading";
  const canClearContext = useAgentChat
    ? !busy && ((agentThread.channel?.version ?? 0) > 0 || Boolean(agentThread.channel?.context_notes))
    : !archive && !!thread.document && !busy && !thread.pending && !thread.needsRefresh;

  const throughTurn = useAgentChat
    ? (agentThread.channel?.through_turn ?? 0)
    : (!archive && thread.document ? thread.document.context.through_turn : 0);

  const legacyTurns = thread.document?.turns ?? [];
  const agentTurns = agentThread.turns;
  lastTurnRef.current = agentThread.channel ? agentTurns.at(-1)?.number ?? 0 : undefined;
  const unplaced = lastTurnRef.current !== undefined && lunaTurns.some((turn) => turn.afterTurn === undefined);
  useEffect(() => {
    // Lo que se dijo mientras cargaba el chat va después de lo que ya había, no siempre al final.
    if (unplaced) setLunaTurns((turns) => turns);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unplaced, lunaGroupId]);
  const sendingText = useAgentChat ? agentThread.sendingText : undefined;
  const hasMessages =
    (useAgentChat ? agentTurns.length > 0 || sendingText !== undefined : legacyTurns.length > 0) || lunaTurns.length > 0;

  const lastArchivedIdx = throughTurn > 0
    ? (useAgentChat ? agentTurns : legacyTurns).reduce(
        (acc, turn, idx) => (turn.number <= throughTurn ? idx : acc),
        -1,
      )
    : -1;

  const backendReady = useAgentChat
    ? !busy
    : !busy && !thread.pending && !thread.needsRefresh && state.activeLoaded && state.availability === "available";

  const [waitingGroup, setWaitingGroup] = useState<string | null>(null);
  const [waitingSchools, setWaitingSchools] = useState(false);
  const [emptyGroupNotice, setEmptyGroupNotice] = useState<string | null>(null);
  const isDemoImportMatch = (text: string) =>
    IS_DEMO && Boolean(demoImportCache?.isImportPlanningPrompt(text));
  const isGroupRuleWithoutGroup = !IS_DEMO && !hasGroup && matchesLunaRule(activeDraft.trim());
  const fromDocument = isDocumentRequest(activeDraft);
  const isLocalRule =
    !fromDocument &&
    ((Boolean(groupRepo) && (matchesLunaRule(activeDraft.trim()) || isDemoImportMatch(activeDraft.trim()))) ||
      isGroupRuleWithoutGroup);
  const backendUnavailable =
    !useAgentChat &&
    state.availability === "unavailable" &&
    agentState.availability === "unavailable";
  const localFallbackAllowed =
    Boolean(groupRepo) &&
    !fromDocument &&
    backendUnavailable &&
    !busy &&
    !thread.pending &&
    !thread.needsRefresh;

  const canSubmit = Boolean(activeDraft.trim()) && sendingText === undefined && (isLocalRule || backendReady || localFallbackAllowed);

  const showLegacyContextRevision = !useAgentChat && !archive && !!thread.document && thread.document.context.revision > 0;
  const showAgentContextRevision = useAgentChat && !!agentThread.channel && agentThread.channel.context_revision > 0;

  const appendLunaResult = (res: ReturnType<typeof runLunaCommand>) => {
    if (res.nextPrinter) setPrinterPrefs(res.nextPrinter);
    setLunaTurns((prev) => appendTurn(prev, res));
    setLunaAnnouncement(res.turn.assistantText);
  };

  /** Falso, con aviso visible, mientras el grupo no haya cargado: sin sus datos la orden se perdería. */
  const groupReady = () => {
    if (groupLoaded) {
      setWaitingGroup(null);
      return true;
    }
    if (groupSaveState?.phase === "error") void groupRepo?.load?.();
    setWaitingGroup(lunaGroupId);
    return false;
  };

  const runLocalPrompt = (promptText: string) => {
    if (!groupRepo) return;
    if (IS_DEMO && groupState) {
      if (demoImportCache?.isImportPlanningPrompt(promptText)) {
        const turn = demoImportCache.runImportPlanningPrompt(promptText, groupState);
        setLunaTurns((prev) => [...prev, turn]);
        setLunaAnnouncement(turn.assistantText);
        return;
      }
    }
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    const res = runLocalCommand(promptText, groupRepo, printerPrefs, { offline });
    appendLunaResult(res);
  };

  const triggerQuickTool = (action: QuickToolAction) => {
    if (!groupRepo) return;
    setPlusOpen(false);
    if (!groupReady()) return;
    const res = runQuickTool(action, groupRepo);
    appendLunaResult(res);
  };

  const handleImportFile = (fileName: string) => {
    if (!IS_DEMO || !groupRepo || !groupState || !demoImportPromise) return;
    void demoImportPromise.then((mod) => {
      const scenario = mod.inferImportScenario(fileName);
      const turn = mod.buildImportPlanningTurn(groupState, scenario, fileName, `Adjunté ${fileName}`, groupState);
      setLunaTurns((prev) => [...prev, turn]);
      setLunaAnnouncement(turn.assistantText);
    });
  };

  const markSent = () => {
    justSent.current = true;
    if (isHome && composer.current) travelFrom.current = { top: composer.current.getBoundingClientRect().top, at: performance.now() };
  };

  // Al cambiar de grupo o salir del chat, una decisión en camino ya no debe guardar nada.
  const repoOnScreen = useRef(groupRepo);
  useEffect(() => {
    repoOnScreen.current = groupRepo;
    return () => {
      repoOnScreen.current = undefined;
    };
  }, [groupRepo]);

  /** Con IA, Luna entiende la orden aunque no use las palabras de las reglas; éstas quedan de respaldo. */
  const decisionStep = (draft: string): DecisionStep | undefined => {
    if (IS_DEMO || !groupRepo || !groupLoaded || !navigator.onLine) return undefined;
    const { students, today } = groupRepo.snapshot();
    // Acentos en un solo carácter: las posiciones coinciden con las del texto sin acentos.
    const text = draft.normalize("NFC");
    const masked = maskStudents(text, students);
    if (masked.text.length > 4096) return undefined;
    return {
      text: masked.text,
      today,
      apply: (decision) => {
        if (decision === null) return false;
        if (repoOnScreen.current !== groupRepo) {
          return "Cambiaste de grupo antes de que Luna terminara, así que no guardé nada. Tu mensaje sigue aquí.";
        }
        if (decision === undefined) {
          if (!matchesLunaRule(text)) return false;
          runLocalPrompt(text);
          return true;
        }
        const result = runDecision(decision, text, masked, groupRepo, printerPrefs);
        if (result) appendLunaResult(result);
        return Boolean(result);
      },
    };
  };

  const submitMessage = () => {
    const trimmed = activeDraft.trim();
    if (!trimmed) return;
    // Con el tema sin escribir, Luna trabajaría sobre nada y cobraría el mensaje.
    if (selectTopic()) return setTopicMissing(true);
    if (isDocumentRequest(trimmed)) {
      if (!backendReady || composerBusy) return;
      setEmptyGroupNotice(null);
      markSent();
      void (useAgentChat ? controller.agentChat.submit(activeTarget) : controller.chat.submit());
      return;
    }
    if (!IS_DEMO && !controller.schools.groupsKnown()) {
      // Sin saber si hay grupo, la orden se conserva en vez de contestar que no existe.
      setWaitingSchools(true);
      return;
    }
    if (!IS_DEMO && !hasGroup && matchesLunaRule(trimmed)) {
      setEmptyGroupNotice(
        "Todavía no tienes un grupo creado (no invento datos). Crea primero tu escuela y grupo en Escuelas y grupos, configura tu Ciclo escolar y da de alta a tus Alumnos.",
      );
      setLunaAnnouncement("Crea primero tu escuela y grupo para usar acciones de Mi grupo.");
      setDraftValue("");
      return;
    }
    setEmptyGroupNotice(null);
    // «¿Faltó Bruno?» se contesta con la lista; Luna no la ve y diría que no lo sabe.
    const answer = groupRepo && groupLoaded ? answerAttendance(trimmed, groupRepo.snapshot()) : null;
    if (answer) {
      markSent();
      appendLunaResult({ turn: answer });
      setDraftValue("");
      return;
    }
    const decision = useAgentChat && !busy ? decisionStep(trimmed) : undefined;
    if (decision) {
      markSent();
      void controller.agentChat.submit(activeTarget, decision);
      return;
    }
    if (groupRepo && (matchesLunaRule(trimmed) || isDemoImportMatch(trimmed) || localFallbackAllowed)) {
      if (!groupReady()) return;
      markSent();
      runLocalPrompt(trimmed);
      setDraftValue("");
      return;
    }
    if (!backendReady) return;
    markSent();
    if (useAgentChat) {
      void controller.agentChat.submit(activeTarget);
    } else {
      void controller.chat.submit();
    }
  };

  const lunaHandlers: LunaCardHandlers = {
    onUndo: (turnId) => {
      if (!groupRepo) return;
      const target = lunaTurns.find((t) => t.id === turnId);
      if (!target || target.hasDirectControls || target.undone) return;
      if (target.undoOperationId && groupRepo.undo) {
        void groupRepo.undo(target.undoOperationId).then((res) => {
          if (res.ok) {
            if (target.undoPrinterSnapshot) setPrinterPrefs(target.undoPrinterSnapshot);
            setLunaTurns((prev) =>
              prev.map((t) => (t.id === turnId ? { ...t, undone: true, undoError: null } : t)),
            );
            setLunaAnnouncement("Cambio deshecho.");
          } else {
            setLunaTurns((prev) =>
              prev.map((t) => (t.id === turnId ? { ...t, undoError: res.reason } : t)),
            );
            setLunaAnnouncement(res.reason);
          }
        });
        return;
      }
      setLunaTurns((prev) =>
        prev.map((t) => {
          if (t.id !== turnId || t.hasDirectControls || t.undone) return t;
          if (t.undoSnapshot) groupRepo.restore(t.undoSnapshot);
          if (t.undoPrinterSnapshot) setPrinterPrefs(t.undoPrinterSnapshot);
          setLunaAnnouncement("Cambio deshecho.");
          return { ...t, undone: true, undoError: null };
        }),
      );
    },
    onRetry: retryPendingTurn,
    onOpenSideBySide: (view, _label, turnId) => {
      const tab = viewTab(view, turnId);
      // El mismo botón de la tarjeta abre y cierra su pestaña.
      if (activeTab?.id === tab.id && activeTab.kind === "view" && activeTab.turnId === turnId) closeSideTab(tab.id);
      else setSideTabs((cur) => openTab(cur, tab));
    },
    onSendFollowUp: (prompt) => {
      runLocalPrompt(prompt);
    },
    onSwapDisambiguation: (turnId, choiceIndex, newStudentId) => {
      if (!groupRepo) return;
      setLunaTurns((prev) =>
        prev.map((t) => {
          if (t.id !== turnId) return t;
          if (t.payload.kind === "attendance") {
            const choice = t.payload.disambiguations[choiceIndex];
            if (!choice || choice.target.kind !== "attendance") return t;
            const target = choice.target;
            const applySwap = () => {
              groupRepo.setAttendanceStatus(choice.chosenId, target.date, "present");
              groupRepo.setAttendanceStatus(newStudentId, target.date, target.status);
            };
            const opId = groupRepo.runBatch ? groupRepo.runBatch(applySwap) : (applySwap(), null);
            const nextDisambig = t.payload.disambiguations.map((d, i) =>
              i === choiceIndex ? { ...d, chosenId: newStudentId, reason: "Cambiado por la docente" } : d,
            );
            const nextAffected = t.payload.affectedIds.map((id) =>
              id === choice.chosenId ? newStudentId : id,
            );
            setLunaAnnouncement("Alumno actualizado en la asistencia.");
            return {
              ...t,
              status: "corrected",
              undoOperationId: opId ?? t.undoOperationId,
              payload: { ...t.payload, affectedIds: nextAffected, disambiguations: nextDisambig },
            };
          }
          if (t.payload.kind === "annex") {
            const choice = t.payload.disambiguations[choiceIndex];
            if (!choice || choice.target.kind !== "annex") return t;
            const target = choice.target;
            const applySwap = () => {
              groupRepo.setAnnexMark(target.annexId, choice.chosenId, !target.done);
              groupRepo.setAnnexMark(target.annexId, newStudentId, target.done);
            };
            const opId = groupRepo.runBatch ? groupRepo.runBatch(applySwap) : (applySwap(), null);
            const nextDisambig = t.payload.disambiguations.map((d, i) =>
              i === choiceIndex ? { ...d, chosenId: newStudentId, reason: "Cambiado por la docente" } : d,
            );
            const nextAffected = t.payload.affectedIds.map((id) =>
              id === choice.chosenId ? newStudentId : id,
            );
            setLunaAnnouncement("Alumno actualizado en el anexo.");
            return {
              ...t,
              status: "corrected",
              undoOperationId: opId ?? t.undoOperationId,
              payload: { ...t.payload, affectedIds: nextAffected, disambiguations: nextDisambig },
            };
          }
          return t;
        }),
      );
    },
    onRevertPrinter: (turnId) => {
      setLunaTurns((prev) =>
        prev.map((t) => {
          if (t.id !== turnId || t.payload.kind !== "settings") return t;
          setPrinterPrefs({ ...t.payload.before });
          setLunaAnnouncement("Ajustes de impresora revertidos.");
          return {
            ...t,
            status: "corrected",
            payload: { ...t.payload, reverted: true },
          };
        }),
      );
    },
    onUpdateImportDay: (turnId, projectId, signalId, newDate) => {
      setLunaTurns((prev) =>
        prev.map((t) => {
          if (t.id !== turnId || t.payload.kind !== "import") return t;
          const projects = t.payload.projects.map((pj) =>
            pj.id !== projectId
              ? pj
              : {
                  ...pj,
                  signals: pj.signals.map((sig) =>
                    sig.id !== signalId
                      ? sig
                      : {
                          ...sig,
                          appliedDate: newDate,
                          message: `Día actualizado a ${newDate}`,
                          detail: "Guardado con la fecha elegida por la docente.",
                          resolved: true,
                        },
                  ),
                },
          );
          setLunaAnnouncement(`Fecha de planeación actualizada a ${newDate}.`);
          return { ...t, status: "corrected", payload: { ...t.payload, projects } };
        }),
      );
    },
    onAttachFile: () => {
      fileInputRef.current?.click();
    },
    onCancelImport: (turnId) => {
      setLunaTurns((prev) =>
        prev.map((t) =>
          t.id === turnId && t.payload.kind === "import"
            ? { ...t, status: "query", payload: { ...t.payload, cancelled: true, projects: [] } }
            : t,
        ),
      );
    },
    onSelectInstrumentStudent: (turnId, studentIndex) => {
      setLunaTurns((prev) =>
        prev.map((t) =>
          t.id === turnId && t.payload.kind === "instrument"
            ? { ...t, payload: { ...t.payload, activeStudentIndex: studentIndex } }
            : t,
        ),
      );
    },
    onSelectInstrumentContent: (turnId, contentId) => {
      setLunaTurns((prev) =>
        prev.map((t) =>
          t.id === turnId && t.payload.kind === "instrument"
            ? { ...t, payload: { ...t.payload, activeContentId: contentId } }
            : t,
        ),
      );
    },
    onUpdateFicha: (turnId, updater) => {
      const target = lunaTurnsRef.current.find((t) => t.id === turnId);
      if (!target || target.payload.kind !== "ficha") return;
      const prevPayload = target.payload;
      const nextPayload = updater(prevPayload);
      if (groupRepo) {
        docDebouncerRef.current?.persistFichaDiff(groupRepo, prevPayload, nextPayload);
      }
      const nextTurns = lunaTurnsRef.current.map((t) =>
        t.id === turnId && t.payload.kind === "ficha"
          ? { ...t, status: "saved" as const, payload: nextPayload }
          : t,
      );
      lunaTurnsRef.current = nextTurns;
      setLunaTurns(nextTurns);
    },
    onUpdateRezago: (turnId, updater) => {
      const target = lunaTurnsRef.current.find((t) => t.id === turnId);
      if (!target || target.payload.kind !== "rezago") return;
      const prevPayload = target.payload;
      const nextPayload = updater(prevPayload);
      if (groupRepo) {
        docDebouncerRef.current?.persistRezagoDiff(groupRepo, prevPayload, nextPayload);
      }
      const nextTurns = lunaTurnsRef.current.map((t) =>
        t.id === turnId && t.payload.kind === "rezago"
          ? { ...t, payload: nextPayload }
          : t,
      );
      lunaTurnsRef.current = nextTurns;
      setLunaTurns(nextTurns);
    },
    onFlushDocumentFields: () => {
      docDebouncerRef.current?.flushAll();
    },
  };

  const lunaCards = (turns: LunaTurn[]) => groupRepo && groupState && turns.map((lt) => (
    <li key={lt.id} className="chat-turn luna-turn">
      {lt.userText && (
        <article className="chat-message chat-user" aria-label="Tu mensaje">
          <h2 className="sr-only">Tú</h2>
          <HighlightedUserText text={lt.userText} mentions={lt.mentions} />
        </article>
      )}
      <article className="chat-message chat-assistant" aria-label="Respuesta de Luna">
        <h2 className="chat-assistant-head">
          <LunaAvatar />
          <span className="sr-only">Luna</span>
        </h2>
        <p>{lt.assistantText}</p>
        {isPlainAnswer(lt) ? null : groupLoaded ? (
          <LunaCard
            turn={lt}
            state={groupState}
            repo={groupRepo}
            activeSplitTurnId={activeTab?.kind === "view" ? activeTab.turnId : null}
            handlers={lunaHandlers}
          />
        ) : (
          // Sin la lista del grupo la tarjeta no tiene a quién nombrar.
          <p className="chat-note">
            {lt.status === "pending"
              ? "Pendiente de enviar: se guarda solo al volver la conexión."
              : "El detalle aparece cuando carguen los datos del grupo."}
          </p>
        )}
      </article>
    </li>
  ));

  const isHome = !archive && !hasMessages;

  // Al enviar el primer mensaje, el composer viaja del centro a su lugar de abajo.
  const composer = useRef<HTMLFormElement>(null);
  const travelFrom = useRef<{ top: number; at: number } | null>(null);
  useLayoutEffect(() => {
    const from = travelFrom.current;
    travelFrom.current = null;
    const form = composer.current;
    if (isHome || !from || !form || performance.now() - from.at > 1000) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    form.animate(
      [{ transform: `translateY(${from.top - form.getBoundingClientRect().top}px)` }, { transform: "none" }],
      { duration: 460, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  }, [isHome]);

  // Lo recién enviado y su respuesta quedan a la vista.
  const turnsList = useRef<HTMLOListElement>(null);
  const justSent = useRef(false);
  const turnCount = agentTurns.length + lunaTurns.length;
  useEffect(() => {
    if (!justSent.current) return;
    if (sendingText === undefined) justSent.current = false;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    turnsList.current?.lastElementChild?.scrollIntoView({ block: "nearest", behavior: smooth ? "smooth" : "auto" });
  }, [sendingText, turnCount]);
  // La conversación se abre en lo último que se dijo, no en su primer mensaje. Los archivos se leen desde el principio.
  const openedAtEnd = useRef<string | null>(null);
  const loadedChannel = visible && !showProjects && !archive && agentTurns.length ? activeTarget.channelKey : null;
  useLayoutEffect(() => {
    if (openedAtEnd.current === loadedChannel) return;
    openedAtEnd.current = loadedChannel;
    if (loadedChannel) turnsList.current?.lastElementChild?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [loadedChannel]);
  const activeGroupLabel = hasGroup
    ? activeSchool.grade
    : groupState
      ? formatGroupLabel(groupState.group) || activeSchool.grade
      : activeSchool.grade;
  const placeholderText = !hasGroup && !groupRepo
    ? "Pide una planeación, actividad o material…"
    : groupRepo
      ? isHome
        ? "Pide una planeación o pasa lista: «hoy faltaron Mateo y Ximena»"
        : "Responde a Luna…"
      : `Pide una planeación, actividad o material para ${activeSchool.grade}…`;
  const contextChipLabel = groupRepo
    ? `${activeGroupLabel} · Hoy`
    : `${activeSchool.shortName} · ${activeSchool.grade}`;
  const goToday = (target: TodayTarget) => controller.navigate(target);

  const overflowItem = (props: { label: string; icon: "trash" | "refresh" | "document" | "users" | "chat"; onSelect: () => void; disabled?: boolean; focusKey?: string; expanded?: boolean; controls?: string }) => (
    <button
      type="button"
      role="menuitem"
      disabled={props.disabled}
      data-navigation-focus={props.focusKey}
      aria-controls={props.controls}
      aria-expanded={props.expanded}
      onClick={() => {
        setOverflowOpen(false);
        props.onSelect();
      }}
    >
      <UiIcon name={props.icon} size={15} />
      <span>{props.label}</span>
    </button>
  );

  const topbar = (
    <>
      <div className="chat-heading">
        {archive ? (
          <>
            <h1 id="chat-title" className="chat-archive-title">
              {thread.document?.conversation.title || "Historial anterior"}
            </h1>
            <p className="chat-archive-subtitle">
              Archivo de sólo lectura. Sus mensajes no se incorporan al chat activo.
            </p>
          </>
        ) : hasMessages ? (
          <h1 id="chat-title" className="chat-bar-title">Luna</h1>
        ) : (
          <span className="chat-topbar-spacer" aria-hidden="true" />
        )}
      </div>
      <div className="chat-toolbar">
        {archive ? (
          <button type="button" className="chat-ghost-btn" onClick={() => controller.navigate("home")}>
            Volver al chat activo
          </button>
        ) : (
          <>
            {!onAddSchool && hasMessages && (hasGroup || Boolean(groupRepo)) && (
              <span className="chat-context-chip">
                <i aria-hidden="true" />
                {contextChipLabel}
              </span>
            )}
            <div className="chat-overflow" ref={overflowRef}>
              <button
                ref={overflowTriggerRef}
                type="button"
                className={`chat-overflow-trigger${overflowOpen ? " open" : ""}`}
                aria-label="Opciones del chat"
                aria-haspopup="menu"
                aria-expanded={overflowOpen}
                data-navigation-focus="chat-overflow"
                onClick={() => setOverflowOpen((prev) => !prev)}
              >
                <UiIcon name="more-horizontal" size={17} />
              </button>
              {overflowOpen && (
                <div className="chat-overflow-menu" role="menu" aria-label="Opciones del chat">
                  {overflowItem({
                    label: "Revisar contexto",
                    icon: "users",
                    focusKey: "chat-overflow",
                    controls: "workspace-panel",
                    expanded: panelView === "chat-context",
                    onSelect: onContext,
                  })}
                  {overflowItem({
                    label: "Planear",
                    icon: "document",
                    focusKey: "chat-overflow",
                    controls: "workspace-panel",
                    expanded: panelView === "tools",
                    onSelect: onPlan,
                  })}
                  {!useAgentChat && overflowItem({
                    label: "Consultar archivo anterior",
                    icon: "chat",
                    onSelect: () => controller.navigate("conversations"),
                  })}
                  <hr className="chat-overflow-sep" />
                  {overflowItem({
                    label: "Limpiar chat",
                    icon: "trash",
                    disabled: !canClearContext,
                    onSelect: () => {
                      if (useAgentChat) {
                        void controller.agentChat.updateContext(activeTarget, true);
                      } else {
                        void controller.chat.updateContext(true);
                      }
                    },
                  })}
                  {(useAgentChat || state.activeId) && overflowItem({
                    label: "Actualizar historial",
                    icon: "refresh",
                    disabled: busy,
                    onSelect: () => {
                      if (useAgentChat) {
                        void controller.agentChat.openChannel(activeTarget.channelKey, true);
                      } else {
                        void controller.chat.refresh();
                      }
                    },
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );

  const chatSection = <section
    className={`chat-panel conversation-panel${inlinePanel ? " with-panel" : ""}${hasMessages ? " has-messages" : " is-empty"}${archive ? " is-archive" : ""}`}
    aria-labelledby="chat-title"
  >
    <div className="chat-history-area">
      {topbarSlot && !archive && !showProjects
        ? createPortal(<div className={`chat-bar${isHome ? " is-home" : ""}`}>{topbar}</div>, topbarSlot)
        : <header className="chat-topbar">{topbar}</header>}

      {isHome && !onboardingVisible && (
        <div className="chat-greeting-block">
          {groupRepo ? (
            <>
              <h1 id="chat-title" className="chat-greeting-title">
                {greetingFor(new Date().getHours())}
                <br />
                ¿Qué preparamos hoy?
              </h1>
            </>
          ) : (
            <>
              {hasGroup && !onAddSchool && (
                <p className="chat-greeting-context">
                  {activeSchool.shortName} · {activeSchool.grade}
                </p>
              )}
              <h1 id="chat-title" className="chat-greeting-title">
                ¿Qué preparamos hoy?
              </h1>
              {!hasGroup && emptyGroupNotice && (
                <p className="barro-empty-group-reply" role="status">
                  {emptyGroupNotice}
                </p>
              )}
            </>
          )}
        </div>
      )}

      {isHome && onboardingVisible && !hasGroup && emptyGroupNotice && (
        <p className="barro-empty-group-reply" role="status">
          {emptyGroupNotice}
        </p>
      )}
      {showAgentContextRevision && agentThread.channel && (
        <p className="chat-note chat-context-meta">
          Contexto de {activeSchool.shortName} · revisión {agentThread.channel.context_revision}.
          {agentThread.channel.context_notes ? " Usa tus notas guardadas y " : " Usa "}
          los turnos posteriores al {agentThread.channel.through_turn}.
        </p>
      )}
      {showLegacyContextRevision && thread.document && (
        <p className="chat-note chat-context-meta">
          Contexto activo · revisión {thread.document.context.revision}. Usa {thread.document.context.notes ? "notas manuales y " : ""}los turnos confirmados posteriores al {thread.document.context.through_turn}. El historial anterior permanece guardado.
        </p>
      )}
      {activeStatus === "loading" && <p role="status" className="chat-whisper-status">Recuperando historial…</p>}
      {!useAgentChat && thread.document?.next_cursor && (
        <button type="button" className="chat-ghost-btn chat-load-more" disabled={busy} onClick={() => void controller.chat.refresh(state.activeId, true)}>
          Ver mensajes anteriores
        </button>
      )}

      <ol ref={turnsList} className="chat-turns" aria-label="Historial de la conversación">
        {useAgentChat
          ? <>
            {lunaCards(lunaTurns.filter((lt) => lt.afterTurn !== undefined && lt.afterTurn < (agentTurns[0]?.number ?? Infinity)))}
            {agentTurns.map((turn, idx) => {
              const nextNumber = agentTurns[idx + 1]?.number ?? Infinity;
              const isArchivedTurn = throughTurn > 0 && turn.number <= throughTurn;
              const detectedSubjectLabel = resolveDetectedSubjectLabel(
                turn.delegated_subject_id,
                activeSchool,
              );
              return <Fragment key={turn.operation_id}>
                <li className={`chat-turn${isArchivedTurn ? " is-archived" : ""}`}>
                  <article className="chat-message chat-user" aria-label={`Tu mensaje ${turn.number}`}>
                    <h2 className="sr-only">Tú</h2>
                    <p>{turn.user_text}</p>
                  </article>
                  <article className="chat-message chat-assistant" aria-label={`Respuesta ${turn.number}`}>
                    <h2 className="chat-assistant-head">
                      <LunaAvatar />
                      <span className="sr-only">Luna</span>
                    </h2>
                    {turn.state === "succeeded" ? (
                      <>
                        <LunaMarkdown text={turn.assistant_text ?? ""} />
                        {turnDocuments(turn).length ? (
                          <TurnDocumentCards api={controller.api} documents={turnDocuments(turn)} onOpen={openPdf} />
                        ) : turn.assistant_text && isExportableReply(turn.assistant_text) ? (
                          <TurnPdfLink api={controller.api} channelKey={activeTarget.channelKey} turnNumber={turn.number} onOpen={openPdf} />
                        ) : null}
                      </>
                    ) : (
                      <p>Este intento no pudo completarse. Puedes volver a intentarlo.</p>
                    )}
                    {detectedSubjectLabel && (
                      <span className="chat-subject-pill">{detectedSubjectLabel}</span>
                    )}
                    <div className="chat-turn-meta">
                      <p className="chat-note">Contexto · revisión {turn.context_revision}</p>
                      <AgentUsageDetails turn={turn} />
                    </div>
                  </article>
                </li>
                {idx === lastArchivedIdx && (
                  <li className="chat-archive-divider" role="separator" aria-label="Conversación anterior archivada">
                    <span>Conversación anterior · archivada</span>
                  </li>
                )}
                {lunaCards(lunaTurns.filter((lt) => lt.afterTurn !== undefined && lt.afterTurn >= turn.number && lt.afterTurn < nextNumber))}
              </Fragment>;
            })}
          </>
          : legacyTurns.map((turn, idx) => {
              const isArchivedTurn = throughTurn > 0 && turn.number <= throughTurn;
              return <Fragment key={turn.operation_id}>
                <li className={`chat-turn${isArchivedTurn ? " is-archived" : ""}`}>
                  <article className="chat-message chat-user" aria-label={`Tu mensaje ${turn.number}`}>
                    <h2 className="sr-only">Tú</h2>
                    <p>{turn.user_text}</p>
                  </article>
                  <article className="chat-message chat-assistant" aria-label={`Respuesta ${turn.number}`}>
                    <h2 className="chat-assistant-head">
                      <LunaAvatar />
                      <span className="sr-only">Luna</span>
                    </h2>
                    {turn.state === "succeeded" ? <LunaMarkdown text={turn.assistant_text ?? ""} /> :
                      <p>{turn.state === "failed" ? "Este intento falló. No hay respuesta confirmada." : turn.state === "generating" ? "Respuesta en proceso; consulta su estado." : "Resultado incierto; consulta su estado antes de enviar otro mensaje."}</p>}
                    <div className="chat-turn-meta">
                      <p className="chat-note">Contexto usado · revisión {turn.context_revision}</p>
                      <ChatUsageDetails usage={turn.usage} />
                    </div>
                  </article>
                </li>
                {idx === lastArchivedIdx && (
                  <li className="chat-archive-divider" role="separator" aria-label="Conversación anterior archivada">
                    <span>Conversación anterior · archivada</span>
                  </li>
                )}
              </Fragment>;
            })}
        {lunaCards(useAgentChat ? lunaTurns.filter((lt) => lt.afterTurn === undefined) : lunaTurns)}
        {sendingText !== undefined && (
          <li key="sending" className="chat-turn is-sending">
            <article className="chat-message chat-user" aria-label="Tu mensaje">
              <h2 className="sr-only">Tú</h2>
              <p>{sendingText}</p>
            </article>
            {/* El lector de pantalla lo anuncia en .chat-status. */}
            <div className="chat-message chat-assistant" aria-hidden="true">
              <span className="chat-assistant-head">
                <LunaAvatar />
              </span>
              <div className="luna-typing">
                <i />
                <i />
                <i />
              </div>
            </div>
          </li>
        )}
      </ol>

      <div role="status" aria-live="polite" className={`chat-status${lunaAnnouncement || sendingText !== undefined ? " sr-only" : ""}`}>
        {activeStatus === "sending"
          ? "Luna está respondiendo…"
          : lunaAnnouncement
            ? lunaAnnouncement
            : useAgentChat
              ? agentThread.contextNotice
              : (thread.contextNotice ||
                (thread.document?.turns.at(-1)?.state === "succeeded" ? "Respuesta confirmada. Puedes continuar la conversación." : ""))}
      </div>
      {(useAgentChat ? agentThread.error : thread.error) && (
        <p role="alert" className="chat-error">{useAgentChat ? agentThread.error : thread.error}</p>
      )}
      {waitingSchools && !controller.schools.groupsKnown() && (
        <p role="status" className="chat-status">
          Todavía no cargan tus grupos. Tu mensaje sigue aquí; envíalo en un momento.
        </p>
      )}
      {waitingGroup === lunaGroupId && !groupLoaded && (
        <p role="status" className="chat-status">
          Todavía no cargan los datos de este grupo. Tu mensaje sigue aquí; envíalo en un momento.
        </p>
      )}
      {groupRepo && groupSaveState && (
        groupSaveState.phase === "pending" ||
        groupSaveState.phase === "paused_auth" ||
        Object.keys(groupSaveState.conflicts).length > 0 ||
        Object.keys(groupSaveState.validationErrors).length > 0
      ) && (
        <div className="luna-sync-stack" aria-label="Estado de guardado de Mi grupo">
          {groupSaveState.phase === "pending" && (
            <div className="luna-pending-banner" role="status">
              <span>
                Pendiente de enviar ({groupSaveState.pendingCount}{" "}
                {groupSaveState.pendingCount === 1 ? "cambio" : "cambios"}). No cierres esta pestaña.
              </span>
              <button
                type="button"
                className="luna-btn is-plain is-sm"
                onClick={() => void groupRepo.retryPending?.()}
              >
                Reintentar ahora
              </button>
            </div>
          )}
          {groupSaveState.phase === "paused_auth" && (
            <div className="luna-pending-banner" role="alert">
              <span>Tu sesión venció. Inicia sesión para enviar los cambios pendientes.</span>
              <button
                type="button"
                className="luna-btn is-plain is-sm"
                onClick={() => void groupRepo.resumeAfterAuth?.()}
              >
                Reintentar
              </button>
            </div>
          )}
          {Object.values(groupSaveState.conflicts).map((c) => (
            <div key={c.entityKey} className="luna-conflict-banner" role="alert">
              <span>
                Este dato cambió en otro dispositivo. Valor del servidor:{" "}
                <strong>{typeof c.serverValue === "string" ? c.serverValue : JSON.stringify(c.serverValue)}</strong> · Tuyo:{" "}
                <strong>{typeof c.localValue === "string" ? c.localValue : JSON.stringify(c.localValue)}</strong>.
              </span>
              <div className="luna-conflict-actions">
                <button
                  type="button"
                  className="luna-btn is-plain is-sm"
                  onClick={() => groupRepo.resolveConflictUseMine?.(c.entityKey)}
                >
                  Usar el mío
                </button>
                <button
                  type="button"
                  className="luna-btn is-ghost is-sm"
                  onClick={() => groupRepo.resolveConflictKeepServer?.(c.entityKey)}
                >
                  Conservar servidor
                </button>
              </div>
            </div>
          ))}
          {Object.values(groupSaveState.validationErrors).map((v) => (
            <p key={v.entityKey} className="luna-pending-banner" role="alert">
              {v.message}
            </p>
          ))}
        </div>
      )}
      {!useAgentChat && state.availability === "available" && !state.activeLoaded && !busy && !archive && (
        <button type="button" className="chat-ghost-btn" onClick={() => void controller.chat.openActive(true)}>
          Recuperar chat activo
        </button>
      )}
      {!useAgentChat && thread.needsRefresh && <p role="status" className="chat-whisper-status">Actualiza el historial y revisa el contexto antes de continuar.</p>}
      {!useAgentChat && thread.pending && (
        <button type="button" className="primary chat-recover-btn" disabled={busy} onClick={() => void controller.chat.recover()}>
          {thread.pending.kind === "context" ? "Consultar estado del cambio de contexto" : "Consultar estado del envío"}
        </button>
      )}
    </div>
    {inlinePanel}
    {!archive && <div className="chat-compose-area">
      <div className="chat-composer-shell" ref={plusRef}>
        {IS_DEMO && groupRepo && (
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImportFile(file.name);
              e.target.value = "";
            }}
          />
        )}
        {autocomplete && (
          <div className="luna-autocomplete" role="listbox" aria-label="Sugerencias de alumnos">
            <div className="luna-autocomplete-head">
              <span>Alumnos del grupo</span>
              <span>Tab para insertar</span>
            </div>
            {autocomplete.items.map((st, idx) => (
              <button
                key={st.id}
                type="button"
                role="option"
                aria-selected={idx === acIndex}
                className={`luna-autocomplete-item${idx === acIndex ? " is-active" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  const inserted = displayFirstName(st);
                  const nextDraft = `${activeDraft.slice(0, autocomplete.start)}${inserted} `;
                  setDraftValue(nextDraft);
                  input.current?.focus();
                }}
              >
                <span className="luna-autocomplete-num">#{st.listNumber}</span>
                <span>{st.name}</span>
              </button>
            ))}
          </div>
        )}
        {plusOpen && (
          <div
            ref={plusMenuRef}
            className={`chat-plus-popover${plusSpace.below ? " is-below" : ""}`}
            style={{ maxHeight: plusSpace.height }}
            role="menu"
            aria-label="Acciones rápidas"
          >
            <div className="luna-popover-group">Pídeselo a Luna</div>
            {LUNA_REQUESTS.map(({ label, icon, message }) => (
              <button key={label} type="button" role="menuitem" className="chat-popover-item" onClick={() => requestFromMenu(message)}>
                <UiIcon name={icon} size={16} />
                <span>{label}</span>
              </button>
            ))}
            <div className="luna-popover-group">Mi grupo</div>
            {groupRepo && (
              <>
                <button type="button" role="menuitem" className="chat-popover-item" onClick={() => triggerQuickTool("attendance")}>
                  <UiIcon name="users" size={16} />
                  <span>Pasar lista</span>
                  <span className="chat-popover-hint">Hoy</span>
                </button>
                <button type="button" role="menuitem" className="chat-popover-item" onClick={() => triggerQuickTool("annex")}>
                  <UiIcon name="worksheet" size={16} />
                  <span>Registrar anexos</span>
                  <span className="chat-popover-hint">Hoy</span>
                </button>
              </>
            )}
            {/* Con el chat vacío Proyectos tiene su botón; ya en conversación el contexto está en «Opciones del chat». */}
            {!isHome && projects.length > 0 ? (
              <button type="button" role="menuitem" className="chat-popover-item" data-navigation-focus="projects-entry"
                onClick={() => {
                  setPlusOpen(false);
                  controller.navigate("projects");
                }}
              >
                <UiIcon name="document" size={16} />
                <span>Proyectos</span>
                <span className="chat-popover-hint">{activeSchool.grade}</span>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                className="chat-popover-item"
                onClick={() => {
                  setPlusOpen(false);
                  onContext();
                }}
              >
                <UiIcon name="users" size={16} />
                <span>Contexto de mi grupo</span>
                <span className="chat-popover-hint">{activeSchool.grade}</span>
              </button>
            )}
          </div>
        )}
        <form
          ref={composer}
          className={`chat-composer${isHome ? " is-home" : ""}${isMultiline && !isHome ? " is-multiline" : ""}`}
          onSubmit={event => { event.preventDefault(); submitMessage(); }}
        >
          <label className="sr-only" htmlFor="chat-message">Mensaje para Luna</label>
          <textarea
            id="chat-message"
            className="chat-composer-input"
            ref={input}
            rows={1}
            value={sendingText === undefined ? activeDraft : ""}
            disabled={useAgentChat ? agentThread.status === "sending" : !!thread.pending}
            placeholder={placeholderText}
            aria-describedby="chat-input-hint"
            onChange={event => {
              setTopicMissing(false);
              setDraftValue(event.target.value);
            }}
            onKeyDown={event => {
              if (autocomplete && autocomplete.items.length > 0) {
                if (event.key === "Tab") {
                  event.preventDefault();
                  const chosen = autocomplete.items[acIndex] ?? autocomplete.items[0]!;
                  const inserted = displayFirstName(chosen);
                  const nextDraft = `${activeDraft.slice(0, autocomplete.start)}${inserted} `;
                  setDraftValue(nextDraft);
                  return;
                }
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setAcIndex((i) => (i + 1) % autocomplete.items.length);
                  return;
                }
                if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setAcIndex((i) => (i - 1 + autocomplete.items.length) % autocomplete.items.length);
                  return;
                }
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                // Una tecla sostenida no envía: con Enter en «Elegir», el foco llega aquí con ella aún pulsada.
                if (canSubmit && !event.repeat) submitMessage();
              }
            }}
          />
          <p id="chat-input-hint" className="sr-only">
            Hasta 4096 caracteres y 8192 bytes · Enter o Ctrl/⌘ + Enter para enviar · Tab completa nombres de alumnos
          </p>
          <div className="chat-composer-left">
            <button
              ref={plusTriggerRef}
              type="button"
              className={`chat-composer-icon-btn${plusOpen ? " open" : ""}`}
              aria-label="Más opciones"
              aria-haspopup="menu"
              aria-expanded={plusOpen}
              title="Más opciones"
              onClick={() => setPlusOpen((prev) => !prev)}
            >
              <UiIcon name="plus" size={17} />
            </button>
            {onAddSchool && !archive && !onboardingVisible && (
              <SchoolSwitcher
                schools={controller.schools.snapshot().schools}
                active={activeSchool}
                onSwitch={(id) => controller.schools.switchSchool(id)}
                onAdd={onAddSchool}
                direction={isHome ? "down" : "up"}
              />
            )}
          </div>
          <div className="chat-composer-right">
            <button
              type="submit"
              className="chat-send-btn"
              aria-label="Enviar mensaje"
              title="Enviar mensaje"
              disabled={!canSubmit}
            >
              <UiIcon name="arrow-up" size={17} />
              <span className="sr-only">Enviar mensaje</span>
            </button>
          </div>
        </form>
      </div>
      {topicMissing && <p role="status" className="chat-whisper-status">Escribe el tema donde dice «{TOPIC}» y envía de nuevo.</p>}
      {queued !== null && <p role="status" className="chat-whisper-status">En cuanto Luna termine, escribo aquí tu petición.</p>}
      {replacement !== null && (
        <ReplaceDraftDialog
          onKeep={() => {
            setReplacement(null);
            keepFocus.current = false;
            requestAnimationFrame(focusComposer);
          }}
          onReplace={() => {
            keepFocus.current = false;
            writeRequest(replacement);
          }} />
      )}
      {!groupRepo && !useAgentChat && agentState.availability !== "loading" && state.availability === "unavailable" && <div className="chat-availability">
        <p role="status">El chat no está disponible en este momento. Tu texto permanece en esta pestaña.</p>
        <button type="button" className="chat-ghost-btn" onClick={() => { void controller.chat.loadAvailability(); void controller.agentChat.loadAvailability(); }}>Comprobar disponibilidad</button>
      </div>}
      {!groupRepo && !useAgentChat && (state.availability === "loading" || agentState.availability === "loading") && <p role="status" className="chat-whisper-status">Comprobando disponibilidad del chat…</p>}
      {isHome && projects.length > 0 && !onboardingVisible && (
        <button type="button" className="chat-ghost-btn projects-entry" data-navigation-focus="projects-entry"
          onClick={() => controller.navigate("projects")}>
          Proyectos
        </button>
      )}
      {isHome && groupRepo && groupState && groupSaveState?.loaded !== false && (
        <>
          <NextSteps cards={buildTodayCards(groupState)} onNavigate={goToday} />
          {IS_DEMO && <p className="chat-home-note">Luna en modo de ejemplo: entiende frases cortas y no usa IA.</p>}
        </>
      )}
    </div>}
  </section>;

  return (<>
    {showProjects && (
      <ProjectsView
        key={activeSchool.id}
        group={activeSchool.grade}
        projects={projects}
        draft={activeDraft}
        onPick={(message) => {
          if (picked.current !== null) return;
          picked.current = message;
          // No con «atrás»: tras suspenderse la pestaña, ese historial es de otra sesión y no regresa.
          controller.navigate("home");
        }}
      />
    )}
    <div className={`chat-split${tabsShown.tabs.length ? "" : " is-closed"}`} hidden={showProjects}>
      {chatSection}
      {tabsShown.tabs.length > 0 && (
        <SidePanel
          state={tabsShown}
          visible={visible}
          onSelect={(id) => setSideTabs((cur) => ({ ...cur, activeId: id }))}
          onClose={closeSideTab}
          onCloseAll={() => {
            setSideTabs(NO_TABS);
            onPanelClose?.();
            focusComposer();
          }}
          render={(tab) =>
            tab.kind === "pdf" ? (
              <PdfPages url={tab.url} title={tab.title} />
            ) : tab.kind === "workspace" ? (
              panel
            ) : groupRepo ? (
              <GroupWorkspaceView
                view={tab.view}
                repo={groupRepo}
                memory={groupMemory ?? new Map()}
                navigate={(view) =>
                  setSideTabs((cur) => replaceTab(cur, tab.id, viewTab(view, tab.turnId)))
                }
              />
            ) : null
          }
        />
      )}
    </div>
  </>);
}

export function Conversations({controller}: {controller: AcentaController}) {
  const state = useSyncExternalStore(controller.chat.subscribe, controller.chat.snapshot);
  useEffect(() => { void controller.chat.list(); }, [controller]);
  const archived = state.items.filter(item => !item.active);
  return <section className="chat-panel">
    <h1>Archivo anterior</h1>
    <p>Se continúa el chat más recientemente actualizado al habilitar el chat único; en caso de empate, se usa su identificador. Las demás conversaciones se conservan aquí, sin mezclar su contenido y sólo para consulta.</p>
    <div className="chat-toolbar">
      <button onClick={() => controller.navigate("home")}>Volver al chat activo</button>
      <button disabled={state.listStatus === "loading"} onClick={() => void controller.chat.list()}>Actualizar archivo</button>
    </div>
    {state.listStatus === "loading" && <p role="status">Recuperando archivo…</p>}
    {state.listError && <p role="alert">{state.listError}</p>}
    {state.listStatus === "ready" && !archived.length && <p>{state.cursor ? "No hay historiales anteriores en esta página." : "No hay historiales anteriores guardados."}</p>}
    <ul className="chat-list">
      {archived.map(item => <li key={item.id}>
        <h2>{item.title || "Historial anterior"}</h2>
        <p>{item.version} intentos · <time dateTime={item.updated_at}>{new Date(item.updated_at).toLocaleString("es-MX")}</time></p>
        <button data-navigation-focus={`chat-${item.id}`} onClick={() => controller.openChat(item.id)}>Consultar historial anterior</button>
      </li>)}
    </ul>
    {state.cursor && <button disabled={state.listStatus === "loading"} onClick={() => void controller.chat.list(true)}>Ver más del archivo</button>}
  </section>;
}
