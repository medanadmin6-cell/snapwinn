import { NextResponse } from 'next/server'
import { findUserById } from '@/lib/users-store'
import { recordPayment } from '@/lib/payments-store'
import { startGhanaMomo } from '@/lib/edibytes'
import { getMinDeposit } from '@/lib/deposit-settings'

export const dynamic = 'force-dynamic'

interface Body {
  userId?: string
  amount?: number
  phone?: string
  network?: string // mtn | vod | atl — recorded, not sent
}

/**
 * Ghana MoMo deposit via Edibytes (AlphaPay), on their HOSTED checkout: we
 * open the payment without a phone number, they answer with a checkout_url,
 * and the player enters their own number and approves on AlphaPay's page.
 * A pending row keyed on our reference is written before redirecting — the
 * only thing the return poll and the reconcile sweep need, since Edibytes
 * verifies by reference rather than by an id of its own.
 *
 * A request that still carries a phone number (an old client bundle) gets
 * the previous in-app flow: initialize texts a code, /edibytes/otp
 * dispatches the real charge once it comes back.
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
  const phone = (body.phone ?? '').trim()
  const network = (body.network ?? '').toLowerCase()
  // No number sent = the player pays on AlphaPay's own checkout page.
  const hosted = !phone

  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 })
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: 'amount must be > 0' }, { status: 400 })
  }
  if (!hosted && !['mtn', 'vod', 'atl'].includes(network)) {
    return NextResponse.json({ error: 'pick a valid network' }, { status: 400 })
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

  const reference = `EDI-DEP-${userId.slice(0, 8)}-${Date.now()}`
  const email = user.email?.trim() || `customer+${userId}@snapwin.app`
  // The callback host is also the domain Edibytes checks against its
  // whitelist, so it has to be the address the player actually came in on.
  const origin = new URL(request.url).origin

  let started
  try {
    started = await startGhanaMomo({
      reference,
      amount,
      currency: user.currency,
      email,
      name: user.name || 'Customer',
      phone: phone || undefined,
      // The return lands back on the account page, which looks up this exact
      // reference, credits it, and shows the result banner.
      callbackUrl: `${origin}/account?edibytes=back&reference=${encodeURIComponent(reference)}`,
    })
  } catch (e) {
    console.error('[edibytes/momo/start] start failed:', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'could not start your payment' },
      { status: 502 },
    )
  }

  if (hosted && !started.checkoutUrl) {
    // Their hosted page is the only way a player without an in-app number
    // can approve; without a URL there is nothing to send them to.
    console.error('[edibytes/momo/start] no checkout_url in hosted start', started)
    return NextResponse.json(
      { error: 'Could not open the secure checkout. Please try again.' },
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
      provider: 'edibytes',
      currency: user.currency,
      metadata: {
        flow: hosted ? 'momo-edibytes-hosted' : 'momo-edibytes',
        edibytesId: started.id,
        network: body.network,
        purpose: 'deposit',
        userName: user.name,
        userPhone: phone || undefined,
      },
    })
  } catch (e) {
    console.error('[edibytes/momo/start] pending ledger write failed:', e)
  }

  if (hosted) {
    return NextResponse.json(
      { reference: started.reference, status: 'redirect', url: started.checkoutUrl },
      { status: 201 },
    )
  }

  return NextResponse.json(
    {
      reference: started.reference,
      status: started.otpRequired ? 'otp-required' : 'pending',
      otpRequired: started.otpRequired,
      // Their own wording ("Enter the verification code sent to your phone…"),
      // which names the step better than anything we would write blind.
      instruction: started.message ?? null,
    },
    { status: 201 },
  )
}
