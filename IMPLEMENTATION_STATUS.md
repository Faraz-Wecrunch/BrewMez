# Implementation status

Last updated: 2026-12-03 · Current chunk: 1 complete · Next: 2 (auth and tenancy)

## Done

### Chunk 1 — scaffold and database

- npm workspaces monorepo at the repo root (`D:\Work\BrewMez`): `apps/api`, `packages/shared`,
  `docs/`, `docker-compose.yml`, `.env.example`, `tsconfig.base.json`, lockfile.
- `apps/api`: fail-fast config, pino JSON logging with cookie/auth redaction, request id
  (`X-Request-Id`, proxy value accepted when safe), `GET /healthz` (checks the database),
  `{ data }` / `{ error: { code, message } }` envelope, 404 and error handlers, graceful shutdown.
- Migrations 001–006, plain SQL, applied by `npm run migrate` (advisory lock, one transaction per
  file, `schema_migrations`). Verified: all six apply to an empty database, a second run is a no-op.
- `packages/shared`: `formatMoney` (minor units, PG BIGINT strings accepted), status/role/station/
  payment/error-code constants, `ERROR_HTTP`, `PERMISSIONS` + `can()` covering the section 11.2
  matrix.
- Test harness: `brewmez_test` is dropped, recreated and migrated on every run; each test truncates.
  45 tests pass (25 shared, 20 API). Constraint tests prove the partial unique indexes, CHECKs,
  case-insensitive email index and RESTRICT foreign keys reject bad data (6.8 items 1, 2, 7, 9).
- Live check: server starts from `.env`, `GET /healthz` returns `{"data":{"status":"ok"}}` with a
  pino request line.
- Canonical seed data and branch settings stored at `docs/pulse-seed-data.md` (76 sellable items,
  option groups with explicit attachment rules, 10 tables, 5 staff, tax rates). It supersedes the
  menu-only note created earlier and is the input for chunk 3.
- Seed doc checked against chunk 1: the schema already matches it (PKR, Asia/Karachi, Rs. 10,000 cap,
  16%/8% tax columns, one size per item). The 10 tables and 5 staff are seed rows, not schema.
  No further migration was needed.

## Next: chunk 2 (auth and tenancy)

Staff login/logout/me, argon2id, lockout, CSRF header check, tenant context, permission middleware,
audit helper, `create-owner` script, first cross-tenant tests. Spec sections 3, 5, 6.3, 8.2, 11.1–11.4.

## Decisions that differ from the spec

1. **Tax by payment method** (owner update, confirmed in the seed doc): Pulse charges 16% cash and
   8% card, applied by the payment method chosen at payment time. `branches.tax_rate_bps` is replaced
   by `tax_rate_cash_bps` (default 1600) and `tax_rate_card_bps` (default 800); no migration is
   needed for the model itself. The seed doc cites "spec section 16.12" for the exact model, but the
   spec copy in this repo ends at section 15 — see open question 1.
2. **Order completion** happens on "all tickets served/cancelled" (7.4) and again idempotently when
   the table closes (7.5). Otherwise C5 can never render `Completed`, because closing revokes devices.
3. **Add `GET /s/orders/:id`** — S2's "View full order" has no endpoint in 8.2.
4. **Order line JSON also returns `itemId`, `sizeId`, `optionIds`** so C5 "Reorder" can rebuild the cart.
5. **`POST /a/users` assigns the user to every branch of the brand**; no request field, no API for
   `user_branches` in R1 (one branch, so invisible).
6. **DDL follows 6.2–6.7 exactly** where it conflicts with 6.1 (no `brand_id` on `item_option_groups`,
   `user_branches`, `order_item_options`), because 6.1 also says the DDL must exist exactly.
7. **No ORM and no node-pg-migrate**: `pg` plus a ~60-line SQL runner (`src/db/migrate.ts`). The spec
   allows either; the runner is up-only, advisory-locked, one transaction per file, no checksums
   (`shortcut:` comment in the file says when to upgrade).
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

## Open questions

1. **Tax model (blocking chunks 6 and 9).** The seed doc says tax depends on the payment method chosen
   at payment time and is "modelled as in spec section 16.12". The spec copy in this repo has no
   section 16, so we need that section before wiring pricing. Specifically:
   - Whether menu prices already include tax (unconfirmed in the seed doc).
   - Whether wallet payments take the 8% card rate.
   - Timing conflict: 7.2 computes `tax_minor` and `total_minor` at order time, while a payment-time
     rate can only be applied when S4 records the method. Needs 16.12's rule for what the customer
     bill shows before payment and how `orders.tax_minor` is set or updated.
2. **Staff role split** for the 5 accounts (still to be confirmed with Pulse; needed by chunk 3).
3. Pulse domain, logo and "Powered by" wording (needed by chunk 11).
4. Whether `menu.changed` should be published when staff edit the menu only via admin (planned: yes).

## Migration rollback notes

Each file is one transaction; revert in reverse order and only with the pilot stopped.

- 006: `drop table audit_log`.
- 005: `drop table payments, order_tickets, order_item_options, order_items, orders, table_sessions`.
- 004: `drop table price_history, branch_option_availability, branch_item_availability,
  item_option_groups, options, option_groups, item_sizes, items, categories`.
- 003: `drop table blocked_devices, device_sessions, dining_tables`.
- 002: `drop table staff_sessions, user_branches, users`.
- 001: `drop table branch_settings, branches, brands`.
- Then `delete from schema_migrations where name = '<file>'` (or drop `schema_migrations`).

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
  package.json  tsconfig.base.json  docker-compose.yml  .env.example  .gitignore
  docs\pulse-seed-data.md
  packages\shared\src\   money.ts  constants.ts  permissions.ts  index.ts  *.test.ts
  apps\api\
    src\  config.ts  env.ts  logger.ts  app.ts  main.ts
          db\  pool.ts  migrate.ts  migrations\001..006_*.sql
          middleware\  request-id.ts  error.ts
    test\  db.ts  fixtures.ts  global-setup.ts  setup-env.ts  db-url.ts  *.test.ts
```
