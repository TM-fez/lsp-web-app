import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { jwtKeys } from '../../config/jwt.js';

/**
 * (091) The six-digit codes an authenticator app shows (RFC 6238: SHA-1, 30 seconds, 6 digits —
 * the settings every such app assumes). Written on node:crypto rather than a dependency: it is
 * twenty lines, has published test vectors, and sits on the login path.
 */
const STEP_SECONDS = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

export function codeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const at = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const stepOf = (now: Date = new Date()) => Math.floor(now.getTime() / 1000 / STEP_SECONDS);

/** The time step this code belongs to, allowing a phone clock 30 seconds out; null if wrong. */
export function matchCode(secret: Buffer, code: string, now: Date = new Date()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const given = Buffer.from(code);
  let found: number | null = null;
  for (const step of [stepOf(now) - 1, stepOf(now), stepOf(now) + 1]) {
    if (timingSafeEqual(Buffer.from(codeAt(secret, step)), given)) found = step;
  }
  return found;
}

/**
 * Secrets are stored encrypted, with a key derived from the server's own signing key — so a copy
 * of the database alone can't produce anybody's codes, and there is no extra key to look after.
 */
const key = () => Buffer.from(hkdfSync('sha256', jwtKeys.privateKey, '', 'lsp two-step secrets', 32));

export function seal(secret: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  return Buffer.concat([iv, c.update(secret), c.final(), c.getAuthTag()]).toString('base64');
}

export function unseal(sealed: string): Buffer {
  const raw = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(raw.subarray(-16));
  return Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]);
}

export const hashBackup = (code: string) =>
  createHash('sha256').update(code.toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

/** Eight one-use codes for a lost phone, as `xxxxx-xxxxx`. */
export function newBackupCodes(): string[] {
  return Array.from({ length: 8 }, () => {
    const c = randomBytes(5).toString('hex');
    return `${c.slice(0, 5)}-${c.slice(5)}`;
  });
}
