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
