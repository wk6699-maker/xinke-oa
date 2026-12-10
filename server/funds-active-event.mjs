// One definition of "this payment is on the books": an event counts only while no
// reversal (reconciliation revoke, transfer reversal or business correction) voids it,
// and while the event itself has not been voided by deleting its rejected record.
import { isVoided } from './funds-void.mjs';

export function activeFundsEvent(payload, sourceType, sourceId) {
  const events = payload?.funds?.events || [];
  const revoked = new Set(events.filter(event => event.type === 'fundsReconciliationReversal').map(event => event.reversesEventId));
  return events.find(event => event.sourceType === sourceType && event.sourceId === sourceId && !event.reversesEventId && !revoked.has(event.id) && !isVoided(event)) || null;
}
