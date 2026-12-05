/* Open university profile page: /open-university?id=<id> */
(function () {
  const DATA = window.OPEN_UNIVERSITIES || [];
  const COLORS = { "Africa & Arab countries": "#ffd54a", "Americas": "#3fd8b9", "Asia": "#9fb0ff", "Europe": "#ff8f70" };
  const main = document.getElementById("ou-profile");
  const id = new URLSearchParams(location.search).get("id");
  const i = DATA.findIndex(u => u.id === id);

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const host = u => u.website.replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
  const link = u => "/open-university?id=" + encodeURIComponent(u.id);

  if (i < 0) {
    main.innerHTML = `<section class="page-head"><p class="ou-back"><a href="/open-universities">← Back to the globe</a></p>
      <h1>Not found</h1><p>This university is not in the list. Pick one from the globe.</p></section>`;
    return;
  }

  const u = DATA[i];
  const prev = DATA[(i - 1 + DATA.length) % DATA.length];
  const next = DATA[(i + 1) % DATA.length];
  document.title = `${u.name} · Open Universities · Sema Yıldız Huseynov`;

  let motto = u.motto ? esc(u.motto) : (u.mottoNote ? esc(u.mottoNote) : "Not stated in the book.");
  if (u.vision) motto += `<br><span class="ou-muted">Vision: ${esc(u.vision)}</span>`;

  const rows = [
    ["Founded", u.founded],
    ["Mission and aim", u.mission],
    ["Students", u.students],
    ["Faculties and centres", u.units],
    ["Programmes", u.programs],
    ["Openness", u.openness]
  ];

  main.innerHTML = `
    <section class="page-head ou-head">
      <p class="ou-back"><a href="/open-universities">← Back to the globe</a></p>
      <span class="ou-badge" style="--c:${COLORS[u.region] || "#fff"}">${esc(u.region)}</span>
      <h1>${esc(u.name)}</h1>
      <p>${esc(u.short)}</p>
    </section>
    <div class="ou-profile">
      <article class="ou-main">
        <h2>About</h2>
        <p class="ou-long">${esc(u.long)}</p>
        <dl class="ou-facts">
          ${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}
          <div><dt>Motto</dt><dd>${motto}</dd></div>
        </dl>
        <p class="ou-cite">Source: chapter ${u.chapter}, “${esc(u.chapterTitle)}”, by ${esc(u.authors)}, in S. Mishra &amp; S. Panda (Eds.), <em>Handbook of Open Universities Around the World</em> (Routledge, 2025), pp. ${esc(u.pages)}. <a href="https://doi.org/${esc(u.doi)}" target="_blank" rel="noopener">https://doi.org/${esc(u.doi)}</a></p>
      </article>
      <aside class="card ou-side">
        <h3>${esc(u.abbr)}</h3>
        <ul>
          <li><strong>Country:</strong> ${esc(u.country)}</li>
          <li><strong>Head office:</strong> ${esc(u.city)}</li>
          <li><strong>Founded:</strong> ${esc((String(u.founded).match(/\d{4}/) || [""])[0])}</li>
          <li><strong>Website:</strong> <a href="${esc(u.website)}" target="_blank" rel="noopener">${esc(host(u))}</a></li>
        </ul>
        <a class="button ou-visit" href="${esc(u.website)}" target="_blank" rel="noopener">Visit website</a>
      </aside>
    </div>
    <nav class="ou-pager" aria-label="Other universities">
      <a href="${link(prev)}">← ${esc(prev.name)}</a>
      <a href="${link(next)}">${esc(next.name)} →</a>
    </nav>`;
})();
