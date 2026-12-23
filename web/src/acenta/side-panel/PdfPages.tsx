import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
type Reader = { pdfjs: Pdfjs; worker: InstanceType<Pdfjs["PDFWorker"]>; broken: Promise<never> };

/** El motivo dice si tiene caso reintentar. */
class PdfError extends Error {
  constructor(readonly reason: "gone" | "session" | "other") {
    super(reason);
  }
}

// Un solo worker para todas las pestañas. Se entrega ya creado: así cerrar un documento no lo destruye.
let reader: Promise<Reader> | null = null;
function openReader(): Promise<Reader> {
  reader ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((pdfjs) => {
    const port = new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
    const broken = new Promise<never>((_, reject) => {
      port.addEventListener("error", () => {
        reader = null;
        reject(new PdfError("other"));
      });
    });
    broken.catch(() => undefined);
    return { pdfjs, worker: pdfjs.PDFWorker.create({ port }), broken };
  });
  reader.catch(() => {
    reader = null;
  });
  return reader;
}

// Se dibuja aquí y no con el visor del navegador: en teléfonos y tabletas ese visor no abre dentro de la página.
async function loadPdf(url: string, signal: AbortSignal): Promise<PDFDocumentProxy> {
  const [{ pdfjs, worker, broken }, data] = await Promise.all([
    openReader(),
    fetch(url, { credentials: "same-origin", signal }).then((response) => {
      if (response.status === 401) throw new PdfError("session");
      if (response.status === 404 || response.status === 410) throw new PdfError("gone");
      if (!response.ok) throw new PdfError("other");
      return response.arrayBuffer();
    }),
  ]);
  return Promise.race([pdfjs.getDocument({ data, worker }).promise, broken]);
}

const FAILURES = {
  gone: "Este documento ya no está en Documentos.",
  session: "Tu sesión venció. Inicia sesión de nuevo para abrirlo.",
  other: "No pudimos abrir este documento.",
};

export function PdfPages({ url, title }: { url: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState<PdfError["reason"] | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    let opened: PDFDocumentProxy | null = null;
    setDoc(null);
    setFailed(null);
    loadPdf(url, abort.signal).then(
      (next) => {
        opened = next;
        if (abort.signal.aborted) void next.loadingTask.destroy();
        else setDoc(next);
      },
      (error: unknown) => {
        if (!abort.signal.aborted) setFailed(error instanceof PdfError ? error.reason : "other");
      },
    );
    return () => {
      abort.abort();
      void opened?.loadingTask.destroy();
    };
  }, [url, attempt]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let timer = 0;
    // En una pestaña oculta el ancho es 0: se conserva el último para no redibujar al volver.
    // Al arrastrar el borde la página se estira y se redibuja nítida al parar.
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry!.contentRect.width);
      if (next <= 0) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setWidth(next), 120);
    });
    setWidth(el.clientWidth);
    observer.observe(el);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, []);

  return (
    <div className="pdf-pages" ref={box} role="document" aria-label={title}>
      {failed ? (
        <div className="side-panel-message" role="alert">
          <p>{FAILURES[failed]}</p>
          {failed === "other" && (
            <button type="button" className="luna-export-btn" onClick={() => setAttempt((n) => n + 1)}>
              Reintentar
            </button>
          )}
        </div>
      ) : !doc || !width ? (
        <p className="side-panel-message" role="status">
          Abriendo documento…
        </p>
      ) : (
        Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} number={i + 1} width={width} />)
      )}
    </div>
  );
}

function PdfPage({ doc, number, width }: { doc: PDFDocumentProxy; number: number; width: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(number <= 2);
  const [ratio, setRatio] = useState(11 / 8.5);
  const [text, setText] = useState("");

  useEffect(() => {
    if (near) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setNear(true),
      { rootMargin: "800px" },
    );
    observer.observe(holder.current!);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let live = true;
    let cancel = () => {};
    void (async () => {
      const page = await doc.getPage(number);
      if (!live || !canvas.current) return;
      const natural = page.getViewport({ scale: 1 });
      setRatio(natural.height / natural.width);
      const density = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (width / natural.width) * density });
      canvas.current.width = Math.floor(viewport.width);
      canvas.current.height = Math.floor(viewport.height);
      const task = page.render({ canvas: canvas.current, viewport });
      cancel = () => task.cancel();
      await task.promise;
      const content = await page.getTextContent();
      if (live) setText(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
    })().catch(() => undefined); // cancelada al cerrar o cambiar de ancho
    return () => {
      live = false;
      cancel();
    };
  }, [doc, number, width, near]);

  return (
    <div className="pdf-page" ref={holder} style={{ aspectRatio: `1 / ${ratio}` }}>
      <canvas ref={canvas} aria-hidden="true" />
      <p className="sr-only">
        Página {number}. {text}
      </p>
    </div>
  );
}
