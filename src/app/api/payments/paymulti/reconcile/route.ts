import { NextResponse } from 'next/server'
import { listPaymentsForUser } from '@/lib/payments-store'
import { verifyAndCreditPaymulti } from '@/lib/paymulti-credit'

export const dynamic = 'force-dynamic'

/**
 * Safety net: re-check the user's recent pending PayMulti deposits and credit
 * any that settled while they were away. Called on account-page load.
 *
 * A player can approve the prompt and then close the page before the poll
 * sees the settlement. The webhook normally closes that window; this closes
 * it even when the webhook is delayed or undelivered.
 *
 * Idempotent — verifyAndCreditPaymulti guards against double-credit.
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
    console.error('[paymulti/reconcile] list failed:', e)
    return NextResponse.json({ credited: 0, checked: 0 })
  }

  // A day: long enough to catch a prompt approved after the deposit screen
  // gave up watching. Their 7-day late confirmations arrive by webhook, which
  // re-verifies on its own — this sweep is only the browser-side net.
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  const pending = payments.filter(
    (p) =>
      p.type === 'deposit' &&
      p.provider === 'paymulti' &&
      p.status === 'pending' &&
      new Date(p.createdAt).getTime() >= cutoff,
  )

  let credited = 0
  for (const p of pending) {
    try {
      const r = await verifyAndCreditPaymulti(p.reference)
      if (r.status === 'success' || r.status === 'already-credited') credited++
    } catch {
      /* skip; will retry on next load */
    }
  }

  return NextResponse.json({ credited, checked: pending.length })
}
