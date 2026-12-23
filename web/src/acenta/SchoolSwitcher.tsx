import { useEffect, useRef, useState } from "react";
import type { SchoolSpace } from "./school-context";
import { UiIcon } from "./ui";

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

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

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
    <div className="school-chip-wrap" ref={wrap}>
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
        <div className={`school-chip-menu${direction === "up" ? " is-up" : ""}${align === "end" ? " is-end" : ""}`}>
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
