import { NextResponse } from 'next/server'
import { findUserById } from '@/lib/users-store'
import { recordPayment } from '@/lib/payments-store'
import { initiatePayment, type ArkmahNetwork } from '@/lib/arkmah'
import { getMinDeposit } from '@/lib/deposit-settings'

export const dynamic = 'force-dynamic'

interface Body {
  userId?: string
  amount?: number
  phone?: string
  network?: string
}

// Our UI's network ids → Arkmah's network codes.
const NETWORK_MAP: Record<string, ArkmahNetwork> = {
  mtn: 'mtn-gh',
  vod: 'vodafone-gh',
  atl: 'tigo-gh',
}

/**
 * Ghana MoMo deposit via Arkmah, on our own screen: initiate with the
 * player's number + network (the prompt goes straight to their handset,
 * principal + Arkmah's ~3% charge), write a pending row keyed on our
 * reference with Arkmah's trx code in metadata, and let the status poll,
 * callback and reconcile sweep verify and credit.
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

  const reference = `AK-DEP-${userId.slice(0, 8)}-${Date.now()}`
  const origin = new URL(request.url).origin

  let started
  try {
    started = await initiatePayment({
      reference,
      amount,
      phone,
      network,
      customerName: user.name?.trim() || 'SnapWin Customer',
      website: origin,
      // A trigger, never proof: the callback route re-verifies against their
      // authenticated status endpoint before anything credits.
      callbackUrl: `${origin}/api/payments/arkmah/webhook`,
    })
  } catch (e) {
    console.error('[arkmah/start] initiate failed:', e)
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
      provider: 'arkmah',
      currency: user.currency,
      metadata: {
        flow: 'momo-arkmah',
        arkmahTrx: started.trx,
        purpose: 'deposit',
        userName: user.name,
      },
    })
  } catch (e) {
    console.error('[arkmah/start] pending ledger write failed:', e)
  }

  const total = started.total
  const instruction =
    `Approve the payment prompt on your phone to complete your deposit.` +
    (typeof total === 'number' ? ` The prompt shows GHS ${total.toFixed(2)} — your deposit plus the network processing fee.` : '')

  return NextResponse.json(
    { reference, status: 'started', instruction },
    { status: 201 },
  )
}
