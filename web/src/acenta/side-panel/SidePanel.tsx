import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { UiIcon } from "../ui";
import type { SideTab, SideTabs } from "./tabs";
import "./side-panel.css";

const MIN_WIDTH = 360;
const MIN_CHAT = 420;
const clampWidth = (px: number) => Math.max(MIN_WIDTH, Math.min(px, window.innerWidth - MIN_CHAT));

/** Panel derecho de Inicio: cada cosa que se abre queda en su pestaña. */
export function SidePanel({
  state,
  onSelect,
  onClose,
  onCloseAll,
  render,
}: {
  state: SideTabs;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onCloseAll: () => void;
  render: (tab: SideTab) => ReactNode;
}) {
  const [width, setWidth] = useState<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const active = state.tabs.find((t) => t.id === state.activeId);

  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [state.activeId]);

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
    <aside className="side-panel" aria-label="Panel lateral" style={width ? { width } : undefined}>
      <div
        className="side-panel-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Ancho del panel"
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
          <a className="side-panel-tool" href={active.downloadUrl} aria-label={`Descargar ${active.title}`} title="Descargar">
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
