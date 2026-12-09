# Roadmap: Zubra Builder, a visual editor for `.zb` projects

*Drafted 2026-12-06. Mikey: "build a third Zubra-js repository called something like Zubra Builder, an Electron (or Tauri) app that allows folks to build full-fledged apps from an intuitive interface, not having to write code, leaning into Zubra UI, and customize an entire app, or just one single zb component at a time." A proposal, not a decision: the decisions needed are at the end. Written from Zubra's planning notes as they stood on 2026-12-04, **not** checked against the `zubra`, `zubra-ui` or kit repositories, so every "already exists" below is a claim to confirm in B0. Note names in backticks (`decisions/siblings.md` and so on) refer to those planning notes.*

## The answer in one line

**A web app, wrapped as a desktop app later, that opens a folder of `.zb` files, shows the project running, and edits the files by structural edits. The `.zb` files stay the only source of truth, so a project opens in VS Code at any moment and nothing in its output knows the Builder exists.** Core gets at most one thing: a lossless syntax tree with source spans, if the first spike shows `zubra fmt`, the refactor command and the Builder all need it.

## Why this, why now

Two apps (Tailgate, CineStack) were assembled from the kit, and the ecosystem roadmap already says "an app is mostly assembly". A builder is the interface for assembly. The pieces it needs mostly exist as separate parts:

| The Builder needs | Already in (to confirm in B0) |
|---|---|
| A palette with each component's props, slots and variants | Zubra UI (81 components on `master` on 2026-11-10); props reach the manifest (`custom-elements.json`), typings and the API tables; `zubra mcp` lists, describes and checks components locally |
| A theme panel | Zubra UI's scoped theme sets (`themes/sets/<name>.json`) and the site's live editor; the theme compiler (`site/theme-compiler.js`) is shared by the build and the editor |
| Click a thing in the preview, land on its source | `--devtools`: parts get `at: [line, column]`, definitions get `source: { file, at }`; Open in editor (`roadmap-devtools.md`). Covers component hosts and bindings; **plain static markup is not covered** |
| A page tree | `@zubra/router`: route table from `'use route'`, nested layouts from `'use layout'` (5.17.0) |
| Behaviour as blocks, not code | The kit: `catalog`, `cart`, `checkout`, `reserve`; seven components that take plain data and post plain forms |
| Edits as text edits, formatted | The compiler's request API already answers `format` and `refactor` (extract to component) with edits; `zubra fmt` re-indents and never re-flows (`decisions/formatter.md`) |
| The compiler in a browser | `zubra.wasm` in `@zubra/compiler`; the playground already runs it |
| The compiler in a native app | Rust crate with a library target; a stable library API is already wanted for open.blog |
| Zubra running in a desktop shell | `examples/desktop/focus-timer` (Electron, strict CSP) |

## Measured against `decisions/siblings.md`

The Builder is a tool, not a package with a directive, so the four criteria apply by their intent. Verdict: **passes, conditional on the first spike.**

1. **It removes glue a compiler can see.** Partly. The glue is hand-assembling pages, props, slots, routes and theme tokens, and the compiler can see all of those from `.zb` files (manifest, `--devtools` source positions, route table). It cannot see script logic, so the Builder does not claim to edit it (see "How far no code goes").
2. **Platform primitives that exist.** The DOM and an iframe for the preview, `fetch` and the file system for the project, the WebAssembly compiler. No new platform shape is needed.
3. **The hard, non-UI part is borrowed.** The compiler, formatter and renderer are Zubra's. No AI model, hosting, authentication or payments are built: models stay outside (`zubra mcp` lets the user's own assistant work on the same files), payments are the kit's `pay`. It does not build a visual programming language.
4. **Nothing from core beyond a hook.** **This is the conditional one.** The Builder needs no directive and no output change. It may need a lossless tree: `decisions/formatter.md` (2026-11-09) says the compiler's parser drops template comments and keeps only start positions, which is why `fmt` has its own scanner. If that is still true, the choice in B1 is a Builder-private scanner (as `fmt` did) or one shared tree in core. If it is core, argue it as a fix that three tools need, not as a Builder feature.

Corollary from `decisions/learn-through-output.md`: with the Builder uninstalled or never used, a project's compiled output is the same plain HTML and element module. The Builder writes nothing into `.zb` files that only it can read.

## Design

### Source of truth

The project folder. The Builder reads `.zb` (and the route, theme and package files around it), shows them, and writes `.zb` back. It holds no project file of its own. Selection, undo history and panel layout live in the Builder's own data, never in the project.

### The edit model

Every action in the interface becomes a range-based text edit on a `.zb` file, produced through the compiler's request API (the same channel as `format` and `refactor`), applied, then run through `zubra fmt`. The preview reloads from the saved file. Consequences:

- **Round-trip fidelity is checked, not hoped for.** A test opens every `.zb` in `zubra`, `zubra-ui` and the kit, makes a no-op edit, and asserts the file is byte-identical (after `fmt`) and compiles to the same output. Same shape as `tests/format.rs` in `zubra`.
- **What the Builder edits:** host-tag attributes and props, slot content, adding, removing, moving and wrapping elements, `zb-if` and `zb-each` regions (structure and condition as text), the page's component tree, theme tokens, route and layout files, adding a kit block.
- **What it preserves untouched:** `<script>` bodies, `<style>` bodies, expressions inside `{…}`, comments, JSX components (`.zb.tsx`, `.zb.jsx`, refused by the formatter too). They show as opaque blocks with **Open in editor**.
- **Unknown is not an error.** A construct the Builder does not understand stays as written and is marked; it never blocks opening the project.

### Two modes, one engine

- **Component mode** (the first slice): open one `.zb` file, or pick a Zubra UI component. Edit props from the manifest, see every variant, change theme tokens, and either write into the project or copy the usage snippet or `shadcn add` command.
- **Project mode:** pages and routes, nested layouts, the theme, and kit blocks in a palette. Add a page (creates the file with its `'use route'`), put a layout around a prefix, drop in `catalog-grid`.

### The preview

An iframe running the project's own dev output (`zubra serve` or the unplugin dev server), so it is the real thing, server-rendered, with its real runtime. A selection overlay maps a clicked node to its component host and `source`. Static markup needs the same mapping as the hosts have; that is a compiler change to check in B1, not to assume.

### The shell

Web first, wrapped second. The Builder's own interface is built from Zubra UI (dogfooding, and another real consumer of the library besides the showcase apps). The compiler runs as WebAssembly in the page, or as a long-lived `zubra serve` the shell starts. File access is the File System Access API in Chromium during B1 to B3, then native file access in the wrapper.

Wrapper: **lean Tauri**, because the Rust crate can be called directly, binaries are small, and it matches the project. Fall back to **Electron** if B1's parity check finds the system webviews disagree with Chromium on things the preview depends on (`@scope`, `::part()`, popover, declarative shadow DOM, `grid-lanes`; Zubra's CI has already found WebKit quirks with `::part()` inside `@scope`). Test WebKitGTK on Linux first, where system webviews lag most.

### As a VS Code custom editor

The same web app can also ship as a **VS Code custom editor** (a webview panel): right-click a `.zb` file, choose "Open with Zubra Builder", edit visually. It fits the design because the file on disk is already the source of truth, so VS Code's tabs, git and undo history keep working. It costs mostly packaging, with three wrinkles:

- Webviews have no File System Access API, so file reads and writes go as messages to the extension host.
- The preview iframe has to work inside the webview's CSP.
- The extension must be published to the Marketplace **and** Open VSX, so Cursor, Windsurf and VSCodium users get it. The Zubra language extension is not on Open VSX yet; the Builder extension is a reason to close that gap.

**Forking VS Code (as Cursor did) is declined.** Cursor forked because it had to change the editor's core (inline completions, the diff UI, model integration). The Builder needs none of that. A fork means rebasing on VS Code's monthly releases indefinitely, Microsoft's Marketplace terms restrict forks, the audience (small businesses, and developers who already have an editor) does not want a full IDE, and a fork locks the shell to Electron. Revisit only if the Builder ever needs to change the editor itself.

### How far "no code" goes

| Covered | Not covered |
|---|---|
| Layout and composition from Zubra UI | Custom `let`s, derived values, effects |
| Props, variants, slots, theme tokens | Writing an action (`'use server'`) or a sync collection |
| Pages, routes, nested layouts | Arbitrary `load` functions |
| Kit blocks configured by props | Anything that needs a new kit rule |

The line is deliberate: past it, the honest tool is a code editor, and the Builder links to one. A visual language for logic would be a second product and a lock-in the project's own decisions argue against.

**The open design problem is block wiring.** A kit component such as `cart-panel` "posts plain forms to the app's routes". Dropping it onto a page does nothing unless the app also has those routes and actions. So a kit block in the palette has to be a **recipe**: the component, the route files, the action wiring and the config it needs, inserted together. Recipes belong to the kit, not the Builder (the kit says what a catalog needs; the Builder only inserts and configures). B5 decides whether this works for one block before building more.

## Stages

Spikes may run now: they are days of work and tell us whether the plan holds. The build waits for the gate.

| # | Stage | Done when |
|---|---|---|
| **B0** | **Decide.** Confirm each "already in" row against the repositories. Short ADR: the Builder is a separate repository, the `.zb` files are the source of truth, no AI in the Builder, and the core question in decision 3. | Table confirmed or corrected; ADR written |
| **B1** | **Spikes.** (a) **Tree:** does the parser, or a private scanner, give spans for every template node and keep comments? Run the no-op round-trip over all `.zb` files in three repositories. (b) **Click to source:** a page in a browser loads the wasm compiler and a preview iframe; clicking a component host reports file and line; check what static markup needs. (c) **One edit:** change one prop in an inspector; the file changes by a one-line diff, `fmt` is idempotent, the preview reloads. (d) **Shell parity:** the same preview page in WebView2, WKWebView and WebKitGTK against Chromium, over the platform features listed above. | (a) 100% byte-identical no-ops, or a list of exact failures. (b) and (c) work on a Zubra UI component page. (d) a table of what differs |
| **Gate** | **A second app is hand-assembled** (the theatre app is next) and the repeated steps are written down. Same gate that unparked the router. Without it, the Builder automates a guess. | The list exists and the Builder's first features are chosen from it |
| **B2** | **Component mode.** Open a `.zb` file or a Zubra UI component; props from the manifest; every variant; edits written back. | Every Zubra UI component opens, and each prop edit passes the round-trip test |
| **B2b** | **VS Code custom editor** (optional). Package component mode as a custom editor for `.zb` files; file access through the extension host; published to the Marketplace and Open VSX. | A `.zb` file opens in the Builder from VS Code and Cursor, an edit made there appears in the file and in VS Code's undo history |
| **B3** | **Theme panel.** Lift the site's theme editor; edit tokens and scoped themes; writes theme set files. | A theme made in the panel produces the same CSS as the site's editor, byte for byte |
| **B4** | **Project mode.** Pages, routes, nested layouts; move, wrap and delete elements; undo. | Build a three-page app with a layout from empty, then open it in VS Code: `zubra check` passes and no file has Builder-specific content |
| **B5** | **One kit recipe.** The kit's `catalog` + `cart` + `checkout` as a recipe: component, routes, actions and config inserted together. | Tailgate's shopping path rebuilt from the palette, its browser tests passing unchanged |
| **B6** | **The desktop wrapper** (Tauri or Electron per B1d), project-folder trust, signed builds for Windows and macOS, and an update path. | Installs and opens a project on all three systems |
| **B7** | **Release and survey.** | Questions below asked of real users |

## Out of scope

A fork of VS Code; a visual language for script logic; a hosted service, accounts or sync of projects; AI inside the Builder; deployment and hosting; collaboration (Sync could carry it later, not now); importing sites from other tools; mobile.

## Risks

- **One author on seven layers.** Zubra's ecosystem roadmap already lists six. The gate and the small stages exist for this reason; if B1 is slow, stop there.
- **Round-trip fidelity is the whole product.** A builder that reformats or loses someone's file once is not used again. B1a gates everything after it.
- **A project is code that runs.** Opening a folder runs its scripts and server halves in the preview. Treat it like a workspace in VS Code: a trust prompt before the first run, the preview in a sandboxed iframe, and no Builder capability reachable from project code. Add the Builder to the security audits Zubra already runs.
- **Scope drift toward Webflow, Plasmic and Builder.io.** Their ground is hosted, closed and all-in-one. The Builder's ground is local, open and real files. Features that need a hosted service are out.
- **System webviews.** If B1d shows large differences, Tauri's size advantage may not be worth it.
- **Distribution cost.** Windows signing and macOS notarization cost money and time, and fall on one person. B6 comes last for that reason.
- **Kit recipes may be heavier than expected** (B5), because blocks reach into routes and actions.
- **A palette is only as good as the manifest.** Props left as free types (`text-field`'s `type`, `cluster-layout`'s `justify` and `align`) show as free text boxes.

## Decisions needed

1. **Repository.** `zubra-js/zubra-builder`, public, ISC like the others? Recommendation: yes.
2. **Shell.** Web first, then wrap; lean Tauri, fall back to Electron on B1d's result? Recommendation: yes.
3. **The tree.** A private scanner in the Builder, as `fmt` has, or one lossless tree in core shared by `fmt`, `refactor` and the Builder? Recommendation: decide after B1a; prefer core if two other tools gain from it.
4. **Unknown constructs.** Preserve and mark opaque, never refuse to open? Recommendation: yes.
5. **First user.** General developers in component mode first, with Potomac Solutions' businesses as the first project-mode users (theme, catalog and pages are what a business changes)? Recommendation: yes.
6. **Recipes.** Do they live in the kit, with the Builder only inserting them? Recommendation: yes.
7. **VS Code.** Ship a custom editor after B2 (B2b), and decline forking VS Code? Recommendation: yes to both.
8. **Start now?** Run B0 and B1 now and hold the build for the gate? Recommendation: yes; they are days of work and could also stop the idea cheaply.

## Survey questions it leaves

Which steps of building a Zubra app do you repeat? Would you use a visual editor if every change were a readable edit to the `.zb` file, and you could open the project in your own editor at any point? Who should it be for: developers who want to move faster, or the people they build sites for? When you assemble pages, what do you reach for that a palette would not have?
