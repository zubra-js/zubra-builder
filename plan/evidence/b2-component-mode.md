# B2: component mode, measured against the MVP

*Run on 2026-12-06 with the same toolchain as B1 (`plan/evidence/b1-spikes.md`). Zubra UI is the pinned `8ee30e2`.*

```sh
npm run dev                                                           # the Builder, http://localhost:5173
ZUBRA_DIR=../zubra ZUBRA_UI_DIR=../zubra-ui KIT_DIR=../kit npm test   # 51 Node tests
npx playwright test                                                   # 62 browser tests
```

## The acceptance test

**What the roadmap and the brief ask:**
- every Zubra UI component opens in the Builder;
- a scripted test edits each of its props through the same code path the UI uses;
- then it passes the round-trip and compile checks.

### `test/components.test.js`: every component, every prop

**The setup.** The test opens a workspace over all 100 Zubra UI files, as the Builder opens the library by name. For each component it checks that the preview compiles (`compilePreview`, which the UI calls) and that the component has a manifest.

**The edits.** It edits each prop on the component's host tag through the same functions the controller's `onPropEdit` and `onPropReset` call (`src/app/main.js`):
- the value goes in as the inspector's control sends it: a choice's string, a switch's boolean, or a field's text;
- `propCommit` (`src/app/commit.js`) reads it with `valueFromInput`, which must read it back as the value meant;
- `propCommit` aims the edit at the tag by its path, and refuses the edit if the tag has moved;
- `Workspace.edit` then makes the edit.

The test's workspace has the controller's `verify` step too (`verifier`, `src/app/commit.js`), which refuses an edit that adds a compile error. Not run are the DOM event and the controller's guard for a field left by pressing Undo, which the browser tests cover.

Each edit sets a different value of the prop's kind:
- **choice:** another choice;
- **boolean:** the opposite;
- **number:** +1;
- **text:** appended text;
- **literal:** one more item or field.

**After each edit it checks that:**
- only the host tag's lines changed, and the file still scans losslessly;
- the file compiles;
- the manifest's default for that prop is now exactly the value set, and no other prop's default moved;
- the edited lines are fmt-clean if they were before;
- the preview still compiles;
- undo gives back the exact bytes.

**After each component** it checks that the file, and the store's copy of it, are as they started, and that the compiled module is unchanged.

| | |
|---|---|
| Components | 100 |
| Opened (preview compiles, manifest read) | **100** |
| Props | 451 |
| Edited and checked | **451** |
| Shown read-only | 0 |
| Edits laid out by `formatRange` (fmt-clean host lines) | 9 |

No prop is read-only, because every Zubra UI default is text or a literal the Builder reads. That includes the four JavaScript object literals: `chat-message`'s `message`, `date-range`'s `value`, `settings-block`'s `value` and `streak-grid`'s `log`.

**The same test for props on child component tags,** such as `signin-block`'s `<toggle-switch>`. Each editable prop is set, reset (if the Builder added it) and undone, and the file must compile and come back byte for byte. That covers 7 child tags in 5 files: 12 edits and 8 resets. 12 props were read-only, all of them expressions such as `checked={remember}`.

### The browser: `e2e/component-mode.spec.js` (Chromium)

| Test | What it does |
|---|---|
| Open a folder, select, edit, undo, redo, reload | Opens a folder through the origin private file system, via the same `openDirectory` the picker uses. Then:<br>• clicks `<x-badge>` in the preview: selected at line 7, its props shown with types and defaults;<br>• edits `label` in a text field: exactly one line of the CRLF file changes, and the preview shows the new label;<br>• turns on an unset boolean: the attribute is added after the last one;<br>• undoes with the button and then Ctrl+Z, and redoes;<br>• reloads the page and opens the folder again: the edit is in the file, and the other file is untouched. |
| The component's own defaults | Opening a file selects its host. Editing `count` writes `{3}`, and the preview shows "3 things". `1e999` is refused with "Expected a finite number", and nothing is written. The comment and `{…}` expressions are unchanged. |
| A file changed by another editor | The file is changed in the folder behind the Builder's back. The next edit is refused, the file is not overwritten, and the inspector shows the file as it is now. |
| Every Zubra UI component opens and runs | Opens all 100 from the picker. Each preview's bridge reports ready, the element is defined, its host is selected, and the page has no errors. |
| Zubra UI by name | Editing `toggle-switch`'s label is a one-line change in the in-memory copy, the preview shows it, **Save as…** is offered, and undo restores it. |

**Run counts,** after the seventh check (below):
- the whole browser suite: 62 tests, 186 of 186 with `--repeat-each 3`;
- the whole Node suite: 51 tests, with `ZUBRA_DIR` at an export of zubra `a12b622b` (`plan/evidence/b1-spikes.md` says how).

## The MVP definition, item by item

| # | MVP | Where it's shown |
|---|---|---|
| 1 | Opens a folder of `.zb` files (File System Access, Chromium), or a Zubra UI component by name | **Open folder…** (`showDirectoryPicker`) and the component picker. Tests: the folder test (OPFS, the same handle type) and the every-component test. JSX components (`.zb.tsx`, `.zb.jsx`) are listed and previewed where a `.zb` uses them, but never opened for editing. A component imported from a package (`zubra-ui/components/x.zb`) is previewed from the folder's own `node_modules`, or, for Zubra UI, from the Builder's copy when the folder has none (`e2e/mvp-check-2.spec.js`). |
| 2 | The component runs in a sandboxed preview, with the real compiled output and runtime | `@zubra/compiler`'s `zubra.wasm` compiles in the page and `@zubra/runtime` 6.0.6 runs it, in an `<iframe sandbox="allow-scripts" srcdoc>` at an opaque origin. Its Content Security Policy lets it load only the Builder's `/__preview/` files and `data:`/`blob:` URLs, so nothing it loads reaches another server (navigating itself away still can: Q9). It can't change a file or ask for an undo. Tests: every-component; `e2e/security.spec.js` (6 tests). |
| 3 | Clicking an element selects it and shows its file and line | B1b. Tests: the folder test (line 7), `e2e/spikes.spec.js`. Static markup too, with the Builder's marks, and disabled controls (selected on the press's release, since Chromium sends them no click). The inspector's trail, Escape, a click on the stage and the tree select the component again, or any tag between it and the selection. |
| 4 | An inspector lists the props from the manifest (types, defaults, enum values as choices) and edits them | One control per manifest prop:<br>• a union of strings is a `select-field` of its values;<br>• `boolean` is a `toggle-switch`;<br>• `number` and `string` are `text-field`s;<br>• anything else is a literal field.<br>Each control shows the type and the default (on a child tag: "not set · default …"). Read-only props say why. |
| 5 | Every edit is a minimal text edit, run through `zubra fmt`, then the preview reloads. Script, style, `{…}`, comments and JSX are never touched | **Minimal edit:** the edit is the value's own range, or one inserted attribute.<br>**fmt:** `formatRange` lays out the touched lines when they were fmt-clean before (open question Q1).<br>**Reload:** a new iframe after every edit.<br>**Untouched:** B1a's corpus round-trip and the acceptance test check that nothing else changes. |
| 6 | Undo and redo | The Undo and Redo buttons, and Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y, everywhere in the Builder's window except a field holding typing not yet written (that is the field's own undo). While the keyboard focus is inside the preview (reached with Tab), keys are the preview's: the Builder never takes undo from it (round 2). Each step writes the exact previous text, only if the file still holds what the Builder wrote. |
| 7 | The Builder's own UI is built with Zubra UI | The Builder is a Zubra app. Its page is two Zubra components, compiled by `@zubra/unplugin`:<br>• `src/app/views/builder-app.zb`: the bar, the files, the problems, the preview pane and the status line;<br>• `src/app/views/builder-inspector.zb`: one control per prop.<br>They are made of Zubra UI components from `zubra-ui@8ee30e2`: `select-field`, `action-button`, `toggle-switch`, `tree-view`, `text-field`, `alert-banner`, `empty-state` and `copy-button`. The theme is Zubra UI's (`themes/default.css`).<br>Both take data in through props and send actions out through events. `builder-inspector` is a leaf; `builder-app` contains it. The controller (`src/app/main.js`) holds the workspace, the preview and the selection, as Zubra's component guide puts app state outside components. |

## Checking the MVP by using it

Before this PR, two independent agents ran a check against the 7 items above:
- one used the running Builder in Chromium, through realistic sessions;
- one reviewed the B2 changes and tests.

Each finding was then given to a second agent, who had to reproduce it from scratch. 10 were reproduced and confirmed, and all 10 are fixed. Each fix has a test:
- `e2e/mvp-gaps.spec.js`: 8 browser tests.
  - Against the code before the fixes, the first 7 fail.
  - The 8th, for the status line, was added by the second check (below), which found that fix had no test. With the fix undone, it fails: `Expected substring: "Wrote /a-first.zb"`, `Received string: "Wrote /b-second.zb: word, 1 line changed."`.
- `test/inspector.test.js`: 2 Node tests.

| Severity | Finding | Fix |
|---|---|---|
| medium | Opening a file that doesn't compile left the previous file's preview up and live. A click in it threw, and the inspector lost its props. | The preview is replaced by a note. The inspector reads the file's own imports. Clicks from an old preview are ignored, and manifests are cached by file and text. |
| medium | A `.zb` that imports a JSX component (`.zb.tsx`) couldn't be previewed (ZB7003) | The stores list JSX components and the preview compiles them. They are never marked up or edited, and opening one from the tree says so. |
| medium | A file changed by another editor was shown as the Builder first read it | Before each preview the Builder re-reads the files it shows. A changed file is taken as it is now, and its history is dropped (`Workspace.sync`). |
| low | Ctrl+Z did nothing after a click in the preview, because the focus was in the iframe | After a click in the preview, the Builder takes the keyboard focus back, so the Builder's own key handler gets Ctrl+Z. (A first fix had the preview's bridge forward the keys as a message; the second check showed that project code could send that message too, so it was removed.) |
| low | Pressing Redo with a field half-typed committed the field first, which cleared the redo step | Text typed into a field and left because Undo or Redo was pressed is dropped, with a message |
| low | The status line named the wrong file when an edit was committed by opening another file | The edit keeps its own file key |
| low | Opening a folder and coming back to a Zubra UI component discarded the library edits, and the picker ignored the same name | The library workspace and its history are kept while a folder is open. Opening a folder clears the picker. |
| low | The hover outline marked an element inside a child component, which a click doesn't select | The outline uses the click's rule: only marks in the opened file |
| low | The hover outline stayed on after the pointer left the preview | It is cleared when the pointer leaves |
| low | A required prop was described as "default · required: it has no default" | Only an editable host prop says "default"; others are read-only, with the reason |

The checkers also showed that the B2 test never checked the value a child-tag edit wrote. It checked only that the file compiled and that undo restored it. The test now reads each child tag back and compares it with the value set.

## The second check

After the fixes above, three more independent agents checked the branch:
- **Use:** one used the Builder in Chromium, with about 30 scripted sessions. It made every host-prop edit on all 100 components, worked through multi-file folders, CRLF, unicode, edge values, races and undo chains. It found no data loss: every diff was the intended bytes only, and every undo chain came back byte for byte.
- **Code:** one reviewed the code for correctness and security bugs, each with a reproduction script.
- **Docs:** one checked about 190 claims in the docs against the code and against runs.

Each finding below was reproduced before it was fixed. Each fix has a test that fails against the code before it. The new tests are in `e2e/races.spec.js`, `e2e/security.spec.js`, `e2e/mvp-check-2.spec.js`, `test/review.test.js` and `test/inspector.test.js`.

**The run against the old code** (`git stash` of `src/`):
- the 4 race and security tests failed, and so did the leading-zero test;
- 7 of the 8 in `mvp-check-2` failed; the other checks that leaving doesn't ask once every edit is undone, so it passes either way.

A last review of the fixes, before they were committed, found the package-import bug in the table below and nothing else. It checked:
- traversal out of `node_modules`;
- the variants markup's escaping;
- selection on release (right click, drag, keyboard, picking off);
- the focus-back, which never takes the focus from an inspector field;
- the refresh guard and `beforeunload`.

It also showed that the preview can still navigate itself to another server. That was already true before these fixes, and the policy can't stop it; it is now written down (ADR 0001; Q9).

| Severity | Finding | Fix |
|---|---|---|
| medium (security) | **Project code could undo the user's edits.** It could read the preview's channel token from its own document and post the `history` message, which undid Builder edits on disk, in any file. | The message is gone. After a click in the preview the Builder takes the keyboard focus back, so Ctrl+Z is a key press in the Builder's own window. |
| medium (security) | **The preview could send data out.** The policy allowed `img-src https:`, so an image URL could carry what project code read to any server. | `https:` removed. A test tries an image, a stylesheet, a CSS background, `fetch` and `sendBeacon`, and none reaches the network. |
| medium | **A queued edit could go to the wrong tag.** An edit waiting behind a slow write went to whatever was selected when it ran. | Each edit carries the file, path and tag the inspector showed when it was committed. It is refused if that tag is no longer there. |
| medium | **A slow refresh could leave the wrong preview up.** One that began earlier could replace the preview of the file now open. | A refresh that another has overtaken stops. |
| medium | **A disabled button couldn't be selected.** A click on one in the preview selected nothing, and the inspector kept the old selection (`step-indicator`, `page-nav`). | Selection happens on the press's release. |
| medium | **Package imports didn't preview.** A folder whose components import Zubra UI as a package (`import 'zubra-ui/components/action-button.zb'`) had no preview. | Package components are read from the folder's `node_modules`, or from the Builder's Zubra UI, and keyed by specifier as the compiler loads them. The bare import `join` leaves behind is dropped (upstream Z6). |
| medium | *(found by a review of these fixes before commit)* A package component that imports its siblings (Zubra UI's `pricing-block`, `signin-block`, …) had no preview in a folder, and a package's own `.js` was read from the folder's top level | Each compiled module keeps its file's key, so its imports resolve from there. A package's scripts are read from its `node_modules` folder, under their own import-map prefix. |
| low | `{010}` was read as 10, but in a module it is a syntax error | Numbers with a leading zero aren't literals the Builder reads |
| low | `image-gallery`'s demo fetched `gallery/gallery.json`, a file of Zubra UI's site that the package doesn't have | Demo values that name a site file are left out; the Builder gives the gallery four placeholder photos as `data:` SVGs |
| low | A choice prop written with a value outside its type showed an empty select | The written value is listed first, marked "not one of its values" |
| low | A file with a byte-order mark got contradictory notes | The note says the compiler doesn't accept the mark (upstream Z5), and offers prop edits only when the compiler can read the props |
| low | Edits to a Zubra UI component opened by name were lost on reload, with no warning | The status says "in the in-memory copy (Save as… keeps it)", and leaving with an edit not undone asks first |

The docs check found 13 claims that were wrong or stale, and two places where the roadmap and the code disagreed. All are corrected in ADR 0001, the B0, B1 and B2 evidence, `plan/upstream-requests.md` and the roadmap's edit model:
- **The acceptance test.** It now goes through the inspector's input path (`valueFromInput`), and still edits 451 of 451 props. The third check made it run the controller's own `propCommit` rather than a copy of its steps.
- **B1's refusal counts,** re-run at zubra `a12b622b`: 25 `lang="ts"` edits, and one ZB4015.
- **The list of the 79 files that aren't fmt-clean,** now actually in the B0 evidence.

## The third check

A workflow ran three more finders against the pushed commit (`9fa3c40`):
- **use:** driving the Builder in Chromium, the newest features first;
- **code:** a review of the scanner, the edits and the history;
- **spec:** the brief's rules, and every claim that commit added.

Each finding then went to a separate verifier, who had to reproduce it from scratch, and judge whether it was in scope. Of 14 findings, 13 were reproduced and in scope, and all 13 are fixed.

The new tests are `e2e/mvp-check-3.spec.js` (7 browser tests) and, in `test/usage.test.js`, one new Node test and new checks in two existing ones. With `src/` stashed, all 7 browser tests fail. Three of the 13 fixes are a doc edit (the ADR), a config change (Playwright's output folder) and a test change (the acceptance test), so they have no failing test of their own.

| Severity | Finding | Fix |
|---|---|---|
| medium | **No way back to the component.** After a click inside a component's template, its own props couldn't be selected again. In `text-field` every click lands inside; re-picking, Escape, the tree and the stage did nothing. | Four ways back, each tested:<br>• a **trail** above the inspector's heading: the component, then each tag down to the selection;<br>• a click on the stage around the component;<br>• **Escape**: the parent tag;<br>• the open file picked again in the tree. |
| medium | **Ctrl+Z right after an inspector edit didn't undo it.** It did nothing after a choice, and after a text committed with Enter it reverted only the field. | Ctrl+Z is the Builder's unless a field holds typing not yet written. A select menu never does. |
| medium | **Some choice props weren't offered as choices.** A union written with single quotes, across lines, in parentheses, or with `\|` in a value became a text field, and Show variants found none. | `unionOfStrings` reads the type the way it is written |
| medium | **A deleted or renamed file froze the preview.** If it was an imported file, the preview stopped updating with no message, and the page logged an error. | `Workspace.sync` reports a file that is gone, and the folder is listed again. A missing import is a problem; a gone open file says so. |
| medium | **One non-UTF-8 `.zb` stopped the folder opening.** Opening that file from the tree left the previous preview up under its name. | The first file opened is a readable one. Opening an unreadable file says why and changes nothing. |
| medium | **The preview's policy allowed the whole dev-server origin**, not only `/__preview/` as the ADR and this file said | Every source is the path `<origin>/__preview/` (`test/usage.test.js` checks each directive) |
| low | **The acceptance test copied `onPropEdit`'s steps** instead of running them | The edit logic is in `src/app/commit.js`, which both the controller and the test call |
| low | **Overlay variants couldn't be opened.** `side-sheet`'s variants stayed closed, because the one opener opened only the main instance. | Each variant has its own opener |
| low | **The selection box went on the main instance** after a click in a variant | The box goes on the instance pressed |
| low | **A text selection in the Builder could pick.** A drag released over the preview picked an element. | Only a press that began in the preview picks |
| low | **A quote in a folder name broke the "Use it" snippet** | The path is escaped; the test compiles the snippet |
| low | **The ADR called `format::scan` `pub(crate)`.** It is private to the module (zubra `a12b622b`, `src/format.rs:365`). | Corrected |
| low | **The cited results could be deleted.** A Playwright run deleted `test-results/corpus.json`, which the B1 evidence cites. | Playwright writes to `test-results/e2e/` |

The one finding not taken: a keyboard-only user can't select an element that takes no focus, such as `<h1>` or `<status-badge>`. The verifier judged this a feature the MVP doesn't ask for: the brief says *clicking* selects. The trail and Escape now cover parents, and it is listed under the limits.

## The fourth check

The same workflow ran against `c64b9f3`. Of 13 findings, all 13 were reproduced by a separate verifier and judged in scope; none was rejected. All are fixed.

The new tests are `e2e/mvp-check-4.spec.js` (6 browser tests), a stronger `image-gallery` test in `e2e/mvp-check-2.spec.js`, two Node tests in `test/review.test.js` and one in `test/usage.test.js`. With `src/` and `vite.config.js` stashed, all 7 browser tests fail.

| Severity | Finding | Fix |
|---|---|---|
| medium | **Undo and Redo couldn't be reached with Tab.** The tool-bar's one tab stop was set while both buttons were disabled, and never moved. | Two buttons in a labelled group, each its own tab stop. After a keyboard Undo or Redo the focus moves to the other button, not to the page. |
| medium | **`radio-group`'s variants shared one radio name.** All instances were one native radio group, so only one could show its value. | Each variant gets its own `name` (the attribute and the prop) |
| medium | **`image-gallery`'s placeholder photos didn't show.** They were `data:` SVGs, which the runtime refuses to bind to `src`. Round 2's test only counted the `<img>` elements. | The photos are files the Builder serves (`/__preview/demo/`). The test checks that each one loaded (`naturalWidth`) and that the console logs no "unsafe URL". |
| medium | **A changed `.js` helper stayed stale** in the preview until the folder was reopened | Scripts are read from the folder for each preview |
| medium | **A `.zb` added outside the Builder wasn't found** when a file imported it | An import of a file not in the list reads it; if it is there, it joins the list and the tree |
| medium | **A literal of the wrong kind was written** (`items="three"` for an array prop) and reported as success, and the file stopped compiling (ZB4007) | An edit must add no compile error (`addedErrors`, through the workspace's new `verify` step). Otherwise it is refused before anything is written. |
| low | **Escape moved the selection from inside an inspector control** (a select menu, a switch, an unchanged field) | Escape moves the selection only outside any control |
| low | **Enter or Space on the open file in the tree did nothing**; only a click selected its component | Both keys do |
| low | **A drag inside the preview selected the element it ended on** | A press that moved picks only if it ends on what it began on |
| low | **The "Use it" snippet didn't compile for a component with required props** | Each required prop is written with a placeholder of its kind; the test compiles the snippet |
| low | **An upper-case use-site name broke the file.** Editing `LABEL="Hi"` to a value that needs braces wrote `LABEL={…}`, which the compiler rejects. | With braces, the prop's own name is written |
| low | **Row 6 of the MVP table said Ctrl+Z works "everywhere".** It doesn't while the keyboard focus is in the preview. | Row 6 and the limits say so |
| low | **The third check's commit message overstated its tests.** It said every fix had a failing test; three are a doc, a config and a test change. | Said so above (history is not rewritten) |

## The fifth check

The same workflow ran against `7ff6849`. It confirmed 9 findings and rejected none; all 9 are fixed.

The new tests:
- `e2e/mvp-check-5.spec.js`: 3 browser tests;
- `e2e/scrollbar.spec.js`: 1 browser test. It is in its own file because it runs Chromium with scrollbars drawn, which Playwright hides headless.
- `test/imports.test.js`: 5 Node tests.

With `src/` stashed, all 4 browser tests fail.

| Severity | Finding | Fix |
|---|---|---|
| medium | **The preview's scrollbar changed the selection.** Dragging its thumb or clicking its track selected the component, because a press on a scrollbar counted as a click on the stage. | A press on a scrollbar isn't a pick |
| medium | **An edit typed within a second of pressing Undo was dropped**, even one typed after the undo | Only the field that had the focus when Undo or Redo was pressed is dropped, and only once |
| medium | **A commented-out import stopped the preview.** An import in a component's script that was commented out (`// import './old.zb'`), or one inside a string, was taken for a real one, so the preview failed or pulled in a file that doesn't compile. | Imports are found by a small lexer that skips comments, strings, template literals and regular expressions (`src/core/imports.js`). It reads only a `.zb` file's `<script>` blocks. |
| medium | **The acceptance test skipped the `verify` step the UI's workspaces have** | The step is `verifier` in `src/app/commit.js`; the controller and the test both build their workspace with it. Still 451 of 451. |
| low | **Enter in a form field in the preview selected the form's submit button.** The browser clicks it for the field. | A keyboard click picks only the focused element |
| low | **Elements inside a `<textarea>` were marked,** and the marks showed up as text in the preview | Nothing inside a raw-text element is marked |
| low | **Reset failed on `label="1"tone="2"`.** Removing `label` ran the tag name into `tone`, and the edit was refused. | One space is kept when the next attribute follows directly |
| low | **The MVP table's row 7 was out of date.** It listed `tool-bar`, which is gone, and left out `copy-button`. | Corrected |
| low | **The third check's notes overcounted its Node tests.** They said three new ones in `test/usage.test.js`; there was one, plus new checks in two existing ones. | Corrected |
## The sixth check

The same workflow ran against `e1b6baf`. It confirmed 9 findings and rejected 1: losing the open folder when a Zubra UI component is opened by name, which is how Q3 and the picker work. Eight are fixed. The ninth, `toast-region`'s variants, is a limit: its toasts are in the browser's top layer, which no box on the page can hold.

While writing a test for the Undo fix, the test itself found one more bug, which is fixed too:
- **The bug:** the inspector is shown again when the preview is ready, and that second showing put every field back to its value. Text typed in the short wait after opening a file was wiped.
- **The fix:** rows that haven't changed aren't given again.

The new tests are `e2e/mvp-check-6.spec.js` (5 browser tests) and two Node tests in `test/review.test.js`. Against the code before the fixes:
- with `src/` stashed, the 4 tests written for the round's findings fail;
- with only the row change undone, the fifth (the typing test) fails, receiving `"b"`.

| Severity | Finding | Fix |
|---|---|---|
| medium | **While picking, a press still worked the component.** A range moved, `split-panel` resized and `color-picker` changed colour; only the click was kept from the page. | While picking, the whole press (`pointerdown`, `pointermove`, `pointerup`, mouse and touch events, `dragstart`) is kept from the page. A press on a scrollbar still scrolls. |
| medium | **Undo could stick for good.** If the top step's file had been deleted, renamed or made non-UTF-8 outside the Builder, every Undo failed on it. | The workspace drops that file's steps when it can't write them back, and says which file. The folder is listed again. |
| medium | *(found by its test)* **Typing right after opening a file was wiped** when the preview became ready | Unchanged rows aren't given again |
| low | **A keyboard pick lost the user's place.** After a pick with Enter, the focus left the preview and the next Tab started again at its first control. | The bridge says whether a pick was the pointer's or the keyboard's; only a pointer pick takes the focus back (for Ctrl+Z) |
| low | **A trail step or Reset pressed from the keyboard dropped the focus to the page** | The focus goes to the trail's next step or the first prop (trail), or to the prop's own control (Reset) |
| low | **A file of lone CRs got LF breaks** when fmt laid out an edit in it | The layout's line breaks are the file's own |
| low | **Two control characters on line 28 of this file.** A PowerShell string had turned a backtick-v into a vertical tab. | Rewritten. Docs are no longer written through expanding PowerShell strings, and a scan for control characters found no other. |
| low | **PR #3's description said every fix has a failing test** | Reworded: every code fix has one; doc, config and test-only corrections are listed as such here |
| low | **The acceptance test found imports with a regex** that the app had dropped | It uses `zbImports`, as the controller does. Still 451 of 451. |

## The seventh check

The same workflow ran against `8aeeb16`. It confirmed 6 findings and rejected none; all 6 are fixed. The new tests are `e2e/mvp-check-7.spec.js` (4 browser tests) and one Node test in `test/review.test.js`. With `src/` stashed, all 4 browser tests fail.

| Severity | Finding | Fix |
|---|---|---|
| high | **A long inspector made the whole page scroll.** Zubra UI `copy-button`'s hidden status is absolutely placed, and with no containing block it stretched the page. Scrolling past the inspector's end then scrolled the Builder away; at 900×700 the window went blank. | The inspector pane is its own containing block (`position: relative`) |
| medium | **Text typed but not committed went to the next tag picked.** If the next tag was alike, it was written there; if the next was a plain element, it was lost without a word. | Before the selection moves, the field is left, which commits it to the tag it was typed for. A field showing another tag shows that tag's value. |
| medium | **Keyboard focus stayed on the old control after a click in the preview.** Escape did nothing, and the arrow keys worked the control that last had the focus. | A pointer pick always moves the focus to the preview's frame |
| medium | **An edit to a component's default was checked only in its own file.** Its users could stop compiling (`items={[]}` to `items=""`). | The check also compiles every file that uses the component, directly or through others (`importersIn`, `src/core/imports.js`) |
| medium | **The check couldn't see new errors in a file that already had one.** The compiler reports a file's first error only, and every file with a byte-order mark stopped at 1:1. | A leading mark is left out of the check. For a file that already has an error, the edit is written with a note that it couldn't be checked. |
| low | **Double, right and middle clicks reached the component while picking** | They are kept from the page too |

## The roadmap's component mode: every variant, and how to use it

The roadmap's component mode also promises "see every variant" and "copy the usage snippet or `shadcn add` command". Both are now in the Builder (open question Q8; theme tokens are B3).

- **Show variants:** a switch in the bar. The preview adds one instance of the component per value of each prop with a fixed set of values, labelled. A click in a variant selects as in the main instance. `e2e/variants-usage.spec.js` opens all 100 components with it on:

  | | |
  |---|---|
  | Components with variants | 22 |
  | Variant instances | 86 |
  | Defined, with the labelled value set | 86 |

  A component without such props says it has none.
- **Use it:** the inspector ends with:
  - the snippet that imports and uses the component;
  - for a Zubra UI component, `npx shadcn add https://zubra-js.github.io/zubra-ui/r/src/<name>.json`, the registry item that writes `src/components/<name>.zb` (zubra-ui `scripts/build.mjs`).

  Each has Zubra UI's `copy-button`. `test/usage.test.js` and the browser test check both modes.

## Limits that remain

None of these blocks an item above. Each is listed so nobody finds it by surprise.

- **Formatting is per edit, and only where the lines were clean** (Q1). In Zubra UI's 74 unformatted files, an edit is written as typed. 9 of the 451 acceptance edits were laid out by fmt.
- **Expressions are read-only.** A prop written as `{someVar}`, or as text with `&…;` on a child tag, is shown with its reason and an instruction to edit it in the file.
- **Plain elements have no inspector.** The MVP edits component props; selecting a `<p>` shows its file and line only.
- **Script imports.** A component's relative `.js` and `.mjs` imports are previewed from the folder. TypeScript (`.ts`) and CSS imports are reported as problems, not previewed.
- **`npm run dev` only.** The preview's runtime is served by the dev server's middleware; `vite build` output doesn't include it.
- **Packages are read at `node_modules/<specifier>`.** A package whose `exports` map a component somewhere else isn't followed. Zubra UI has no `exports`.
- **A preview can navigate itself away** and so send one request to any server (Q9). The policy stops everything it loads, but not that. The B6 wrapper can refuse it.
- **Variants of a component that draws in the browser's top layer** (`toast-region`'s toasts, popovers) draw where the component puts them, at the page's edges, not in their figure. No box on the page can hold a top-layer element.
- **Undo keys while the preview has the focus.** If the keyboard focus is inside the preview, reached with Tab, Ctrl+Z goes to the preview, not the Builder. The Builder takes no undo request from project code. A click in the preview gives the focus back to the Builder.
- **Selecting by keyboard reaches only what takes the focus.** Enter or Space on a focused control in the preview selects it, and the trail and Escape reach its parents. An element that takes no focus (an `<h1>`) needs a click.
- **No focus without a press in the preview.** A component that moves the focus as it opens (a dialog with `open` set) can't do so until the preview has been used. Chromium's sandbox blocks it ("focus-without-user-activation"). Allowing it would let project code take the keyboard focus from the inspector while the user types, so it stays blocked.
- **Chromium only for folders.** Opening a folder needs the File System Access API (Chrome, Edge, WebView2). Opening a Zubra UI component by name works in any engine B1d tested.
