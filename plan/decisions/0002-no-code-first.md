# 0002: No code needed to design an app

*Corrected by ADR 0004, the same day: the reader knows JavaScript but not Zubra. Plain words still explain Zubra, but the code is never hidden; "Developer details" below gives way to a Code view.*

*Status: accepted, 2026-12-06. Asked for by the project's owner after reviewing the MVP: the person using the Builder must get a full WYSIWYG editor, and must not need to understand code to design a whole app.*

*Order, as decided the same day:*
- *System mode (ADR 0003) goes first: a map of the whole app, then managing it and replicating it.*
- *Then this plan, from N1 ("Edit what you see": N1 to N3).*
- *Q10 (how styling is written) is still open.*

## Context

The MVP (B2) was built to a brief that put project mode, moving and wrapping elements, the theme panel and kit recipes out of scope. It is a good editor *for someone who reads code*. Measured against a non-coder, using the screenshots of `8aeeb16`:

| What a non-coder meets | Where |
|---|---|
| Prop types written as code: `"plain" \| "bright" \| "quiet"`, `string · not set · default "Offer"`, `(optional)` | Inspector |
| Lists and objects typed as code: `{[1, 2]}`, `{ k: 1 }` | Inspector, literal fields |
| A "Use it" panel of import snippets and an `npx shadcn add` command | Inspector |
| Compiler diagnostics with codes (`ZB4007 … must be an array`) | Problems banner, status line |
| A heading or paragraph can be selected but not changed: "A plain element. The inspector edits the props of components." | Inspector |
| Nothing can be added, deleted, moved, duplicated or wrapped | Everywhere |
| No colours, fonts, spacing or layout to set | Everywhere |
| No new app, no pages, no navigation between pages, no layouts | Bar, file tree |
| The start is "Open folder…" of `.zb` files, and a tree of file names | Bar, file tree |

## Decision

1. **The Builder is designed for someone who doesn't code.** Every feature and every word on screen is judged by whether that person can use it. Code-level detail (types, file paths, tags, snippets, diagnostics) stays available, behind a "Developer details" switch, never in the way.
2. **What you see is what you change.** Editing happens on the preview first: click text to type, drag from a palette, drag to move, handles to resize, a toolbar on the selection. The inspector is for what has no visible handle.
3. **The files stay the truth (ADR 0001 holds).** Every action is still a minimal, readable edit to `.zb` files, refused if it would break them, with undo. A developer can open the project at any time and nothing in it depends on the Builder.

## Plan

In order of what a non-coder needs first. Each step is a stage with its own branch and PR, stacked on the last, as B0 to B2 were.

| # | Stage | A non-coder can… | Roadmap |
|---|---|---|---|
| N1 | **Plain-language inspector** | read every control: "Tone: Plain / Bright / Quiet" as buttons, colours as swatches, on/off as switches, lists as rows to add and remove. Types, defaults and the "Use it" panel go behind "Developer details". Errors in words. | B2, polish |
| N2 | **Edit text where it is** | double-click any static text in the preview and type. `{…}` text stays read-only, with a plain reason. | new |
| N3 | **Add, delete, duplicate, move** | drag blocks (heading, text, image, button, section, columns) and Zubra UI components from a palette into the page. Delete, duplicate and drag to reorder, as one undo step each. | B4 (move, wrap), B5 (palette) |
| N4 | **Style without CSS** | set colour, font size, spacing, alignment and layout from the selection's toolbar, within the theme. | B3 and Q10 |
| N5 | **Theme** | pick brand colours, fonts and roundness for the whole app (Zubra UI's theme sets). | B3 |
| N6 | **Pages and a new app** | start a new app from a template; add, rename and link pages; put a layout around them; see navigation work in the preview. | B4 |
| N7 | **Images** | add an image from their computer; it's copied into the project. | new |

## Questions this opens

- **Q10, how a non-coder's styling is written.** ADR 0001 says the Builder never edits `<style>` bodies.
  - **Options:** a `style` attribute using theme variables; the Builder appending its own rules to a component's `<style>`; or no free styling, only components, layout blocks and the theme.
- **Q11, where to start.** The plan's order, or another.

## Consequences

- The MVP's tests stay; each stage adds its own, as B2 did, and is checked by the same rounds of independent review.
- `zubra` and `zubra-ui` may need more than the requests already written (Z1 to Z6, U1 to U3). Text ranges for static markup, and a way to insert markup, would both help N2 and N3. New needs go into `plan/upstream-requests.md` as before.
