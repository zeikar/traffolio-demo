# Changelog

All notable changes to Traffolio are listed here. Versions follow [Semantic Versioning](https://semver.org/); until 1.0.0, a minor version may change the configuration or data format, and the notes say how to update.

To update an existing Traffolio repository, see [Updating Traffolio](README.md#updating-traffolio).

## [Unreleased]

### Collection

- Your account's follower count is recorded once per run date in `data/account.json`, from the `GET /user` call the run already makes, and shown as a line in the README section and a panel in the local dashboard. The history starts with the first run after updating. Public mode neither records nor shows it.
- A repository whose traffic GitHub stopped updating (its window ends more than 3 days before the others') no longer holds back the data-through date of the whole dashboard. The log and the run Summary name it.

### Public mode

- `pages: true` publishes the dashboard to GitHub Pages on each run, from the data the run committed. It only takes effect in a public repository with `public_mode: true`; set the repository's Pages source to GitHub Actions first (see [GitHub Pages dashboard](docs/public-mode.md#github-pages-dashboard)).
- `npm run dashboard -- --public` builds that page locally: no local path in the header, and it refuses data that lists a private repository.
- Optional `GA_ID`, `CREDIT_NAME` and `CREDIT_URL` repository variables add Google Analytics and a `Made by` footer link to the published page; its Content Security Policy widens only when `GA_ID` is set. A local dashboard ignores them (see [Analytics and a credit line](docs/public-mode.md#analytics-and-a-credit-line)).
- The published page has an **Embed** button: it copies Markdown or HTML that shows a chart in another README or a blog, linked back to the page. A local dashboard doesn't have it (see [Embed a chart](docs/public-mode.md#embed-a-chart-in-another-readme)).
- The published page has a title, a search description and link-preview tags naming its tracked repository (or the account, when it tracks several), and links back to Traffolio. A local dashboard keeps its plain title.

### Output

- Every repository in `data/index.json` gets a page, `repos/<repo_id>.md`, linked from the README table: totals, 90-day Views, Clones and Stars charts (`assets/repos/<repo_id>/`), and the latest referrers, pages and release downloads when stored. Repositories that are no longer tracked keep a page too.
- The README traffic chart is now two images, `assets/views.svg` and `assets/clones.svg`, and a third, `assets/stars.svg`, shows cumulative stars summed over the tracked repositories for the last 30 days once any of them has star history stored. The table sparkline shows views only, and the local dashboard shows a Views chart and a Clones chart (with unique lines when one repository is selected).
- The SVG charts follow the viewer's light or dark GitHub theme (in Safari, the system appearance), and the README and repository charts open with a headline number (the period's total, marked `*` when incomplete, or the latest star count) over a shaded line. Public-mode charts can be embedded in other READMEs (see [Embed a chart](docs/public-mode.md#embed-a-chart-in-another-readme)).
- The README and repository charts carry a small `Traffolio` credit in the bottom right corner. The table sparklines don't.
- The dashboard has a `1y` period (the last 365 days) between `90d` and `All`, and its line charts match the SVG charts: shaded under the line, with the unique lines in a lighter or darker shade of their metric's color.
- `assets/traffic.svg` is no longer updated: after updating, run `git rm assets/traffic.svg` and commit. If your README outside the markers links to it, point it at `assets/views.svg`.

### Documentation

- The README covers what Traffolio is, setup, configuration and updating. Reference material moved to `docs/`: [data](docs/data.md), [security and permissions](docs/security.md), [public mode](docs/public-mode.md) and [operations](docs/operations.md). These files arrive with each update, unlike your copy of the README.

## [0.1.0] - 2026-11-01

First release.

### Collection

- A daily GitHub Actions workflow collects views and clones for the repositories your personal account owns and keeps the history as JSON in `data/`, one file per repository and month. The Traffic API's 14-day window is upserted by repository ID and UTC date, so re-runs never double-count.
- Filters in `traffolio.config.yml`: `include`/`exclude` globs, and opt-ins for private repositories, forks, archived repositories and the Traffolio repository itself. Unknown keys and wrong types are rejected.
- Star and fork history, top referrers and popular pages, and release download counts for the same repositories.
- Fail closed: nothing is collected or committed unless the Traffolio repository is private (or opts in with `public_mode: true`), and the token is never written to data, logs or the run Summary.
- Exit codes and the run Summary separate a fatal stop (nothing written), a partial run (successes committed, run marked failed) and a successful one.

### Output

- A dashboard section in the README between the `TRAFFOLIO` markers: 7-day, 30-day and all-time totals, a per-repository table with 30-day trend sparklines, a daily chart (`assets/traffic.svg`) and the top referrers.
- Missing days are never shown as zero. Days before a repository's first collection count as not tracked yet rather than missing.
- `npm run dashboard` builds a local single-file HTML dashboard with period selection, per-repository details, star history, referrers, pages and release downloads. It loads nothing external.

### Public mode

- `public_mode: true` lets a public repository publish the traffic of selected public repositories. Private repositories can't be selected, and a repository that turns private stops being collected without revealing the change.

[Unreleased]: https://github.com/zeikar/traffolio/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/zeikar/traffolio/releases/tag/v0.1.0
