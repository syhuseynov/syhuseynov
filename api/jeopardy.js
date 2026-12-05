// Jeopardy game creator: turns the teacher's choices into a board of
// multiple-choice questions written by an AI model (through Vercel AI Gateway).

import { generateText, Output } from "ai";
import { z } from "zod";
import { getCache } from "@vercel/functions";
import { LEVELS, GRAMMAR, VOCAB, ALL_GRAMMAR } from "./_jeopardy-topics.js";

// Models available on the AI Gateway free credit; the second is a backup if the first fails
const MODEL = process.env.JEOPARDY_MODEL || "openai/gpt-5";
const BACKUP = process.env.JEOPARDY_BACKUP_MODEL || "openai/gpt-5-mini";
const POINTS = [100, 200, 300, 400, 500];

// Simple limits so the site can't be used to run up the AI bill
const PER_IP_PER_HOUR = 8;
const PER_DAY = 80;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export async function GET() {
  return json({ levels: LEVELS, grammar: GRAMMAR, vocab: VOCAB });
}

const Schema = z.object({
  categories: z.array(
    z.object({
      name: z.string().describe("Short category title shown on the board, max 4 words"),
      questions: z.array(
        z.object({
          points: z.number(),
          question: z.string(),
          options: z.array(z.string()).describe("Exactly 4 answer options"),
          correct: z.number().describe("Index 0-3 of the correct option"),
          explanation: z.string().describe("One short sentence a teacher can read aloud"),
        })
      ),
    })
  ),
});

function pickList(input, allowed, max) {
  if (!Array.isArray(input)) return [];
  const set = new Set(allowed);
  return [...new Set(input.map(String))].filter((x) => set.has(x)).slice(0, max);
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function underLimit(request) {
  try {
    const cache = getCache({ namespace: "jeopardy" });
    const ip = (request.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
    const hour = new Date().toISOString().slice(0, 13);
    const day = hour.slice(0, 10);
    const ipKey = `ip:${ip}:${hour}`, dayKey = `day:${day}`;
    const [ipCount, dayCount] = await Promise.all([cache.get(ipKey), cache.get(dayKey)]);
    if ((ipCount || 0) >= PER_IP_PER_HOUR || (dayCount || 0) >= PER_DAY) return false;
    await Promise.all([
      cache.set(ipKey, (ipCount || 0) + 1, { ttl: 3600 }),
      cache.set(dayKey, (dayCount || 0) + 1, { ttl: 86400 }),
    ]);
  } catch {
    // If the counter is unavailable, don't block the teacher
  }
  return true;
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Bad request" }, 400);
  }

  const level = LEVELS.includes(body.level) ? body.level : null;
  const wantVocab = !!body.vocabulary;
  const wantGrammar = !!body.grammar;
  const grammar = wantGrammar ? pickList(body.grammarTopics, ALL_GRAMMAR, 12) : [];
  const vocab = wantVocab ? pickList(body.vocabTopics, VOCAB, 12) : [];
  const extra = String(body.extraTopic || "").trim().slice(0, 120);
  const nCat = [4, 5, 6].includes(Number(body.categories)) ? Number(body.categories) : 5;

  if (!level) return json({ error: "Choose a level." }, 400);
  if (!wantVocab && !wantGrammar) return json({ error: "Choose vocabulary, grammar or both." }, 400);
  if (wantGrammar && !grammar.length) return json({ error: "Choose at least one grammar topic." }, 400);

  if (!(await underLimit(request))) {
    return json({ error: "Too many games were made in a short time. Please try again a bit later." }, 429);
  }

  const plan = [];
  if (wantGrammar && wantVocab) {
    const g = Math.max(1, Math.round(nCat / 2)), v = nCat - g;
    plan.push(`${g} grammar categor${g > 1 ? "ies" : "y"} and ${v} vocabulary categor${v > 1 ? "ies" : "y"}`);
  } else {
    plan.push(`${nCat} ${wantGrammar ? "grammar" : "vocabulary"} categories`);
  }

  const prompt = [
    `Write a Jeopardy-style quiz board for English language learners at CEFR level ${level}.`,
    `The board has exactly ${nCat} categories: ${plan.join("")}.`,
    wantGrammar ? `Grammar topics to cover (spread them across the grammar categories; you may combine related topics in one category): ${grammar.join("; ")}.` : "",
    wantVocab
      ? `Vocabulary themes: ${vocab.length ? vocab.join("; ") : "your choice of everyday themes suitable for the level"}.`
      : "",
    extra ? `The teacher also asked for: ${extra}.` : "",
    `Each category has exactly 5 questions worth ${POINTS.join(", ")} points, in that order.`,
    `Difficulty must clearly rise with points, always within ${level}:`,
    "- 100: a basic, high-frequency item most learners at the level get right.",
    "- 200-300: typical exam-style items at the level.",
    "- 400-500: harder items at the top of the level: contrasting forms, common learner errors, trickier contexts or time expressions, less frequent words.",
    "Every question is multiple choice with exactly 4 options and exactly ONE correct answer.",
    "Check each question carefully: no other option may also be correct in standard English (for example, never offer both 'was' and 'were' after 'if I' / 'if she'). Wrong options must be plausible mistakes learners really make.",
    "Grammar question types (mix them): gap-fill sentences with ___ for the gap; 'Which sentence is correct?' with 4 complete sentences as options; choosing the right form in context. Do not write options like 'Change to: ...'.",
    "Vocabulary question types (mix them): meaning in context, gap-fill, collocations, opposites, word forms. Use words that fit the level.",
    "Keep each question short enough to read aloud in a classroom (under 25 words). Use natural, everyday sentences, varied names and situations, and nothing offensive or culturally insensitive.",
    "Do not repeat the same target word, verb or sentence pattern across the board.",
    "Category names: short and student-friendly (e.g. 'Have you ever…?', 'Airport talk').",
    "Explanation: one short sentence a teacher can read aloud, explaining the rule or meaning. Do not mention CEFR levels in explanations.",
  ]
    .filter(Boolean)
    .join("\n");

  let output;
  try {
    ({ output } = await generateText({
      model: MODEL,
      output: Output.object({ schema: Schema }),
      system: "You are an experienced EFL teacher and materials writer. You write accurate, level-appropriate questions.",
      prompt,
      maxRetries: 1,
      providerOptions: {
        openai: { reasoningEffort: "medium" },
        gateway: { models: [BACKUP] },
      },
    }));
  } catch (e) {
    console.error("jeopardy generation failed", e);
    return json({ error: "The question writer is busy. Please try again in a minute." }, 502);
  }

  // Clean up and check what came back
  const categories = (output?.categories || []).slice(0, nCat).map((c) => ({
    name: String(c.name || "Category").slice(0, 40),
    questions: POINTS.map((pts, i) => {
      const q = c.questions?.[i];
      if (!q || !Array.isArray(q.options) || q.options.length < 4) return null;
      const opts = q.options.slice(0, 4).map((o) => String(o).slice(0, 160));
      const ci = Number.isInteger(q.correct) && q.correct >= 0 && q.correct < 4 ? q.correct : null;
      if (ci === null || new Set(opts.map((o) => o.toLowerCase())).size < 4) return null;
      const order = shuffle([0, 1, 2, 3]);
      return {
        points: pts,
        question: String(q.question).slice(0, 400),
        options: order.map((k) => opts[k]),
        correct: order.indexOf(ci),
        explanation: String(q.explanation || "").slice(0, 300),
      };
    }),
  }));

  const broken = categories.reduce((n, c) => n + c.questions.filter((q) => !q).length, 0);
  if (categories.length < nCat || broken > 2) {
    return json({ error: "The questions didn't come out right. Please try again." }, 502);
  }
  // Fill any single broken slot with a free-points card rather than failing the whole game
  categories.forEach((c) =>
    c.questions.forEach((q, i) => {
      if (!q) c.questions[i] = { points: POINTS[i], free: true, question: "Free points! Tell the class one new English word you learned this week.", options: [], correct: -1, explanation: "" };
    })
  );

  return json({
    level,
    createdAt: new Date().toISOString(),
    settings: { vocabulary: wantVocab, grammar: wantGrammar, grammarTopics: grammar, vocabTopics: vocab, extraTopic: extra },
    categories,
  });
}
