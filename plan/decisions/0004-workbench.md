# 0004: The Workbench: write Zubra, see what it becomes

*Status: accepted, 2026-12-06. Corrects ADR 0002's reader. Follows ADR 0003 (the Map).*

## Context

After using the MVP and the Map's first slice, the project's owner said:
- the Builder still couldn't create a component, or really edit one, let alone a whole app;
- the person using it should know **JavaScript**, but shouldn't need to know **Zubra**;
- the Builder should guide them as they write components that work together, and let them read an app piece by piece;
- they want to write and change the code themselves, and see the compiler's outputs.

ADR 0002 assumed a reader who doesn't code. That is corrected here: plain words still explain Zubra, but the code is never hidden.

## Decisions

1. **A third view, Code**, beside Map and Design. It shows:
   - the folder's files;
   - an editor for the open file;
   - tabs for Explain, Preview, and every compiler output.
2. **The editor is CodeMirror 6** (`codemirror`, `@codemirror/*`), the one dependency group this adds. It has highlighting, search and undo while typing, and the compiler's problems under the text. A `.zb` file is edited as HTML: CodeMirror reads `<script>` as JavaScript and `<style>` as CSS. Zubra's `{…}` expressions are marked. Only `src/app/code-editor.js` knows CodeMirror.
3. **What you type is a draft.** The preview and every output are made from the draft, a moment after typing stops. The file changes only on Save (Ctrl+S), as one undo step (`Workspace.replace`), and never over another editor's change. Leaving Code, or making a new file, saves the drafts and says so.
4. **Every output the compiler makes is shown, each with a sentence on what it is for** (`src/core/outputs.js`):
   - server HTML;
   - the element module;
   - the standalone element;
   - CSS;
   - types;
   - a page's server half;
   - interface;
   - manifest;
   - editor data;
   - the framework wrapper.

   A failed output says why, with the line.
5. **Explain** (`src/core/explain.js`) says what each part of the file does, in JavaScript terms, from the Builder's scanner and the compiler's `interface` output. It covers:
   - the root element, its props and slots;
   - state (`let`);
   - functions;
   - imports of other components and of the runtime;
   - `'use route'` and `'use layout'`;
   - `load()`;
   - directives, `{…}` and event handlers;
   - scoped style;
   - events.

   Picking a note takes the editor to its line.
6. **New** (`src/core/scaffold.js`) writes a component, a page or a frame from a few answers: its tag, its address, and its props and their kinds. The file it writes compiles, and making it is one undo step (`Workspace.create`; undo removes the file if nobody changed it since).
7. **Narrow exceptions to ADR 0001 decision 2, for what the person writes themselves:**
   - a save writes the person's own text, not compiled, not laid out, not refused for not compiling;
   - a new file is a whole file.

   The Builder still makes no edit of its own to scripts.

## Plan from here

1. **Read an app piece by piece:** from the Map, a guided walk through an app. It starts at the shell, then each page, the blocks it uses, its data and actions. Each file opens in the Workbench with Explain.
2. **A whole app from scratch:** a guided start (shell, error page, first page, `package.json` and a server), then pages and components added step by step, wired together.
3. The Map's later stages (ADR 0003 S1.3 onwards), which the walk-through reads from.
