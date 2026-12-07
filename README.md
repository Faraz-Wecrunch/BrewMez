# BrewMez

Coffee ordering and table-bill MVP: customers scan a table QR, order from a phone, staff accept and
serve from the floor and station screens, and the table is billed and closed. API and web app in one
repo (npm workspaces). The full spec and progress live in `IMPLEMENTATION_STATUS.md`.

## Requirements

- Node.js >= 20.11
- PostgreSQL 16 (local install or Docker)

## Install

```bash
npm install
cp .env.example .env     # PowerShell: Copy-Item .env.example .env
```

Fill in `.env`. `DATABASE_URL` and `IP_HASH_SECRET` (32+ random bytes) are required; everything else
has a working default for dev. Generate the secret with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Start the database (skip if you already run PostgreSQL on 5432):

```bash
docker compose up -d db
```

Create the schema, then load the Pulse menu and staff accounts:

```bash
npm run migrate
npm run seed-pulse
```

`seed-pulse` creates the brand, one branch, the Pulse menu (76 items), 10 tables (T1–T10), the tax
rules and five staff accounts. It prints a one-time password for each new staff account; the owner
uses `OWNER_EMAIL` / `OWNER_PASSWORD` from `.env`. Running it again only fills gaps and never resets
an existing password.

## Accounts

| Email | Role |
| --- | --- |
| `owner@pulse.local` | owner (admin + staff screens) |
| `manager@pulse.local` | manager |
| `floor@pulse.local` | floor |
| `bar@pulse.local` | bar station |
| `kitchen@pulse.local` | kitchen station |

Every seeded account must change its password at first sign-in, including the owner. The staff
temporary passwords are printed once by `seed-pulse` and are not stored anywhere readable.

Lost a password:

- Owner: `npm run reset-owner-password -- owner@pulse.local` prints a new temporary password.
- Staff: sign in as the owner, open `/admin/staff`, use **Reset password**. The temporary password is
  shown once and the staff member must set a new one at next sign-in.

There is no self-service password change after the forced first sign-in; the owner resets it.

The email addresses above are only seed defaults; new staff are created with any email on
`/admin/staff`.

## Tables and QR links

Each table's customer link is `${PUBLIC_BASE_URL}/t/<qr_token>`. The seed creates T1–T10. Sign in as
the owner and open `/admin/tables`: every row shows its full link, with **Download QR** (composes the
label and brand around the code) and **Rotate QR** (kills the old link and every device already on
that table).

To read a token straight from the database (add `C:\Program Files\PostgreSQL\16\bin` to `PATH` or use
the full `psql.exe` path):

```sql
select label, 'http://localhost:5173/t/' || qr_token as link from dining_tables order by label;
```

Notes for dev:

- `PUBLIC_BASE_URL` is also the CSRF origin, so leave it at the API origin (`http://localhost:3000`)
  while using the Vite dev server and change only the port in the browser to `5173`.
- A phone can only open a `localhost` link if the phone is the server. For a real scan test, run the
  production-like mode below and set `PUBLIC_BASE_URL` to the laptop's LAN address, for example
  `http://192.168.1.20:3000`.

## Important behaviour

- Two sign-in screens share one login: `/staff/login` for the floor, bar and kitchen tablets and
  `/admin/login` for the owner and manager. Either accepts any active staff account; the API enforces
  the role permissions, so the split is only navigation. A signed-in owner can open the staff screens
  too.
- The customer flow starts only from a table link. There is no public menu URL without a table.
- If the customer app says ordering is closed, check the branch opening hours and the ordering
  pause in `/admin/settings` (seeded as always open).
- Sound alerts on the floor and station screens start muted; press **Sound off/on** once per tablet.
- Staff ticket screens are role based: bar and kitchen see their own station, floor accepts orders
  and serves, owner and manager see everything.

## Run (development)

Two terminals:

```bash
npm run dev        # API on http://localhost:3000
npm run web:dev    # web app on http://localhost:5173 (proxies /api to the API)
```

- Staff: <http://localhost:5173/staff/login> — sign in with `owner@pulse.local`.
- Admin: <http://localhost:5173/admin/login>.
- Customer: open a table's QR link, `/t/<qr-token>` (see **Tables and QR links**). In dev the seeded
  links carry the API port, so open the same path on `:5173` or use the production-like run below.

## Run (production-like, one process)

```bash
npm run web:build
npm start -w @brewmez/api
```

Set `NODE_ENV=production` in `.env` first; the API then serves the built web app on port 3000.
`WEB_DIST=apps/web/dist` does the same, relative to the repo root or absolute.

The Docker image does the same; see `docs/pilot-runbook.md` for deploy, backups, monitoring and the
pilot dry run.

## Troubleshooting

- `ECONNREFUSED ...:5432`: PostgreSQL is not running. Start the service or `docker compose up -d db`.
- `Set OWNER_EMAIL and OWNER_PASSWORD ... before seeding`: fill those two values in `.env`.
- A table link opens `{"error":{"code":"not_found"}}`: it points at the API port. Use the
  production-like run, or change the port to `5173` in the browser while using Vite.
- Start over on a clean database: drop and recreate `brewmez`, then `npm run migrate` and
  `npm run seed-pulse`. This deletes all orders and staff edits.

## Checks

```bash
npm run typecheck
npm test              # API + shared tests, needs PostgreSQL (brewmez_test)
npm run openapi:check
npm run e2e           # Playwright pilot flows, first run: npx playwright install chromium
```

Other scripts: `npm run secret:scan`, `npm run security:audit`, `npm run rate-limits:check`,
`npm run load:check`, `npm run restore:check`. Their environment variables are documented in
`docs/pilot-runbook.md`.

## Layout

```
apps/api        Express API, plain SQL migrations in src/db/migrations
apps/web        React (Vite) customer, staff and admin screens
packages/shared shared types, zod schemas, OpenAPI contract
e2e             Playwright pilot flows
scripts         load, restore and secret-scan helpers
docs            seed data and the pilot runbook
```
