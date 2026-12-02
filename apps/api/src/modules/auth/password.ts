import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';

/** OWASP minimum for argon2id (section 11.1): 19 MiB, 2 iterations, 1 lane. */
const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const MIN_PASSWORD_LENGTH = 10;

/** Verified against when the email is unknown, so timing does not reveal accounts. */
export const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$C1YpoCt8kycrHlIWBxRpwQ$GjPb8QAD9TzvZ3kHbda66uH4HvsaMsrd7lB70WcnF/8';

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/** Printed once by the owner scripts; the user must change it. */
export function generateTemporaryPassword(): string {
  return randomBytes(12).toString('base64url');
}
