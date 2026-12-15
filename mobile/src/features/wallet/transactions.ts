import {
  address,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Address,
} from '@solana/kit'
import { apiUrl } from '../../utils/api.ts'

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const jupiterProgram = address('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
export const slippageBps = 50

type Quote = {
  inputMint: string
  outputMint: string
  inAmount: string
  outAmount: string
  otherAmountThreshold: string
  slippageBps: number
  swapMode: string
  routePlan: unknown[]
}
export type Offer = { quote: Quote; wire: string; until: string; proof: string; expires: number }

function checkQuote(q: Quote, mint: Address, raw: bigint) {
  if (
    q?.inputMint !== mint ||
    q.outputMint !== USDC ||
    q.inAmount !== String(raw) ||
    q.swapMode !== 'ExactIn' ||
    q.slippageBps !== slippageBps ||
    !Array.isArray(q.routePlan) ||
    !q.routePlan.length ||
    ![q.outAmount, q.otherAmountThreshold].every((v) => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v)) ||
    BigInt(q.otherAmountThreshold) > BigInt(q.outAmount) ||
    BigInt(q.otherAmountThreshold) < (BigInt(q.outAmount) * 9950n) / 10000n
  ) {
    throw new Error('Jupiter did not return a matching 0.5% slippage quote. Request a new quote.')
  }
  return q
}

async function request(path: string, body?: object) {
  const url = apiUrl(`exit/${path}`)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      if (res.status === 404 && data === null) {
        throw new Error('The server does not support exit quotes yet. Update the Exit Limit backend.')
      }
      throw new Error(typeof data?.error === 'string' ? data.error : 'The exit quote service is unavailable.')
    }
    return data
  } finally {
    clearTimeout(timer)
  }
}

export async function getExitQuote(mint: Address, amount: bigint): Promise<Offer> {
  if (amount <= 0n || mint === USDC) throw new Error('Choose a nonzero token position.')
  const localExpiry = Date.now() + 30_000
  const data = await request(`quote?mint=${mint}&amount=${amount}`)
  if (
    typeof data?.quote !== 'string' ||
    typeof data.until !== 'string' ||
    !/^\d{10}$/.test(data.until) ||
    typeof data.proof !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(data.proof)
  ) {
    throw new Error('The exit service returned an incomplete quote.')
  }
  const { quote: wire, until, proof } = data
  const expires = Math.min(localExpiry, Number(until) * 1000)
  if (Date.now() >= expires) throw new Error('Quote expired. Request a new quote.')
  return { quote: checkQuote(JSON.parse(wire), mint, amount), wire, until, proof, expires }
}

export async function buildExit(offer: Offer, payer: Address, mint: Address, raw: bigint) {
  if (Date.now() >= offer.expires) throw new Error('Quote expired. Prepare a new sale.')
  checkQuote(offer.quote, mint, raw)
  const body = await request('swap', {
    quoteResponse: offer.wire,
    userPublicKey: payer,
    until: offer.until,
    proof: offer.proof,
  })
  // Jupiter can return an unsigned transaction alongside a simulationError.
  // Never discard that transaction before our own payer-aware RPC preflight:
  // it checks the actual wallet balance and validates the exact token deltas.
  // The wallet is only opened after that local preflight succeeds.
  if (typeof body?.swapTransaction !== 'string') {
    throw new Error('Jupiter could not build this swap. Request a new quote.')
  }
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(body.swapTransaction))
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  if (
    message.version !== 0 ||
    message.staticAccounts[0] !== payer ||
    Object.keys(tx.signatures).length !== 1 ||
    tx.signatures[payer] !== null ||
    !message.instructions.some((i) => message.staticAccounts[i.programAddressIndex] === jupiterProgram)
  ) {
    throw new Error('Unexpected Jupiter transaction. Nothing was sent.')
  }
  return tx
}

export function tokenUnits(raw: string, decimals: number) {
  if (!decimals) return raw
  const digits = raw.padStart(decimals + 1, '0')
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`.replace(/0+$/, '').replace(/\.$/, '')
}
