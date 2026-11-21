import { NextResponse } from 'next/server'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { verifyAndCreditPayteller } from '@/lib/payteller-credit'

export const dynamic = 'force-dynamic'

/**
 * PAYTELLER signed webhook. Paste this URL into PAYTELLER Settings:
 *   https://www.snapwwin.com/api/payments/payteller/webhook
 *
 * The signature is HMAC-SHA256 over `timestamp + "." + rawBody` with the
 * signing secret from PAYTELLER Settings, delivered as
 *   X-Payteller-Signature: t=<unix seconds>,v1=<hex>
 * so the body is read as RAW TEXT and never reserialized before verifying.
 *
 * On payment.successful the event is NOT trusted by itself: crediting goes
 * through verifyAndCreditPayteller, which re-reads their authenticated
 * status endpoint and is idempotent — delivery is at-least-once, and a
 * retry of an already-credited event must change nothing.
 */
export async function POST(request: Request) {
  const secret = process.env.PAYTELLER_WEBHOOK_SECRET?.trim()
  if (!secret) {
    // Refuse everything until the secret is configured — an unverifiable
    // webhook must never be able to influence a wallet.
    console.error('[payteller/webhook] PAYTELLER_WEBHOOK_SECRET is not set')
    return NextResponse.json({ error: 'webhook not configured' }, { status: 503 })
  }

  const rawBody = await request.text()
  const signature = request.headers.get('x-payteller-signature') ?? ''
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

  let event: { type?: string; data?: { reference?: string; environment?: string } }
  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }

  const reference = (event.data?.reference ?? '').trim()
  if (!reference) return NextResponse.json({ ok: true, skipped: 'no reference' })

  // A test/sandbox event must never touch a live balance.
  if (event.data?.environment && event.data.environment !== 'live') {
    return NextResponse.json({ ok: true, skipped: 'non-live environment' })
  }

  if (event.type === 'payment.successful' || event.type === 'payment.failed') {
    // Both outcomes route through the verifier: it re-reads their status API,
    // credits a success once, and closes a verified failure so it stops
    // looking like an unapproved prompt in the operator queue.
    try {
      const result = await verifyAndCreditPayteller(reference)
      return NextResponse.json({ ok: true, status: result.status })
    } catch (e) {
      console.error('[payteller/webhook] verify failed:', e)
      // Non-2xx so PAYTELLER retries — delivery is at-least-once with backoff.
      return NextResponse.json({ error: 'verify failed' }, { status: 500 })
    }
  }

  return NextResponse.json({ ok: true, skipped: event.type ?? 'unknown event' })
}
