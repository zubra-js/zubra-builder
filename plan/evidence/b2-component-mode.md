# B2: component mode, measured against the MVP

*Run on 2026-12-06 with the same toolchain as B1 (`plan/evidence/b1-spikes.md`). Zubra UI is the pinned `8ee30e2`.*

```sh
npm run dev                                                           # the Builder, http://localhost:5173
ZUBRA_DIR=../zubra ZUBRA_UI_DIR=../zubra-ui KIT_DIR=../kit npm test   # 34 Node tests
npx playwright test                                                   # 19 browser tests
```

## The acceptance test

**What the roadmap and the brief ask:**
- every Zubra UI component opens in the Builder;
- a scripted test edits each of its props through the same code path the UI uses;
- then it passes the round-trip and compile checks.

### `test/components.test.js`: every component, every prop

**The setup.** The test opens a workspace over all 100 Zubra UI files, as the Builder opens the library by name. For each component it checks that the preview compiles (`compilePreview`, which the UI calls) and that the component has a manifest.

**The edits.** It edits each prop on the component's host tag through `Workspace.edit` with `propEdit`, which is the inspector's `onEdit`. Each edit sets a different value of the prop's kind:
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

No prop is read-only, because every Zubra UI default is text or a literal the Builder reads. That includes the three JavaScript object literals (`chat-message`'s `message`, `date-range`'s `value`, `settings-block`'s `value`).

**The same test for props on child component tags,** such as `signin-block`'s `<toggle-switch>`. Each editable prop is set, reset (if the Builder added it) and undone, and the file must compile and come back byte for byte. That covers 7 child tags in 5 files: 12 edits and 8 resets. 12 props were read-only, all of them expressions such as `checked={remember}`.

### The browser: `e2e/component-mode.spec.js` (Chromium)

| Test | What it does |
|---|---|
| Open a folder, select, edit, undo, redo, reload | Opens a folder through the origin private file system, via the same `openDirectory` the picker uses. Then:<br>• clicks `<x-badge>` in the preview: selected at line 7, its props shown with types and defaults;<br>• edits `label` in a text field: exactly one line of the CRLF file changes, and the preview shows the new label;<br>• turns on an unset boolean: the attribute is added after the last one;<br>• undoes with the button and then Ctrl+Z, and redoes;<br>• reloads the page and opens the folder again: the edit is in the file, and the other file is untouched. |
| The component's own defaults | Opening a file selects its host. Editing `count` writes `{3}`, and the preview shows "3 things". `1e999` is refused with "Expected a finite number", and nothing is written. The comment and `{…}` expressions are unchanged. |
| A file changed by another editor | The file is changed in the folder behind the Builder's back. The next edit is refused, the file is not overwritten, and the inspector shows the file as it is now. |
| Every Zubra UI component opens and runs | Opens all 100 from the picker. Each preview's bridge reports ready, the element is defined, its host is selected, and the page has no errors. |
| Zubra UI by name | Editing `toggle-switch`'s label is a one-line change in the in-memory copy, the preview shows it, **Save as…** is offered, and undo restores it. |

**Run counts:**
- the whole browser suite: 19 tests, 38 of 38 with `--repeat-each 2`;
- the whole Node suite: 34 tests.

## The MVP definition, item by item

| # | MVP | Where it's shown |
|---|---|---|
| 1 | Opens a folder of `.zb` files (File System Access, Chromium), or a Zubra UI component by name | **Open folder…** (`showDirectoryPicker`) and the component picker. Tests: the folder test (OPFS, the same handle type) and the every-component test. JSX components (`.zb.tsx`, `.zb.jsx`) are listed and previewed where a `.zb` uses them, but never opened for editing. |
| 2 | The component runs in a sandboxed preview, with the real compiled output and runtime | `@zubra/compiler`'s `zubra.wasm` compiles in the page and `@zubra/runtime` 6.0.6 runs it, in an `<iframe sandbox="allow-scripts" srcdoc>` at an opaque origin. Tests: every-component; `e2e/security.spec.js`. |
| 3 | Clicking an element selects it and shows its file and line | B1b. Tests: the folder test (line 7), `e2e/spikes.spec.js`. Static markup too, with the Builder's marks. |
| 4 | An inspector lists the props from the manifest (types, defaults, enum values as choices) and edits them | One control per manifest prop:<br>• a union of strings is a `select-field` of its values;<br>• `boolean` is a `toggle-switch`;<br>• `number` and `string` are `text-field`s;<br>• anything else is a literal field.<br>Each control shows the type and the default (on a child tag: "not set · default …"). Read-only props say why. |
| 5 | Every edit is a minimal text edit, run through `zubra fmt`, then the preview reloads. Script, style, `{…}`, comments and JSX are never touched | **Minimal edit:** the edit is the value's own range, or one inserted attribute.<br>**fmt:** `formatRange` lays out the touched lines when they were fmt-clean before (open question Q1).<br>**Reload:** a new iframe after every edit.<br>**Untouched:** B1a's corpus round-trip and the acceptance test check that nothing else changes. |
| 6 | Undo and redo | The Undo and Redo buttons, and Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y, outside text fields. Each step writes the exact previous text, only if the file still holds what the Builder wrote. |
| 7 | The Builder's own UI is built with Zubra UI | The Builder is a Zubra app. Its page is two Zubra components, compiled by `@zubra/unplugin`:<br>• `src/app/views/builder-app.zb`: the bar, the files, the problems, the preview pane and the status line;<br>• `src/app/views/builder-inspector.zb`: one control per prop.<br>They are made of Zubra UI components from `zubra-ui@8ee30e2`: `select-field`, `action-button`, `tool-bar`, `toggle-switch`, `tree-view`, `text-field`, `alert-banner` and `empty-state`. The theme is Zubra UI's (`themes/default.css`).<br>Both components are leaves: data in through props, actions out through events. The controller (`src/app/main.js`) holds the workspace, the preview and the selection, as Zubra's component guide puts app state outside components. |

## Checking the MVP by using it

Before this PR, two independent agents ran a check against the 7 items above:
- one used the running Builder in Chromium, through realistic sessions;
- one reviewed the B2 changes and tests.

Each finding was then given to a second agent, who had to reproduce it from scratch. 10 were reproduced and confirmed, and all 10 are fixed. Each fix has a test:
- `e2e/mvp-gaps.spec.js`: 7 browser tests. Against the code before the fixes, all 7 fail.
- `test/inspector.test.js`: 2 Node tests.

| Severity | Finding | Fix |
|---|---|---|
| medium | Opening a file that doesn't compile left the previous file's preview up and live. A click in it threw, and the inspector lost its props. | The preview is replaced by a note. The inspector reads the file's own imports. Clicks from an old preview are ignored, and manifests are cached by file and text. |
| medium | A `.zb` that imports a JSX component (`.zb.tsx`) couldn't be previewed (ZB7003) | The stores list JSX components and the preview compiles them. They are never marked up or edited, and opening one from the tree says so. |
| medium | A file changed by another editor was shown as the Builder first read it | Before each preview the Builder re-reads the files it shows. A changed file is taken as it is now, and its history is dropped (`Workspace.sync`). |
| low | Ctrl+Z did nothing after a click in the preview, because the focus was in the iframe | The preview's bridge passes Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y to the Builder, but not while you type in one of the preview's own fields |
| low | Pressing Redo with a field half-typed committed the field first, which cleared the redo step | Text typed into a field and left because Undo or Redo was pressed is dropped, with a message |
| low | The status line named the wrong file when an edit was committed by opening another file | The edit keeps its own file key |
| low | Opening a folder and coming back to a Zubra UI component discarded the library edits, and the picker ignored the same name | The library workspace and its history are kept while a folder is open. Opening a folder clears the picker. |
| low | The hover outline marked an element inside a child component, which a click doesn't select | The outline uses the click's rule: only marks in the opened file |
| low | The hover outline stayed on after the pointer left the preview | It is cleared when the pointer leaves |
| low | A required prop was described as "default · required: it has no default" | Only an editable host prop says "default"; others are read-only, with the reason |

The checkers also showed that the B2 test never checked the value a child-tag edit wrote. It checked only that the file compiled and that undo restored it. The test now reads each child tag back and compares it with the value set.

## Limits that remain

None of these blocks an item above. Each is listed so nobody finds it by surprise.

- **Formatting is per edit, and only where the lines were clean** (Q1). In Zubra UI's 74 unformatted files, an edit is written as typed. 9 of the 451 acceptance edits were laid out by fmt.
- **Expressions are read-only.** A prop written as `{someVar}`, or as text with `&…;` on a child tag, is shown with its reason and an instruction to edit it in the file.
- **Plain elements have no inspector.** The MVP edits component props; selecting a `<p>` shows its file and line only.
- **Script imports.** A component's relative `.js` and `.mjs` imports are previewed from the folder. TypeScript (`.ts`) and CSS imports are reported as problems, not previewed.
- **`npm run dev` only.** The preview's runtime is served by the dev server's middleware; `vite build` output doesn't include it.
- **Chromium only for folders.** Opening a folder needs the File System Access API (Chrome, Edge, WebView2). Opening a Zubra UI component by name works in any engine B1d tested.
