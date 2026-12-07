# W5: sign-in for people: evidence

*2026-12-07, branch `w5-people`, stacked on `w4-other-files`. The decision record is [ADR 0009](../decisions/0009-people.md).*

## What it does

**New… → Sign-in for people** writes, as one change:
- `people/people.js`: accounts, scrypt-hashed passwords, and a signed session cookie;
- `/sign-in` and `/sign-up`;
- `server.js` giving `context` to every page and form;
- `SESSION_SECRET` declared in `package.json`;
- "Sign in" in the menu.

**New… → a page, "Who can see it":** Everyone, Signed-in people, or The owner only. A page that shows records gives the owner a Remove button, and the server checks the role again. When the helper runs the app, it makes up the session secret.

## The proof

**On Zubra's own server, installed from npm.** The test generated an app with sign-in, a contact form that keeps messages, an inbox page for signed-in people with Remove, and an owner-only page:

```text
inbox, signed out              → 303 /sign-in?next=%2Finbox
sign up, bad email             → 303 back, the page says "An email address, like ada@example.com."
sign up (Ada, the first)       → 303 /, session cookie (HttpOnly; SameSite=Lax; a week)
inbox, signed in               → 200 "No messages yet."
a message; Remove for Ada      → yes; for Grace (the second account, a member): no button
Grace posts Remove anyway      → {"error":"Only the owner of the app removes records."}
owner page                     → Grace 404, Ada 200, nobody 303 to sign in
Ada removes                    → {"message":"Removed."}, the list empty
forged cookie                  → 303 to sign in
wrong password / no account    → the same words: "That email and password don't match an account."
next=//evil.example/x          → 303 /
sign out                       → 303 /, the cookie cleared
people.json                    → scrypt hashes, never the password
over https                     → __Host-session, Secure
npm start, no SESSION_SECRET   → refuses to sign in (the server says why); pages still load
```

**`test/people.test.js`** (6), the module run for real:
- **Accounts.**
  - The owner is the first account, then members.
  - Sign-ups validate their input; emails are case-insensitive; duplicates are refused.
  - Two sign-ups at once are both kept, and the password is never in the file.
- **Sessions.**
  - The cookie carries its flags; over https it is `__Host-session`, and only that name is read there.
  - A forged, altered, other-secret, expired or unknown-account cookie is nobody.
  - Both a `req` and a `Request` work.
- **`safeNext`.** It handles `//`, `/\`, other origins, `javascript:`, tabs and empty values.
- **The secret.** Without one, `npm start` refuses, and a visitor's cookie is nobody. `npm run dev` makes its own.
- **`server.js`.** It is wired, CRLF kept, and refused when already wired or changed.
- **The pages.**
  - The pages and a guarded page compile, and their browser modules import neither module.
  - Remove is the owner's, checked on the server.
  - The owner's page gives others a 404.
  - A form on a guarded page is refused.

**`test/helper.test.js`** (+1): the declared secret is made up for the app's run (43 characters), not for its tests. `PATH`, `NODE_OPTIONS`, `npm_*` and `HOST` are refused as secret names.

**`e2e/start.spec.js`** (+1):
- Sign-in is added in one change: the module, the pages, `server.js`, the secret and the menu link. A second time, it is already there.
- A page for signed-in people shows the records, with owner-only Remove.
- Two Undos put everything back, `server.js` byte for byte.

```text
npm test                         → 134 / 134
npx playwright test (×3)         → 246 / 246   (82 tests)
```

## The security review

Three lenses: sessions, the web surface, and the Builder. Seven findings were confirmed, and all are fixed:
1. **Anyone could sign up, so "signed in" protected nothing.** Any visitor could remove every record, or see a signed-in page. Now the first account is the owner: Remove is the owner's, and a page can be the owner's alone. The role is read on the server.
2. **A form on a guarded page took sends from anyone**, since its server function answers whoever posts. Such pages now refuse forms.
3. **The plain `session` cookie** could be planted by a sibling subdomain or over plain http. Over https it is now `__Host-session`, the only name read there.
4. **Without `SESSION_SECRET`, `npm start` failed every page** for a visitor carrying a cookie. That cookie is now nobody.

Refuted, or recorded as not decided:
- sign-up saying an email has an account (it needs email verification to hide);
- a stolen cookie staying valid until it expires (ending sessions on the server is not decided).
