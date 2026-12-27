import type { Kysely } from 'kysely';
import type { Database } from '../../db/types.js';
import { isEmailConfigured, sendEmail } from '../../core/email/email.service.js';
import { logger } from '../../core/logger.js';
import { renderInvoiceEmail } from './invoices.email.js';
import { InvoicesRepository } from './invoices.repository.js';
import type { InvoiceRequestMeta } from './invoices.types.js';

/**
 * (091) Email a guest the receipt for the payment just taken. Best effort by design — it returns
 * the address, or null when there was nothing to send to, and never throws: the money is already
 * recorded and must not look as if it failed because a mail server did.
 */
export async function emailLatestReceipt(
  db: Kysely<Database>,
  reservationId: string,
  meta: InvoiceRequestMeta
): Promise<string | null> {
  if (!isEmailConfigured()) return null;
  try {
    const receipt = await db
      .selectFrom('invoices')
      .select('id')
      .where('reservation_id', '=', reservationId)
      .where('kind', '<>', 'REFUND')
      .where('status', '=', 'PAID')
      .where('deleted_at', 'is', null)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();
    if (!receipt) return null;
    const repository = new InvoicesRepository(db);
    const doc = await repository.findDocumentData(receipt.id);
    if (!doc?.bill_to_email) return null;
    await sendEmail({ to: doc.bill_to_email, ...renderInvoiceEmail(doc, await repository.companyDetails()) });
    await repository.recordEmailSent(receipt.id, doc.bill_to_email, meta);
    return doc.bill_to_email;
  } catch (err) {
    logger.error({ err, reservationId }, '[receipt] could not email the guest');
    return null;
  }
}
