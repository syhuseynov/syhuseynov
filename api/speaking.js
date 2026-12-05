// Speaking questions: AI writes N speaking questions, each with 3 prompts.

import { generateText, Output } from "ai";
import { z } from "zod";
import { getCache } from "@vercel/functions";

const MODEL = process.env.SPEAKING_MODEL || "openai/gpt-5";
const BACKUP = process.env.SPEAKING_BACKUP_MODEL || "openai/gpt-5-mini";
const LEVELS = ["A1", "A2", "B1", "B2", "C1"];
const THEMES = [
  "Family and friends", "Hometown and home", "Daily routine", "Free time and hobbies", "Food",
  "Travel", "Work and jobs", "School and studying", "Technology", "Environment",
  "Health and sport", "Shopping and money", "Films, music and media", "Culture and traditions",
  "Memories and experiences", "Future plans and dreams", "City life", "Opinions and debates",
];
const PER_IP_PER_HOUR = 8;
const PER_DAY = 80;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function GET() {
  return json({ levels: LEVELS, themes: THEMES });
}

const Schema = z.object({
  questions: z.array(
    z.object({
      question: z.string(),
      prompts: z.array(z.string()).describe("Exactly 3 short prompts"),
      theme: z.string().describe("The theme, 1-3 words"),
    })
  ),
});

async function underLimit(request) {
  try {
    const cache = getCache({ namespace: "speaking" });
    const ip = (request.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
    const hour = new Date().toISOString().slice(0, 13);
    const ipKey = `ip:${ip}:${hour}`, dayKey = `day:${hour.slice(0, 10)}`;
    const [a, b] = await Promise.all([cache.get(ipKey), cache.get(dayKey)]);
    if ((a || 0) >= PER_IP_PER_HOUR || (b || 0) >= PER_DAY) return false;
    await Promise.all([cache.set(ipKey, (a || 0) + 1, { ttl: 3600 }), cache.set(dayKey, (b || 0) + 1, { ttl: 86400 })]);
  } catch {}
  return true;
}

const LEVEL_GUIDE = {
  A1: "very simple, personal, concrete topics; short present-tense questions; prompts are simple wh- questions.",
  A2: "familiar everyday topics; past and future experiences; simple reasons; prompts are short wh- questions.",
  B1: "describing experiences, plans and opinions with reasons; some 'Describe a…' cue cards; prompts guide description, reasons and feelings.",
  B2: "opinions, comparisons, advantages and disadvantages, hypothetical situations; prompts push for examples and justification.",
  C1: "abstract and societal topics, evaluating, speculating, balancing views; prompts invite nuance, counter-arguments and implications.",
};

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "Bad request" }, 400); }

  const level = LEVELS.includes(body.level) ? body.level : null;
  const count = Math.round(Number(body.count));
  const themes = Array.isArray(body.themes) ? [...new Set(body.themes.map(String))].filter((t) => THEMES.includes(t)).slice(0, 12) : [];
  const extra = String(body.extraTheme || "").trim().slice(0, 120);
  if (!level) return json({ error: "Choose a level." }, 400);
  if (!(count >= 1 && count <= 30)) return json({ error: "Choose between 1 and 30 questions." }, 400);
  if (!(await underLimit(request))) return json({ error: "Too many sets were made in a short time. Please try again a bit later." }, 429);

  const prompt = [
    `Write exactly ${count} speaking questions for English learners at CEFR level ${level}.`,
    `Level guide: ${LEVEL_GUIDE[level]}`,
    themes.length || extra
      ? `Themes to use (spread the questions across them): ${[...themes, extra].filter(Boolean).join("; ")}.`
      : "Choose a varied mix of everyday themes that suit the level.",
    "Each student answers one question alone and speaks for about 2 minutes, so each question must give enough to talk about for 2 minutes at this level.",
    "Each question has exactly 3 prompts: short guiding points (max 10 words each) that help the student organise the answer and keep talking, in a logical order (e.g. describe, explain, reflect).",
    "Questions must be different from each other: no two on the same narrow topic, and vary the question type (describe, compare, give your opinion, tell about a time when…, imagine…).",
    "Use clear language at or slightly below the level so students understand the question immediately. Keep each question under 25 words.",
    "The questions are for a mixed classroom of young adult students: personal but not intrusive, nothing about religion, politics, sexuality, trauma, money worries or other sensitive topics.",
    "Theme: 1-3 words naming the theme of the question.",
  ].join("\n");

  let output;
  try {
    ({ output } = await generateText({
      model: MODEL,
      output: Output.object({ schema: Schema }),
      system: "You are an experienced EFL teacher and speaking examiner. You write clear, level-appropriate speaking tasks.",
      prompt,
      maxRetries: 1,
      providerOptions: { openai: { reasoningEffort: "low" }, gateway: { models: [BACKUP] } },
    }));
  } catch (e) {
    console.error("speaking generation failed", e);
    return json({ error: "The question writer is busy. Please try again in a minute." }, 502);
  }

  const questions = (output?.questions || [])
    .map((q) => ({
      question: String(q.question || "").trim().slice(0, 300),
      prompts: (q.prompts || []).map((p) => String(p).trim().slice(0, 160)).filter(Boolean).slice(0, 3),
      theme: String(q.theme || "").trim().slice(0, 40),
    }))
    .filter((q) => q.question)
    .slice(0, count);

  if (questions.length < Math.max(1, Math.ceil(count * 0.8))) {
    return json({ error: "The questions didn't come out right. Please try again." }, 502);
  }
  return json({ level, createdAt: new Date().toISOString(), questions });
}
