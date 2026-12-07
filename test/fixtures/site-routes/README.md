# site-routes (test fixture)

An invented public web site for a bakery, using the router's `routes/` folder convention and a
plain `node:http` server (`server.js`: `createZubra` + `createRouter`, no Hono, no Express; its
one form is handled by hand). Never installed or run.

- Components root: `components` (the literal passed to `createZubra` and `createRouter`).
- 7 `.zb` files, all compile.

## Pages: 5

| Address | File |
|---|---|
| `/` | `components/routes/index.zb` |
| `/about` | `components/routes/about.zb` |
| `/menu` | `components/routes/menu.zb` |
| `/menu/:item` | `components/routes/menu/[item].zb` (its `load` reads `params.item`) |
| `/visit` | `components/routes/visit/index.zb` |

Every page says a bare `'use route'`; the address comes from the file's place in `routes/`.

## Layouts: 2

- `components/app.zb`: the shell (no directive), `/`.
- `components/routes/visit/layout.zb`: bare `'use layout'`, `/visit`.

## Server

- Actions: none found through Hono. `server.js` handles `POST /visit/request` by hand
  (the form on `/visit` posts there), so the server lens is partial.
- No migrations, no features.
