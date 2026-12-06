# B2: component mode, measured against the MVP

*Run on 2026-12-06 with the same toolchain as B1 (`plan/evidence/b1-spikes.md`). Zubra UI is the pinned `8ee30e2`.*

```sh
npm run dev                                                           # the Builder, http://localhost:5173
ZUBRA_DIR=../zubra ZUBRA_UI_DIR=../zubra-ui KIT_DIR=../kit npm test   # 32 Node tests
npx playwright test                                                   # 12 browser tests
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
- the whole browser suite: 12 tests, 24 of 24 with `--repeat-each 2`;
- the whole Node suite: 32 tests.

## The MVP definition, item by item

| # | MVP | Where it's shown |
|---|---|---|
| 1 | Opens a folder of `.zb` files (File System Access, Chromium), or a Zubra UI component by name | **Open folder…** (`showDirectoryPicker`) and the component picker. Tests: the folder test (OPFS, the same handle type) and the every-component test. `.zb.tsx` and `.zb.jsx` files aren't listed: the store reads `*.zb` only. |
| 2 | The component runs in a sandboxed preview, with the real compiled output and runtime | `@zubra/compiler`'s `zubra.wasm` compiles in the page and `@zubra/runtime` 6.0.6 runs it, in an `<iframe sandbox="allow-scripts" srcdoc>` at an opaque origin. Tests: every-component; `e2e/security.spec.js`. |
| 3 | Clicking an element selects it and shows its file and line | B1b. Tests: the folder test (line 7), `e2e/spikes.spec.js`. Static markup too, with the Builder's marks. |
| 4 | An inspector lists the props from the manifest (types, defaults, enum values as choices) and edits them | One control per manifest prop:<br>• a union of strings is a `select-field` of its values;<br>• `boolean` is a `toggle-switch`;<br>• `number` and `string` are `text-field`s;<br>• anything else is a literal field.<br>Each control shows the type and the default (on a child tag: "not set · default …"). Read-only props say why. |
| 5 | Every edit is a minimal text edit, run through `zubra fmt`, then the preview reloads. Script, style, `{…}`, comments and JSX are never touched | **Minimal edit:** the edit is the value's own range, or one inserted attribute.<br>**fmt:** `formatRange` lays out the touched lines when they were fmt-clean before (open question Q1).<br>**Reload:** a new iframe after every edit.<br>**Untouched:** B1a's corpus round-trip and the acceptance test check that nothing else changes. |
| 6 | Undo and redo | The Undo and Redo buttons, and Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y, outside text fields. Each step writes the exact previous text, only if the file still holds what the Builder wrote. |
| 7 | The Builder's own UI is built with Zubra UI | Every control is a Zubra UI component compiled from `zubra-ui@8ee30e2` by `@zubra/unplugin`: `select-field`, `action-button`, `tool-bar`, `toggle-switch`, `tree-view`, `text-field`, `alert-banner` and `empty-state`. So is the theme (`themes/default.css`). |

## Limits that remain

None of these blocks an item above. Each is listed so nobody finds it by surprise.

- **Formatting is per edit, and only where the lines were clean** (Q1). In Zubra UI's 74 unformatted files, an edit is written as typed. 9 of the 451 acceptance edits were laid out by fmt.
- **Expressions are read-only.** A prop written as `{someVar}`, or as text with `&…;` on a child tag, is shown with its reason and an instruction to edit it in the file.
- **Plain elements have no inspector.** The MVP edits component props; selecting a `<p>` shows its file and line only.
- **Script imports.** A component's relative `.js` and `.mjs` imports are previewed from the folder. TypeScript (`.ts`) and CSS imports are reported as problems, not previewed.
- **`npm run dev` only.** The preview's runtime is served by the dev server's middleware; `vite build` output doesn't include it.
- **Chromium only for folders.** Opening a folder needs the File System Access API (Chrome, Edge, WebView2). Opening a Zubra UI component by name works in any engine B1d tested.
