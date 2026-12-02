-- migration 007: amendments from the design review (spec 16.2 and 16.12)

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

-- Tax depends on the payment method, so it is recorded per payment (16.12).
create table branch_tax_rules (
  branch_id uuid not null references branches(id),
  payment_method text not null check (payment_method in ('cash','card','wallet','other')),
  rate_bps int not null check (rate_bps between 0 and 10000),
  primary key (branch_id, payment_method)
);

alter table payments
  add column subtotal_minor bigint not null,
  add column tax_minor bigint not null default 0 check (tax_minor >= 0);
