# B1: the four spikes, measured

*Run on 2026-12-06 on Windows 11, Node 26.13.0, with `@zubra/compiler` 6.0.6 (its `zubra.wasm`) and `@zubra/runtime` 6.0.6. Every number below is from a command in this file, and each command can be run again. Each corpus is the repository at the commit given in `plan/evidence/b0-confirmed.md`: zubra `a12b622b`, zubra-ui `8ee30e2`, kit `a4fcea5`. The corpus numbers hold at those commits only; a checkout that has moved on gives other counts. An export works without touching your checkout: `mkdir zubra-a12b622b && git -C ../zubra archive a12b622b | tar -x -C zubra-a12b622b`, then `ZUBRA_DIR=zubra-a12b622b`.*

The commands:

```sh
ZUBRA_DIR=../zubra ZUBRA_UI_DIR=../zubra-ui KIT_DIR=../kit npm test   # Node: B1a, B1b, B1c
npx playwright test e2e/spikes.spec.js                                # browser: B1b, B1c
node scripts/parity.mjs                                               # B1d, with `npm run dev` running
```

## Summary

| Spike | Result |
|---|---|
| **B1a** Tree and round-trip | **430 of 430 files byte-identical** (zubra 316/316, zubra-ui 100/100, kit 14/14). The compiler's AST can't be used, so the Builder has its own lossless scanner. |
| **B1b** Click to source | Works in Chromium. Clicking a component host reports its file and line, from the Builder's marks and from the runtime's DevTools hook. DevTools alone locates 1,183 of 2,442 template elements (48%); the Builder's marks locate all 2,442. |
| **B1c** One edit | One prop edit gives a one-line diff, `fmt` is idempotent on the result, and the preview reloads with it. |
| **B1d** Shell parity | Tested in Chromium, Edge, WebView2 (system) and Playwright's WebKit build. Not tested: WKWebView and WebKitGTK (not on Windows). One preview-relevant difference: `::part()` inside `@scope` fails in WebKit. |

## B1a: the tree and the round-trip

### Can the compiler's parser drive an editor?

No. It is the planning note's claim, re-checked in B0 (`plan/evidence/b0-confirmed.md` §6):
- Template nodes carry a start `{line, column}` only, with no end and no byte offset (`src/diagnostic.rs:6-9`).
- Template comments are dropped (`src/parser.rs:716-725`).
- Directives and attribute sugar are lowered, so the tree no longer mirrors the text.

So the Builder has its own scanner, `src/core/scanner.js`, following the rules of `zubra fmt`'s (decision 0001, decision 4). It never fails: anything it can't read becomes an opaque token. That keeps it lossless by construction, which the test checks anyway.

### The round-trip: `test/corpus.test.js`

For every `.zb` file in the three repositories:
1. the scanner's tokens join back to the file exactly;
2. setting each readable attribute to its own value makes no edit;
3. each readable attribute value is changed through the Builder's edit pipeline, `formatRange` included, then changed back, through the same pipeline;
4. a probe attribute is added to every element and removed again;
5. after all of it the file is byte-identical, and `emit: 'js'` compiles to the same output (or the same errors).

Steps 3 and 4 also assert that the forward edit changed no line outside the edited tag.

| | zubra | zubra-ui | kit |
|---|---|---|---|
| Files byte-identical | **316 / 316** | **100 / 100** | **14 / 14** |
| Elements | 2,622 | 1,154 | 231 |
| Attributes | 3,846 | 2,557 | 460 |
| No-op edits that made no change | 2,081 | 1,356 | 266 |
| Read-only (an expression) | 1,613 | 1,153 | 186 |
| Edit-and-revert cycles | 2,078 | 1,334 | 266 |
| Insert-and-remove cycles | 1,885 | 810 | 180 |
| Edits refused | 740 | 366 | 51 |
| Edited lines laid out by `formatRange` | 226 | 122 | 20 |
| Compiled to the same output | 315 (+1 that fails the same way) | 100 | 14 |

**What was refused, and why:**
- **Probe attributes the compiler rejects:** on `<script>` (ZB1004), on `<style>` (ZB1003), and on `zb-*` directives (ZB2009).
- **One probe attribute on a component host whose props are declared** (zubra, ZB4015: `dataBuilderProbe` isn't in `interface Props`).
- **25 edits of `lang="ts"`** on a `<script>` (22 in zubra-ui, 3 in zubra).

(Counted from `refusedBy` in `test-results/corpus.json`, rerun with `ZUBRA_DIR` at an export of zubra `a12b622b`.)

In every case the pipeline refused an edit that would have left the file unreadable, and wrote nothing.

**The file that fails to compile:** `plugin/test/apps/tailwind/components/sass-note.zb` (ZB6002, `<style lang="scss">` needs a bundler). It fails identically before and after.

**The test is sensitive.** I broke the engine twice on purpose and reran it:
- **Formatting edited lines even when they weren't fmt-clean:** zubra-ui dropped to 26/100 and the kit to 9/14.
- **Removing an attribute without the whitespace before it:** the same 26/100 and 9/14.

zubra stayed at 316/316 under both, because its files are fmt-clean and `formatRange` repairs both mistakes. That is why the unformatted corpora matter.

### Cross-check against the compiler's parser: `test/agreement.test.js`

The compiler's `--devtools` output gives a position for every binding. Each one must land where the Builder's scanner has something: an element's `<`, an attribute's name, or a `{`.

| | zubra | zubra-ui | kit |
|---|---|---|---|
| Positions | 2,418 | 1,524 | 308 |
| On a scanner boundary | 2,415 | 1,524 | 308 |
| Inside markup in braces (kept opaque) | 3 | 0 | 0 |
| Misses | **0** | **0** | **0** |

### Result

100% byte-identical round-trips, so the gate in the brief is passed. The compiler AST is not usable for this. The private scanner is, and upstream request Z1 asks for the formatter's own piece list to be exposed so the two can be checked against each other.

## B1b: click to source

**Setup.** A page loads `zubra.wasm` (from `@zubra/compiler`) with `WebAssembly.compileStreaming`. It compiles the component and what it imports with `devtools: true` and merges the modules with the compiler's `join`. It runs the result in an `<iframe sandbox="allow-scripts" srcdoc>` with `@zubra/runtime`'s development build.

**A click** in the preview is reported over `postMessage` by the preview's bridge (`src/preview/bridge.js`). It carries two things:
- the chain of the Builder's source marks from the clicked node outwards;
- what the runtime's `__ZUBRA_DEVTOOLS__.inspect()` says about the node.

### Browser test: `e2e/spikes.spec.js`, Chromium (`npx playwright test e2e/spikes.spec.js`, 3 passed)

- **A component host in a file:** in `signin-block`, clicking the `<toggle-switch>` selects `<toggle-switch>` at `/components/signin-block.zb:78`.
  - DevTools reports `<toggle-switch> in /components/toggle-switch.zb`.
  - The inspector shows toggle-switch's props from its manifest: `label` holds "Keep me signed in", and `checked` is disabled because it is written as an expression.
- **Static markup:** clicking the `<form>` in `signin-block` selects `<form>` at its line (59).

### What DevTools covers, and what static markup needs: `test/spikes.test.js`

**The measure.** A template element is everything under the host tag except `zb-*` directives. DevTools counts as locating an element when one of its positions falls on the element's open tag.

| | zubra | zubra-ui | kit | Total |
|---|---|---|---|---|
| Template elements | 1,566 | 710 | 166 | 2,442 |
| Located by DevTools | 684 | 411 | 88 | **1,183 (48%)** |
| Located by the Builder's marks | 1,566 | 710 | 166 | **2,442 (100%)** |
| Marked copies that compile | 315 / 315 | 100 / 100 | 14 / 14 | |

**What's missing from the compiler.** Static markup (an element with no binding, or a child component given only static attributes) produces no part, so it has no position (`src/emit_js.rs:1159-1170`). The compiler would need a position for every template element under `--devtools`; this is upstream request Z2.

**The workaround.** The preview compiles a copy of each file in which every template element carries `data-zb-at="<file>:<offset>"`. The host tag, `zb-*` directives and markup in braces are left alone. The file on disk is not changed.

## B1c: one edit

**In Node** (`test/spikes.test.js`, the same `Workspace.edit` the UI calls):
- Setting `status-badge`'s `variant` default to `danger` changes one line:
  - before: `<status-badge variant="neutral" dot={false}>`
  - after: `<status-badge variant="danger" dot={false}>`
- `status-badge.zb` is one of Zubra UI's 26 fmt-clean files. `format(after) === after`, and `format(format(after)) === after`.
- The manifest's default for `variant` is now `"danger"`.

**In Chromium** (`e2e/spikes.spec.js`):
- Choosing `danger` in the inspector's `variant` select writes the same one-line diff.
- The old iframe is removed, and the new one renders `badge-danger`.
- The status line reads "Wrote /components/status-badge.zb: variant, 1 line changed."

**A file that isn't fmt-clean.** Setting `action-button`'s `variant` to `ghost` also changed one line (checked by hand with Playwright, and by the corpus test for every attribute). Its host tag is 134 columns wide and wasn't fmt-clean, so it stays on one line rather than being split one attribute per line (decision 0001; open question Q1).

## B1d: shell parity

`node scripts/parity.mjs` runs two things in each engine:
- the feature probe page, `spikes/shell-parity/`;
- the Builder itself: open `status-badge`, wait for the sandboxed preview, click the badge, and check that the Builder selected it with its line.

WebView2 is the system runtime (158.0.4370.61), hosted by `spikes/shell-parity/webview2` (a .NET 8 WinForms window) and driven over CDP.

| | Chromium (Playwright, 159) | Microsoft Edge (158) | WebKit (Playwright build, 27.2) | WebView2 (system, 158) |
|---|---|---|---|---|
| `@scope` | yes | yes | yes | yes |
| `::part()` | yes | yes | yes | yes |
| `::part()` inside `@scope` | yes | yes | **no** | yes |
| CSS nesting | yes | yes | yes | yes |
| popover | yes | yes | yes | yes |
| declarative shadow DOM | yes | yes | yes | yes |
| `display: grid-lanes` | **no** | **no** | yes | **no** |
| `:has()` | yes | yes | yes | yes |
| `oklch()` and `color-mix()` | yes | yes | yes | yes |
| import maps | yes | yes | yes | yes |
| constructed stylesheets | yes | yes | yes | yes |
| form-associated custom elements | yes | yes | yes | yes |
| `WebAssembly.compileStreaming` | yes | yes | yes | yes |
| File System Access (`showDirectoryPicker`) | yes | yes | **no** | yes |
| origin private file system | yes | yes | yes | yes |
| Builder: preview ready | yes | yes | yes | yes |
| Builder: click selects, with file and line | yes (line 23) | yes (line 23) | yes (line 23) | yes (line 23) |
| Builder: DevTools hook answers | yes | yes | yes | yes |

**What was and wasn't tested:**
- **Tested on this machine:** Chromium, Edge, the system WebView2, and Playwright's WebKit build for Windows.
- **Not tested:** WKWebView (macOS) and WebKitGTK (Linux). They can't run on Windows.
- **The WebKit column is indicative only.** Playwright's WebKit build is close to Safari's engine, but it isn't WKWebView, and it isn't WebKitGTK either. Run `scripts/parity.mjs` on a Mac and on Linux before deciding the wrapper.

**What the differences mean for B6:**
- **`::part()` inside `@scope` fails in WebKit.** That is the quirk Zubra's CI has already met. A wrapper on WKWebView or WebKitGTK would show components that style a part inside `@scope` differently from Chromium.
- **`display: grid-lanes` is the other way round.** Only WebKit has it, so a component that relies on it previews differently in Chromium shells.
- **WebKit has no File System Access API.** A Tauri wrapper needs native file access on macOS and Linux, which the roadmap already plans (B6). The Builder's store interface (`src/core/stores.js`) is the seam for it.
- **WebView2 matched Edge and Chromium on every row,** so a Tauri wrapper on Windows would preview the same as the web Builder.

## Review of the B1 code

Before the PR, the code had an independent review from four angles:
- the scanner against zubra's parser and formatter (differential fuzzing);
- the edit engine;
- preview isolation and the dev server;
- preview building and selection.

Each finding was then given to a second agent, who had to reproduce it from scratch. 15 were reproduced and confirmed, and all 15 are fixed. Each fix has a regression test in `test/review.test.js` (Node, 11 tests) or `e2e/security.spec.js` (browser, 4 tests). I reverted two of the fixes on purpose, and their tests failed.

| Severity | Finding | Fix |
|---|---|---|
| high | A `<script>`/`<style>` body's end was found on a Unicode-lowercased copy of the file. `İ` lowercases to two code units, so the body swallowed the close tag and the host. | ASCII-only lower case, as `to_ascii_lowercase` (`src/core/scanner.js`) |
| medium | Use-site quoted text is entity-decoded by the compiler, but the Builder read and wrote it raw | On use sites, text with `&` is read-only, and `&` is written as a string expression (`values.js`, `props.js`) |
| medium | A camelCase spelling of a prop on a use site (`fooBar="…"`) was treated as the prop, but the compiler ignores it | Use sites match only the prop's attribute name. A stray spelling is shown read-only, with the reason. |
| medium | Two edits made back to back raced; the second failed with a false "changed outside the Builder" | Workspace edits, undo, redo and reload run one after another (`workspace.js`) |
| medium | When the compiler refused to join modules, the fallback concatenated them into one module that couldn't parse | One `<script type="module">` per file (`preview/build.js`) |
| medium | Escaping `<!--` in inline module text broke `u`/`v`-flag regexes and `String.raw` | Modules are loaded from `data:` URLs, so their text is never rewritten. Inline JSON escapes `<`. |
| medium | A component importing a relative `.js` file left the preview blank, with no error | The files are read from the workspace and mapped in the import map. A missing one is reported as a problem. The bridge also reports module load failures. |
| medium | The selection highlight didn't show inside a shadow-DOM component (`flip-card`) | The bridge searches open shadow roots and draws the selection as an overlay box |
| low | `trimEnd()` doesn't trim U+0085 as Rust's `trim_end` does, so markup in braces after a NEL was misread | A Rust-compatible trim |
| low | A lone-CR file got `\n` in a new attribute line | `eol` is the file's first line break, CR included |
| low | A number control accepted `Infinity` and wrote `{null}` | Only finite numbers; `printLiteral` refuses non-finite ones, and `-0` stays `-0` |
| low | A `__proto__` key set the prototype | Such a literal isn't read (read-only) |
| low | Undo or redo after an outside change threw an unhandled error | The same handling as an edit: a message, and the file reloaded |
| low | A malformed `%` escape under `/__preview/` gave Vite's error page (with absolute paths) and `Access-Control-Allow-Origin: *` | The middleware answers every error itself: an empty 400 or 404 |
| low | Demo content was dropped when a default was a placeholder object (`chat-message`) | An object whose fields are all empty counts as empty |

One more finding was reported but not upheld as a defect. The preview can navigate itself away (`location.href = …`), and the new page doesn't have the Builder's Content Security Policy. Nothing could be read through that: the sandbox still applies, and the page can't navigate the top window. It is guarded anyway. The Builder counts the frame's loads, and stops listening to a preview that leaves its page (`e2e/security.spec.js`).

**Three problems the Builder's own tests found in the same pass:**
- A prefix import map gave `@zubra/runtime/spread` (and other subpaths) no `.js`, so ten Zubra UI components never ran in the preview. The import map now lists every `@zubra/runtime` export.
- `combo-box`'s Zag packages read `process.env.NODE_ENV`, which bundlers define. The preview now defines it.
- Opening a folder opened the alphabetically first file. It now opens a file that nothing else imports.

### What the preview can reach: `e2e/security.spec.js`

From inside the preview frame, as a component's script would try it:

| Attempt | Result |
|---|---|
| The frame's origin | `null` (opaque) |
| `fetch` of the Builder's source (`/src/app/main.js`) | blocked |
| `import()` of the Builder's source | blocked (no CORS for `null`) |
| `import()` through Vite's `/@fs/` | blocked |
| `import()` with `%2e%2e` traversal under `/__preview/vendor/` | blocked |
| `fetch` to another site | blocked (`connect-src 'none'`) |
| `parent.document`, `parent.zubraBuilder`, `localStorage` | blocked |
| `import()` of `/__preview/runtime/index.js` | reached (it may load the Builder's `/__preview/` files: the runtime, the theme and the vendor packages) |

**Two more checks:**
- A `select` message with a guessed channel, or naming an offset that isn't an element, changes nothing.
- A preview that navigates to `about:blank` is no longer listened to.

## Test totals at the B1 commit (`6b051d3`)

B2 adds to both suites; its totals are in `plan/evidence/b2-component-mode.md`.

- `npm test`: 30 Node tests pass (`agreement`, `core`, `corpus`, `review`, `spikes`).
- `npx playwright test`: 7 browser tests pass (`spikes`, `security`), and 14 of 14 with `--repeat-each 2`.
