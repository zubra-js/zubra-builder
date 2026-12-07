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

## Round 2: a page in its frames (ADR 0005, decision 7; Q10)

**What changed.** Design and the Code view's Preview draw a page inside the frames the router draws it in. A new app's home page shows inside its header and menu, with its own link marked.
- A click in the frame selects nothing in the page and says which file the frame is.
- **Show in its frame** shows the page alone.
- The frames come from the Map, which is now read in the background, in its worker, as soon as a page is open.

**Tests:**
- `test/preview-session.test.js` (+3):
  - the page inside the shell's mark, with the shell given `route`;
  - a pick in the frame is the frame's, and a pick in the page is the page's tag;
  - a frame that doesn't compile, or whose file is gone, gives the page alone with a note;
  - variants are never framed.
- `e2e/start.spec.js` (+2):
  - the page in its frame with its link marked; a click in the frame keeps the selection and says whose it is; the switch turns it off; a component that isn't a page has no switch;
  - a frame deleted outside the Builder still leaves the page previewed.

**The review round**, ten confirmed findings, all fixed:
- **Out-of-date frames:**
  - A frame deleted outside the Builder left the page with no preview until the Map was read again. Missing frame files are now dropped with a note, and a rescan marks the Map out of date.
  - A background read cleared "out of date" when it ended, even for a change made while it ran. It is now cleared when the read starts, and a change made meanwhile gets one more read.
  - A read started elsewhere (Map, undo in the Map view, another folder) never redrew the page's frames. The check now runs in `buildMap` itself, so every read that wins does it.
- **Repeated work:**
  - A failed read was tried again on every refresh. A frame that doesn't compile was rebuilt after every read. Both now happen once until something changes.
  - The Map's worker made two compiler downloads when two reads started together, and one was cut short under load. That was the flake seen in one run. The download is now shared, and a failed one is tried once more, then forgotten.

```text
npm test                         → 90 / 90
npx playwright test (×4)         → 288 / 288   (72 tests)
```

## Round 3: forms (ADR 0005, decision 8)

**What changed:**
- A new app's server serves `@zubra/actions`.
- **New…** makes **a form** from its fields. Its `<form action={send}>` posts to a `'use server'` function, which reads and checks each field and answers.
- A page that uses the form passes the answer on, for a browser without JavaScript.
- Explain says what the server function and the form do. **Server half** shows the function, and any component with one now has a server half.

**On Zubra's own server.** The test generated an app with a contact form on `/contact`, ran `npm install` (`@zubra/actions` 6.0.6 among the packages), started `node server.js`, then:

```text
GET /contact             → <form action="/_zb/action/contact-form/send" method="post">, the actions script in <head>
script post, no email    → 200 {"error":"Fill in email."}
script post, filled      → 200 {"message":"Thank you: it was sent."}
no JavaScript, no email  → 303 → /contact, and the page says "Fill in email."
no JavaScript, filled    → 303 → /contact, and the page says "Thank you: it was sent."
real browser (Chromium)  → fill in, Send: "Thank you: it was sent.", still on /contact
```

**Tests:**
- `test/forms.test.js` (8):
  - fields as typed;
  - the form compiles, posts to its action's address, and its checks are in the server half and not in the browser's module;
  - Explain's two notes;
  - words a field can't be named;
  - numbers, run through the real server half: empty or missing is null and refused, and an optional number given as text is refused;
  - the page's `load({ result })` passes `said`;
  - server functions are found with default parameters and comments, and not when commented out.
- `e2e/start.spec.js` (+1): New… makes a form, Explain and Server half describe it, and a page that uses it is wired, linked and passes on the answer.

**The review round**, twelve confirmed findings, all fixed:
- **Servers that wouldn't start:**
  - A field named `formData`, `let` or `static` compiled, but gave a server half that throws when it is loaded, so the app's server wouldn't start. These names are now refused.
  - **New…** also compiles what it writes, with the components it uses, and writes nothing if that fails.
- **Lost answers.** Without JavaScript, the answer was lost. It now comes back through the page's `load`.
- **Numbers:**
  - A required number left out of the post read as 0, and passed.
  - An optional number was never checked.
- **Explain and the outputs:**
  - Explain missed server functions with default parameters, or with a comment before `'use server'`.
  - A destructured parameter garbled the note.
  - Any `{…}` action was called a server function.
  - Text that only mentioned `'use server'` switched on the Server half.

  `serverFunctions` now reads them properly, and Explain and the outputs both use it.

```text
npm test                         → 98 / 98
npx playwright test (×4)         → 292 / 292   (73 tests)
```
