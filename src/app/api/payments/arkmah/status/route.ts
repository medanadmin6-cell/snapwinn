import { NextResponse } from 'next/server'
import { verifyAndCreditArkmah } from '@/lib/arkmah-credit'

export const dynamic = 'force-dynamic'

/**
 * Deposit status poll — re-verifies against Arkmah's authenticated status
 * endpoint and credits (once) on a confirmed success. Safe to call as often
 * as the client polls; every path through it is idempotent.
 */
export async function GET(request: Request) {
  const reference = new URL(request.url).searchParams.get('reference') ?? ''
  const result = await verifyAndCreditArkmah(reference)
  return NextResponse.json(result)
}
