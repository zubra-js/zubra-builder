# corner-bakery (test fixture)

An invented app for the Builder's System mode tests: a small bakery that takes orders online and
bakes them. It is written in the layered style (features with api, application, domain,
infrastructure and ui parts, two doors each, composition roots, numbered migrations, plain HTML
forms that post and redirect). It is never installed or run: there is no `node_modules`, and the
TypeScript is plausible rather than type-checked. Every number below is what the tests assert, so
keep this file true when the fixture changes.

## Boot

- `npm start` → `bin/serve.ts` → `src/app.ts` (`createZubra`, `createRouter`, `new Hono`) and
  `src/services.ts` (`createServices`).
- Components root: `src` (the literal passed as `components:` to `createZubra` and `createRouter`).
- Settings (`process.env`): `BAKERY_DATABASE_PATH` (required, through `requireSetting()` in
  `bin/serve.ts`), `BAKERY_NOTICE_SECRET` (required, same), `PORT` (bin/serve.ts),
  `BAKERY_BACKUP_DIR` (bin/backup.ts). Values are never read; `.env` holds a sentinel.
- Job: one `setInterval` in `bin/serve.ts` that calls reminders' `sendDueReminders`.
- Composition root (imports the `adapters.ts` door of 2+ features): `src/services.ts` (7 doors:
  shared, accounts, catalog, customers, orders, kitchen, reminders).

## Pages: 11

| Address | File | Who |
|---|---|---|
| `/accounts/sign-in` | `src/accounts/ui/sign-in-page.zb` | anyone |
| `/shop` | `src/catalog/ui/shop-page.zb` | anyone (`can.editCatalog` shows staff forms) |
| `/shop/:slug` | `src/catalog/ui/product-page.zb` | anyone |
| `/shop/cart` | `src/catalog/ui/cart-page.zb` | anyone |
| `/shop/thanks` | `src/catalog/ui/thanks-page.zb` | anyone |
| `/customers` | `src/customers/ui/customers-page.zb` (CRLF) | `guard()`, `can.editCustomers` |
| `/customers/:id` | `src/customers/ui/customer-page.zb` | `guard()`, `can.editCustomers` |
| `/orders` | `src/orders/ui/orders-page.zb` | `guard()` |
| `/orders/:id` | `src/orders/ui/order-page.zb` | `guard()`, `can.editOrders`, `can.refund` |
| `/kitchen` | `src/kitchen/ui/kitchen-page.zb` | `guard()`, `can.bake` |
| `/reports` | `src/reports/ui/reports-page.zb` | `guard()`, `can.viewReports` |

Every page has `'use route …'` in its `<script>` and `export async function load({ context, params, url })`
returning props and a `title`. Pages use `notFound` (`/shop/:slug`, `/customers/:id`, `/orders/:id`)
and `redirect` (`/reports`) from `@zubra/router`.

## Layouts: 2, and the error page

- `src/app.zb`: `'use layout /'`, the shell (staff menu, `<zb-slot>`); around the 7 staff pages.
- `src/catalog/ui/shop-layout.zb`: `'use layout /shop root'`, the shop's own frame; around the 4 `/shop` pages.
- `src/error.zb`: the error page (`status` prop).

## Components

- 22 `.zb` files and 1 `.zb.tsx`: 21 `.zb` under `src/`, plus `tools/lint-fixtures/broken.zb` (outside the components root).
- 19 `.zb` compile; 2 deliberately don't (`broken.zb`, and the BOM file below).
- Shared parts (`src/shared/ui/parts/`): `page-head.zb`, `flash-note.zb`, `empty-note.zb`, `state-badge.zb`, `price-tag.zb.tsx`.
- Zubra UI copies (`src/shared/ui/zubra/`): `divider-line.zb` (used by `app.zb`), `live-pill.zb` (used by `/shop/thanks`),
  byte-for-byte copies with their SHA-256 in `zubra-ui.lock.json` (0 changed from the original).

## Features: 8 (plus one folder that isn't)

| Feature | Parts | Doors |
|---|---|---|
| `shared` | api, application, domain, infrastructure, ui | index.ts, adapters.ts |
| `accounts` | api, application, domain, infrastructure, ui | index.ts, adapters.ts |
| `catalog` | api, application, domain, infrastructure, ui | index.ts, adapters.ts |
| `customers` | api, application, domain, infrastructure, ui | index.ts, adapters.ts |
| `orders` | api, application, domain, infrastructure, ui | index.ts, adapters.ts |
| `kitchen` | api, application, domain, infrastructure, ui | index.ts, adapters.ts |
| `reports` | api, application, ui (no rules, no storage) | index.ts only |
| `reminders` | application, domain, infrastructure (no screens, no api) | index.ts, adapters.ts |

`src/legacy/` is not a feature (no doors, no part folders): two loose files.

Cross-feature wiring, all in `src/services.ts`: orders gets `findOrAddCustomer` (customers),
`basket`/`emptyBasket` (catalog) and `onOrderReady` (→ reminders' `noteOrderReady`); reports gets
`ordersBetween` (orders). `src/reports/application/sales-report.ts` imports `orders/index.ts` (a public door).

## Server: 17 actions, 2 downloads

The binder is `bindForms` (`src/shared/api/forms.ts`): `const { post } = bindForms(app, {...})`; its
definition calls `app.post(path, …)` with its first parameter.

| Feature (factory, file) | Through `bindForms` | Direct `app.post` / `app.get` |
|---|---|---|
| accounts (`accountsRoutes`, `api/accounts-routes.ts`) | POST `/accounts/sign-in`, `/accounts/sign-out` | |
| catalog (`catalogRoutes`) | POST `/shop/cart/add`, `/shop/cart/remove` | POST `/catalog/products`, `/catalog/products/:slug/hide` |
| customers (`customersRoutes`) | POST `/customers`, `/customers/:id` | POST `/customers/:id/notes` |
| orders (`ordersRoutes`) | POST `/shop/orders`, `/orders/:id/ready`, `/orders/:id/cancel`, `/orders/:id/lines` | POST `/orders/:id/paid`; GET `/orders/:id/receipt.pdf` (download, PDF) |
| kitchen (`kitchenRoutes`) | POST `/kitchen/:lineId/start`, `/kitchen/:lineId/done` | POST `/kitchen/batches` |
| reports (`reportsRoutes`) | | GET `/reports/sales.csv` (download, CSV) |

- Actions: 17 POSTs (12 through `bindForms`, 5 direct).
- Downloads: 2. The CSV is in `reportsRoutes`, which is **not mounted** in `src/app.ts` ("defined, but not connected").
- Mounted with `forms.route('/', …)`: accounts, catalog, customers, orders, kitchen (5 factories). `/healthz` is a GET on the `site` Hono app.

## Forms in pages: 17 that post, 3 that get

- Literal: `/catalog/products`, `/shop/cart/remove`, `/shop/orders` (catalog's page → orders' handler), `/customers`, `/kitchen/batches`.
- Pattern: `/catalog/products/:slug/hide`, `/customers/:id`, `/customers/:id/notes`,
  `/orders/:id/ready` ("Mark as ready"), `/orders/:id/paid`, `/orders/:id/cancel`, `/orders/:id/lines`,
  `/kitchen/:lineId/start`, `/kitchen/:lineId/done`, `/orders/:id/refund` (no handler).
- Choices: `/accounts/sign-in` page, `action={signedIn ? '/accounts/sign-out' : '/accounts/sign-in'}`.
- Dynamic: `/shop/:slug` page, `action={target}`.
- GET forms: `/customers` (search), `/orders` (day), `/reports` (dates).

## Data: 8 migrations, 14 tables

`migrations/0001-…sql` to `0008-…sql`, no gaps. All tables `strict`, with foreign keys.

| Migration | What |
|---|---|
| 0001-staff-and-permissions | role, permission, role_permission, staff, staff_session, activity; seeds 3 roles, 9 permissions, 15 role_permission rows |
| 0002-catalog | product, cart_item |
| 0003-clients | client, customer_note |
| 0004-orders | customer_order, order_line |
| 0005-kitchen | bake_batch |
| 0006-rename-client-to-customer | `alter table client rename to customer` (the one rename) |
| 0007-pickup-reminders | `create table if not exists "pickup_reminder"` (quoted) |
| 0008-order-paid-at | `alter table customer_order add column paid_at` (the one add column) |

Tables after all 8: activity, bake_batch, cart_item, customer, customer_note, customer_order,
order_line, permission, pickup_reminder, product, role, role_permission, staff, staff_session (14).
(`schema_migration` is made by the runner in `src/shared/infrastructure/migrations.ts`, not by a migration.)

Writers (SQL in the stores): `order_line` has **two** (orders' `sqliteOrderStore`, kitchen's
`sqliteKitchenStore`); every other written table has one: staff_session (accounts), activity
(shared), product and cart_item (catalog), customer and customer_note (customers), customer_order
(orders), bake_batch (kitchen), pickup_reminder (reminders). role, permission, role_permission and
staff are only read at run time. `src/shared/infrastructure/backup.ts` has a dynamic table name
(`select count(*) from ${table}`): ambiguous.

Stores named `sqlite…Store`: 8 (account, access, product, cart, customer, order, kitchen, reminder).

## Ops

- Scripts (10): start, migrate, typecheck, lint:boundaries, test:unit, test:integration, test:e2e, check (`npm run` × 3), backup, deploy:preview.
- `bin/serve.ts`, `bin/migrate.ts`, `bin/backup.ts`, each starting with a comment.
- CI `.github/workflows/ci.yml`: jobs check → e2e → container.
- `Dockerfile` (EXPOSE 3000, HEALTHCHECK on `/healthz`), `railway.json` (healthcheckPath `/healthz`).
- `.dependency-cruiser.cjs`: 4 forbidden rules, each with a name and comment: rules-stay-pure,
  only-through-doors, storage-door-for-wiring, no-circles.
- One test file: `src/orders/domain/order.test.ts`.

## Planted oddities, and what each should produce

| Where | What | Expected |
|---|---|---|
| `src/legacy/` | a folder with no doors and no part folders | not a feature; its files listed as not recognised |
| `src/legacy/till-export.ts` | Latin-1 bytes (not UTF-8) | not recognised ("not UTF-8"), no crash |
| `src/shared/ui/parts/price-tag.zb.tsx` | a JSX block | a component of kind jsx |
| `src/catalog/ui/product-page.zb` | `action={target}` | form action dynamic |
| `src/accounts/ui/sign-in-page.zb` | `action={signedIn ? '/accounts/sign-out' : '/accounts/sign-in'}` | form action choices, both handled |
| `src/orders/ui/order-page.zb` | "Refund" posts to `/orders/{id}/refund` | "sends to /orders/:id/refund, no handler found" |
| `src/kitchen/ui/kitchen-page.zb` | imports `../../orders/domain/order.ts` | Builder checks R1 (reaches inside another feature) and R3 (screens reach past form handlers) |
| `src/shared/infrastructure/backup.ts` | `select count(*) from ${table}` | ambiguous table |
| `src/reports/api/reports-routes.ts` | `reportsRoutes` never mounted | "defined, but not connected"; the CSV download not reachable |
| `src/shared/ui/parts/empty-note.zb` | `'use route /old-menu'` in a comment, `"'use route /draft-menu'"` in a string | not a page (pages stay 11) |
| `src/customers/ui/customers-page.zb` | CRLF line ends | read like the others (a page) |
| `src/catalog/ui/seasonal-banner.zb` | starts with a UTF-8 BOM; the compiler refuses it; imported by nothing | a block that doesn't compile, page count unchanged |
| `tools/lint-fixtures/broken.zb` | doesn't compile, outside `src/` | kind outside, under not recognised, not a failure |
| `.env`, `secrets/key.pem` | contain the sentinel `ZB_CANARY_SECRET_7d1f` | never opened; the sentinel in no output |
