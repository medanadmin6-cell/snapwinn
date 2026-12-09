// PayMulti (paymultigateway.com) — Ghana mobile money charged on our own
// screen: we create a payment with the player's number + network, the prompt
// lands on their handset (some wallets ask for an SMS OTP instead), and the
// status poll, signed webhook and reconcile sweep confirm and credit.
//
// Contract points that matter here (their docs live at
// https://paymultigateway.com/docs — no public OpenAPI spec):
//   - Amounts are INTEGERS IN MINOR UNITS (pesewas). GH₵ 200.00 is 20000.
//   - Auth is `Authorization: Bearer sk_live_...`; every POST should carry an
//     Idempotency-Key header (same key + body replays the original response).
//   - Payment statuses: requires_payment_method → processing → succeeded |
//     failed (also canceled / refunded). Only `succeeded` is money moved.
//   - LATE CONFIRMATIONS: a payment closed as failed (prompt_expired) can
//     still become succeeded — they keep checking for 7 days and send a
//     payment.succeeded webhook after the payment.failed. Crediting must
//     therefore work on a row we already marked failed (markPaymentResolved's
//     guard includes 'failed', so it does).
//   - `next_action: {type:"otp"}` means the wallet wants an SMS code, posted
//     to /payments/:id/otp.
//   - A hosted-checkout redirect proves nothing — we never use it; crediting
//     only ever follows their authenticated GET /payments/:id saying
//     succeeded.

const BASE = (process.env.PAYMULTI_BASE_URL?.trim() || 'https://paymultigateway.com/api/v1').replace(/\/+$/, '')

function secretKey(): string {
  const key = process.env.PAYMULTI_SECRET_KEY?.trim()
  if (!key) throw new Error('PAYMULTI_SECRET_KEY must be configured')
  return key
}

function headers(idempotencyKey?: string): Record<string, string> {
  const h: Record<string, string> = {
    Authorization: `Bearer ${secretKey()}`,
    'Content-Type': 'application/json',
  }
  if (idempotencyKey) h['Idempotency-Key'] = idempotencyKey
  return h
}

/** True when the deployment can talk to PayMulti at all. */
export function paymultiConfigured(): boolean {
  return Boolean(process.env.PAYMULTI_SECRET_KEY?.trim())
}

export type PaymultiNetwork = 'mtn' | 'telecel' | 'airteltigo' | 'gmoney'

interface PaymultiError {
  type?: string
  code?: string
  message?: string
}

function errorFrom(json: unknown): PaymultiError {
  if (json && typeof json === 'object' && 'error' in json) {
    const e = (json as { error?: unknown }).error
    if (e && typeof e === 'object') {
      const rec = e as Record<string, unknown>
      return {
        type: typeof rec.type === 'string' ? rec.type : undefined,
        code: typeof rec.code === 'string' ? rec.code : undefined,
        message: typeof rec.message === 'string' ? rec.message : undefined,
      }
    }
  }
  return {}
}

/**
 * Their failure codes, turned into words the player can act on. Anything not
 * listed falls back to their own message.
 */
function playerMessage(err: PaymultiError): string {
  switch (err.code) {
    case 'insufficient_funds':
      return 'Your mobile money wallet does not have enough for this deposit. Top up and try again.'
    case 'customer_declined':
    case 'customer_canceled':
      return 'The payment was declined on your phone. Please try again.'
    case 'prompt_expired':
      return 'The prompt on your phone was not answered in time. Please try again.'
    case 'invalid_phone':
      return 'That does not look like a valid mobile money number. Check the number and try again.'
    case 'invalid_wallet':
      return 'That number is not registered for mobile money on the network you picked. Check the number and try again.'
    case 'invalid_network':
      return 'That number is not on the network you picked. Choose the right network and try again.'
    case 'network_unavailable':
    case 'provider_error':
      return 'The payment service is busy. Please try again in a minute.'
    case 'provider_declined':
      return 'The payment was declined by your mobile money provider. Please try again.'
    default:
      return err.message || 'Could not start your payment. Please try again.'
  }
}

export interface PaymultiStart {
  /** Their payment id (pay_...) — the handle for status + OTP, kept in metadata. */
  id: string
  /** True when the wallet wants an SMS code before the charge proceeds. */
  otpRequired: boolean
}

/**
 * Create a direct mobile-money charge: the prompt (or OTP request) goes
 * straight to the player's handset — no redirect.
 *
 * Throws with a message fit for the screen — the caller shows it verbatim, so
 * a setup problem on our side must not read like the player's mistake.
 */
export async function createPayment(input: {
  reference: string
  amount: number // major units (GHS)
  phone: string
  network: PaymultiNetwork
  email?: string
  name?: string
  description: string
}): Promise<PaymultiStart> {
  const res = await fetch(`${BASE}/payments`, {
    method: 'POST',
    headers: headers(crypto.randomUUID()),
    body: JSON.stringify({
      // Integer pesewas, per their contract.
      amount: Math.round(input.amount * 100),
      currency: 'GHS',
      reference: input.reference,
      description: input.description,
      customer: {
        phone: input.phone,
        ...(input.name ? { name: input.name } : {}),
        // customer.email deliberately NOT sent: a live success with an email
        // attached triggers their paid receipt email (GH₵0.20 each).
      },
      payment_method: {
        type: 'mobile_money',
        network: input.network,
        phone: input.phone,
      },
    }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null

  if (!res.ok) {
    const err = errorFrom(json)
    console.error('[paymulti] create refused', res.status, err.type, err.code, err.message)
    if (res.status === 401 || res.status === 403 || err.type === 'authentication_error') {
      // Credentials or verification — our problem, nothing the player can act on.
      throw new Error('Deposits are being set up. Please try again shortly.')
    }
    if (res.status === 429 || res.status >= 500 || err.code === 'rate_limited') {
      throw new Error('The payment service is busy. Please try again in a minute.')
    }
    throw new Error(playerMessage(err))
  }

  const id = typeof json?.id === 'string' ? json.id : ''
  if (!id) {
    console.error('[paymulti] create answered without a payment id', json)
    throw new Error('Could not start your payment. Please try again.')
  }

  const na = json?.next_action
  const otpRequired = Boolean(
    na && typeof na === 'object' && (na as Record<string, unknown>).type === 'otp',
  )
  return { id, otpRequired }
}

export type PaymultiStatus = 'pending' | 'successful' | 'failed'

export interface PaymultiOutcome {
  status: PaymultiStatus
  /** The amount they have on record, converted back to major units. */
  paidAmount?: number
  paidCurrency?: string
  failureReason?: string
}

/**
 * Ask PayMulti what became of a payment, by THEIR id.
 *
 * `requires_payment_method` and `processing` come back as 'pending'. A
 * 'failed' here is terminal for the ROW'S SWEEP but not for crediting: their
 * late-confirmation rule means a later payment.succeeded webhook can still
 * route the same reference back through the verifier, and the ledger guard
 * allows failed → success. Never throws — a poll that cannot reach them is
 * "still pending", because treating a network blip as a decline would strand
 * a deposit the player has already approved.
 */
export async function getPaymentStatus(paymentId: string): Promise<PaymultiOutcome> {
  if (!paymultiConfigured() || !paymentId) return { status: 'pending' }
  try {
    const res = await fetch(`${BASE}/payments/${encodeURIComponent(paymentId)}`, {
      headers: headers(),
      cache: 'no-store',
    })
    if (res.status === 404) return { status: 'pending' }
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    const raw = String(json?.status ?? '').toLowerCase()

    const confirmed = raw === 'succeeded'
    const failed = raw === 'failed' || raw === 'canceled'
    if (!confirmed && !failed && raw && !['requires_payment_method', 'processing'].includes(raw)) {
      // refunded / partially_refunded land here too — a refunded deposit is
      // an operator action we would investigate by hand, never auto-credit.
      console.warn('[paymulti] unexpected payment status', raw, JSON.stringify(json))
    }

    const minor = Number(json?.amount)
    // Confirmed against their sandbox: the decline detail is a `failure`
    // object, e.g. {"code":"invalid_wallet","message":"..."}.
    const failure =
      json?.failure && typeof json.failure === 'object'
        ? (json.failure as Record<string, unknown>).code
        : undefined
    return {
      status: confirmed ? 'successful' : failed ? 'failed' : 'pending',
      paidAmount: Number.isFinite(minor) && minor > 0 ? minor / 100 : undefined,
      paidCurrency: typeof json?.currency === 'string' ? json.currency.toUpperCase() : undefined,
      failureReason: typeof failure === 'string' ? failure : undefined,
    }
  } catch (e) {
    console.error('[paymulti] status threw', e)
    return { status: 'pending' }
  }
}

export interface PaymultiOtpResult {
  ok: boolean
  /** True when the code was wrong and the player should re-enter it. */
  otpInvalid: boolean
  message?: string
}

/** Submit the SMS code the player typed for a payment that asked for one. */
export async function submitOtp(paymentId: string, otp: string): Promise<PaymultiOtpResult> {
  const res = await fetch(`${BASE}/payments/${encodeURIComponent(paymentId)}/otp`, {
    method: 'POST',
    headers: headers(crypto.randomUUID()),
    body: JSON.stringify({ otp }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (res.ok) return { ok: true, otpInvalid: false }
  const err = errorFrom(json)
  console.error('[paymulti] otp submit refused', res.status, err.code, err.message)
  if (err.code === 'invalid_otp' || err.code === 'otp_invalid' || /otp|code/i.test(err.message ?? '')) {
    return { ok: false, otpInvalid: true, message: 'Incorrect code. Please try again.' }
  }
  return { ok: false, otpInvalid: false, message: playerMessage(err) }
}
