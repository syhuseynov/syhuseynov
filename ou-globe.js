/* Open Universities page: interactive globe + list.
   Data: /data/open-universities.js (window.OPEN_UNIVERSITIES). */
(function () {
  const DATA = (window.OPEN_UNIVERSITIES || []).slice();
  const REGIONS = [
    { name: "Africa & Arab countries", color: "#ffd54a", view: { lat: 2, lng: 30, altitude: 1.9 } },
    { name: "Americas", color: "#3fd8b9", view: { lat: 18, lng: -82, altitude: 2.0 } },
    { name: "Asia", color: "#9fb0ff", view: { lat: 18, lng: 98, altitude: 1.75 } },
    { name: "Europe", color: "#ff8f70", view: { lat: 44, lng: 8, altitude: 1.55 } }
  ];
  const HOME = { lat: 22, lng: 60, altitude: 2.35 };
  const colorOf = r => (REGIONS.find(x => x.name === r) || {}).color || "#ffffff";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const year = u => (String(u.founded).match(/\d{4}/) || [""])[0];
  const host = u => u.website.replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
  const profileUrl = u => "/open-university?id=" + encodeURIComponent(u.id);

  /* ---------- Region buttons (also fly the globe) ---------- */
  const legend = document.getElementById("ou-legend");
  let world = null;
  function flyTo(view) {
    if (!world) return;
    world.controls().autoRotate = false;
    world.pointOfView(view, 1400);
  }
  if (legend) {
    const all = document.createElement("button");
    all.className = "chip";
    all.type = "button";
    all.textContent = "Whole world · " + DATA.length;
    all.setAttribute("aria-pressed", "true");
    all.addEventListener("click", () => { press(all); flyTo(HOME); });
    legend.appendChild(all);
    REGIONS.forEach(r => {
      const n = DATA.filter(u => u.region === r.name).length;
      const b = document.createElement("button");
      b.className = "chip ou-region";
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.innerHTML = `<span class="ou-dot" style="background:${r.color}"></span>${esc(r.name)} · ${n}`;
      b.addEventListener("click", () => { press(b); flyTo(r.view); });
      legend.appendChild(b);
    });
  }
  function press(btn) {
    legend.querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", c === btn));
  }

  /* ---------- Globe ---------- */
  const el = document.getElementById("globe");
  function canWebGL() {
    try {
      const c = document.createElement("canvas");
      return !!(window.WebGLRenderingContext && (c.getContext("webgl") || c.getContext("experimental-webgl")));
    } catch (e) { return false; }
  }

  function tip(u) {
    return `<div class="ou-tip">
      <span class="ou-tip-region" style="--c:${colorOf(u.region)}">${esc(u.region)}</span>
      <strong>${esc(u.name)}</strong>
      <span class="ou-tip-meta">${esc(u.city)}, ${esc(u.country)} · founded ${esc(year(u))}</span>
      <span class="ou-tip-web">${esc(host(u))}</span>
      <span class="ou-tip-text">${esc(u.short)}</span>
      <span class="ou-tip-more">Click the pin for the full profile</span>
    </div>`;
  }

  function size() {
    const w = el.clientWidth;
    const h = Math.round(Math.max(380, Math.min(660, w * 0.7)));
    return { w, h };
  }

  if (el && typeof window.Globe === "function" && canWebGL()) {
    const { w, h } = size();
    world = window.Globe({ animateIn: true })(el)
      .width(w).height(h)
      .backgroundColor("rgba(0,0,0,0)")
      .showAtmosphere(true)
      .atmosphereColor("#8b9cff")
      .atmosphereAltitude(0.2)
      .showGraticules(true)
      .pointsData(DATA)
      .pointLat("lat").pointLng("lng")
      .pointColor(u => colorOf(u.region))
      .pointAltitude(0.05)
      .pointRadius(0.6)
      .pointsMerge(false)
      .pointLabel(tip)
      .onPointHover(u => {
        el.style.cursor = u ? "pointer" : "";
        world.ringsData(u ? [u] : []);
        if (u) world.controls().autoRotate = false;
      })
      .onPointClick(u => { window.location.href = profileUrl(u); })
      .ringsData([])
      .ringLat("lat").ringLng("lng")
      .ringColor(u => t => hexA(colorOf(u.region), 1 - t))
      .ringMaxRadius(4).ringPropagationSpeed(3).ringRepeatPeriod(700);

    el.__globe = world;
    const mat = world.globeMaterial();
    if (mat && mat.color) mat.color.set("#0f2160");
    if (mat && mat.emissive) { mat.emissive.set("#0a1640"); mat.emissiveIntensity = 0.35; }

    fetch("/data/countries-110m.json")
      .then(r => r.json())
      .then(topo => {
        const countries = window.topojson.feature(topo, topo.objects.countries).features
          .filter(f => f.properties && f.properties.name !== "Antarctica");
        world.polygonsData(countries)
          .polygonCapColor(() => "#28408f")
          .polygonSideColor(() => "rgba(20, 36, 100, 0.6)")
          .polygonStrokeColor(() => "#5a74d6")
          .polygonAltitude(0.008)
          .polygonLabel(() => "");
      })
      .catch(() => {});

    const controls = world.controls();
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.45;
    controls.enableDamping = true;
    controls.minDistance = 130;
    controls.maxDistance = 600;
    controls.addEventListener("start", () => { controls.autoRotate = false; });
    world.pointOfView(HOME, 0);

    let t;
    window.addEventListener("resize", () => {
      clearTimeout(t);
      t = setTimeout(() => { const s = size(); world.width(s.w).height(s.h); }, 150);
    });
  } else if (el) {
    el.classList.add("ou-noglobe");
    el.innerHTML = '<p>The 3D globe needs WebGL, which this browser has turned off. The full list is below.</p>';
  }

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, a).toFixed(2)})`;
  }

  /* ---------- List ---------- */
  const groups = document.getElementById("ou-groups");
  const search = document.getElementById("ou-search");
  function render() {
    const q = (search ? search.value : "").trim().toLowerCase();
    const match = u => !q || [u.name, u.abbr, u.country, u.city, u.founded, u.region].join(" ").toLowerCase().includes(q);
    let html = "";
    REGIONS.forEach(r => {
      const list = DATA.filter(u => u.region === r.name && match(u));
      if (!list.length) return;
      html += `<section class="ou-group"><h2><span class="ou-dot" style="background:${r.color}"></span>${esc(r.name)} <span class="ou-count">${list.length}</span></h2><div class="ou-cards">`;
      html += list.map(u => `<a class="ou-card" href="${profileUrl(u)}">
          <span class="ou-card-top"><span class="ou-card-country">${esc(u.country)}</span><span class="ou-card-year">${esc(year(u))}</span></span>
          <span class="ou-card-name">${esc(u.name)}</span>
          <span class="ou-card-text">${esc(u.short)}</span>
        </a>`).join("");
      html += "</div></section>";
    });
    groups.innerHTML = html || '<div class="empty">No matches.</div>';
  }
  if (groups) {
    render();
    if (search) search.addEventListener("input", render);
  }
})();
