// Quiz engine: sends questions (without answers), grades and saves submissions,
// and gives the teacher the results.

import { put, list, get, del } from "@vercel/blob";
import { QUIZZES } from "./_quizzes.js";

const ID_RE = /^[a-z0-9-]{1,60}$/i;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function isTeacher(key) {
  const real = process.env.TEACHER_KEY || "";
  if (!real || typeof key !== "string" || key.length !== real.length) return false;
  let diff = 0;
  for (let i = 0; i < real.length; i++) diff |= real.charCodeAt(i) ^ key.charCodeAt(i);
  return diff === 0;
}

const norm = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");

function publicQuiz(id, q) {
  return {
    id,
    title: q.title,
    description: q.description || "",
    open: q.open !== false,
    questions: q.questions.map((x) => ({ type: x.type, text: x.text, options: x.options })),
  };
}

function grade(q, answers) {
  let score = 0, gradable = 0;
  const marks = q.questions.map((x, i) => {
    const a = answers[i];
    if (x.type === "choice") {
      gradable++;
      const ok = Number(a) === x.answer;
      if (ok) score++;
      return ok;
    }
    if (Array.isArray(x.answer) && x.answer.length) {
      gradable++;
      const ok = x.answer.some((v) => norm(v) === norm(a));
      if (ok) score++;
      return ok;
    }
    return null; // marked by the teacher
  });
  return { score, gradable, marks };
}

async function readBlob(pathname) {
  const r = await get(pathname, { access: "private", useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return new Response(r.stream).json();
}

export async function GET(request) {
  const id = new URL(request.url).searchParams.get("id") || "";
  const q = ID_RE.test(id) && QUIZZES[id];
  if (!q) return json({ error: "Quiz not found" }, 404);
  return json(publicQuiz(id, q));
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Bad request" }, 400);
  }

  // ---- Student sends answers ----
  if (body.action === "submit") {
    const id = String(body.id || "");
    const q = ID_RE.test(id) && QUIZZES[id];
    if (!q) return json({ error: "Quiz not found" }, 404);
    if (q.open === false) return json({ error: "This quiz is closed." }, 403);

    const name = String(body.name || "").trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 80) return json({ error: "Please write your full name." }, 400);
    if (!Array.isArray(body.answers)) return json({ error: "Bad request" }, 400);

    const answers = q.questions.map((x, i) => {
      const a = body.answers[i];
      if (x.type === "choice") return Number.isInteger(a) && a >= 0 && a < x.options.length ? a : null;
      return String(a ?? "").slice(0, 2000);
    });

    const { score, gradable, marks } = grade(q, answers);
    const at = new Date().toISOString();
    const record = { quiz: id, name, answers, marks, score, gradable, at };
    const stamp = at.replace(/[:.]/g, "-");
    await put(`results/${id}/${stamp}.json`, JSON.stringify(record), {
      access: "private",
      contentType: "application/json",
      addRandomSuffix: true,
    });

    if (q.showScore === false) return json({ saved: true });
    return json({ saved: true, score, gradable, marks });
  }

  // ---- Teacher: everything below needs the key ----
  if (!isTeacher(body.key)) return json({ error: "Wrong key" }, 401);

  if (body.action === "quizzes") {
    return json({
      quizzes: Object.entries(QUIZZES).map(([id, q]) => ({
        id, title: q.title, open: q.open !== false, count: q.questions.length,
      })),
    });
  }

  if (body.action === "results") {
    const id = String(body.id || "");
    const q = ID_RE.test(id) && QUIZZES[id];
    if (!q) return json({ error: "Quiz not found" }, 404);

    const blobs = [];
    let cursor;
    do {
      const page = await list({ prefix: `results/${id}/`, cursor, limit: 1000 });
      blobs.push(...page.blobs);
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);

    const rows = [];
    for (let i = 0; i < blobs.length; i += 20) {
      const chunk = await Promise.all(
        blobs.slice(i, i + 20).map(async (b) => {
          try {
            const r = await readBlob(b.pathname);
            return r ? { ...r, ref: b.pathname } : null;
          } catch {
            return null;
          }
        })
      );
      rows.push(...chunk.filter(Boolean));
    }
    rows.sort((a, b) => (a.at < b.at ? 1 : -1));

    return json({
      quiz: {
        id, title: q.title,
        questions: q.questions.map((x) => ({
          type: x.type, text: x.text, options: x.options,
          answer: x.type === "choice" ? x.options[x.answer] : Array.isArray(x.answer) ? x.answer.join(" / ") : null,
        })),
      },
      rows,
    });
  }

  if (body.action === "delete") {
    const ref = String(body.ref || "");
    if (!/^results\/[a-z0-9-]+\/[\w.-]+\.json$/i.test(ref)) return json({ error: "Bad request" }, 400);
    await del(ref);
    return json({ deleted: true });
  }

  return json({ error: "Unknown action" }, 400);
}
