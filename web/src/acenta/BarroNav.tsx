import { useEffect, useRef, useState } from "react";
import type { View } from "./controller";
import type { SchoolSpace } from "./school-context";
import { Capsule } from "./documents-ui";
import { Logo, LogoMark, UiIcon, type UiIconName } from "./ui";
import {
  APPEARANCE_LABELS,
  useAppearance,
  type AppearancePreference,
} from "./theme";
import "./barro-shell.css";

export type MenuMode = "barra" | "original";

export function resolveMenuMode(defaultMode: MenuMode = "barra"): MenuMode {
  if (typeof window === "undefined") return defaultMode;
  const param = new URLSearchParams(window.location.search).get("menu");
  return param === "original" ? "original" : defaultMode;
}

/** Vistas que se abren desde «Escuela»: conservan encendido ese destino y muestran cómo volver. */
const SCHOOL_DETAIL_VIEWS: ReadonlySet<View> = new Set<View>([
  "bitacora",
  "alumnos",
  "evaluar",
  "entrega",
  "documents",
  "planning",
  "analytic",
  "annexes",
  "result",
]);

export function isSchoolDetail(view: View): boolean {
  return SCHOOL_DETAIL_VIEWS.has(view);
}

/** Los dos únicos destinos fijos (spec 0020). Todo lo demás se abre desde ellos o desde la cuenta. */
export const BARRO_NAV_ENTRIES: readonly {
  id: "home" | "escuela";
  label: string;
  matches: (view: View, panelOpen: boolean) => boolean;
}[] = [
  {
    id: "home",
    label: "Inicio",
    matches: (view, panelOpen) => view === "home" || view === "chat" || view === "projects" || panelOpen,
  },
  {
    id: "escuela",
    label: "Escuela",
    matches: (view) => view === "escuela" || isSchoolDetail(view),
  },
];

export const BARRO_VIEW_TITLES: Record<View, string> = {
  home: "Luna",
  projects: "Luna",
  chat: "Luna",
  conversations: "Luna",
  example: "Luna",
  resources: "Luna",
  tools: "Luna",
  support: "Luna",
  "chat-context": "Luna",
  escuela: "Escuela",
  bitacora: "Bitácora",
  alumnos: "Alumnos",
  evaluar: "Evaluar",
  entrega: "Entrega del mes",
  documents: "Documentos",
  annexes: "Anexos",
  planning: "Nueva planeación de clase",
  analytic: "Programa analítico",
  result: "Documentos",
  ciclo: "Ciclo escolar",
  printer: "Impresora",
  account: "Cuenta y plan",
  billing: "Cuenta y plan",
};

export interface TeacherDisplay {
  name: string;
  initials: string;
  email?: string;
}

/**
 * Deriva nombre visible e iniciales reales a partir de la sesión autenticada.
 * Nunca usa placeholders ficticios en producción.
 */
export function resolveTeacherDisplay(options: {
  email?: string | null;
  displayName?: string | null;
  isDemo?: boolean;
}): TeacherDisplay {
  const cleanName = options.displayName?.trim() ?? "";
  const cleanEmail = options.email?.trim() ?? "";
  let name = cleanName;
  if (!name && cleanEmail) {
    const local = cleanEmail.split("@")[0] ?? "";
    const words = local
      .replace(/[._+-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .split(" ")
      .filter((part) => /\p{L}/u.test(part));
    if (words.length > 0) {
      name = words
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(" ");
    } else {
      name = cleanEmail;
    }
  }
  if (!name) {
    name = options.isDemo ? "Docente demo" : "Mi cuenta";
  }
  const parts = name
    .split(/\s+/)
    .map((p) => p.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
  let initials = "";
  if (parts.length >= 2) {
    initials = `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  } else if (parts.length === 1) {
    initials = parts[0].slice(0, 2).toUpperCase();
  }
  if (!initials) initials = options.isDemo ? "DD" : "MC";
  return {
    name,
    initials,
    ...(cleanEmail ? { email: cleanEmail } : {}),
  };
}

export function BarroTopBar({
  view,
  panelOpen,
  activeSchool,
  schools,
  hasScheduledPrint,
  teacherName,
  teacherEmail,
  isDemo = false,
  onNavigate,
  onAddSchool,
  onOpenSupport,
  onRequestLogout,
  slotRef,
}: {
  view: View;
  panelOpen: boolean;
  activeSchool: SchoolSpace;
  schools: readonly SchoolSpace[];
  hasScheduledPrint: boolean;
  teacherName?: string;
  teacherEmail?: string | null;
  isDemo?: boolean;
  onNavigate: (view: View) => void;
  onAddSchool: () => void;
  onOpenSupport: () => void;
  onRequestLogout: () => void;
  /** El menú «···» del chat se proyecta en este hueco, junto a la cuenta. */
  slotRef?: (node: HTMLDivElement | null) => void;
}) {
  const hasGroup = schools.length > 0;
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountWrapRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const { preference, setPreference } = useAppearance();

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!accountWrapRef.current?.contains(event.target as Node)) setAccountMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setAccountMenuOpen(false);
      accountTriggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [accountMenuOpen]);

  const navigateAndClose = (target: View) => {
    setAccountMenuOpen(false);
    onNavigate(target);
  };

  const teacher = resolveTeacherDisplay({
    displayName: teacherName,
    email: teacherEmail,
    isDemo,
  });

  const appearanceOptions: Array<{
    id: AppearancePreference;
    label: string;
    icon: UiIconName;
  }> = [
    { id: "dark", label: "Oscuro", icon: "moon" },
    { id: "light", label: "Claro", icon: "sun" },
    { id: "system", label: "Sistema", icon: "monitor" },
  ];

  return (
    <header className="barro-topbar">
      <button
        type="button"
        className="barro-brand-btn"
        aria-label="Acenta · Inicio"
        title="Acenta · Inicio"
        onClick={() => navigateAndClose("home")}
      >
        <Logo />
        <LogoMark />
      </button>

      <nav className="barro-nav" aria-label="Secciones">
        {BARRO_NAV_ENTRIES.map((entry) => {
          const selected = entry.matches(view, panelOpen);
          return (
            <button
              key={entry.id}
              type="button"
              className={`barro-nav-item${selected ? " selected" : ""}`}
              aria-current={selected ? "page" : undefined}
              onClick={() => navigateAndClose(entry.id)}
            >
              {entry.label}
            </button>
          );
        })}
      </nav>

      <div className="barro-topbar-right">
      <div className="barro-topbar-slot" ref={slotRef} />
      <div className="barro-account-wrap" ref={accountWrapRef}>
        <button
          ref={accountTriggerRef}
          type="button"
          className={`barro-account-trigger${accountMenuOpen ? " open" : ""}`}
          aria-label="Menú de cuenta"
          aria-haspopup="menu"
          aria-expanded={accountMenuOpen}
          data-navigation-focus="account-menu-trigger"
          title={teacher.name}
          onClick={() => setAccountMenuOpen((v) => !v)}
        >
          <span className="barro-account-avatar" aria-hidden="true">
            {teacher.initials}
          </span>
        </button>

        {accountMenuOpen && (
          <div
            className="barro-account-menu"
            role="menu"
            aria-label="Menú de cuenta"
          >
            <div className="barro-account-menu-head">
              <span className="barro-account-avatar" aria-hidden="true">
                {teacher.initials}
              </span>
              <div>
                <strong>{teacher.name}</strong>
                {hasGroup ? (
                  <small>
                    {activeSchool.shortName} · {activeSchool.grade}
                  </small>
                ) : teacher.email && teacher.email !== teacher.name ? (
                  <small>{teacher.email}</small>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              role="menuitem"
              className="barro-menu-btn"
              onClick={() => {
                setAccountMenuOpen(false);
                onAddSchool();
              }}
            >
              <UiIcon name="building" size={16} />
              <span>Escuelas y grupos</span>
              <span className="barro-menu-btn-right">{schools.length}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="barro-menu-btn"
              onClick={() => navigateAndClose("ciclo")}
            >
              <UiIcon name="calendar" size={16} />
              <span>Ciclo escolar</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="barro-menu-btn"
              onClick={() => navigateAndClose("printer")}
            >
              <UiIcon name="printer" size={16} />
              <span>Impresora</span>
              {hasScheduledPrint && (
                <span className="barro-menu-btn-right">
                  <span
                    className="barro-menu-dot"
                    title="Impresión programada"
                    aria-hidden="true"
                  />
                </span>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              className="barro-menu-btn"
              onClick={() => navigateAndClose("account")}
            >
              <UiIcon name="users" size={16} />
              <span>Cuenta y plan</span>
            </button>

            <hr className="barro-menu-sep" />

            <div className="barro-appearance-row">
              <div className="barro-appearance-label">
                <UiIcon
                  name={
                    preference === "light"
                      ? "sun"
                      : preference === "system"
                        ? "monitor"
                        : "moon"
                  }
                  size={16}
                />
                <span>Apariencia</span>
                <span className="barro-menu-btn-right">
                  {APPEARANCE_LABELS[preference]}
                </span>
              </div>
              <div
                className="barro-seg"
                role="group"
                aria-label="Apariencia"
              >
                {appearanceOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={preference === opt.id}
                    className={preference === opt.id ? "on" : ""}
                    onClick={() => setPreference(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <hr className="barro-menu-sep" />

            <button
              type="button"
              role="menuitem"
              className="barro-menu-btn"
              onClick={() => {
                setAccountMenuOpen(false);
                accountTriggerRef.current?.focus();
                onOpenSupport();
              }}
            >
              <UiIcon name="chat" size={16} />
              <span>Soporte</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="barro-menu-btn danger"
              onClick={() => {
                setAccountMenuOpen(false);
                accountTriggerRef.current?.focus();
                onRequestLogout();
              }}
            >
              <UiIcon name="logout" size={16} />
              <span>Cerrar sesión</span>
            </button>
          </div>
        )}
      </div>
      </div>
    </header>
  );
}

/** Barra de las vistas de detalle: volver a Escuela, título y los controles propios de la vista. */
export function BarroViewBar({
  view,
  onNavigate,
  slotRef,
}: {
  view: View;
  onNavigate: (view: View) => void;
  /** Las vistas proyectan aquí sus controles (secciones, fecha, búsqueda), a la derecha del título. */
  slotRef?: (node: HTMLDivElement | null) => void;
}) {
  const isList = view === "bitacora" || view === "alumnos" || view === "evaluar";
  return (
    <div className="barro-viewbar">
      {isSchoolDetail(view) && (
        <button type="button" className="barro-back-btn" onClick={() => onNavigate("escuela")}>
          <UiIcon name="chevron-left" size={16} />
          <span>Volver a Escuela</span>
        </button>
      )}
      {isList ? (
        <div className="dc-scope">
          <Capsule
            label="Lista y calificaciones"
            value={view}
            options={[
              { id: "bitacora", label: "Bitácora" },
              { id: "alumnos", label: "Alumnos" },
              { id: "evaluar", label: "Evaluar" },
            ]}
            onChange={onNavigate}
          />
        </div>
      ) : (
        <span className="barro-viewbar-title">{BARRO_VIEW_TITLES[view]}</span>
      )}
      <div className="barro-viewbar-slot" ref={slotRef} />
    </div>
  );
}
