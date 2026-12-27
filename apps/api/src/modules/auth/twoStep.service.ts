import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { db } from '../../config/db.js';
import type { Database } from '../../db/types.js';
import { AppError } from '../../core/errors/AppError.js';
import { logger } from '../../core/logger.js';
import * as authRepo from './auth.repository.js';
import type { RequestMeta } from './auth.types.js';
import { base32, hashBackup, matchCode, newBackupCodes, seal, unseal } from './totp.js';

/** Two-step login: a code from the person's phone after the password. Each person's own choice. */
export async function status(userId: string): Promise<{ enabled: boolean; backup_codes_left: number }> {
  const row = await db.selectFrom('user_two_step').selectAll().where('user_id', '=', userId).executeTakeFirst();
  const enabled = !!row?.confirmed_at;
  return { enabled, backup_codes_left: enabled ? row!.backup_hashes.length : 0 };
}

export async function isOn(userId: string): Promise<boolean> {
  return (await status(userId)).enabled;
}

async function checkPassword(userId: string, password: string): Promise<string> {
  const user = await authRepo.findUserById(userId);
  if (!user) throw AppError.unauthorized('Account not found or inactive');
  // 400, not 401 — the web reads 401 as "token expired" (see changePassword).
  if (!(await bcrypt.compare(password, user.passwordHash))) throw AppError.badRequest('Your password is incorrect.');
  return user.email;
}

/** Hand out a new secret. Nothing changes at login until a code from it has been typed back. */
export async function start(userId: string, password: string): Promise<{ secret: string; otpauth_url: string }> {
  const email = await checkPassword(userId, password);
  const secret = randomBytes(20);
  const saved = await db
    .insertInto('user_two_step')
    .values({ user_id: userId, secret: seal(secret), confirmed_at: null })
    .onConflict((oc) =>
      oc.column('user_id').doUpdateSet({ secret: seal(secret), last_step: sql`0` }).where('user_two_step.confirmed_at', 'is', null)
    )
    .returning('user_id')
    .executeTakeFirst();
  if (!saved) throw AppError.conflict('Two-step login is already on. Turn it off first if you changed phones.');
  const text = base32(secret);
  const label = encodeURIComponent(`Lifestyle Apartments:${email}`);
  return { secret: text, otpauth_url: `otpauth://totp/${label}?secret=${text}&issuer=${encodeURIComponent('Lifestyle Apartments')}` };
}

export async function confirm(userId: string, code: string, meta: RequestMeta): Promise<{ backup_codes: string[] }> {
  const codes = newBackupCodes();
  await db.transaction().execute(async (trx) => {
    const row = await trx
      .selectFrom('user_two_step')
      .selectAll()
      .where('user_id', '=', userId)
      .where('confirmed_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();
    if (!row) throw AppError.conflict('Start again: there is no two-step setup waiting.');
    const step = matchCode(unseal(row.secret), code);
    if (step == null) throw AppError.badRequest('That code isn’t right. Check the app on your phone and type the newest one.');
    await trx
      .updateTable('user_two_step')
      .set({ confirmed_at: new Date(), last_step: String(step), backup_hashes: codes.map(hashBackup) })
      .where('user_id', '=', userId)
      .execute();
    await audit(trx, userId, { two_step: 'on' }, meta);
  });
  return { backup_codes: codes };
}

export async function turnOff(userId: string, password: string, meta: RequestMeta): Promise<void> {
  await checkPassword(userId, password);
  await db.transaction().execute(async (trx) => {
    const gone = await trx.deleteFrom('user_two_step').where('user_id', '=', userId).returning('confirmed_at').executeTakeFirst();
    if (gone?.confirmed_at) await audit(trx, userId, { two_step: 'off' }, meta);
  });
}

/** Is this the person's code right now? Each code works once — a phone code or a backup one. */
export async function verify(userId: string, code: string, meta: RequestMeta): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const row = await trx.selectFrom('user_two_step').selectAll().where('user_id', '=', userId).forUpdate().executeTakeFirst();
    if (!row?.confirmed_at) return false;
    let step: number | null = null;
    try {
      step = matchCode(unseal(row.secret), code.replace(/\s/g, ''));
    } catch (err) {
      // The server's signing key was replaced. Backup codes (hashed, not encrypted) still work,
      // and an admin's password reset switches two-step off.
      logger.error({ err, userId }, '[two-step] stored secret can’t be read');
    }
    if (step != null) {
      if (step <= Number(row.last_step)) return false; // already used: somebody read it over a shoulder
      await trx.updateTable('user_two_step').set({ last_step: String(step) }).where('user_id', '=', userId).execute();
      return true;
    }
    const hash = hashBackup(code);
    if (!row.backup_hashes.includes(hash)) return false;
    const left = row.backup_hashes.filter((h) => h !== hash);
    await trx.updateTable('user_two_step').set({ backup_hashes: left }).where('user_id', '=', userId).execute();
    await audit(trx, userId, { two_step: 'backup code used', backup_codes_left: left.length }, meta);
    return true;
  });
}

async function audit(trx: Transaction<Database>, userId: string, diff: Record<string, unknown>, meta: RequestMeta): Promise<void> {
  await trx.insertInto('audit_logs').values({
    request_id: meta.requestId ?? null,
    user_id: userId,
    action: 'UPDATE',
    entity: 'users',
    entity_id: userId,
    diff,
    ip_address: meta.ip ?? null,
  }).execute();
}
