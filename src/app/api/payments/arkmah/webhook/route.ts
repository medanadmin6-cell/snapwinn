import { NextResponse } from 'next/server'
import { findPaymentByReference } from '@/lib/payments-store'
import { getPaymentStatus } from '@/lib/arkmah'
import { verifyAndCreditArkmah } from '@/lib/arkmah-credit'

export const dynamic = 'force-dynamic'

/**
 * Arkmah callback (the callback_url given at initiate). Their payload shape
 * and signing scheme are undocumented, so this route trusts NOTHING in the
 * body: it only fishes out a reference (ours) or a trx code (theirs), maps a
 * trx back to our reference through their authenticated status endpoint, and
 * hands the reference to verifyAndCreditArkmah — which itself re-reads their
 * status API before a single pesewa moves. A forged POST can therefore only
 * make us re-verify a payment, never credit one.
 */
export async function POST(request: Request) {
  // Accept JSON or form encoding — their encoding is undocumented too.
  let fields: Record<string, unknown> = {}
  const raw = await request.text()
  try {
    fields = JSON.parse(raw) as Record<string, unknown>
  } catch {
    try {
      fields = Object.fromEntries(new URLSearchParams(raw))
    } catch {
      /* unparseable — fall through with nothing */
    }
  }
  // Some processors nest the payload under data.
  const data = (fields.data && typeof fields.data === 'object' ? fields.data : {}) as Record<string, unknown>
  const pick = (key: string): string => {
    const v = fields[key] ?? data[key]
    return typeof v === 'string' ? v.trim() : ''
  }

  let reference = pick('reference')
  const trx = pick('trx') || pick('transaction_id') || pick('trx_id')

  // A trx without a reference (or with one we don't recognise) is mapped
  // through THEIR records, not the body's claim.
  if (trx && (!reference || !(await findPaymentByReference(reference).catch(() => null)))) {
    try {
      const vaskey = process.env.ARKMAH_VASKEY?.trim()
      if (vaskey) {
        const base = (process.env.ARKMAH_BASE_URL?.trim() || 'https://app.arkmah.com/api/merchant-pay').replace(/\/+$/, '')
        const res = await fetch(`${base}/status/${encodeURIComponent(trx)}`, {
          headers: { 'X-API-VASKEY': vaskey },
          cache: 'no-store',
        })
        const json = (await res.json().catch(() => null)) as { data?: { reference?: unknown } } | null
        if (typeof json?.data?.reference === 'string') reference = json.data.reference.trim()
      }
    } catch (e) {
      console.error('[arkmah/webhook] trx lookup failed:', e)
    }
  }

  if (!reference) return NextResponse.json({ ok: true, skipped: 'no reference' })

  // Touch their status endpoint once for the log line, then verify-and-credit
  // (idempotent; acts only on their live status, never the posted body).
  try {
    const result = await verifyAndCreditArkmah(reference)
    if (result.status === 'pending') {
      // Help debugging undelivered settlements without trusting the body.
      const pending = await findPaymentByReference(reference).catch(() => null)
      const t = typeof pending?.metadata.arkmahTrx === 'string' ? pending.metadata.arkmahTrx : ''
      if (t) console.log('[arkmah/webhook] still pending at their API', reference, (await getPaymentStatus(t)).status)
    }
    return NextResponse.json({ ok: true, status: result.status })
  } catch (e) {
    console.error('[arkmah/webhook] verify failed:', e)
    // Non-2xx in case they retry failed deliveries.
    return NextResponse.json({ error: 'verify failed' }, { status: 500 })
  }
}
