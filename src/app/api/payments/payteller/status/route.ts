import { NextResponse } from 'next/server'
import { verifyAndCreditPayteller } from '@/lib/payteller-credit'

export const dynamic = 'force-dynamic'

// Poll target for the PAYTELLER hosted checkout. Re-verifies by our reference
// against their authenticated status endpoint and credits on success
// (idempotent). The account page calls this once when the player lands back
// from the checkout.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const reference = (searchParams.get('reference') ?? '').trim()
  if (!reference) {
    return NextResponse.json({ error: 'reference required' }, { status: 400 })
  }
  const result = await verifyAndCreditPayteller(reference)
  return NextResponse.json(result)
}
