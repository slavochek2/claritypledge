/**
 * P1822: what `plan_transcribe_charge` answered. The RPC returns jsonb `{ allowed: boolean, payer: uuid | null }`.
 * Only an explicit `allowed: false` refuses; any other shape is allowed (the counter must never silence a room).
 */
export function planChargeAllowed(data: unknown): { allowed: boolean } {
  return { allowed: (data as { allowed?: unknown } | null)?.allowed !== false };
}
