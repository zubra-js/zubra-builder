# 0003: System mode

*Status: accepted, 2026-12-06. The project's owner chose the map first and a local helper on localhost only. Amends ADR 0001 decisions 2 and 5. Follows ADR 0002 (no code first).*

## Context

The Builder edits one component at a time. People want more than that. They want to see how a whole Zubra app fits together: its pages, its forms, the parts that do the work, and the data it keeps. They want to manage the app from that view. And they want tools to make "one like this": a new page, a new feature, or a new app in the same style.

We tried the component pipeline on a large layered full-stack Zubra app. It previews almost all of the app's components today. What is missing is the level above them.

Three things shape this decision:
- The Builder must work out the map from any Zubra project's files, by Zubra conventions. It must not depend on one app.
- Running things (checks, tests, the app itself) needs a process on the person's computer. ADR 0001 decision 5 says the Builder has no server API.
- ADR 0001 decision 2 says the Builder never edits `<script>` bodies. Managing and "make one like this" need a few narrow exceptions.

Examples in this ADR use the invented sample app "Corner Bakery", which lives in `test/fixtures/corner-bakery/`.

## Decisions

### 1. A second mode: the Map

- The top bar gets **[ Map | Design ]**. Design is today's editor.
- The Map uses plain words from one glossary: Page, Frame, Building block, Feature, Action, Task, Record type, Change to records, Who can, House rules, Checks, Going live. Code terms appear only under Developer details.
- Views: At a glance (four lanes: people see, people do, the app works, the app keeps), Pages, Features, Records, Follow it, Behind the scenes, House rules, Not recognised.
- **Follow it** traces a button from the page to the records it changes. Each hop says how sure it is.
- Design's inspector gains an "In the app" box. A picked submit button says where it sends, and offers Follow it.
- A page that needs server data shows **sample content** in the existing sandbox. Sample content lives in the Builder's memory, never in the project. With the helper (decision 4), "See it running" opens the real page **in its own browser window**. It is never framed inside the Builder: apps rightly forbid framing, and app code must not sit next to the Builder.

### 2. The map is read from files and never runs project code

- The extractor is pure code in `src/core/system/`, tested in Node. It runs in a Web Worker in the browser.
- It has two passes: facts per file (cached by path, size and time) and a pure join.
- **Pages and frames come from the router's own rules.** The Builder imports only `@zubra/router/table` (`buildTable`), which is pure. It feeds it the compiler's `interface` output, the same way `createRouter` does. So the map's page table is the router's.
- Everything else is read by a shared token lexer (extracted from `imports.js` in S1.4, where the first detector outside `.zb` files needs it), a small SQL lexer, and a YAML parser. There is no TypeScript parser in S1.
- **Every fact carries its basis and evidence.** The basis is `declared`, `convention` or `inferred`. Inferred links are drawn dotted with the word "probably".
- **Unknown is not an error, and unknown is not zero.** A part with nothing found says what was looked for. Files the Builder can't place go to "Not recognised" with a reason.
- **Ambiguous means no link.** Two candidates are listed, and no edge is drawn.
- No detector may throw. Config files are lexed, never imported.
- **Secrets are never read.** `.env*`, key files, database files, binaries and files over 2 MB are refused by name before any open.

### 3. The map degrades by project shape

- A folder of components shows "Building blocks" only, and the editor works as before.
- A small app with a `routes/` folder gets its pages from the folder convention.
- Unusual folder names are listed as they are. The Builder never invents a mapping.
- Express and plain `http` servers get a partial server view.

### 4. A local helper, separate from the Builder

- The helper is a separate Node process with no dependencies, `helper/main.js`.
- The person starts it in a terminal with the project path: `npm run helper -- <folder>`.
- **It is not Vite middleware:**
  - the Builder itself keeps "no server API";
  - Vite's preview route allows any origin, and may be exposed on the network;
  - the folder that runs code is chosen at the terminal, never by a web request;
  - a static build and a desktop wrapper work the same.
- Without the helper, nothing in the Builder can start a process.

### 5. Helper security

- It binds `127.0.0.1` only, on a random port.
- **Pairing:** the helper makes a 32-byte token and prints a link with it in the URL fragment. The Builder reads it and removes it from the address bar. Both sides compare a fingerprint of the folder. A mismatch refuses.
- **Every request must pass all of these:**
  - `Host` is `127.0.0.1:<port>` or `localhost:<port>` (else 421);
  - `Origin` is exactly the Builder's origin. Missing, `null`, and any other origin get 403;
  - `Authorization: Bearer <token>`, compared in constant time;
  - `Content-Type: application/json` (else 415);
  - method is POST. There are no GET endpoints.
- No cookies. CORS answers only the Builder's origin.
- **The preview can never reach it:** its CSP is `connect-src 'none'`, its origin is `null`, it has no token, and a navigation is a GET.
- **Fixed actions.** The helper reads `package.json` itself and allows only check, typecheck, lint, test (not e2e), migrate and start scripts. Names like deploy, release, backup, restore, export, keygen, token or reset are refused even if they also match. The browser sends an action id, never a command.
- Each allowed script's text is pinned when the helper starts. A changed script needs a restart.
- The first run of each action asks the person to confirm.
- **Children get a clean environment:** a short allow-list of system variables, plus scratch settings. The helper never reads `.env`.
- **Scratch settings:** the browser picks setting names from the helper's list; the helper picks the values (a temp database path, random secrets, or a few fixed words). System names such as `NODE_OPTIONS` and `PATH` are refused.
- **The helper never starts an app against an unknown database.** Migrate and start need a chosen database setting, which points at a scratch file.
- Output is treated as data: ANSI stripped, size-capped, shown as text only.
- **Process life on Windows:** scripts run as `node <npm-cli.js> run <id>` with no shell. Stop kills the whole tree (`taskkill /T /F`). Helper exit stops every child and deletes scratch folders, with retries for locked files. Without a keepalive for 2 minutes, runs stop.

**Residual risks.** Anyone who can read the terminal or the Builder's storage has the token; that is the same trust as the user account. Project scripts are arbitrary code; starting the helper on a folder is the trust decision, and its banner says so.

### 6. "Make one like this"

- **Recipes are built-in templates filled with facts from an example in the project.** The example gives names, import paths, file patterns, migration numbering, table style, and where wiring goes. The Builder never copies an example's business logic.
- Wiring goes at **anchors** found in the map. An anchor must match exactly once. Otherwise that step becomes a to-do in words, never a guess.
- Single pages and blocks can also be duplicated and renamed.
- Every change is planned purely, shown as "Here's what will change", checked before writing, and applied as **one undo step**. If any write fails, nothing stays written. With the helper, "Check it" runs the app's own checks.

### 7. Narrow exceptions to ADR 0001 decision 2

The Builder may:
1. create whole files;
2. insert a new statement or entry into a script or TypeScript file, only at an anchor that matches exactly once, never changing existing tokens, and only after the person has seen the diff;
3. replace a `'use route'` or `'use layout'` directive string.

Each exception has its own tests. Free-form code edits stay forbidden.

### 8. Privacy of reference apps

- Public fixtures, tests, docs and PR text use invented apps only.
- Real apps are used only on the owner's machine, through a probe that prints counts and timings, never names.
- A committed `scripts/privacy-check.mjs` checks staged changes against an untracked list of private names. In CI the list is absent, and the check does nothing.

## Staged plan

Each stage is one branch and one PR, stacked. We stop and review after S1.2 and after S1.7.

**Fixtures.** `corner-bakery/` (an invented layered app with planted oddities and a planted `.env` sentinel), `site-routes/` (the `routes/` folder convention), `runnable-app/` (plain JS for the helper's tests), and a seeded generator for a 50-feature app.

### S1: the Map (read-only)

| Stage | Acceptance |
|---|---|
| S1.0 This ADR, fixtures, privacy check | `npm test` green |
| S1.1 Read the whole folder | a spy proves secrets are never read and the sentinel appears nowhere; a library shows "No pages", not "0 pages" |
| S1.2 Pages and frames | the map's pages equal the router's own table on two fixtures; a duplicate route shows a problem and the rest of the map; e2e: open a page in Design and come back |
| S1.3 Features | parts, doors and exports listed; a missing part is shown as normal |
| S1.4 Connections and house rules | the shared lexer extracted, `imports.js` tests unchanged and its tokens joining back to the input; a planted reach-inside import is flagged; rule names are read from a rules file that throws if run |
| S1.5 Forms and actions | the endpoints equal Hono's own route list for the fixture; an unmounted handler says "not connected"; an unseen helper gives "couldn't tell", not a count |
| S1.6 Records | tables equal `sqlite_schema` after running the fixture's migrations; a second writer is noted |
| S1.7 Follow it | "Mark as ready" traces six steps with one dotted hop; picking the button in the preview starts it |
| S1.8 Behind the scenes | setting names only; a `.env` canary appears nowhere |
| S1.9 Sample content and coverage | a data page renders with sample content and no network |
| S1.10 Speed and robustness | cold map ≤ 4 s on the generated app; a one-file rescan reads one file; fuzzed prefixes never throw |

The smallest real slice is S1.0 to S1.2.

### S2: Manage

| Stage | Acceptance |
|---|---|
| S2.1 Helper with no powers | Node tests with real sockets: every bad token, origin, host, method and content type is refused; the preview's fetch, form and navigation start nothing. A security review before S2.2 merges |
| S2.2 Runs | output streams and summarises; stop kills a grandchild on Windows and Linux; output is capped; a canary variable never reaches a child; refused and unknown actions get 400 |
| S2.3 Test copy and See it running | the app starts on a scratch database and answers its health path; it refuses without a database setting; the real data folder is unchanged; scratch is gone after stop |
| S2.4 Results on the map | test and type-check failures appear on the right features |
| S2.5 First managing edits | change an address, a title, a nav link, a frame; each is one undo step and restores bytes exactly |

### S3: Make one like this

| Stage | Acceptance |
|---|---|
| S3.1 Changesets | a conflict writes nothing; undo removes created files only if unchanged; a twice-matched anchor becomes a to-do |
| S3.2 Duplicate page or block | renamed, found at the new address |
| S3.3 New page | one-line nav diff; no new compile errors |
| S3.4 New form | the trace shows the new chain, marked "saves nothing yet" |
| S3.5 New record type, add a field | the new table appears in `sqlite_schema` |
| S3.6 New feature like X | zero reach-inside imports; the fixture's `check` passes through the helper |
| S3.7 New app from skeleton | no `.env`, `.git` or database copied; its own `check` passes |
| S3.8 Start from the starter app | works with no folder open |

## Consequences

- The Builder gains `@zubra/router` as a dependency, pinned with the compiler. It imports only the pure `/table` entry.
- The Builder gains a helper with a small, tested API. Running code is always an explicit act by the person.
- `directoryStore` lists every file, not only components, and refuses secrets.
- `Workspace` gains multi-file changesets with create and delete, as one undo step.

## Open questions

1. How should signed-in pages work on a scratch database? Support only a project `seed` script?
2. Should "See it running" pick parameter ids from the scratch database?
3. Should whole-feature copy-and-reshape come after S3.6, or never?
4. Should a project be able to ship its own recipes file?
5. Should maintenance scripts (backup, restore, export) ever run from the Builder?
6. If the Builder is hosted publicly, how does pairing work with Private Network Access? Does the desktop wrapper replace it?
7. Should the person be able to confirm an inferred link? That would live in Builder memory only.
8. When should `@zubra/actions` and non-Hono servers be supported?
9. Should Zubra offer a stable "describe this app" request upstream, so the Builder doesn't track router internals?
