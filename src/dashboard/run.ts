import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { listsPrivateRepository } from "../collector/public-mode.js";
import { type DayMap, daysFromMonthFiles } from "../reporter/aggregate.js";
import { createStore } from "../storage/store.js";
import type { GrowthFile, ReferrerMonthFile, ReleasesFile } from "../types.js";
import { type PublishOptions, renderDashboardHtml } from "./html.js";

export interface DashboardIo {
  cwd: string;
  log: (line: string) => void;
  error: (line: string) => void;
  /** Read for --public only: GA_ID, CREDIT_NAME, CREDIT_URL, and Actions' GITHUB_REPOSITORY and GITHUB_REF_NAME. */
  env?: Readonly<Record<string, string | undefined>>;
}

/**
 * Extras for the published page: the opt-in GA_ID, CREDIT_NAME and CREDIT_URL
 * Actions variables (empty when unset; template copies don't inherit
 * variables), and where the run commits its charts, from the variables Actions
 * sets itself. Returns an error message for a malformed value.
 */
export function publishOptions(env: Readonly<Record<string, string | undefined>>): PublishOptions | string {
  const value = (key: string): string | undefined => env[key]?.trim() || undefined;
  const options: PublishOptions = {};
  const gaId = value("GA_ID");
  if (gaId !== undefined) {
    if (!/^G-[A-Z0-9]{4,20}$/.test(gaId)) return "GA_ID must be a GA4 measurement ID like G-XXXXXXXXXX";
    options.gaId = gaId;
  }
  const name = value("CREDIT_NAME");
  const url = value("CREDIT_URL");
  if ((name === undefined) !== (url === undefined)) return "set both CREDIT_NAME and CREDIT_URL, or neither";
  if (name !== undefined && url !== undefined) {
    if (!/^https?:\/\/[^\s]+$/.test(url) || !URL.canParse(url)) return "CREDIT_URL must be an http(s) URL";
    options.credit = { name, url };
  }
  const repository = value("GITHUB_REPOSITORY");
  const branch = value("GITHUB_REF_NAME");
  if (repository !== undefined && branch !== undefined) {
    const ref = branch.split("/").map(encodeURIComponent).join("/");
    options.chartBase = `https://raw.githubusercontent.com/${repository}/${ref}/`;
  }
  return options;
}

const USAGE = "usage: node dist/cli/dashboard.js [--data <rootDir>] [--out <file>] [--public]";

interface Args {
  data?: string;
  out?: string;
  /** Build the page for publishing: no local path, and refused for data about private repositories. */
  public?: true;
  help?: true;
}

function parseArgs(argv: string[]): Args | string {
  const args: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--public") {
      args.public = true;
    } else if (arg === "--data" || arg === "--out") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) return `${arg} needs a value`;
      args[arg === "--data" ? "data" : "out"] = value;
    } else {
      return `unknown argument: ${arg}`;
    }
  }
  return args;
}

/**
 * Reads the store under `--data` (default: cwd) and writes the self-contained
 * HTML to `--out` (default: <rootDir>/dashboard.html). Returns the exit code.
 */
export async function runDashboard(argv: string[], io: DashboardIo): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.error(args);
    io.error(USAGE);
    return 1;
  }
  if (args.help) {
    io.log(USAGE);
    return 0;
  }

  const rootDir = resolve(io.cwd, args.data ?? ".");
  const out = args.out === undefined ? join(rootDir, "dashboard.html") : resolve(io.cwd, args.out);
  const store = createStore(rootDir);
  const index = await store.readIndex();
  const status = await store.readStatus();
  if (!index || !status) {
    io.error(`no data yet — run a collection first (no data/index.json or data/status.json in ${rootDir})`);
    return 1;
  }
  if (args.public && listsPrivateRepository(index)) {
    io.error("refusing a public dashboard: data/index.json lists a private repository");
    return 1;
  }
  const publish = args.public ? publishOptions(io.env ?? {}) : undefined;
  if (typeof publish === "string") {
    io.error(publish);
    return 1;
  }

  const days: Record<string, DayMap> = {};
  const growth: Record<string, GrowthFile> = {};
  const referrers: Record<string, ReferrerMonthFile> = {};
  const releases: Record<string, ReleasesFile> = {};
  for (const id of Object.keys(index.repositories)) {
    days[id] = daysFromMonthFiles(await store.readMonthFiles(id));
    const g = await store.readGrowth(id);
    if (g) growth[id] = g;
    const r = await store.readLatestReferrerMonth(id);
    if (r) referrers[id] = r;
    const rel = await store.readReleases(id);
    if (rel) releases[id] = rel;
  }
  const html = renderDashboardHtml({
    index,
    status,
    days,
    growth,
    referrers,
    releases,
    // A published page is about the published repositories only, even if the store has account data.
    account: args.public ? undefined : await store.readAccount(),
    source: args.public ? null : join(rootDir, "data"),
    publish,
  });
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, html, "utf8");
  io.log(pathToFileURL(out).href);
  return 0;
}
