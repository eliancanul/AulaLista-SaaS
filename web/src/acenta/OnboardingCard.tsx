import type { View } from "./controller";

/**
 * Incorporación en 3 pasos para una cuenta sin grupos (spec 0018, decisión 27).
 * Nunca inventa datos ni precarga escuelas de ejemplo.
 */
export function OnboardingCard({
  hasGroup,
  compact = false,
  onOpenSchools,
  onNavigate,
}: {
  hasGroup: boolean;
  compact?: boolean;
  onOpenSchools: () => void;
  onNavigate: (view: View) => void;
}) {
  return (
    <section
      className={`barro-onboarding-card${compact ? " is-compact" : ""}`}
      aria-label="Primeros pasos para configurar tu grupo"
    >
      <div className="barro-onboarding-head">
        <h2>Prepara tu primer grupo en 3 pasos</h2>
        <p>
          Tu cuenta empieza en limpio, sin datos inventados. Cuando crees tu grupo, todo lo que captures se guardará de forma privada.
        </p>
      </div>
      <ol className="barro-onboarding-steps" aria-label="Para empezar">
        <li className={`barro-onboarding-step${hasGroup ? " is-done" : " is-current"}`}>
          <span className="barro-onboarding-num" aria-hidden="true">1</span>
          <div className="barro-onboarding-copy">
            <strong>Crea tu escuela y tu grupo</strong>
            <span>En Escuelas y grupos, con el inicio y fin de tu ciclo escolar.</span>
          </div>
          <button
            type="button"
            className="gp-btn is-primary"
            onClick={onOpenSchools}
          >
            Escuelas y grupos
          </button>
        </li>
        <li className={`barro-onboarding-step${hasGroup ? " is-current" : ""}`}>
          <span className="barro-onboarding-num" aria-hidden="true">2</span>
          <div className="barro-onboarding-copy">
            <strong>Configura el ciclo escolar</strong>
            <span>Ajusta trimestres y marca CTE, vacaciones o festivos en Ciclo escolar.</span>
          </div>
          <button
            type="button"
            className="gp-btn"
            disabled={!hasGroup}
            onClick={() => onNavigate("ciclo")}
          >
            Ciclo escolar
          </button>
        </li>
        <li className="barro-onboarding-step">
          <span className="barro-onboarding-num" aria-hidden="true">3</span>
          <div className="barro-onboarding-copy">
            <strong>Da de alta a tus alumnos</strong>
            <span>Agrega tu lista en Alumnos para pasar lista y evaluar desde Bitácora o Luna.</span>
          </div>
          <button
            type="button"
            className="gp-btn"
            disabled={!hasGroup}
            onClick={() => onNavigate("alumnos")}
          >
            Alumnos
          </button>
        </li>
      </ol>
    </section>
  );
}
