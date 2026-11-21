// Verify-then-credit for PAYTELLER (TellerPay) Ghana MoMo deposits.
//
// The pending row written at /payteller/start is keyed on our own reference,
// which is also the one PAYTELLER acknowledged, so the status poll, the
// return handler, the webhook and the reconcile sweep all need nothing but
// that string. The wallet moves ONLY when PAYTELLER's authenticated status
// endpoint reports the payment successful — their docs are explicit that a
// redirect back to us proves nothing. Idempotent via markPaymentResolved.

import { findPaymentByReference, markPaymentFailed, markPaymentResolved } from '@/lib/payments-store'
import { getPaymentStatus } from '@/lib/payteller'
import { applyDepositCredit } from '@/lib/deposit-credit'

export interface PaytellerCreditResult {
  status: string
  ok: boolean
  reference: string
}

export async function verifyAndCreditPayteller(ref: string): Promise<PaytellerCreditResult> {
  const reference = (ref ?? '').trim()
  if (!reference) return { status: 'missing-reference', ok: false, reference }

  const pending = await findPaymentByReference(reference)
  if (!pending) return { status: 'unknown-reference', ok: false, reference }
  if (pending.status === 'success') return { status: 'already-credited', ok: true, reference }

  const outcome = await getPaymentStatus(reference)
  if (outcome.status === 'failed') {
    // Close it, or it is swept again on every account-page load and sits in
    // the operator's pending queue for ever looking like an unapproved
    // prompt. A verified failure is terminal on their side.
    try {
      await markPaymentFailed(pending.id, 'payteller reported the charge failed')
    } catch (e) {
      console.error('[payteller-credit] could not close failed payment:', e)
    }
    return { status: 'failed', ok: false, reference }
  }
  if (outcome.status !== 'successful') return { status: 'pending', ok: false, reference }

  // Guard the amount and currency before anything moves. PAYTELLER reports
  // the principal in major units — the same figure the payment was opened
  // with; the 2% processing fee is the customer's, on top, never ours.
  if (outcome.paidCurrency && pending.currency && outcome.paidCurrency !== pending.currency) {
    return { status: 'currency-mismatch', ok: false, reference }
  }
  if (typeof outcome.paidAmount === 'number' && outcome.paidAmount + 0.01 < pending.amount) {
    return { status: 'amount-mismatch', ok: false, reference }
  }
  if (!pending.userId) return { status: 'no-user', ok: false, reference }

  try {
    const resolved = await markPaymentResolved(pending.id, 'payteller auto-verify')
    if (!resolved) return { status: 'already-credited', ok: true, reference }
    await applyDepositCredit(pending.userId, pending.amount, { reference })
  } catch (e) {
    console.error('[payteller-credit] credit pipeline failed:', e)
    return { status: 'credit-failed', ok: false, reference }
  }
  return { status: 'success', ok: true, reference }
}
