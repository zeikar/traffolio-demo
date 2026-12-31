import { createHash } from "node:crypto";
import { access, cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_CHART } from "../src/dashboard/client-chart.js";
import { CLIENT_SCRIPT, CLIENT_UI } from "../src/dashboard/client.js";
import { CLIENT_LOGIC } from "../src/dashboard/client-logic.js";
import {
  type DashboardData,
  type DashboardInput,
  renderDashboardHtml,
  toDashboardData,
} from "../src/dashboard/html.js";
import { publishOptions, runDashboard } from "../src/dashboard/run.js";
import { STYLES } from "../src/dashboard/styles.js";
import { periodTotals, sumPeriod } from "../src/reporter/aggregate.js";
import { THEME } from "../src/reporter/svg.js";
import { demoRoot, loadDemoInput } from "./dashboard-demo.js";

let demo: DashboardInput;

beforeAll(async () => {
  demo = await loadDemoInput();
});

const filesUnder = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { recursive: true })).map((name) => join(dir, name));

const DATA_OPEN = '<script type="application/json" id="data">';

function embeddedJson(html: string): string {
  const start = html.indexOf(DATA_OPEN) + DATA_OPEN.length;
  return html.slice(start, html.indexOf("</script>", start));
}

const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

describe("renderDashboardHtml", () => {
  it("is byte-identical for the same input", () => {
    expect(renderDashboardHtml(demo)).toBe(renderDashboardHtml(demo));
  });

  it("embeds the data as JSON that round-trips", () => {
    const html = renderDashboardHtml(demo);
    const parsed = JSON.parse(embeddedJson(html)) as DashboardData;
    expect(parsed).toEqual(toDashboardData(demo));
    expect(parsed.dataThroughDate).toBe("2026-10-25");
    expect(Object.values(parsed.repos).map((r) => r.fullName)).toEqual([
      "octo-sample/sample-cli",
      "octo-sample/sample-web",
      "octo-sample/Sample-Docs",
    ]);
    const cli = parsed.repos["100001"]!;
    const m = demo.days["100001"]!.get("2026-10-01")!;
    expect(cli.days["2026-10-01"]).toEqual([m.views, m.uniqueViews, m.clones, m.uniqueCloners]);
    expect(parsed.repos["100003"]!.lastError).toEqual({ kind: "forbidden", date: "2026-10-10" });
  });

  it("keeps a hostile repo name inside the JSON block", () => {
    const payload = "</script><img src=x onerror=alert(1)>&\u2028\u2029";
    const index = structuredClone(demo.index);
    index.repositories["100001"]!.name = payload;
    index.repositories["100001"]!.fullName = `octo/${payload}`;
    const html = renderDashboardHtml({ ...demo, index, source: `/tmp/${payload}` });

    // Only the two real closing tags: the data block and the client script.
    expect(count(html, "</script>")).toBe(2);
    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/[\u2028\u2029]/);
    expect(embeddedJson(html)).toContain("\\u003c/script\\u003e\\u003cimg");

    const parsed = JSON.parse(embeddedJson(html)) as DashboardData;
    expect(parsed.repos["100001"]!.name).toBe(payload);
    expect(parsed.source).toBe(`/tmp/${payload}`);
  });

  it("loads nothing external and pins the inline script and style by hash", () => {
    const html = renderDashboardHtml(demo);
    expect(html).not.toMatch(/<script[^>]*\ssrc=/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<(img|iframe|object|embed)\b/i);
    expect(html).not.toMatch(/@import|url\(/i);

    const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");
    const style = html.slice(html.indexOf("<style>") + 7, html.indexOf("</style>"));
    expect(html).toContain(`script-src 'sha256-${sha(CLIENT_SCRIPT)}'`);
    expect(html).toContain(`style-src 'sha256-${sha(style)}'`);
    expect(html).toContain(`<script>${CLIENT_SCRIPT}</script>`);
  });

  it("leaves out the local path and the private-data note on a published page", () => {
    const published = renderDashboardHtml({ ...demo, source: null });
    for (const text of ["Generated locally", "don&rsquo;t commit or publish", "/somewhere/data", 'id="source"']) {
      expect(published).not.toContain(text);
    }
    expect(published).toContain('Published by <a href="https://github.com/zeikar/traffolio">Traffolio</a> in public mode');
    const parsed = JSON.parse(embeddedJson(published)) as DashboardData;
    expect(parsed.source).toBeNull();
    expect(Object.keys(parsed.repos)).toEqual(Object.keys(toDashboardData(demo).repos));
    expect(renderDashboardHtml({ ...demo, source: null })).toBe(published);

    const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");
    expect(published).toContain(`script-src 'sha256-${sha(CLIENT_SCRIPT)}'`);
    expect(published).toContain(`<script>${CLIENT_SCRIPT}</script>`);

    expect(renderDashboardHtml(demo)).toContain("Generated locally");
  });

  it("gives a published page a title, description and link preview naming its repositories", () => {
    const published = renderDashboardHtml({ ...demo, source: null });
    expect(published).toContain("<title>octo-sample&#39;s repositories GitHub traffic history · Traffolio</title>");
    expect(published).toMatch(/<meta name="description" content="Daily GitHub views and clones of octo-sample&#39;s repositories, /);
    expect(published).toContain('<meta property="og:image" content="https://raw.githubusercontent.com/zeikar/traffolio/main/docs/social-preview.png">');

    // Entries the index keeps as excluded or missing don't count.
    const index = structuredClone(demo.index);
    index.repositories["100002"]!.tracking = "missing";
    index.repositories["100003"]!.tracking = "excluded:fork";
    const single = renderDashboardHtml({ ...demo, index, source: null });
    expect(single).toContain("<title>octo-sample/sample-cli GitHub traffic history · Traffolio</title>");

    index.repositories["100001"]!.tracking = "missing";
    const none = renderDashboardHtml({ ...demo, index, source: null });
    expect(none).toContain("<title>GitHub traffic history · Traffolio</title>");
    expect(none).toContain('content="Daily GitHub views and clones, kept past');

    const local = renderDashboardHtml(demo);
    expect(local).toContain("<title>Traffolio dashboard</title>");
    expect(local).not.toContain('name="description"');
    expect(local).not.toContain("og:");
  });

  it("adds Google Analytics and a credit only to a published page that asks for them", () => {
    const publish = { gaId: "G-TEST1234", credit: { name: 'Lab "&" <Co>', url: "https://example.com/?a=1&b=2" } };
    const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");
    const scripts = (html: string) => [...html.matchAll(/<script>(.*?)<\/script>/gs)].map((m) => m[1]!);

    const html = renderDashboardHtml({ ...demo, source: null, publish });
    const [ga] = scripts(html);
    expect(ga).toContain('s.src="https://www.googletagmanager.com/gtag/js?id=G-TEST1234"');
    expect(ga).not.toContain("location.protocol");
    expect(ga).toContain('localStorage.getItem("ga_internal")==="1"');
    expect(ga).toContain('gtag("config","G-TEST1234",internal?{traffic_type:"internal"}:{})');
    expect(html).toContain(`script-src 'sha256-${sha(CLIENT_SCRIPT)}' 'sha256-${sha(ga!)}' https://*.googletagmanager.com;`);
    expect(html).toContain("connect-src https://*.google-analytics.com https://*.analytics.google.com https://*.google.com https://*.googletagmanager.com;");
    expect(html).toContain("img-src https://*.google-analytics.com https://*.googletagmanager.com;");
    expect(html).toContain('Made by <a href="https://example.com/?a=1&#38;b=2">Lab &#34;&#38;&#34; &#60;Co&#62;</a></footer>');

    expect(() => renderDashboardHtml({ ...demo, source: null, publish: { gaId: 'G-1";x' } })).toThrow(/invalid GA4/);

    // Without the options, and on a local page even with them, nothing external and the plain CSP.
    for (const page of [renderDashboardHtml({ ...demo, source: null }), renderDashboardHtml({ ...demo, publish })]) {
      expect(scripts(page)).toEqual([CLIENT_SCRIPT]);
      expect(page).not.toMatch(/google|connect-src|img-src|Made by/);
    }
  });

  it("escapes a hostile repo name in the published title and meta tags", () => {
    const payload = '"><img src=x onerror=alert(1)>&';
    const index = structuredClone(demo.index);
    for (const id of ["100002", "100003"]) delete index.repositories[id];
    index.repositories["100001"]!.fullName = `octo/${payload}`;
    const html = renderDashboardHtml({ ...demo, index, source: null });
    expect(html).not.toContain("<img");
    expect(html).toContain("<title>octo/&#34;&#62;&#60;img src=x onerror=alert(1)&#62;&#38; GitHub traffic history");
  });

  it("has every element the client script looks up by a literal id", () => {
    const html = renderDashboardHtml(demo);
    const ids = [...CLIENT_SCRIPT.matchAll(/byId\("([^"]+)"\)/g)].map((m) => m[1]!);
    expect(ids).toContain("followers-panel");
    for (const id of ids) expect(html).toContain(`id="${id}"`);
  });

  it("client script avoids sequences that would end the script element", () => {
    expect(CLIENT_SCRIPT.toLowerCase()).not.toContain("</script");
    expect(CLIENT_SCRIPT).not.toContain("<!--");
  });

  it("shows separate views and clones charts, with unique lines in the UI code", () => {
    const html = renderDashboardHtml(demo);
    for (const id of ["views-chart", "clones-chart", "views-legend", "clones-legend"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).not.toContain('id="chart"');
    expect(CLIENT_UI).toContain('"-chart"');
    expect(CLIENT_UI).toContain("cls: m.unique");
  });

  it("draws in the SVG charts' colors, light and dark", () => {
    const palettes = (css: string) =>
      ["views", "uniqueViews", "clones", "uniqueCloners", "stars"].map((key) =>
        [...css.matchAll(new RegExp(`--${key}:(#\\w+)`, "g"))].map((m) => m[1]),
      );
    expect(palettes(STYLES)).toEqual(palettes(THEME));
    for (const colors of palettes(STYLES)) expect(colors).toHaveLength(2);
  });

  it("includes the chart drawing code, which is safe to inline", () => {
    expect(CLIENT_SCRIPT).toContain(CLIENT_CHART);
    expect(CLIENT_CHART.toLowerCase()).not.toContain("</script");
    expect(CLIENT_CHART).not.toContain("<!--");
  });
});

describe("client logic (DOM-free) mirrors aggregate.ts", () => {
  type Sum = { views: number | null; clones: number | null; presentDays: number; missingDays: number; partialDays: number };
  type Repo = { days: Record<string, number[]> };
  interface Logic {
    periodRange(period: string, end: string | null, repos: Repo[]): { start: string; end: string } | null;
    buildSeries(repos: Repo[], range: { start: string; end: string } | null): { date: string; views: number | null; partial: boolean; present: number; total: number }[];
    sumSeries(series: unknown[]): Sum;
  }
  let logic: Logic;
  let repos: Repo[];
  const end = "2026-10-25";

  beforeAll(() => {
    logic = new Function(`${CLIENT_LOGIC}\nreturn { periodRange, buildSeries, sumSeries };`)() as Logic;
    repos = Object.values(toDashboardData(demo).repos);
  });

  const clientSum = (period: string, scope: Repo[]) =>
    logic.sumSeries(logic.buildSeries(scope, logic.periodRange(period, end, scope)));

  it("matches periodTotals for the tracked-repo totals", () => {
    const totals = periodTotals(Object.values(demo.days), end);
    expect(clientSum("7d", repos)).toEqual(totals.d7);
    expect(clientSum("30d", repos)).toEqual(totals.d30);
    expect(clientSum("all", repos)).toEqual(totals.all);
  });

  it("matches sumPeriod for each repo", () => {
    const ids = Object.keys(demo.days);
    ids.forEach((id, i) => {
      for (const [period, len] of [["7d", 7], ["30d", 30], ["90d", 90], ["1y", 365], ["all", "all"]] as const) {
        expect(clientSum(period, [repos[i]!])).toEqual(sumPeriod(demo.days[id]!, end, len));
      }
    });
  });

  it("treats days before a repo's first key as not tracked yet, like aggregate.ts", () => {
    const one = [1, 0, 1, 0];
    const old: Repo = { days: { "2026-10-20": one, "2026-10-21": one, "2026-10-25": one } };
    const fresh: Repo = { days: { "2026-10-24": one, "2026-10-25": one } };
    const keyless: Repo = { days: {} };
    const toMap = (r: Repo) =>
      new Map(Object.entries(r.days).map(([d, v]) => [d, { views: v[0]!, uniqueViews: v[1]!, clones: v[2]!, uniqueCloners: v[3]! }]));
    for (const scope of [[old, fresh], [fresh], [old, keyless]]) {
      const totals = periodTotals(scope.map(toMap), end);
      expect(clientSum("7d", scope)).toEqual(totals.d7);
      expect(clientSum("30d", scope)).toEqual(totals.d30);
      expect(clientSum("all", scope)).toEqual(totals.all);
    }
    expect(logic.periodRange("30d", end, [fresh])).toEqual({ start: "2026-10-24", end });
    const series = logic.buildSeries([old, fresh], logic.periodRange("7d", end, [old, fresh]));
    // Only 10-24 (fresh has it, old lacks it); 10-20/21 precede fresh's start, so they are complete.
    expect(series.filter((p) => p.partial).map((p) => p.date)).toEqual(["2026-10-24"]);
    expect(logic.buildSeries([old, keyless], { start: end, end })[0]).toMatchObject({ partial: true, present: 1, total: 2 });
  });

  it("marks partial days and keeps gaps as null", () => {
    const series = logic.buildSeries(repos, { start: "2026-10-03", end: "2026-10-12" });
    expect(series.slice(0, 4).every((p) => p.views === null)).toBe(true);
    const partial = series.find((p) => p.partial)!;
    expect(partial).toMatchObject({ present: 2, total: 3 });
    expect(logic.periodRange("all", null, repos)).toBeNull();
  });
});

describe("embedSnippet", () => {
  type Snippet = (format: string, chart: string, repo: { id: string; fullName: string } | null, chartBase: string, pageUrl: string) => string;
  const embedSnippet = new Function(`${CLIENT_LOGIC}\nreturn embedSnippet;`)() as Snippet;
  const base = "https://raw.githubusercontent.com/octo-sample/traffic/main/";
  const page = "https://octo-sample.github.io/traffic/";
  const repo = { id: "100001", fullName: "octo-sample/sample-cli" };

  it("links a repository's chart to its view of the page", () => {
    expect(embedSnippet("markdown", "views", repo, base, page)).toBe(
      `[![GitHub views of octo-sample/sample-cli](${base}assets/repos/100001/views.svg)](${page}#repo=100001)`,
    );
    expect(embedSnippet("html", "stars", repo, base, page)).toBe(
      `<a href="${page}#repo=100001"><img src="${base}assets/repos/100001/stars.svg" alt="GitHub stars of octo-sample/sample-cli" ` +
        `width="800" style="max-width:100%;height:auto" loading="lazy"></a>`,
    );
  });

  it("uses the README charts for all tracked repositories", () => {
    expect(embedSnippet("markdown", "clones", null, base, page)).toBe(`[![GitHub clones](${base}assets/clones.svg)](${page})`);
  });

  it("points at files the collector writes", async () => {
    const written = await filesUnder(join(import.meta.dirname, "../docs/demo/assets"));
    for (const chart of ["views", "clones", "stars"]) {
      for (const r of [repo, null]) {
        const path = embedSnippet("markdown", chart, r, "", page).match(/\]\(([^)]*)\)/)![1]!;
        expect(written.some((file) => file.endsWith(`/docs/demo/${path}`)), path).toBe(true);
      }
    }
  });

  it("escapes the repository name for each format", () => {
    const hostile = { id: "1", fullName: 'o/]("><b>&' };
    expect(embedSnippet("markdown", "views", hostile, base, page)).toContain('of o/\\]("><b>&](');
    expect(embedSnippet("html", "views", hostile, base, page)).toContain('alt="GitHub views of o/](&quot;&gt;&lt;b&gt;&amp;"');
  });
});

describe("runDashboard", () => {
  let tmp: string;
  let logs: string[];
  let errors: string[];
  const io = (cwd: string) => ({
    cwd,
    log: (line: string) => logs.push(line),
    error: (line: string) => errors.push(line),
  });

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "traffolio-dashboard-"));
    logs = [];
    errors = [];
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it("writes the dashboard for --data/--out and prints its file:// URL", async () => {
    const out = join(tmp, "nested", "out.html");
    expect(await runDashboard(["--data", demoRoot, "--out", out], io(tmp))).toBe(0);
    const html = await readFile(out, "utf8");
    for (const name of ["octo-sample/sample-cli", "octo-sample/sample-web", "octo-sample/Sample-Docs"]) {
      expect(html).toContain(name);
    }
    expect((JSON.parse(embeddedJson(html)) as DashboardData).followers).toEqual(demo.account!.followers);
    expect(logs).toContain(pathToFileURL(out).href);
    expect(errors).toEqual([]);
  });

  it("defaults to the working directory and <root>/dashboard.html", async () => {
    await cp(demoRoot, tmp, { recursive: true });
    expect(await runDashboard([], io(tmp))).toBe(0);
    expect(await readFile(join(tmp, "dashboard.html"), "utf8")).toContain("octo-sample/sample-cli");
  });

  it("--public writes a page without the local path", async () => {
    const out = join(tmp, "pages", "index.html");
    expect(await runDashboard(["--public", "--data", demoRoot, "--out", out], io(tmp))).toBe(0);
    const html = await readFile(out, "utf8");
    expect(html).toContain("octo-sample/sample-cli");
    expect(html).not.toContain("Generated locally");
    expect(html).not.toContain(demoRoot);
    // The store has follower counts; a published page doesn't carry them.
    expect((JSON.parse(embeddedJson(html)) as DashboardData).followers).toBeNull();
  });

  it("--public reads the optional GA_ID and CREDIT_* variables; a local build ignores them", async () => {
    const env = { GA_ID: "G-TEST1234", CREDIT_NAME: "Lab", CREDIT_URL: "https://example.com/" };
    const out = join(tmp, "pages", "index.html");
    expect(await runDashboard(["--public", "--data", demoRoot, "--out", out], { ...io(tmp), env })).toBe(0);
    const published = await readFile(out, "utf8");
    expect(published).toContain("gtag/js?id=G-TEST1234");
    expect(published).toContain('Made by <a href="https://example.com/">Lab</a>');

    const local = join(tmp, "local.html");
    expect(await runDashboard(["--data", demoRoot, "--out", local], { ...io(tmp), env })).toBe(0);
    expect(await readFile(local, "utf8")).not.toMatch(/google|Made by/);

    const bad = join(tmp, "bad.html");
    expect(await runDashboard(["--public", "--data", demoRoot, "--out", bad], { ...io(tmp), env: { GA_ID: "UA-1" } })).toBe(1);
    expect(errors).toEqual(["GA_ID must be a GA4 measurement ID like G-XXXXXXXXXX"]);
    await expect(access(bad)).rejects.toThrow();
  });

  it("--public knows where Actions commits the charts; a local build doesn't", async () => {
    const env = { GITHUB_REPOSITORY: "octo-sample/traffic", GITHUB_REF_NAME: "main" };
    const chartBase = async (args: string[], vars: Record<string, string>): Promise<string | null> => {
      const out = join(tmp, "page.html");
      expect(await runDashboard([...args, "--data", demoRoot, "--out", out], { ...io(tmp), env: vars })).toBe(0);
      return (JSON.parse(embeddedJson(await readFile(out, "utf8"))) as DashboardData).chartBase;
    };
    expect(await chartBase(["--public"], env)).toBe("https://raw.githubusercontent.com/octo-sample/traffic/main/");
    expect(await chartBase(["--public"], { ...env, GITHUB_REF_NAME: "a/b#c" })).toMatch(/\/a\/b%23c\/$/);
    expect(await chartBase(["--public"], {})).toBeNull();
    expect(await chartBase([], env)).toBeNull();
  });

  it("validates the publish variables, treating empty ones as unset", () => {
    expect(publishOptions({})).toEqual({});
    expect(publishOptions({ GA_ID: "", CREDIT_NAME: " ", CREDIT_URL: "" })).toEqual({});
    expect(publishOptions({ GA_ID: " G-AB12CD34 " })).toEqual({ gaId: "G-AB12CD34" });
    expect(publishOptions({ GA_ID: 'G-1";alert(1)//' })).toMatch(/^GA_ID must be/);
    expect(publishOptions({ CREDIT_NAME: "Lab" })).toBe("set both CREDIT_NAME and CREDIT_URL, or neither");
    expect(publishOptions({ CREDIT_URL: "https://example.com/" })).toBe("set both CREDIT_NAME and CREDIT_URL, or neither");
    expect(publishOptions({ CREDIT_NAME: "Lab", CREDIT_URL: "javascript:alert(1)" })).toBe("CREDIT_URL must be an http(s) URL");
    expect(publishOptions({ CREDIT_NAME: "Lab", CREDIT_URL: "https://example.com/" })).toEqual({
      credit: { name: "Lab", url: "https://example.com/" },
    });
  });

  it("--public refuses data that lists a private repository, without naming it", async () => {
    const root = join(tmp, "data-root");
    await cp(demoRoot, root, { recursive: true });
    const indexPath = join(root, "data", "index.json");
    const index = JSON.parse(await readFile(indexPath, "utf8")) as { repositories: Record<string, { private: boolean; fullName: string }> };
    index.repositories["100002"]!.private = true;
    await writeFile(indexPath, JSON.stringify(index));
    const out = join(tmp, "pages", "index.html");

    expect(await runDashboard(["--public", "--data", root, "--out", out], io(tmp))).toBe(1);
    expect(errors.join("\n")).toContain("private repository");
    expect(errors.join("\n")).not.toContain(index.repositories["100002"]!.fullName);
    await expect(access(out)).rejects.toThrow();

    expect(await runDashboard(["--data", root, "--out", out], io(tmp))).toBe(0);
  });

  it("exits 1 with a clear message when there is no data", async () => {
    expect(await runDashboard(["--data", tmp], io(tmp))).toBe(1);
    expect(errors.join("\n")).toContain("no data yet — run a collection first");
    expect(logs).toEqual([]);
  });

  it("exits 1 on unknown or incomplete arguments", async () => {
    expect(await runDashboard(["--bogus"], io(tmp))).toBe(1);
    expect(await runDashboard(["--out"], io(tmp))).toBe(1);
    expect(errors.join("\n")).toContain("usage:");
  });
});
