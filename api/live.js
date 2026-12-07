// Live poll and word cloud.
// Truth lives in Upstash Redis (votes are counted atomically, so none are lost
// when a whole class answers at once). The current question is also copied to
// Vercel's Runtime Cache so students' phones can check it without using Redis.

import { Redis } from "@upstash/redis";
import { getCache } from "@vercel/functions";

const redis = new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN });
const cache = getCache({ namespace: "live" });

const TTL = 60 * 60 * 10; // rooms last 10 hours
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_RE = /^[A-Z2-9]{5}$/;
const ID_RE = /^[a-z0-9]{8,40}$/i;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const rnd = (n, chars) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => chars[b % chars.length]).join("");
const k = (code, ...parts) => ["live", code, ...parts].join(":");

function cleanQuestion(q) {
  const type = q?.type === "cloud" ? "cloud" : "poll";
  const question = String(q?.question || "").trim().slice(0, 300);
  if (!question) return null;
  const out = { type, question };
  if (type === "poll") {
    out.options = (Array.isArray(q.options) ? q.options : []).map((o) => String(o).trim().slice(0, 120)).filter(Boolean).slice(0, 6);
    if (out.options.length < 2) return null;
  } else {
    out.perStudent = [1, 2, 3].includes(Number(q.perStudent)) ? Number(q.perStudent) : 3;
  }
  return out;
}

const publicState = (s) => ({ qid: s.qid, type: s.type, question: s.question, options: s.options, perStudent: s.perStudent, open: s.open });

async function loadRoom(code) {
  const s = await redis.get(k(code, "room"));
  return s || null;
}
async function saveRoom(code, room) {
  await redis.set(k(code, "room"), room, { ex: TTL });
  try { await cache.set(k(code, "pub"), publicState(room), { ttl: TTL }); } catch {}
}

// A word is shown as typed (first spelling wins) but counted case-insensitively
const normWord = (w) => String(w || "").replace(/\s+/g, " ").trim().slice(0, 40);

async function results(code, room) {
  const p = redis.pipeline();
  p.scard(k(code, room.qid, "people"));
  p.hgetall(k(code, room.qid, "count"));
  if (room.type === "cloud") { p.hgetall(k(code, room.qid, "label")); p.smembers(k(code, room.qid, "hidden")); }
  const [people, count, label, hidden] = await p.exec();
  const c = count || {};
  if (room.type === "poll") {
    return { people: people || 0, votes: room.options.map((_, i) => Number(c[i] || 0)) };
  }
  const hide = new Set(hidden || []);
  const words = Object.entries(c)
    .filter(([w]) => !hide.has(w))
    .map(([w, n]) => ({ key: w, text: (label || {})[w] || w, n: Number(n) }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 80);
  return { people: people || 0, words, hidden: hide.size };
}

export async function GET(request) {
  const code = (new URL(request.url).searchParams.get("code") || "").toUpperCase();
  if (!CODE_RE.test(code)) return json({ error: "bad code" }, 400);
  let pub = null;
  try { pub = await cache.get(k(code, "pub")); } catch {}
  if (!pub) {
    const room = await loadRoom(code);
    if (!room) return json({ error: "not found" }, 404);
    pub = publicState(room);
    try { await cache.set(k(code, "pub"), pub, { ttl: TTL }); } catch {}
  }
  return json(pub);
}

export async function POST(request) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "Bad request" }, 400); }
  const code = String(b.code || "").toUpperCase();

  // ---------- Teacher starts a room ----------
  if (b.action === "create") {
    const q = cleanQuestion(b.question);
    if (!q) return json({ error: "Write a question (and at least two options for a poll)." }, 400);
    let newCode;
    for (let i = 0; i < 5; i++) {
      const c = rnd(5, ALPHABET);
      if (await redis.set(k(c, "room"), { reserved: true }, { nx: true, ex: 60 })) { newCode = c; break; }
    }
    if (!newCode) return json({ error: "Please try again." }, 503);
    const room = { key: rnd(24, ALPHABET + "abcdefghjkmnpqrstuvwxyz"), qid: 1, ...q, open: true };
    await saveRoom(newCode, room);
    return json({ code: newCode, key: room.key, ...publicState(room) });
  }

  if (!CODE_RE.test(code)) return json({ error: "Check the code." }, 400);
  const room = await loadRoom(code);
  if (!room || room.reserved) return json({ error: "This activity has ended or the code is wrong." }, 404);

  // ---------- Students ----------
  if (b.action === "vote" || b.action === "words") {
    if (!ID_RE.test(String(b.device || ""))) return json({ error: "Bad request" }, 400);
    if (Number(b.qid) !== room.qid) return json({ error: "The teacher has moved to a new question.", moved: true }, 409);
    if (!room.open) return json({ error: "Answers are closed for this question." }, 403);

    if (b.action === "vote") {
      if (room.type !== "poll") return json({ error: "Bad request" }, 400);
      const choice = Number(b.choice);
      if (!Number.isInteger(choice) || choice < 0 || choice >= room.options.length) return json({ error: "Bad request" }, 400);
      const first = await redis.sadd(k(code, room.qid, "people"), b.device);
      if (!first) return json({ error: "You have already answered this question.", already: true }, 409);
      const p = redis.pipeline();
      p.hincrby(k(code, room.qid, "count"), String(choice), 1);
      p.expire(k(code, room.qid, "people"), TTL);
      p.expire(k(code, room.qid, "count"), TTL);
      await p.exec();
      return json({ ok: true });
    }

    // word cloud
    if (room.type !== "cloud") return json({ error: "Bad request" }, 400);
    const words = (Array.isArray(b.words) ? b.words : [b.words]).map(normWord).filter(Boolean).slice(0, room.perStudent);
    if (!words.length) return json({ error: "Write something first." }, 400);
    const used = Number(await redis.hincrby(k(code, room.qid, "sent"), b.device, words.length));
    if (used > room.perStudent) {
      await redis.hincrby(k(code, room.qid, "sent"), b.device, -words.length);
      return json({ error: `You can send ${room.perStudent} answer${room.perStudent > 1 ? "s" : ""} for this question.`, left: Math.max(0, room.perStudent - (used - words.length)) }, 409);
    }
    const p = redis.pipeline();
    p.sadd(k(code, room.qid, "people"), b.device);
    for (const w of words) {
      const key = w.toLocaleLowerCase("en");
      p.hincrby(k(code, room.qid, "count"), key, 1);
      p.hsetnx(k(code, room.qid, "label"), key, w);
    }
    for (const part of ["people", "count", "label", "sent"]) p.expire(k(code, room.qid, part), TTL);
    await p.exec();
    return json({ ok: true, left: room.perStudent - used });
  }

  // ---------- Teacher (needs the room key) ----------
  if (typeof b.key !== "string" || b.key !== room.key) return json({ error: "Not allowed" }, 403);

  if (b.action === "results") return json({ ...publicState(room), ...(await results(code, room)) });

  if (b.action === "question") {
    const q = cleanQuestion(b.question);
    if (!q) return json({ error: "Write a question (and at least two options for a poll)." }, 400);
    const next = { key: room.key, qid: room.qid + 1, ...q, open: true };
    await saveRoom(code, next);
    return json(publicState(next));
  }

  if (b.action === "open") {
    room.open = !!b.open;
    await saveRoom(code, room);
    return json(publicState(room));
  }

  if (b.action === "clear") {
    await redis.del(...["people", "count", "label", "sent", "hidden"].map((p) => k(code, room.qid, p)));
    return json({ ok: true });
  }

  if (b.action === "hide") {
    const w = String(b.word || "").slice(0, 60);
    if (!w) return json({ error: "Bad request" }, 400);
    const p = redis.pipeline();
    if (b.undo) p.srem(k(code, room.qid, "hidden"), w); else p.sadd(k(code, room.qid, "hidden"), w);
    p.expire(k(code, room.qid, "hidden"), TTL);
    await p.exec();
    return json({ ok: true });
  }

  return json({ error: "Unknown action" }, 400);
}
