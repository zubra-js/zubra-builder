# 0010: Safer sign-in: wrong tries, ending sessions, a new password

*Status: accepted, 2026-12-07. Follows ADR 0009 (sign-in for people), which left these undecided.*

## Context

ADR 0009's sign-in was fine for an app on one computer. On the internet, three things are missing:
- Anyone could guess passwords as fast as scrypt allowed.
- A stolen or forgotten-on-a-shared-computer session lasted its week, whatever its person did.
- Someone who forgot their password was locked out for good.

The usual answer to the last one is an email with a link. Apps made in the Builder have no email: sending it needs a service, an account and settings, which ADR 0009 kept out.

## Decisions

1. **Wrong tries, by email.** After 5 wrong passwords for an email within 15 minutes, that email waits until the 15 minutes are up.
   - Each try is counted before its password is checked, so many at once can't all slip in.
   - A right password, or a reset link that works, clears the count.
   - Any email counts the same, an account's or not, so the wait says nothing about who has an account.
   - The counts live in the server's memory, at most 10,000 emails, oldest dropped first. A restart forgets them.
   - **The cost:** anyone who knows an email can keep that account waiting. An app with people worth locking out wants a limit by address as well (next to its proxy, which knows the address). Those addresses aren't decided here.
2. **Sessions that end: a session number per account.** The cookie carries the account's id, its session number and when it was made, all signed.
   - Sign out everywhere, a new password and a reset link each move the number on, so every cookie made before is nobody.
   - A number, not a time: two things in the same millisecond can't tell times apart.
   - The number a sign-in's password check saw is the one its cookie gets. If the account moved on in between (a new password while a sign-in with the old one was being checked), there is no cookie: sign in again.
   - The same goes for a new password: it is kept only if the account is still at the number its check of the password now saw. A change checked against the old password can't undo a newer one, or a reset.
   - A cookie in ADR 0009's shape (no number) is nobody, so a person signs in once more after this change.
3. **`/account`**: who is signed in, and two forms:
   - a new password, given the password now (wrong ones count as tries). It signs out everywhere else, and signs in again here;
   - Sign out everywhere.

   Each server function checks who is signed in itself. ADR 0009's rule, that a page which keeps people out can't hold a form, is about forms the Builder places on pages the person makes. These forms are written to check.
4. **A new password, without email: a link the owner hands over.**
   - `resetLink(email)` makes a random 32-byte token, good once, for an hour.
   - Only the token's sha256 is kept, in `resets.json`. A link ends when it is used, after its hour, or when the owner makes a newer one for the account.
   - **What the account does doesn't end it.** Someone who has the old password could otherwise keep changing it, or keep signing out everywhere, and no link of the owner's would ever work. A link always wins: it moves the account on, so their sign-ins and changes in flight are refused, and the old password no longer works. **The cost:** a link handed to the wrong person stays good after a new password, until the owner makes a newer one, which ends it.
   - `/reset?token=…` sets the password, ends every session, and signs in.
   - The owner makes links on **`/people`**, their page, which lists the accounts with "A link to set a new password" and "Sign them out everywhere". Both server functions check that the person is the owner.
   - The link is shown on a page of its own (`no-store`, no referrer), never in a cookie. A form's answer would travel in the actions' result cookie, which isn't `Secure` behind a proxy that ends TLS.
   - The link starts `https://` when a proxy that ends TLS says so (`X-Forwarded-Proto`), as the session cookie does.
   - **The owner's own password:** `node people/reset-link.js <email> [address]`, run where the app keeps its data. Whoever can run that can already read `people.json`.
5. **Sign-in writes its five pages and two modules as one change (`peopleFiles()`).** It writes nothing if one of their tags or addresses is already the app's. Addresses are read as the app's router places them (`pagesOf`), so a `routes/` folder's pages count too.
6. **Sign-in's data has a folder of its own:** `<DATA_DIR or data>/sign-in/people.json` and `resets.json`. A records list is `data/<name>.json`, so one named `people` or `resets` can't overwrite them. (ADR 0009's `people.json` moves here.)

## Not decided here

- Limits by address, and on making accounts.
- Email, and links sent by it.
- Two writers of `resets.json`: the server and `reset-link.js` each write one at a time, but not one after the other. A link made at the same moment as another is used can be lost; making it again works.
- Removing an account, and more roles.
