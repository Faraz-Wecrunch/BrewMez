import { pathToFileURL } from 'node:url';
import { pool } from '../src/db/pool.js';
import { withTransaction } from '../src/db/tx.js';
import {
  generateTemporaryPassword,
  hashPassword,
  MIN_PASSWORD_LENGTH,
} from '../src/modules/auth/password.js';
import {
  findStaffByEmail,
  revokeAllSessions,
  setTemporaryPassword,
} from '../src/modules/auth/repository.js';
import { writeAudit } from '../src/audit.js';

export interface ResetOwnerInput {
  email: string;
  password?: string;
}

export interface ResetOwnerResult {
  userId: string;
  password: string;
}

/** Section 16.8: new temporary password, forced change, and every session revoked. */
export async function resetOwnerPassword(input: ResetOwnerInput): Promise<ResetOwnerResult> {
  const password = input.password ?? generateTemporaryPassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  const user = await findStaffByEmail(input.email);
  if (!user || user.role !== 'owner') {
    throw new Error(`No owner with email ${input.email}`);
  }

  const passwordHash = await hashPassword(password);
  await withTransaction(async (client) => {
    await setTemporaryPassword(client, user.id, passwordHash);
    await revokeAllSessions(client, user.id);
    await writeAudit(client, {
      brandId: user.brandId,
      actorType: 'system',
      action: 'user.password_reset',
      entityType: 'user',
      entityId: user.id,
      meta: { email: user.email },
    });
  });

  return { userId: user.id, password };
}

async function main(): Promise<void> {
  const [email] = process.argv.slice(2).filter((argument) => !argument.startsWith('--'));
  if (!email) {
    console.error('Usage: npm run reset-owner-password -- <owner email>');
    process.exitCode = 1;
    return;
  }

  const result = await resetOwnerPassword({ email });
  console.log(`Reset password for ${email} (user ${result.userId}). All sessions were revoked.`);
  console.log(`Temporary password (shown once): ${result.password}`);
}

const isCli = process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isCli) {
  main()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
