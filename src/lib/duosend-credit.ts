// Verify-then-credit for DuoSend Ghana MoMo deposits.
//
// The pending row written at /duosend/start is keyed on our own reference and
// carries DuoSend's intent id (pi_...) in metadata — their status endpoint is
// retrieve-by-id, so the id is the handle every verification goes through.
// The wallet moves ONLY when their authenticated endpoint reports the intent
// `succeeded` — their docs are explicit that a webhook body or a browser
// redirect is a claim, not proof. Idempotent via markPaymentResolved.

import { findPaymentByReference, markPaymentFailed, markPaymentResolved } from '@/lib/payments-store'
import { getIntentStatus } from '@/lib/duosend'
import { applyDepositCredit } from '@/lib/deposit-credit'

export interface DuosendCreditResult {
  status: string
  ok: boolean
  reference: string
}

export async function verifyAndCreditDuosend(ref: string): Promise<DuosendCreditResult> {
  const reference = (ref ?? '').trim()
  if (!reference) return { status: 'missing-reference', ok: false, reference }

  const pending = await findPaymentByReference(reference)
  if (!pending) return { status: 'unknown-reference', ok: false, reference }
  if (pending.status === 'success') return { status: 'already-credited', ok: true, reference }

  const intentId = typeof pending.metadata.duosendId === 'string' ? pending.metadata.duosendId : ''
  if (!intentId) return { status: 'missing-duosend-id', ok: false, reference }

  const outcome = await getIntentStatus(intentId)
  if (outcome.status === 'failed') {
    // Close it, or it is swept again on every account-page load and sits in
    // the operator's pending queue for ever looking like an unapproved
    // prompt. A verified failure is terminal on their side — the player
    // retries as a NEW intent, never this one.
    try {
      await markPaymentFailed(pending.id, 'duosend reported the charge failed')
    } catch (e) {
      console.error('[duosend-credit] could not close failed payment:', e)
    }
    return { status: 'failed', ok: false, reference }
  }
  if (outcome.status !== 'successful') return { status: 'pending', ok: false, reference }

  // Guard the amount and currency before anything moves. Their figure is in
  // minor units and converted back to major by the client, so both sides of
  // the comparison are GHS.
  if (outcome.paidCurrency && pending.currency && outcome.paidCurrency !== pending.currency) {
    return { status: 'currency-mismatch', ok: false, reference }
  }
  if (typeof outcome.paidAmount === 'number' && outcome.paidAmount + 0.01 < pending.amount) {
    return { status: 'amount-mismatch', ok: false, reference }
  }
  if (!pending.userId) return { status: 'no-user', ok: false, reference }

  try {
    const resolved = await markPaymentResolved(pending.id, 'duosend auto-verify')
    if (!resolved) return { status: 'already-credited', ok: true, reference }
    await applyDepositCredit(pending.userId, pending.amount, { reference })
  } catch (e) {
    console.error('[duosend-credit] credit pipeline failed:', e)
    return { status: 'credit-failed', ok: false, reference }
  }
  return { status: 'success', ok: true, reference }
}
