import { NextResponse } from 'next/server'
import { listPaymentsForUser } from '@/lib/payments-store'
import { verifyAndCreditPayteller } from '@/lib/payteller-credit'

export const dynamic = 'force-dynamic'

/**
 * Safety net: re-check the user's recent pending PAYTELLER deposits and
 * credit any that settled while they were away. Called on account-page load.
 *
 * A player can approve on the hosted checkout and then close the tab before
 * its 3-second redirect fires, leaving a payment PAYTELLER calls successful
 * against a row we still call pending. The webhook normally closes that
 * window; this closes it even when the webhook is delayed or undelivered.
 *
 * Idempotent — verifyAndCreditPayteller guards against double-credit.
 */
export async function POST(request: Request) {
  let body: { userId?: string }
  try {
    body = (await request.json()) as { userId?: string }
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }
  const userId = (body.userId ?? '').trim()
  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 })

  let payments
  try {
    payments = await listPaymentsForUser(userId)
  } catch (e) {
    console.error('[payteller/reconcile] list failed:', e)
    return NextResponse.json({ credited: 0, checked: 0 })
  }

  // A day: a hosted checkout left open on a phone can be approved long after
  // the account page gave up watching, and a row that settles late is exactly
  // the one this exists to catch.
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  const pending = payments.filter(
    (p) =>
      p.type === 'deposit' &&
      p.provider === 'payteller' &&
      p.status === 'pending' &&
      new Date(p.createdAt).getTime() >= cutoff,
  )

  let credited = 0
  for (const p of pending) {
    try {
      const r = await verifyAndCreditPayteller(p.reference)
      if (r.status === 'success' || r.status === 'already-credited') credited++
    } catch {
      /* skip; will retry on next load */
    }
  }

  return NextResponse.json({ credited, checked: pending.length })
}
