# W4: the Code view opens the app's other files: evidence

*2026-12-07, branch `w4-other-files`, stacked on `w3-records`. The decision record is [ADR 0008](../decisions/0008-other-files.md).*

## What it does

- **The Code view's list.** It shows the app's other files beside its components: `server.js`, `package.json`, `records/*.js`, the READMEs and `.gitignore`, and any JavaScript, CSS or JSON of the app's own.
- **Never listed:** secrets (`.env*`, keys, database files, `.npmrc`), what is installed or built, the kept data (`data/`), or the lock file.
- **Opening one:**
  - it is edited in its own language;
  - typing is a draft, saved with Ctrl+S as one undo step;
  - a sentence says what the file is for (a records module lists its fields);
  - a JSON mistake shows at its line as it is typed.
- **Design is untouched.** It keeps the component that was open.

## The proof

**`test/files.test.js`** (6 tests):
- **What is listed, and what never is:** 12 files listed, 21 never, including `.env.local`, `secrets/token.json`, `.npmrc`, `data/`, `.git/`, `package-lock.json`, and `Data/` or `NODE_MODULES/` in any case.
- **Each file's language and note.**
- **JSON mistakes, and where:**
  - a trailing comma;
  - a missing comma;
  - an unclosed array;
  - an unquoted key;
  - a raw newline in a string;
  - text after the value;
  - a Windows path with `\U` in it;
  - a short `\u`;
  - nesting 200,000 deep, which is a problem and not a crash.
- **The stores list every file.**

**`e2e/start.spec.js`** (+1):
- **The list.** `server.js`, `package.json`, `README.md` and `.gitignore` are listed; `.env` and `package-lock.json` aren't.
- **`server.js`.** It shows its code and its note, and has no preview tabs. Typed, saved, and one Undo puts its bytes back.
- **`package.json`.** A comma deleted shows "Line 4: Not valid JSON: "," or "}" expected" while typing, and typing it back clears it.
- **Ctrl+Z in the editor** never brings back the previous file's text.
- **A README changed outside** is opened as it is now, and said so.
- **A deleted file** leaves the open file open, and goes from the list.
- **Back to a component:** its tabs return, and Design still has its component.

```text
npm test                         → 127 / 127
npx playwright test (×3)         → 243 / 243   (81 tests)
```

## The review round

Ten findings were confirmed, all fixed:
- **The editor's undo crossed files.** Ctrl+Z could put the previous file's text into the one just opened, and leaving Code would save it. Each opened file now gets an editor of its own.
- **Opens that failed left a mismatch:**
  - a component that didn't open (JSX, unreadable) left the editor on one file while typing went to another;
  - an unreadable other file (not UTF-8, deleted) was taken as open while the editor showed the previous one.

  Both now open only once they can be read.
- **Changes from outside were hidden.** Files changed by another editor were shown from the first read, and their saves conflicted for good. Now opening syncs, and a conflict takes the file as it is now and keeps the person's text, so a second Save writes it over knowingly.
- **The JSON check:**
  - bad escapes (`\U`, a short `\u`) were reported in the wrong place;
  - very deep nesting crashed the check.
- **The list:** collapsed folders reopened, folders were skipped only in lower case, and the walk went through `node_modules` and `data/` before filtering.
