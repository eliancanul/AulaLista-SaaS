import { BitacoraView } from "./BitacoraView";
import { DeliveryView } from "./DeliveryView";
import { EvaluarView } from "./EvaluarView";
import { SchoolYearView } from "./SchoolYearView";
import { StudentsView } from "./StudentsView";
import { GroupContext, type GroupNavTarget } from "./shared";
import type { GroupRepository } from "./store";
import "./grupo.css";

export function GroupWorkspaceView({
  view,
  repo,
  memory,
  navigate,
}: {
  view: GroupNavTarget;
  repo: GroupRepository;
  memory: Map<string, unknown>;
  navigate: (view: GroupNavTarget) => void;
}) {
  return (
    <GroupContext.Provider value={{ repo, navigate, memory }}>
      <div className="gp-root">
        {view === "bitacora" ? (
          <BitacoraView />
        ) : view === "alumnos" ? (
          <StudentsView />
        ) : view === "ciclo" ? (
          <SchoolYearView />
        ) : view === "evaluar" ? (
          <EvaluarView />
        ) : (
          <DeliveryView />
        )}
      </div>
    </GroupContext.Provider>
  );
}

export { BASE_CONTENTS } from "./catalog";
export {
  GroupRepoManager,
  HttpGroupRepository,
  attachBeforeUnloadGuard,
  localTodayISO,
  type HttpGroupDocument,
  type HttpGroupRepositoryOptions,
} from "./http-store";
export type {
  GroupConflictEntry,
  GroupRepository,
  GroupSaveState,
  GroupState,
  GroupValidationEntry,
  PendingGroupOperation,
} from "./store";
export * from "./model";
