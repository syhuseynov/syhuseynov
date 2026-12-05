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

export function listGames() { return read(); }
export function getGame(id) { return read().find((g) => g.id === id) || null; }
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
