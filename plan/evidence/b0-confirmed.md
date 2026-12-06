# B0: the "Already in" table, checked against the repositories

*Checked 2026-12-06. Each row was verified by one pass and re-checked by a second, independent pass that tried to refute it. Where the second pass found a wrong hash or count, the corrected value is below.*

Repositories, as cloned for this check:

| Repository | Branch | HEAD |
|---|---|---|
| `zubra-js/zubra` | `main` | `a12b622b` (2026-12-05), version 6.0.6 |
| `zubra-js/zubra-ui` | `master` | `8ee30e2` (2026-12-04) |
| `Potomac-Solutions/kit` | `main` | `a4fcea5` (2026-11-27) |

The commit after each path is the last commit that touched it (`git log -1 --format=%h -- <path>`). Commands were run with a release build of the CLI from `zubra-js/zubra` at `a12b622b` (`zubra 6.0.6`). The planning notes the roadmap cites (`decisions/formatter.md` and the rest) are not in any of these repositories, so a claim that exists only there is marked as such.

## Summary

| Row | Verdict |
|---|---|
| Palette: Zubra UI components, manifest, `zubra mcp` | **Wrong count**, rest confirmed |
| Theme panel: theme sets, live editor, shared theme compiler | **Confirmed**, with one detail corrected |
| Click to source: `--devtools` | **Confirmed** |
| Page tree: `@zubra/router` | **Confirmed** |
| Behaviour as blocks: the kit | **Wrong count**, rest confirmed |
| Edits as text edits, formatted | **Partly**: `format` returns a whole file, not edits |
| The compiler in a browser | **Confirmed** |
| The compiler in a native app | **Partly**: library target yes, stable API no |
| Zubra in a desktop shell | **Confirmed** |

## 1. Palette: Zubra UI, the manifest, `zubra mcp`

**Claimed:** 81 components on `master` on 2026-11-10; props reach the manifest (`custom-elements.json`), typings and API tables; `zubra mcp` lists, describes and checks components locally.

**Wrong count.**
- Today `master` has **100 components**: 100 tracked `components/*.zb` files (`git ls-files components | grep -c '\.zb$'`), and 100 entries in `components/index.json` (`8fab170`).
- On 2026-11-10 `master` had 72 (`0d2fdd0`). It reached 81 on 2026-11-13 (merge `c571773`, which brought in branch commit `bbceab0` dated 2026-11-10), 96 on 2026-11-23 (`bc54f0e`) and 100 on 2026-11-29 (`4996482`).

**Confirmed, with detail:**
- The compiler builds a Custom Elements Manifest per component: `manifest()` in `src/emit_interface.rs:152` (zubra `cbe7ebad`), reached by `zubra compile --emit manifest` or `compileFile(..., { emit: 'manifest' })`. A `custom-elements.json` **file** is written only by `zubra build --lib` (`compiler/library.js:120`, `da842fb4`).
- Zubra UI never writes one. Its site compiles each manifest in memory (`scripts/site.mjs:96-104`, `dd4b312`) for the API tables, `compose/catalog.json` and `llms.txt`.
- `zubra mcp` (`compiler/mcp.js`, `fc381559`) has four tools: `list_components`, `describe_component`, `component_usage` and `check_markup`. It loads a manifest, a folder of `.zb` files or a package. `check_markup` checks prop and event names, not values.
- Every manifest member has a `default` (a JavaScript literal as text), and no member is marked required. `zubra compile --emit manifest` succeeded on all 100 components.

**The Risks claim about free types is confirmed.** A prop's type is its `declare const` type when there is one, otherwise the type of its default (`src/emit_interface.rs:87-94`; `src/validate.rs:715-751`, `e13d5228`).
- 22 components use `declare const` unions, giving 25 enum props in total. For example, `action-button`'s `variant` has the type text `"primary" | "secondary" | "outline" | "ghost" | "destructive" | "link"` (`components/action-button.zb:35-37`, `9d21ddc`).
- `text-field`'s `type` (`components/text-field.zb:45`, `4ed5f0e`) and `cluster-layout`'s `justify` and `align` (`components/cluster-layout.zb:11`, `9485ae3`) declare nothing, so they come out as `string` in the manifest and the typings.

## 2. Theme panel

**Claimed:** scoped theme sets (`themes/sets/<name>.json`), the site's live editor, and a theme compiler (`site/theme-compiler.js`) shared by the build and the editor.

**Confirmed**, with one detail corrected.
- There are five sets in `themes/sets/` (`b251904`): `candy`, `midnight`, `paper`, `terminal` and `zinc`. A set can `extend` another; `midnight` extends `zinc`.
- `site/theme-compiler.js` (`bbceab0`, 64 lines, no Node or DOM APIs) exports `resolveTheme` and `compileTheme`.
  - The build reaches it through `scripts/themes.mjs:17` (`b251904`), and `scripts/build.mjs:56-75` (`dd4b312`) writes `dist/themes/sets/<name>.css`, `all.css` and `index.json`.
  - The site's editor imports it at `site/assets/studio.js:4` (`09d01c7`), and the page composer imports it too (`site/assets/compose.js:6`, `c3f3147`).
  - `.github/workflows/pages.yml` (`17f26b0`) deploys the site.
- **Correction:** the editor is the separate Theme studio page (`/studio/`), not part of the Themes page. The comments at `scripts/site.mjs:41` and `README.md:91` that say otherwise are out of date.

## 3. Click to source: `--devtools`

**Claimed:** parts get `at: [line, column]`, definitions get `source: { file, at }`, and there is "Open in editor". Component hosts and bindings are covered; plain static markup is not.

**Confirmed** (zubra `a12b622b`). `--devtools` works only with `--emit js` (`src/main.rs:271`); the request API takes `"devtools": true` (`src/request.rs:450`).
- **Every part** gets `at: [line, column]` (`src/emit_js.rs:756-800, 950-955`, `8241cab4`). What `at` points to:
  - a text binding: its first `{expression}`;
  - an attribute, listener or prop binding: the attribute;
  - a `zb-if`, `zb-each`, slot or await region: its opening tag.
- **The definition** gets `source: { file, at }`. `file` is the path as given to the compiler; `at` is the component's own host tag (`src/emit_js.rs:334-340`).
- **What isn't mapped:** static markup (literal text, and elements or attributes with no binding) produces no part, so it has no position (`src/emit_js.rs:1159-1170`). Positions are per binding, not per element.
- **How the runtime exposes it:** only the development build of `@zubra/runtime` (its `src/`) carries the hook. `runtime/src/devhook.js` (`48a4eb60`) sets `globalThis.__ZUBRA_DEVTOOLS__`; `connect()` loads `runtime/src/devtools.js` (`960900f7`), which adds `inspect(node)` and `open(file, line, column)`.
  - `open` fires a cancelable `zubra:open` event and, unless cancelled, calls Vite's `/__open-in-editor`.
  - The DevTools pane uses all of this (`editors/devtools/pane.js`, `f4c5c80c`; `editors/devtools/README.md:22-26`, `c1412428`).
- **Tests:** `tests/devtools.rs` (`55631245`) asserts the positions, the `source` and that nothing is emitted without the flag.
- B1b tests this end to end in a sandboxed iframe (results in `plan/evidence/b1-spikes.md`).

## 4. Page tree: `@zubra/router`

**Claimed:** a route table from `'use route'` and nested layouts from `'use layout'`, in 5.17.0.

**Confirmed.**
- `CHANGELOG.md:439-450` (zubra `e44aae3e`) has "## 5.17.0 — 2026-11-14" adding `@zubra/router`: routes from `'use route /path'` or a bare `'use route'` in `routes/`, and layouts from `'use layout /prefix'`, "nested to any depth".
- At tag `v5.17.0` (`79c91d03`), `router/package.json` has version 5.17.0. `v5.16.0` has no `router/`.
- At HEAD the package is 6.0.6 (`router/package.json`, `cbb259d7`), and the compiler knows both directives (`src/script.rs:1146`, `c3ee0f37`).
- A later change matches layouts against the requested path (`router/src/table.js`, `14210c54`; changelog 5.19.0).

## 5. Behaviour as blocks: the kit

**Claimed:** `catalog`, `cart`, `checkout` and `reserve`; seven components that take plain data and post plain forms.

**Wrong count**; the modules are confirmed.
- **Modules:** `modules/catalog` (`811f639`), `modules/cart` (`811f639`), `modules/checkout` (`f861e2a`) and `modules/reserve` (`a4901ea`) exist, among 20 modules.
- **The kit has eight components of its own,** listed in `README.md:67-74` (`fe72604`): `catalog-grid`, `cart-panel`, `checkout-form`, `order-status`, `slot-picker`, `seat-map`, `booking-summary` and `pay-button`.
  - "Seven" was the count before `pay-button` was added (`dc7cc24`).
  - `components/` holds 14 `.zb` files, because six are unchanged copies of Zubra UI parts (`action-button`, `alert-banner`, `empty-state`, `status-badge`, `step-indicator` and `text-field`, all `8119f68`).
- **Plain data, plain forms:** seven of the eight post plain forms (`method="post"`). `order-status` only displays (`README.md:70`).

## 6. Edits as text edits, formatted

**Claimed:** the request API already answers `format` and `refactor` (extract to component) with edits; `zubra fmt` re-indents and never re-flows.

**Partly.** All paths are zubra `cbe7ebad` unless noted.
- **`format` doesn't return edits.** `command: "format"` returns the whole formatted file as `output` (`src/request.rs:222-268`).
- **Two commands do return edits:**
  - `formatRange` (`src/request.rs:244-257`) returns one edit, `{"edit": null | {start, end, text}}`, with UTF-8 byte offsets.
  - `refactor` with `action: "extract"` (`src/request.rs:314-357`, `src/refactor.rs:99`) returns an `edits` array plus the new file. Any other refactor action is refused (line 319).
- **No command edits an attribute,** returns a node at a position, or exposes element spans.
- **`zubra fmt` never re-flows text,** but it isn't only re-indentation (`src/format.rs:1-27, 700-737`).
  - It normalises whitespace inside tags.
  - It puts one attribute per line when a tag that starts its line is wider than the print width (default 100) and has two or more attributes.
  - It rewrites close tags as `</name>`.
- `tests/format.rs` exists, with six tests, including `the_request_api_formats_a_range` (line 336).
- **The planning-note claim is confirmed for templates.**
  - Template comments are skipped (`src/parser.rs:716-725`); only the comment above the host or script survives, as the description.
  - Template nodes carry only a start `Span { line, column }` (`src/diagnostic.rs:6-9`; `src/ast.rs:524-529`, `1a1b23de`).
  - That is why `src/format.rs` has its own byte-exact scanner (`fn scan`, line 365).
- **New finding the roadmap didn't have: Zubra UI and the kit aren't fmt-clean.** `zubra fmt --check` (run on standard input, writing nothing) found:

  | Repository | Not fmt-clean | Format check in CI |
  |---|---|---|
  | zubra | 0 of 316 | yes, `.github/workflows/ci.yml:40-41` |
  | zubra-ui | 74 of 100 | no |
  | kit | 5 of 14 | no |

  In the 79 files, long tags would be split one attribute per line. Running `fmt` over a whole file after an edit would rewrite lines the user never touched (see decision 0001).

  **The files**, listed by comparing each file with the compiler's `format` of it (`@zubra/compiler` 6.0.6; zubra-ui `8ee30e2`, kit `a4fcea5`). All are under `components/`.
  - zubra-ui (74): `action-button.zb`, `alert-banner.zb`, `alert-dialog.zb`, `backdrop-pattern.zb`, `chat-message.zb`, `check-box.zb`, `choice-cards.zb`, `code-input.zb`, `color-picker.zb`, `color-swatches.zb`, `command-palette.zb`, `context-menu.zb`, `copy-button.zb`, `dashboard-shell.zb`, `data-table.zb`, `date-field.zb`, `date-range.zb`, `divider-line.zb`, `donut-chart.zb`, `dropdown-menu.zb`, `file-drop.zb`, `flip-card.zb`, `image-gallery.zb`, `kanban-column.zb`, `line-chart.zb`, `live-pill.zb`, `marquee-strip.zb`, `menu-bar.zb`, `message-composer.zb`, `meter-bar.zb`, `modal-dialog.zb`, `money-input.zb`, `nav-bar.zb`, `newsletter-signup.zb`, `page-nav.zb`, `password-field.zb`, `popover-panel.zb`, `pricing-block.zb`, `progress-bar.zb`, `progress-ring.zb`, `quantity-stepper.zb`, `radio-group.zb`, `range-slider.zb`, `reel-layout.zb`, `search-field.zb`, `segmented-control.zb`, `select-field.zb`, `settings-block.zb`, `shimmer-button.zb`, `side-nav.zb`, `side-sheet.zb`, `sidebar-layout.zb`, `signin-block.zb`, `skeleton-block.zb`, `slide-carousel.zb`, `sortable-list.zb`, `split-panel.zb`, `spotlight-card.zb`, `star-rating.zb`, `step-indicator.zb`, `streak-grid.zb`, `switcher-layout.zb`, `tab-list.zb`, `tag-input.zb`, `text-field.zb`, `tilt-card.zb`, `time-field.zb`, `toast-region.zb`, `toggle-switch.zb`, `tool-bar.zb`, `tool-tip.zb`, `tree-view.zb`, `typing-text.zb`, `word-rotate.zb`.
  - kit (5): `action-button.zb`, `alert-banner.zb`, `pay-button.zb`, `step-indicator.zb`, `text-field.zb`.

## 7. The compiler in a browser

**Claimed:** `zubra.wasm` in `@zubra/compiler`; the playground already runs it.

**Confirmed.**
- **`zubra.wasm` ships in `@zubra/compiler`.**
  - `compiler/package.json` (`cbb259d7`) exports `./zubra.wasm` and `./wasm` (`core.js`, which needs no Node).
  - `npm pack @zubra/compiler@6.0.6` contains `package/zubra.wasm` (5,724,601 bytes).
  - The file isn't committed (`compiler/.gitignore`, `6cddc3d4`); `compiler/scripts/prepack.mjs` (`ded3bb0f`) refuses to pack without it.
- **The wasm interface** is a plain C ABI (`wasm/src/lib.rs`, `6cddc3d4`): `zubra_alloc`, `zubra_request` and `zubra_free`. It needs no imports.
- **The playground runs it:** `playground/app.js:397-433` (`214eed0a`). CI asserts "Compiled (WebAssembly)" in Chromium (`playground/test/playground.test.js:81`; `.github/workflows/ci.yml:607-683`, `ea88d2c4`).
- B1b runs the npm `zubra.wasm` 6.0.6 in Chromium (results in `plan/evidence/b1-spikes.md`).

## 8. The compiler in a native app

**Claimed:** a Rust crate with a library target; a stable library API is already wanted for open.blog.

**Partly.**
- **The library target exists.** `cargo metadata` lists `lib` and `bin` targets for `zubra`; `src/lib.rs` is found automatically (`Cargo.toml`, `cbb259d7`).
  - The CLI (`src/main.rs:9`), the wasm build (`wasm/Cargo.toml:15`, `da842fb4`), `zubra-macros` and `examples/backends/axum-garden` (`Cargo.toml:16`, `b12e1a37`) use it.
- **It isn't stable.** `docs/stability.md:180` (`c1412428`) lists the crate as **Supported**: it may change in a minor and is not on crates.io.
- **No repository evidence that a stable API is wanted for open.blog.** open.blog runs the `zubra compile` CLI (`README.md:26`, `e44aae3e`), which is Stable. The only place the "wanted for open.blog" wording appears is this roadmap.

## 9. Zubra running in a desktop shell

**Claimed:** `examples/desktop/focus-timer` (Electron, strict CSP).

**Confirmed** (`da842fb4`, 16 tracked files).
- **It is an Electron app:** `package.json` pins `electron` 45.2.3.
- **The renderer is sandboxed:** `main.js:39-43` sets `contextIsolation: true`, `sandbox: true` and `nodeIntegration: false`.
- **The CSP is strict.** `static/index.html:6` (`31063ff2`) sets `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'`.
- **It runs Zubra:** four `.zb` components (`focus-timer`, `progress-ring`, `segmented-control`, `session-log`), bundled with `@zubra/unplugin`'s esbuild plugin.
- **It is tested:** `test/app.test.js:41` (`4ad513b6`) checks the sandbox and the CSP with Playwright's Electron support. CI runs it (`.github/workflows/ci.yml:569-591`).
