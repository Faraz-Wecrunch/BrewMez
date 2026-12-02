import type { Pool, PoolClient } from 'pg';
import { pool } from './db/pool.js';

export interface AuditEntry {
  brandId: string;
  branchId?: string | null;
  actorType: 'staff' | 'device' | 'system';
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  meta?: Record<string, unknown>;
}

/** Writes one audit row. Pass the transaction client when the action must commit with it. */
export async function writeAudit(db: Pool | PoolClient, entry: AuditEntry): Promise<void> {
  await db.query(
    `insert into audit_log
       (brand_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, meta)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      entry.brandId,
      entry.branchId ?? null,
      entry.actorType,
      entry.actorId ?? null,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      JSON.stringify(entry.meta ?? {}),
    ],
  );
}

/** Convenience for callers that do not hold a transaction. */
export function audit(entry: AuditEntry): Promise<void> {
  return writeAudit(pool, entry);
}
