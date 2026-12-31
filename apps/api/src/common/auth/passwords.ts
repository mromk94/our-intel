import { randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

// Older @types/node lacks the options param — cast through.
const scrypt = promisify(_scrypt) as unknown as (
  password: string, salt: Buffer, keylen: number, opts: { N: number; r: number; p: number },
) => Promise<Buffer>;

// scrypt parameters — N=2^14, r=8, p=1 (~16 MiB, ~50 ms); stored alongside
// the salt so parameters can be raised later without breaking old hashes.
const N = 16384, R = 8, P = 1;
const KEYLEN = 64;

/** Hash a password → self-describing "scrypt$N$r$p$salt$hash" (base64). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** Constant-time verify against a stored "scrypt$…" hash. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [n, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const salt = Buffer.from(parts[4], 'base64');
  const expected = Buffer.from(parts[5], 'base64');
  let key: Buffer;
  try {
    key = await scrypt(password, salt, expected.length, { N: n, r, p });
  } catch {
    return false;
  }
  return timingSafeEqual(key, expected);
}

export function randomToken(prefix: string): string {
  return `${prefix}${randomBytes(32).toString('hex')}`;
}
