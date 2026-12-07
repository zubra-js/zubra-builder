# 0005: A whole app from scratch

*Status: accepted, 2026-12-07. Step 2 of ADR 0004's plan. Brings forward ADR 0003's S3.1 (a change to several files as one undo step) and S3.7 (a new app from a skeleton).*

## Context

The project's owner wants to design a whole app from nothing with the Builder. They know JavaScript but not Zubra. The Workbench (ADR 0004) could write one file at a time, but nothing wrote what makes files into an app:
- a shell around the pages;
- an error page;
- a server;
- `package.json`.

Nothing linked a new page into the app either.

Zubra's own starter (`npm create zubra`, framework `server`) writes a server with one hand-made page. It has no router, no shell and no error page. Zubra's router (`docs/router.md`) defines those conventions: `app.zb` is the frame around every page, `error.zb` is the error page, a page says `'use route /address'`, and `createRouter` sits beside `createZubra` in a plain `node:http` server. The Builder's Map already reads apps built that way (ADR 0003).

## Decisions

1. **An empty folder starts an app.** A folder with no `.zb` files opens on **Start an app** instead of a bare status line, and the header gains **New app…**, which picks a folder to start one in. The person answers two things:
   - the app's name;
   - its pages, each with a name and an address. The address follows the name until it is typed: `Our menu` gives `/our-menu`.

   One page is at `/`.
2. **Before anything is written, every file is listed with what it is for**, in the words of ADR 0002/0004. What is wrong with the answers is said in words, and **Make the app** waits until it is fixed. If the folder already holds a file the app needs (`package.json`, `server.js`, `README.md`, `.gitignore`, `components/app.zb`, `components/error.zb`), the start says so and writes nothing.
3. **What it writes follows Zubra's conventions, not the Builder's** (`src/core/starter.js`, pure):
   - `components/app.zb`: the frame, with a link to each page whose address has no `:param`. The link to the page being shown is marked with `aria-current`.
   - one `components/<name>-page.zb` per page, with `'use route /address'` and a `load` that returns its title;
   - `components/error.zb`;
   - `server.js`: `createZubra`, then `createRouter`, then `router.notFound`, on `node:http`;
   - `package.json`: `@zubra/compiler`, `router`, `runtime` and `server` at the Builder's own Zubra version, with `npm run dev` and `npm start`;
   - `README.md` and `.gitignore`.

   Every component compiles, Zubra's router builds its table with no error, and the Map reads it as an app with its own server (`test/starter.test.js`). The generated app was also installed from npm and run (evidence).
4. **Several files, one change: `Workspace.change`.**
   - Every file is written, or none: a failed write puts back the ones before it.
   - It is one undo step: one Undo takes every file away, and one Redo makes them all again. Grouped steps keep each file's history rules as they were (`sync`, `reload`, a gone file).
   - An undo that can't finish (another editor changed one of the files) puts back what it had undone, so a change is never left half done.
   - Undoing a new app empties the folder: the folder store removes the folders it made, and only those. The Builder then returns to the start with the answers kept.
5. **Adding to the app is wired, step by step**, from the Code view's **New…**:
   - A page or a frame goes in the app's components folder (beside a page, not beside whatever file is open).
   - A new page's link goes in the frame's menu, in the same change as the page. This is a narrow exception to ADR 0001 decision 2, as ADR 0003 decision 7 allows: one insertion before the frame's single `</nav>`, written on a line of its own and indented like its neighbours, only if the frame still compiles. If there is no single place for it, the Builder says why and the person adds the link. It never guesses.
   - A new file can use the folder's building blocks: each one picked is imported with its relative path and placed once, to be moved where it goes.
   - What can't be made says why on the status line, which is now shown in every view. The form stays open to fix it.
6. **A page's title is also its prop's default.** The Builder's preview doesn't run `load`, which runs on the server, so the default is what Design shows.
7. **A page is previewed inside its frames, as the router draws it** (answers Q10):
   - The frames are the ones the Map reads from the router's own table, outermost first. The Map is read in the background, in its worker, so the page is drawn again once they are known.
   - Each frame's default slot holds the next, and the innermost holds the page. Each frame is given the `route` the router would give it, so its menu marks the page shown.
   - A click in a frame selects nothing in the page, and says which file the frame is.
   - **Show in its frame** turns it off. Variants are shown without frames.
   - A frame that doesn't compile: the page is shown alone, and the status line says which frame.

8. **Forms send what was typed to the server, with Zubra's actions:**
   - The starter's server serves `@zubra/actions` before anything else, as create-zubra's server does. It passes them to the router (`createRouter({ actions, head: actions.script() })`), so every page has the script that sends a form in the background.
   - **New…** makes **a form** from its fields: `name, email: email, phone?: text, message: long text`. The kinds are text, email, number, long text and yes/no; `?` marks a field as optional.
   - The form's `<form action={send}>` posts to `export async function send(formData) { 'use server' … }`. That function reads each field and checks the required ones again (a browser without JavaScript skips nothing). It leaves one line for the person's own code, and returns an answer that the form shows.
   - Explain says what both do. The **Server half** output shows the function, which never reaches the browser.
   - A page uses the form like any building block: **New…**, a page, and tick it. Without JavaScript the post comes back to the page, and the page's `load` passes the form's answer (`result`) to the form as `said`, so the answer still shows.
   - A field's name is a variable in the server function. JavaScript's reserved words, and the names the form's own code uses (`formData`, `send`, …), are refused. Whatever **New…** writes must compile, or nothing is written.
   - The Builder's preview doesn't run the server, so sending a form works once the app runs. The status line says so.

## Not decided here

- Running the app from the Builder. Today the README and the status line say `npm install`, then `npm run dev`. That needs the local helper (ADR 0003, S2).
- Showing `package.json`, `server.js` and the README in the Builder's file tree, which lists `.zb` files only.
