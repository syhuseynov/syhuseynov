// Saves Jeopardy games in this browser.
const KEY = "jeopardy:games";

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}
function write(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch {
    // storage full: drop the oldest games and try again
    while (list.length > 1) { list.pop(); try { localStorage.setItem(KEY, JSON.stringify(list)); return; } catch {} }
  }
}

const POINTS = [100, 200, 300, 400, 500];

// Every category gets exactly 5 slots (100-500); an empty slot is null.
export function normalizeGame(g) {
  if (!g) return g;
  g.categories = (g.categories || []).map((c) => {
    const slots = [null, null, null, null, null];
    (c.questions || []).forEach((q, i) => {
      if (!q) return;
      let k = POINTS.indexOf(q.points);
      if (k < 0 || slots[k]) k = slots[i] === null ? i : slots.indexOf(null);
      if (k >= 0) slots[k] = { ...q, points: POINTS[k] };
    });
    return { ...c, questions: slots };
  });
  return g;
}

export function listGames() { return read(); }
export function getGame(id) { return normalizeGame(read().find((g) => g.id === id) || null); }
export function saveGame(game) {
  const id = game.id || Math.random().toString(36).slice(2, 10);
  const list = read().filter((g) => g.id !== id);
  list.unshift({ ...game, id });
  write(list.slice(0, 25));
  return id;
}
export function deleteGame(id) {
  write(read().filter((g) => g.id !== id));
  try { localStorage.removeItem("jeopardy:play:" + id); } catch {}
}
