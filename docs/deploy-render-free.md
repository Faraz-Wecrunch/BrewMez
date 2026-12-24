# Deploy BrewMez for free on Render and Supabase

For testing and demos, without a bank card. Render runs the same Docker image; Supabase holds the
PostgreSQL database. Both are in Singapore. Do not take real café orders on it: Render says its free
services are not for production, and it can restart them at any time.

Terms checked on 2026-12-24:

- The app sleeps after 15 minutes without requests. The next visitor waits a minute or more.
- The database is limited to 500 MB, has no automatic backup, and pauses after a week without use.
- Supabase runs PostgreSQL 17, while the tests and the VPS use 16.

## 1. Database

Create a Supabase project named `brewmez` in Singapore (`ap-southeast-1`).

Supabase also offers every table over a public web API. BrewMez does not use it, so close it
**before** the first start, in the SQL editor:

```sql
revoke all on schema public from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated;
```

This project exists since 2026-12-24 (`mpqvmoazndjkjqtjuepn`), and the SQL above has been run on it.

Then set a database password under Project Settings, Database, using letters and digits only. Under
Connect, copy the **Session pooler** address (port 5432), put the password in it, and add this at the
end:

```text
?uselibpqcompat=true&sslmode=require
```

The connection is encrypted. It does not verify Supabase's certificate, which is acceptable for test
data only.

## 2. App

1. Sign up at <https://render.com> with GitHub, as the owner of the `BrewMez` fork.
2. New, Blueprint, pick the fork and the branch `fix/pre-pilot-bugs-and-vps-deploy`.
3. Render reads `render.yaml` and asks for `DATABASE_URL`. Paste the address from step 1 there.
4. Apply. If Render asks for a card, stop: the plan must say Free.

The log should end with `applied 008_line_positions.sql` and `api listening`. Open
`https://<name>.onrender.com/healthz`.

## 3. Menu, tables and accounts, once

Free services have no shell, so run this on a PC with the project installed, in Git Bash:

```sh
read -rsp 'Database address: ' DATABASE_URL; export DATABASE_URL; echo
read -rsp 'Owner password (10+ characters): ' OWNER_PASSWORD; export OWNER_PASSWORD; echo
OWNER_EMAIL=you@example.com npm run seed-pulse -w @brewmez/api
unset DATABASE_URL OWNER_PASSWORD
```

It prints one-time staff passwords. Note them down, then sign in at `/admin`.

## 4. Domain, later

Add `order.brewmez.com` in Render under Custom Domains, add the CNAME it shows in Hostinger's DNS, then
change `PUBLIC_BASE_URL` in Render to `https://order.brewmez.com`. Download the table QR codes again.

## Backups

Run `pg_dump` version 17 with the same database address, and keep the file off Supabase. Do it before
every deploy.
