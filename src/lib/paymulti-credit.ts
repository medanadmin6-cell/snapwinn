// Verify-then-credit for PayMulti Ghana MoMo deposits.
//
// The pending row written at /paymulti/start is keyed on our own reference and
// carries PayMulti's payment id (pay_...) in metadata — their status endpoint
// is retrieve-by-id, so the id is the handle every verification goes through.
// The wallet moves ONLY when their authenticated endpoint reports the payment
// `succeeded` — a webhook body or browser state is a claim, not proof.
// Idempotent via markPaymentResolved.
//
// Late confirmations: PayMulti keeps chasing a prompt_expired payment for 7
// days and may send payment.succeeded AFTER payment.failed. That path works
// here because markPaymentResolved's guard allows a 'failed' row to resolve,
// and the webhook routes every event back through this verifier.

import { findPaymentByReference, markPaymentFailed, markPaymentResolved } from '@/lib/payments-store'
import { getPaymentStatus } from '@/lib/paymulti'
import { applyDepositCredit } from '@/lib/deposit-credit'

export interface PaymultiCreditResult {
  status: string
  ok: boolean
  reference: string
}

export async function verifyAndCreditPaymulti(ref: string): Promise<PaymultiCreditResult> {
  const reference = (ref ?? '').trim()
  if (!reference) return { status: 'missing-reference', ok: false, reference }

  const pending = await findPaymentByReference(reference)
  if (!pending) return { status: 'unknown-reference', ok: false, reference }
  if (pending.status === 'success') return { status: 'already-credited', ok: true, reference }

  const paymentId = typeof pending.metadata.paymultiId === 'string' ? pending.metadata.paymultiId : ''
  if (!paymentId) return { status: 'missing-paymulti-id', ok: false, reference }

  const outcome = await getPaymentStatus(paymentId)
  if (outcome.status === 'failed') {
    // Close it, or it is swept again on every account-page load and sits in
    // the operator's pending queue for ever looking like an unapproved
    // prompt. NOT terminal for crediting: a late payment.succeeded webhook
    // re-enters here and the resolve guard allows failed → success.
    try {
      await markPaymentFailed(
        pending.id,
        `paymulti reported the charge failed${outcome.failureReason ? ` (${outcome.failureReason})` : ''}`,
      )
    } catch (e) {
      console.error('[paymulti-credit] could not close failed payment:', e)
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
    const resolved = await markPaymentResolved(pending.id, 'paymulti auto-verify')
    if (!resolved) return { status: 'already-credited', ok: true, reference }
    await applyDepositCredit(pending.userId, pending.amount, { reference })
  } catch (e) {
    console.error('[paymulti-credit] credit pipeline failed:', e)
    return { status: 'credit-failed', ok: false, reference }
  }
  return { status: 'success', ok: true, reference }
}
