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
