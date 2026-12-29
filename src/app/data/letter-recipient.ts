/**
 * @file letter-recipient.ts
 * @description P894: a private letter can be read and rated from its emailed link without an account. Its results then carry no
 * recipient profile, so the author's page takes the name (or email) they wrote the letter to from the delivery itself.
 */
import { getDeliveriesForLetter, type LetterResultsData } from '@/app/data/letters-service';

/** `name` is null when the author gave only an email. */
export interface NamedRecipient { name: string | null; email: string | null }

export async function recipientWithoutAccount(results: LetterResultsData, letterId: string, deliveryId: string | undefined): Promise<NamedRecipient | null> {
  if (results.perspective !== 'sender' || results.receiverProfile || !deliveryId) return null;
  // Only the name above the results: when this read fails, the results still show.
  const deliveries = await getDeliveriesForLetter(letterId).catch(() => []);
  const delivery = deliveries.find((d) => d.id === deliveryId);
  const name = delivery?.receiver_name?.trim() || null;
  const email = delivery?.receiver_email?.trim() || null;
  return name || email ? { name, email } : null;
}
