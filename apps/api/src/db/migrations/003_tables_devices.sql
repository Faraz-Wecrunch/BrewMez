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
