import { NextResponse } from 'next/server'
import { findPaymentByReference } from '@/lib/payments-store'
import { submitOtp } from '@/lib/paymulti'

export const dynamic = 'force-dynamic'

interface Body {
  reference?: string
  otp?: string
}

/**
 * Step 2 of a PayMulti charge whose wallet asked for an SMS code: submit the
 * code the player typed against their payment. On acceptance the client goes
 * back to polling — the code authorises the charge, it does not settle it.
 */
export async function POST(request: Request) {
  let body: Body
  try {
    body = (await request.json()) as Body
  } catch {
    return NextResponse.json({ error: 'invalid json' }, { status: 400 })
  }

  const reference = (body.reference ?? '').trim()
  const otp = (body.otp ?? '').trim()
  if (!reference) return NextResponse.json({ status: 'missing-reference', error: 'reference required' }, { status: 400 })
  if (!otp) return NextResponse.json({ status: 'otp-invalid', error: 'Enter the code from the SMS.' }, { status: 400 })

  const pending = await findPaymentByReference(reference)
  if (!pending) return NextResponse.json({ status: 'unknown-reference', error: 'unknown reference' }, { status: 404 })
  if (pending.status === 'success') return NextResponse.json({ status: 'already-credited' })

  const paymentId = typeof pending.metadata.paymultiId === 'string' ? pending.metadata.paymultiId : ''
  if (!paymentId) return NextResponse.json({ status: 'missing-paymulti-id', error: 'payment cannot be validated' }, { status: 409 })

  const result = await submitOtp(paymentId, otp)
  if (result.otpInvalid) {
    return NextResponse.json({ status: 'otp-invalid', error: result.message }, { status: 402 })
  }
  if (!result.ok) {
    return NextResponse.json({ status: 'failed', error: result.message }, { status: 402 })
  }
  return NextResponse.json({
    status: 'pending',
    instruction: 'Approve the payment prompt on your phone to complete your deposit.',
  })
}
