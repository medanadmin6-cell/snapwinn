import { NextResponse } from 'next/server'
import { findUserById } from '@/lib/users-store'
import { recordPayment } from '@/lib/payments-store'
import { createPayment, type PaymultiNetwork } from '@/lib/paymulti'
import { getMinDeposit } from '@/lib/deposit-settings'

export const dynamic = 'force-dynamic'

interface Body {
  userId?: string
  amount?: number
  phone?: string
  network?: string
}

// Our UI's network ids → PayMulti's network codes.
const NETWORK_MAP: Record<string, PaymultiNetwork> = {
  mtn: 'mtn',
  vod: 'telecel',
  atl: 'airteltigo',
}

/**
 * Ghana MoMo deposit via PayMulti, on our own screen: create the direct
 * charge with the player's number + network, write a pending row keyed on our
 * reference, and tell the browser what the player must do next (approve the
 * prompt, or enter an SMS code). The status poll, signed webhook and
 * reconcile sweep verify and credit.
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

  const reference = `PM-DEP-${userId.slice(0, 8)}-${Date.now()}`

  let started
  try {
    started = await createPayment({
      reference,
      amount,
      phone,
      network,
      name: user.name?.trim() || undefined,
      description: 'SnapWin account deposit',
    })
  } catch (e) {
    console.error('[paymulti/start] create failed:', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'could not start your payment' },
      { status: 502 },
    )
  }

  try {
    await recordPayment({
      userId,
      reference,
      amount,
      type: 'deposit',
      status: 'pending',
      provider: 'paymulti',
      currency: user.currency,
      metadata: {
        flow: 'momo-paymulti',
        paymultiId: started.id,
        purpose: 'deposit',
        userName: user.name,
      },
    })
  } catch (e) {
    console.error('[paymulti/start] pending ledger write failed:', e)
  }

  return NextResponse.json(
    {
      reference,
      status: 'started',
      otpRequired: started.otpRequired,
      instruction: started.otpRequired
        ? 'Enter the code sent to your phone by SMS to approve your deposit.'
        : 'Approve the payment prompt on your phone to complete your deposit.',
    },
    { status: 201 },
  )
}
