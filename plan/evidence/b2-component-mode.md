# B2: component mode, measured against the MVP

*Run on 2026-12-06 with the same toolchain as B1 (`plan/evidence/b1-spikes.md`). Zubra UI is the pinned `8ee30e2`.*

```sh
npm run dev                                                           # the Builder, http://localhost:5173
ZUBRA_DIR=../zubra ZUBRA_UI_DIR=../zubra-ui KIT_DIR=../kit npm test   # 39 Node tests
npx playwright test                                                   # 36 browser tests
```

## The acceptance test

**What the roadmap and the brief ask:**
- every Zubra UI component opens in the Builder;
- a scripted test edits each of its props through the same code path the UI uses;
- then it passes the round-trip and compile checks.

### `test/components.test.js`: every component, every prop

**The setup.** The test opens a workspace over all 100 Zubra UI files, as the Builder opens the library by name. For each component it checks that the preview compiles (`compilePreview`, which the UI calls) and that the component has a manifest.

**The edits.** It edits each prop on the component's host tag the way the controller's `onPropEdit` does (`src/app/main.js`):
- the value goes in as the inspector's control sends it: a choice's string, a switch's boolean, or a field's text;
- `valueFromInput` reads it, and it must read back as the value meant;
- then `Workspace.edit` makes the edit with `propEdit`.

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

**Run counts,** after the second check (below):
- the whole browser suite: 36 tests, 108 of 108 with `--repeat-each 3`;
- the whole Node suite: 39 tests, with `ZUBRA_DIR` at an export of zubra `a12b622b` (`plan/evidence/b1-spikes.md` says how).

## The MVP definition, item by item

| # | MVP | Where it's shown |
|---|---|---|
| 1 | Opens a folder of `.zb` files (File System Access, Chromium), or a Zubra UI component by name | **Open folder…** (`showDirectoryPicker`) and the component picker. Tests: the folder test (OPFS, the same handle type) and the every-component test. JSX components (`.zb.tsx`, `.zb.jsx`) are listed and previewed where a `.zb` uses them, but never opened for editing. A component imported from a package (`zubra-ui/components/x.zb`) is previewed from the folder's own `node_modules`, or, for Zubra UI, from the Builder's copy when the folder has none (`e2e/mvp-check-2.spec.js`). |
| 2 | The component runs in a sandboxed preview, with the real compiled output and runtime | `@zubra/compiler`'s `zubra.wasm` compiles in the page and `@zubra/runtime` 6.0.6 runs it, in an `<iframe sandbox="allow-scripts" srcdoc>` at an opaque origin. Its Content Security Policy lets it load only the Builder's `/__preview/` files and `data:`/`blob:` URLs, so nothing it loads reaches another server (navigating itself away still can: Q9). It can't change a file or ask for an undo. Tests: every-component; `e2e/security.spec.js` (6 tests). |
| 3 | Clicking an element selects it and shows its file and line | B1b. Tests: the folder test (line 7), `e2e/spikes.spec.js`. Static markup too, with the Builder's marks, and disabled controls (selected on the press's release, since Chromium sends them no click). |
| 4 | An inspector lists the props from the manifest (types, defaults, enum values as choices) and edits them | One control per manifest prop:<br>• a union of strings is a `select-field` of its values;<br>• `boolean` is a `toggle-switch`;<br>• `number` and `string` are `text-field`s;<br>• anything else is a literal field.<br>Each control shows the type and the default (on a child tag: "not set · default …"). Read-only props say why. |
| 5 | Every edit is a minimal text edit, run through `zubra fmt`, then the preview reloads. Script, style, `{…}`, comments and JSX are never touched | **Minimal edit:** the edit is the value's own range, or one inserted attribute.<br>**fmt:** `formatRange` lays out the touched lines when they were fmt-clean before (open question Q1).<br>**Reload:** a new iframe after every edit.<br>**Untouched:** B1a's corpus round-trip and the acceptance test check that nothing else changes. |
| 6 | Undo and redo | The Undo and Redo buttons, and Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y, outside text fields. Each step writes the exact previous text, only if the file still holds what the Builder wrote. |
| 7 | The Builder's own UI is built with Zubra UI | The Builder is a Zubra app. Its page is two Zubra components, compiled by `@zubra/unplugin`:<br>• `src/app/views/builder-app.zb`: the bar, the files, the problems, the preview pane and the status line;<br>• `src/app/views/builder-inspector.zb`: one control per prop.<br>They are made of Zubra UI components from `zubra-ui@8ee30e2`: `select-field`, `action-button`, `tool-bar`, `toggle-switch`, `tree-view`, `text-field`, `alert-banner` and `empty-state`. The theme is Zubra UI's (`themes/default.css`).<br>Both take data in through props and send actions out through events. `builder-inspector` is a leaf; `builder-app` contains it. The controller (`src/app/main.js`) holds the workspace, the preview and the selection, as Zubra's component guide puts app state outside components. |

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
- **The acceptance test.** It now goes through the inspector's input path (`valueFromInput`), and still edits 451 of 451 props.
- **B1's refusal counts,** re-run at zubra `a12b622b`: 25 `lang="ts"` edits, and one ZB4015.
- **The list of the 79 files that aren't fmt-clean,** now actually in the B0 evidence.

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
- **No focus without a press in the preview.** A component that moves the focus as it opens (a dialog with `open` set) can't do so until the preview has been used. Chromium's sandbox blocks it ("focus-without-user-activation"). Allowing it would let project code take the keyboard focus from the inspector while the user types, so it stays blocked.
- **Chromium only for folders.** Opening a folder needs the File System Access API (Chrome, Edge, WebView2). Opening a Zubra UI component by name works in any engine B1d tested.
