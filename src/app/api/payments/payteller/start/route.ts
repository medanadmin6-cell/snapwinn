import { NextResponse } from 'next/server'
import { findUserById } from '@/lib/users-store'
import { recordPayment } from '@/lib/payments-store'
import { createPayment } from '@/lib/payteller'
import { getMinDeposit } from '@/lib/deposit-settings'

export const dynamic = 'force-dynamic'

interface Body {
  userId?: string
  amount?: number
}

/**
 * Ghana MoMo deposit via PAYTELLER (TellerPay), on their hosted checkout:
 * create the payment server-side, write a pending row keyed on our reference,
 * and hand the browser the checkout_url to redirect to. The player enters
 * their own number and approves on PAYTELLER's page; after the outcome their
 * checkout returns them to /account, where the return handler verifies by
 * reference and credits. The signed webhook and the reconcile sweep are the
 * backstops if they never redirect back.
 */
export async function POST(request: Request) {
  let body: Body
  try {
    body = (await request.json()) as Body
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }

  const userId = (body.userId ?? '').trim()
  const amount = Number(body.amount)

  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 })
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: 'amount must be > 0' }, { status: 400 })
  }

  const user = await findUserById(userId)
  if (!user) return NextResponse.json({ error: 'user not found' }, { status: 404 })
  if (user.currency !== 'GHS') {
    return NextResponse.json({ error: 'mobile money is Ghana-only' }, { status: 400 })
  }

  const minDeposit = await getMinDeposit(user.country)
  if (amount < minDeposit) {
    return NextResponse.json(
      { error: `minimum deposit is ${user.currency} ${minDeposit.toFixed(2)}` },
      { status: 400 },
    )
  }

  // Letters, digits, underscores and hyphens only — their reference contract.
  const reference = `PT-DEP-${userId.slice(0, 8)}-${Date.now()}`
  const email = user.email?.trim() || `customer+${userId}@snapwin.app`
  const origin = new URL(request.url).origin

  let started
  try {
    started = await createPayment({
      reference,
      amount,
      email,
      description: 'SnapWin account deposit',
      // Their checkout returns to this EXACT URL after a recorded outcome,
      // appending nothing — so the reference rides along in our own query
      // for the return handler to verify and credit by.
      returnUrl: `${origin}/account?payteller=back&reference=${encodeURIComponent(reference)}`,
    })
  } catch (e) {
    console.error('[payteller/start] create failed:', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'could not start your payment' },
      { status: 502 },
    )
  }

  try {
    await recordPayment({
      userId,
      reference: started.reference,
      amount,
      type: 'deposit',
      status: 'pending',
      provider: 'payteller',
      currency: user.currency,
      metadata: {
        flow: 'momo-payteller-hosted',
        paytellerId: started.id,
        purpose: 'deposit',
        userName: user.name,
      },
    })
  } catch (e) {
    console.error('[payteller/start] pending ledger write failed:', e)
  }

  return NextResponse.json(
    { reference: started.reference, status: 'redirect', url: started.checkoutUrl },
    { status: 201 },
  )
}
