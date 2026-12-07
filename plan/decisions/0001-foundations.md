# 0001: Foundations

*Status: accepted, 2026-12-06. Covers the roadmap's decisions 1, 3 and 4, and the "no AI" line. The evidence is in `plan/evidence/b0-confirmed.md`.*

## Context

The roadmap proposes a visual editor for `.zb` projects. Before anything is built, four things need settling: where the code lives, what the Builder is allowed to own, whether it uses a model, and how it reads `.zb` files losslessly.

B0 found the following:
- The compiler's parser keeps only start positions and drops template comments.
- No request-API command edits an attribute or reports element spans.
- 74 of Zubra UI's 100 components and 5 of the kit's 14 aren't fmt-clean.

## Decisions

### 1. A separate repository

The Builder lives in `zubra-js/zubra-builder`, ISC like the others. It depends on published Zubra packages (`@zubra/compiler`, `@zubra/runtime`, `@zubra/unplugin`) and on Zubra UI, pinned to a commit. It adds nothing to `zubra` or `zubra-ui`. Anything it needs from them is written up in `plan/upstream-requests.md`, with evidence, and worked around here until it lands.

### 2. The `.zb` files are the only source of truth

- **The Builder holds no project file.** Selection, undo history and panel layout live in the Builder's own memory, never in the project.
- **Every action is a range edit** (`{start, end, text}`) on the file's text. Nothing is generated from a model of the file and printed back.
- **Each edit is made where the text says it should be.**
  - An attribute value is replaced inside its own quotes or braces.
  - A new attribute goes after the last one, on the same line, or on a new line at the same indent if the tag is already one attribute per line.
- **Edited lines are formatted with the compiler's own formatter** (`formatRange`), but only if those lines were already fmt-clean before the edit.
  - Lines the author left unformatted stay as written.
  - The alternative, formatting whatever an edit touches, would turn a one-attribute change in most Zubra UI files into a ten-line diff. This choice is listed in `plan/open-questions.md`.
- **An edit that would break the file isn't written.** The file must still parse, and the edit may add no compile error (`addedErrors`, `src/core/edit.js`). Errors the file already had don't count.
- **Line endings, a byte-order mark and indentation are kept as found.** The corpus is checked out with LF here; the browser test edits a CRLF file, and only one line of it changes.
- **What the Builder never changes:**
  - `<script>` and `<style>` bodies;
  - comments;
  - `{…}` expressions, except a literal it can read back exactly (`{true}`, `{3}`, `{"text"}`, `{[1, 2]}`);
  - JSX components (`.zb.tsx`, `.zb.jsx`).

  These show as read-only, with their file and line.
- **Unknown is not an error.** Markup the scanner can't place becomes an opaque region. It is kept byte for byte and never blocks opening a file.
- **The test of all this** is the corpus round-trip in `test/corpus.test.js` (B1a). It runs over every `.zb` file in zubra, zubra-ui and the kit. Each file must come back byte-identical through the scanner, through a no-op edit on every attribute, and through an edit followed by a second edit that puts the old value back. (The undo itself is checked by `test/components.test.js` and the browser tests.) It must also compile to the same output.

### 3. No AI in the Builder

The Builder runs no model and calls no model service. A user who wants an assistant points their own at the same files (`zubra mcp`), which works because the files are the source of truth.

### 4. The tree: a private scanner now, a shared one in core later

**Decision:** the Builder has its own lossless scanner (`src/core/scanner.js`), written to the same rules as `zubra fmt`'s scanner (`src/format.rs`, `fn scan`). The Builder doesn't wait for core.

**Why a scanner here, for now:**
- The compiler's AST can't be used. Nodes carry a start `{line, column}` and no end. Comments are dropped. Directives and attribute sugar are lowered, so the tree no longer mirrors the text.
- The crate already has a byte-exact scanner. `fmt` uses `format::scan`, which is private to the `format` module (`src/format.rs:365`, zubra `a12b622b`). `refactor` uses `format::pieces`, which is built on it and is `pub(crate)` (`src/format.rs:295`). Neither is reachable from the request API.

**Why core later:** "prefer core if two other tools gain" is already met, because `fmt` and `refactor` both stand on `scan`. The core change is to expose it, not to build a new tree. That request is in `plan/upstream-requests.md`. When it lands, the Builder's scanner becomes a fallback and the corpus test checks that the two agree.

**What keeps the private scanner honest:** the scanner's own check that its tokens join back to the exact input, and the corpus round-trip. B1a's result is in `plan/evidence/b1-spikes.md`.

### 5. Preview security

A project is code that runs. The preview is held off from the Builder in these ways:

- **Separate document.** The preview is an `<iframe sandbox="allow-scripts">` loaded from `srcdoc`. Its modules are `data:` URLs, and its runtime comes from the dev server's `/__preview/` folders.
  - It has no `allow-same-origin`, so it runs at an opaque origin. It can't read the Builder's DOM, storage, cookies or file handles.
  - Its document starts with a Content Security Policy:
    - scripts, styles, images, fonts and media may come only from the Builder's own `/__preview/` files (the runtime, the theme, the vendor packages), or from `data:` and `blob:` URLs;
    - `connect-src` and `form-action` are `'none'`.

    So nothing the page loads can carry data to another server, not even an image URL (`e2e/security.spec.js`).
  - **What the policy can't stop:** the page navigating itself (`location.href = 'https://…?data'`). No browser lets the embedding page refuse that for a sandboxed frame that runs scripts. The Builder stops listening to a preview that has navigated, but the request has gone out by then. In the web Builder the protection is that the user opened the folder themselves. The B6 wrapper can refuse the navigation in its own handler (open question Q9).
- **Messages.** It reaches the Builder only by `postMessage`. The Builder accepts a message only if `event.source` is the preview's own window and the message is one of a fixed set of shapes (`ready`, `select`, `error`), each checked field by field.
  - None of them changes a file. Undo and redo can't be asked for from the preview: after a click in it, the Builder takes the keyboard focus back, so Ctrl+Z is a key press in the Builder's own window.
  - A preview that navigates away from the document the Builder wrote is no longer listened to.
  - A select message carries a file index and an offset. The Builder treats them as untrusted lookups into its own model: an unknown file or an offset that isn't an element start selects nothing.
- **Dev server.** The preview's runtime and module files are served from fixed folders, with `Access-Control-Allow-Origin: *` on those paths only. Vite's own routes, `/@fs/` among them, keep Vite's default CORS policy. That policy refuses the preview's `null` origin.
- **No server API.** The Builder has no server-side API. File access is the File System Access API in the Builder's own window, from a folder the user picked.

Opening a folder is opening code. The B6 wrapper adds a trust prompt before a folder's first preview; until then, the Builder runs in the user's own browser, on their own machine.
