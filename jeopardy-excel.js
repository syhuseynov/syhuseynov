// Reads Jeopardy questions from an Excel file and writes games back to Excel.
// Uses SheetJS, loaded only when needed.

export const POINTS = [100, 200, 300, 400, 500];
const LETTERS = "ABCD";
const MAX_CATS = 6;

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

function findColumns(row) {
  const col = {};
  row.forEach((h, i) => {
    const t = clean(h).toLowerCase();
    if (!t) return;
    if (col.category === undefined && /categor|topic|column/.test(t)) col.category = i;
    else if (col.points === undefined && /point|value|score/.test(t)) col.points = i;
    else if (col.question === undefined && /question|prompt|clue/.test(t)) col.question = i;
    else if (col.correct === undefined && /correct|answer key|^answer/.test(t)) col.correct = i;
    else if (col.explanation === undefined && /explan|note|why/.test(t)) col.explanation = i;
    else {
      const m = t.match(/^(?:option|choice)?\s*([a-d])\)?$/) || t.match(/^(?:option|choice)\s*([a-d])\b/);
      if (m) col["opt" + m[1].toUpperCase()] = i;
    }
  });
  return col;
}

/**
 * Turns an uploaded Excel or CSV file into board categories.
 * Returns { categories, count, errors: [..], warnings: [..] }.
 */
export async function readQuestions(file) {
  const XLSX = await loadXLSX();
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const name = wb.SheetNames.find((n) => /question/i.test(n)) || wb.SheetNames[0];
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "", raw: false });

  const errors = [], warnings = [];
  const headIdx = rows.slice(0, 15).findIndex((r) => r.some((c) => /question/i.test(clean(c))));
  if (headIdx < 0) return { categories: [], count: 0, errors: ["I couldn't find the header row. Please use the template: the first row needs a 'Question' column."], warnings };
  const col = findColumns(rows[headIdx]);
  if (col.question === undefined || col.optA === undefined || col.optB === undefined || col.correct === undefined) {
    return { categories: [], count: 0, errors: ["Some columns are missing. The file needs: Question, Option A, Option B and Correct answer."], warnings };
  }

  const cats = new Map();
  for (let r = headIdx + 1; r < rows.length; r++) {
    const row = rows[r], line = r + 1;
    const get = (k) => (col[k] === undefined ? "" : clean(row[col[k]]));
    const question = get("question");
    const optsRaw = ["optA", "optB", "optC", "optD"].map(get);
    if (!question && !optsRaw.some(Boolean)) continue; // empty row

    if (!question) { errors.push(`Row ${line}: the question is empty.`); continue; }
    const options = [], letterToIndex = {};
    optsRaw.forEach((o, i) => { if (o) { letterToIndex[LETTERS[i]] = options.length; options.push(o.slice(0, 160)); } });
    if (options.length < 2) { errors.push(`Row ${line}: needs at least two options (A and B).`); continue; }
    if (new Set(options.map((o) => o.toLowerCase())).size < options.length) warnings.push(`Row ${line}: two options are the same.`);

    let ans = get("correct").toUpperCase().replace(/[^A-D0-9]/g, "");
    if (/^[1-4]$/.test(ans)) ans = LETTERS[+ans - 1];
    let correct = letterToIndex[ans];
    if (correct === undefined) {
      const byText = options.findIndex((o) => o.toLowerCase() === get("correct").toLowerCase());
      if (byText >= 0) correct = byText;
    }
    if (correct === undefined) { errors.push(`Row ${line}: the correct answer must be the letter of a filled option (A, B, C or D).`); continue; }

    const catName = (get("category") || "Questions").slice(0, 40);
    const key = catName.toLowerCase();
    if (!cats.has(key)) {
      if (cats.size >= MAX_CATS) { errors.push(`Row ${line}: more than ${MAX_CATS} categories. "${catName}" was left out.`); continue; }
      cats.set(key, { name: catName, items: [] });
    }
    const pts = parseInt(get("points").replace(/\D/g, ""), 10);
    cats.get(key).items.push({
      line,
      points: POINTS.includes(pts) ? pts : null,
      question: question.slice(0, 400),
      options,
      correct,
      explanation: get("explanation").slice(0, 300),
    });
  }

  const categories = [];
  for (const c of cats.values()) {
    const slots = [null, null, null, null, null];
    const noPoints = [];
    for (const q of c.items) {
      if (q.points === null) { noPoints.push(q); continue; }
      const i = POINTS.indexOf(q.points);
      if (slots[i]) { warnings.push(`Row ${q.line}: "${c.name}" already has a ${q.points} question, so this one was moved.`); noPoints.push(q); }
      else slots[i] = q;
    }
    for (const q of noPoints) {
      const i = slots.indexOf(null);
      if (i < 0) { errors.push(`Row ${q.line}: "${c.name}" has more than 5 questions. This one was left out.`); continue; }
      slots[i] = q;
    }
    categories.push({
      name: c.name,
      questions: slots.map((q, i) => (q ? { points: POINTS[i], question: q.question, options: q.options, correct: q.correct, explanation: q.explanation } : null)),
    });
  }
  const count = categories.reduce((n, c) => n + c.questions.filter(Boolean).length, 0);
  if (!count && !errors.length) errors.push("No questions were found in the file.");
  return { categories, count, errors, warnings };
}

/** Downloads a game as an Excel file in the same layout as the template. */
export async function downloadGame(game) {
  const XLSX = await loadXLSX();
  const head = ["Category", "Points", "Question", "Option A", "Option B", "Option C", "Option D", "Correct answer (A/B/C/D)", "Explanation (optional)"];
  const data = [head];
  for (const c of game.categories) {
    for (const q of c.questions) {
      if (!q || q.free) continue;
      const o = q.options || [];
      data.push([c.name, q.points, q.question, o[0] || "", o[1] || "", o[2] || "", o[3] || "", LETTERS[q.correct] || "", q.explanation || ""]);
    }
  }
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws["!cols"] = [22, 9, 52, 22, 22, 22, 22, 14, 44].map((wch) => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Questions");
  const safe = (game.title || "jeopardy").replace(/[^\w\s-]/g, "").replace(/\s+/g, " ").trim().slice(0, 60) || "jeopardy";
  XLSX.writeFile(wb, `${safe}.xlsx`);
}
