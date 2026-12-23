import { useEffect, useRef, useState } from "react";
import { OWN_PROJECT_MESSAGE, campoLabel, projectMessage, type Project } from "./projects";
import { Dialog } from "./ui";

/** Proyectos listos del grupo (spec 0028). Elegir sólo escribe el mensaje; no envía ni cobra. */
export function ProjectsView({
  group,
  projects,
  draft,
  onPick,
}: {
  group: string;
  projects: Project[];
  draft: string;
  onPick: (message: string) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const [replacement, setReplacement] = useState<string | null>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, []);
  // Lo ya escrito no se borra sin preguntar.
  const pick = (message: string) =>
    draft.trim() && draft !== message ? setReplacement(message) : onPick(message);

  return (
    <section className="projects-view" aria-labelledby="projects-title">
      <h1 id="projects-title" ref={title} tabIndex={-1} className="chat-greeting-title">
        Proyectos para {group}
      </h1>
      <p className="projects-subtitle">Seis para empezar. Elige uno y cambia lo que quieras antes de enviarlo.</p>
      <ul>
        {projects.map((project) => (
          <li key={project.id}>
            <h2 className="barro-serif-heading">{project.titulo}</h2>
            <p>{project.producto}</p>
            <div>
              <span>{campoLabel(project)}</span>
              <button
                type="button"
                className="chat-ghost-btn"
                aria-label={`Elegir ${project.titulo}`}
                onClick={() => pick(projectMessage(project))}
              >
                Elegir
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button type="button" className="chat-ghost-btn" onClick={() => pick(OWN_PROJECT_MESSAGE)}>
        Crear uno con lo que vive mi grupo
      </button>
      {replacement !== null && (
        <Dialog title="¿Cambiar tu mensaje?" onClose={() => setReplacement(null)} className="projects-confirm">
          <h2 className="barro-serif-heading">¿Cambiar tu mensaje?</h2>
          <p>Ya tienes un mensaje escrito. Si continúas, se cambia por el del proyecto.</p>
          <div className="actions">
            <button type="button" autoFocus onClick={() => setReplacement(null)}>
              Conservar mi mensaje
            </button>
            <button type="button" className="primary" onClick={() => onPick(replacement)}>
              Cambiarlo
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
