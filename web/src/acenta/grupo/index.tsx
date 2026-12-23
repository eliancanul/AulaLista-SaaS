import { BitacoraView } from "./BitacoraView";
import { DeliveryView } from "./DeliveryView";
import { EvaluarView } from "./EvaluarView";
import { SchoolYearView } from "./SchoolYearView";
import { StudentsView } from "./StudentsView";
import { GroupContext, GroupNotLoaded, GroupSyncBanner, useRepoSaveState, type GroupNavTarget } from "./shared";
import type { GroupRepository } from "./store";
import "./grupo.css";

export function GroupWorkspaceView({
  view,
  repo,
  memory,
  navigate,
  topbarSlot,
}: {
  view: GroupNavTarget;
  repo: GroupRepository;
  memory: Map<string, unknown>;
  navigate: (view: GroupNavTarget) => void;
  /** Hueco de la barra superior de Barro. `undefined`: sin barra (panel lateral), los controles van en la vista; `null`: hueco aún sin montar. */
  topbarSlot?: HTMLElement | null;
}) {
  const save = useRepoSaveState(repo);
  return (
    <GroupContext.Provider value={{ repo, navigate, memory }}>
      <div className="gp-root">
        <GroupSyncBanner />
        {!save.loaded ? (
          <GroupNotLoaded failed={save.phase !== "idle" && save.phase !== "loading"} onRetry={() => void repo.load?.()} />
        ) : view === "bitacora" ? (
          <BitacoraView topbarSlot={topbarSlot} />
        ) : view === "alumnos" ? (
          <StudentsView />
        ) : view === "ciclo" ? (
          <SchoolYearView />
        ) : view === "evaluar" ? (
          <EvaluarView topbarSlot={topbarSlot} />
        ) : (
          <DeliveryView topbarSlot={topbarSlot} />
        )}
      </div>
    </GroupContext.Provider>
  );
}

export { GroupNotLoaded, useRepoSaveState } from "./shared";
export { BASE_CONTENTS } from "./catalog";
export {
  GroupRepoManager,
  type UnsavedReason,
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
