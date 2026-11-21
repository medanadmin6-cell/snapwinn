// PAYTELLER (TellerPay) — Ghana mobile money on their hosted checkout.
//
// Server-to-server only, three credential headers on every call:
//   Authorization: Bearer <API key>
//   X-Payteller-Merchant-ID: TTM-XXXXXXXX
//   X-Payteller-Username: <username>
//
//   1. POST /payments              -> { checkout_url, ... } — no charge yet
//   2. GET  /payments/{reference}  -> pending | processing | successful | failed
//   3. signed webhook              -> payment.successful / payment.failed
//
// Amounts are DECIMAL STRINGS in GHS ("100.00"), never JSON numbers. The
// requested amount is the principal; the customer additionally authorizes the
// 2% Theteller processing fee on their handset, so the figure to credit is
// the principal the player asked for, and ONLY on a verified success —
// "never trust redirect URL parameters as proof of payment".
//
// Retrying a reference with identical details returns the ORIGINAL payment
// rather than opening a second one, so a double-tap cannot double-charge.

const BASE = (process.env.PAYTELLER_BASE_URL?.trim() || 'https://paytelller.com/api/v1').replace(/\/+$/, '')

function credentials(): { key: string; merchantId: string; username: string } {
  const key = process.env.PAYTELLER_API_KEY?.trim()
  const merchantId = process.env.PAYTELLER_MERCHANT_ID?.trim()
  const username = process.env.PAYTELLER_USERNAME?.trim()
  if (!key || !merchantId || !username) {
    throw new Error('PAYTELLER_API_KEY, PAYTELLER_MERCHANT_ID and PAYTELLER_USERNAME must all be configured')
  }
  return { key, merchantId, username }
}

function headers(): Record<string, string> {
  const { key, merchantId, username } = credentials()
  return {
    Authorization: `Bearer ${key}`,
    'X-Payteller-Merchant-ID': merchantId,
    'X-Payteller-Username': username,
    'Content-Type': 'application/json',
  }
}

/** True when the deployment can talk to PAYTELLER at all. */
export function paytellerConfigured(): boolean {
  return Boolean(
    process.env.PAYTELLER_API_KEY?.trim() &&
    process.env.PAYTELLER_MERCHANT_ID?.trim() &&
    process.env.PAYTELLER_USERNAME?.trim(),
  )
}

/** Their errors arrive as {"error": "..."}; older layers may use message. */
function reasonFrom(json: Record<string, unknown> | null): string {
  const v = json && typeof json === 'object' ? (json.error ?? json.message) : undefined
  return typeof v === 'string' ? v : ''
}

export interface PaytellerStart {
  /** Their payment UUID — what /payments/verify/{id} wants, kept in metadata. */
  id?: string
  /** The reference they acknowledged, normally the one we sent. */
  reference: string
  /** Their hosted checkout page. The token inside is private — never log it. */
  checkoutUrl: string
}

/**
 * Open the payment and get the hosted-checkout URL to send the player to.
 *
 * Throws with a message fit for the screen — the caller shows it verbatim, so
 * a setup problem on our side must not read like the player's mistake.
 */
export async function createPayment(input: {
  reference: string
  amount: number // major units (GHS)
  email: string
  description: string
  returnUrl: string
}): Promise<PaytellerStart> {
  const res = await fetch(`${BASE}/payments`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      // Decimal string, per their contract — a JSON number is refused.
      amount: input.amount.toFixed(2),
      currency: 'GHS',
      reference: input.reference,
      customer_email: input.email,
      description: input.description,
      return_url: input.returnUrl,
    }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null

  if (!res.ok) {
    const reason = reasonFrom(json)
    console.error('[payteller] create refused', res.status, reason)
    if (res.status === 401 || res.status === 403 || res.status === 503) {
      // Credentials, merchant approval or live authorization — our problem,
      // nothing the player can act on.
      throw new Error('Deposits are being set up. Please try again shortly.')
    }
    if (res.status === 429) throw new Error('The payment service is busy. Please try again in a minute.')
    if (res.status >= 500) throw new Error('The payment service is busy. Please try again in a minute.')
    throw new Error(reason || 'Could not start your payment. Please try again.')
  }

  const checkoutUrl = json?.checkout_url
  if (typeof checkoutUrl !== 'string' || !checkoutUrl) {
    console.error('[payteller] create answered without checkout_url', json)
    throw new Error('Could not open the secure checkout. Please try again.')
  }

  return {
    id: typeof json?.id === 'string' ? json.id : undefined,
    reference: typeof json?.reference === 'string' ? json.reference : input.reference,
    checkoutUrl,
  }
}

export type PaytellerStatus = 'pending' | 'successful' | 'failed'

export interface PaytellerOutcome {
  status: PaytellerStatus
  /** The principal PAYTELLER has on record, when it says. */
  paidAmount?: number
  paidCurrency?: string
}

/**
 * Ask PAYTELLER what became of a payment, by OUR reference.
 *
 * 'processing' (submitted, awaiting provider verification) comes back as
 * 'pending' here: both mean keep waiting, never charge again. Never throws —
 * a poll that cannot reach them is "still pending", not a failure, because
 * treating a network blip as a decline would strand a deposit the player has
 * already approved.
 */
export async function getPaymentStatus(reference: string): Promise<PaytellerOutcome> {
  if (!paytellerConfigured()) return { status: 'pending' }
  try {
    const res = await fetch(`${BASE}/payments/${encodeURIComponent(reference)}`, {
      headers: headers(),
      cache: 'no-store',
    })
    if (res.status === 404) return { status: 'pending' }
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    const raw = String(json?.status ?? '').toLowerCase()

    // The reference endpoint says 'successful'; the newer verify-by-id
    // endpoint says 'success'. Accept both so a contract change cannot
    // silently stop deposits crediting.
    const confirmed = raw === 'successful' || raw === 'success'
    const failed = raw === 'failed'
    if (!confirmed && !failed && raw && raw !== 'pending' && raw !== 'processing') {
      console.warn('[payteller] unknown status', raw, JSON.stringify(json))
    }

    const paid = Number(json?.amount)
    return {
      status: confirmed ? 'successful' : failed ? 'failed' : 'pending',
      paidAmount: Number.isFinite(paid) && paid > 0 ? paid : undefined,
      paidCurrency: typeof json?.currency === 'string' ? json.currency : undefined,
    }
  } catch (e) {
    console.error('[payteller] status threw', e)
    return { status: 'pending' }
  }
}
