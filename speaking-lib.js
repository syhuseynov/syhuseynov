// Speaking questions: saved sets (in this browser) and Excel read/write.
const KEY = "speaking:sets";
export const MAX_QUESTIONS = 30;

function read() { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } }
function write(list) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {} }

export function listSets() { return read(); }
export function getSet(id) { return read().find((s) => s.id === id) || null; }
export function saveSet(set) {
  const id = set.id || Math.random().toString(36).slice(2, 10);
  const list = read().filter((s) => s.id !== id);
  list.unshift({ ...set, id });
  write(list.slice(0, 30));
  return id;
}
export function deleteSet(id) {
  write(read().filter((s) => s.id !== id));
  try { localStorage.removeItem("speaking:run:" + id); } catch {}
}

let xlsxPromise;
function loadXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  xlsxPromise ||= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => reject(new Error("Couldn't load the Excel reader. Check your internet connection."));
    document.head.appendChild(s);
  });
  return xlsxPromise;
}
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Returns { questions: [{question, prompts[], theme}], errors[], warnings[] } */
export async function readSpeakingFile(file) {
  const XLSX = await loadXLSX();
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const name = wb.SheetNames.find((n) => /question/i.test(n)) || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "", raw: false });
  const errors = [], warnings = [];

  const headIdx = rows.slice(0, 15).findIndex((r) => r.some((c) => /question/i.test(clean(c))));
  if (headIdx < 0) return { questions: [], errors: ["I couldn't find the header row. Please use the template: the first row needs a 'Question' column."], warnings };
  const head = rows[headIdx].map((h) => clean(h).toLowerCase());
  const qCol = head.findIndex((h) => /question/.test(h));
  const pCols = head.map((h, i) => (/prompt|cue|point|hint/.test(h) ? i : -1)).filter((i) => i >= 0).slice(0, 3);
  const tCol = head.findIndex((h) => /theme|topic/.test(h));

  const questions = [];
  for (let r = headIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    const question = clean(row[qCol]);
    const prompts = pCols.map((i) => clean(row[i])).filter(Boolean).map((p) => p.slice(0, 160));
    if (!question && !prompts.length) continue;
    if (!question) { errors.push(`Row ${r + 1}: the question is empty.`); continue; }
    if (questions.length >= MAX_QUESTIONS) { warnings.push(`Only the first ${MAX_QUESTIONS} questions were used.`); break; }
    questions.push({ question: question.slice(0, 300), prompts, theme: tCol >= 0 ? clean(row[tCol]).slice(0, 40) : "" });
  }
  if (!questions.length && !errors.length) errors.push("No questions were found in the file.");
  return { questions, errors, warnings };
}

export async function downloadSet(set) {
  const XLSX = await loadXLSX();
  const data = [["Question", "Prompt 1", "Prompt 2", "Prompt 3", "Theme (optional)"]];
  for (const q of set.questions) data.push([q.question, q.prompts[0] || "", q.prompts[1] || "", q.prompts[2] || "", q.theme || ""]);
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws["!cols"] = [55, 34, 34, 34, 20].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Questions");
  const safe = (set.title || "speaking questions").replace(/[^\w\s-]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "speaking questions";
  XLSX.writeFile(wb, `${safe}.xlsx`);
}
