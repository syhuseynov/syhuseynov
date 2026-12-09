// Live classroom questions: poll, scale, word cloud, open answers, quiz, Q&A.
// Truth lives in Upstash Redis (counts are atomic, so nothing is lost when a
// whole class answers at once). The current question is also copied to Vercel's
// Runtime Cache so students' phones can check it without using Redis.

import { Redis } from "@upstash/redis";
import { getCache } from "@vercel/functions";

const redis = new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN });
const cache = getCache({ namespace: "live" });

const TTL = 60 * 60 * 10; // rooms last 10 hours
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_RE = /^[A-Z2-9]{5}$/;
const ID_RE = /^[a-z0-9]{8,40}$/i;
const TYPES = ["poll", "scale", "cloud", "open", "quiz", "qa"];

function isTeacher(key) {
  const real = process.env.TEACHER_KEY || "";
  if (!real || typeof key !== "string" || key.length !== real.length) return false;
  let diff = 0;
  for (let i = 0; i < real.length; i++) diff |= real.charCodeAt(i) ^ key.charCodeAt(i);
  return diff === 0;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const rnd = (n, chars) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => chars[b % chars.length]).join("");
const k = (code, ...parts) => ["live", code, ...parts].join(":");
const str = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function cleanQuestion(q) {
  const type = TYPES.includes(q?.type) ? q.type : "poll";
  const question = str(q?.question, 300);
  if (!question) return null;
  const out = { type, question };
  if (type === "poll" || type === "quiz") {
    out.options = (Array.isArray(q.options) ? q.options : []).map((o) => str(o, 120)).filter(Boolean).slice(0, 6);
    if (out.options.length < 2) return null;
  }
  if (type === "poll") out.multi = !!q.multi;
  if (type === "quiz") {
    out.correct = Number(q.correct);
    if (!Number.isInteger(out.correct) || out.correct < 0 || out.correct >= out.options.length) return null;
    out.seconds = [10, 15, 20, 30, 45, 60].includes(Number(q.seconds)) ? Number(q.seconds) : 20;
  }
  if (type === "scale") {
    out.max = Number(q.max) === 10 ? 10 : 5;
    out.minLabel = str(q.minLabel, 40);
    out.maxLabel = str(q.maxLabel, 40);
  }
  if (type === "cloud" || type === "open") out.perStudent = [1, 2, 3].includes(Number(q.perStudent)) ? Number(q.perStudent) : type === "cloud" ? 3 : 1;
  return out;
}

const PUBLIC = ["qid", "type", "question", "options", "multi", "max", "minLabel", "maxLabel", "perStudent", "seconds", "startedAt", "revealed", "open"];
const publicState = (r) => Object.fromEntries(PUBLIC.filter((f) => r[f] !== undefined).map((f) => [f, r[f]]));

async function loadRoom(code) { return (await redis.get(k(code, "room"))) || null; }
async function saveRoom(code, room) {
  await redis.set(k(code, "room"), room, { ex: TTL });
  try { await cache.set(k(code, "pub"), publicState(room), { ttl: TTL }); } catch {}
}
function newQuestionState(room, q, qid) {
  const next = { key: room.key, qid, ...q, open: true };
  if (q.type === "quiz") { next.startedAt = Date.now(); next.revealed = false; }
  return next;
}
async function storeDef(code, room) {
  const { key, ...def } = room;
  await redis.set(k(code, "q", room.qid), def, { ex: TTL });
}

// ---------- Q&A list (also cached for phones) ----------
async function qaList(code, qid) {
  const p = redis.pipeline();
  p.hgetall(k(code, qid, "qa"));
  p.zrange(k(code, qid, "qavotes"), 0, -1, { withScores: true });
  p.smembers(k(code, qid, "hidden"));
  p.smembers(k(code, qid, "answered"));
  const [items, votes, hidden, answered] = await p.exec();
  const v = {};
  for (let i = 0; i < (votes || []).length; i += 2) v[String(votes[i])] = Number(votes[i + 1]);
  const hide = new Set((hidden || []).map(String)), done = new Set((answered || []).map(String));
  return Object.entries(items || {})
    .filter(([id]) => !hide.has(id))
    .map(([id, raw]) => { const it = typeof raw === "string" ? JSON.parse(raw) : raw; return { id, text: it.text, t: it.t, votes: v[id] || 0, answered: done.has(id) }; })
    .sort((a, b) => (a.answered - b.answered) || (b.votes - a.votes) || (a.t - b.t));
}
async function refreshQaCache(code, qid) {
  const list = await qaList(code, qid);
  try { await cache.set(k(code, qid, "qapub"), list, { ttl: TTL }); } catch {}
  return list;
}

// ---------- results for the board ----------
async function results(code, r, full = false) {
  const q = r.qid;
  if (r.type === "qa") { const list = await qaList(code, q); return { people: list.length, items: list }; }
  if (r.type === "open") {
    const p = redis.pipeline();
    p.scard(k(code, q, "people"));
    p.lrange(k(code, q, "texts"), 0, -1);
    p.smembers(k(code, q, "hidden"));
    const [people, texts, hidden] = await p.exec();
    const hide = new Set(hidden || []);
    const items = (texts || []).map((x) => (typeof x === "string" ? JSON.parse(x) : x)).filter((x) => !hide.has(x.id)).reverse();
    return { people: people || 0, items: full ? items : items.slice(0, 60), hidden: hide.size };
  }
  const p = redis.pipeline();
  p.scard(k(code, q, "people"));
  p.hgetall(k(code, q, "count"));
  if (r.type === "cloud") { p.hgetall(k(code, q, "label")); p.smembers(k(code, q, "hidden")); }
  const [people, count, label, hidden] = await p.exec();
  const c = count || {};
  if (r.type === "poll" || r.type === "quiz") {
    const out = { people: people || 0, votes: r.options.map((_, i) => Number(c[i] || 0)) };
    if (r.type === "quiz" && (r.revealed || full)) out.correct = r.correct;
    return out;
  }
  if (r.type === "scale") {
    const votes = Array.from({ length: r.max }, (_, i) => Number(c[i + 1] || 0));
    const n = votes.reduce((a, b) => a + b, 0);
    const avg = n ? votes.reduce((s, v, i) => s + v * (i + 1), 0) / n : null;
    return { people: people || 0, votes, average: avg };
  }
  const hide = new Set(hidden || []);
  const words = Object.entries(c).filter(([w]) => !hide.has(w))
    .map(([w, n]) => ({ key: w, text: (label || {})[w] || w, n: Number(n) }))
    .sort((a, b) => b.n - a.n).slice(0, full ? 1000 : 80);
  return { people: people || 0, words, hidden: hide.size };
}

async function leaderboard(code, limit = 10) {
  const flat = await redis.zrange(k(code, "score"), 0, limit - 1, { rev: true, withScores: true });
  const ids = [], scores = [];
  for (let i = 0; i < (flat || []).length; i += 2) { ids.push(String(flat[i])); scores.push(Number(flat[i + 1])); }
  if (!ids.length) return [];
  const names = await redis.hmget(k(code, "names"), ...ids);
  return ids.map((id, i) => ({ name: (names && names[id]) || "Player", score: scores[i] }));
}

// ---------- GET: phones read the current question (from the cache) ----------
export async function GET(request) {
  const url = new URL(request.url);
  const code = (url.searchParams.get("code") || "").toUpperCase();
  if (!CODE_RE.test(code)) return json({ error: "bad code" }, 400);
  let pub = null;
  try { pub = await cache.get(k(code, "pub")); } catch {}
  if (!pub) {
    const room = await loadRoom(code);
    if (!room || room.reserved) return json({ error: "not found" }, 404);
    pub = publicState(room);
    try { await cache.set(k(code, "pub"), pub, { ttl: TTL }); } catch {}
  }
  const out = { ...pub, now: Date.now() };
  if (pub.type === "qa" && url.searchParams.get("qa")) {
    let list = null;
    try { list = await cache.get(k(code, pub.qid, "qapub")); } catch {}
    out.items = list || [];
  }
  return json(out);
}

// ---------- POST ----------
export async function POST(request) {
  let b;
  try { b = await request.json(); } catch { return json({ error: "Bad request" }, 400); }
  const code = String(b.code || "").toUpperCase();

  // ---------- Saved question sets ----------
  // Anyone can save a set and gets a short set key for it. The set key opens,
  // edits and deletes that one set. The teacher key (TEACHER_KEY) sees all sets.
  if (["sets", "openSet", "saveSet", "deleteSet"].includes(b.action)) {
    const SETS = "live:sets", KEYS = "live:setkeys";
    const admin = isTeacher(b.teacherKey);
    const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);
    const setKey = String(b.setKey || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    async function newKey(id) {
      for (let i = 0; i < 8; i++) {
        const key = rnd(6, ALPHABET);
        if (await redis.hsetnx(KEYS, key, id)) return key;
      }
      throw new Error("no key");
    }
    async function byKey(key) {
      if (!/^[A-Z2-9]{6}$/.test(key)) return null;
      const id = await redis.hget(KEYS, key);
      if (!id) return null;
      const v = await redis.hget(SETS, String(id));
      return v ? { id: String(id), ...parse(v) } : null;
    }

    if (b.action === "sets") {
      if (!admin) return json({ error: "That key isn't right." }, 401);
      const all = (await redis.hgetall(SETS)) || {};
      const sets = [];
      for (const [id, v] of Object.entries(all)) {
        const set = { id, ...parse(v) };
        if (!set.key) { set.key = await newKey(id); const { id: _, ...rest } = set; await redis.hset(SETS, { [id]: JSON.stringify(rest) }); }
        sets.push(set);
      }
      sets.sort((x, y) => (y.updated || 0) - (x.updated || 0));
      return json({ sets });
    }

    if (b.action === "openSet") {
      const set = await byKey(setKey);
      if (!set) return json({ error: "No set has that key. Check the letters and try again." }, 404);
      return json({ set });
    }

    if (b.action === "saveSet") {
      const title = str(b.title, 80) || "Untitled set";
      const questions = (Array.isArray(b.questions) ? b.questions : []).slice(0, 40).map(cleanQuestion).filter(Boolean);
      if (!questions.length) return json({ error: "Add at least one finished question before saving." }, 400);
      let id = null, key = null;
      if (b.id && /^s[a-z0-9]{6,20}$/.test(String(b.id))) {
        const old = await redis.hget(SETS, String(b.id));
        if (old) {
          const o = parse(old);
          if (admin || (o.key && o.key === setKey)) { id = String(b.id); key = o.key || null; }
          else return json({ error: "Only the person with this set's key can change it. Use “Save as new” instead." }, 403);
        }
      }
      if (!id) id = "s" + rnd(10, "abcdefghjkmnpqrstuvwxyz23456789");
      if (!key) key = await newKey(id);
      await redis.hset(SETS, { [id]: JSON.stringify({ title, questions, updated: Date.now(), key }) });
      return json({ id, key, title, count: questions.length });
    }

    if (b.action === "deleteSet") {
      const v = await redis.hget(SETS, String(b.id || ""));
      if (!v) return json({ ok: true });
      const o = parse(v);
      if (!admin && !(o.key && o.key === setKey)) return json({ error: "Only the person with this set's key can delete it." }, 403);
      const p = redis.pipeline();
      p.hdel(SETS, String(b.id));
      if (o.key) p.hdel(KEYS, o.key);
      await p.exec();
      return json({ ok: true });
    }
  }

  // Teacher starts a room
  if (b.action === "create") {
    const q = cleanQuestion(b.question);
    if (!q) return json({ error: "Check the first question: it needs text (and options where needed)." }, 400);
    let newCode;
    for (let i = 0; i < 5; i++) {
      const c = rnd(5, ALPHABET);
      if (await redis.set(k(c, "room"), { reserved: true }, { nx: true, ex: 60 })) { newCode = c; break; }
    }
    if (!newCode) return json({ error: "Please try again." }, 503);
    const room = newQuestionState({ key: rnd(24, ALPHABET + "abcdefghjkmnpqrstuvwxyz") }, q, 1);
    await saveRoom(newCode, room);
    await storeDef(newCode, room);
    return json({ code: newCode, key: room.key, ...publicState(room) });
  }

  if (!CODE_RE.test(code)) return json({ error: "Check the code." }, 400);
  const room = await loadRoom(code);
  if (!room || room.reserved) return json({ error: "This activity has ended or the code is wrong." }, 404);
  const qid = room.qid;
  const device = String(b.device || "");

  // ---------- Students ----------
  const studentActions = ["vote", "words", "text", "ask", "upvote", "name", "me"];
  if (studentActions.includes(b.action)) {
    if (!ID_RE.test(device)) return json({ error: "Bad request" }, 400);

    if (b.action === "name") {
      const name = str(b.name, 20);
      if (name.length < 1) return json({ error: "Write a nickname." }, 400);
      await redis.hset(k(code, "names"), { [device]: name });
      await redis.expire(k(code, "names"), TTL);
      return json({ ok: true, name });
    }

    if (b.action === "me") {
      if (room.type !== "quiz") return json({ error: "Bad request" }, 400);
      const p = redis.pipeline();
      p.hget(k(code, qid, "ans"), device);
      p.hget(k(code, qid, "pts"), device);
      p.zscore(k(code, "score"), device);
      p.zrevrank(k(code, "score"), device);
      const [ans, pts, total, rank] = await p.exec();
      return json({
        answered: ans !== null && ans !== undefined, choice: ans === null || ans === undefined ? null : Number(ans),
        correct: room.revealed ? room.correct : undefined, points: Number(pts || 0), total: Number(total || 0),
        rank: rank === null || rank === undefined ? null : Number(rank) + 1,
      });
    }

    if (Number(b.qid) !== qid) return json({ error: "The teacher has moved to a new question.", moved: true }, 409);

    if (b.action === "upvote") {
      if (room.type !== "qa") return json({ error: "Bad request" }, 400);
      const id = str(b.id, 20);
      if (!(await redis.hexists(k(code, qid, "qa"), id))) return json({ error: "Not found" }, 404);
      const first = await redis.sadd(k(code, qid, "qavoted"), `${device}:${id}`);
      if (!first) return json({ error: "You already liked this question.", already: true }, 409);
      const p = redis.pipeline();
      p.zincrby(k(code, qid, "qavotes"), 1, id);
      p.expire(k(code, qid, "qavoted"), TTL); p.expire(k(code, qid, "qavotes"), TTL);
      await p.exec();
      return json({ ok: true, items: await refreshQaCache(code, qid) });
    }

    if (!room.open) return json({ error: "Answers are closed for this question." }, 403);

    if (b.action === "ask") {
      if (room.type !== "qa") return json({ error: "Bad request" }, 400);
      const text = str(b.text, 280);
      if (text.length < 3) return json({ error: "Write your question first." }, 400);
      const asked = Number(await redis.hincrby(k(code, qid, "sent"), device, 1));
      if (asked > 5) { await redis.hincrby(k(code, qid, "sent"), device, -1); return json({ error: "You can send up to 5 questions." }, 409); }
      const id = "i" + rnd(8, "abcdefghjkmnpqrstuvwxyz23456789");
      const p = redis.pipeline();
      p.hset(k(code, qid, "qa"), { [id]: JSON.stringify({ text, t: Date.now() }) });
      p.sadd(k(code, qid, "people"), device);
      for (const part of ["qa", "sent", "people"]) p.expire(k(code, qid, part), TTL);
      await p.exec();
      return json({ ok: true, id, items: await refreshQaCache(code, qid) });
    }

    if (b.action === "text") {
      if (room.type !== "open") return json({ error: "Bad request" }, 400);
      const text = str(b.text, 280);
      if (!text) return json({ error: "Write your answer first." }, 400);
      const used = Number(await redis.hincrby(k(code, qid, "sent"), device, 1));
      if (used > room.perStudent) { await redis.hincrby(k(code, qid, "sent"), device, -1); return json({ error: `You can send ${room.perStudent} answer${room.perStudent > 1 ? "s" : ""}.` }, 409); }
      const p = redis.pipeline();
      p.rpush(k(code, qid, "texts"), JSON.stringify({ id: "i" + rnd(8, "abcdefghjkmnpqrstuvwxyz23456789"), text, t: Date.now() }));
      p.sadd(k(code, qid, "people"), device);
      for (const part of ["texts", "sent", "people"]) p.expire(k(code, qid, part), TTL);
      await p.exec();
      return json({ ok: true, left: room.perStudent - used });
    }

    if (b.action === "words") {
      if (room.type !== "cloud") return json({ error: "Bad request" }, 400);
      const words = (Array.isArray(b.words) ? b.words : [b.words]).map((w) => str(w, 40)).filter(Boolean).slice(0, room.perStudent);
      if (!words.length) return json({ error: "Write something first." }, 400);
      const used = Number(await redis.hincrby(k(code, qid, "sent"), device, words.length));
      if (used > room.perStudent) {
        await redis.hincrby(k(code, qid, "sent"), device, -words.length);
        return json({ error: `You can send ${room.perStudent} answer${room.perStudent > 1 ? "s" : ""} for this question.` }, 409);
      }
      const p = redis.pipeline();
      p.sadd(k(code, qid, "people"), device);
      for (const w of words) { const key = w.toLocaleLowerCase("en"); p.hincrby(k(code, qid, "count"), key, 1); p.hsetnx(k(code, qid, "label"), key, w); }
      for (const part of ["people", "count", "label", "sent"]) p.expire(k(code, qid, part), TTL);
      await p.exec();
      return json({ ok: true, left: room.perStudent - used });
    }

    // vote: poll (one or several), scale, quiz
    if (b.action === "vote") {
      let picks;
      if (room.type === "scale") {
        const v = Number(b.choice);
        if (!Number.isInteger(v) || v < 1 || v > room.max) return json({ error: "Bad request" }, 400);
        picks = [v];
      } else if (room.type === "poll" || room.type === "quiz") {
        const raw = room.type === "poll" && room.multi && Array.isArray(b.choices) ? b.choices : [b.choice];
        picks = [...new Set(raw.map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n < room.options.length);
        if (!picks.length) return json({ error: "Choose an answer." }, 400);
        if (!(room.type === "poll" && room.multi)) picks = picks.slice(0, 1);
      } else return json({ error: "Bad request" }, 400);

      let points = 0;
      if (room.type === "quiz") {
        if (room.revealed) return json({ error: "Time is up for this question." }, 403);
        const elapsed = Date.now() - room.startedAt, limit = room.seconds * 1000;
        if (elapsed > limit + 1500) return json({ error: "Time is up for this question." }, 403);
        const name = await redis.hget(k(code, "names"), device);
        if (!name) return json({ error: "Write a nickname first.", needName: true }, 409);
        if (picks[0] === room.correct) points = 500 + Math.round(500 * Math.max(0, 1 - elapsed / limit));
      }

      const first = await redis.sadd(k(code, qid, "people"), device);
      if (!first) return json({ error: "You have already answered this question.", already: true }, 409);
      const p = redis.pipeline();
      for (const c of picks) p.hincrby(k(code, qid, "count"), String(c), 1);
      if (room.type === "quiz") {
        p.hset(k(code, qid, "ans"), { [device]: picks[0] });
        p.hset(k(code, qid, "pts"), { [device]: points });
        p.zincrby(k(code, "score"), points, device);
        for (const part of ["ans", "pts"]) p.expire(k(code, qid, part), TTL);
        p.expire(k(code, "score"), TTL);
      }
      p.expire(k(code, qid, "people"), TTL); p.expire(k(code, qid, "count"), TTL);
      await p.exec();
      return json({ ok: true });
    }
  }

  // ---------- Teacher (needs the room key) ----------
  if (typeof b.key !== "string" || b.key !== room.key) return json({ error: "Not allowed" }, 403);

  if (b.action === "results") {
    const out = { ...publicState(room), now: Date.now(), ...(await results(code, room)) };
    return json(out);
  }

  if (b.action === "question") {
    const q = cleanQuestion(b.question);
    if (!q) return json({ error: "The question needs text (and options where needed)." }, 400);
    const next = newQuestionState(room, q, qid + 1);
    await saveRoom(code, next);
    await storeDef(code, next);
    return json(publicState(next));
  }

  if (b.action === "open") { room.open = !!b.open; await saveRoom(code, room); return json(publicState(room)); }

  if (b.action === "reveal") {
    if (room.type !== "quiz") return json({ error: "Bad request" }, 400);
    room.revealed = true; room.open = false;
    await saveRoom(code, room); await storeDef(code, room);
    return json({ ...publicState(room), correct: room.correct });
  }

  if (b.action === "restart") { // quiz: start the timer again
    if (room.type !== "quiz") return json({ error: "Bad request" }, 400);
    room.startedAt = Date.now(); room.revealed = false; room.open = true;
    await saveRoom(code, room);
    return json(publicState(room));
  }

  if (b.action === "leaderboard") return json({ top: await leaderboard(code, Math.min(50, Number(b.limit) || 10)) });

  if (b.action === "clear") {
    const parts = ["people", "count", "label", "sent", "hidden", "texts", "qa", "qavotes", "qavoted", "answered"];
    if (room.type === "quiz") {
      const pts = (await redis.hgetall(k(code, qid, "pts"))) || {};
      const p = redis.pipeline();
      for (const [dev, n] of Object.entries(pts)) p.zincrby(k(code, "score"), -Number(n), dev);
      await p.exec();
      parts.push("ans", "pts");
      room.startedAt = Date.now(); room.revealed = false; room.open = true;
      await saveRoom(code, room);
    }
    await redis.del(...parts.map((p) => k(code, qid, p)));
    if (room.type === "qa") await refreshQaCache(code, qid);
    return json({ ok: true });
  }

  if (b.action === "hide") {
    const w = str(b.word ?? b.id, 60);
    if (!w) return json({ error: "Bad request" }, 400);
    const p = redis.pipeline();
    if (b.undo) p.srem(k(code, qid, "hidden"), w); else p.sadd(k(code, qid, "hidden"), w);
    p.expire(k(code, qid, "hidden"), TTL);
    await p.exec();
    if (room.type === "qa") await refreshQaCache(code, qid);
    return json({ ok: true });
  }

  if (b.action === "answered") {
    const id = str(b.id, 20);
    const p = redis.pipeline();
    if (b.undo) p.srem(k(code, qid, "answered"), id); else p.sadd(k(code, qid, "answered"), id);
    p.expire(k(code, qid, "answered"), TTL);
    await p.exec();
    return json({ ok: true, items: await refreshQaCache(code, qid) });
  }

  if (b.action === "export") {
    const out = [];
    for (let i = 1; i <= qid; i++) {
      const def = i === qid ? room : await redis.get(k(code, "q", i));
      if (!def || def.reserved) continue;
      out.push({ ...publicState({ ...def, qid: i }), correct: def.correct, ...(await results(code, { ...def, qid: i }, true)) });
    }
    return json({ questions: out, leaderboard: await leaderboard(code, 200) });
  }

  return json({ error: "Unknown action" }, 400);
}
