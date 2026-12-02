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
