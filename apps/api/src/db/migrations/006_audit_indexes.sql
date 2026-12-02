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
