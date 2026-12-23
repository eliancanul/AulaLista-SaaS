import { describe, expect, it } from "vitest";
import { NO_TABS, closeTab, openTab, replaceTab, visibleTabs, type SideTab } from "../src/acenta/side-panel/tabs";

const pdf = (id: string): SideTab => ({ id, kind: "pdf", title: id, url: `/${id}` });
const view = (id: string, groupId: string): SideTab => ({ id, kind: "view", title: id, view: "bitacora", groupId, turnId: "t" });
const ids = (state: { tabs: readonly SideTab[] }) => state.tabs.map((t) => t.id).join("");

describe("pestañas del panel lateral", () => {
  it("abre cada documento en su pestaña y vuelve a la que ya existe", () => {
    const two = openTab(openTab(NO_TABS, pdf("a")), pdf("b"));
    expect([ids(two), two.activeId]).toEqual(["ab", "b"]);
    const again = openTab(two, pdf("a"));
    expect([ids(again), again.activeId]).toEqual(["ab", "a"]);
  });

  it("al cerrar la activa muestra su vecina; al cerrar otra no cambia la vista", () => {
    const abc = ["a", "b", "c"].map(pdf).reduce(openTab, NO_TABS);
    expect(closeTab(abc, "c").activeId).toBe("b");
    expect(closeTab({ ...abc, activeId: "a" }, "a").activeId).toBe("b");
    expect(closeTab(abc, "a").activeId).toBe("c");
    expect(closeTab(openTab(NO_TABS, pdf("a")), "a")).toEqual(NO_TABS);
  });

  it("no muestra la vista de un grupo dentro de otro, y la conserva al volver", () => {
    const state = [pdf("a"), view("v", "g1")].reduce(openTab, NO_TABS);
    expect(visibleTabs(state, "g2")).toEqual({ tabs: [pdf("a")], activeId: "a" });
    expect(visibleTabs(state, "g1").activeId).toBe("v");
  });

  it("navegar dentro de una vista no duplica pestañas", () => {
    const state = [view("v", "g"), view("w", "g")].reduce(openTab, NO_TABS);
    expect(ids(replaceTab(state, "v", view("x", "g")))).toBe("xw");
    expect(ids(replaceTab(state, "v", view("w", "g")))).toBe("w");
  });
});
