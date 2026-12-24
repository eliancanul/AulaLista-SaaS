import { AuthController } from "./auth";
import { AuthAccessView } from "./AuthView";
import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AcentaController,
  isPanelView,
  type PanelView,
  editableResource,
  type EditorState,
} from "./controller";
import {
  waterContext,
  waterSource,
  sourceSamples,
  knownSourceSample,
  type PlanningDocument,
  type Resource,
} from "./contracts";
import { AcentaNavigation, type NavigationPosition } from "./navigation";
import { EditorExitGuard } from "./editor-exit";
import { Dialog, Icon, Logo, LogoMark, UiIcon } from "./ui";
import { GuidedForm, GuidedReader } from "./GuidedPlanning";
import { Capsule } from "./documents-ui";
import { AnalyticForm } from "./AnalyticForm";
import { AnalyticDerivedForm, AnalyticExplorer } from "./AnalyticPlanning";
import { fieldLabel, guidedResources, isGuided, planningReference } from "./guided-planning";
import { Chat, ChatContextEditor, ChatExitGuard, Conversations } from "./Chat";
import { WorkspacePanel, ResourceLibrary, ToolsCatalog, PendingPlanning } from "./WorkspacePanels";
import { AnnexesView } from "./AnnexesView";
import { PrintSettingsView } from "./PrintSettingsView";
import { SupportPanel } from "./SupportPanel";
import { AccountView } from "./AccountView";
import { DocumentsView } from "./DocumentsView";
import { BillingView } from "./BillingView";
import {
  BarroTopBar,
  BarroViewBar,
  resolveMenuMode,
  type MenuMode,
} from "./BarroNav";
import {
  BarroOnboardingWizard,
  shouldShowBarroOnboarding,
  shouldShowSchoolsLoadError,
} from "./BarroOnboardingWizard";
import { SchoolView, SchoolWithoutGroup } from "./SchoolView";
import { SchoolsGroupsDialog } from "./SchoolsGroupsDialog";
import {
  GroupRepoManager,
  type UnsavedReason,
  GroupWorkspaceView,
} from "./grupo";
import { groupOutbox } from "./grupo/outbox";

const IS_DEMO = import.meta.env.VITE_ACENTA_DEMO === "true";
import {
  collectDebugBundle,
  installDebugTelemetry,
  recordBreadcrumb,
  type DebugBundle,
} from "./debug-telemetry";
import {
  captureViewportScreenshot,
  type CapturedScreenshot,
} from "./screen-capture";
const UNSAVED_NOTICES: Record<UnsavedReason, { title: string; next: string }> = {
  network: { title: "Hay fallas de red", next: "Sigue aquí y se enviará al volver la conexión." },
  auth: { title: "Tu sesión venció", next: "Inicia sesión y revisa que esté marcado." },
  review: { title: "Hay cambios por revisar", next: "Revísalo en este grupo antes de cambiar." },
};

export function AccessView() {
  const [auth] = useState(() => new AuthController());
  useEffect(() => { void auth.start(); }, [auth]);
  return <AuthAccessView auth={auth} />;
}
function AccountLinks() {
  return (
    <nav className="account-links" aria-label="Cuenta">
      <span>Mi plan</span>
      <span>Avisos</span>
      <span>Uso</span>
      <span>Mi cuenta</span>
    </nav>
  );
}
function ResultView({
  document,
  onOpen,
  onOriginal,
}: {
  onOriginal: () => void;
  document: PlanningDocument;
  onOpen: (key: string) => void;
}) {
  const r = document.result;
  const initial =
    document.initial_request ??
    ("prompt" in document.request ? document.request : null);
  const total = r.activities.reduce((n, a) => n + a.minutes, 0);
  const before = r.activities.reduce(
    (n, a) => n + (a.previous_minutes ?? 0),
    0,
  );
  return (
    <>
      <h1>{r.title}</h1>
      {r.context && (
        <p className="context-line">
          Contexto de esta conversación: {r.context.level} · {r.context.group} ·{" "}
          {r.context.subject} · {total} min
        </p>
      )}
      <div className="result-columns">
        <section className="conversation-card">
          {initial && "prompt" in initial && (
            <>
              <p className="secondary">Tú</p>
              <p className="request-text">{initial.prompt}</p>
            </>
          )}
          <p className="response-label">Luna · Respuesta de demostración</p>
          <p>El ejemplo conserva los materiales y ajusta solo la duración.</p>
          <table>
            <thead>
              <tr>
                <th>Momento</th>
                {before > 0 && <th>Antes</th>}
                <th>Ahora</th>
              </tr>
            </thead>
            <tbody>
              {r.activities.map((a, i) => (
                <tr key={a.key ?? i}>
                  <td>{a.title ?? a.statement}</td>
                  {before > 0 && <td>{a.previous_minutes ?? "—"} min</td>}
                  <td>{a.minutes} min</td>
                </tr>
              ))}
              <tr>
                <td>Total</td>
                {before > 0 && <td>{before} min</td>}
                <td>{total} min</td>
              </tr>
            </tbody>
          </table>
          <p className="field-hint">
            Fuente de ejemplo · Versión {document.receipt.source_version}. El
            original no cambia.
          </p>
          <button onClick={onOriginal}>Abrir original del resultado</button>
        </section>
        <div className="resource-cards">
          {r.resources?.map((resource) => (
            <section className="result-card" key={resource.key}>
              <h2>{resource.title}</h2>
              <p className="secondary">Hoja del alumnado · Copia de trabajo</p>
              <p>
                {resource.elements.find((e) => e.kind === "statement")?.text}
              </p>
              <p className="field-hint">
                Revisión {document.receipt.revision} guardada.
              </p>
              <button className="primary" onClick={() => onOpen(resource.key)}>
                Abrir resultado editable
              </button>
            </section>
          ))}
        </div>
      </div>
      <p className="synthetic-notice">{r.notice}</p>
    </>
  );
}
function Preview({
  resource,
  document,
  text,
  elementKey,
}: {
  resource: Resource;
  document: PlanningDocument;
  text: string;
  elementKey: string;
}) {
  return (
    <article className="sheet">
      <h2>{resource.title}</h2>
      <p className="sheet-subtitle">
        {document.result.title} · Hoja del alumnado
      </p>
      <p className="activity-label">ACTIVIDAD 1</p>
      {resource.elements.map((e) => (
        <React.Fragment key={e.key}>
          <p className={e.kind === "statement" ? "sheet-instruction" : ""}>
            {e.key === elementKey ? text : e.text}
          </p>
          {e.kind === "question" && (
            <div
              className="answer-space"
              aria-label={`Espacio para responder, ${e.lines ?? 0} líneas`}
            />
          )}
        </React.Fragment>
      ))}
      <p className="sheet-note">Sin respuestas · El original se conserva</p>
    </article>
  );
}
function ExitGuard({ controller, guard, onContinue, logout = false }: {
  controller: AcentaController;
  guard: EditorExitGuard;
  onContinue: () => void;
  logout?: boolean;
}) {
  const { editor } = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const state = useSyncExternalStore(guard.subscribe, guard.snapshot);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  if (!editor) return null;
  return (
    <section className="exit-guard">
      <h2>¿Salir con cambios?</h2>
      <p>
        Conserva una copia de trabajo privada para recuperar el texto sin
        cambiar la revisión guardada.
      </p>
      {editor.error && <p role="alert">{editor.error}</p>}
      <div className="actions">
        <button ref={first} onClick={onContinue}>Seguir editando</button>
        <button className="primary" disabled={state.busy || editor.save === "saving"}
          onClick={() => void guard.preserve()}>
          {logout ? "Conservar borrador y salir" : "Conservar borrador"}
        </button>
        {editor.pending && (
          <button disabled={state.busy || editor.save === "saving"}
            onClick={() => void controller.recoverEditor()}>Comprobar estado</button>
        )}
      </div>
      <p className="field-hint">
        Si falla, el texto sigue pendiente en esta pestaña mientras la sesión
        siga válida. No recargues ni cierres el navegador.
      </p>
    </section>
  );
}
function Editor({
  controller,
  onDismiss,
}: {
  controller: AcentaController;
  onDismiss: () => void;
}) {
  const s = useSyncExternalStore(controller.subscribe, controller.snapshot),
    e = s.editor!;
  const [guard] = useState(() => new EditorExitGuard(controller, () => {
    if (controller.closeEditor()) onDismiss();
  }));
  const exit = useSyncExternalStore(guard.subscribe, guard.snapshot);
  useEffect(() => () => guard.dispose(), [guard]);
  const resource = editableResource(e.document, e.resourceKey)!;
  const guided = isGuided(e.document.result);
  const targets = guidedResources(e.document.result);
  const close = () => exit.open ? guard.cancel() : guard.request();
  const saveText: Record<EditorState["save"], string> = {
    clean: e.draftSaved ? "Borrador privado conservado" : "Sin cambios",
    dirty: "Cambios sin guardar",
    saving: "Guardando…",
    saved: "Guardado confirmado",
    error: "Cambios pendientes",
    unknown: "Guardado sin confirmar",
    conflict: "Conflicto de versión",
  };
  return (
    <Dialog title={guided ? "Editar planeación" : "Editar actividad"} className={`editor-dialog ${guided ? "guided-editor" : ""}`} onClose={close}>
      {exit.open ? (
        <ExitGuard controller={controller} guard={guard} onContinue={() => guard.cancel()} />
      ) : (
        <>
          <header className="editor-header">
            <h2>{guided ? "Editar planeación" : "Editar actividad"}</h2>
            <button onClick={close}>Cerrar</button>
          </header>
          <div className="editor-body">
            <section className="preview-column">
              <p className="preview-label">{guided ? "EDICIÓN BÁSICA · UN CAMPO A LA VEZ" : "VISTA PREVIA · HOJA DEL ALUMNADO"}</p>
              {guided ? <article className="sheet guided-field-preview">
                <h2>{e.document.result.title}</h2>
                <h3>{fieldLabel(resource, e.elementKey)}</h3>
                <p>{e.text}{e.elementKey === "minutes" ? " min" : ""}</p>
              </article> : <Preview
                resource={resource}
                document={e.document}
                text={e.text}
                elementKey={e.elementKey}
              />}
            </section>
            <section className="elements-column">
              {guided && <p className="field-hint">{e.document.result.provenance === "openai-guided-v1" ? "Generada con IA" : "Ejemplo de software"} · Revisión {e.document.receipt.revision}</p>}
              {s.recoveryEnabled && <p className="field-hint">El respaldo queda en claro en este navegador. Puede recuperar esta edición en la misma sesión durante un máximo de 24 horas. Al guardar intentamos borrarlo; no se recupera al volver a entrar.</p>}
              {s.recoveryWarning && <p role="alert">{s.recoveryWarning}</p>}
              {guided ? <>
                <label htmlFor="planning-edit-field">Campo a corregir</label>
                <select id="planning-edit-field" value={`${e.resourceKey}/${e.elementKey}`}
                  disabled={!!e.pending || e.text !== e.baseline || e.draftSaved}
                  onChange={event => { const [resourceKey, elementKey] = event.target.value.split("/"); controller.selectEditorTarget(resourceKey, elementKey); }}>
                  {targets.map(r => <optgroup key={r.key} label={r.title}>{r.elements.map(x =>
                    <option key={x.key} value={`${r.key}/${x.key}`}>{fieldLabel(r, x.key)}</option>)}</optgroup>)}
                </select>
                <p className="field-hint">Guarda o deshaz este cambio antes de elegir otro campo. Los tiempos guardados actualizan el total sin modificar las actividades.</p>
              </> : <h3>Elementos de la actividad · {resource.elements.length} elementos</h3>}
              {(guided ? resource.elements.filter(x => x.key === e.elementKey) : resource.elements).map((element, index) => (
                <div className="element-card" key={element.key}>
                  {!guided && <><p className="field-hint">{index + 1}　Tipo · Solo lectura</p>
                  <div className="readonly-value">
                    {element.kind === "statement"
                      ? "Enunciado"
                      : "Pregunta con líneas"}{" "}
                    ⌄
                  </div></>}
                  <label htmlFor={`element-${element.key}`}>
                    {guided ? fieldLabel(resource, element.key) : element.editable ? "Texto" : "Texto · Solo lectura"}
                  </label>
                  {element.editable ? (
                    <textarea
                      id={`element-${element.key}`}
                      value={e.text}
                      onChange={(event) => controller.edit(event.target.value)}
                      aria-describedby={e.error ? "editor-error" : undefined}
                      rows={2}
                    />
                  ) : (
                    <input
                      id={`element-${element.key}`}
                      readOnly
                      value={element.text}
                    />
                  )}{" "}
                  {element.lines !== undefined && (
                    <>
                      <label
                        htmlFor={`lines-${element.key}`}
                        className="secondary"
                      >
                        Líneas · Solo lectura
                      </label>
                      <input
                        id={`lines-${element.key}`}
                        className="line-count"
                        readOnly
                        value={element.lines}
                      />
                    </>
                  )}
                </div>
              ))}
              {(e.error || e.save === "unknown" || e.save === "conflict") && (
                <section
                  className="editor-recovery"
                  aria-label="Recuperar edición"
                >
                  <p id="editor-error" role="alert">
                    {e.error || "El guardado todavía no está confirmado."}
                  </p>
                  {e.save === "unknown" && (
                    <button onClick={() => void controller.recoverEditor()}>
                      Comprobar estado
                    </button>
                  )}
                  {e.save === "conflict" && (
                    <>
                      {e.latest && (
                        <p>
                          Texto guardado:{" "}
                          {
                            editableResource(
                              e.latest,
                              e.resourceKey,
                            )?.elements.find((x) => x.key === e.elementKey)
                              ?.text
                          }
                        </p>
                      )}
                      <p>
                        Tu texto permanece en el editor. El original y la
                        revisión vigente se conservan.
                      </p>
                      <button onClick={() => void controller.save(true)}>
                        Conservar copia
                      </button>
                    </>
                  )}
                  {e.save === "error" && (
                    <button onClick={() => void controller.save()}>
                      Reintentar guardado
                    </button>
                  )}
                </section>
              )}
            </section>
          </div>
          <footer className="editor-footer">
            <p role="status">{saveText[e.save]}</p>
            <div className="actions">
              <button
                disabled={!!e.pending || e.text === e.baseline}
                onClick={() => controller.undo()}
              >
                Deshacer
              </button>
              <button onClick={close}>Cancelar</button>
              <button
                className="primary"
                disabled={
                  e.save === "saving" ||
                  e.save === "conflict" ||
                  e.text === e.baseline
                }
                onClick={() => void controller.save()}
              >
                Guardar
              </button>
            </div>
          </footer>
        </>
      )}
    </Dialog>
  );
}
export function AcentaApp({
  controller,
  onLogout,
  defaultMenu = "barra",
}: {
  controller: AcentaController | null;
  onLogout?: () => void;
  defaultMenu?: MenuMode;
}) {
  return controller ? (
    <Workspace
      controller={controller}
      onLogout={onLogout}
      defaultMenu={defaultMenu}
    />
  ) : (
    <AccessView />
  );
}
function Workspace({
  controller,
  onLogout,
  defaultMenu = "barra",
}: {
  controller: AcentaController;
  onLogout?: () => void;
  defaultMenu?: MenuMode;
}) {
  const menuMode = resolveMenuMode(defaultMenu);
  const isBarroShell = menuMode !== "original";
  const s = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const schoolState = useSyncExternalStore(controller.schools.subscribe, controller.schools.snapshot);
  const analytic = useSyncExternalStore(controller.analytic.subscribe, controller.analytic.snapshot);
  const derived = useSyncExternalStore(controller.analyticDerivation.subscribe, controller.analyticDerivation.snapshot);
  useSyncExternalStore(controller.chat.subscribe, controller.chat.snapshot);
  useSyncExternalStore(controller.agentChat.subscribe, controller.agentChat.snapshot);
  const [schoolMenuOpen, setSchoolMenuOpen] = useState(false);
  const [schoolModal, setSchoolModal] = useState<"school" | null>(null);
  const [onboardingActive, setOnboardingActive] = useState(false);
  const schoolMenuRef = useRef<HTMLDivElement>(null);
  const [chatExit, setChatExit] = useState(false);
  const [derivedExit, setDerivedExit] = useState(false);
  const [analyticExit, setAnalyticExit] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportCapture, setSupportCapture] = useState<{
    screenshot: CapturedScreenshot | null;
    bundle: DebugBundle;
    viewName: string;
  } | null>(null);
  useEffect(() => {
    installDebugTelemetry();
  }, []);
  useEffect(() => {
    recordBreadcrumb("view", s.view, {
      school: schoolState.activeSchoolId,
      subject: schoolState.activeSubjectId,
      agentMode: schoolState.activeAgentMode,
    });
  }, [s.view, schoolState.activeSchoolId, schoolState.activeSubjectId, schoolState.activeAgentMode]);
  const analyticExitGeneration = useRef(0);
  const dismissAnalyticExit = () => {
    analyticExitGeneration.current++;
    setAnalyticExit(false);
  };
  const [expanded, setExpanded] = useState(
    () =>
      typeof window !== "undefined" &&
      Boolean(onLogout) &&
      window.innerWidth > 800,
  );
  const activeSchool = controller.schools.getActiveSchool();
  useEffect(() => {
    if (!schoolMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!schoolMenuRef.current?.contains(event.target as Node)) {
        setSchoolMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [schoolMenuOpen]);
  const [overlay, setOverlay] = useState<
    "context" | "attachment" | "tools" | null
  >(null);
  const [category, setCategory] = useState("Planear");
  const [lunaRequest, setLunaRequest] = useState<string | null>(null);
  const [groupRepoManager] = useState(
    () =>
      new GroupRepoManager(
        IS_DEMO,
        IS_DEMO
          ? () => import("./grupo/demo").then(({ createDemoGroupRepository }) => createDemoGroupRepository())
          : undefined,
      ),
  );
  const managedRepo = useSyncExternalStore(
    groupRepoManager.subscribe,
    groupRepoManager.snapshot,
  );
  const groupNotices = useSyncExternalStore(groupOutbox.subscribe, groupOutbox.notices);
  // Al cambiar de grupo hay un render con el repositorio anterior: entregarlo guardaría lo de un grupo en otro.
  const groupRepo =
    IS_DEMO || managedRepo?.snapshot().group.id === schoolState.activeSchoolId ? managedRepo : null;
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  const [viewSlot, setViewSlot] = useState<HTMLElement | null>(null);
  const groupMemory = useRef<Map<string, unknown>>(new Map());
  useEffect(() => {
    groupRepoManager.sync(controller.api, schoolState.activeSchoolId);
  }, [groupRepoManager, controller.api, schoolState.activeSchoolId]);
  useEffect(() => () => groupRepoManager.dispose(), [groupRepoManager]);
  // Sin red, cambiar de grupo perdería lo que falta por enviar: se avisa antes (#221).
  const [blockedSwitch, setBlockedSwitch] = useState<{ reason: UnsavedReason; proceed: () => void; leaving?: boolean } | null>(null);
  useEffect(() => {
    controller.schools.setSwitchGuard((proceed, isCurrent) =>
      groupRepoManager.settleBeforeSwitch((reason) => {
        if (reason) setBlockedSwitch({ reason, proceed: () => { groupRepoManager.abandonPending(); proceed(); } });
        else proceed();
      }, isCurrent),
    );
    return () => controller.schools.setSwitchGuard(null);
  }, [controller, groupRepoManager]);
  const [showEditor, setShowEditor] = useState(!!s.editor);
  const [logoutGuard] = useState(() => new EditorExitGuard(controller,
    () => onLogout ? onLogout() : controller.closeSession()));
  const logoutExit = useSyncExternalStore(logoutGuard.subscribe, logoutGuard.snapshot);
  useEffect(() => () => logoutGuard.dispose(), [logoutGuard]);
  const input = useRef<HTMLTextAreaElement>(null);
  const toolsTrigger = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ value: NavigationPosition | null; reveal?: boolean } | null>(null);
  const panelReturn = useRef<NavigationPosition["panelReturn"]>(undefined);
  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    const navigation = new AcentaNavigation(controller, window.history, () => ({
      x: window.scrollX, y: window.scrollY,
      panelY: document.querySelector(".workspace-panel-body")?.scrollTop,
      panelReturn: panelReturn.current,
      focus: (document.activeElement as HTMLElement | null)?.dataset.navigationFocus ?? null,
    }), (value) => {
      panelReturn.current = value?.panelReturn;
      logoutGuard.cancel();
      dismissAnalyticExit();
      setDerivedExit(false);
      setChatExit(false);
      setOverlay(null);
      setShowEditor(false);
      setPosition({ value });
    });
    const pop = (event: PopStateEvent) => navigation.restore(event.state);
    window.addEventListener("popstate", pop);
    return () => {
      window.removeEventListener("popstate", pop);
      window.history.scrollRestoration = previous;
      navigation.dispose();
    };
  }, [controller]);
  useLayoutEffect(() => {
    if (!position) return;
    const activeAtSchedule = document.activeElement;
    const frame = requestAnimationFrame(() => {
      const saved = position.value;
      const focus = saved?.focus ? Array.from(document.querySelectorAll<HTMLElement>("[data-navigation-focus]"))
        .find((node) => node.dataset.navigationFocus === saved.focus) : null;
      const panel = document.querySelector(".workspace-panel-body");
      if (panel && saved?.panelY !== undefined) panel.scrollTop = saved.panelY;
      const userMovedFocus =
        document.activeElement !== null &&
        document.activeElement !== document.body &&
        document.activeElement !== activeAtSchedule;
      if (!userMovedFocus) {
        (focus ?? document.querySelector<HTMLElement>("main"))?.focus({ preventScroll: true });
      }
      // Al volver a la conversación se ve lo último que se dijo, no el primer mensaje.
      const lastTurn = saved ? null : document.querySelector<HTMLElement>(".chat-turns > li:last-child");
      if (lastTurn?.offsetParent) lastTurn.scrollIntoView({ block: "nearest" });
      else window.scrollTo(saved?.x ?? 0, saved?.y ?? 0);
      if (position.reveal && !userMovedFocus) focus?.scrollIntoView({block: "nearest"});
    });
    return () => cancelAnimationFrame(frame);
  }, [position]);

  useEffect(() => {
    void controller.init();
  }, [controller]);
  useEffect(() => {
    const node = input.current;
    if (node) {
      node.style.height = "40px";
      node.style.height = `${Math.min(160, Math.max(40, node.scrollHeight))}px`;
    }
  }, [s.prompt, s.view]);
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      const state = controller.snapshot();
      if (
        state.pending ||
        controller.chat.hasUnsavedChanges() ||
        controller.agentChat.hasUnsavedChanges() ||
        controller.analytic.hasUnsavedChanges() ||
        controller.analyticDerivation.hasUnsavedChanges() ||
        state.sourcePending ||
        (state.editor &&
          (state.editor.pending ||
            (state.editor.text !== state.editor.baseline &&
              !state.editor.draftSaved)))
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [controller]);
  if (s.closed) return <AccessView />;
  const panelView = isPanelView(s.view) ? s.view : null;
  const askLuna = (message: string) => {
    setLunaRequest(message);
    controller.navigate("home");
  };
  const conversational = s.view === "home" || s.view === "chat" || s.view === "projects" || !!panelView;
  const groupView =
    s.view === "bitacora" ||
    s.view === "alumnos" ||
    s.view === "evaluar" ||
    s.view === "entrega" ||
    s.view === "ciclo"
      ? s.view
      : null;
  const isGroupView = groupView !== null;
  const showOnboarding = shouldShowBarroOnboarding({
    isDemo: IS_DEMO,
    onboardingActive,
    syncStatus: schoolState.syncStatus,
    schoolsCount: schoolState.schools.length,
    hasGroupRepo: Boolean(groupRepo),
  });
  const showSchoolsLoadError = shouldShowSchoolsLoadError({
    isDemo: IS_DEMO,
    onboardingActive,
    syncStatus: schoolState.syncStatus,
    schoolsCount: schoolState.schools.length,
    hasGroupRepo: Boolean(groupRepo),
  });
  const isOnboardingHostView = s.view === "home" || s.view === "escuela" || isGroupView;
  const hasChatActivity =
    controller.chat.isArchive() ||
    (controller.chat.current().document?.turns.length ?? 0) > 0;
  const onboardingVisibleHere =
    showOnboarding &&
    isOnboardingHostView &&
    (onboardingActive || s.view !== "home" || !hasChatActivity);
  const hideChatForOnboardingOrError =
    s.view === "home" && (onboardingActive || showSchoolsLoadError);
  const onboardingWithComposer =
    s.view === "home" && onboardingVisibleHere && !onboardingActive;
  const captureForSupport = async () => {
    const activeSchool = controller.schools.getActiveSchool();
    const activeSubject = controller.schools.getActiveSubject();
    const currentView = controller.snapshot().view;
    const [screenshot, bundle] = await Promise.all([
      captureViewportScreenshot(),
      Promise.resolve(
        collectDebugBundle({
          view: currentView,
          schoolId: activeSchool?.id ?? null,
          schoolName: activeSchool?.shortName ?? null,
          grade: activeSchool?.grade ?? null,
          subjectId: activeSubject?.id ?? null,
          subjectName: activeSubject?.name ?? null,
          agentMode: controller.schools.snapshot().activeAgentMode,
          agentChatAvailable: controller.agentChat.snapshot().availability === "available",
          agentChatModel: controller.agentChat.snapshot().model,
          workspaceError: controller.snapshot().error,
          recoveryWarning: controller.snapshot().recoveryWarning,
        }),
      ),
    ]);
    return { screenshot, bundle, viewName: currentView };
  };
  const openPanel = (view: PanelView) => {
    const origin = {x: window.scrollX, y: window.scrollY,
      focus: (document.activeElement as HTMLElement | null)?.dataset.navigationFocus ?? (view === "chat-context" ? "shortcut-context" : `panel-${view}`)};
    // Capture the old entry before replacing its return target with this action.
    controller.navigate(view);
    panelReturn.current = origin;
    setPosition({value: {x: window.scrollX, y: window.scrollY, focus: "workspace-panel-title", panelY: 0}, reveal: true});
  };
  const openSupport = () => {
    void (async () => {
      const captured = await captureForSupport();
      setSupportCapture(captured);
      setSupportOpen(true);
    })();
  };
  const closePanel = () => {
    if (!panelView) return;
    const target = panelReturn.current ?? {x: 0, y: 0, focus: panelView === "chat-context" ? "shortcut-context" : `panel-${panelView}`};
    controller.navigate("home");
    setPosition({value: target, reveal: true});
  };
  const openEditor = (key?: string) => {
    controller.openEditor(s.result, key);
    if (controller.snapshot().editor) setShowEditor(true);
  };
  const actionExample = () => {
    controller.navigate("example");
    controller.useExample();
    setOverlay(null);
    input.current?.focus();
  };
  const dismissAttachment = () => {
    controller.cancelAttachment();
    setOverlay(null);
  };
  const continueLogout = () => {
    setDerivedExit(false);
    if (controller.analytic.hasUnsavedChanges()) {
      analyticExitGeneration.current++;
      setAnalyticExit(true);
    } else logoutGuard.request();
  };
  const requestLogout = () => {
    setChatExit(false);
    if (controller.analyticDerivation.hasUnsavedChanges()) setDerivedExit(true);
    else continueLogout();
  };
  const saveAnalyticBeforeExit = async (recover = false) => {
    const generation = analyticExitGeneration.current;
    const saved = await (recover ? controller.analytic.recover() : controller.analytic.save());
    if (saved && generation === analyticExitGeneration.current) {
      dismissAnalyticExit();
      logoutGuard.request();
    }
  };
  const handleLogoutClick = () => {
    // Al salir se borra lo que falte por enviar del grupo: se avisa antes, como al cambiar de grupo.
    const settled = groupRepoManager.settleBeforeLeaving((reason) => {
      if (reason) setBlockedSwitch({ reason, proceed: leaveAccount, leaving: true });
      else leaveAccount();
    });
    if (settled) leaveAccount();
  };
  const leaveAccount = () => {
    if (controller.chat.hasUnsavedChanges() || controller.agentChat.hasUnsavedChanges()) setChatExit(true);
    else requestLogout();
  };
  return (
    <div className={`workspace ${isBarroShell ? `barro-shell` : expanded ? "expanded" : ""} ${conversational ? "conversational-workspace" : ""}`}
      onKeyDown={event => {
        // Con el menú Barro el panel es una pestaña: Chat decide cuál cierra Esc.
        if (isBarroShell || event.key !== "Escape" || event.defaultPrevented || !panelView || document.querySelector("dialog[open]")) return;
        event.preventDefault(); event.stopPropagation(); closePanel();
      }}>
      {isBarroShell ? (
        <BarroTopBar
          view={s.view}
          panelOpen={!!panelView}
          activeSchool={activeSchool}
          schools={schoolState.schools}
          hasScheduledPrint={schoolState.hasScheduledPrint}
          teacherEmail={controller.api.session.email}
          isDemo={IS_DEMO}
          onNavigate={(target) => controller.navigate(target)}
          onAddSchool={() => setSchoolModal("school")}
          onOpenSupport={openSupport}
          onRequestLogout={handleLogoutClick}
          slotRef={setTopbarSlot}
        />
      ) : (
      <aside className="sidebar" aria-label="Navegación principal">
        <div className="sidebar-top">
          <button
            type="button"
            className="sidebar-brand-btn"
            aria-label="Acenta · Inicio"
            title="Acenta · Inicio"
            onClick={() => controller.navigate("home")}
          >
            {expanded ? <Logo /> : <LogoMark />}
          </button>
          <button
            type="button"
            className={expanded ? "sidebar-collapse-btn" : "sidebar-expand-btn"}
            aria-label={expanded ? "Contraer menú" : "Expandir menú"}
            aria-expanded={expanded}
            title={expanded ? "Contraer menú" : "Expandir menú"}
            onClick={() => {
              setSchoolMenuOpen(false);
              setExpanded((v) => !v);
            }}
          >
            <UiIcon name={expanded ? "chevron-left" : "chevron-right"} size={16} />
          </button>
        </div>
        {expanded && (
          <>
            <div className="school-switcher-wrap" ref={schoolMenuRef}>
              <button
                type="button"
                className={`school-switcher-btn${schoolMenuOpen ? " open" : ""}`}
                aria-haspopup="listbox"
                aria-expanded={schoolMenuOpen}
                aria-label={`Cambiar escuela activa: ${activeSchool.shortName} · ${activeSchool.grade}`}
                onClick={() => setSchoolMenuOpen((v) => !v)}
              >
                <span
                  className="school-dot"
                  style={{ background: activeSchool.color }}
                  aria-hidden="true"
                />
                <span className="school-switcher-label">
                  {activeSchool.shortName} · {activeSchool.grade}
                </span>
                <UiIcon name="chevron-down" size={14} className="school-switcher-caret" />
              </button>
              {schoolMenuOpen && (
                <div className="school-menu" role="listbox" aria-label="Escuelas">
                  {schoolState.schools.map((sc) => {
                    const isCurrent = sc.id === activeSchool.id;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        role="option"
                        aria-selected={isCurrent}
                        className={`school-menu-item${isCurrent ? " active" : ""}`}
                        onClick={() => {
                          const switched = controller.schools.switchSchool(sc.id);
                          setSchoolMenuOpen(false);
                          if (switched && s.view !== "home" && s.view !== "chat") {
                            controller.navigate("home");
                          }
                        }}
                      >
                        <span
                          className="school-dot"
                          style={{ background: sc.color }}
                          aria-hidden="true"
                        />
                        <span className="school-menu-meta">
                          <span className="school-menu-name">{sc.shortName}</span>
                          <span className="school-menu-sub">
                            {sc.grade} · {sc.shift}
                          </span>
                        </span>
                        {isCurrent && (
                          <UiIcon name="check" size={14} className="school-menu-check" />
                        )}
                      </button>
                    );
                  })}
                  <div className="school-menu-divider" role="separator" />
                  <button
                    type="button"
                    className="school-menu-action"
                    onClick={() => {
                      setSchoolMenuOpen(false);
                      setSchoolModal("school");
                    }}
                  >
                    <UiIcon name="plus" size={14} />
                    <span>Agregar escuela</span>
                  </button>
                </div>
              )}
            </div>
          </>
        )}
        <div className="rail-divider" role="separator" />
        <div className="sidebar-nav-group">
          <button
            type="button"
            className={`sidebar-nav-item${s.view === "home" || s.view === "chat" || s.view === "projects" ? " selected" : ""}`}
            aria-label="Inicio"
            title={expanded ? undefined : "Inicio"}
            onClick={() => controller.navigate("home")}
          >
            <UiIcon name="home" size={17} />
            {expanded && <span>Inicio</span>}
          </button>
          <button
            type="button"
            aria-label="Anexos"
            title={expanded ? undefined : "Anexos"}
            className={`sidebar-nav-item${s.view === "annexes" ? " selected" : ""}`}
            onClick={() => controller.navigate("annexes")}
          >
            <UiIcon name="worksheet" size={17} />
            {expanded && <span>Anexos</span>}
          </button>
          <button
            type="button"
            aria-label="Documentos"
            title={expanded ? undefined : "Documentos"}
            className={`sidebar-nav-item${s.view === "documents" ? " selected" : ""}`}
            onClick={() => controller.navigate("documents")}
          >
            <UiIcon name="document" size={17} />
            {expanded && <span>Documentos</span>}
          </button>
          <button
            type="button"
            aria-label="Impresora"
            title={expanded ? undefined : "Impresora"}
            className={`sidebar-nav-item${s.view === "printer" ? " selected" : ""}`}
            onClick={() => controller.navigate("printer")}
          >
            <UiIcon name="printer" size={17} />
            {expanded && <span>Impresora</span>}
            {schoolState.hasScheduledPrint && (
              <span
                className="nav-printer-dot"
                title="Impresión programada"
                aria-hidden="true"
              />
            )}
          </button>
        </div>
        <div className="rail-divider" role="separator" />
        <div className="sidebar-nav-group is-secondary">
          <button
            type="button"
            className={`sidebar-nav-item${s.view === "resources" || panelView === "resources" ? " selected" : ""}`}
            aria-label="Mis recursos"
            title={expanded ? undefined : "Mis recursos"}
            aria-controls="workspace-panel"
            aria-expanded={panelView === "resources"}
            data-navigation-focus="panel-resources"
            onClick={() => openPanel("resources")}
          >
            <UiIcon name="folder" size={17} />
            {expanded && <span>Mis recursos</span>}
          </button>
          <button
            type="button"
            aria-label="Herramientas"
            title={expanded ? undefined : "Herramientas"}
            className={`sidebar-nav-item${panelView === "tools" ? " selected" : ""}`}
            aria-controls="workspace-panel"
            aria-expanded={panelView === "tools"}
            data-navigation-focus="panel-tools"
            onClick={() => openPanel("tools")}
          >
            <UiIcon name="document" size={17} />
            {expanded && <span>Herramientas</span>}
          </button>
          <button
            type="button"
            aria-label="Soporte"
            title={expanded ? undefined : "Soporte"}
            className={`sidebar-nav-item${supportOpen || panelView === "support" ? " selected" : ""}`}
            aria-haspopup="dialog"
            aria-expanded={supportOpen || panelView === "support"}
            data-navigation-focus="panel-support"
            onClick={openSupport}
          >
            <UiIcon name="chat" size={17} />
            {expanded && <span>Soporte</span>}
          </button>
          <button
            type="button"
            aria-label="Plan y uso"
            title={expanded ? undefined : "Plan y uso"}
            className={`sidebar-nav-item${s.view === "billing" ? " selected" : ""}`}
            onClick={() => controller.navigate("billing")}
          >
            <UiIcon name="clock" size={17} />
            {expanded && <span>Plan y uso</span>}
          </button>
          <button
            type="button"
            aria-label="Mi cuenta"
            title={expanded ? undefined : "Mi cuenta"}
            className={`sidebar-nav-item${s.view === "account" ? " selected" : ""}`}
            onClick={() => controller.navigate("account")}
          >
            <UiIcon name="users" size={17} />
            {expanded && <span>Mi cuenta</span>}
          </button>
        </div>
        <div className="rail-flex" />
        <div className="rail-divider" role="separator" />
        <button
          type="button"
          className="sidebar-nav-item sidebar-logout-btn"
          aria-label="Cerrar sesión"
          title={expanded ? undefined : "Cerrar sesión"}
          onClick={handleLogoutClick}
        >
          <UiIcon name="logout" size={17} />
          {expanded && <span>Cerrar sesión</span>}
        </button>
      </aside>
      )}
      <main
        tabIndex={-1}
        className={
          conversational
            ? "conversation-main"
            : s.view === "annexes" || s.view === "documents" || s.view === "printer" || s.view === "billing" || s.view === "account" || s.view === "escuela" || s.view === "bitacora" || s.view === "alumnos" || s.view === "evaluar" || s.view === "entrega" || s.view === "ciclo"
              ? "studio-main"
              : s.view === "example"
                ? "home-main"
                : "content-main"
        }
      >
        {IS_DEMO && (
          <div className="barro-demo-banner" role="note" aria-label="Modo demostración">
            Datos de ejemplo · no se guardan
          </div>
        )}
        {isBarroShell && !conversational && s.view !== "escuela" && (
          <BarroViewBar view={s.view} onNavigate={(target) => controller.navigate(target)} slotRef={setViewSlot} />
        )}
        {!isBarroShell && !conversational && s.view !== "planning" && s.view !== "analytic" && s.view !== "annexes" && s.view !== "documents" && s.view !== "printer" && s.view !== "billing" && s.view !== "account" && <AccountLinks />}
        {(isBarroShell ? s.view !== "example" : conversational) && (
          <div
            className={
              isBarroShell
                ? `barro-chat-host${onboardingWithComposer ? " is-onboarding-footer" : ""}`
                : undefined
            }
            hidden={!conversational || hideChatForOnboardingOrError}
          >
            <Chat
              controller={controller}
              panelView={panelView}
              onPanelClose={closePanel}
              visible={conversational && !hideChatForOnboardingOrError}
              projectsOpen={s.view === "projects"}
              request={lunaRequest}
              onRequestTaken={() => setLunaRequest(null)}
              groupRepo={groupRepo ?? undefined}
              groupMemory={groupMemory.current}
              onboardingVisible={onboardingWithComposer}
              topbarSlot={isBarroShell && conversational && !hideChatForOnboardingOrError ? topbarSlot : null}
              onAddSchool={isBarroShell ? () => setSchoolModal("school") : undefined}
              onContext={() => openPanel("chat-context")}
              onPlan={() => { setCategory("Planear"); openPanel("tools"); }}
              panel={panelView && <WorkspacePanel view={panelView} onClose={closePanel}>
                {panelView === "resources" ? <ResourceLibrary controller={controller} onEditor={() => setShowEditor(true)} /> :
                  panelView === "chat-context" ? <ChatContextEditor controller={controller} /> :
                  panelView === "support" ? (
                    <SupportPanel
                      api={controller.api}
                      viewName={supportCapture?.viewName ?? s.view}
                      initialScreenshot={supportCapture?.screenshot ?? null}
                      initialDebugBundle={
                        supportCapture?.bundle ?? collectDebugBundle({ view: s.view })
                      }
                      onClose={closePanel}
                    />
                  ) : <>
                    <PendingPlanning controller={controller} />
                    <ToolsCatalog
                      category={category}
                      onCategory={setCategory}
                      onPlanning={() => controller.navigate("planning")}
                      onAskLuna={askLuna}
                    />
                    <button className="text-action" onClick={actionExample}>Ajustar planeación · ejemplo</button>
                  </>}
              </WorkspacePanel>} />
          </div>
        )}
        {!conversational && isBarroShell && (s.view === "documents" || s.view === "annexes" || s.view === "planning" || s.view === "analytic") && (
          <div className="dc-switch dc-scope">
            <Capsule
              label="Secciones de documentos"
              value={s.view === "documents" ? "documents" : s.view === "annexes" ? "annexes" : "planning"}
              options={[
                { id: "documents", label: "Documentos" },
                { id: "planning", label: "Planeación" },
                { id: "annexes", label: "Anexos" },
              ]}
              onChange={(v) => controller.navigate(v)}
            />
            <button type="button" className="dc-quiet" onClick={() => openPanel("tools")}>Herramientas</button>
            <button type="button" className="dc-quiet" onClick={() => openPanel("resources")}>Mis recursos</button>
          </div>
        )}
        {showOnboarding && (onboardingVisibleHere || onboardingActive) && (
          <div
            className="barro-view-host barro-onboarding-host"
            hidden={!onboardingVisibleHere}
          >
            {onboardingVisibleHere && (
              <h1 className="chat-greeting-title">
                Prepara tu grupo en un minuto.
              </h1>
            )}
            <BarroOnboardingWizard
              visible={onboardingVisibleHere}
              compact={s.view === "home"}
              api={controller.api}
              schools={controller.schools}
              onStepStarted={() => setOnboardingActive(true)}
              onOpenSchools={() => setSchoolModal("school")}
              onComplete={() => {
                setOnboardingActive(false);
                groupRepoManager.reload();
              }}
            />
          </div>
        )}
        {showSchoolsLoadError && isOnboardingHostView && (
          <div className="barro-view-host">
            <section className="barro-section-card" role="alert">
              <h1>No pudimos cargar tus escuelas</h1>
              <p>
                Ocurrió un problema al consultar tu cuenta. Reintenta para cargar tus grupos antes de crear uno nuevo.
              </p>
              <div className="barro-section-actions">
                <button
                  type="button"
                  className="ob-btn is-primary"
                  onClick={() => void controller.schools.load()}
                >
                  Reintentar
                </button>
              </div>
            </section>
          </div>
        )}
        {s.view === "escuela" && (showOnboarding || showSchoolsLoadError) && (
          <SchoolWithoutGroup controller={controller} onNavigate={(target) => controller.navigate(target)} />
        )}
        {conversational ? null : groupView || s.view === "escuela" ? (
          showOnboarding || showSchoolsLoadError ? null : managedRepo && !groupView ? (
            // Sólo lee: recibe el repositorio sin filtrar para no desmontarse ni perder el foco del selector.
            <SchoolView
              controller={controller}
              repo={managedRepo}
              onNavigate={(target) => controller.navigate(target)}
              onAddSchool={() => setSchoolModal("school")}
            />
          ) : groupRepo && groupView ? (
            <GroupWorkspaceView
              view={groupView}
              repo={groupRepo}
              memory={groupMemory.current}
              navigate={(v) => controller.navigate(v)}
              topbarSlot={isBarroShell ? viewSlot : undefined}
            />
          ) : IS_DEMO ? (
            <div className="barro-view-host">
              <section className="barro-section-card">
                <h1>Escuela</h1>
                <p role="status">Cargando datos de ejemplo…</p>
              </section>
            </div>
          ) : (
            <div className="barro-view-host">
              <section className="barro-section-card">
                <h1>Escuela</h1>
                <p role="status">Cargando tu grupo…</p>
              </section>
            </div>
          )
        ) : s.view === "annexes" ? <AnnexesView controller={controller} onAskLuna={askLuna} /> : s.view === "documents" ? <DocumentsView controller={controller} onAskLuna={askLuna} topbarSlot={isBarroShell ? viewSlot : undefined} /> : s.view === "printer" ? <PrintSettingsView controller={controller} /> : s.view === "billing" ? <BillingView api={controller.api} onOpenSupport={openSupport} /> : s.view === "account" ? <AccountView api={controller.api} onOpenSupport={openSupport} onOpenBilling={() => controller.navigate("billing")} /> : s.view === "conversations" ? <Conversations controller={controller} /> : s.view === "analytic" ? <AnalyticForm controller={controller} topbarSlot={isBarroShell ? viewSlot : undefined} /> : s.view === "planning" ? (derived.origin ? <AnalyticDerivedForm controller={controller} topbarSlot={isBarroShell ? viewSlot : undefined} /> : <GuidedForm controller={controller} onAskLuna={askLuna} topbarSlot={isBarroShell ? viewSlot : undefined} />) : s.view === "example" ? (
          <section className="home-panel">
            <header className="home-heading">
              <Logo />
              <p>¡Hola!</p>
              <h1>¿Qué trabajamos hoy?</h1>
            </header>
            <div className="composer-stack">
              <form
                className="composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  void controller.submit();
                }}
              >
                <label className="sr-only" htmlFor="request">
                  Petición para tu clase
                </label>
                <textarea
                  ref={input}
                  id="request"
                  value={s.prompt}
                  placeholder="Cuéntame qué necesitas para tu clase…"
                  onChange={(e) => controller.setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      (e.ctrlKey || e.metaKey) &&
                      e.key === "Enter" &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      void controller.submit();
                    }
                  }}
                />
                <div className="composer-controls">
                  <button type="button" onClick={() => setOverlay("context")}>
                    {waterContext.subject} ⌄
                  </button>
                  <button type="button" onClick={() => setOverlay("context")}>
                    {waterContext.level} · {waterContext.group} ⌄
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverlay("attachment")}
                  >
                    {s.source ? "Referencia adjunta" : "Adjuntar referencia"}
                  </button>
                  <button
                    className="mic"
                    type="button"
                    disabled
                    aria-label="Micrófono no disponible"
                  >
                    <Icon name="microphone" small />
                  </button>
                  <button
                    className="send primary"
                    aria-label="Enviar petición"
                    type="submit"
                    disabled={
                      !s.prompt.trim() || !s.source || s.submit === "sending"
                    }
                  >
                    <Icon name="send" />
                  </button>
                </div>
                {s.source && (
                  <div className="attachment-line">
                    <span>
                      {s.sourceName} · Versión {s.source.number} ·{" "}
                      {s.source.size} bytes
                    </span>
                    <button
                      type="button"
                      onClick={() => void controller.openOriginal(s.source!)}
                    >
                      Abrir original
                    </button>
                    <button
                      type="button"
                      onClick={() => controller.removeSource()}
                    >
                      Quitar
                    </button>
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => setOverlay("attachment")}
                    >
                      Reemplazar
                    </button>
                  </div>
                )}
              </form>
              <div className="tool-tray">
                <button onClick={() => controller.navigate("planning")}>
                  <Icon name="document" small />
                  Crear planeación
                </button>
                <button onClick={actionExample}>Ajustar planeación</button>
                <button onClick={() => setOverlay("attachment")}>
                  <Icon name="search-small" small />
                  Revisar recurso
                </button>
                <button onClick={() => controller.navigate("resources")}>
                  <Icon name="folder-small" small />
                  Mis recursos
                </button>
                <button
                  ref={toolsTrigger}
                  className="more"
                  aria-haspopup="dialog"
                  aria-expanded={overlay === "tools"}
                  onClick={() => setOverlay("tools")}
                >
                  Más herramientas ⌄
                </button>
              </div>
              {s.submit === "sending" && (
                <p role="status">Enviando petición al servidor…</p>
              )}
              {s.sourcePending && !s.attaching && (
                <div>
                  <p role="status">
                    Referencia sin confirmar. Tu selección anterior se conserva.
                  </p>
                  <button onClick={() => void controller.recoverAttachment()}>
                    Comprobar estado del adjunto
                  </button>
                </div>
              )}
              {s.pending && s.submit !== "sending" && (
                <button onClick={() => void controller.recoverCreate()}>
                  {s.pending.payload.contract_version === 3 ? "Consultar estado de generación" : "Comprobar estado del envío"}
                </button>
              )}
            </div>
            <p className="home-footnote">
              Ejemplo sintético · Ctrl/⌘ + Enter para enviar
            </p>
          </section>
        ) : s.view === "result" && s.result ? isGuided(s.result.result) ? (
          <section className="library"><h1>Mis recursos</h1><article className="library-card"><h2>{s.result.result.title}</h2><p>Planeación de clase · {s.result.result.provenance === "openai-guided-v1" ? "Generada con IA" : "Ejemplo de software"}</p><p>Revisión {s.result.receipt.revision} guardada</p></article></section>
        ) : (
          <ResultView
            document={s.result}
            onOpen={openEditor}
            onOriginal={() => { const reference = planningReference(s.result!); if (reference) void controller.openOriginal(reference); }}
          />
        ) : (
          <ResourceLibrary controller={controller} onEditor={() => setShowEditor(true)} />
        )}
        {(s.view === "home" || s.view === "chat") && <PendingPlanning controller={controller} />}
        {s.error && s.view !== "planning" && s.view !== "analytic" && (
          <p className="workspace-error" role="alert">
            {s.error}
          </p>
        )}
        {s.recoveryWarning && <p className="workspace-error" role="alert">{s.recoveryWarning}</p>}
        {[...groupNotices].filter(([id, notice]) => notice === "rejected" || id !== schoolState.activeSchoolId).map(([id, notice]) => {
          const group = schoolState.schools.find((school) => school.id === id);
          const name = group ? `${group.shortName} ${group.grade}` : "un grupo que ya no está en tu lista";
          return <p key={id} className="workspace-error" role="alert">
            {notice === "unsent"
              ? `Falta guardar lo último que marcaste en ${name}. Abre ese grupo para enviarlo.`
              : `Algo de lo último que marcaste en ${name} no se pudo guardar.${group ? " Revísalo y vuelve a marcarlo." : ""}`}{" "}
            {notice === "rejected" && <button type="button" className="quiet" onClick={() => groupOutbox.dismiss(id)}>Entendido</button>}
          </p>;
        })}
        {(s.recoveryAvailable || s.recoveryWarning) && <div>
          {s.recoveryAvailable && <button onClick={() => void controller.restoreRecovery()}>Reintentar recuperar edición</button>}
          <button onClick={() => controller.discardRecovery()}>Descartar respaldo de edición</button>
        </div>}
        {s.generationRecoveryWarning && <p className="workspace-error" role="alert">{s.generationRecoveryWarning}</p>}
        {s.backupError && (
          <p className="workspace-error" role="alert">
            No se pudo guardar el respaldo local. Mantén esta pestaña abierta y
            copia el texto pendiente.
          </p>
        )}
      </main>
      <AnalyticExplorer controller={controller} />
      {chatExit && <Dialog title="¿Salir con mensajes pendientes?" onClose={() => setChatExit(false)}>
        <ChatExitGuard controller={controller}
          onReview={() => { setChatExit(false); controller.navigate("home"); }}
          onExit={requestLogout} />
      </Dialog>}
      {derivedExit && <Dialog title="¿Salir con una clase pendiente?" onClose={() => setDerivedExit(false)} className="analytic-exit-dialog">
        <section className="exit-guard">
          <h2>¿Salir con una clase pendiente?</h2>
          <p>La preparación sólo permanece en esta pestaña. El apartado guardado se conserva.</p>
          {derived.error && <p role="alert">{derived.error}</p>}
          <div className="actions">
            <button autoFocus onClick={() => { setDerivedExit(false); controller.navigate("planning"); }}>Seguir preparando</button>
            {derived.pending ? <button disabled={derived.status === "sending"} onClick={() => void controller.submitDerived(true, false)}>Comprobar creación</button> :
              <button onClick={() => { if (controller.analyticDerivation.cancel()) continueLogout(); }}>{derived.status === "saved" ? "Continuar salida" : "Descartar preparación y salir"}</button>}
          </div>
          {derived.status === "saved" && <p role="status">Clase confirmada y conservada. Puedes continuar la salida.</p>}
        </section>
      </Dialog>}
      {analyticExit && <Dialog title="¿Salir con cambios en el apartado?" onClose={dismissAnalyticExit} className="analytic-exit-dialog">
        <section className="exit-guard">
          <h2>¿Salir con cambios en el apartado?</h2>
          <p>Guarda el apartado antes de cerrar sesión. Los cambios que no guardes se perderán al salir.</p>
          {analytic.error && <p role="alert">{analytic.error}</p>}
          <div className="actions">
            <button autoFocus onClick={() => { dismissAnalyticExit(); controller.navigate("analytic"); }}>Seguir editando</button>
            {analytic.pending ? <button disabled={analytic.status === "saving"} onClick={() => void saveAnalyticBeforeExit(true)}>Comprobar guardado</button> : <>
              <button className="primary" disabled={analytic.status === "conflict"} onClick={() => void saveAnalyticBeforeExit()}>Guardar apartado y salir</button>
              <button onClick={() => {
                if (controller.analytic.discardChanges()) { dismissAnalyticExit(); logoutGuard.request(); }
              }}>Descartar cambios y salir</button>
            </>}
          </div>
        </section>
      </Dialog>}
      {logoutExit.open && s.editor && (
        <Dialog title="¿Salir con cambios?" className="editor-dialog" onClose={() => logoutGuard.cancel()}>
          <ExitGuard controller={controller} guard={logoutGuard} logout onContinue={() => {
            logoutGuard.cancel();
            controller.resumeEditor();
            setShowEditor(true);
          }} />
        </Dialog>
      )}
      {s.original && (
        <Dialog
          title={knownSourceSample(s.original.reference.sha256) ? "Original de ejemplo" : "Recurso original"}
          className="original-dialog"
          onClose={() => controller.closeOriginal()}
        >
          <header>
            <h2>{knownSourceSample(s.original.reference.sha256) ? "Original de ejemplo" : "Recurso original"}</h2>
            <button onClick={() => controller.closeOriginal()}>Cerrar</button>
          </header>
          <div className="original-body">
            <p className="secondary">
              {knownSourceSample(s.original.reference.sha256) ? "Texto UTF-8 sintético · " : ""}Versión {s.original.reference.number}
            </p>
            <p className="original-metadata">
              Fuente: {s.original.reference.source_id}
            </p>
            {s.original.status === "loading" && (
              <p role="status">Leyendo original…</p>
            )}
            {s.original.status === "ready" && s.original.content && (
              <>
                <p role="status">
                  Original disponible · {s.original.content.size} bytes
                  verificados
                </p>
                <p className="original-metadata">
                  SHA-256: {s.original.content.sha256}
                </p>
                <pre tabIndex={0} aria-label="Contenido original">
                  {s.original.content.text}
                </pre>
              </>
            )}
            {s.original.status === "unavailable" && (
              <p role="status">Original no disponible.</p>
            )}
            {s.original.status === "error" && (
              <p role="alert">
                No se pudo leer el original. Tu trabajo sigue aquí.
              </p>
            )}
            {s.original.status === "viewer-error" && (
              <p role="alert">
                No se pudo verificar o mostrar el original. No mostramos
                contenido sin verificar.
              </p>
            )}
            {["unavailable", "error", "viewer-error"].includes(
              s.original.status,
            ) && (
              <button
                onClick={() =>
                  void controller.openOriginal(s.original!.reference)
                }
              >
                Reintentar lectura
              </button>
            )}
          </div>
        </Dialog>
      )}
      {overlay === "context" && (
        <Dialog
          title="Contexto de clase"
          className="menu-dialog context-menu"
          onClose={() => setOverlay(null)}
        >
          <p className="secondary">Contexto de clase</p>
          <button className="menu-option" onClick={() => setOverlay(null)}>
            <strong>
              {waterContext.level} · {waterContext.group}
            </strong>
            <span>{waterContext.subject} · Agua que cambia</span>
          </button>
          <button className="quiet" onClick={() => setOverlay(null)}>
            Cancelar
          </button>
        </Dialog>
      )}
      {overlay === "attachment" && (
        <Dialog
          title={s.source ? "Cambiar referencia" : "Adjuntar referencia"}
          className="menu-dialog attachment-menu"
          onClose={dismissAttachment}
        >
          <p className="secondary">
            {s.source ? "Cambiar referencia" : "Adjuntar referencia"}
          </p>
          {sourceSamples.map((sample) => (
            <button
              key={sample.id}
              className="menu-option"
              disabled={s.attaching || s.sourcePending}
              onClick={async () => {
                if (await controller.attach(sample.bytes)) setOverlay(null);
              }}
            >
              <strong>{sample.name}</strong>
              <span>
                Selección de ejemplo · texto UTF-8 ·{" "}
                {new TextEncoder().encode(sample.bytes).length} bytes
              </span>
            </button>
          ))}
          <p className="field-hint">
            Una revisión conserva la identidad del archivo. Otro archivo tiene
            su propia fuente. No se admiten documentos reales.
          </p>
          {s.attaching && <p role="status">Conservando referencia…</p>}
          {s.sourcePending && !s.attaching && (
            <div>
              <p role="status">
                Referencia sin confirmar. Comprueba el recibo antes de
                cambiarla.
              </p>
              <button
                onClick={async () => {
                  if (await controller.recoverAttachment()) setOverlay(null);
                }}
              >
                Comprobar estado del adjunto
              </button>
            </div>
          )}
          {s.error && <p role="alert">{s.error}</p>}
          <button className="quiet" onClick={dismissAttachment}>
            Cancelar
          </button>
        </Dialog>
      )}
      {overlay === "tools" && (
        <Dialog
          title="Herramientas"
          className="menu-dialog tools-menu"
          anchor={toolsTrigger}
          onClose={() => setOverlay(null)}
        >
          <header>
            <h2>Herramientas</h2>
            <button className="quiet" onClick={() => setOverlay(null)}>
              Cerrar
            </button>
          </header>
          <ToolsCatalog
            category={category}
            onCategory={setCategory}
            onPlanning={() => {
              setOverlay(null);
              controller.navigate("planning");
            }}
            onAskLuna={(message) => {
              setOverlay(null);
              askLuna(message);
            }}
          />
          <footer>
            <button className="quiet" onClick={actionExample}>
              Ajustar planeación ↗
            </button>
            <button className="quiet" onClick={() => setOverlay("attachment")}>
              Revisar recurso ↗
            </button>
          </footer>
        </Dialog>
      )}
      {s.view === "result" && s.result && isGuided(s.result.result) && !(showEditor && s.editor) && !s.original && (
        <GuidedReader document={s.result} onClose={() => controller.navigate("resources")}
          onEdit={() => openEditor()} onOriginal={() => { const reference = planningReference(s.result!); if (reference) void controller.openOriginal(reference); }} />
      )}
      {showEditor && s.view === "result" && s.editor && (
        <Editor
          controller={controller}
          onDismiss={() => setShowEditor(false)}
        />
      )}
      {schoolModal === "school" && (
        <SchoolsGroupsDialog
          store={controller.schools}
          schools={schoolState.schools}
          activeSchoolId={schoolState.activeSchoolId}
          onCreated={() => {
            setOnboardingActive(false);
            groupRepoManager.reload();
          }}
          onClose={() => setSchoolModal(null)}
        />
      )}
      {blockedSwitch && (
        <Dialog title={blockedSwitch.leaving ? "Hay algo sin guardar" : UNSAVED_NOTICES[blockedSwitch.reason].title} className="analytic-exit-dialog" onClose={() => setBlockedSwitch(null)}>
          <section className="exit-guard">
            <h2>{blockedSwitch.leaving ? "Hay algo sin guardar" : UNSAVED_NOTICES[blockedSwitch.reason].title}</h2>
            <p>
              {blockedSwitch.leaving
                ? "Lo último que marcaste en tu grupo aún no se guarda. Si sales ahora, se pierde."
                : `Lo último que marcaste en ${activeSchool.shortName} ${activeSchool.grade} aún no se guarda. ${UNSAVED_NOTICES[blockedSwitch.reason].next}`}
            </p>
            <div className="actions">
              <button autoFocus type="button" className="primary" onClick={() => setBlockedSwitch(null)}>
                {blockedSwitch.leaving ? "Quedarme" : "Quedarme en este grupo"}
              </button>
              <button
                type="button"
                onClick={() => {
                  blockedSwitch.proceed();
                  setBlockedSwitch(null);
                }}
              >
                {blockedSwitch.leaving ? "Salir sin guardar" : "Cambiar sin guardar"}
              </button>
            </div>
          </section>
        </Dialog>
      )}
      {supportOpen && (
        <Dialog
          title="Soporte"
          className="support-modal-dialog"
          onClose={() => setSupportOpen(false)}
        >
          <div className="support-modal-header">
            <h2>Soporte</h2>
            <button
              type="button"
              className="support-modal-close"
              aria-label="Cerrar soporte"
              onClick={() => setSupportOpen(false)}
            >
              ×
            </button>
          </div>
          <SupportPanel
            api={controller.api}
            viewName={supportCapture?.viewName ?? s.view}
            initialScreenshot={supportCapture?.screenshot ?? null}
            initialDebugBundle={
              supportCapture?.bundle ?? collectDebugBundle({ view: s.view })
            }
            onClose={() => setSupportOpen(false)}
          />
        </Dialog>
      )}
    </div>
  );
}
