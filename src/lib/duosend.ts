// DuoSend — Ghana mobile money charged on our own screen: we open a payment
// intent with the player's number + network, they approve the prompt on their
// handset (or type an OTP when the routed gateway asks for one), and the
// status poll, signed webhook and reconcile sweep confirm and credit.
//
// Contract points that matter here (duosend-api-reference.md in the repo
// root is the full reference):
//   - Amounts are INTEGERS IN MINOR UNITS (pesewas). GH₵ 200.00 is 20000;
//     a decimal is refused with a 400.
//   - Every mutating request needs an Idempotency-Key header.
//   - Intent statuses: requires_action | processing | succeeded | failed |
//     unknown. Only `succeeded` is money moved, confirmed by them. `unknown`
//     means a gateway went quiet mid-charge: keep waiting, NEVER re-charge.
//   - `next_action` says what the player must do: await_prompt, submit_otp,
//     redirect, virtual_account (NGN only), none.
//   - A redirect back to our return_url proves nothing — credit only on
//     their authenticated status endpoint saying succeeded.

const BASE = (process.env.DUOSEND_BASE_URL?.trim() || 'https://duosendapi-production.up.railway.app/v1').replace(/\/+$/, '')

function secretKey(): string {
  const key = process.env.DUOSEND_SECRET_KEY?.trim()
  if (!key) throw new Error('DUOSEND_SECRET_KEY must be configured')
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

/** True when the deployment can talk to DuoSend at all. */
export function duosendConfigured(): boolean {
  return Boolean(process.env.DUOSEND_SECRET_KEY?.trim())
}

export type DuosendNetwork = 'MTN' | 'TELECEL' | 'AIRTELTIGO'

interface DuosendError {
  code?: string
  message?: string
}

function errorFrom(json: unknown): DuosendError {
  if (json && typeof json === 'object' && 'error' in json) {
    const e = (json as { error?: unknown }).error
    if (e && typeof e === 'object') {
      const code = (e as { code?: unknown }).code
      const message = (e as { message?: unknown }).message
      return {
        code: typeof code === 'string' ? code : undefined,
        message: typeof message === 'string' ? message : undefined,
      }
    }
  }
  return {}
}

/**
 * Their decline codes, turned into words the player can act on. Anything not
 * listed falls back to their own message, which is written for humans.
 */
function playerMessage(err: DuosendError): string {
  switch (err.code) {
    case 'insufficient_funds':
      return 'Your mobile money wallet does not have enough for this deposit. Top up and try again.'
    case 'customer_declined':
      return 'The payment was declined on your phone. Please try again.'
    case 'customer_timeout':
      return 'The prompt on your phone was not answered in time. Please try again.'
    case 'invalid_number':
      return 'That does not look like a registered mobile money number. Check the number and try again.'
    case 'wrong_network':
      return 'That number is not on the network you picked. Choose the right network and try again.'
    case 'limit_exceeded':
      return 'This amount is over your wallet transaction limit. Try a smaller deposit.'
    case 'provider_unavailable':
      return 'The payment service is busy. Please try again in a minute.'
    case 'payment_in_progress':
      return 'A payment prompt for this number is already pending. Approve it on your phone, or try again in a few minutes.'
    default:
      return err.message || 'Could not start your payment. Please try again.'
  }
}

export interface DuosendNextAction {
  type: 'await_prompt' | 'submit_otp' | 'redirect' | 'virtual_account' | 'none'
  /** Where the browser must go when type === 'redirect'. */
  url?: string
  /** USSD string the player can dial if the push prompt never arrives. */
  ussdFallback?: string
}

function nextActionFrom(json: Record<string, unknown> | null): DuosendNextAction {
  const na = json?.next_action
  if (!na || typeof na !== 'object') return { type: 'none' }
  const rec = na as Record<string, unknown>
  const type = String(rec.type ?? 'none')
  const known: DuosendNextAction['type'][] = ['await_prompt', 'submit_otp', 'redirect', 'virtual_account', 'none']
  return {
    type: (known as string[]).includes(type) ? (type as DuosendNextAction['type']) : 'none',
    url: typeof rec.url === 'string' ? rec.url : undefined,
    ussdFallback: typeof rec.ussd_fallback === 'string' ? rec.ussd_fallback : undefined,
  }
}

export interface DuosendStart {
  /** Their intent id (pi_...) — the handle for status + OTP, kept in metadata. */
  id: string
  /** The reference they acknowledged, normally the one we sent. */
  reference: string
  nextAction: DuosendNextAction
}

/**
 * Open a Ghana MoMo payment intent: the prompt (or OTP request) goes straight
 * to the player's handset.
 *
 * Throws with a message fit for the screen — the caller shows it verbatim, so
 * a setup problem on our side must not read like the player's mistake.
 */
export async function createMomoIntent(input: {
  reference: string
  amount: number // major units (GHS)
  phone: string
  network: DuosendNetwork
  email?: string
  name?: string
  description: string
  returnUrl: string
}): Promise<DuosendStart> {
  const res = await fetch(`${BASE}/payment_intents`, {
    method: 'POST',
    headers: headers(crypto.randomUUID()),
    body: JSON.stringify({
      // Integer pesewas, per their contract — a decimal is refused.
      amount: Math.round(input.amount * 100),
      currency: 'GHS',
      method: 'mobile_money',
      network: input.network,
      customer: {
        phone: input.phone,
        ...(input.email ? { email: input.email } : {}),
        ...(input.name ? { name: input.name } : {}),
      },
      reference: input.reference,
      description: input.description,
      // Only used if the routed gateway answers with a redirect flow.
      return_url: input.returnUrl,
    }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null

  if (!res.ok) {
    const err = errorFrom(json)
    console.error('[duosend] create refused', res.status, err.code, err.message)
    if (res.status === 401 || res.status === 403 || res.status === 501 || res.status === 503) {
      // Credentials, verification or platform pause — our problem, nothing
      // the player can act on.
      throw new Error('Deposits are being set up. Please try again shortly.')
    }
    if (res.status === 402 || err.code === 'payment_in_progress') {
      throw new Error(playerMessage(err))
    }
    if (res.status === 429 || res.status >= 500) {
      throw new Error('The payment service is busy. Please try again in a minute.')
    }
    throw new Error(err.message || 'Could not start your payment. Please try again.')
  }

  const id = typeof json?.id === 'string' ? json.id : ''
  if (!id) {
    console.error('[duosend] create answered without an intent id', json)
    throw new Error('Could not start your payment. Please try again.')
  }

  return {
    id,
    reference: typeof json?.reference === 'string' ? json.reference : input.reference,
    nextAction: nextActionFrom(json),
  }
}

export type DuosendStatus = 'pending' | 'successful' | 'failed'

export interface DuosendOutcome {
  status: DuosendStatus
  /** The amount they have on record, converted back to major units. */
  paidAmount?: number
  paidCurrency?: string
}

/**
 * Ask DuoSend what became of an intent, by THEIR id.
 *
 * `requires_action`, `processing` and `unknown` all come back as 'pending':
 * each means keep waiting, never charge again ('unknown' doubly so — their
 * docs are explicit that a quiet gateway may still have debited the player).
 * Never throws — a poll that cannot reach them is "still pending", because
 * treating a network blip as a decline would strand a deposit the player has
 * already approved.
 */
export async function getIntentStatus(intentId: string): Promise<DuosendOutcome> {
  if (!duosendConfigured() || !intentId) return { status: 'pending' }
  try {
    const res = await fetch(`${BASE}/payment_intents/${encodeURIComponent(intentId)}`, {
      headers: headers(),
      cache: 'no-store',
    })
    if (res.status === 404) return { status: 'pending' }
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    const raw = String(json?.status ?? '').toLowerCase()

    const confirmed = raw === 'succeeded'
    const failed = raw === 'failed'
    if (!confirmed && !failed && raw && !['requires_action', 'processing', 'unknown'].includes(raw)) {
      console.warn('[duosend] unknown intent status', raw, JSON.stringify(json))
    }

    const minor = Number(json?.amount)
    return {
      status: confirmed ? 'successful' : failed ? 'failed' : 'pending',
      paidAmount: Number.isFinite(minor) && minor > 0 ? minor / 100 : undefined,
      paidCurrency: typeof json?.currency === 'string' ? json.currency : undefined,
    }
  } catch (e) {
    console.error('[duosend] status threw', e)
    return { status: 'pending' }
  }
}

export interface DuosendOtpResult {
  ok: boolean
  /** True when the code was wrong and the player should re-enter it. */
  otpInvalid: boolean
  nextAction?: DuosendNextAction
  message?: string
}

/** Submit the SMS code the player typed for an intent that asked for one. */
export async function validateOtp(intentId: string, otp: string): Promise<DuosendOtpResult> {
  const res = await fetch(`${BASE}/payment_intents/${encodeURIComponent(intentId)}/validate`, {
    method: 'POST',
    headers: headers(crypto.randomUUID()),
    body: JSON.stringify({ otp }),
    cache: 'no-store',
  })
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (res.ok) {
    return { ok: true, otpInvalid: false, nextAction: nextActionFrom(json) }
  }
  const err = errorFrom(json)
  console.error('[duosend] otp validate refused', res.status, err.code, err.message)
  if (err.code === 'otp_invalid') {
    return { ok: false, otpInvalid: true, message: 'Incorrect code. Please try again.' }
  }
  return { ok: false, otpInvalid: false, message: playerMessage(err) }
}
