import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { UiIcon } from "../ui";
import type { SideTab, SideTabs } from "./tabs";
import "./side-panel.css";

const NARROW = "(max-width: 960px)";
const MIN_WIDTH = 360;
const MIN_CHAT = 420;
const maxWidth = () => Math.max(MIN_WIDTH, window.innerWidth - MIN_CHAT);
const clampWidth = (px: number) => Math.max(MIN_WIDTH, Math.min(px, maxWidth()));

const watchNarrow = (notify: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};

const watchResize = (notify: () => void) => {
  window.addEventListener("resize", notify);
  return () => window.removeEventListener("resize", notify);
};

/** Mientras el panel cubre la pantalla, lo que queda detrás no recibe foco ni lectura. */
function useCover(root: { current: HTMLElement | null }, covering: boolean) {
  useEffect(() => {
    if (!covering) return;
    const covered: Element[] = [];
    for (let el = root.current; el && el !== document.body; el = el.parentElement) {
      for (const sibling of el.parentElement?.children ?? []) {
        // Un diálogo abierto está por encima del panel: sigue usable.
        if (sibling === el || sibling.matches("[inert], dialog")) continue;
        sibling.setAttribute("inert", "");
        covered.push(sibling);
      }
    }
    return () => covered.forEach((el) => el.removeAttribute("inert"));
  }, [root, covering]);
}

/** Panel derecho de Inicio: cada cosa que se abre queda en su pestaña. */
export function SidePanel({
  state,
  visible,
  onSelect,
  onClose,
  onCloseAll,
  render,
}: {
  state: SideTabs;
  visible: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseAll: () => void;
  render: (tab: SideTab) => ReactNode;
}) {
  const [width, setWidth] = useState<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const narrow = useSyncExternalStore(watchNarrow, () => window.matchMedia(NARROW).matches);
  // Al cambiar la ventana, el ancho elegido se ajusta para que el chat conserve su sitio.
  useSyncExternalStore(watchResize, () => window.innerWidth);
  const shownWidth = width === null ? null : clampWidth(width);
  useCover(root, narrow && visible);
  const active = state.tabs.find((t) => t.id === state.activeId);

  useEffect(() => {
    const tab = strip.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    tab?.closest(".side-tab")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (narrow && !root.current?.contains(document.activeElement)) tab?.focus({ preventScroll: true });
  }, [state.activeId, state.tabs.length, narrow]);

  const onTabKey = (event: KeyboardEvent, tab: SideTab) => {
    const at = state.tabs.indexOf(tab);
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      event.preventDefault();
      const next = state.tabs[(at + step + state.tabs.length) % state.tabs.length]!;
      onSelect(next.id);
      document.getElementById(`side-tab-${next.id}`)?.focus();
    } else if (event.key === "Delete") {
      event.preventDefault();
      onClose(tab.id);
    }
  };

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) setWidth(clampWidth(window.innerWidth - event.clientX));
  };

  return (
    <aside ref={root} className="side-panel" aria-label="Panel lateral" style={shownWidth ? { width: shownWidth } : undefined}>
      <div
        className="side-panel-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Ancho del panel"
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={maxWidth()}
        aria-valuenow={Math.round(shownWidth ?? Math.min(780, window.innerWidth * 0.46))}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={drag}
        onKeyDown={(e) => {
          const step = e.key === "ArrowLeft" ? 40 : e.key === "ArrowRight" ? -40 : 0;
          if (!step) return;
          e.preventDefault();
          setWidth(clampWidth(e.currentTarget.parentElement!.getBoundingClientRect().width + step));
        }}
      />
      <div className="side-panel-bar">
        <div className="side-panel-tabs" role="tablist" aria-label="Abierto en el panel" ref={strip}>
          {state.tabs.map((tab) => {
            const selected = tab.id === state.activeId;
            return (
              <div
                key={tab.id}
                role="presentation"
                className={`side-tab${selected ? " is-active" : ""}`}
                onAuxClick={(e) => e.button === 1 && onClose(tab.id)}
              >
                <button
                  type="button"
                  role="tab"
                  id={`side-tab-${tab.id}`}
                  className="side-tab-name"
                  aria-selected={selected}
                  aria-controls={`side-body-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  title={tab.title}
                  onClick={() => onSelect(tab.id)}
                  onKeyDown={(e) => onTabKey(e, tab)}
                >
                  <UiIcon name={tab.kind === "pdf" ? "document" : tab.kind === "view" ? "clipboard" : "folder"} size={15} />
                  <span>{tab.title}</span>
                </button>
                <button
                  type="button"
                  className="side-tab-close"
                  aria-label={tab.kind === "workspace" ? "Cerrar panel" : `Cerrar ${tab.title}`}
                  title="Cerrar"
                  onClick={() => onClose(tab.id)}
                >
                  <UiIcon name="close" size={14} />
                </button>
              </div>
            );
          })}
        </div>
        {active?.kind === "pdf" && active.downloadUrl && (
          <a className="side-panel-tool" href={active.downloadUrl} download aria-label={`Descargar ${active.title}`} title="Descargar">
            <UiIcon name="download" size={17} />
          </a>
        )}
        {state.tabs.length > 1 && (
          <button type="button" className="side-panel-tool is-text" onClick={onCloseAll}>
            Cerrar todo
          </button>
        )}
      </div>
      {state.tabs.map((tab) => (
        <div
          key={tab.id}
          id={`side-body-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`side-tab-${tab.id}`}
          className={`side-panel-body is-${tab.kind}`}
          hidden={tab.id !== state.activeId}
        >
          {render(tab)}
        </div>
      ))}
    </aside>
  );
}
