# 0008: The Code view opens the app's other files

*Status: accepted, 2026-12-07. Extends ADR 0004 (the Workbench). Follows ADR 0005 to 0007, whose apps have files beside their components.*

## Context

An app the Builder makes is more than its components. It also has:
- `server.js`, its server;
- `package.json`, its packages and commands;
- `records/*.js`, what it keeps;
- a README and a `.gitignore`.

These are the files a person changes by hand: a route of their own, a script, a `remove` for their records. The Workbench listed `.zb` files only, so for those the person had to leave the Builder.

## Decisions

1. **The Code view lists the app's other files beside its components** (`src/core/files.js` `listedFile`). These are text files a person writes: JavaScript, TypeScript, JSON, CSS, HTML, Markdown and text, plus `.gitignore`, `.editorconfig` and `.nvmrc` at the app's top. Never listed:
   - a secret (as the Map never reads them: `.env*`, keys, database files, a `secrets` folder's non-code, `.npmrc`);
   - installed, built or kept files (`node_modules`, `dist`, `build`, `data/`, dot-folders);
   - the lock file, which npm writes.
2. **One is edited like a component:**
   - The editor's language follows the file.
   - What is typed is a draft. Ctrl+S saves it as one undo step, never over another editor's change, and leaving Code saves it, as for a component.
   - In place of Explain, a sentence says what the file is for (`aboutFile`).
   - A JSON file's mistake is shown at its line as it is typed (`problemsOf`, which finds the first place the text stops being JSON).
   - The Builder doesn't check JavaScript, and says so: running the app (Run) shows its errors.
3. **Opening one doesn't change what Design shows.** The Code view keeps it apart (`codeEntry`). Design, the preview, the inspector and the Map go on with the component that was open. Opening a component in Code takes the Code view back to it.
4. **The stores list every file** (`files()`), and the controller keeps the list current: when the folder is opened or listed again, after an undo or redo, and when a form makes a records module.

## Not decided here

- Making new other files from **New…** (only records modules are made, with a form).
- Deleting a record from a page. A page that deletes needs to know who may: that waits for sign-in.
