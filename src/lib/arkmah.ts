// Arkmah (MCASH) merchant-pay — Ghana mobile money charged on our own
// screen: we initiate with the player's number + network, the prompt goes to
// their handset, and the status poll, callback and reconcile sweep confirm
// and credit.
//
// Contract, learned from their live API (there are no public docs):
//   POST /api/merchant-pay/initiate
//     headers X-API-VASKEY (server-side only), body JSON:
//     { account_number, amount, network: mtn-gh|vodafone-gh|tigo-gh,
//       phone, customer_name, website, callback_url?, reference? }
//     -> { status:"success", data:{ trx, amount, charge, total, currency,
//          status:"pending", status_url, verified_account_name, ... } }
//     The ~3% processing charge is added ON TOP of amount — the player
//     approves amount+charge on the handset; `amount` is the principal.
//   GET /api/merchant-pay/status/{trx}
//     -> data:{ trx, amount, payment_status, failure_reason, reference, ... }
//   Errors arrive as { remark, status:"error", message:{ error:[ ... ] } }.
//
// The callback_url POST is treated as a trigger only — crediting always goes
// back through the authenticated status endpoint.

const BASE = (process.env.ARKMAH_BASE_URL?.trim() || 'https://app.arkmah.com/api/merchant-pay').replace(/\/+$/, '')

function credentials(): { vaskey: string; accountNumber: string } {
  const vaskey = process.env.ARKMAH_VASKEY?.trim()
  const accountNumber = process.env.ARKMAH_ACCOUNT_NUMBER?.trim()
  if (!vaskey || !accountNumber) {
    throw new Error('ARKMAH_VASKEY and ARKMAH_ACCOUNT_NUMBER must both be configured')
  }
  return { vaskey, accountNumber }
}

/** True when the deployment can talk to Arkmah at all. */
export function arkmahConfigured(): boolean {
  return Boolean(process.env.ARKMAH_VASKEY?.trim() && process.env.ARKMAH_ACCOUNT_NUMBER?.trim())
}

export type ArkmahNetwork = 'mtn-gh' | 'vodafone-gh' | 'tigo-gh'

/** Their errors carry message.error as an array of human sentences. */
function reasonFrom(json: unknown): { remark: string; text: string } {
  if (json && typeof json === 'object') {
    const rec = json as { remark?: unknown; message?: { error?: unknown } }
    const remark = typeof rec.remark === 'string' ? rec.remark : ''
    const errs = rec.message?.error
    const text = Array.isArray(errs) ? errs.filter((e) => typeof e === 'string').join(' ') : ''
    return { remark, text }
  }
  return { remark: '', text: '' }
}

export interface ArkmahStart {
  /** Their transaction code (e.g. AW6CGOGQFJIY) — the status handle, kept in metadata. */
  trx: string
  /** Principal + their processing charge: what the player approves on the handset. */
  total?: number
}

/**
 * Send the payment prompt to the player's handset.
 *
 * Throws with a message fit for the screen — the caller shows it verbatim, so
 * a setup problem on our side must not read like the player's mistake.
 */
export async function initiatePayment(input: {
  reference: string
  amount: number // major units (GHS) — the principal to credit
  phone: string
  network: ArkmahNetwork
  customerName: string
  website: string
  callbackUrl: string
}): Promise<ArkmahStart> {
  const { vaskey, accountNumber } = credentials()
  const res = await fetch(`${BASE}/initiate`, {
    method: 'POST',
    headers: { 'X-API-VASKEY': vaskey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      account_number: accountNumber,
      amount: Number(input.amount.toFixed(2)),
      network: input.network,
      phone: input.phone,
      customer_name: input.customerName,
      website: input.website,
      callback_url: input.callbackUrl,
      reference: input.reference,
    }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  const ok = res.ok && json?.status === 'success'

  if (!ok) {
    const { remark, text } = reasonFrom(json)
    console.error('[arkmah] initiate refused', res.status, remark, text)
    if (remark === 'unauthenticated' || remark === 'invalid_wallet') {
      // Key or wallet configuration — our problem, nothing the player can act on.
      throw new Error('Deposits are being set up. Please try again shortly.')
    }
    if (/CustomerMsisdn|not valid phone/i.test(text)) {
      throw new Error('That does not look like a registered mobile money number. Check the number and try again.')
    }
    if (/network is invalid/i.test(text)) {
      throw new Error('Choose a valid network and try again.')
    }
    if (res.status === 429 || res.status >= 500) {
      throw new Error('The payment service is busy. Please try again in a minute.')
    }
    throw new Error(text || 'Could not start your payment. Please try again.')
  }

  const data = (json?.data ?? {}) as Record<string, unknown>
  const trx = typeof data.trx === 'string' ? data.trx : ''
  if (!trx) {
    console.error('[arkmah] initiate answered without a trx code', json)
    throw new Error('Could not start your payment. Please try again.')
  }
  const total = Number(data.total)
  return { trx, total: Number.isFinite(total) && total > 0 ? total : undefined }
}

export type ArkmahStatus = 'pending' | 'successful' | 'failed'

export interface ArkmahOutcome {
  status: ArkmahStatus
  /** The principal they have on record (their `amount`, before the charge). */
  paidAmount?: number
  paidCurrency?: string
  failureReason?: string
}

/**
 * Ask Arkmah what became of a payment, by THEIR trx code.
 *
 * Anything that is not clearly settled or clearly dead comes back 'pending':
 * keep waiting, never charge again. Never throws — a poll that cannot reach
 * them is "still pending", because treating a network blip as a decline
 * would strand a deposit the player has already approved.
 */
export async function getPaymentStatus(trx: string): Promise<ArkmahOutcome> {
  if (!arkmahConfigured() || !trx) return { status: 'pending' }
  try {
    const { vaskey } = credentials()
    const res = await fetch(`${BASE}/status/${encodeURIComponent(trx)}`, {
      headers: { 'X-API-VASKEY': vaskey },
      cache: 'no-store',
    })
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok || json?.status !== 'success') {
      // not_found included: a trx we minted that they cannot see yet is
      // "still pending", and the reconcile sweep's 24h cutoff bounds it.
      return { status: 'pending' }
    }
    const data = (json?.data ?? {}) as Record<string, unknown>
    const raw = String(data.payment_status ?? '').toLowerCase()

    const confirmed = ['completed', 'complete', 'success', 'successful', 'paid'].includes(raw)
    const failed = ['failed', 'fail', 'cancelled', 'canceled', 'declined', 'expired', 'reversed'].includes(raw)
    if (!confirmed && !failed && raw && raw !== 'pending' && raw !== 'processing' && raw !== 'initiated') {
      console.warn('[arkmah] unknown payment_status', raw, JSON.stringify(data))
    }

    const paid = Number(data.amount)
    return {
      status: confirmed ? 'successful' : failed ? 'failed' : 'pending',
      paidAmount: Number.isFinite(paid) && paid > 0 ? paid : undefined,
      paidCurrency: typeof data.currency === 'string' ? data.currency : undefined,
      failureReason: typeof data.failure_reason === 'string' ? data.failure_reason : undefined,
    }
  } catch (e) {
    console.error('[arkmah] status threw', e)
    return { status: 'pending' }
  }
}
