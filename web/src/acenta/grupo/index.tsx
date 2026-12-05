// Punto de entrada del prototipo «Mi grupo». Solo lo importa el harness de pruebas:
// la entrada de producción (main.tsx) no lo carga, así que no entra al bundle.
import type { GroupView } from "../controller";
import { BitacoraView } from "./BitacoraView";
import { DeliveryView } from "./DeliveryView";
import { EvaluarView } from "./EvaluarView";
import { SchoolYearView } from "./SchoolYearView";
import { StudentsView } from "./StudentsView";
import { GroupContext } from "./shared";
import type { GroupRepository } from "./store";
import "./grupo.css";

export interface GroupPrototype {
  /** Etiqueta del grupo para el sidebar, p. ej. «4.º A». */
  groupName: string;
  Screen: (props: { view: GroupView; navigate: (view: GroupView) => void }) => React.ReactNode;
}

export function createGroupPrototype(repo: GroupRepository): GroupPrototype {
  const memory = new Map<string, unknown>();
  return {
    groupName: repo.snapshot().group.name,
    Screen({ view, navigate }) {
      return (
        <GroupContext.Provider value={{ repo, navigate, memory }}>
          <div className="gp-root">
            {view === "grupo-bitacora" ? <BitacoraView />
              : view === "grupo-alumnos" ? <StudentsView />
              : view === "grupo-ciclo" ? <SchoolYearView />
              : view === "evaluar" ? <EvaluarView />
              : <DeliveryView />}
          </div>
        </GroupContext.Provider>
      );
    },
  };
}
