import { NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { verifyAndCreditDuosend } from '@/lib/duosend-credit'

export const dynamic = 'force-dynamic'

/**
 * DuoSend signed webhook. Registered against:
 *   https://www.snapwwin.com/api/payments/duosend/webhook
 *
 * The signature is HMAC-SHA256 over `timestamp + "." + rawBody` with the
 * whsec_ secret from endpoint registration, delivered as
 *   X-DuoSend-Signature: t=<unix seconds>,v1=<hex>
 * so the body is read as RAW TEXT and never reserialized before verifying.
 *
 * On payment_intent.succeeded the event is NOT trusted by itself: crediting
 * goes through verifyAndCreditDuosend, which re-reads their authenticated
 * intent endpoint and is idempotent — delivery is at-least-once with about
 * two days of retries, and a replay of an already-credited event must change
 * nothing. Their 10-second response deadline is comfortably met: one GET to
 * them plus two small writes.
 */
export async function POST(request: Request) {
  const secret = process.env.DUOSEND_WEBHOOK_SECRET?.trim()
  if (!secret) {
    // Refuse everything until the secret is configured — an unverifiable
    // webhook must never be able to influence a wallet.
    console.error('[duosend/webhook] DUOSEND_WEBHOOK_SECRET is not set')
    return NextResponse.json({ error: 'webhook not configured' }, { status: 503 })
  }

  const rawBody = await request.text()
  const signature = request.headers.get('x-duosend-signature') ?? ''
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

  let event: { type?: string; data?: { reference?: string } }
  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }

  const reference = (event.data?.reference ?? '').trim()
  if (!reference) return NextResponse.json({ ok: true, skipped: 'no reference' })

  if (event.type === 'payment_intent.succeeded' || event.type === 'payment_intent.failed') {
    // Both outcomes route through the verifier: it re-reads their intent API
    // (so a forged or out-of-order event cannot mislead it), credits a
    // success once, and closes a verified failure so it stops looking like
    // an unapproved prompt in the operator queue. Out-of-order delivery is
    // harmless here for the same reason — the verifier acts on their live
    // status, not the event's claim.
    try {
      const result = await verifyAndCreditDuosend(reference)
      return NextResponse.json({ ok: true, status: result.status })
    } catch (e) {
      console.error('[duosend/webhook] verify failed:', e)
      // Non-2xx so DuoSend retries — delivery is at-least-once with backoff.
      return NextResponse.json({ error: 'verify failed' }, { status: 500 })
    }
  }

  // payment_intent.processing and anything newer: informational.
  return NextResponse.json({ ok: true, skipped: event.type ?? 'unknown event' })
}
