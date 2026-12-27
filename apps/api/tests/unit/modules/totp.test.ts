import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/config/jwt.js', () => ({ jwtKeys: { privateKey: 'a test key', publicKey: '' } }));
import { base32, codeAt, hashBackup, matchCode, newBackupCodes, seal, stepOf, unseal } from '../../../src/modules/auth/totp.js';

const RFC = Buffer.from('12345678901234567890'); // RFC 6238 appendix B, SHA-1 (last six digits)

describe('two-step codes', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1234567890, '005924'],
    [20000000000, '353130'],
  ])('matches the published test vector at %i s', (seconds, code) => {
    expect(codeAt(RFC, stepOf(new Date(seconds * 1000)))).toBe(code);
  });

  it('writes the key the way authenticator apps read it', () => {
    expect(base32(RFC)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('allows a phone 30 seconds out, and no more', () => {
    const now = new Date(1_234_567_890_000);
    expect(matchCode(RFC, codeAt(RFC, stepOf(now) - 1), now)).toBe(stepOf(now) - 1);
    expect(matchCode(RFC, codeAt(RFC, stepOf(now) - 2), now)).toBeNull();
    expect(matchCode(RFC, 'abc', now)).toBeNull();
  });

  it('stores the secret unreadable, and notices tampering', () => {
    const sealed = seal(RFC);
    expect(Buffer.from(sealed, 'base64').includes(RFC)).toBe(false);
    expect(unseal(sealed).equals(RFC)).toBe(true);
    const bad = Buffer.from(sealed, 'base64');
    bad[14]! ^= 1;
    expect(() => unseal(bad.toString('base64'))).toThrow();
  });

  it('accepts a backup code however it is typed', () => {
    const [code] = newBackupCodes();
    expect(hashBackup(` ${code!.toUpperCase().replace('-', ' ')}`)).toBe(hashBackup(code!));
  });
});
