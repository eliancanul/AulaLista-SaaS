import { useEffect, useRef, useState } from "react";
import type { View } from "./controller";
import type { SchoolSpace } from "./school-context";
import { Logo, LogoMark, UiIcon, type UiIconName } from "./ui";
import {
  APPEARANCE_LABELS,
  useAppearance,
  type AppearancePreference,
} from "./theme";
import "./barro-shell.css";

export type MenuMode = "lista" | "riel" | "original";

export function resolveMenuMode(defaultMode: MenuMode = "lista"): MenuMode {
  if (typeof window === "undefined") return defaultMode;
  const param = new URLSearchParams(window.location.search).get("menu");
  if (param === "lista" || param === "riel" || param === "original") {
    return param;
  }
  return defaultMode;
}

export interface BarroNavEntry {
  id: "home" | "bitacora" | "alumnos" | "evaluar" | "entrega" | "documents";
  label: string;
  icon: UiIconName;
  matches: (view: View, panelOpen: boolean) => boolean;
}

export const BARRO_NAV_ENTRIES: readonly BarroNavEntry[] = [
  {
    id: "home",
    label: "Luna",
    icon: "sparkles",
    matches: (view, panelOpen) =>
      view === "home" || view === "chat" || panelOpen,
  },
  {
    id: "bitacora",
    label: "Bitácora",
    icon: "clipboard",
    matches: (view) => view === "bitacora",
  },
  {
    id: "alumnos",
    label: "Alumnos",
    icon: "users",
    matches: (view) => view === "alumnos",
  },
  {
    id: "evaluar",
    label: "Evaluar",
    icon: "award",
    matches: (view) => view === "evaluar",
  },
  {
    id: "entrega",
    label: "Entrega del mes",
    icon: "package",
    matches: (view) => view === "entrega",
  },
  {
    id: "documents",
    label: "Documentos",
    icon: "document",
    matches: (view) =>
      view === "documents" ||
      view === "planning" ||
      view === "analytic" ||
      view === "annexes" ||
      view === "result",
  },
];

export const BARRO_VIEW_TITLES: Record<View, string> = {
  home: "Luna",
  chat: "Luna",
  conversations: "Luna",
  example: "Luna",
  resources: "Luna",
  tools: "Luna",
  support: "Luna",
  "chat-context": "Luna",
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

export function BarroSidebar({
  mode,
  view,
  panelOpen,
  activeSchool,
  schools,
  hasScheduledPrint,
  teacherName,
  teacherEmail,
  isDemo = false,
  onNavigate,
  onSwitchSchool,
  onAddSchool,
  onOpenSupport,
  onRequestLogout,
  onCloseMobile,
}: {
  mode: "lista" | "riel";
  view: View;
  panelOpen: boolean;
  activeSchool: SchoolSpace;
  schools: readonly SchoolSpace[];
  hasScheduledPrint: boolean;
  teacherName?: string;
  teacherEmail?: string | null;
  isDemo?: boolean;
  onNavigate: (view: View) => void;
  onSwitchSchool: (schoolId: string) => void;
  onAddSchool: () => void;
  onOpenSupport: () => void;
  onRequestLogout: () => void;
  onCloseMobile: () => void;
}) {
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  // Una cuenta sin grupos no muestra un grupo inventado: invita a crear el primero.
  const hasGroup = schools.length > 0;
  const pillLabel = hasGroup
    ? `${activeSchool.grade} · ${activeSchool.shortName}`
    : "Agrega tu escuela y grupo";
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const groupWrapRef = useRef<HTMLDivElement>(null);
  const accountWrapRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const { preference, setPreference } = useAppearance();

  useEffect(() => {
    if (!groupMenuOpen && !accountMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (groupMenuOpen && !groupWrapRef.current?.contains(target)) {
        setGroupMenuOpen(false);
      }
      if (accountMenuOpen && !accountWrapRef.current?.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (accountMenuOpen) {
          event.stopPropagation();
          setAccountMenuOpen(false);
          accountTriggerRef.current?.focus();
        } else if (groupMenuOpen) {
          event.stopPropagation();
          setGroupMenuOpen(false);
        }
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [groupMenuOpen, accountMenuOpen]);

  const navigateAndClose = (target: View) => {
    setGroupMenuOpen(false);
    setAccountMenuOpen(false);
    onCloseMobile();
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
    <aside
      className="barro-sidebar"
      aria-label="Navegación principal"
    >
      <button
        type="button"
        className="barro-brand-btn"
        aria-label="Acenta · Inicio"
        title="Acenta · Inicio"
        onClick={() => navigateAndClose("home")}
      >
        {mode === "riel" ? <LogoMark /> : <Logo />}
      </button>

      <div className="barro-group-wrap" ref={groupWrapRef}>
        <button
          type="button"
          className="barro-group-pill"
          aria-haspopup="listbox"
          aria-expanded={groupMenuOpen}
          aria-label={
            hasGroup
              ? `Cambiar grupo activo: ${activeSchool.shortName} · ${activeSchool.grade}`
              : "Escuelas y grupos: agrega tu escuela y grupo"
          }
          title={pillLabel}
          onClick={() => {
            setAccountMenuOpen(false);
            setGroupMenuOpen((v) => !v);
          }}
        >
          {mode === "riel" ? (
            <span>{hasGroup ? activeSchool.grade : "+"}</span>
          ) : (
            <>
              <span className="barro-group-pill-text">{pillLabel}</span>
              <UiIcon name="chevron-down" size={14} />
            </>
          )}
        </button>

        {groupMenuOpen && (
          <div
            className="barro-group-popover"
            role="listbox"
            aria-label="Escuelas y grupos"
          >
            {schools.map((sc) => {
              const isCurrent = sc.id === activeSchool.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  role="option"
                  aria-selected={isCurrent}
                  className="barro-menu-btn"
                  onClick={() => {
                    onSwitchSchool(sc.id);
                    setGroupMenuOpen(false);
                    onCloseMobile();
                  }}
                >
                  <span
                    className="school-dot"
                    style={{ background: sc.color }}
                    aria-hidden="true"
                  />
                  <span>
                    <strong style={{ display: "block", fontSize: "13.5px" }}>
                      {sc.grade} · {sc.shortName}
                    </strong>
                    <small style={{ color: "var(--ink-3)", fontSize: "12px" }}>
                      {sc.shift}
                    </small>
                  </span>
                  {isCurrent && (
                    <span className="barro-menu-btn-right">
                      <UiIcon name="check" size={14} />
                    </span>
                  )}
                </button>
              );
            })}
            <hr className="barro-menu-sep" />
            <button
              type="button"
              className="barro-menu-btn"
              onClick={() => {
                setGroupMenuOpen(false);
                onCloseMobile();
                onAddSchool();
              }}
            >
              <UiIcon name="plus" size={15} />
              <span>Agregar escuela o grupo</span>
            </button>
          </div>
        )}
      </div>

      <nav className="barro-nav-list" aria-label="Secciones">
        {BARRO_NAV_ENTRIES.map((entry) => {
          const selected = entry.matches(view, panelOpen);
          return (
            <button
              key={entry.id}
              type="button"
              className={`barro-nav-item${selected ? " selected" : ""}`}
              aria-current={selected ? "page" : undefined}
              title={mode === "riel" ? entry.label : undefined}
              onClick={() => navigateAndClose(entry.id)}
            >
              <UiIcon name={entry.icon} size={mode === "riel" ? 20 : 17} />
              <span>{entry.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="barro-account-wrap" ref={accountWrapRef}>
        <button
          ref={accountTriggerRef}
          type="button"
          className={`barro-account-trigger${accountMenuOpen ? " open" : ""}`}
          aria-label="Menú de cuenta"
          aria-haspopup="menu"
          aria-expanded={accountMenuOpen}
          data-navigation-focus="account-menu-trigger"
          onClick={() => {
            setGroupMenuOpen(false);
            setAccountMenuOpen((v) => !v);
          }}
        >
          <span className="barro-account-avatar" aria-hidden="true">
            {teacher.initials}
          </span>
          {mode !== "riel" && (
            <>
              <span className="barro-account-meta">
                <strong title={teacher.email ?? teacher.name}>{teacher.name}</strong>
                {hasGroup ? (
                  <small>{activeSchool.grade}</small>
                ) : teacher.email && teacher.email !== teacher.name ? (
                  <small title={teacher.email}>{teacher.email}</small>
                ) : null}
              </span>
              <UiIcon name="more-horizontal" size={16} />
            </>
          )}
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
                onCloseMobile();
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
                onCloseMobile();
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
                onCloseMobile();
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
    </aside>
  );
}

export function BarroTopBar({
  view,
  conversational,
  onOpenMobileMenu,
  right,
  slotRef,
  viewSlotRef,
}: {
  view: View;
  conversational: boolean;
  onOpenMobileMenu: () => void;
  right?: React.ReactNode;
  /** En el chat, el encabezado (fecha o «Luna», chip y «···») se proyecta en este hueco. */
  slotRef?: (node: HTMLDivElement | null) => void;
  /** En las vistas de «Mi grupo», sus controles (secciones, fecha) se proyectan en este hueco, a la derecha del título. */
  viewSlotRef?: (node: HTMLDivElement | null) => void;
}) {
  return (
    <header className="barro-topbar">
      <button
        type="button"
        className="barro-mobile-menu-btn"
        aria-label="Abrir menú"
        onClick={onOpenMobileMenu}
      >
        <UiIcon name="menu" size={18} />
      </button>
      {conversational ? (
        <div className="barro-topbar-slot" ref={slotRef} />
      ) : (
        <>
          <span className="barro-topbar-title">{BARRO_VIEW_TITLES[view] ?? "Luna"}</span>
          <div className="barro-topbar-slot is-view" ref={viewSlotRef} />
        </>
      )}
      {right && <div className="barro-topbar-right">{right}</div>}
    </header>
  );
}
