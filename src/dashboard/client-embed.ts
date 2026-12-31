/*
 * Dashboard UI for the "Embed" button of a published page: Markdown or HTML
 * that shows one of the repository's SVG charts elsewhere, linked back to this
 * page. Concatenated into the same inline script as CLIENT_UI (client.ts), so
 * it uses its helpers and state; the snippet itself is built in client-logic.ts.
 * String.raw template: no backticks, no "${", never "</script".
 */

export const CLIENT_EMBED = String.raw`
const embed = { open: false, chart: "views", format: "markdown" };

function pressSeg(attr, value) {
  document.querySelectorAll("[" + attr + "]").forEach(function (b) {
    b.setAttribute("aria-pressed", String(b.getAttribute(attr) === value));
  });
}

function renderEmbed(repo, scope) {
  // Only a published page knows where its charts are public.
  byId("embed").hidden = data.chartBase === null;
  byId("embed").setAttribute("aria-expanded", String(embed.open));
  byId("embed-panel").hidden = !embed.open;
  if (!embed.open) return;
  // The collector draws a stars chart only once star history is stored.
  const hasStars = end !== null && scope.some(function (r) { return r.growth; });
  document.querySelector("[data-embed-chart=stars]").hidden = !hasStars;
  // Not stored, so the choice is back when a repository with stars is selected.
  const chart = !hasStars && embed.chart === "stars" ? "views" : embed.chart;
  pressSeg("data-embed-chart", chart);
  pressSeg("data-embed-format", embed.format);
  byId("embed-sub").textContent = repo ? repo.fullName + " · last 90 days" : "All tracked repositories · last 30 days";
  byId("embed-code").value = embedSnippet(embed.format, chart, repo, data.chartBase, location.href.split(/[?#]/)[0]);
  byId("embed-status").textContent = "";
}

function refreshEmbed() {
  const repo = selectedRepo();
  renderEmbed(repo, repo ? [repo] : tracked);
}

byId("embed").addEventListener("click", function () {
  embed.open = !embed.open;
  refreshEmbed();
});
["chart", "format"].forEach(function (key) {
  const attr = "data-embed-" + key;
  document.querySelectorAll("[" + attr + "]").forEach(function (b) {
    b.addEventListener("click", function () {
      embed[key] = b.getAttribute(attr);
      refreshEmbed();
    });
  });
});
byId("embed-copy").addEventListener("click", function () {
  const code = byId("embed-code"), status = byId("embed-status"), text = code.value;
  // The selection may have changed while the browser asked for permission.
  function report(message) { if (code.value === text) status.textContent = message; }
  function manual() {
    code.focus();
    code.select();
    report("Couldn't copy. The code is selected: copy it with the keyboard.");
  }
  // Missing outside https, refused inside some iframes.
  if (!navigator.clipboard) { manual(); return; }
  navigator.clipboard.writeText(text).then(function () { report("Copied"); }, manual);
});
`;
