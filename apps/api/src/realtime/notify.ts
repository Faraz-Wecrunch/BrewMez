import { pool } from '../db/pool.js';
import { branchChannel, deviceChannel, publish, type RealtimeEvent } from './hub.js';

export function notifyBranch(
  branchId: string,
  event: RealtimeEvent,
  data: object = {},
): void {
  publish(branchChannel(branchId), event, data);
}

export function notifyDevice(
  deviceSessionId: string | null | undefined,
  event: RealtimeEvent,
  data: object = {},
): void {
  if (deviceSessionId) publish(deviceChannel(deviceSessionId), event, data);
}

/** Staff and devices use separate channels, so menu changes fan out to live device sessions. */
export async function notifyBranchDevices(
  brandId: string,
  branchId: string,
  event: RealtimeEvent,
  data: object = {},
): Promise<void> {
  const { rows } = await pool.query<{ id: string }>(
    `select id from device_sessions
     where brand_id = $1 and branch_id = $2 and revoked_at is null
       and idle_expires_at > now() and hard_expires_at > now()`,
    [brandId, branchId],
  );
  for (const row of rows) notifyDevice(row.id, event, data);
}
