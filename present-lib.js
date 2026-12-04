// Shared code for the display (show.html) and the controller (control.html).
import * as pdfjsLib from "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";
pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";

const pdfCache = new Map();

export function loadDeck(url) {
  const full = url.startsWith("/") ? url : "/" + url;
  if (!pdfCache.has(full)) pdfCache.set(full, pdfjsLib.getDocument(full).promise);
  return pdfCache.get(full);
}

// Draws one page so it fits inside the box (width x height, CSS pixels).
const renderTasks = new WeakMap();
export async function drawPage(pdf, number, canvas, boxW, boxH) {
  const page = await pdf.getPage(Math.min(Math.max(1, number), pdf.numPages));
  const base = page.getViewport({ scale: 1 });
  const fit = Math.min(boxW / base.width, boxH / base.height);
  const dpr = window.devicePixelRatio || 1;
  const vp = page.getViewport({ scale: fit * dpr });

  const prev = renderTasks.get(canvas);
  if (prev) { try { prev.cancel(); } catch {} }

  const off = document.createElement("canvas");
  off.width = Math.floor(vp.width);
  off.height = Math.floor(vp.height);
  const task = page.render({ canvasContext: off.getContext("2d"), viewport: vp });
  renderTasks.set(canvas, task);
  try {
    await task.promise;
  } catch (e) {
    if (e && e.name === "RenderingCancelledException") return;
    throw e;
  }
  canvas.width = off.width;
  canvas.height = off.height;
  canvas.style.width = Math.floor(vp.width / dpr) + "px";
  canvas.style.height = Math.floor(vp.height / dpr) + "px";
  canvas.getContext("2d").drawImage(off, 0, 0);
}

export async function api(method, body, query = "") {
  const res = await fetch("/api/room" + query, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "error"), { status: res.status });
  return data;
}
