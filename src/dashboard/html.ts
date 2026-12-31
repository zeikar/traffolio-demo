import { createHash } from "node:crypto";
import type {
  AccountFile,
  DayMetrics,
  GrowthFile,
  IndexFile,
  ReferrerMonthFile,
  ReleasesFile,
  RepoStatus,
  StatusFile,
  Tracking,
} from "../types.js";
import { CLIENT_SCRIPT } from "./client.js";
import { STYLES } from "./styles.js";

export interface DashboardInput {
  index: IndexFile;
  status: StatusFile;
  /** Stored days per repository id; repos without traffic may be absent. */
  days: Record<string, ReadonlyMap<string, DayMetrics>>;
  /**
   * Where the data was read from, shown in the header of a local build. `null`
   * for a published page, which must carry no local information.
   */
  source: string | null;
  /** Per repository id; repos without the file are absent. */
  growth: Record<string, GrowthFile>;
  /** Each repository's newest referrer month file. */
  referrers: Record<string, ReferrerMonthFile>;
  releases: Record<string, ReleasesFile>;
  /** Undefined: no followers panel. */
  account: AccountFile | undefined;
  /** Extras for a published page (source null); a local page ignores them. */
  publish?: PublishOptions;
}

export interface PublishOptions {
  /** GA4 measurement ID, already validated; loads Google Analytics on the published page. */
  gaId?: string;
  /** A "Made by" link in the footer. */
  credit?: { name: string; url: string };
  /** URL prefix of the publishing repository's files, ending in "/"; turns on the Embed button. */
  chartBase?: string;
}

/** [views, uniqueViews, clones, uniqueCloners] */
export type DayTuple = [number, number, number, number];

export interface DashboardRepo {
  name: string;
  fullName: string;
  private: boolean;
  tracking: Tracking;
  stars: number;
  forks: number;
  lastError: RepoStatus["lastError"];
  /** Keyed by YYYY-MM-DD, ascending. */
  days: Record<string, DayTuple>;
  /** Stars and forks added per date (ascending); null without a growth file. */
  growth: { stars: Record<string, number>; forks: Record<string, number> } | null;
  /** Latest referrer snapshot: [referrer, count, uniques] and [path, title, count, uniques]. */
  referrers: { date: string; referrers: [string, number, number][]; paths: [string, string, number, number][] } | null;
  /** Release id -> [tag, name, publishedDate]; run date (ascending) -> release id -> cumulative downloads. */
  releases: {
    info: Record<string, [string, string, string | null]>;
    snapshots: Record<string, Record<string, number>>;
  } | null;
}

export interface DashboardData {
  dataThroughDate: string | null;
  /** See DashboardInput.source. */
  source: string | null;
  /** See PublishOptions.chartBase; null on a local page. */
  chartBase: string | null;
  /** Run date (ascending) -> followers of the account; null without stored counts. */
  followers: Record<string, number> | null;
  /** Keyed by repository id. */
  repos: Record<string, DashboardRepo>;
}

function sortedRecord<T, U>(record: Record<string, T>, map: (value: T) => U): Record<string, U> {
  const out: Record<string, U> = {};
  for (const key of Object.keys(record).sort()) out[key] = map(record[key]!);
  return out;
}

const same = <T>(value: T): T => value;

function latestSnapshot(file: ReferrerMonthFile | undefined): DashboardRepo["referrers"] {
  const date = Object.keys(file?.snapshots ?? {}).sort().at(-1);
  if (file === undefined || date === undefined) return null;
  const snap = file.snapshots[date]!;
  return {
    date,
    referrers: snap.referrers.map((r) => [r.referrer, r.count, r.uniques]),
    paths: snap.paths.map((p) => [p.path, p.title, p.count, p.uniques]),
  };
}

/** Compact, key-ordered snapshot of everything the page needs. */
export function toDashboardData(input: DashboardInput): DashboardData {
  const repos: Record<string, DashboardRepo> = {};
  const ids = Object.keys(input.index.repositories).sort((a, b) => Number(a) - Number(b));
  for (const id of ids) {
    const entry = input.index.repositories[id]!;
    const days: Record<string, DayTuple> = {};
    const stored = input.days[id];
    if (stored) {
      for (const date of [...stored.keys()].sort()) {
        const m = stored.get(date)!;
        days[date] = [m.views, m.uniqueViews, m.clones, m.uniqueCloners];
      }
    }
    repos[id] = {
      name: entry.name,
      fullName: entry.fullName,
      private: entry.private,
      tracking: entry.tracking,
      stars: entry.stars,
      forks: entry.forks,
      lastError: input.status.repositories[id]?.lastError ?? null,
      days,
      growth: input.growth[id]
        ? { stars: sortedRecord(input.growth[id].stars, same), forks: sortedRecord(input.growth[id].forks, same) }
        : null,
      referrers: latestSnapshot(input.referrers[id]),
      releases: input.releases[id]
        ? {
            info: sortedRecord(input.releases[id].releases, (r) => [r.tag, r.name, r.publishedDate] as [string, string, string | null]),
            snapshots: sortedRecord(input.releases[id].snapshots, (s) => sortedRecord(s, same)),
          }
        : null,
    };
  }
  return {
    dataThroughDate: input.status.dataThroughDate,
    source: input.source,
    chartBase: input.source === null ? (input.publish?.chartBase ?? null) : null,
    followers: input.account ? sortedRecord(input.account.followers, same) : null,
    repos,
  };
}

const JSON_ESCAPES: Record<string, string> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "&": "\\u0026",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

/**
 * JSON safe to place inside a <script> element: these characters only occur
 * inside JSON strings, where the \u escapes parse back to the same text, so
 * no repo name can close the element or start a comment.
 */
function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => JSON_ESCAPES[c]!);
}

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("base64");

/**
 * Loads gtag.js. A browser with localStorage ga_internal "1" is tagged
 * for GA's internal-traffic filter. The ID is validated to G-[A-Z0-9]+.
 */
function gaScript(gaId: string): string {
  // Re-checked here: the ID lands in a script whose hash the CSP then trusts.
  if (!/^G-[A-Z0-9]+$/.test(gaId)) throw new Error(`invalid GA4 measurement ID: ${gaId}`);
  return (
    `(function(){var s=document.createElement("script");s.async=true;s.src="https://www.googletagmanager.com/gtag/js?id=${gaId}";document.head.appendChild(s);` +
    `window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments);};gtag("js",new Date());` +
    `var internal=false;try{internal=localStorage.getItem("ga_internal")==="1";}catch(e){}` +
    `gtag("config","${gaId}",internal?{traffic_type:"internal"}:{});})();`
  );
}

/**
 * Hash-pinned CSP: the page can't load anything or run any script but ours,
 * even if escaping ever failed. Only a published page with a GA ID also
 * allows Google Analytics' script and beacons.
 */
function csp(ga: string | null): string {
  const scripts = [`'sha256-${sha256(CLIENT_SCRIPT)}'`];
  const directives = ["default-src 'none'"];
  if (ga !== null) {
    scripts.push(`'sha256-${sha256(ga)}'`, "https://*.googletagmanager.com");
    directives.push(
      // Google's tag CSP guide for Analytics without Ads features.
      "connect-src https://*.google-analytics.com https://*.analytics.google.com https://*.google.com https://*.googletagmanager.com",
      "img-src https://*.google-analytics.com https://*.googletagmanager.com",
    );
  }
  return [
    ...directives,
    `script-src ${scripts.join(" ")}`,
    `style-src 'sha256-${sha256(STYLES)}'`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

const LOCAL_NOTE =
  '<p class="note">Generated locally from <code id="source"></code> &middot; contains private traffic data &mdash; don&rsquo;t commit or publish this file.</p>';
const TRAFFOLIO_URL = "https://github.com/zeikar/traffolio";
const PUBLISHED_NOTE = `<p class="note">Published by <a href="${TRAFFOLIO_URL}">Traffolio</a> in public mode. Every number here is public data, also stored as JSON in the publishing repository.</p>`;

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Title and search/link-preview tags for a published page, so a shared link
 * says whose traffic it shows. A local page keeps the plain title: it is
 * never crawled or shared.
 */
function headMeta(input: DashboardInput): string {
  if (input.source !== null) return "<title>Traffolio dashboard</title>";
  // Repositories the index still lists as excluded or missing aren't on the page.
  const names = Object.values(input.index.repositories)
    .filter((r) => r.tracking === "tracked")
    .map((r) => r.fullName)
    .sort();
  // Only the token owner's repositories are collected, so they share one owner.
  const subject =
    names.length === 1 ? names[0]! : names.length > 1 ? `${names[0]!.split("/")[0]}'s repositories` : null;
  const title = escapeHtml(`${subject === null ? "" : `${subject} `}GitHub traffic history · Traffolio`);
  const description = escapeHtml(
    `Daily GitHub views and clones${subject === null ? "" : ` of ${subject}`}, kept past GitHub's 14-day traffic limit. ` +
      "Collected by Traffolio, a GitHub Actions template that stores the history in your own repository.",
  );
  return [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    // Absolute URL required by link previews; the page itself never loads it. Every
    // published instance points here, so moving docs/social-preview.png breaks their previews.
    `<meta property="og:image" content="https://raw.githubusercontent.com/zeikar/traffolio/main/docs/social-preview.png">`,
    `<meta name="twitter:card" content="summary_large_image">`,
  ].join("\n");
}

/**
 * Self-contained page: static shell + embedded JSON + inline client script
 * that renders everything via textContent. No timestamps, so the same data
 * always yields the same bytes.
 */
export function renderDashboardHtml(input: DashboardInput): string {
  const publish = input.source === null ? (input.publish ?? {}) : {};
  const ga = publish.gaId === undefined ? null : gaScript(publish.gaId);
  const credit =
    publish.credit === undefined
      ? ""
      : `<br>Made by <a href="${escapeHtml(publish.credit.url)}">${escapeHtml(publish.credit.name)}</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="${csp(ga)}">
${headMeta(input)}
<style>${STYLES}</style>
${ga === null ? "" : `<script>${ga}</script>\n`}</head>
<body>
<main>
<header class="top">
<h1>Traffolio</h1>
<p class="meta" id="meta"></p>
${input.source === null ? PUBLISHED_NOTE : LOCAL_NOTE}
</header>
<noscript><p class="panel">Enable JavaScript to view the dashboard.</p></noscript>
<section class="scopebar">
<div class="scope"><h2 id="scope-title"></h2><p id="scope-sub"></p></div>
<div class="actions">
<button type="button" class="btn" id="close" hidden>&times; Back to all repositories</button>
<div class="seg" role="group" aria-label="Period">
<button type="button" data-period="7d">7d</button><button type="button" data-period="30d">30d</button><button type="button" data-period="90d">90d</button><button type="button" data-period="1y">1y</button><button type="button" data-period="all">All</button>
</div>
<button type="button" class="btn" id="embed" aria-expanded="false" aria-controls="embed-panel" hidden>Embed</button>
</div>
</section>
<section class="panel" id="embed-panel" hidden>
<div class="panelhead"><h2>Embed a chart</h2><p id="embed-sub"></p></div>
<div class="embedbar">
<div class="seg" role="group" aria-label="Chart">
<button type="button" data-embed-chart="views">Views</button><button type="button" data-embed-chart="clones">Clones</button><button type="button" data-embed-chart="stars">Stars</button>
</div>
<div class="seg" role="group" aria-label="Format">
<button type="button" data-embed-format="markdown">Markdown</button><button type="button" data-embed-format="html">HTML</button>
</div>
</div>
<textarea id="embed-code" rows="5" readonly spellcheck="false" aria-label="Embed code"></textarea>
<div class="embedbar"><button type="button" class="btn" id="embed-copy">Copy</button><span id="embed-status" role="status"></span></div>
<p class="foot">An image that updates with each collection and links back to this page. The period buttons above don&rsquo;t change it.</p>
</section>
<section class="cards" id="cards" aria-live="polite"></section>
<section class="panel">
<div class="panelhead"><h2>Views</h2></div>
<div class="legend" id="views-legend"></div>
<div class="chart" id="views-chart"></div>
</section>
<section class="panel">
<div class="panelhead"><h2>Clones</h2></div>
<div class="legend" id="clones-legend"></div>
<div class="chart" id="clones-chart"></div>
</section>
<section class="panel" id="stars-panel" hidden>
<div class="panelhead"><h2>Stars over time</h2><p id="stars-sub"></p></div>
<div class="chart" id="stars-chart"></div>
<p class="foot">Based on current stars; un-stars aren&rsquo;t counted, and a star&rsquo;s date may be off by a day.</p>
</section>
<section class="panel" id="followers-panel" hidden>
<div class="panelhead"><h2>Followers</h2><p id="followers-sub"></p></div>
<div class="chart" id="followers-chart"></div>
<p class="foot">Your account&rsquo;s follower count on each run date. GitHub gives no follow dates, so days without a run stay empty.</p>
</section>
<section class="panel" id="ref-panel" hidden>
<div class="panelhead"><h2>Top referrers &amp; pages</h2><p id="ref-sub"></p></div>
<div class="split">
<div><h3>Top referrers</h3><table class="mini" aria-label="Top referrers"><thead><tr id="ref-head"></tr></thead><tbody id="ref-body"></tbody></table></div>
<div><h3>Top pages</h3><table class="mini" aria-label="Top pages"><thead><tr id="path-head"></tr></thead><tbody id="path-body"></tbody></table></div>
</div>
</section>
<section class="panel" id="rel-panel" hidden>
<div class="panelhead"><h2>Release downloads</h2><p id="rel-sub"></p></div>
<div class="chart" id="rel-chart"></div>
<table class="mini" aria-label="Release downloads"><thead><tr id="rel-head"></tr></thead><tbody id="rel-body"></tbody></table>
<p class="foot">Counts GitHub Release asset downloads only (updater metadata excluded); source archives and package registries aren&rsquo;t included.</p>
</section>
<section class="panel">
<div class="tablebar">
<div class="tabletitle"><h2>Repositories</h2><span id="row-count"></span></div>
<div class="controls">
<input type="search" id="filter" placeholder="Filter by name" aria-label="Filter repositories by name" autocomplete="off">
<label class="check"><input type="checkbox" id="show-all"> <span id="show-all-label"></span></label>
</div>
</div>
<div class="tablewrap">
<table>
<caption class="sr-only">Repositories. Select a row to show its daily charts.</caption>
<thead><tr id="head"></tr></thead>
<tbody id="body"></tbody>
</table>
</div>
<p class="foot"><span class="mark">*</span> Includes days with no stored data, or where some repositories have none; the sum covers only the data we have. &mdash; means no stored data for the period. Select a row to see its daily charts.</p>
</section>
<footer>All dates and windows are UTC. Views and clones are event counts, not unique users.${credit}</footer>
</main>
<script type="application/json" id="data">${scriptSafeJson(toDashboardData(input))}</script>
<script>${CLIENT_SCRIPT}</script>
</body>
</html>
`;
}
