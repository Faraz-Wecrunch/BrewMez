# Coffee Ordering Platform: Technical Spec (MVP First)

This is the build spec for the platform. Each numbered section can be handed to a coding assistant on its own. Build release R1 (the MVP) exactly as written. Later releases (R2, R3, R4) are described so the MVP schema never blocks them, but they are not built in R1.

## 0. Working across many sessions

- Keep IMPLEMENTATION\_STATUS.md in the repo root. After every work chunk, record what is done, what is next, and any decision that changed this spec.
- Start each session by giving the assistant this section, section 1 (scope), section 5 (conventions) and the sections named for the current chunk in section 14.
- Never change the database without a new migration, and update section 6 in the same change.
- Shared types and zod schemas live in packages/shared. The API and the web app both import them, so a contract change breaks the build instead of production.
- Every chunk in section 14 has a Done When list. Do not start the next chunk until those checks pass.
- When this spec and the code disagree, stop, decide which is right, then fix the other. Section 16 (amendments after review) supersedes earlier text where they conflict, so load it in every session.

## 1. MVP scope (R1)

Goal: one coffee shop with 10 tables, 4 staff and tablets runs dine-in ordering for two weeks, with a paper backup ready.

In scope:

1. Customer: scan the table QR, browse the menu, pick size and options, cart, place an order, choose pay at table or pay at counter, watch order status, and see the running table bill once staff accepted one of their orders.
2. Staff: login, floor screen (pending approvals, tables, ready to serve), bar screen, kitchen screen, table bill with void item, mark paid and close table, sold-out switches, block a device.
3. Owner and manager admin: menu (categories, items, sizes, option groups), price editing, tables and QR printing, staff accounts, branch settings, a Today summary.
4. The abuse and security controls in section 11.
5. A seed script that imports the Pulse menu.

Not in R1 (see section 13): in-app payments, NFC, discounts, scheduled price changes, multi-branch screens, custom roles, finance role, stock, takeaway, loyalty, analytics beyond Today, image upload, Urdu, receipt printing, SMS or WhatsApp.

Built for later but invisible in R1: brand and branch ids on all tenant data, discount and tax columns on orders (zero in R1), sizes on every item, roles stored as a column with permissions defined in code.

## 2. Tech stack and fixed decisions

| Layer | Choice | Why |
| --- | --- | --- |
| Web app | React 18, TypeScript, Vite, React Router, TanStack Query, Tailwind CSS, Zustand (cart only) | Mobile-first single page app, no install for customers |
| API | Node 20, Express, TypeScript | One language across the stack |
| Validation | zod schemas in packages/shared | One contract for API and web |
| Database | PostgreSQL 15 or newer | Transactions, partial unique indexes, row locks |
| Migrations | Plain SQL migrations (node-pg-migrate or the ORM's migration tool) | The constraints in section 6 must exist exactly as written |
| Realtime | Server-Sent Events with polling fallback | Only server to client updates are needed |
| Auth | Server-side sessions, opaque random tokens in httpOnly cookies | Revocable, no JWT pitfalls |
| Password hashing | argon2id | Current best practice |
| Logging | pino, JSON lines | Request id on every line |
| Tests | Vitest, Supertest, Playwright (3 flows) | See section 12 |
| Hosting | One Docker container (API plus built web files), managed PostgreSQL, HTTPS at the edge | Simple for a pilot |
| Rate limiting | express-rate-limit in memory in R1, Redis when running more than one API instance | One instance in R1 |

Fixed decisions (do not revisit during R1):

- Every item has at least one size. A single-size item gets one size named Standard. Price therefore always lives in item\_sizes.
- Add-ons, milk, flavour and bread choices are all option groups with a min and max number of selections. One concept, one table pair.
- All money is an integer in minor units (paisa for PKR, so Rs. 1,360 is stored as 136000). No floats anywhere.
- In R1 every order needs staff approval. Approval is the main anti-prank gate.
- No customer accounts and no personal data in R1.
- Order lines copy the item name, size name, option names and prices at order time. History never joins the live menu for money.
- Prices are always calculated on the server. The client never sends a price.

## 3. Architecture

Components:

1. Web app: one React single page app with three areas by route: customer (/t, /menu, /cart, /orders, /bill), staff (/staff/...) and admin (/admin/...). Served as static files by the API container.
2. API: Express with three route groups: /api/c (customer), /api/s (staff), /api/a (admin). All three call the same service layer.
3. PostgreSQL: the only store of truth.
4. Realtime hub: an in-process module that holds open SSE connections grouped by branch (staff) and by device session (customers) and publishes events after a transaction commits.

Layering inside the API:

- Routes parse input, check auth, call a service, return JSON. No SQL in routes.
- Services hold business rules and open transactions. Services never read the request object.
- Repositories hold SQL. Every repository function takes a tenant context and filters by it.

Tenancy:

- Staff requests build a context of brandId, branchIds, userId, role from the session.
- Customer requests build a context of brandId, branchId, tableId, deviceSessionId from the device session.
- Brand and branch ids are never trusted from request bodies or URLs for staff or customers. Admin routes that take a branch id must check it against context.branchIds.

Time: store UTC, show times in the branch timezone (Asia/Karachi for Pulse).

Example flow, customer places an order: web posts to /api/c/orders, the API validates and prices on the server, inserts a pending order, commits, then publishes order.created to the branch channel so floor screens update.

Example flow, staff accepts: web posts to /api/s/orders/:id/accept, the service runs one transaction (lock order, open or find the table session, create tickets), commits, then publishes events to the branch channel and to the customer's device channel.

## 4. Repository layout

```
coffee-platform/
  package.json                 (npm workspaces)
  IMPLEMENTATION_STATUS.md
  docker-compose.yml           (local postgres)
  Dockerfile
  apps/
    api/
      src/
        main.ts  app.ts  config.ts
        db/            pool.ts  tx.ts  migrations/
        middleware/    auth-staff.ts  auth-device.ts  tenant.ts
                       rate-limit.ts  error.ts  request-id.ts  csrf.ts
        modules/
          auth/  menu/  tables/  device-sessions/  orders/
          tickets/  billing/  staff/  settings/  reports/
          audit/  realtime/
          (each module: routes.ts  service.ts  repo.ts  tests/)
        jobs/          expire-orders.ts  cleanup.ts
      scripts/         seed-pulse.ts  create-owner.ts
    web/
      src/
        main.tsx  routes.tsx
        lib/           api.ts  sse.ts  money.ts  device-id.ts
        features/
          customer/    entry  menu  item-sheet  cart  orders  bill
          staff/       login  floor  station  table-bill  availability
          admin/       today  menu  item-editor  option-groups
                       tables  staff  settings  audit
        components/    shared UI kit
  packages/
    shared/            zod schemas, types, constants, permissions.ts
```

## 5. Conventions

- IDs: UUID v4 from gen\_random\_uuid(). The public QR token is a separate random string.
- Money: BIGINT minor units. A formatMoney(minor, currency) helper in packages/shared is the only place that formats prices (Rs. 1,360).
- Timestamps: timestamptz in UTC, columns created\_at and updated\_at.
- Naming: snake\_case in the database, camelCase in JSON, plural table names.
- No hard deletes of menu rows. Use the active flag. Rows referenced by orders are never removed.
- API envelope: success returns { data }, failure returns { error: { code, message, fields? } } with the correct HTTP status. Error codes are stable strings (section 8).
- Pagination: cursor based (limit and cursor query params) for lists that grow, such as order history.
- Validation: every route has a strict zod schema from packages/shared. Unknown fields are rejected.
- Idempotency: POST /api/c/orders requires an Idempotency-Key header (a UUID made on the device). The same key returns the original order.
- Logging: request id on every line. Never log tokens, cookies or passwords.
- Strings: all user-facing text sits in one translations file per area. English only in R1, but layouts must survive long text and later right-to-left languages.
- Accessibility: tap targets at least 44px, AA contrast, no hover-only actions.

## 6. Database

### 6.1 Rules

- PostgreSQL. Use text columns with CHECK constraints instead of PostgreSQL enums, so values are easy to migrate.
- Every top-level tenant table has brand\_id. Link and child tables (user\_branches, item\_option\_groups, order\_item\_options, branch\_settings, branch\_item\_availability, branch\_option\_availability, branch\_order\_counters, branch\_tax\_rules) inherit the tenant through their parent, so repositories must join through the parent to filter by brand. Tables that belong to a branch also have branch\_id. All foreign keys are RESTRICT.
- Create the schema in seven migrations (007 is in section 16.2): 001 tenancy, 002 staff, 003 tables and devices, 004 menu, 005 orders and billing, 006 audit and indexes.
- All DDL below must exist exactly, including the partial unique indexes. They enforce the business rules even if application code has a bug.

### 6.2 Tenancy (migration 001)

```sql
create table brands (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  currency char(3) not null default 'PKR',
  logo_url text,
  primary_color text not null default '#1f2937',
  show_powered_by boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table branches (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  name text not null,
  slug text not null,
  timezone text not null default 'Asia/Karachi',
  tax_rate_bps int not null default 0 check (tax_rate_bps between 0 and 10000),
  tax_inclusive boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, slug)
);

create table branch_settings (
  branch_id uuid primary key references branches(id),
  pending_order_ttl_min int not null default 10 check (pending_order_ttl_min between 1 and 60),
  max_order_total_minor bigint not null default 1000000 check (max_order_total_minor > 0),
  device_idle_expiry_min int not null default 60 check (device_idle_expiry_min between 10 and 240),
  device_hard_expiry_min int not null default 240 check (device_hard_expiry_min between 60 and 720),
  session_creates_per_ip_hour int not null default 120,
  updated_at timestamptz not null default now()
);
```

### 6.3 Staff (migration 002)

```sql
create table users (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  email text not null,
  name text not null,
  password_hash text not null,
  role text not null check (role in ('owner','manager','floor','bar','kitchen')),
  active boolean not null default true,
  failed_logins int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index users_email_uq on users (lower(email));

create table user_branches (
  user_id uuid not null references users(id),
  branch_id uuid not null references branches(id),
  primary key (user_id, branch_id)
);

create table staff_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip_hash text,
  user_agent text
);
create index staff_sessions_user_idx on staff_sessions (user_id);
```

### 6.4 Tables and customer devices (migration 003)

```sql
create table dining_tables (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  branch_id uuid not null references branches(id),
  label text not null,
  qr_token text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, label)
);

create table device_sessions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  branch_id uuid not null references branches(id),
  table_id uuid not null references dining_tables(id),
  token_hash text not null unique,
  client_device_id text not null,
  label text not null,
  ip_hash text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  idle_expires_at timestamptz not null,
  hard_expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_reason text
);
create index device_sessions_table_idx on device_sessions (table_id, revoked_at);
create index device_sessions_client_idx on device_sessions (branch_id, client_device_id);

create table blocked_devices (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  branch_id uuid not null references branches(id),
  client_device_id text not null,
  reason text,
  blocked_by uuid references users(id),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (branch_id, client_device_id)
);
```

Notes: label on device\_sessions is a short device description made from the user agent, for example iPhone Safari, shown to staff on pending orders. client\_device\_id is a random id the browser stores in localStorage, so blocking survives a rescan (it does not survive cleared storage, which is accepted in R1).

### 6.5 Menu (migration 004)

```sql
create table categories (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  name text not null,
  station text not null check (station in ('bar','kitchen')),
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  category_id uuid not null references categories(id),
  name text not null,
  description text,
  image_url text,
  sort_order int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index items_category_idx on items (category_id, sort_order);

create table item_sizes (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  item_id uuid not null references items(id),
  name text not null,
  price_minor bigint not null check (price_minor >= 0),
  sort_order int not null default 0,
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index item_sizes_one_default on item_sizes (item_id) where is_default and active;
create index item_sizes_item_idx on item_sizes (item_id, sort_order);

create table option_groups (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  name text not null,
  min_select int not null default 0,
  max_select int not null default 1,
  sort_order int not null default 0,
  active boolean not null default true,
  check (min_select >= 0 and max_select >= 1 and min_select <= max_select)
);

create table options (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  group_id uuid not null references option_groups(id),
  name text not null,
  price_delta_minor bigint not null default 0 check (price_delta_minor >= 0),
  sort_order int not null default 0,
  active boolean not null default true
);
create index options_group_idx on options (group_id, sort_order);

create table item_option_groups (
  item_id uuid not null references items(id),
  group_id uuid not null references option_groups(id),
  sort_order int not null default 0,
  primary key (item_id, group_id)
);

create table branch_item_availability (
  branch_id uuid not null references branches(id),
  item_id uuid not null references items(id),
  available boolean not null default true,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  primary key (branch_id, item_id)
);

create table branch_option_availability (
  branch_id uuid not null references branches(id),
  option_id uuid not null references options(id),
  available boolean not null default true,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  primary key (branch_id, option_id)
);

create table price_history (
  id bigserial primary key,
  brand_id uuid not null references brands(id),
  item_size_id uuid not null references item_sizes(id),
  old_price_minor bigint not null,
  new_price_minor bigint not null,
  changed_by uuid not null references users(id),
  changed_at timestamptz not null default now()
);
```

No row in branch\_item\_availability or branch\_option\_availability means available.

### 6.6 Orders and billing (migration 005)

```sql
create table table_sessions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  branch_id uuid not null references branches(id),
  table_id uuid not null references dining_tables(id),
  status text not null default 'open' check (status in ('open','closed')),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references users(id),
  total_minor bigint
);
create unique index table_sessions_one_open on table_sessions (table_id) where status = 'open';

create table orders (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  branch_id uuid not null references branches(id),
  table_id uuid not null references dining_tables(id),
  table_session_id uuid references table_sessions(id),
  device_session_id uuid not null references device_sessions(id),
  status text not null default 'pending'
    check (status in ('pending','accepted','rejected','cancelled','expired','completed')),
  payment_pref text not null check (payment_pref in ('table','counter')),
  note text,
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor >= 0),
  currency char(3) not null,
  idempotency_key text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references users(id),
  rejected_at timestamptz,
  rejected_by uuid references users(id),
  reject_reason text,
  completed_at timestamptz,
  unique (device_session_id, idempotency_key)
);
create unique index orders_one_pending_per_device on orders (device_session_id) where status = 'pending';
create index orders_branch_status_idx on orders (branch_id, status, created_at desc);
create index orders_table_session_idx on orders (table_session_id);
create index orders_expiry_idx on orders (expires_at) where status = 'pending';

create table order_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  order_id uuid not null references orders(id),
  item_id uuid not null references items(id),
  size_id uuid not null references item_sizes(id),
  item_name text not null,
  size_name text not null,
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  quantity int not null check (quantity between 1 and 20),
  line_total_minor bigint not null check (line_total_minor >= 0),
  station text not null check (station in ('bar','kitchen')),
  note text,
  voided_at timestamptz,
  voided_by uuid references users(id),
  void_reason text
);
create index order_items_order_idx on order_items (order_id);

create table order_item_options (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references order_items(id),
  option_id uuid not null references options(id),
  option_name text not null,
  price_delta_minor bigint not null check (price_delta_minor >= 0)
);
create index order_item_options_line_idx on order_item_options (order_item_id);

create table order_tickets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  branch_id uuid not null references branches(id),
  order_id uuid not null references orders(id),
  station text not null check (station in ('bar','kitchen')),
  status text not null default 'new'
    check (status in ('new','preparing','ready','served','cancelled')),
  created_at timestamptz not null default now(),
  preparing_at timestamptz,
  ready_at timestamptz,
  served_at timestamptz,
  unique (order_id, station)
);
create index order_tickets_active_idx on order_tickets (branch_id, station, status)
  where status in ('new','preparing','ready');

create table payments (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands(id),
  branch_id uuid not null references branches(id),
  table_session_id uuid not null references table_sessions(id),
  method text not null check (method in ('cash','card','wallet','other')),
  amount_minor bigint not null check (amount_minor >= 0),
  recorded_by uuid not null references users(id),
  created_at timestamptz not null default now()
);
```

### 6.7 Audit (migration 006)

```sql
create table audit_log (
  id bigserial primary key,
  brand_id uuid not null references brands(id),
  branch_id uuid references branches(id),
  actor_type text not null check (actor_type in ('staff','device','system')),
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_branch_time_idx on audit_log (branch_id, created_at desc);
create index audit_entity_idx on audit_log (entity_type, entity_id);
```

Actions to log in R1: order.created, order.accepted, order.rejected, order.cancelled, order.expired, order\_item.voided, table\_session.closed, payment.recorded, price.changed, item.availability\_changed, device.blocked, table.qr\_rotated, user.created, user.deactivated, user.password\_reset, login.failed, login.succeeded.

### 6.8 Data invariants (write tests for each)

1. A table has at most one open table session (partial unique index).
2. A device has at most one pending order (partial unique index).
3. An accepted or completed order always has table\_session\_id. Pending, rejected, cancelled and expired orders never do.
4. Tickets exist only for accepted orders, one per station that has at least one non-voided line.
5. Every selected option belongs to an option group attached to that item.
6. Order totals are recomputed from non-voided lines whenever a line is voided.
7. Money is never negative. Quantities are 1 to 20 per line.
8. A table session closes only when its table has no pending orders.
9. Each item has exactly one default active size.

### 6.9 Pulse seed rules (scripts/seed-pulse.ts)

- Create one brand (Pulse Coffee), one branch, 10 tables (T1 to T10) each with a random qr\_token, one owner account (email and password from environment variables), and default branch\_settings.
- Convert every price to minor units (Rs. 520 becomes 52000).
- Categories and stations: Hot Drinks, Iced and Specials, Filter Coffee, Beverages go to bar. Croissants, Desserts, Burgers and Magnetics, Sandwiches, Salads go to kitchen.
- Drinks get one size named Regular at the current menu price, marked default. Large is added later in the admin once Pulse supplies prices. Food items get one size named Standard.
- Flavoured Latte appears in two menu pages with the same price. Import it once under Hot Drinks.
- Use corrected spelling (Piccolo, Sandwich) after Pulse confirms.
- Wedges is imported as a kitchen item in Burgers and Magnetics.
- Option groups:
  - Milk: optional, max 1. Lactose Free +100, Skimmed +100, Almond +500, Hazelnut +500, Oat +500 (rupees). Attach to drinks that contain milk. The owner adjusts attachments in the admin.
  - Drink add-ons: optional, max 6. Espresso Shot +290, Extra Ice Cream +115, Extra Matcha +400, Honey +60, Cheese Foam +200, Whipped Cream +200 (rupees). Attach to drinks.
  - Flavour: required, exactly 1. Caramel, Hazelnut, Vanilla, no price change. Attach to Flavoured Latte.
  - Bread: required, exactly 1. Sourdough, Brioche, no price change. Attach to Chicken Caesar sandwich.
- The script must be safe to run twice: it updates by slug and name instead of duplicating.

### 6.10 Later-release tables (do not create in R1)

discounts and discount\_branches (R2), scheduled\_price\_changes (R2), branch\_size\_prices (R3), brands-level custom roles and permissions (R3), stock\_items, stock\_movements and recipes (R3), nfc\_tags (R4), payment\_intents (R4), customer\_feedback (R4).

## 7. Core business logic

### 7.1 Customer entry and device sessions

- QR URL: https://{brand-domain}/t/{qr\_token}. The web entry screen reads the token, creates or reads a client\_device\_id in localStorage, then calls POST /api/c/session.
- Server steps: find the table by qr\_token where the table, branch and brand are all active. Unknown or inactive tokens return the same 404 table\_not\_found. Check blocked\_devices for this branch and client\_device\_id, return 403 device\_blocked if found. Apply the per-IP session rate limit.
- If the request already carries a valid device cookie for the same table, reuse that session and refresh its expiry. Otherwise create a new device\_session: token is 32 random bytes encoded base64url, stored only as a sha256 hash. idle\_expires\_at is now plus device\_idle\_expiry\_min. hard\_expires\_at is now plus device\_hard\_expiry\_min.
- Set the cookie ds (httpOnly, Secure, SameSite=Lax, path /api/c). Return brand (name, logoUrl, primaryColor, showPoweredBy), branch name, table label and currency.
- Every /api/c call except session loads the session from the cookie. Reject revoked or expired sessions with 401 session\_expired. On success, slide idle\_expires\_at to the smaller of now plus idle minutes and hard\_expires\_at. Write this at most once per minute per session to limit database writes.
- When the web app gets session\_expired it shows a Scan the QR again screen and keeps the cart in localStorage under the table's qr\_token, so the cart returns after a rescan of the same table.
- Scanning a different table's QR creates a new session for that table and discards the old cart.
- Closing a table revokes every device session of that table created before the close (section 7.5).

### 7.2 Placing an order (POST /api/c/orders)

Run these steps in order. The first failure returns its error code.

1. Device session valid, table active, branch active, brand active.
2. Device not in blocked\_devices.
3. Idempotency: if an order exists for this device session and key, return it with 200 and stop.
4. Body validation: 1 to 30 lines, quantity 1 to 20, line note up to 200 characters, order note up to 300 characters, payment\_pref is table or counter.
5. Pending limit: if this device already has a pending order, return 429 pending\_limit (the unique index also guards this).
6. Load items by id for this brand where the item and its category are active. Load sizes that belong to those items and are active. Load options that belong to option groups attached to the item and are active. Anything unknown returns 422 item\_invalid, size\_invalid or option\_invalid.
7. Availability: any item with branch\_item\_availability.available false returns 409 item\_unavailable with the item ids. Any option marked unavailable returns 409 option\_unavailable with the option ids.
8. Option rules per line: for each attached group, the count of chosen options must be between min\_select and max\_select, with no duplicates. A violation returns 422 option\_rules\_violated with the group id.
9. Price on the server: unit price is size price plus the sum of chosen option deltas. Line total is unit price times quantity. Subtotal is the sum of lines. Discount is 0 in R1. If the branch is tax inclusive, tax\_minor is round(total times rate\_bps divided by (10000 plus rate\_bps)) and total equals subtotal. If tax exclusive, tax\_minor is round(subtotal times rate\_bps divided by 10000) and total is subtotal plus tax.
10. If total is above max\_order\_total\_minor, return 422 order\_cap\_exceeded. The screen tells the customer to ask staff to place larger orders.
11. In one transaction insert the order (status pending, expires\_at is now plus pending\_order\_ttl\_min, table\_session\_id null), the order\_items (copy item name, size name, unit price and the category's station) and the order\_item\_options (copy option name and delta).
12. After commit write an audit row and publish order.created to the branch channel. Return the order.

### 7.3 Approval

- Staff with role floor, manager or owner accept or reject. Bar and kitchen cannot.
- Accept runs in one transaction:
  1. Select the order FOR UPDATE and check it belongs to the staff member's branch.
  2. It must be pending and not past expires\_at, otherwise 409 order\_not\_pending or 409 order\_expired.
  3. Find the open table\_session for the order's table. If none exists, insert one. Use INSERT with ON CONFLICT DO NOTHING on the partial unique index, then select again, so two simultaneous accepts cannot create two sessions.
  4. Set the order to accepted with table\_session\_id, accepted\_at and accepted\_by.
  5. Insert one ticket (status new) for each distinct station among non-voided lines.
  6. Write audit. Commit. Publish order.updated (branch and device channels), ticket.updated for each ticket, table.updated.
- Reject needs a reason chosen from: Table is empty, Item unavailable, Duplicate order, Other. Free text is optional. The customer screen shows the reason.
- The customer can cancel only while the order is pending.
- A job runs every 30 seconds and moves pending orders past expires\_at to expired, then publishes order.updated.

### 7.4 Order and ticket state machines

Order: pending to accepted, pending to rejected, pending to cancelled (customer), pending to expired (job), accepted to completed (when every ticket is served or cancelled). Nothing else is allowed. Any other transition returns 409 invalid\_transition.

Ticket: new to preparing to ready to served. A ticket may also go from new directly to ready. Bar and kitchen staff can set preparing and ready for their own station. Floor can set served. Manager and owner can set any forward step. No backward steps in R1. A ticket becomes cancelled only when all of its lines are voided.

### 7.5 Table session, bill, void and closing

- The table session opens when the first order for that table is accepted. A table is occupied only while it has an open session. Scanning alone never marks a table occupied.
- Bill visibility rule: a device may call GET /api/c/bill only if it has at least one accepted or completed order in the table's open session. Otherwise return 403 bill\_not\_available. This stops someone at home who scanned a photo from reading what a real table ordered.
- Void line: floor, manager or owner may void a line on an accepted order in an open session. A reason is required. Set voided\_at, voided\_by and void\_reason, recompute the order totals, cancel any ticket whose lines are all voided, write audit, publish updates.
- Close table (POST /api/s/table-sessions/:id/close) runs in one transaction:
  1. Lock the table\_session FOR UPDATE. It must be open.
  2. If the table has any pending order, return 409 pending\_orders\_exist. Staff must accept or reject it first.
  3. Total is the sum of total\_minor over accepted and completed orders in the session.
  4. The request must carry a payment method and amount\_minor equal to the total. Insert the payment.
  5. Mark any ticket that is not served or cancelled as served. Mark accepted orders completed.
  6. Set the session closed with closed\_at, closed\_by and total\_minor.
  7. Revoke every device\_session for that table with created\_at before now: set revoked\_at and revoked\_reason table\_closed.
  8. Write audit. Commit. Publish table.updated and a session.revoked event to the affected device channels.

### 7.6 Sold-out switches

- Floor, bar, kitchen, manager and owner can toggle item or option availability for their branch. It applies immediately and publishes availability.changed.
- The customer menu always includes unavailable items with available false so they show a Sold out badge instead of vanishing.
- If an order contains an item that became unavailable, the order fails with item\_unavailable and the screen highlights those lines.

### 7.7 Abuse rules and R1 values

| Rule | R1 value | Where enforced |
| --- | --- | --- |
| Every order needs staff approval | always | order status flow |
| One pending order per device | 1 | unique index plus service check |
| Pending order lifetime | 10 minutes | branch\_settings, expiry job |
| Maximum order total | Rs. 10,000 (1000000 minor) | branch\_settings, order step 10 |
| Device session idle expiry | 60 minutes sliding | branch\_settings |
| Device session hard expiry | 240 minutes | branch\_settings |
| Session creates per IP per hour | 120 (generous, shop Wi-Fi shares one IP) | rate limiter |
| Requests per device session | 60 per minute | rate limiter |
| Orders created per device session | 5 per hour | rate limiter |
| New device badge | shown when the table has an open session and this device has no accepted order in it | floor screen |
| Stale session kill | all sessions of a table die when it closes | close table transaction |
| Block device | staff action, by client\_device\_id, default 24 hours | blocked\_devices |
| Bill visibility | only devices with an accepted order in the open session | bill endpoint |

Never rate limit staff endpoints by IP alone, because every tablet in the shop shares one IP. Limit staff login attempts per account and per IP instead (section 11).

### 7.8 Background jobs (inside the API process in R1)

- Every 30 seconds: expire pending orders.
- Every 10 minutes: mark device sessions past hard\_expires\_at as revoked with reason expired.
- Daily: set ip\_hash to null on device\_sessions and staff\_sessions older than 30 days. Delete staff\_sessions expired more than 30 days ago.
- If the API ever runs on more than one instance, move jobs behind a database advisory lock so only one instance runs them.

## 8. API reference

All paths are under /api. Customer routes need the ds cookie unless noted. Staff routes need the ss cookie. All write routes need the header X-Requested-By: web (section 11). Bodies are strict zod schemas in packages/shared.

### 8.1 Customer API (/api/c)

| Method and path | Purpose | Request | Response (data) |
| --- | --- | --- | --- |
| POST /session | Start or refresh a device session. No cookie needed. | qrToken, clientDeviceId | brand, branch name, table label, currency |
| GET /menu | Full menu for the branch. Supports ETag. | none | categories with items, each with sizes (id, name, priceMinor, isDefault), optionGroups (id, name, minSelect, maxSelect, options with id, name, priceDeltaMinor, available) and available flag |
| POST /orders | Place an order. Needs Idempotency-Key header. | items (itemId, sizeId, quantity, optionIds, note), note, paymentPref | order |
| GET /orders | This device's orders from the last 24 hours | none | orders |
| GET /orders/:id | One order of this device with line items and ticket statuses | none | order |
| POST /orders/:id/cancel | Cancel while pending | none | order |
| GET /bill | Running bill of the table's open session | none | orders, totalMinor. 403 bill\_not\_available if rule 7.5 fails |
| GET /events | SSE stream for this device | none | event stream |

Order shape: id, status, paymentPref, subtotalMinor, discountMinor, taxMinor, totalMinor, note, createdAt, expiresAt, rejectReason, items (itemName, sizeName, quantity, unitPriceMinor, lineTotalMinor, voided, options (name, priceDeltaMinor), note), tickets (station, status).

### 8.2 Staff API (/api/s)

| Method and path | Roles | Purpose |
| --- | --- | --- |
| POST /auth/login | none | email and password, sets ss cookie |
| POST /auth/logout | any staff | revoke the current session |
| GET /auth/me | any staff | user, role, branches, brand |
| GET /floor | floor, manager, owner | tables with state (empty, occupied, running total, minutes open, ready count), pending orders, ready tickets |
| GET /orders?status=pending | floor, manager, owner | pending orders with device label, new-device flag, minutes waiting |
| POST /orders/:id/accept | floor, manager, owner | accept (section 7.3) |
| POST /orders/:id/reject | floor, manager, owner | body: reason, note |
| GET /tickets?station=bar | bar, kitchen, floor, manager, owner | active tickets for a station. Bar and kitchen default to their own station |
| POST /tickets/:id/status | per section 7.4 | body: to (preparing, ready, served) |
| GET /tables/:id/bill | floor, manager, owner | open session with orders grouped by order and device label |
| POST /order-items/:id/void | floor, manager, owner | body: reason |
| POST /table-sessions/:id/close | floor, manager, owner | body: method, amountMinor |
| POST /items/:id/availability | floor, bar, kitchen, manager, owner | body: available |
| POST /options/:id/availability | floor, bar, kitchen, manager, owner | body: available |
| GET /availability | same | items and options with current availability, searchable |
| POST /devices/block | floor, manager, owner | body: deviceSessionId, reason, hours |
| GET /events | any staff | SSE stream for the branch |

### 8.3 Admin API (/api/a), owner and manager unless noted

| Method and path | Purpose |
| --- | --- |
| GET, POST /categories | list, create (name, station) |
| PATCH /categories/:id | rename, change station, set active |
| POST /categories/reorder | body: ordered ids |
| GET /items | all items with sizes and attached option groups |
| POST /items | create item with at least one size |
| GET, PATCH /items/:id | read, update name, description, category, active, option group ids |
| POST /items/:id/sizes | add a size |
| PATCH /sizes/:id | rename, change price (writes price\_history and audit), set default or active |
| GET, POST /option-groups | list, create (name, minSelect, maxSelect) |
| PATCH /option-groups/:id | update |
| POST /option-groups/:id/options | add option |
| PATCH /options/:id | rename, change delta, set active |
| GET, POST /tables | list, create (label) |
| PATCH /tables/:id | rename, set active |
| POST /tables/:id/rotate-qr | new qr\_token, old one stops working at once |
| GET /tables/:id/qr.png | QR image for the table link |
| GET, POST /users | list staff, create (email, name, role, temporary password) |
| PATCH /users/:id | change role, set active |
| POST /users/:id/reset-password | owner only |
| POST /users/:id/revoke-sessions | owner only |
| GET, PATCH /branch-settings | read and update section 6.2 settings and tax fields |
| GET /reports/today | revenueMinor, ordersCount, averageOrderMinor, topItems (name, quantity, revenueMinor), revenue by payment method, in branch timezone |
| GET /audit | owner only, cursor paginated |

Rules: only owner can create or change a user with role owner or manager. A manager cannot change settings that affect security (session expiry, order cap), only the owner can.

### 8.4 Error codes

| Code | HTTP | Meaning |
| --- | --- | --- |
| validation\_failed | 400 | body or query failed the schema, fields lists the problems |
| unauthorized | 401 | no valid staff session |
| session\_expired | 401 | device session expired or revoked |
| forbidden | 403 | role not allowed |
| device\_blocked | 403 | device blocked by staff |
| bill\_not\_available | 403 | device has no accepted order in the open session |
| table\_not\_found | 404 | unknown or inactive QR token |
| not\_found | 404 | entity missing or outside the tenant |
| item\_unavailable | 409 | one or more items sold out |
| option\_unavailable | 409 | one or more options sold out |
| order\_not\_pending | 409 | order already handled |
| order\_expired | 409 | pending order timed out |
| pending\_orders\_exist | 409 | cannot close the table with pending orders |
| invalid\_transition | 409 | state change not allowed |
| item\_invalid, size\_invalid, option\_invalid | 422 | ids do not belong together |
| option\_rules\_violated | 422 | min or max selections broken, includes group id |
| order\_cap\_exceeded | 422 | total above the branch limit |
| pending\_limit | 429 | device already has a pending order |
| rate\_limited | 429 | too many requests, includes retry seconds |
| internal\_error | 500 | unexpected, message is generic |

## 9. Realtime

- Transport: Server-Sent Events. Each message has event (name), id (increasing number) and data (small JSON with ids only). Send a comment line every 25 seconds as a heartbeat.
- Channels: branch:{branchId} for staff, device:{deviceSessionId} for customers. A staff connection joins the channels of its branches. A customer connection joins only its own device channel.
- Events: order.created (orderId), order.updated (orderId, status), ticket.updated (ticketId, orderId, station, status), table.updated (tableId), availability.changed (itemId or optionId), menu.changed, session.revoked (customers only).
- Clients do not patch state from events. They invalidate the matching TanStack Query keys and refetch. This keeps the logic simple and always correct.
- Publish only after the database transaction commits.
- Reconnect: EventSource reconnects by itself. On every reopen, refetch the visible lists. If the connection fails 3 times in a row, switch to polling the main list every 10 seconds and show a Connection unstable banner.
- Proxy settings: disable response buffering (header X-Accel-Buffering: no), set idle timeouts above 60 seconds, and keep at least one API instance always running.
- One instance in R1 means the hub is in memory. When scaling to several instances, publish through Postgres LISTEN and NOTIFY or Redis pub/sub.

## 10. Screens (R1)

Every screen needs four states built, not just the happy path: loading (skeleton, not a spinner on a blank page), empty, error with a Retry button, and offline (a banner, with actions disabled that need the network). Routes below are web routes. Data comes from the API in section 8.

### 10.1 Customer app (mobile first, phone portrait)

General rules: the brand color and logo from /session theme the app. Prices show as Rs. 1,360 through formatMoney. A sticky bottom bar shows the cart total and a View cart button. The footer shows Powered by {platform name} when show\_powered\_by is true. The cart lives in a Zustand store persisted to localStorage under the table's qr\_token.

**C1. Entry, route /t/:qrToken**

- Purpose: create the device session, then go to /menu.
- Does: read or create clientDeviceId, call POST /session, store brand theme, redirect to /menu. No UI besides the logo and a short Opening your table message.
- Errors: table\_not\_found shows This table code is not active, please ask staff. device\_blocked shows Ordering is not available on this device, please ask staff. rate\_limited shows Please wait a moment and try again, with a Retry button.

**C2. Menu, route /menu**

- Data: GET /menu (cache with ETag, refetch on menu.changed and availability.changed).
- Layout: header with brand name and table label (Table T4), search field, horizontally scrolling category chips that jump to sections, then items in sections.
- Item row: name, short description (2 lines max), from-price (lowest active size price, shown as From Rs. 520 when several sizes), Sold out badge when unavailable, plus button.
- Search filters by item name across categories. No results shows a friendly empty state.
- Tapping an item opens C3. Sold out items open C3 in read-only mode with the add button disabled.

**C3. Item sheet (bottom sheet over /menu)**

- Shows name, description, size selector (radio, default preselected, price per size), each option group (radio when max is 1, checkboxes when max is more than 1; required groups are marked Required; options show +Rs. price), a note field (200 characters), quantity stepper (1 to 20), and a button Add to cart, Rs. total.
- The total updates live: size price plus option deltas, times quantity.
- Validation: block the add button until every required group meets its min and no group exceeds its max. Show the rule under the group title (Choose 1, Choose up to 3).
- Unavailable options appear greyed with Sold out and cannot be picked.

**C4. Cart, route /cart**

- Lists lines: name, size, chosen options, note, quantity stepper, line total, remove. Edit line reopens C3 prefilled.
- Order note field (300 characters).
- Payment choice (required): Pay at table, Pay at counter.
- Total at the bottom. Button Send order to staff.
- On submit: generate an Idempotency-Key once per attempt (keep it if the request is retried), call POST /orders. Disable the button while sending.
- Errors: item\_unavailable highlights the affected lines and offers Remove sold out items. option\_unavailable works the same. order\_cap\_exceeded shows Orders this large need staff, please ask at the counter. pending\_limit shows You already have an order waiting for confirmation. session\_expired goes to the scan-again screen (C7).
- Success clears the cart and goes to C5 for the new order.

**C5. Order status, route /orders and /orders/:id**

- /orders lists this device's orders, newest first. Tapping opens the detail.
- Pending: Waiting for staff to confirm, with a countdown to expires\_at and a Cancel order button. When it expires: This order was not confirmed, please try again or ask staff, with a Reorder button that refills the cart.
- Rejected: shows the reason and a Reorder button.
- Accepted: shows a progress strip per station (Drinks, Food): Received, Preparing, Ready, Served, from tickets.
- Completed: shows Served with the total.
- Updates arrive by SSE (device channel). A Pull to refresh fallback is always available.

**C6. Table bill, route /bill**

- Visible only after one of this device's orders was accepted (otherwise the link is hidden and the API returns 403).
- Shows all orders of the table session grouped by order, voided lines struck through, and the running total. Text at the bottom explains how to pay according to the choice (Staff will bring the card machine, or Please pay at the counter).
- No online payment in R1.

**C7. System screens**

- Scan again: session expired or table closed. Message: This table session ended, please scan the QR code on your table again. Keeps the cart.
- Offline banner and Retry.
- Generic error page with a request id the customer can read to staff.

### 10.2 Staff app (tablet, landscape, large touch targets)

General rules: a top bar shows the branch name, role, connection state (green dot connected, amber reconnecting), a Sound on or Sound off toggle, and Log out. Sound needs one user tap to unlock in the browser, so show a Tap to enable sound banner until it is tapped. Use the Screen Wake Lock API to keep the tablet awake and re-request it when the page becomes visible. Make the app installable (web manifest) so it opens full screen from the home screen. Buttons are at least 56px high.

**S1. Login, route /staff/login**

- Email and password. On success route by role: floor to /staff/floor, bar to /staff/bar, kitchen to /staff/kitchen, manager and owner to /staff/floor.
- Errors: wrong credentials (generic message), account locked (show minutes left), too many attempts.

**S2. Floor, route /staff/floor (floor, manager, owner)**

- Three zones on one screen.
- Zone A, Pending approvals (top or left, always visible): one card per pending order, oldest first. Each card shows table label, minutes waiting, items summary (3 lines then and N more), total, payment preference, device label, and a New device badge when applicable. Buttons: Accept (green, one tap), Reject (opens a sheet with the four reason chips). Overflow menu: View full order, Block this device. A new pending order plays a sound and flashes the card for 3 seconds.
- Zone B, Tables grid: one tile per table. States: Empty (grey), Occupied (shows running total and minutes open), Has ready items (accent border). Tapping an occupied table opens S4.
- Zone C, Ready to serve: list of tickets in ready status with table label and station. Button Mark served.
- Data: GET /floor, refreshed by events.

**S3. Station screens, routes /staff/bar and /staff/kitchen (bar or kitchen role, also floor, manager, owner)**

- Three columns: New, Preparing, Ready (Ready is short, as floor serves them).
- Ticket card: table label, order age (turns amber after 5 minutes and red after 10), lines for this station only with quantity, name, size, options in bold, and the line note highlighted.
- Buttons: Start (new to preparing), Ready (preparing to ready). One tap, no confirmation dialog.
- A Sold out button opens S5 as a drawer.
- New tickets play a sound.

**S4. Table bill, route /staff/tables/:id (floor, manager, owner)**

- Shows the open session: orders grouped with device label and time, lines with option details, voided lines struck through, total.
- Per line: Void button (opens a reason field, confirm). Totals recompute immediately.
- Footer: Mark paid. Choose method (Cash, Card, Wallet, Other), amount is prefilled with the total and cannot differ in R1, button Close table. If pending orders exist for the table, the button is disabled with a message Accept or reject pending orders first and a link to them.
- After closing, return to the floor with a confirmation toast.

**S5. Availability, route /staff/availability (also a drawer)**

- Searchable list of items and options with a switch each. Switching off shows Sold out immediately on customer menus. Group by category. Show who changed it last.

**S6. Block device (dialog from a pending order card)**

- Shows the device label and when it first appeared. Reason (optional text), duration (1 hour, 24 hours, 7 days). Confirm writes blocked\_devices and revokes that client's sessions at the branch.

### 10.3 Admin app (laptop or tablet, owner and manager)

General rules: a left navigation with Today, Menu, Option groups, Tables, Staff, Settings, Audit (owner only). Any action that changes money (price edits) shows a confirm dialog with old value to new value. Forms validate on blur and on submit using the shared zod schemas.

**A1. Today, route /admin**

- Cards: revenue today, orders today, average order. A table of top 10 items by quantity with revenue. Revenue by payment method. All in the branch timezone. Data: GET /reports/today. Refreshes every 60 seconds.

**A2. Menu, route /admin/menu**

- Left: category list with drag to reorder, active toggle, add category (name, station). Right: items of the selected category as rows with name, active toggle, and size chips showing Regular Rs. 520, Large Rs. 620. Click a price chip to edit it inline, then confirm. Add item button. Search across all items.
- Inline price edit calls PATCH /sizes/:id, which writes price\_history and audit.

**A3. Item editor, route /admin/menu/items/:id**

- Fields: name, description, category, active, image URL (optional text field in R1).
- Sizes table: name, price, default (radio), active. Add size, deactivate size. Validation: at least one active size and exactly one default. Single-size items keep one size named Standard.
- Option groups: checklist of all groups with drag order. Attaching a group makes it appear on the item.
- Save is per section so a failed save does not lose other edits.

**A4. Option groups, route /admin/option-groups**

- List of groups. Editor: name, min select, max select, options table (name, price extra, active, order). Show which items use the group. Deactivating an option hides it everywhere.

**A5. Tables, route /admin/tables**

- List: label, active, QR link. Add table (label unique per branch). Buttons: Download QR (PNG with the table label and brand name under it, sized for a table stand), Print all (a printable page with one QR per table), Rotate QR (confirm dialog: the old printed code stops working), Deactivate.

**A6. Staff, route /admin/staff**

- List: name, email, role, active, last login. Add staff (email, name, role, temporary password shown once). Deactivate. Reset password (owner). Revoke sessions (owner) for a lost tablet.

**A7. Settings, route /admin/settings**

- Branch name, timezone, tax rate and inclusive switch, pending order lifetime, maximum order total, session expiry minutes, brand color, logo URL, show Powered by line (owner only). Owner-only fields are disabled for managers.

**A8. Audit, route /admin/audit (owner)**

- Reverse time list with action, actor, entity, details. Filter by action. Cursor pagination.

### 10.4 Screen to API map (for the build order)

| Screen | Endpoints |
| --- | --- |
| C1 | POST /c/session |
| C2, C3 | GET /c/menu |
| C4 | POST /c/orders |
| C5 | GET /c/orders, GET /c/orders/:id, POST /c/orders/:id/cancel, GET /c/events |
| C6 | GET /c/bill |
| S1 | POST /s/auth/login, GET /s/auth/me |
| S2 | GET /s/floor, POST /s/orders/:id/accept, POST /s/orders/:id/reject, POST /s/tickets/:id/status, GET /s/events |
| S3 | GET /s/tickets, POST /s/tickets/:id/status |
| S4 | GET /s/tables/:id/bill, POST /s/order-items/:id/void, POST /s/table-sessions/:id/close |
| S5 | GET /s/availability, POST /s/items/:id/availability, POST /s/options/:id/availability |
| S6 | POST /s/devices/block |
| A1 | GET /a/reports/today |
| A2, A3, A4 | categories, items, sizes, option-groups, options endpoints |
| A5 | tables endpoints |
| A6 | users endpoints |
| A7 | GET and PATCH /a/branch-settings |
| A8 | GET /a/audit |

## 11. Security

### 11.1 Authentication and sessions

- Staff passwords: at least 10 characters, hashed with argon2id at the OWASP minimum parameters (19 MiB memory, 2 iterations, 1 lane). Never store or log plaintext.
- Login: generic error message for wrong email or password. Lock the account for 15 minutes after 5 failed attempts (locked\_until). Also limit 20 login attempts per 15 minutes per IP. Keep this IP limit generous because all tablets in a shop share one IP.
- Staff session: 32 random bytes, stored as a sha256 hash. Cookie ss is httpOnly, Secure, SameSite=Lax. Lifetime 14 days sliding. A password reset or Revoke sessions kills every session of that user at once.
- Customer device session: section 7.1. Cookie ds is httpOnly, Secure, SameSite=Lax, path /api/c.
- Never put session tokens in URLs, local storage or logs. The QR token in a URL is a table locator, not a credential.

### 11.2 Authorization matrix

Permissions live in packages/shared/permissions.ts as a map from role to allowed actions. Every route declares the action it needs, and one middleware checks it. Do not write role checks inside services.

| Action | owner | manager | floor | bar | kitchen | customer device |
| --- | --- | --- | --- | --- | --- | --- |
| Place, cancel own pending order | no | no | no | no | no | yes |
| View own orders and bill (rule 7.5) | no | no | no | no | no | yes |
| Accept or reject orders | yes | yes | yes | no | no | no |
| Advance own station ticket (preparing, ready) | yes | yes | yes | yes (bar) | yes (kitchen) | no |
| Mark ticket served | yes | yes | yes | no | no | no |
| Void a line, close a table | yes | yes | yes | no | no | no |
| Toggle sold out | yes | yes | yes | yes | yes | no |
| Block a device | yes | yes | yes | no | no | no |
| Edit menu, sizes, prices, option groups | yes | yes | no | no | no | no |
| Manage tables and QR codes | yes | yes | no | no | no | no |
| Create or change staff (floor, bar, kitchen) | yes | yes | no | no | no | no |
| Create or change managers and owners | yes | no | no | no | no | no |
| Reset password, revoke sessions | yes | no | no | no | no | no |
| Security settings (expiry, order cap, powered-by line) | yes | no | no | no | no | no |
| Other branch settings | yes | yes | no | no | no | no |
| View Today report | yes | yes | no | no | no | no |
| View audit log | yes | no | no | no | no | no |

Default is deny. A missing permission entry means forbidden.

### 11.3 Tenant isolation

- Every repository function takes the tenant context and adds brand\_id (and branch\_id where relevant) to its WHERE clause. A function without a context argument must not compile.
- Staff and customer routes never accept brandId or branchId from the client. They come from the session.
- Return 404 not\_found, not 403, for rows outside the tenant, so ids cannot be probed.
- Required automated test: create two brands with data, then for every route try to read and write the other brand's ids. Every attempt must fail. This test runs in CI and must be extended whenever a route is added.
- R2 hardening: enable PostgreSQL row level security on tenant tables, setting the brand id per transaction, as a second wall behind the repository filters.

### 11.4 Request hardening

- helmet defaults plus a Content Security Policy: default-src self, img-src self data and https, connect-src self, frame-ancestors none. HSTS with a long max-age. Referrer-Policy no-referrer.
- No CORS. The web app is served from the same origin as the API.
- CSRF: cookies are SameSite=Lax. Every non-GET request must also send X-Requested-By: web and have an Origin or Referer matching the site. Reject otherwise with 403. GET routes never change state.
- Accept only application/json on write routes. Body limit 100 KB.
- Strict zod validation on every input. Reject unknown fields. Cap every string length.
- Parameterized queries only. Never build SQL with string concatenation.
- React escapes output. Never use dangerouslySetInnerHTML. Notes and names are plain text.
- URL fields (logo\_url, image\_url) must be https URLs, validated server side.
- Set trust proxy so the real client IP is read only from the edge proxy.
- Error responses never include stack traces, SQL or internals. Log the detail with the request id.

### 11.5 Abuse controls

The values are in section 7.7. Implementation notes:

- Rate limit customer routes by device session id first, and by IP as a second, generous layer. Many customers on a shop's Wi-Fi share one IP, so a strict IP limit would block real customers.
- Add a hook for Cloudflare Turnstile (or similar) on POST /c/session. Keep it off in R1 and switch it on if the session-create rate from one IP climbs.
- Alert (log at warn level, and later notify) when more than 20 pending orders are open at once, or when more than 30 sessions are created per minute for one branch.

### 11.6 Data protection and privacy

- R1 stores no customer personal data. No names, phones or emails for customers.
- IP addresses are stored only as an HMAC hash with a secret key (IP\_HASH\_SECRET) and the hash is nulled after 30 days.
- Audit log kept for 12 months. Pending and rejected order data kept as normal order history.
- Database: TLS connection, app user with no DDL rights (migrations run with a separate user), daily encrypted backups kept 14 days, restore tested once before the pilot.
- Secrets only in environment variables or the host secret manager. Never in git. Run a secret scan (gitleaks) in CI.

### 11.7 QR token security

- qr\_token is 16 random bytes encoded base62 or base64url (about 128 bits). Not sequential, not derived from the table label.
- Rotate on demand (Rotate QR). The old token stops working immediately.
- Unknown and inactive tokens return the same response, so tokens cannot be enumerated.
- Rate limit POST /c/session per IP.
- R4 NFC: tags carry a signed one-time URL (see section 13), not the permanent token.

### 11.8 Money and data integrity

- Server computes every price. The client sends only ids, quantities and option ids.
- Money is integer minor units. Order lines store snapshots of names and prices.
- Accept and close-table run in single transactions with row locks (SELECT FOR UPDATE), and rely on the unique indexes in section 6.
- Every money-affecting staff action writes an audit row: price changes, voids, accepts, rejects, payments, closes.
- Idempotency key on order creation stops double submits.

### 11.9 Infrastructure

- HTTPS only. The database is not reachable from the internet.
- Container runs as a non-root user from a minimal image. Pin the Node version.
- Commit the lockfile. Run npm audit in CI and enable Dependabot or Renovate.
- Separate staging and production databases. Never test against production data.

### 11.10 Threat model

| Threat | Mitigation |
| --- | --- |
| Photo of a QR used from home | Orders need staff approval, one pending per device, order cap, pending expiry, bill hidden from devices without an accepted order, sessions revoked when the table closes |
| Script floods orders or sessions | Per-device and per-IP rate limits, one pending per device, Turnstile hook, alerts |
| Someone joins a live table and adds to a real bill | Approval step shows device label and New device badge, every line records its device, void with reason |
| Staff tablet is lost | Revoke sessions, deactivate user, 14-day sliding expiry |
| Price tampering by a customer | Server-side pricing, ids only from the client |
| One shop reads another's data | Tenant-scoped repositories, 404 for foreign rows, cross-tenant tests, RLS in R2 |
| Stolen or guessed QR token | 128-bit random tokens, rotation, uniform 404 |
| Password guessing | argon2id, lockout, per-IP limit, generic errors |
| Cross-site request forgery | SameSite cookies, required header, Origin check |
| XSS through names or notes | React escaping, CSP, no HTML rendering of user text |
| SQL injection | Parameterized queries, strict validation |
| Data loss | Daily backups, restore test, audit log |

### 11.11 Pre-pilot security checklist

- [ ] Cross-tenant test passes for every route
- [ ] Authorization matrix test passes for every role and action
- [ ] Cookies are httpOnly, Secure, SameSite=Lax in production
- [ ] CSP and HSTS headers present
- [ ] Rate limits verified with a script
- [ ] Backups run and one restore tested
- [ ] No secrets in the repository (secret scan clean)
- [ ] Default owner password changed, seed credentials removed
- [ ] Logs contain no tokens or passwords

## 12. Testing, deployment and operations

### 12.1 Testing

Unit tests (Vitest): formatMoney, price calculation with options and tax, option rule validator (min, max, duplicates), order and ticket state machines, permissions map.

Integration tests (Supertest against a real test database, each starts from a clean schema):

1. Session creation: valid token, unknown token, blocked device, reuse of existing cookie.
2. Menu endpoint: inactive items hidden, sold-out items shown with available false.
3. Order placement: every error code in section 7.2, idempotent retry, price correctness with options, snapshots stored.
4. Pending limit: second order while one is pending returns pending\_limit.
5. Expiry job moves old pending orders to expired.
6. Accept: creates one table session, one ticket per station. Two parallel accepts for two orders on one table create exactly one session.
7. Accept of an expired or already handled order fails with the right code.
8. Reject shows reason to the customer.
9. Ticket transitions by role, including forbidden ones.
10. Void recomputes totals and cancels a ticket whose lines are all voided.
11. Close table: needs no pending orders, writes payment, revokes device sessions, makes the customer bill return 403.
12. Bill visibility: device without an accepted order gets 403 bill\_not\_available.
13. Price change writes price\_history and audit.
14. Tenant isolation and authorization matrix (section 11).
15. Rate limits return 429 with retry seconds.

End-to-end (Playwright, three flows only):

1. Customer scans, orders a latte with oat milk, floor accepts, bar marks ready, floor marks served, floor closes table with cash.
2. Customer orders, staff rejects with a reason, customer sees it and reorders. A second order is left to expire.
3. Photo test: a second browser opens the same QR link after the first table is occupied, tries to order, staff sees the New device badge and rejects it. Close the table and confirm the first device's next request returns session\_expired.

Load check before the pilot: 50 simulated phones browsing the menu, 20 orders per minute for 10 minutes, 20 staff SSE connections. Target p95 under 300 ms for menu and order calls, no dropped events.

### 12.2 Environments and configuration

Environments: local (docker compose), staging, production.

Environment variables: NODE\_ENV, PORT, DATABASE\_URL, PUBLIC\_BASE\_URL, LOG\_LEVEL, IP\_HASH\_SECRET, TRUST\_PROXY, SENTRY\_DSN (optional), and for the seed only OWNER\_EMAIL and OWNER\_PASSWORD. The app fails to start if a required variable is missing.

CI on every push: install, type check, lint, unit and integration tests, build, npm audit, secret scan. Deploy only from the main branch after CI passes.

Migrations run before the new version starts. Write each migration so the previous app version still works with it (add columns as nullable first). Keep a rollback note per migration.

### 12.3 Operations and pilot runbook

- Health endpoint GET /healthz (checks the database). Uptime monitor pings it every minute and alerts by message.
- Error tracking (Sentry or similar) for API and web.
- Keep a paper backup for the first week: printed menu and order slips. If Wi-Fi or the system fails, staff switch to paper and note the time.
- Staff tablet checklist at opening: log in, enable sound, confirm green connection dot, confirm all tables empty.
- If a tablet goes offline: the floor screen shows the amber dot. Staff refresh, and if still offline, use the other tablet.
- Daily: check the Today summary against the till total.
- Weekly: review rejected and expired orders to see abuse or confusion, and review the audit log for odd voids.

## 13. Release plan

### R1: MVP (this spec)

Acceptance criteria:

- A customer on a phone can scan a table QR, order a drink with size and options, and see it accepted and served.
- Floor staff accept and reject from the tablet with a sound alert. Bar and kitchen screens show only their own items.
- Floor can void a line, mark a table paid and close it. Closing kills that table's device sessions.
- Owner can edit prices, mark sold out, add tables, print QR codes, add staff, and see Today.
- All checks in section 11.11 and all tests in section 12.1 pass.
- Two-week pilot at Pulse with fewer than 1 percent of orders failing for system reasons.

### R2: Money tools and polish

- Discounts: percent or fixed amount, scope by item, category or whole order, schedule (dates, days of week, happy hour times), promo codes, stacking rule, struck-through price on the menu. Tables: discounts, discount\_targets. Fill orders.discount\_minor.
- Scheduled price changes with effective dates, and bulk price edit by percent or amount, with a preview.
- Owner dashboard v2: revenue by day and week, best sellers, trending items (rising versus the previous period), discounts given, CSV export for tax work.
- Image upload for items. Customer Call staff button. Urdu and right-to-left layout.
- Operations: Redis for rate limits and realtime, job locks, Postgres row level security.

### R3: Multi-branch, roles and stock

- Brand-level owner view and combined revenue across branches (KAFI has 4 branches). Branch switcher for staff with more than one branch.
- Branch-specific discounts and optional per-branch price overrides (branch\_size\_prices).
- Custom permissions per user. Finance role: sales and tax exports only, no menu or order changes.
- Stock maintainer role and a stock module: stock items, movements, optional recipes linking menu items to ingredients, low-stock alerts, auto sold-out when stock hits zero.
- Brand custom domains.

### R4: Payments, NFC and growth

- Signed one-time NFC links: each tap opens a URL with a short-lived signed token that the server verifies once. Tags are cheap stickers.
- In-app payment through a provider that works in Pakistan. Pay-first orders skip approval, and paying closes the table automatically. Table payment\_intents table.
- Takeaway and pickup orders, loyalty stamps, receipts (print or PDF), customer feedback, notifications.

## 14. Build order for implementation sessions

Each chunk fits one working session. Load the listed spec sections and section 16 at the start of the session, update IMPLEMENTATION\_STATUS.md at the end.

1. **Scaffold and database.** Monorepo, docker compose, config, logging, health endpoint, migrations 001 to 007 (007 is in section 16.2), test database harness, packages/shared with money, constants and permissions. Done when: migrations run on an empty database, and tests prove the partial unique indexes and CHECK constraints reject bad data. Load: 0, 2, 4, 5, 6.
2. **Auth and tenancy.** Staff login, logout, me, sessions, argon2id, lockout, CSRF header check, tenant context, permission middleware, audit helper, create-owner script. Done when: login works, 401 and 403 tests pass, the cross-tenant test harness exists with its first routes. Load: 3, 5, 6.3, 8.2, 11.1 to 11.4.
3. **Menu API and seed.** Categories, items, sizes, option groups, options, price history, availability, seed-pulse script. Done when: the seed runs twice without duplicates, Pulse prices are correct in minor units, a price edit writes history and audit. Load: 6.5, 6.9, 8.3.
4. **Admin UI.** Screens A2 to A7. Done when: an owner can build and edit the whole menu, add tables, download QR images and add staff. Load: 10.3, 8.3.
5. **Customer session and menu.** Device sessions, POST /c/session, GET /c/menu with ETag, screens C1 to C3, cart store. Done when: scanning a table QR on a phone shows the Pulse menu and the item sheet enforces option rules. Load: 7.1, 7.6, 8.1, 10.1.
6. **Order placement.** Full 12-step POST /c/orders, idempotency, expiry job, screens C4 and C5 (pending, rejected, expired states). Done when: every step and error code in 7.2 is tested. Load: 7.2, 7.3, 7.7, 8.1.
7. **Floor and approval with realtime.** Staff login screen, S2 pending zone, accept and reject transactions, ticket creation, SSE hub for staff and devices, sound and wake lock. Done when: parallel accepts create one table session and the customer screen updates live. Load: 7.3, 7.4, 9, 10.2.
8. **Stations and serving.** Tickets API, screens S3, served from floor, progress strip on C5. Done when: an order flows from accept to served across bar and kitchen. Load: 7.4, 8.2, 10.2.
9. **Billing.** S4, void, close table, revoke sessions, bill endpoint and C6, A1 Today. Done when: closing a table revokes sessions, the bill visibility rule is tested, Today matches the paid total. Load: 7.5, 8.2, 10.1, 10.2, 10.3.
10. **Abuse controls and security hardening.** Rate limiters, block device (S6), New device badge, helmet and CSP, cookie audit, authorization matrix tests, dependency and secret scans. Done when: section 11.11 is fully ticked. Load: 7.7, 11, 12.1.
11. **Pilot readiness.** Dockerfile, staging and production deploy, backups with a restore test, error tracking, load check, PWA manifest, Playwright flows, runbook, paper backup, staff training notes. Done when: a full-day dry run with 3 phones and 2 tablets passes. Load: 12, 13.
12. **Pilot and fixes.** Run two weeks at Pulse. Log every issue in IMPLEMENTATION\_STATUS.md. Exit when the R1 acceptance criteria hold, then plan R2 from the real problems seen.

## 15. Open items to confirm with Pulse before chunk 11 (more in 16.11)

- Large size prices and which drinks have Large.
- Typical order value, to confirm the maximum order total (default Rs. 10,000).
- Whether menu prices include tax, and the receipt they must give. Check with a local accountant.
- Payment methods accepted at the table (cash, card, wallets).
- Wi-Fi reliability and tablet models and browsers.
- Who accepts orders during a rush, and whether a second floor tablet is needed.
- Domain name for Pulse's ordering link and the Powered by wording.

## 16. Amendments after review (these supersede earlier sections where they conflict)

These came out of a review of sections 0 to 15. Build them together with the base spec. Each item lists schema, logic, API and screen changes in one place.

### 16.1 Tax invoicing boundary

- In R1 the platform is an ordering and table-bill system only. It does not issue tax invoices and does not connect to any tax authority. The shop's existing till or POS issues the legal invoice at payment.
- The bill screens C6 and S4 show the footer text: This bill is not a tax invoice.
- Staff enter the paid amount in their till. The platform records the same total so the Today report can be reconciled against the till.
- When closing a paid table, staff can enter the till receipt number (optional, up to 40 characters). It is stored in table\_sessions.external\_receipt\_ref so each bill can be matched to the legal invoice later.
- Pakistani restaurants and cafes may be required to issue electronic invoices through an integrated POS. Pulse's registration status and how it issues invoices today must be confirmed with its accountant (16.11). If integration becomes necessary, it is a separate project through a licensed integrator or the shop's POS, planned after the pilot.

### 16.2 Migration 007: schema amendments

Run after migrations 001 to 006, before any data exists. Also include the statements in section 16.12. These changes supersede the base tables where they conflict.

```sql
-- migration 007: amendments from the design review

alter table branches
  add column ordering_enabled boolean not null default true;

alter table branch_settings
  add column business_day_cutoff_hour int not null default 4 check (business_day_cutoff_hour between 0 and 12),
  add column opening_hours jsonb,
  add column stale_table_hours int not null default 3 check (stale_table_hours between 1 and 12),
  add column reopen_window_min int not null default 30 check (reopen_window_min between 5 and 240);

alter table users
  add column must_change_password boolean not null default false;

alter table table_sessions
  add column close_reason text check (close_reason in ('paid','no_payment','abandoned')),
  add column external_receipt_ref text,
  add column reopened_at timestamptz,
  add column reopened_by uuid references users(id);

alter table orders
  add column short_code text not null,
  add column business_date date not null,
  add column source text not null default 'customer' check (source in ('customer','staff')),
  add column created_by uuid references users(id),
  alter column device_session_id drop not null,
  add constraint orders_source_chk check (
    (source = 'customer' and device_session_id is not null)
    or (source = 'staff' and created_by is not null)
  );

create unique index orders_short_code_uq on orders (branch_id, business_date, short_code);
create unique index orders_staff_idem_uq on orders (created_by, idempotency_key) where source = 'staff';
create index orders_branch_date_idx on orders (branch_id, business_date desc);

create table branch_order_counters (
  branch_id uuid not null references branches(id),
  business_date date not null,
  last_number int not null default 0,
  primary key (branch_id, business_date)
);
```

Notes:

- opening\_hours is a jsonb object keyed mon to sun, each value an open time and a close time in branch local time, for example mon: 08:00 and 23:00. A close time earlier than the open time means the shop closes after midnight. A missing day means closed that day. A null column means no hours are enforced.
- business\_date is computed in the order insert: the order's creation time converted to the branch timezone, minus business\_day\_cutoff\_hour hours, cast to a date. In SQL: ((now() at time zone tz) - make\_interval(hours => cutoff))::date.
- short\_code is computed in the same transaction. Upsert the counter and read the number: insert into branch\_order\_counters (branch\_id, business\_date, last\_number) values (:branch, :date, 1) on conflict (branch\_id, business\_date) do update set last\_number = branch\_order\_counters.last\_number + 1 returning last\_number. The short\_code is a hash sign followed by that number, for example #42.
- The one-pending-per-device index is unaffected, because staff orders have no device session and are created already accepted.
- Invariant 3 now reads: an accepted or completed order always has table\_session\_id, and a staff-entered order is accepted from creation. Invariant 8 now reads: a table session closes only when its table has no pending orders, for both paid and no-payment closes.
- Extra audit actions: ordering.toggled, table\_session.closed\_no\_payment, table\_session.reopened, order.created\_by\_staff, user.password\_changed, owner.password\_reset\_script.

### 16.3 Pause ordering and opening hours

- branches.ordering\_enabled is a manual switch. Floor, manager and owner toggle it from the floor screen (Pause ordering and Resume ordering, each with a confirm). Pausing does not touch orders already pending or accepted.
- If opening\_hours is set and the branch-local time is outside the hours, ordering is also closed.
- When ordering is closed the menu stays visible and read-only, and new orders are refused.
- POST /c/session and GET /c/menu return ordering: open (true or false), reason (paused, outside\_hours or none) and a message.
- Order placement (7.2) gets a new step 1b: ordering must be open, otherwise 409 ordering\_closed.
- Staff API: POST /s/ordering with body enabled (floor, manager, owner). Publishes menu.changed so customer screens refresh.
- C2, C3 and C4 show a banner: Ordering is paused right now, please ask staff. The add button and Send order are disabled.
- S2 top bar shows the switch and a red Ordering paused label while off.
- A7 settings gets an opening hours editor, plus business day cutoff hour, stale table hours and reopen window minutes.

### 16.4 Forgotten tables, close without payment, reopen

- Stale flag: on the floor screen an occupied table tile turns amber and shows Open 3h+, check this table when the session has had no activity for stale\_table\_hours (default 3). Activity is the latest accepted order, served ticket or void in that session.
- Close, amended (replaces step 4 of section 7.5). The request body is one of:
  - Paid close: method, amountMinor, optional externalReceiptRef. amountMinor must equal the session total minus the sum of payments already recorded for the session (this matters after a reopen). If the remaining amount is 0, no new payment row is written. close\_reason is paid.
  - No-payment close: reason (no\_payment or abandoned) and a required note. No payment row. close\_reason is set. Use it when guests left, or the bill was settled outside the system.
  - All other steps of 7.5 stay: no pending orders, tickets marked served, orders marked completed, device sessions revoked.
- Reopen: POST /s/table-sessions/:id/reopen, manager and owner only. Allowed only when the session is closed, closed\_at is within reopen\_window\_min (default 30), and the table has no other open session (otherwise 409 table\_has\_open\_session or 409 reopen\_window\_passed). It sets status open, clears closed\_at and close\_reason, and sets reopened\_at and reopened\_by. Existing payment rows stay. Device sessions revoked at the first close stay revoked, so customers must rescan.
- Void (7.5) is also allowed on completed orders while their session is open, so a reopened table can be corrected.
- S2 gets a Recently closed list (last 30 minutes, manager and owner) with a Reopen button.
- S4 shows Close without payment as a secondary button (reason and note form) and the Till receipt number field on the paid close.
- The Today report (16.6) shows the count and total of unpaid closes.

### 16.5 Staff-entered orders

- Use for customers without phones, counter walk-ins and corrections.
- API: POST /s/orders (floor, manager, owner). Body: tableId, items, note, paymentPref. Idempotency-Key header required. It runs steps 4 and 6 to 9 and 11 of section 7.2 and the order code step in 16.2. It skips the device, blocked-device, pending-limit and order cap checks, and the ordering open check (staff can still take orders while online ordering is paused).
- The order is created directly in status accepted with source staff and created\_by set. In the same transaction find or create the open table session and create the tickets, as in 7.3. Publish the same events.
- Screen S7, route /staff/new-order: choose a table from the grid, browse the menu using the same item sheet as C3, review the cart, send. The floor top bar has a New order button.
- Audit: order.created\_by\_staff.

### 16.6 Today report definition

- Business date follows 16.2 (branch timezone minus the cutoff hour, default 4 am). A shop open until 1 am counts those sales to the previous day.
- GET /a/reports/today takes an optional date (a business date) so the owner can look at yesterday. Fields:
  - paidMinor: sum of payments recorded in that business date.
  - billedMinor: sum of total\_minor of non-voided accepted and completed orders in that business date.
  - voidedMinor: sum of voided line totals.
  - unpaidCloses: count and total of sessions closed without payment in that date.
  - ordersCount: accepted and completed orders. averageOrderMinor is billedMinor divided by ordersCount.
  - topItems: non-voided lines of accepted and completed orders, by quantity, with revenue.
  - byMethod: payments grouped by method.
- Reconciliation hint on screen: paid plus unpaid closes should explain billed.

### 16.7 Order codes and order history

- Every order shows its short\_code (for example #42) on C5, floor cards, station tickets and bills. It resets every business day. Staff can say order 42 across the room.
- Screen S8, route /staff/orders (floor, manager, owner): today's orders by default, filters for status, table, code search and date. Read only detail: lines, device label, who accepted or rejected, voids, payments.
- API: GET /s/orders/history with date, status, q and cursor.
- Admin A9, route /admin/orders: the same list with a date range, for owner and manager.

### 16.8 Account recovery and password change

- scripts/reset-owner-password.ts runs on the server with DATABASE\_URL. It takes an owner email, sets a new temporary password (printed once), sets must\_change\_password true and revokes all sessions of that user. Email-based reset arrives in R2.
- New staff and reset passwords are created with must\_change\_password true.
- POST /s/auth/change-password with current and new password (at least 10 characters). It revokes all other sessions of the user and clears the flag.
- While the flag is true, every staff call except change-password, me and logout returns 403 password\_change\_required, and the web app shows a forced change screen.

### 16.9 API contract file

- Chunk 1 adds packages/shared/openapi. It generates openapi.json from the zod schemas (for example with zod-to-openapi). CI fails if the generated file differs from the committed one.
- Every endpoint documents request, response, error codes and one example. All endpoints in this section are added to the contract.
- The web app uses types derived from the same schemas, never hand-copied.

### 16.10 Small additions

- Cookies blocked: after POST /c/session, the web app calls GET /c/menu. If that returns session\_expired straight away, show Cookies seem to be blocked, please allow cookies or open the link in your normal browser (no private mode).
- Customer footer link Privacy with a short text: one cookie keeps your table session, and no personal data is stored.
- New error codes: ordering\_closed (409), table\_has\_open\_session (409), reopen\_window\_passed (409), password\_change\_required (403).
- New tests: ordering pause and opening hours block customer orders but not staff orders; stale table flag appears after the configured hours; no-payment close writes no payment and requires a note; reopen works inside the window and fails outside it or when another session is open; close after reopen only asks for the remaining amount; staff order is created accepted with tickets and a table session; short codes are unique and reset per business date; business date respects the cutoff hour; Today numbers reconcile; change-password flow and forced change; reset-owner script; OpenAPI file is in sync.

Chunk additions:

- Chunk 1: migration 007 and the OpenAPI generation.
- Chunk 2: change-password, forced change flag, reset-owner script.
- Chunk 5: ordering state in /c/session and /c/menu, cookie-blocked screen, privacy footer.
- Chunk 6: ordering\_closed check, short codes, business date.
- Chunk 7: pause switch on S2, staff orders (S7).
- Chunk 9: close variants, reopen, recently closed list, stale flag, Today per 16.6, order history S8 and A9, till receipt field.
- Chunk 10: all new tests above.

### 16.11 Additional questions for Pulse

- Is Pulse registered for sales tax, with which authority, and how does its till issue invoices today?
- Does Pulse add a service charge, and does it take split payments or tips?
- Does Pulse use printed kitchen tickets?
- What are its opening hours, and when does its business day end?
- Does it want to take orders for customers without phones at the table, and who does it?

### 16.12 Tax depends on the payment method (Pulse: 8 percent card, 16 percent cash)

This replaces the single-rate tax logic in 7.2 step 9 and ignores branches.tax\_rate\_bps and tax\_inclusive in R1 (leave them at 0 and true).

The tax rate depends on how the bill is paid, so tax cannot be known when the customer orders.

- R1 assumes menu prices exclude tax and tax is added on top at payment. Pulse must confirm this (16.11).
- At order time: subtotal is the sum of lines, discount 0, tax\_minor 0, total\_minor equals subtotal\_minor. The order cap compares against the subtotal.
- Customer screens show menu prices as they are. The cart and bill show a note: Tax is added when you pay: 8 percent for card, 16 percent for cash (the text comes from the branch tax rules).
- Add to migration 007:

```sql
create table branch_tax_rules (
  branch_id uuid not null references branches(id),
  payment_method text not null check (payment_method in ('cash','card','wallet','other')),
  rate_bps int not null check (rate_bps between 0 and 10000),
  primary key (branch_id, payment_method)
);

alter table payments
  add column subtotal_minor bigint not null,
  add column tax_minor bigint not null default 0 check (tax_minor >= 0);
```

- payments.amount\_minor equals subtotal\_minor plus tax\_minor. Each payment covers a part of the session subtotal, which also supports split payments later.
- Pulse seed: cash 1600 bps, card 800 bps, wallet 800 bps (to confirm), other 1600 bps (to confirm).
- Tax math with integers: tax\_minor = (subtotal\_minor \* rate\_bps + 5000) / 10000, rounded down after adding half, so halves round up.
- Paid close (replaces the amount rule in 16.4): the body has method, amountMinor (the amount staff saw on screen) and optional externalReceiptRef. The server computes remaining subtotal as the session subtotal minus the sum of payments.subtotal\_minor, then tax by the method's rate, then amount. If amountMinor differs from the server's amount, return 409 amount\_mismatch (protects against stale screens). If the remaining subtotal is 0, no payment row is written.
- The staff bill (S4) shows a method selector with live totals, for example Cash Rs. X (includes 16 percent), Card Rs. Y (includes 8 percent). GET /s/tables/:id/bill returns payOptions: a list of method, subtotalMinor, taxMinor, totalMinor.
- The customer bill (C6) shows the subtotal and the tax note above, not a final total.
- table\_sessions.total\_minor on a paid close is the sum of payment amounts (including tax). On a no-payment close it is the subtotal.
- Today report (16.6) adds taxCollectedMinor (sum of payments.tax\_minor) and netPaidMinor (sum of payments.subtotal\_minor). paidMinor stays the sum of payment amounts including tax. billedMinor stays subtotal based. Net paid plus unpaid closes explains billed.
- A7 settings: owner-only editor for tax rules by payment method.
- New error code: amount\_mismatch (409).
- Tests: tax by method on close with rounding, reopen after a partial payment charges tax only on the remaining subtotal, amount\_mismatch on a stale amount, Today tax totals.
- Tax invoices stay out of scope (16.1). Confirm with Pulse's accountant whether wallet payments take the card rate, and whether the platform's displayed totals must match the till exactly.

### 16.13 Implementation clarifications (agreed during chunk 1 planning)

1. Tooling: pg with node-pg-migrate, plain SQL migration files and repository functions written as SQL. Approved.
2. Order completion: an order becomes completed when its last ticket is served or cancelled. Closing the table force-completes any remaining accepted orders. Keep both rules, so C5 can show Completed before the table closes.
3. Add GET /s/orders/:id (floor, manager, owner): the full order with lines, options, device label, short code, payment preference, who accepted or rejected, voids and tickets. It backs the View full order action on S2 and the S8 detail.
4. Order line JSON returns itemId, sizeId and optionIds beside the snapshot names. Reorder on C5 rebuilds the cart from those ids against the live menu: skip inactive or sold-out items with a notice, and use current prices.
5. POST /a/users accepts optional branchIds, default all branches of the brand, validated against the brand. It fills user\_branches. R1 has one branch, so this is invisible.
6. DDL is created exactly as written in 6.2 to 6.7, plus migration 007 (16.2 and 16.12). Child and link tables inherit the tenant through their parent, as reworded in 6.1.
7. Confirmed Pulse values: order cap Rs. 10,000, 10 tables, 5 staff accounts, Asia/Karachi, PKR, tax by payment method (16.12). The menu and settings are in the doc Pulse Coffee: Seed Data and Settings, which the chunk 3 seed script reads from.
