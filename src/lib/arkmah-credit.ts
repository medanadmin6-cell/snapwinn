// Verify-then-credit for Arkmah (MCASH) Ghana MoMo deposits.
//
// The pending row written at /arkmah/start is keyed on our own reference and
// carries Arkmah's trx code in metadata — their status endpoint is
// retrieve-by-trx, so that code is the handle every verification goes
// through. The wallet moves ONLY when their authenticated status endpoint
// reports the payment settled — the callback POST is a trigger, never proof.
// Idempotent via markPaymentResolved.

import { findPaymentByReference, markPaymentFailed, markPaymentResolved } from '@/lib/payments-store'
import { getPaymentStatus } from '@/lib/arkmah'
import { applyDepositCredit } from '@/lib/deposit-credit'

export interface ArkmahCreditResult {
  status: string
  ok: boolean
  reference: string
}

export async function verifyAndCreditArkmah(ref: string): Promise<ArkmahCreditResult> {
  const reference = (ref ?? '').trim()
  if (!reference) return { status: 'missing-reference', ok: false, reference }

  const pending = await findPaymentByReference(reference)
  if (!pending) return { status: 'unknown-reference', ok: false, reference }
  if (pending.status === 'success') return { status: 'already-credited', ok: true, reference }

  const trx = typeof pending.metadata.arkmahTrx === 'string' ? pending.metadata.arkmahTrx : ''
  if (!trx) return { status: 'missing-arkmah-trx', ok: false, reference }

  const outcome = await getPaymentStatus(trx)
  if (outcome.status === 'failed') {
    // Close it, or it is swept again on every account-page load and sits in
    // the operator's pending queue for ever looking like an unapproved
    // prompt. A verified failure is terminal on their side — the player
    // retries as a NEW payment, never this one.
    try {
      await markPaymentFailed(
        pending.id,
        outcome.failureReason
          ? `arkmah reported the charge failed: ${outcome.failureReason}`
          : 'arkmah reported the charge failed',
      )
    } catch (e) {
      console.error('[arkmah-credit] could not close failed payment:', e)
    }
    return { status: 'failed', ok: false, reference }
  }
  if (outcome.status !== 'successful') return { status: 'pending', ok: false, reference }

  // Guard the amount (and currency, where they state one) before anything
  // moves. Their `amount` is the principal in major units — the same figure
  // the payment was opened with; the processing charge is the customer's, on
  // top, never ours.
  if (outcome.paidCurrency && pending.currency && outcome.paidCurrency !== pending.currency) {
    return { status: 'currency-mismatch', ok: false, reference }
  }
  if (typeof outcome.paidAmount === 'number' && outcome.paidAmount + 0.01 < pending.amount) {
    return { status: 'amount-mismatch', ok: false, reference }
  }
  if (!pending.userId) return { status: 'no-user', ok: false, reference }

  try {
    const resolved = await markPaymentResolved(pending.id, 'arkmah auto-verify')
    if (!resolved) return { status: 'already-credited', ok: true, reference }
    await applyDepositCredit(pending.userId, pending.amount, { reference })
  } catch (e) {
    console.error('[arkmah-credit] credit pipeline failed:', e)
    return { status: 'credit-failed', ok: false, reference }
  }
  return { status: 'success', ok: true, reference }
}
