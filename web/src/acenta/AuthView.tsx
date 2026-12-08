import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AuthController } from "./auth";
import "./auth.css";
interface GoogleIdentity {
  initialize(options: {
    client_id: string;
    nonce: string;
    callback: (response: { credential: string }) => void;
    auto_select: boolean;
  }): void;
  renderButton(
    element: HTMLElement,
    options: {
      type: string;
      theme: string;
      size: string;
      text: string;
      locale: string;
    },
  ): void;
  cancel(): void;
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentity } };
  }
}
let googleScript: Promise<GoogleIdentity> | undefined;
function loadGoogle(): Promise<GoogleIdentity> {
  if (window.google?.accounts.id)
    return Promise.resolve(window.google.accounts.id);
  if (!googleScript)
    googleScript = new Promise<GoogleIdentity>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      const timer = window.setTimeout(() => {
        script.remove();
        reject(new Error("unavailable"));
      }, 15000);
      script.onload = () => {
        clearTimeout(timer);
        if (window.google?.accounts.id) resolve(window.google.accounts.id);
        else reject(new Error("unavailable"));
      };
      script.onerror = () => {
        clearTimeout(timer);
        script.remove();
        reject(new Error("unavailable"));
      };
      document.head.append(script);
    }).catch((error) => {
      googleScript = undefined;
      throw error;
    });
  return googleScript;
}
function GoogleButton({
  auth,
  clientId,
  nonce,
}: {
  auth: AuthController;
  clientId: string;
  nonce: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let identity: GoogleIdentity | undefined;
    void loadGoogle()
      .then((google) => {
        if (!active || !ref.current) return;
        identity = google;
        google.initialize({
          client_id: clientId,
          nonce,
          auto_select: false,
          callback: (response) => {
            if (active && typeof response.credential === "string")
              void auth.login("google", response.credential);
          },
        });
        google.renderButton(ref.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: "continue_with",
          locale: "es",
        });
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      identity?.cancel();
      ref.current?.replaceChildren();
    };
  }, [auth, clientId, nonce]);
  return error ? (
    <p className="barro-access-status" role="status">
      Google no está disponible ahora. Inténtalo de nuevo más tarde.
    </p>
  ) : (
    <div
      className="barro-access-google-slot"
      ref={ref}
      aria-label="Continuar con Google"
    />
  );
}
export function AuthAccessView({ auth }: { auth: AuthController }) {
  const state = useSyncExternalStore(auth.subscribe, auth.snapshot);
  const [view, setView] = useState<"select" | "email" | "legal">("select");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [invalid, setInvalid] = useState("");
  const change = (next: typeof view) => {
    if (!state.busy) {
      setView(next);
      setInvalid("");
      setCode("");
      auth.resetChallenge();
    }
  };
  return (
    <main className="barro-access">
      <div className="barro-access-hero">
        <div className="barro-access-brand">
          <img
            className="barro-access-sym"
            src="/acenta/brand-symbol.svg"
            alt=""
          />
          <img
            className="barro-access-wm"
            src="/acenta/brand-wordmark.svg"
            alt="Acenta"
          />
        </div>
        <div className="barro-access-pitch">
          <p className="barro-access-tagline">
            Tu grupo al día,
            <br />
            sin llenar formatos.
          </p>
          <p className="barro-access-lead">
            Cuéntale a Luna qué pasó en clase. Ella lleva la bitácora, arma la
            entrega del mes y llena la ficha de grupo.
          </p>
          <div className="barro-access-preview" aria-hidden="true">
            <div className="barro-access-bubble">Faltaron Mateo y Ximena</div>
            <div className="barro-access-tool">
              <span className="barro-access-tool-ic">
                <svg viewBox="0 0 24 24">
                  <rect x="3" y="3" width="18" height="18" rx="4" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
              </span>
              <span className="barro-access-tool-copy">
                <strong>Asistencia · hoy</strong>
                <small>28 asistieron · 2 faltaron</small>
              </span>
              <span className="barro-access-badge">
                <i />
                Guardado
              </span>
            </div>
          </div>
        </div>
        <p className="barro-access-footnote">
          Vista ilustrativa. Tus alumnos solo los ves tú.
        </p>
      </div>
      <div className="barro-access-panel">
        {view === "legal" ? (
          <section className="barro-access-card">
            <div className="barro-access-header">
              <h1>Documentos en preparación</h1>
            </div>
            <p className="barro-access-sub">
              Los Términos y condiciones y el Aviso de privacidad de Acenta
              están pendientes de redacción y revisión.
            </p>
            <p className="barro-access-hint">
              Esta vista no registra aceptación.
            </p>
            <button
              type="button"
              className="barro-access-btn barro-access-btn-plain"
              onClick={() => change("select")}
            >
              Volver
            </button>
          </section>
        ) : (
          <section className="barro-access-card">
            <div className="barro-access-header">
              <h1>
                {view === "select"
                  ? "Bienvenido"
                  : state.challenge
                    ? "Revisa tu correo"
                    : "Continúa con tu correo"}
              </h1>
              {view === "select" && (
                <p className="barro-access-sub">
                  Te mandamos un código de un uso a tu correo o entra con
                  Google.
                </p>
              )}
            </div>
            {state.phase === "loading" && (
              <p className="barro-access-status" role="status">
                Comprobando sesión…
              </p>
            )}
            {state.error && (
              <p className="barro-access-alert" role="alert">
                {state.error}
              </p>
            )}
            {state.recoveryWarning && (
              <p className="barro-access-alert" role="alert">
                {state.recoveryWarning}
              </p>
            )}
            {state.phase === "suspended" ? (
              <>
                <button
                  type="button"
                  className="barro-access-btn barro-access-btn-primary"
                  onClick={() => void auth.revalidate()}
                >
                  Reintentar sesión
                </button>
                <button
                  type="button"
                  className="barro-access-btn barro-access-btn-plain"
                  onClick={() => void auth.logout()}
                >
                  Cerrar sesión
                </button>
              </>
            ) : state.phase === "logout-error" ? (
              <button
                type="button"
                className="barro-access-btn barro-access-btn-primary"
                onClick={() => void auth.logout()}
                disabled={state.busy}
              >
                Reintentar cierre de sesión
              </button>
            ) : (
              state.phase !== "loading" && (
                <>
                  {view === "select" ? (
                    <>
                      {state.bootstrap?.google_client_id ? (
                        <GoogleButton
                          auth={auth}
                          clientId={state.bootstrap.google_client_id}
                          nonce={state.bootstrap.google_nonce}
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            className="barro-access-btn barro-access-btn-plain"
                            disabled
                          >
                            <img
                              src="/acenta/google-g-oficial.svg"
                              alt=""
                              width="18"
                              height="18"
                            />
                            Continuar con Google
                          </button>
                          <p className="barro-access-hint">
                            Google no está configurado en este entorno.
                          </p>
                        </>
                      )}
                      <div className="barro-access-divider">
                        <span>o con tu correo</span>
                      </div>
                      <button
                        type="button"
                        className="barro-access-btn barro-access-btn-primary"
                        disabled={
                          state.busy || !state.bootstrap?.email_available
                        }
                        onClick={() => change("email")}
                      >
                        Continuar con correo
                      </button>
                      {!state.bootstrap?.email_available && (
                        <p className="barro-access-hint">
                          El acceso por correo no está disponible en este
                          entorno.
                        </p>
                      )}
                      {!state.bootstrap && (
                        <button
                          type="button"
                          className="barro-access-btn barro-access-btn-plain"
                          disabled={state.busy}
                          onClick={() => void auth.start()}
                        >
                          Reintentar acceso
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="barro-access-link"
                        disabled={state.busy}
                        onClick={() => change("select")}
                      >
                        Volver
                      </button>
                      {state.challenge ? (
                        <form
                          className="barro-access-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (!/^\d{8}$/.test(code)) {
                              setInvalid("Escribe el código de 8 dígitos.");
                              return;
                            }
                            setInvalid("");
                            void auth.login("code", code);
                          }}
                        >
                          <p className="barro-access-status" role="status">
                            {state.challenge.message}
                          </p>
                          <div className="barro-access-field">
                            <label
                              className="barro-access-label"
                              htmlFor="auth-code"
                            >
                              Código de un uso
                            </label>
                            <input
                              className="barro-access-input"
                              id="auth-code"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              maxLength={8}
                              value={code}
                              onChange={(event) => {
                                setCode(event.target.value);
                                setInvalid("");
                              }}
                              aria-invalid={!!invalid}
                              aria-describedby="auth-help"
                              disabled={state.busy}
                            />
                            <p className="barro-access-hint">
                              El código caduca en 10 minutos.
                            </p>
                          </div>
                          <button
                            className="barro-access-btn barro-access-btn-primary"
                            disabled={state.busy}
                            type="submit"
                          >
                            {state.busy ? "Comprobando…" : "Verificar código"}
                          </button>
                          <div className="barro-access-actions-row">
                            <button
                              className="barro-access-link"
                              disabled={state.busy}
                              type="button"
                              onClick={() => {
                                setCode("");
                                setInvalid("");
                                void auth.requestCode(email);
                              }}
                            >
                              Solicitar otro código
                            </button>
                            <button
                              className="barro-access-link"
                              disabled={state.busy}
                              type="button"
                              onClick={() => {
                                setCode("");
                                auth.resetChallenge();
                              }}
                            >
                              Cambiar correo
                            </button>
                          </div>
                        </form>
                      ) : (
                        <form
                          className="barro-access-form"
                          noValidate
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                              setInvalid(
                                "Escribe un correo válido para continuar.",
                              );
                              return;
                            }
                            setInvalid("");
                            void auth.requestCode(email);
                          }}
                        >
                          <p className="barro-access-sub">
                            Entra o crea tu cuenta con un código de un uso.
                          </p>
                          <div className="barro-access-field">
                            <label
                              className="barro-access-label"
                              htmlFor="auth-email"
                            >
                              Correo electrónico
                            </label>
                            <input
                              className="barro-access-input"
                              id="auth-email"
                              type="email"
                              autoComplete="email"
                              value={email}
                              placeholder="nombre@ejemplo.com"
                              onChange={(event) => {
                                setEmail(event.target.value);
                                setInvalid("");
                              }}
                              aria-invalid={!!invalid}
                              aria-describedby="auth-help"
                              disabled={state.busy}
                            />
                          </div>
                          <button
                            className="barro-access-btn barro-access-btn-primary"
                            type="submit"
                            disabled={
                              state.busy || !state.bootstrap?.email_available
                            }
                          >
                            {state.busy ? "Solicitando…" : "Enviar código"}
                          </button>
                        </form>
                      )}
                      <p
                        id="auth-help"
                        className="barro-access-validation"
                        role={invalid ? "alert" : undefined}
                      >
                        {invalid}
                      </p>
                      <p className="barro-access-hint">
                        Google y correo pueden crear cuentas separadas. Usa
                        siempre el mismo método para recuperar tus recursos.
                      </p>
                    </>
                  )}
                </>
              )
            )}
          </section>
        )}
        {view !== "legal" && (
          <footer className="barro-access-legal">
            <button
              type="button"
              disabled={state.busy}
              onClick={() => change("legal")}
            >
              Términos y condiciones
            </button>
            <button
              type="button"
              disabled={state.busy}
              onClick={() => change("legal")}
            >
              Aviso de privacidad
            </button>
          </footer>
        )}
      </div>
    </main>
  );
}
