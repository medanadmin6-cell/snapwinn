import { NextResponse } from 'next/server'
import { verifyAndCreditPaymulti } from '@/lib/paymulti-credit'

export const dynamic = 'force-dynamic'

/**
 * Deposit status poll — re-verifies against PayMulti's authenticated payment
 * endpoint and credits (once) on a confirmed success. Safe to call as often
 * as the client polls; every path through it is idempotent.
 */
export async function GET(request: Request) {
  const reference = new URL(request.url).searchParams.get('reference') ?? ''
  const result = await verifyAndCreditPaymulti(reference)
  return NextResponse.json(result)
}
