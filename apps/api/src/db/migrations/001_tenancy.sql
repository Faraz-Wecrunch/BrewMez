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
