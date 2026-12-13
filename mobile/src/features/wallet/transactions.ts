import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getStructEncoder,
  getTransactionDecoder,
  getU32Encoder,
  getU64Encoder,
  getUtf8Encoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type BlockhashLifetimeConstraint,
} from '@solana/kit'

export const amounts = [1_000_000, 5_000_000, 10_000_000] as const
export type Amount = (typeof amounts)[number]
export const sol = (amount: Amount) => `${amount / 1e9} SOL`
export const WSOL = 'So11111111111111111111111111111111111111112'
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const JUPITER = 'https://api.jup.ag/swap/v1'
const jupiterProgram = address('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4')
const system = address('11111111111111111111111111111111')
const memo = address('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
const transfer = getStructEncoder([
  ['instruction', getU32Encoder()],
  ['lamports', getU64Encoder()],
])

export function devnetTest(
  payer: Address,
  amount: Amount,
  mint: Address,
  score: number,
  lifetime: BlockhashLifetimeConstraint,
) {
  return compileTransaction(
    pipe(
      createTransactionMessage({ version: 'legacy' }),
      (msg) => setTransactionMessageFeePayer(payer, msg),
      (msg) => setTransactionMessageLifetimeUsingBlockhash(lifetime, msg),
      (msg) =>
        appendTransactionMessageInstructions(
          [
            {
              programAddress: system,
              accounts: [
                { address: payer, role: AccountRole.WRITABLE_SIGNER },
                { address: payer, role: AccountRole.WRITABLE },
              ],
              data: transfer.encode({ instruction: 2, lamports: BigInt(amount) }),
            },
            {
              programAddress: memo,
              data: getUtf8Encoder().encode(`Verified via CoinGecko LongTail Scanner: ${mint} Score ${score}`),
            },
          ],
          msg,
        ),
    ),
  )
}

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
export type Offer = { quote: Quote; expires: number; decimals: number }

export function checkQuote(q: Quote, mint: Address, amount: Amount) {
  return checkRoute(q, WSOL, mint, String(amount))
}

function checkRoute(q: Quote, input: string, output: string, amount: string) {
  if (
    q?.inputMint !== input ||
    q.outputMint !== output ||
    q.inAmount !== amount ||
    q.swapMode !== 'ExactIn' ||
    q.slippageBps !== 50 ||
    !Array.isArray(q.routePlan) ||
    !q.routePlan.length ||
    ![q.outAmount, q.otherAmountThreshold].every((v) => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v)) ||
    BigInt(q.otherAmountThreshold) > BigInt(q.outAmount) ||
    BigInt(q.otherAmountThreshold) < (BigInt(q.outAmount) * 9950n) / 10000n
  )
    throw new Error('Jupiter did not return a matching 0.5% slippage quote. Request a new quote.')
  return q
}

async function request(path: string, body?: object) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const res = await fetch(`${JUPITER}/${path}`, {
      signal: controller.signal,
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    if (!res.ok)
      throw new Error(
        `Jupiter could not ${body ? 'build the swap' : 'quote this route'} (HTTP ${res.status}). Try again later.`,
      )
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function getQuote(mint: Address, amount: Amount) {
  if (mint === WSOL) throw new Error('Choose a token other than wrapped SOL for a SOL swap.')
  return checkQuote(
    await request(`quote?inputMint=${WSOL}&outputMint=${mint}&amount=${amount}&slippageBps=50&swapMode=ExactIn`),
    mint,
    amount,
  )
}

export async function buildSwap(offer: Offer, payer: Address, mint: Address, amount: Amount) {
  return buildRoute(offer, payer, WSOL, mint, String(amount))
}

export async function getExitQuote(mint: Address, amount: bigint): Promise<Offer> {
  if (amount <= 0n || mint === USDC) throw new Error('Choose a nonzero token position.')
  const expires = Date.now() + 30000
  const quote = await request(
    `quote?inputMint=${mint}&outputMint=${USDC}&amount=${amount}&slippageBps=50&swapMode=ExactIn`,
  )
  return { quote: checkRoute(quote, mint, USDC, String(amount)), expires, decimals: 6 }
}

export function buildExit(offer: Offer, payer: Address, mint: Address, amount: bigint) {
  return buildRoute(offer, payer, mint, USDC, String(amount))
}

async function buildRoute(offer: Offer, payer: Address, input: string, output: string, amount: string) {
  if (Date.now() >= offer.expires) throw new Error('Quote expired. Request a new quote.')
  const quote = checkRoute(offer.quote, input, output, amount)
  const body = await request('swap', {
    quoteResponse: quote,
    userPublicKey: payer,
    wrapAndUnwrapSol: true,
    dynamicComputeUnitLimit: true,
    prioritizationFeeLamports: { priorityLevelWithMaxLamports: { priorityLevel: 'medium', maxLamports: 10000 } },
  })
  if (typeof body?.swapTransaction !== 'string' || body.simulationError)
    throw new Error('Jupiter could not build this swap. Request a new quote.')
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
