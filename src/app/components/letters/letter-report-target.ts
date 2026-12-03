/**
 * @file letter-report-target.ts
 * @description P1763: what the Report menu on a letter needs to know about the letter being read.
 */
/** The letter being read. Without `delivery` it is a public letter: any signed-in reader but the sender qualifies.
 *  With one, only its receiver does, so an unclaimed delivery (no receiver yet) shows nothing: the server would refuse. */
export interface LetterReportTarget {
  letter: { id: string; sender_id: string };
  delivery?: { receiver_profile_id: string | null };
}

export function letterReport(letter: LetterReportTarget['letter'], delivery?: LetterReportTarget['delivery']): LetterReportTarget {
  return { letter, delivery };
}
