/*
  ARCHIVE CONTENT
  ---------------
  To add something, copy an example block, paste it inside the right list,
  and fill it in. Only "title" is required. Everything else is optional.

  {
    title: "Name of the item",
    link: "https://...",            // a web link, or a file you upload, e.g. "files/unit3-quiz.pdf"
    date: "2026-12",                // any format you like
    description: "One or two lines about it.",
    tags: ["B1", "Writing"],        // used for the filter buttons
    slides: "files/slides/my-talk.pdf"  // Presentations only: a PDF you can present from your phone
  },

  Presenter notes: put a text file next to the PDF with the same name,
  ending in .notes.txt (e.g. files/slides/my-talk.notes.txt).
  Write the notes for each slide in order, with a line of three dashes
  between slides:

    Notes for slide 1
    ---
    Notes for slide 2

  Newest items can go at the top of each list.
*/

const ARCHIVE = {
  "distance-learning": [
    // Papers, chapters, talks and notes on open and distance learning.
    {
      title: "ORCID profile",
      link: "https://orcid.org/0000-0003-3479-3195",
      description: "Full list of my publications.",
      tags: ["Publications"]
    }
  ],

  "instructional-design": [
    // Instructional Design page (under Distance Learning).
  ],

  "philosophy-of-ode": [
    // Philosophy of ODE page (under Distance Learning).
  ],

  "presentations": [
    // Conference talks, workshops, seminar slides.
    {
      title: "UNED: Uygulama Modeli, Açıklık ve Sürdürülebilirlik",
      date: "Aralık 2026",
      description: "İspanya'nın uzaktan eğitim üniversitesi UNED'in uygulama modeli, açıklığı ve sürdürülebilirliği; Anadolu Üniversitesi Açıköğretim Sistemi ile karşılaştırma. UZE627 Açık ve Uzaktan Öğrenmenin Felsefesi.",
      slides: "files/slides/uned-model.pdf",
      tags: ["Uzaktan eğitim", "Açık üniversiteler"]
    }
  ],

  "student-materials": [
    // Worksheets, quizzes, listening tasks, writing guides for students.
    // For a quiz, link to "/quiz?id=QUIZ-ID" (quizzes are written in api/_quizzes.js).
    {
      title: "B1 Quiz: Past Simple or Present Perfect?",
      link: "/quiz?id=b1-past-tenses",
      description: "Six short questions. Write your name, answer, and send. You'll see your score right away.",
      tags: ["Quiz", "B1", "Grammar"]
    }
  ],

  "teacher-tools": [
    // Extra items for Teacher Tools (the three tools themselves are big buttons on the page).
  ]
};

/* ---- No need to edit below this line ---- */

(function () {
  // Mobile menu
  const toggle = document.querySelector(".menu-toggle");
  const nav = document.querySelector("nav");
  if (toggle && nav) {
    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("open");
      toggle.setAttribute("aria-expanded", open);
    });
  }

  const list = document.getElementById("items");
  if (!list) return;

  const items = ARCHIVE[list.dataset.section] || [];
  const search = document.getElementById("search");
  const chipsBox = document.getElementById("chips");
  let activeTag = null;

  const tags = [...new Set(items.flatMap(i => i.tags || []))].sort();
  if (chipsBox) {
    if (tags.length < 2) chipsBox.remove();
    else {
      ["All", ...tags].forEach(t => {
        const b = document.createElement("button");
        b.className = "chip";
        b.textContent = t;
        b.setAttribute("aria-pressed", t === "All");
        b.addEventListener("click", () => {
          activeTag = t === "All" ? null : t;
          chipsBox.querySelectorAll(".chip").forEach(c =>
            c.setAttribute("aria-pressed", c === b));
          render();
        });
        chipsBox.appendChild(b);
      });
    }
  }
  if (search && items.length < 4) search.remove();
  else if (search) search.addEventListener("input", render);

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function render() {
    const q = (search && document.body.contains(search) ? search.value : "").trim().toLowerCase();
    const shown = items.filter(i => {
      if (activeTag && !(i.tags || []).includes(activeTag)) return false;
      if (!q) return true;
      return [i.title, i.description, ...(i.tags || [])].join(" ").toLowerCase().includes(q);
    });

    if (!items.length && "hideEmpty" in list.dataset) { list.hidden = true; return; }
    if (!items.length) {
      list.innerHTML = '<div class="empty">Nothing here yet. New items will show up here.</div>';
      return;
    }
    if (!shown.length) {
      list.innerHTML = '<div class="empty">No matches.</div>';
      return;
    }

    if (list.classList.contains("decks")) { renderDecks(shown); return; }
    list.innerHTML = shown.map(i => {
      const ext = i.link && /^https?:/.test(i.link);
      const target = ext ? ' target="_blank" rel="noopener"' : "";
      const title = i.link
        ? `<a href="${esc(i.link)}"${target}>${esc(i.title)}</a>`
        : esc(i.title);
      return `<article class="item">
        <h3>${title}</h3>
        ${i.date ? `<div class="meta">${esc(i.date)}</div>` : ""}
        ${i.description ? `<p>${esc(i.description)}</p>` : ""}
        ${(i.tags || []).length ? `<div class="tags">${i.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
        ${i.link ? `<a class="open" href="${esc(i.link)}"${target}>Open</a>` : ""}
        ${i.slides ? `<a class="open" href="/${esc(i.slides.replace(/^\//, ""))}" target="_blank" rel="noopener">View slides</a>
        <a class="open" style="margin-left:1rem" href="/present?deck=${encodeURIComponent(i.slides)}">Present</a>` : ""}
      </article>`;
    }).join("");
  }

  // Presentations: one card per deck with the first slide as a cover
  function renderDecks(shown) {
    list.innerHTML = shown.map(i => {
      const pdf = i.slides ? "/" + i.slides.replace(/^\//, "") : "";
      return `<article class="deck">
        ${pdf ? `<a class="cover" href="${esc(pdf)}" target="_blank" rel="noopener" aria-label="View slides: ${esc(i.title)}">
          <canvas data-pdf="${esc(pdf)}"></canvas><span class="count" data-count-for="${esc(pdf)}"></span></a>` : ""}
        <div class="deck-body">
          ${i.date ? `<div class="meta">${esc(i.date)}</div>` : ""}
          <h3>${esc(i.title)}</h3>
          ${i.description ? `<p>${esc(i.description)}</p>` : ""}
          ${(i.tags || []).length ? `<div class="tags">${i.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
          <div class="deck-actions">
            ${pdf ? `<a class="button" href="/present?deck=${encodeURIComponent(i.slides)}">▶ Present</a>
            <a class="button ghost" href="${esc(pdf)}" target="_blank" rel="noopener">View slides</a>` : ""}
            ${i.link ? `<a class="button ghost" href="${esc(i.link)}" target="_blank" rel="noopener">Open</a>` : ""}
          </div>
        </div>
      </article>`;
    }).join("");
    drawCovers();
  }

  async function drawCovers() {
    const canvases = [...list.querySelectorAll("canvas[data-pdf]")];
    if (!canvases.length) return;
    try {
      const { loadDeck, drawPage } = await import("/present-lib.js");
      for (const c of canvases) {
        const pdf = await loadDeck(c.dataset.pdf);
        const box = c.parentElement.getBoundingClientRect();
        await drawPage(pdf, 1, c, box.width || 480, box.height || 270);
        const n = list.querySelector(`[data-count-for="${CSS.escape(c.dataset.pdf)}"]`);
        if (n) n.textContent = pdf.numPages + " slides";
        c.parentElement.classList.add("ready");
      }
    } catch (e) { console.warn("Slide covers could not be drawn:", e); }
  }

  render();
})();
