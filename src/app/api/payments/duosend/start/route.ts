import { NextResponse } from 'next/server'
import { findUserById } from '@/lib/users-store'
import { recordPayment } from '@/lib/payments-store'
import { createMomoIntent, type DuosendNetwork } from '@/lib/duosend'
import { getMinDeposit } from '@/lib/deposit-settings'

export const dynamic = 'force-dynamic'

interface Body {
  userId?: string
  amount?: number
  phone?: string
  network?: string
}

// Our UI's network ids → DuoSend's network names.
const NETWORK_MAP: Record<string, DuosendNetwork> = {
  mtn: 'MTN',
  vod: 'TELECEL',
  atl: 'AIRTELTIGO',
}

/**
 * Ghana MoMo deposit via DuoSend, on our own screen: open the payment intent
 * with the player's number + network, write a pending row keyed on our
 * reference, and tell the browser what the player must do next (approve the
 * prompt, enter an OTP, or — rarely — follow a redirect). The status poll,
 * signed webhook and reconcile sweep verify and credit.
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
  const network = NETWORK_MAP[(body.network ?? '').trim().toLowerCase()]

  if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 })
  if (!Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json({ error: 'amount must be > 0' }, { status: 400 })
  }
  if (!phone) return NextResponse.json({ error: 'phone required' }, { status: 400 })
  if (!network) {
    return NextResponse.json({ error: 'choose a valid network' }, { status: 400 })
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

  const reference = `DS-DEP-${userId.slice(0, 8)}-${Date.now()}`
  const origin = new URL(request.url).origin

  let started
  try {
    started = await createMomoIntent({
      reference,
      amount,
      phone,
      network,
      email: user.email?.trim() || undefined,
      name: user.name?.trim() || undefined,
      description: 'SnapWin account deposit',
      // Only used if the routed gateway answers with a redirect flow; the
      // reference rides along so the return handler can verify and credit.
      returnUrl: `${origin}/account?duosend=back&reference=${encodeURIComponent(reference)}`,
    })
  } catch (e) {
    console.error('[duosend/start] create failed:', e)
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
      provider: 'duosend',
      currency: user.currency,
      metadata: {
        flow: 'momo-duosend',
        duosendId: started.id,
        purpose: 'deposit',
        userName: user.name,
      },
    })
  } catch (e) {
    console.error('[duosend/start] pending ledger write failed:', e)
  }

  const action = started.nextAction
  const ussd = action.ussdFallback
  const instruction =
    `Approve the payment prompt on your phone to complete your deposit.` +
    (ussd ? ` If no prompt arrives, dial ${ussd} to approve.` : '')

  return NextResponse.json(
    {
      reference: started.reference,
      status: 'started',
      otpRequired: action.type === 'submit_otp',
      redirect: action.type === 'redirect' ? action.url : undefined,
      instruction,
    },
    { status: 201 },
  )
}
