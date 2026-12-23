import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

// Se dibuja aquí y no con el visor del navegador: en teléfonos y tabletas ese visor no abre dentro de la página.
async function loadPdf(url: string, signal: AbortSignal): Promise<PDFDocumentProxy> {
  const [pdfjs, response] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    fetch(url, { credentials: "same-origin", signal }),
  ]);
  if (!response.ok) throw new Error(String(response.status));
  pdfjs.GlobalWorkerOptions.workerPort ??= new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
  return pdfjs.getDocument({ data: await response.arrayBuffer() }).promise;
}

export function PdfPages({ url, title }: { url: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    let opened: PDFDocumentProxy | null = null;
    setDoc(null);
    setFailed(false);
    loadPdf(url, abort.signal).then(
      (next) => {
        opened = next;
        if (abort.signal.aborted) void next.loadingTask.destroy();
        else setDoc(next);
      },
      () => {
        if (!abort.signal.aborted) setFailed(true);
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
    // En una pestaña oculta el ancho es 0: se conserva el último para no redibujar al volver.
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.floor(entry!.contentRect.width);
      if (next > 0) setWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="pdf-pages" ref={box} role="document" aria-label={title}>
      {failed ? (
        <div className="side-panel-message" role="alert">
          <p>No pudimos abrir este documento.</p>
          <button type="button" className="luna-export-btn" onClick={() => setAttempt((n) => n + 1)}>
            Reintentar
          </button>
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
    <div className="pdf-page" ref={holder} style={{ height: Math.round(width * ratio) }}>
      <canvas ref={canvas} aria-hidden="true" />
      <p className="sr-only">
        Página {number}. {text}
      </p>
    </div>
  );
}
