# W2: a whole app from scratch: evidence

*2026-12-07, branch `w2-guided-start`, stacked on `w1-workbench`. The decision record is [ADR 0005](../decisions/0005-guided-start.md).*

## What it does

1. **An empty folder starts an app.** Opening one, or picking one with **New app…**, shows **Start an app**:
   - the app's name;
   - its pages, each with a name and an address (the address follows the name until it is typed);
   - every file the Builder will write, each with one sentence on what it is for. What is wrong with the answers is said in words, and nothing is made until it is fixed.
2. **Make the app** writes 8 files for two pages, as one change, then shows the app on the Map:
   - `components/app.zb`, the frame, with a link to each page;
   - the pages;
   - `components/error.zb`;
   - `server.js`, with `@zubra/server` and `@zubra/router`;
   - `package.json`, `README.md` and `.gitignore`.
3. **One Undo** takes every file away, with the folders made for them, and goes back to the start with the answers kept. **One Redo** makes the files again.
4. **New…** in the Code view:
   - puts a page in the app's components folder;
   - adds its link to the frame's menu in the same undo step, after saving any typing in the frame first;
   - imports and places the building blocks picked for it;
   - keeps the form open, with the reason on the status line (now shown in every view), when what was typed is refused.

## The proof

**The generated app runs on Zubra's own server and router.** The test wrote the app to a scratch folder, ran `npm install` to get `@zubra/compiler`, `router`, `runtime` and `server` 6.0.6 from npm, then ran `node server.js` and fetched its pages:

```text
Corner Bakery: http://localhost:3917
/            → 200  <title>Home</title>      <h1>Home</h1>      inside <app-shell>, link to / marked aria-current
/menu        → 200  <title>Our menu</title>  <h1>Our menu</h1>  inside <app-shell>, link to /menu marked aria-current
/orders/42   → 200  <title>An order</title>  <h1>An order</h1>  inside <app-shell>
/nowhere     → 404  <h1>There is no page here</h1> (the app's error.zb), inside <app-shell>
```

**`test/starter.test.js`** (Node, 10 tests):
- **Every component compiles.** Zubra's `buildTable`, named as `createRouter` names entries, gives 3 pages, each inside `app`, with no `RouteError`.
- **The Map reads it as an app.** `mapSystem` reads `kind: 'app'`, the components root `/components`, the three addresses, the error page, and no problems.
- **The frame's links.** There is a link to each page that has no `:param`, and the current one is marked.
- **The server and package.** The server handles requests in the order `createZubra`, then `router.handle`, then `router.notFound`. `package.json` asks for the Builder's own Zubra version.
- **Names are written as plain words:** `Tom & Jerry's <Bakery> {now}` compiles.
- **Addresses:**
  - Every address accepted compiles, and the router accepts it.
  - Those refused say why. Refused: `:Id`, `:user_id`, `:_x`, a repeated `:id`, `:new`, `:typeof`, `:title`, `:route`, `/..`, `/a/./b`, spaces, and a trailing `/`.
  - Two pages that answer the same addresses are refused too.
- **The menu link:**
  - It goes in the frame's one `<nav>` as the scanner reads it, not one in a comment.
  - It is indented like its neighbours, and CRLF is kept.
  - With no menu, two menus, or a link already there, it says why.
- **`Workspace.change`:**
  - One undo step, all or nothing.
  - An undo that can't finish puts back what it had undone.
  - A file changed since its new text was made is a Conflict, and nothing is written.

**`test/views.test.js`:** no view fires an event that `builder-app` fires too (see "Found on the way").

**`e2e/start.spec.js`** (browser, 6 tests):
- **The whole start.** It opens on Start, the errors are said in words, the address follows the name, and there are 8 files. Make shows the Map with 2 pages, and Design previews the home page with its title. One Undo removes every file and the `components` folder and goes back to Start with the answers kept. One Redo brings the Map back.
- **A folder with `package.json` already:** the start says so, and the file is untouched.
- **A new page from Code, with a building block from `components/parts/` open:**
  - The page goes in `components/`, and imports `./parts/opening-hours.zb`.
  - Typing in `app.zb` that was not saved is saved first, and the link is added after it.
  - One Undo removes the page and the link, and keeps the typing.
- **A folder that was there before the app** (`components/.keep`) is still there after Undo.
- **Refused input** says why on the status line, which shows in Code, and the form stays open.

```text
npm test                         → 87 / 87
npx playwright test (×3)         → 210 / 210   (70 tests)
```

## The review round

An independent review in four parts, each finding then checked by a reviewer trying to refute it, confirmed these. All are fixed, with tests:
- **Typing lost:**
  - A new page's menu link was made from the frame as saved, then written over typing that the make had just saved. Drafts are now saved first.
  - `Workspace.change` takes the text each new text was made from (`from`), and refuses a file that has moved on since.
- **Pages that wouldn't compile.** Addresses whose `:params` the compiler refuses, `/..`, and two pages with the same shape were all accepted before. `addressProblem` now checks them, both for the start and for **New…**. The start also compiles every component before writing anything.
- **The menu link** used a text search, so a `</nav>` in a comment counted. It now uses the scanner.
- **The folder store:**
  - A create that failed after making its file left an empty file behind.
  - A folder was recorded as made before it was made.
  - Any lookup error counted as "not there".
- **The controller:**
  - Undo or redo in a folder holding only JSX files tried to open nothing.
  - An undo from Code left drafts with no file to save them to.
  - A folder switched in the middle of Make gave a false status.
  - Ctrl+Z with nothing to undo pulled the person back to Start.
- **Accessibility:**
  - Every page row's fields had the same names. Each row is now a group named "Page n".
  - The start's error was an alert that interrupted typing. It is now a plain note.
- A two-word tag already used by a file elsewhere is refused, because the server refuses two definitions of one element.

## Found on the way

**The Code view's file list never opened a file (since W1).** Its tree fired `fileopen`, which `<builder-app>` fires too. Zubra stops an inner event that has a component's own event name at that component (`@zubra/runtime` `element.js`: "An event the component fires is its own"). The controller never heard it, and no test clicked that list until the new-page test did. It now fires `codeopen`, and `test/views.test.js` keeps the names apart.

## Limits

These are as ADR 0005 leaves them:
- Running the app needs a terminal (`npm install`, `npm run dev`).
- New apps have no forms or actions.
- Design shows a page without its frame (Q10).
- `package.json`, `server.js` and the README aren't in the file tree.
