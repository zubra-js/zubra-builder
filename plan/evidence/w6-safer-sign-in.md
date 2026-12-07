# W6 evidence: safer sign-in

[ADR 0010](../decisions/0010-safer-sign-in.md). An app with the files `peopleFiles()` writes, on Zubra's own server installed from npm (6.0.6), driven through its actions as a browser without JavaScript would be:

```text
1. Ada (owner) and Grace (member) signed up
2. 5th wrong password for grace@     → "That email and password don't match an account."
   then the right one                → "Too many tries for that email: try again in 15 minutes."  (no cookie)
3. /account for Ada                  → 200, with the owner's link to /people
   Sign out everywhere (laptop)      → 303 /
   the phone, after                  → 303 /sign-in?next=%2Faccount
4. /people for Ada                   → 200: Ada, Grace (no hashes on the page)
   /people for Grace                 → 404
   Grace posts makeLink anyway       → {"error":"Only the owner of the app makes these links."}
5. Ada makes Grace a link            → a page of its own: 200 text/html, no-store, no cookie set: http://…/reset?token=…
   behind a proxy that ends TLS      → https://…/reset?token=…
   the older link, after a newer     → "That link has been used, or is over an hour old: ask for a new one."
6. /reset?token=…                    → 200, the token in the form
   too short                         → back to /reset?token=…: "A password of 8 characters or more (200 at most)."
   set                               → 303 /account?changed: "Your password is changed: you're signed out everywhere else."
   Grace's old cookie                → 303 to sign in
   the link again                    → "That link has been used, or is over an hour old: ask for a new one."
7. /account, wrong password now      → "That isn't your password now."
   a new password                    → 303 /account?changed; signed in here (200), the session before is not (303)
8. Ada signs Grace out everywhere    → "Grace is signed out everywhere."; Grace's cookie → 303
9. node people/reset-link.js ada@example.com http://127.0.0.1:3981, then /reset → 303 /account?changed
10. tokens or passwords in data/sign-in/ → none
```

The run found one gap, now fixed: a reset link that worked didn't clear the wrong tries before it, so after setting a new password Grace's email was still waiting.

## The review

Three reviewers, each finding tested by a skeptic. 7 confirmed, all fixed; 1 refuted, a limit ADR 0010 already states (the 10,000-email table).

- **A sign-in under way survived a password change.** The password was checked against one read of the accounts, and the cookie took the session number from a later one. A sign-in with a stolen password, checked just before the change, got a cookie at the new number. With 3 sign-ins kept going: 2–3 of ~45 such cookies still worked after Grace's new password. Now the cookie gets the number the check saw, or there is no cookie: **0 of 39**.
- **Behind a proxy that ends TLS, the owner's link was `http://`**, so its first request carried the token unencrypted. **And it travelled in the actions' result cookie, which isn't `Secure` there.** Now the link starts `https://` when the proxy says so, and is shown on a page of its own, in no cookie.
- **A link stayed good after a new password or Sign out everywhere.** The first fix ended links when the account moved on. The second review showed the cost: someone with the old password who keeps changing it would end every link the owner made, leaving no way back. So links answer to the owner: used, an hour old, or replaced by a newer one (ADR 0010 decision 4).
- **Records named `people` or `resets` shared sign-in's files** (`data/<name>.json`): making a link wiped a `resets` list. Sign-in's files are now in `data/sign-in/`.
- **The address check missed a `routes/` folder's pages** (a bare `'use route'`). It now reads the app's addresses as its router places them.

## The second review

It checked the fixes, and found:

- **A new password checked against the old one could undo a newer one, or a reset.** `changePassword` checked the password, then wrote the new one whatever had happened since. Grace used the owner's link, and a change sent 15 ms later with the stolen password still went through. It undid her reset. Now a change is kept only if the account is still at the number its check saw.
- **`X-Forwarded-Proto` was matched exactly.** A proxy that sends `https, http` or `HTTPS` got an `http://` link and the plain cookie. It is now read as `@zubra/actions` reads it.
- Refuted: a reload of the owner's link page silently makes a newer link. The browser asks before it sends a post again, and a newer link replacing the older is the design. The page now says so: "Making another ends this one."

Then, with someone holding Grace's password who keeps signing in and changing it, three runs on the real server:

```text
during their loop, Grace uses the owner's link   → 303 /account?changed
their cookies still working                       → 0 of 19, 0 of 19, 0 of 20
the old password signs in                         → false
Grace's cookie from the link                      → signed in
```

(Grace's next sign-in by password waits 15 minutes: the attacker's failed tries counted on her email. ADR 0010 decision 1 states that cost.)
