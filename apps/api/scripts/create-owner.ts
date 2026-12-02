import { pathToFileURL } from 'node:url';
import { pool } from '../src/db/pool.js';
import { withTransaction } from '../src/db/tx.js';
import {
  generateTemporaryPassword,
  hashPassword,
  MIN_PASSWORD_LENGTH,
} from '../src/modules/auth/password.js';
import {
  assignAllBranches,
  createStaffUser,
  listBrands,
} from '../src/modules/auth/repository.js';
import { writeAudit } from '../src/audit.js';

export interface CreateOwnerInput {
  email: string;
  name: string;
  brandSlug?: string;
  password?: string;
}

export interface CreatedOwner {
  userId: string;
  brandId: string;
  password: string;
}

export async function createOwner(input: CreateOwnerInput): Promise<CreatedOwner> {
  const password = input.password ?? generateTemporaryPassword();
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  const brands = await listBrands();
  const brand = input.brandSlug
    ? brands.find((candidate) => candidate.slug === input.brandSlug)
    : brands.length === 1
      ? brands[0]
      : undefined;
  if (!brand) {
    throw new Error(
      input.brandSlug
        ? `No brand with slug "${input.brandSlug}"`
        : 'Pass --brand-slug when there is not exactly one brand',
    );
  }

  const existing = await pool.query('select 1 from users where lower(email) = lower($1)', [
    input.email,
  ]);
  if ((existing.rowCount ?? 0) > 0) {
    throw new Error(`A user with email ${input.email} already exists`);
  }

  const passwordHash = await hashPassword(password);
  const userId = await withTransaction(async (client) => {
    const id = await createStaffUser(client, {
      brandId: brand.id,
      email: input.email,
      name: input.name,
      passwordHash,
      role: 'owner',
      mustChangePassword: true,
    });
    await assignAllBranches(client, id, brand.id);
    await writeAudit(client, {
      brandId: brand.id,
      actorType: 'system',
      action: 'user.created',
      entityType: 'user',
      entityId: id,
      meta: { email: input.email, role: 'owner' },
    });
    return id;
  });

  return { userId, brandId: brand.id, password };
}

function flag(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
}

async function main(): Promise<void> {
  const [email, name] = process.argv.slice(2).filter((argument) => !argument.startsWith('--'));
  if (!email || !name) {
    console.error('Usage: npm run create-owner -- <email> "<name>" [--brand-slug=<slug>]');
    process.exitCode = 1;
    return;
  }

  const created = await createOwner({ email, name, brandSlug: flag('brand-slug') });
  console.log(`Created owner ${email} (user ${created.userId}).`);
  console.log(`Temporary password (shown once): ${created.password}`);
  console.log('The owner must change it at first sign-in.');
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
