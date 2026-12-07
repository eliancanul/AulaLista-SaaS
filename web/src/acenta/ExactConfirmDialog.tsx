import { useId, useState, type FormEvent } from "react";
import { Dialog } from "./ui";

export function ExactConfirmDialog({
  title,
  entityName,
  impactSummary,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  entityName: string;
  impactSummary: string;
  confirmLabel: string;
  onConfirm: (typed: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputId = useId();
  const matches = typed.trim() === entityName;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError("");
    const result = await onConfirm(typed.trim());
    setBusy(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.error);
    }
  };

  return (
    <Dialog title={title} onClose={onClose} className="gp-dialog barro-confirm-dialog">
      <form className="gp-form-body" onSubmit={(e) => void handleSubmit(e)}>
        <h2 className="gp-dialog-title">
          {title}: «{entityName}»
        </h2>
        <p className="barro-confirm-impact">{impactSummary}</p>
        <p className="barro-confirm-warning" role="note">
          Esta acción es inmediata y no se puede deshacer.
        </p>
        <label htmlFor={inputId}>
          Escribe <strong>{entityName}</strong> para confirmar
        </label>
        <input
          id={inputId}
          className="gp-input"
          autoFocus
          autoComplete="off"
          placeholder={entityName}
          value={typed}
          disabled={busy}
          onChange={(e) => {
            setTyped(e.target.value);
            if (error) setError("");
          }}
        />
        {error && (
          <p className="gp-error" role="alert">
            {error}
          </p>
        )}
        <div className="gp-two">
          <button type="button" className="gp-btn" disabled={busy} onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="gp-btn is-danger"
            disabled={!matches || busy}
          >
            {busy ? "Eliminando…" : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
