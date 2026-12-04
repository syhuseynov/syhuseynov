// Keeps the classroom screen and the phone controller in sync.
// A "room" holds which deck is open and which slide is showing.

import { getCache } from "@vercel/functions";

const cache = getCache({ namespace: "present" });
const TTL = 60 * 60 * 8; // rooms last 8 hours
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const CODE_RE = /^[A-Z2-9]{5}$/;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function randomString(len, chars) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function publicState(s) {
  return { deck: s.deck, title: s.title, slide: s.slide, total: s.total, v: s.v };
}

function validDeck(deck) {
  return typeof deck === "string" && /^\/?files\/[\w\-./]+\.pdf$/i.test(deck) && !deck.includes("..");
}

export async function GET(request) {
  const code = (new URL(request.url).searchParams.get("code") || "").toUpperCase();
  if (!CODE_RE.test(code)) return json({ error: "bad code" }, 400);
  const state = await cache.get(`room:${code}`);
  if (!state) return json({ error: "not found" }, 404);
  return json(publicState(state));
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad request" }, 400);
  }

  if (body.action === "create") {
    if (!validDeck(body.deck)) return json({ error: "bad deck" }, 400);
    const code = randomString(5, ALPHABET);
    const key = randomString(24, ALPHABET + "abcdefghjkmnpqrstuvwxyz");
    const state = {
      deck: body.deck,
      title: String(body.title || "").slice(0, 200),
      slide: 1,
      total: 0,
      key,
      v: Date.now(),
    };
    await cache.set(`room:${code}`, state, { ttl: TTL, name: "present-room" });
    return json({ code, key, ...publicState(state) });
  }

  if (body.action === "set") {
    const code = String(body.code || "").toUpperCase();
    if (!CODE_RE.test(code) || typeof body.key !== "string") return json({ error: "bad request" }, 400);
    const slide = Math.max(1, Math.floor(Number(body.slide) || 1));
    const total = Math.max(0, Math.floor(Number(body.total) || 0));

    let state = await cache.get(`room:${code}`);
    if (state && state.key !== body.key) return json({ error: "not allowed" }, 403);
    if (!state) {
      // Room was cleared from the cache; the controller still has the key, so rebuild it.
      if (!validDeck(body.deck)) return json({ error: "not found" }, 404);
      state = { deck: body.deck, title: String(body.title || "").slice(0, 200), key: body.key };
    }
    state = { ...state, slide, total, v: Date.now() };
    await cache.set(`room:${code}`, state, { ttl: TTL, name: "present-room" });
    return json(publicState(state));
  }

  return json({ error: "unknown action" }, 400);
}
