# Implementation status

Last updated: 2026-12-03 · Current chunk: 3 complete · Next: 4 (admin UI)

## Done

### Chunk 1 — scaffold and database

- npm workspaces monorepo at the repo root (`D:\Work\BrewMez`): `apps/api`, `packages/shared`,
  `docs/`, `docker-compose.yml`, `.env.example`, `tsconfig.base.json`, lockfile.
- `apps/api`: fail-fast config, pino JSON logging with cookie/auth redaction, request id
  (`X-Request-Id`, proxy value accepted when safe), `GET /healthz` (checks the database),
  `{ data }` / `{ error: { code, message } }` envelope, 404 and error handlers, graceful shutdown.
- Migrations 001–007, plain SQL, applied by `npm run migrate` (advisory lock, one transaction per
  file, `schema_migrations`). Verified: all seven apply to an empty database, a second run is a
  no-op. 007 adds the section 16 amendments: `branch_tax_rules`, payment tax columns, order
  `short_code`/`business_date`/`source`, branch order counters, close/reopen and settings columns.
- `packages/shared`: `formatMoney` (minor units, PG BIGINT strings accepted), status/role/station/
  payment/error-code constants, `ERROR_HTTP`, `PERMISSIONS` + `can()` covering the section 11.2
  matrix.
- Test harness: `brewmez_test` is dropped, recreated and migrated on every run; each test truncates.
  47 tests pass (27 shared, 20 API). Constraint tests prove the partial unique indexes, CHECKs,
  case-insensitive email index and RESTRICT foreign keys reject bad data (6.8 items 1, 2, 7, 9).
- OpenAPI contract (16.9): `packages/shared/openapi/openapi.json`, generated from zod schemas in
  `packages/shared/src/openapi/`. `npm run openapi:generate` rewrites it, `npm run openapi:check`
  fails on drift, and the shared test suite checks it on every `npm test`. `/healthz` is documented
  with 200/503 examples and the shared `ErrorResponse` schema lists every error code. The zod
  schemas are exported from `@brewmez/shared` for request validation and web types.
- Session bootstrap: `AGENTS.md` points every new session at the `brewmez-chunk` skill
  (`.opencode/skills/brewmez-chunk/SKILL.md`). It reads this file and section 14 of the spec,
  verifies the pending chunk against the repository, and reports the plan before code changes.
- Live check: server starts from `.env`, `GET /healthz` returns `{"data":{"status":"ok"}}` with a
  pino request line.
- Canonical seed data and branch settings stored at `docs/pulse-seed-data.md` (76 sellable items,
  option groups with explicit attachment rules, 10 tables, 5 staff, tax rates). It supersedes the
  menu-only note created earlier and is the input for chunk 3.
- Seed doc checked against the schema: PKR, Asia/Karachi, Rs. 10,000 cap, one size per item and the
  tax-by-method model all match. The 10 tables, 5 staff and tax rates are seed rows (chunk 3), not
  schema. 001 keeps the spec's `branches.tax_rate_bps` (0 in R1); 007 holds the per-method rates.

### Chunk 2 — auth and tenancy

- `POST /api/s/auth/login`, `POST /api/s/auth/logout`, `GET /api/s/auth/me` and
  `POST /api/s/auth/change-password`. Login sets the `ss` cookie; logout revokes it; me returns the
  user, role, brand and the user's branches. All four are in the OpenAPI contract with a
  `staffSession` cookie scheme.
- Passwords: argon2id at 19 MiB / 2 iterations / 1 lane (section 11.1), minimum 10 characters.
  Login always runs one verify (a dummy hash for unknown emails) and returns the generic
  "Invalid email or password". Five failures lock the account for 15 minutes; 20 attempts per
  15 minutes per IP return `rate_limited` with `Retry-After`.
- Sessions: 32 random bytes stored as a sha256 hash, 14-day sliding lifetime (refreshed at most
  hourly), httpOnly / SameSite=Lax, revoked on password change and reset. Login and failures are
  written to `audit_log` (`login.succeeded`, `login.failed`).
- Forced change (16.8): `must_change_password` is returned by login/me, the change-password route
  clears it and revokes every other session, and `rejectPasswordChangePending` returns
  `password_change_required` when mounted. Chunk 3 mounts it after `authenticate` on every menu
  router.
- Request hardening (11.4): helmet with the CSP (default-src self, img-src self data https,
  connect-src self, frame-ancestors none), 2-year HSTS, referrer no-referrer; every non-GET needs
  `X-Requested-By: web` and a matching Origin or Referer, and a JSON content type; JSON body limit
  100 KB (an oversized body returns 413). Parse and size errors use the `validation_failed`
  envelope.
- Tenant context comes only from the session cookie (`brandId`, `branchIds`, `userId`, `role`).
  `requirePermission(action)` uses the shared `can()` matrix. Branches are filtered by the user's
  brand, so a corrupt `user_branches` row cannot cross tenants.
- Scripts: `npm run create-owner -- <email> "<name>" [--brand-slug=<slug>]` (existing brand,
  temporary password printed once, forced change, all branches) and
  `npm run reset-owner-password -- <owner email>` (new temporary password, forced change, all
  sessions revoked, audit row). Both are tested through their exported functions.
- Cross-tenant harness in `test/tenancy.test.ts` + `test/auth-fixtures.ts`: two brands, their
  branches, users and live sessions; probes the branch scope and session identity of `me`. Every
  route added later must add its cross-tenant probe there.
- Tests: 51 API (up from 20) and 27 shared. No migration was needed; `must_change_password` was
  already in 007.

### Chunk 3 — menu API and seed

- 18 menu routes. Under `/api/a` behind `authenticate`, `rejectPasswordChangePending` and
  `requirePermission('menu.edit')`: categories (list, create, patch, reorder), items (list with
  sizes and attached option groups, create with at least one size, read, patch, add size), sizes
  (patch), option groups (list, create, patch, add option) and options (patch). Under `/api/s`
  behind `availability.toggle`: mark an item or option sold out, and list items/options with
  branch availability plus a `q` name search. All 18 are in the OpenAPI contract.
- A price change on `PATCH /api/a/sizes/:id` writes `price_history` and a `menu.price_changed`
  audit row in the same transaction; renaming a size or editing other fields writes neither.
  Only one size per item can be the default: create and add-size move the default atomically.
- Availability writes are branch/brand scoped and default to available when no row exists.
  Owner, manager, floor, bar and kitchen can toggle; management of the menu itself stays with
  owner and manager. Every menu query filters by `brand_id`.
- `npm run seed-pulse` imports the canonical menu from `docs/pulse-seed-data.md`: 9 categories,
  76 items (one size each), 4 option groups with 16 options, the 66 documented item/option-group
  links, 10 tables with random QR tokens, branch settings, the four tax rules and one owner
  (`OWNER_EMAIL`/`OWNER_PASSWORD`, forced password change). A second run changes no counts,
  leaves an edited price alone and does not create a second owner.
- The cross-tenant harness now probes the item list, a foreign price edit and a foreign sold-out
  toggle. Menu tests cover the role matrix, default-size handling, price history and audit,
  option editing, availability listing and validation errors; the seed test asserts all counts,
  spot prices in minor units, the attachment matrix and table/tax rows.
- Tests: 63 API (up from 51) and 27 shared. No migration was needed; 004 already has the menu
  tables.

## Next: chunk 4 (admin UI)

Screens A2–A7. Done when an owner can build and edit the whole menu, add tables, download QR
images and add staff. Spec 10.3 and 8.3. This needs the web app (`apps/web`, not created yet)
plus the admin endpoints chunk 3 did not build: `GET, POST /tables`, `PATCH /tables/:id`,
`POST /tables/:id/rotate-qr`, `GET /tables/:id/qr.png`, `GET, POST /users`, `PATCH /users/:id`,
`POST /users/:id/reset-password` and `POST /users/:id/revoke-sessions`. The menu endpoints
against `menu.edit` are ready for A2–A5; A6 (tables/QR) and A7 (staff) need those routes.

The CI pipeline itself (install, typecheck, tests, audit, secret scan) is section 12, built with
chunk 10; `npm test` and `npm run openapi:check` are already the commands it will call.

## Decisions that differ from the spec

1. **Tax by payment method (spec 16.12).** Menu prices exclude tax. At order time `tax_minor` is 0
   and `total_minor` equals the subtotal; tax is computed at payment from `branch_tax_rules`.
   `branches.tax_rate_bps` stays per 6.2 but is unused in R1 (0). Rates: cash 1600, card 800,
   wallet 800 (to confirm), other 1600 (to confirm). `payments` stores `subtotal_minor` and
   `tax_minor`; `payments.amount_minor` is their sum.
2. **Order completion** happens on "all tickets served/cancelled" (7.4) and again idempotently when
   the table closes (7.5). Otherwise C5 can never render `Completed`, because closing revokes devices.
3. **Add `GET /s/orders/:id`** — S2's "View full order" has no endpoint in 8.2.
4. **Order line JSON also returns `itemId`, `sizeId`, `optionIds`** so C5 "Reorder" can rebuild the cart.
5. **`POST /a/users` assigns the user to every branch of the brand**; no request field, no API for
   `user_branches` in R1 (one branch, so invisible).
6. **DDL follows 6.2–6.7 exactly** where it conflicts with 6.1 (no `brand_id` on `item_option_groups`,
   `user_branches`, `order_item_options`), because 6.1 also says the DDL must exist exactly.
7. **No ORM; `pg` plus a ~60-line SQL runner** (`src/db/migrate.ts`), not node-pg-migrate. 16.13
   names node-pg-migrate, but the runner already does plain SQL, advisory lock and one transaction
   per file, so node-pg-migrate was removed rather than kept as a second unused path. The runner is
   up-only with no checksums (`shortcut:` comment in the file says when to upgrade).
8. **Ticket permissions split per 7.4**: `ticket.preparing_ready` = owner/manager/bar/kitchen,
   `ticket.serve` = owner/manager/floor. The 11.2 matrix shows floor on the advance row, but 7.4 says
   floor only marks served; the more specific rule wins.
9. **Owner is not a customer principal**: `order.place` / `order.view_own` belong to `device` only,
   matching the matrix ("no" for every staff role).
10. **Repo root is the working directory**, not a nested `coffee-platform/` folder.
11. **5 staff, not 4** (owner update 2026-12-02, repeated in the seed doc). Nothing in the schema
    depends on the count.
12. Shared source is imported as TypeScript (`exports: ./src/index.ts`). A real build for the
    production image is a chunk 11 task.
13. Seed rules from the canonical seed doc: "Piccolo", "Sandwich", Flavoured Latte seeded once under
    Hot Drinks, Wedges seeded as a kitchen item in Burgers and Magnetics, Cheese Foam is a Drink
    add-on (not Milk), Milk is excluded from the 8 drinks named in the doc, Drink add-ons skip V60,
    water and food, and Bread is required on the Chicken Caesar sandwich only. 76 sellable items.
14. **Session cookie Secure depends on the site URL.** `ss` sets Secure when `PUBLIC_BASE_URL` is
    https. Dev runs plain http on localhost, where a Secure cookie would be dropped; production
    uses https (11.9), so the cookie is Secure there.
15. **Login IP limit is per process** (`src/modules/auth/login-limiter.ts`, 20 attempts / 15 min).
    It resets on restart and is not shared between instances; chunk 10's rate limiters can replace
    it with a shared store. Marked with a `shortcut:` comment.
16. **Unknown-email failures are not audited.** `audit_log.brand_id` is NOT NULL and an unknown
    email has no tenant. Known-account failures are audited as `login.failed`.
17. **`rejectPasswordChangePending` is built and tested but not mounted yet.** Chunk 2 has no staff
    route other than change-password, me and logout, which are exempt. Chunks 3+ apply it after
    `authenticate` on every protected router.
18. **Wrong current password on change-password returns 401 `unauthorized`**, because 8.4 and 16.10
    define no dedicated code for it. Short new passwords are `validation_failed` with a
    `newPassword` field error.
19. **`create-owner` requires an existing brand** (uses the only brand or `--brand-slug`); brand
    and branch rows are created by the chunk 3 seed. This keeps the script from inventing tenant
    data.
20. **`seed-pulse` mirrors `docs/pulse-seed-data.md` inline** instead of parsing the markdown at
    runtime (16.13 says the script "reads from" the doc). Rupee prices become minor units. Running
    it again only fills gaps: it never duplicates rows, never overwrites a price or option delta
    edited in the admin, and never re-enables a retired item. Update the doc and the script
    together when the menu changes.
21. **Menu JSON keeps money as integer minor units** (numbers, not strings). PostgreSQL BIGINT
    comes back as a string, so the menu repository converts it to a number at the edge; request
    and response types are the shared zod schemas in `packages/shared`.
22. **Availability is written to `req.staff.branchIds[0]`** because R1 runs one branch per brand.
    The route checks the staff session, `availability.toggle` and brand ownership of the item or
    option. A `shortcut:` comment in `menu/routes.ts` marks the upgrade point for multi-branch.
23. **Only price edits inside the menu API are audited** (`menu.price_changed` with old/new minor
    units and the item id). Category, item, size-name, option-group and option edits are not
    audited individually; publishing `menu.changed` on any menu edit is still open question 4.
    Seed updates are install-time data, not edits, so they write no history.

## Open questions

1. **Tax assumptions to confirm with Pulse's accountant** (16.11/16.12; not blocking chunks 2–5):
   wallet takes the card rate (800 bps), other takes 1600 bps, menu prices really exclude tax, and
   platform totals must match the till. The 16.12 model is implemented as written.
2. **Staff role split** for the 5 accounts (still to be confirmed with Pulse). The chunk 3 seed
   creates only the owner, as 6.9 specifies; the other four accounts wait for the confirmed
   roles and chunk 4's `POST /a/users`.
3. Pulse domain, logo and "Powered by" wording (needed by chunk 11).
4. Whether `menu.changed` should be published when staff edit the menu only via admin (planned: yes).

## Migration rollback notes

Each file is one transaction; revert in reverse order and only with the pilot stopped.

- 007: `drop table branch_tax_rules, branch_order_counters;` drop the added columns on `payments`,
  `orders`, `table_sessions`, `users`, `branch_settings` and `branches`, and the three new order
  indexes. With no data, dropping and recreating `public` is simpler.
- 006: `drop table audit_log`.
- 005: `drop table payments, order_tickets, order_item_options, order_items, orders, table_sessions`.
- 004: `drop table price_history, branch_option_availability, branch_item_availability,
  item_option_groups, options, option_groups, item_sizes, items, categories`.
- 003: `drop table blocked_devices, device_sessions, dining_tables`.
- 002: `drop table staff_sessions, user_branches, users`.
- 001: `drop table branch_settings, branches, brands`.
- Then `delete from schema_migrations where name = '<file>'` (or drop `schema_migrations`).
- Chunks 2 and 3 added no migration, so they have no rollback note.

## Environment notes

- Windows dev box: local PostgreSQL 16.2 on `localhost:5432`, user `postgres` / `postgres`.
  Dev database `brewmez`, test database `brewmez_test`.
- Docker Desktop was not running, so the local service was used. `docker-compose.yml` maps 5432;
  stop the Windows service first if you prefer the container.
- `.env` exists locally and is gitignored; `.env.example` is the template. `IP_HASH_SECRET` is a
  generated 64-hex-character value for dev only.
- Local Node is 23; `engines` and the future Dockerfile use Node >= 20.11 (spec says Node 20).

## Repo layout as built

```
D:\Work\BrewMez\
  package.json  tsconfig.base.json  docker-compose.yml  .env.example  .gitignore  AGENTS.md
  .opencode\skills\brewmez-chunk\SKILL.md
  docs\pulse-seed-data.md
  packages\shared\src\   money.ts  constants.ts  permissions.ts  index.ts
                            openapi\  schemas.ts  generate.ts  extend-zod.ts  generate.test.ts
  packages\shared\openapi\openapi.json
  apps\api\
    scripts\  create-owner.ts  reset-owner-password.ts  seed-pulse.ts
    src\  config.ts  env.ts  logger.ts  app.ts  main.ts  audit.ts  validation.ts
          db\  pool.ts  migrate.ts  tx.ts  migrations\001..007_*.sql
          middleware\  request-id.ts  error.ts  auth.ts  security.ts
          modules\auth\  password.ts  session.ts  login-limiter.ts  repository.ts
                          service.ts  routes.ts
          modules\menu\  repository.ts  service.ts  routes.ts
    test\  db.ts  fixtures.ts  auth-fixtures.ts  global-setup.ts  setup-env.ts  db-url.ts
           auth.test.ts  menu.test.ts  seed.test.ts  permissions.test.ts  tenancy.test.ts
           scripts.test.ts  constraints.test.ts  health.test.ts
```
