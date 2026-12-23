import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SchoolSpace } from "./school-context";
import { UiIcon } from "./ui";

/** Margen con el borde de la pantalla y alto de la barra superior, en px. */
const EDGE = 14;
const TOPBAR = 58;

/** Grupos de la cuenta reunidos por escuela, en el orden en que llegan. */
export function groupsBySchool(schools: readonly SchoolSpace[]): { id: string; name: string; groups: SchoolSpace[] }[] {
  const result: { id: string; name: string; groups: SchoolSpace[] }[] = [];
  for (const space of schools) {
    const school = result.find((s) => s.id === space.schoolId);
    if (school) school.groups.push(space);
    else result.push({ id: space.schoolId, name: space.shortName, groups: [space] });
  }
  return result;
}

/** Chip «4.º A · Escuela» que cambia de grupo. Vive en el compositor y en el encabezado de Escuela. */
export function SchoolSwitcher({
  schools,
  active,
  onSwitch,
  onAdd,
  direction = "down",
  align = "start",
}: {
  schools: readonly SchoolSpace[];
  active: SchoolSpace;
  onSwitch: (groupId: string) => void;
  onAdd: () => void;
  direction?: "down" | "up";
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  // El menú cabe siempre en la pantalla, venga de donde venga el botón; el foco entra al grupo activo.
  useLayoutEffect(() => {
    const box = menu.current;
    if (!open || !box) return;
    const place = () => {
      const button = trigger.current!.getBoundingClientRect();
      const width = Math.min(320, window.innerWidth - 2 * EDGE);
      const start = align === "end" ? button.right - width : button.left;
      const left = Math.min(Math.max(start, EDGE), window.innerWidth - EDGE - width);
      const room = direction === "up" ? button.top - TOPBAR : window.innerHeight - button.bottom;
      box.style.width = `${width}px`;
      box.style.left = `${left - button.left}px`;
      box.style.maxHeight = `${Math.max(160, Math.min(420, room - 8 - EDGE))}px`;
    };
    place();
    const current = box.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    if (current) {
      current.focus({ preventScroll: true });
      box.scrollTop = current.offsetTop - box.clientHeight / 2;
    }
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, align, direction]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open) return;
    if (event.key === "Escape") {
      // Antes que el panel o la conversación: Escape cierra sólo este menú.
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    const options = [...(menu.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const at = options.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: options.length - 1 }[event.key];
    if (next === undefined || (at < 0 && event.key !== "Home" && event.key !== "End")) return;
    event.preventDefault();
    options[Math.min(Math.max(next, 0), options.length - 1)]?.focus();
  };

  if (!schools.length) {
    // Una cuenta sin grupos no muestra un grupo inventado: invita a crear el primero.
    return (
      <button type="button" className="school-chip" onClick={onAdd}>
        <UiIcon name="plus" size={14} />
        <span className="school-chip-text">Agregar escuela y grupo</span>
      </button>
    );
  }

  return (
    <div
      className="school-chip-wrap"
      ref={wrap}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="school-chip"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Cambiar grupo activo: ${active.grade} · ${active.shortName}`}
        onClick={() => setOpen((v) => !v)}
      >
        <i aria-hidden="true" />
        <span className="school-chip-text">
          {active.grade}
          <span className="school-chip-school"> · {active.shortName}</span>
        </span>
        <UiIcon name="chevron-down" size={14} />
      </button>
      {open && (
        <div ref={menu} className={`school-chip-menu${direction === "up" ? " is-up" : ""}`}>
          <div role="listbox" aria-label="Escuelas y grupos">
            {groupsBySchool(schools).map((school) => (
              <div key={school.id} role="group" aria-label={school.name}>
                <div className="school-chip-group-name" aria-hidden="true">
                  {school.name}
                </div>
                {school.groups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    role="option"
                    aria-selected={group.id === active.id}
                    tabIndex={group.id === active.id ? 0 : -1}
                    aria-label={`${group.grade} · ${group.shortName} · ${group.shift}`}
                    className="barro-menu-btn school-chip-option"
                    onClick={() => {
                      setOpen(false);
                      trigger.current?.focus();
                      if (group.id !== active.id) onSwitch(group.id);
                    }}
                  >
                    <strong>{group.grade}</strong>
                    <span>{group.shift}</span>
                    {group.id === active.id && (
                      <span className="barro-menu-btn-right">
                        <UiIcon name="check" size={14} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <hr className="barro-menu-sep" />
          <button
            type="button"
            className="barro-menu-btn school-chip-add"
            onClick={() => {
              setOpen(false);
              onAdd();
            }}
          >
            <UiIcon name="plus" size={15} />
            <span>Agregar escuela o grupo</span>
          </button>
        </div>
      )}
    </div>
  );
}
