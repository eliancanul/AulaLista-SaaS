import type { GroupNavTarget } from "../grupo/shared";

/** Un PDF guardado, una vista del grupo o el panel de contexto y herramientas. */
export type SideTab =
  | { id: string; kind: "pdf"; title: string; url: string; downloadUrl?: string }
  | { id: string; kind: "view"; title: string; view: GroupNavTarget; groupId: string; turnId: string }
  | { id: string; kind: "workspace"; title: string };

export interface SideTabs {
  tabs: readonly SideTab[];
  activeId: string | null;
}

export const NO_TABS: SideTabs = { tabs: [], activeId: null };

/** Abre al final, o vuelve a la pestaña que ya muestra lo mismo. */
export function openTab(state: SideTabs, tab: SideTab): SideTabs {
  const known = state.tabs.some((t) => t.id === tab.id);
  return {
    tabs: known ? state.tabs.map((t) => (t.id === tab.id ? tab : t)) : [...state.tabs, tab],
    activeId: tab.id,
  };
}

/** Al cerrar la activa queda a la vista su vecina de la derecha, o la de la izquierda. */
export function closeTab(state: SideTabs, id: string): SideTabs {
  const at = state.tabs.findIndex((t) => t.id === id);
  if (at < 0) return state;
  const tabs = state.tabs.filter((t) => t.id !== id);
  const activeId = state.activeId === id ? (tabs[at] ?? tabs[at - 1])?.id ?? null : state.activeId;
  return { tabs, activeId };
}

export function replaceTab(state: SideTabs, id: string, tab: SideTab): SideTabs {
  if (tab.id !== id && state.tabs.some((t) => t.id === tab.id)) return openTab(closeTab(state, id), tab);
  return {
    tabs: state.tabs.map((t) => (t.id === id ? tab : t)),
    activeId: state.activeId === id ? tab.id : state.activeId,
  };
}

/** Las vistas son de un grupo: las de otro se guardan, pero no se muestran. */
export function visibleTabs(state: SideTabs, groupId: string): SideTabs {
  const tabs = state.tabs.filter((t) => t.kind !== "view" || t.groupId === groupId);
  const activeId = tabs.some((t) => t.id === state.activeId) ? state.activeId : (tabs.at(-1)?.id ?? null);
  return { tabs, activeId };
}
