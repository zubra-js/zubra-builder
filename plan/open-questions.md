# Open questions

Each question is something the roadmap or the MVP brief leaves open. For each one, the Builder has gone ahead with the option marked **chosen**, and the choice can be reversed.

## From B0

### Q1. Formatting an edit in a file that isn't fmt-clean

The brief says every edit is "run through `zubra fmt`". Running fmt over a whole file after an edit would rewrite lines the user never touched in 74 of Zubra UI's 100 components and 5 of the kit's 14.

- **Chosen:** format only the lines the edit touched (`formatRange`), and only if those lines were fmt-clean before the edit. Otherwise leave the edit as typed. This is decision 0001.
- **Alternative:** always `formatRange` the touched lines. That gives a one-attribute change a multi-line diff whenever the tag was already over 100 columns.
- **Alternative:** format the whole file once, as its own undoable step, the first time the Builder edits it.

### Q2. The gate before B2

The roadmap holds B2 until "a second app is hand-assembled" and its repeated steps are written down. The MVP brief asks for B2 now.

- **Chosen:** follow the brief. The gate's list should still decide B3 onwards.

### Q3. Editing a component opened by name

Opening a Zubra UI component by name has no file in the user's project to write back to.

- **Chosen:** open it as an in-memory copy, run every edit through the same pipeline (scanner, `formatRange`, undo), and offer **Save as…** to write it into the user's folder.
- Opening the user's own copy of Zubra UI as a folder edits those files in place.

## From B1 and B2

### Q4. A trust prompt before a folder's code runs

The roadmap puts a trust prompt in the B6 wrapper. In the web Builder, opening a folder previews its components at once, which runs their scripts. They run in the sandboxed preview, and `e2e/security.spec.js` shows what that can't reach.

- **Chosen:** no prompt in the web Builder. The user picked the folder in their own browser, and the sandbox holds.
- **Alternative:** ask before the first preview of each folder, as VS Code does for a workspace.

### Q5. Script imports the preview doesn't take

A component's relative `.js` and `.mjs` imports are read from the folder and previewed. TypeScript (`.ts`) and CSS imports are reported as problems.

- **Chosen:** report them. Compiling them would need a transform the Builder doesn't have; the compiler's `typescript` request covers component scripts, not modules beside them.
- **Question:** should the compiler's request API take a plain `.ts` module (upstream)?

### Q6. Production build

The preview's runtime and assets are served by the dev server's middleware, so the MVP runs with `npm run dev` only.

- **Chosen:** dev only until B6, when the wrapper serves them itself.

### Q7. How a component opened by name previews

The preview fills a prop from Zubra UI's demo (`site/demos.js`) only where the file's default is empty, so editing a real default shows in the preview. A demo value for a prop with a real default isn't shown.

- **Chosen:** as described.
- **Alternative:** show the demo exactly, and show edited defaults only in the inspector.
