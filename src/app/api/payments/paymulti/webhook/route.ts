import { NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { verifyAndCreditPaymulti } from '@/lib/paymulti-credit'

export const dynamic = 'force-dynamic'

/**
 * PayMulti signed webhook. Registered against:
 *   https://www.snapwwin.com/api/payments/paymulti/webhook
 *
 * The signature is HMAC-SHA256 over `timestamp + "." + rawBody` with the
 * whsec_ secret from endpoint registration, delivered as
 *   PayMulti-Signature: t=<unix seconds>,v1=<hex>
 * so the body is read as RAW TEXT and never reserialized before verifying.
 * Their docs say to reject timestamps older than 5 minutes.
 *
 * On payment.succeeded the event is NOT trusted by itself: crediting goes
 * through verifyAndCreditPaymulti, which re-reads their authenticated payment
 * endpoint and is idempotent — delivery is at-least-once (8 retries over a
 * day), may repeat and may arrive out of order, and a payment.succeeded can
 * legitimately arrive AFTER a payment.failed (late confirmations, up to 7
 * days). The verifier acts on their live status, never the event's claim, so
 * all of that is harmless. Their 10-second response deadline is comfortably
 * met: one GET to them plus two small writes.
 */
export async function POST(request: Request) {
  const secret = process.env.PAYMULTI_WEBHOOK_SECRET?.trim()
  if (!secret) {
    // Refuse everything until the secret is configured — an unverifiable
    // webhook must never be able to influence a wallet.
    console.error('[paymulti/webhook] PAYMULTI_WEBHOOK_SECRET is not set')
    return NextResponse.json({ error: 'webhook not configured' }, { status: 503 })
  }

  const rawBody = await request.text()
  const signature = request.headers.get('paymulti-signature') ?? ''
  const match = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(signature)
  if (!match) return NextResponse.json({ error: 'bad signature' }, { status: 401 })

  const timestamp = Number(match[1])
  if (Math.abs(Date.now() / 1000 - timestamp) > 300) {
    return NextResponse.json({ error: 'stale signature' }, { status: 401 })
  }

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest()
  const supplied = Buffer.from(match[2], 'hex')
  if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 })
  }

  let event: { type?: string; data?: { object?: { reference?: string } } }
  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }

  const reference = (event.data?.object?.reference ?? '').trim()
  if (!reference) return NextResponse.json({ ok: true, skipped: 'no reference' })

  if (event.type === 'payment.succeeded' || event.type === 'payment.failed') {
    // Both outcomes route through the verifier: it re-reads their payment API
    // (so a forged or out-of-order event cannot mislead it), credits a
    // success once — including a late success on a row already marked failed
    // — and closes a verified failure so it stops looking like an unapproved
    // prompt in the operator queue.
    try {
      const result = await verifyAndCreditPaymulti(reference)
      return NextResponse.json({ ok: true, status: result.status })
    } catch (e) {
      console.error('[paymulti/webhook] verify failed:', e)
      // Non-2xx so PayMulti retries — delivery is at-least-once with backoff.
      return NextResponse.json({ error: 'verify failed' }, { status: 500 })
    }
  }

  // payment.created / payment.processing / test.webhook and anything newer:
  // informational.
  return NextResponse.json({ ok: true, skipped: event.type ?? 'unknown event' })
}
