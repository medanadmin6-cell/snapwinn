import { NextResponse } from 'next/server'
import { listPaymentsForUser } from '@/lib/payments-store'
import { verifyAndCreditDuosend } from '@/lib/duosend-credit'

export const dynamic = 'force-dynamic'

/**
 * Safety net: re-check the user's recent pending DuoSend deposits and credit
 * any that settled while they were away. Called on account-page load.
 *
 * A player can approve the prompt and then close the page before the poll
 * sees the settlement — or the intent can sit `unknown` while DuoSend chases
 * a quiet gateway and resolve hours later. The webhook normally closes that
 * window; this closes it even when the webhook is delayed or undelivered.
 *
 * Idempotent — verifyAndCreditDuosend guards against double-credit.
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
    console.error('[duosend/reconcile] list failed:', e)
    return NextResponse.json({ credited: 0, checked: 0 })
  }

  // A day: an intent DuoSend calls `unknown` can settle long after the
  // deposit screen gave up watching, and a row that settles late is exactly
  // the one this exists to catch.
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  const pending = payments.filter(
    (p) =>
      p.type === 'deposit' &&
      p.provider === 'duosend' &&
      p.status === 'pending' &&
      new Date(p.createdAt).getTime() >= cutoff,
  )

  let credited = 0
  for (const p of pending) {
    try {
      const r = await verifyAndCreditDuosend(p.reference)
      if (r.status === 'success' || r.status === 'already-credited') credited++
    } catch {
      /* skip; will retry on next load */
    }
  }

  return NextResponse.json({ credited, checked: pending.length })
}
