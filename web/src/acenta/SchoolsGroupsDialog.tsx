import { useId, useMemo, useState, type FormEvent } from "react";
import type { SchoolContextStore, SchoolSpace } from "./school-context";
import { ExactConfirmDialog } from "./ExactConfirmDialog";
import { Dialog } from "./ui";

function defaultCycleBounds(now: Date = new Date()): { start: string; end: string } {
  const year = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    start: `${year}-08-25`,
    end: `${year + 1}-07-15`,
  };
}

export function SchoolsGroupsDialog({
  store,
  schools,
  activeSchoolId,
  onCreated,
  onClose,
}: {
  store: SchoolContextStore;
  schools: readonly SchoolSpace[];
  activeSchoolId: string;
  onCreated?: () => void;
  onClose: () => void;
}) {
  const defaults = useMemo(() => defaultCycleBounds(), []);
  const [mode, setMode] = useState<"new-school" | "add-group">("new-school");
  const [schoolName, setSchoolName] = useState("");
  const [existingSchoolId, setExistingSchoolId] = useState(() => schools[0]?.schoolId ?? "");
  const [grade, setGrade] = useState("");
  const [shift, setShift] = useState("Matutino");
  const [startOn, setStartOn] = useState(defaults.start);
  const [endOn, setEndOn] = useState(defaults.end);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<
    null | { kind: "group"; group: SchoolSpace } | { kind: "school"; schoolId: string; name: string; count: number }
  >(null);

  const ids = {
    schoolName: useId(),
    existingSchool: useId(),
    grade: useId(),
    shift: useId(),
    startOn: useId(),
    endOn: useId(),
  };

  const groupedSchools = useMemo(() => {
    const map = new Map<string, { schoolId: string; name: string; shift: string; color: string; groups: SchoolSpace[] }>();
    for (const space of schools) {
      const entry = map.get(space.schoolId);
      if (entry) {
        entry.groups.push(space);
      } else {
        map.set(space.schoolId, {
          schoolId: space.schoolId,
          name: space.shortName,
          shift: space.shift,
          color: space.color,
          groups: [space],
        });
      }
    }
    return Array.from(map.values());
  }, [schools]);

  const effectiveMode = groupedSchools.length === 0 ? "new-school" : mode;
  const selectedExistingId =
    groupedSchools.find((s) => s.schoolId === existingSchoolId)?.schoolId ?? groupedSchools[0]?.schoolId ?? "";

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!startOn || !endOn) {
      setError("Indica el inicio y el fin del ciclo escolar.");
      return;
    }
    if (startOn > endOn) {
      setError("El inicio del ciclo debe ser anterior o igual al fin.");
      return;
    }
    setBusy(true);
    setError("");
    const result =
      effectiveMode === "add-group" && selectedExistingId
        ? await store.addGroupToSchool(selectedExistingId, { grade, startOn, endOn })
        : await store.createSchoolAndGroup({
            shortName: schoolName,
            grade,
            shift,
            startOn,
            endOn,
          });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSchoolName("");
    setGrade("");
    onCreated?.();
    onClose();
  };

  return (
    <>
      <Dialog
        title="Escuelas y grupos"
        className="school-modal-dialog barro-schools-dialog"
        onClose={onClose}
      >
        <div className="barro-schools-dialog-body">
          <header className="barro-schools-dialog-head">
            <h2>Escuelas y grupos</h2>
            <button type="button" className="gp-btn" onClick={onClose}>
              Cerrar
            </button>
          </header>

          {groupedSchools.length > 0 && (
            <section className="barro-schools-list" aria-label="Escuelas y grupos registrados">
              <h3 className="barro-schools-kicker">Tus escuelas y grupos</h3>
              {groupedSchools.map((sc) => (
                <div key={sc.schoolId} className="barro-school-item">
                  <div className="barro-school-item-head">
                    <span className="barro-school-item-title">
                      <span className="school-dot" style={{ background: sc.color }} aria-hidden="true" />
                      <strong>{sc.name}</strong>
                      <small>{sc.shift}</small>
                    </span>
                    <button
                      type="button"
                      className="gp-link is-danger"
                      onClick={() =>
                        setPendingDelete({
                          kind: "school",
                          schoolId: sc.schoolId,
                          name: sc.name,
                          count: sc.groups.length,
                        })
                      }
                    >
                      Eliminar escuela
                    </button>
                  </div>
                  <ul className="barro-school-group-list">
                    {sc.groups.map((grp) => {
                      const isCurrent = grp.id === activeSchoolId;
                      return (
                        <li key={grp.id} className="barro-school-group-row">
                          <span className="barro-school-group-name">
                            {grp.grade}
                            {isCurrent && <span className="gp-tag is-sage">Activo</span>}
                          </span>
                          <span className="barro-school-group-actions">
                            {!isCurrent && (
                              <button
                                type="button"
                                className="gp-link"
                                onClick={() => {
                                  store.switchSchool(grp.id);
                                  onClose();
                                }}
                              >
                                Usar
                              </button>
                            )}
                            <button
                              type="button"
                              className="gp-link is-danger"
                              onClick={() => setPendingDelete({ kind: "group", group: grp })}
                            >
                              Eliminar grupo
                            </button>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          )}

          <form className="school-modal-form" onSubmit={(e) => void handleSubmit(e)}>
            <div className="barro-schools-form-head">
              <h3>{effectiveMode === "add-group" ? "Nuevo grupo" : "Nueva escuela y grupo"}</h3>
              {groupedSchools.length > 0 && (
                <div className="barro-seg barro-schools-mode" role="group" aria-label="Tipo de alta">
                  <button
                    type="button"
                    aria-pressed={effectiveMode === "new-school"}
                    className={effectiveMode === "new-school" ? "on" : ""}
                    onClick={() => {
                      setMode("new-school");
                      setError("");
                    }}
                  >
                    Nueva escuela
                  </button>
                  <button
                    type="button"
                    aria-pressed={effectiveMode === "add-group"}
                    className={effectiveMode === "add-group" ? "on" : ""}
                    onClick={() => {
                      setMode("add-group");
                      setError("");
                    }}
                  >
                    Otro grupo
                  </button>
                </div>
              )}
            </div>

            {effectiveMode === "new-school" ? (
              <div className="school-modal-field">
                <label htmlFor={ids.schoolName}>Nombre de la escuela</label>
                <input
                  id={ids.schoolName}
                  autoFocus={groupedSchools.length === 0}
                  required
                  maxLength={120}
                  placeholder="Ej. Primaria Emiliano Zapata"
                  value={schoolName}
                  disabled={busy}
                  onChange={(e) => setSchoolName(e.target.value)}
                />
              </div>
            ) : (
              <div className="school-modal-field">
                <label htmlFor={ids.existingSchool}>Escuela</label>
                <select
                  id={ids.existingSchool}
                  value={selectedExistingId}
                  disabled={busy}
                  onChange={(e) => setExistingSchoolId(e.target.value)}
                >
                  {groupedSchools.map((sc) => (
                    <option key={sc.schoolId} value={sc.schoolId}>
                      {sc.name} ({sc.shift})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="school-modal-row">
              <div className="school-modal-field">
                <label htmlFor={ids.grade}>Grado y grupo</label>
                <input
                  id={ids.grade}
                  required
                  maxLength={40}
                  placeholder="Ej. 4.º A"
                  value={grade}
                  disabled={busy}
                  onChange={(e) => setGrade(e.target.value)}
                />
              </div>
              {effectiveMode === "new-school" && (
                <div className="school-modal-field">
                  <label htmlFor={ids.shift}>Turno</label>
                  <select
                    id={ids.shift}
                    value={shift}
                    disabled={busy}
                    onChange={(e) => setShift(e.target.value)}
                  >
                    <option value="Matutino">Matutino</option>
                    <option value="Vespertino">Vespertino</option>
                    <option value="Tiempo completo">Tiempo completo</option>
                  </select>
                </div>
              )}
            </div>

            <div className="school-modal-row">
              <div className="school-modal-field">
                <label htmlFor={ids.startOn}>Inicio del ciclo escolar</label>
                <input
                  id={ids.startOn}
                  type="date"
                  required
                  value={startOn}
                  disabled={busy}
                  onChange={(e) => setStartOn(e.target.value)}
                />
              </div>
              <div className="school-modal-field">
                <label htmlFor={ids.endOn}>Fin del ciclo escolar</label>
                <input
                  id={ids.endOn}
                  type="date"
                  required
                  value={endOn}
                  disabled={busy}
                  onChange={(e) => setEndOn(e.target.value)}
                />
              </div>
            </div>

            {error && (
              <p className="gp-error" role="alert">
                {error}
              </p>
            )}

            <div className="school-modal-actions">
              <button
                type="button"
                className="btn-sm btn-ghost"
                disabled={busy}
                onClick={onClose}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="primary btn-sm"
                disabled={
                  busy ||
                  !grade.trim() ||
                  !startOn ||
                  !endOn ||
                  (effectiveMode === "new-school" && !schoolName.trim())
                }
              >
                {busy ? "Guardando…" : effectiveMode === "add-group" ? "Agregar grupo" : "Crear escuela y grupo"}
              </button>
            </div>
          </form>
        </div>
      </Dialog>

      {pendingDelete?.kind === "group" && (
        <ExactConfirmDialog
          title="Eliminar grupo"
          entityName={pendingDelete.group.grade}
          impactSummary={`Se borrarán todos los alumnos, registros de bitácora, evaluaciones, historial, canales de Luna y perfiles curriculares del grupo «${pendingDelete.group.grade}» (${pendingDelete.group.shortName}).`}
          confirmLabel="Eliminar grupo"
          onConfirm={(typed) => store.deleteGroup(pendingDelete.group.id, typed)}
          onClose={() => setPendingDelete(null)}
        />
      )}

      {pendingDelete?.kind === "school" && (
        <ExactConfirmDialog
          title="Eliminar escuela"
          entityName={pendingDelete.name}
          impactSummary={`Se borrará la escuela «${pendingDelete.name}» junto con ${pendingDelete.count === 1 ? "su grupo" : `sus ${pendingDelete.count} grupos`}, alumnos, registros, historial, canales de Luna y perfiles curriculares.`}
          confirmLabel="Eliminar escuela"
          onConfirm={(typed) => store.deleteSchool(pendingDelete.schoolId, typed)}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </>
  );
}
