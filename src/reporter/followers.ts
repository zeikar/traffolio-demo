import type { AccountFile } from "../types.js";
import { shiftDate } from "./aggregate.js";

const WINDOW_DAYS = 30;

/**
 * `Followers: 35 as of 2026-12-02 (+2 since 2026-11-02)`, or null without a snapshot. The change is
 * measured from the newest snapshot at least 30 days older than the latest, else from the first one,
 * and always names that date because runs can be missed. Mirrored by followerSummary in
 * src/dashboard/client-logic.ts.
 */
export function followersLine(account: AccountFile | undefined): string | null {
  const followers = account?.followers ?? {};
  const dates = Object.keys(followers).sort();
  const latest = dates.at(-1);
  if (latest === undefined) return null;
  const cutoff = shiftDate(latest, -WINDOW_DAYS);
  const base = dates.filter((d) => d <= cutoff).at(-1) ?? dates[0]!;
  const change = followers[latest]! - followers[base]!;
  const changeText = change === 0 ? "no change" : `${change > 0 ? "+" : ""}${change}`;
  return `Followers: ${followers[latest]} as of ${latest}${base === latest ? "" : ` (${changeText} since ${base})`}`;
}
