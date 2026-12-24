import { Dialog } from "./ui";

/** Lo ya escrito en el cuadro no se borra sin preguntar. */
export function ReplaceDraftDialog({ onKeep, onReplace }: { onKeep: () => void; onReplace: () => void }) {
  return (
    <Dialog title="¿Cambiar tu mensaje?" onClose={onKeep} className="projects-confirm">
      <h2 className="barro-serif-heading">¿Cambiar tu mensaje?</h2>
      <p>Ya tienes un mensaje escrito. Si continúas, se cambia por el nuevo.</p>
      <div className="actions">
        <button type="button" autoFocus onClick={onKeep}>
          Conservar mi mensaje
        </button>
        <button type="button" className="primary" onClick={onReplace}>
          Cambiarlo
        </button>
      </div>
    </Dialog>
  );
}
