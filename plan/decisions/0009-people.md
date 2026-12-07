# 0009: Sign-in for people

*Status: accepted, 2026-12-07. Follows ADR 0007 (records) and 0008. Uses Zubra's `context`, `redirect` and actions (docs/router.md, docs/actions.md); the helper's made-up secrets are ADR 0003 decision 5's "scratch settings".*

## Context

A made app could keep records and list them. It couldn't let anyone remove one, or keep a page to some people, without knowing who is asking. Zubra gives the pieces but not sign-in itself:
- a per-request `context` for pages (`createRouter`) and actions (`createActions`), which a form's server function gets as its second argument;
- `redirect` in a `load`;
- an action that can answer with a `Response`;
- actions that refuse another site's posts.

The person knows JavaScript. Their sign-in should be code they can read and change, with no service and no dependency.

## Decisions

1. **New… → Sign-in for people**, once per app, as one change (one undo step):
   - `people/people.js`, on Node's own crypto (detailed in decision 2);
   - `/sign-in`, which also shows who is signed in and a Sign out, and `/sign-up`. Their forms post as plain forms, and the server answers with the cookie;
   - `server.js` gives `context` to `createActions` and `createRouter`. These are three insertions, each at an anchor found exactly once (ADR 0003 decision 7). If they can't be made, nothing is written, and the status says what to add by hand;
   - `package.json` says the app needs `SESSION_SECRET` (`"zubra": { "secrets": [...] }`);
   - "Sign in" goes in the menu.
2. **`people/people.js`**, plain JavaScript:
   - **Accounts** live in `<DATA_DIR or data>/people.json`, one write at a time. (ADR 0010 moves it to `sign-in/people.json`.)
   - **Passwords** are hashed with `scrypt`, each with a salt of its own, and compared in constant time. A wrong email and a wrong password get the same words, and take the same time.
   - **The first account is the app's owner, and every later one a member.** Anyone can make an account, so being signed in says who someone is, not what they may do. The role is read from `people.json` on the server, never from the visitor.
   - **The session** is a cookie: the account's id and when, HMAC-signed with `SESSION_SECRET`. It is `HttpOnly`, `SameSite=Lax`, and lasts a week. Over https it is `__Host-session` and `Secure`, and only that name is read there, so another subdomain, or plain http, can't plant one. A forged, altered or expired cookie, one signed by another secret, or one for an account that is gone, is nobody.
   - **`context({ request, req })`** returns `{ person }`: id, name and email, never the hash.
   - **`safeNext`** keeps `next` on this site: a path, never `//`, `/\`, another origin or a control character.
   - **Without `SESSION_SECRET`** (32 characters or more), `npm run dev` makes one of its own, and everyone is signed out when it restarts. `npm start` refuses to sign anyone in, and treats a visitor's cookie as nobody rather than failing the page.
3. **New… → a page, "Who can see it"**:
   - *Signed-in people*: the page's `load` sends anyone else to `/sign-in?next=<this page>`, and back after.
   - *The owner only*: as above, and any other signed-in person gets a 404.
   - A page that keeps people out can't hold a form. A form's server function answers whoever posts to it, wherever its page is, so the form would be open to everyone all the same.
4. **Remove, for the owner.** In an app with sign-in, a page that shows records gives each one a Remove button, shown to the owner. Its server function checks the role again on the server, whatever the page showed. Records modules gain `remove(id)`.
5. **The helper makes up each declared secret** (a random 32 bytes) for every run of the app (`dev`, `start`), never for its tests. A name is refused if it is a system, Node or npm setting (`PATH`, `NODE_OPTIONS`, `npm_*`, …), or the helper's own (`PORT`, `HOST`, `DATA_DIR`).

## Not decided here

- More roles than owner and member, and giving a role to another account.
- Hiding whether an email has an account: sign-up says so. That needs email verification.
- Password reset, and email.
- Rate-limiting sign-in attempts. scrypt makes each attempt slow, but a server on the internet wants a limit too.
- Sessions that can be ended from the server.
