import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signature,
} from '@solana/kit'
import { confirmation, execute } from '../src/features/wallet/execute.ts'
import {
  buildSwap,
  checkQuote,
  devnetTest,
  getExitQuote,
  tokenUnits,
  USDC,
  WSOL,
} from '../src/features/wallet/transactions.ts'

const payer = address(WSOL),
  mint = address('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
const lifetime = { blockhash: blockhash('11111111111111111111111111111111'), lastValidBlockHeight: 100n }
const amount = 10_000_000
const quote = {
  inputMint: WSOL,
  outputMint: mint,
  inAmount: String(amount),
  outAmount: '1000',
  otherAmountThreshold: '995',
  swapMode: 'ExactIn',
  slippageBps: 50,
  routePlan: [{}],
}

test('exit quotes preserve raw SPL amounts and reject a different quote direction', async (t) => {
  const raw = 9_007_199_254_740_999n
  let returnedMint = USDC
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const params = new URL(url).searchParams
    assert.equal(params.get('inputMint'), mint)
    assert.equal(params.get('outputMint'), USDC)
    assert.equal(params.get('amount'), String(raw))
    return Response.json({ ...quote, inputMint: mint, outputMint: returnedMint, inAmount: String(raw) })
  })
  assert.equal((await getExitQuote(mint, raw)).quote.outAmount, '1000')
  returnedMint = WSOL
  await assert.rejects(getExitQuote(mint, raw), /matching/)
})

test('devnet wire message contains only a self-transfer and the scanned verdict', () => {
  const tx = devnetTest(payer, amount, mint, 72, lifetime)
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  assert.equal(msg.version, 'legacy')
  assert.deepEqual(Object.keys(tx.signatures), [payer])
  assert.equal(msg.instructions.length, 2)
  const [transfer, memo] = msg.instructions
  assert.equal(msg.staticAccounts[transfer.programAddressIndex], '11111111111111111111111111111111')
  assert.deepEqual(Array.from(transfer.accountIndices ?? []), [0, 0])
  assert.equal(msg.staticAccounts[0], payer)
  const bytes = Buffer.from(transfer.data!)
  assert.equal(bytes.readUInt32LE(), 2)
  assert.equal(bytes.readBigUInt64LE(4), BigInt(amount))
  assert.equal(msg.staticAccounts[memo.programAddressIndex], 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
  assert.equal(Buffer.from(memo.data!).toString(), `Verified via CoinGecko LongTail Scanner: ${mint} Score 72`)
})

test('mainnet requires a current exact-input quote for the selected token, amount and minimum output', async () => {
  assert.equal(checkQuote(quote, mint, amount), quote)
  for (const edit of [
    { inAmount: '1' },
    { outputMint: payer },
    { otherAmountThreshold: '1' },
    { slippageBps: 100 },
    { routePlan: [] },
  ])
    assert.throws(() => checkQuote({ ...quote, ...edit }, mint, amount))
  await assert.rejects(buildSwap({ quote, expires: 0, decimals: 6 }, payer, mint, amount), /expired/)
  assert.equal(tokenUnits('1000100', 6), '1.0001')
})

const rpcValue = (value: unknown) => ({ send: async () => ({ value, context: { slot: 42n } }) })
test('requires funds, preflights, hands off once to MWA, and distinguishes rejection from submission', async () => {
  let funds = 0n,
    signCalls = 0,
    reject = false
  const wallet = {
    chain: 'solana:devnet',
    account: { address: payer },
    client: {
      rpc: {
        getBalance: () => rpcValue(funds),
        getLatestBlockhash: () => rpcValue(lifetime),
        getFeeForMessage: () => rpcValue(5000n),
        simulateTransaction: () => rpcValue({ err: null }),
      },
    },
    signAndSendTransactions: async (_tx: unknown, slot: bigint) => {
      assert.equal(slot, 42n)
      signCalls++
      if (reject) throw new Error('Wallet request declined')
      return new Uint8Array(64)
    },
  } as unknown as Parameters<typeof execute>[0]
  await assert.rejects(execute(wallet, mint, 72, amount), /Insufficient SOL/)
  assert.equal(signCalls, 0)
  funds = 100_000_000n
  await assert.rejects(execute({ ...wallet, chain: 'solana:mainnet' }, mint, 72, amount), /Review a mainnet quote/)
  assert.equal(await execute(wallet, mint, 72, amount), '1'.repeat(64))
  assert.equal(signCalls, 1)
  reject = true
  await assert.rejects(execute(wallet, mint, 72, amount), /declined/)
  assert.equal(signCalls, 2)
})

test('reports confirmation only if the cluster returned a successful status', async () => {
  const sig = signature('1'.repeat(64))
  for (const [err, expected] of [
    [null, 'Confirmed on-chain'],
    ['InstructionError', 'Failed on-chain'],
  ] as const) {
    const client = {
      rpc: { getSignatureStatuses: () => rpcValue([{ err, confirmationStatus: 'confirmed' }]) },
    } as unknown as Parameters<typeof confirmation>[0]
    assert.equal(await confirmation(client, sig), expected)
  }
})

test('Jupiter build uses the reviewed quote and only accepts a swap for the connected payer', async (t) => {
  const tx = compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (msg) => setTransactionMessageFeePayer(payer, msg),
      (msg) => setTransactionMessageLifetimeUsingBlockhash(lifetime, msg),
      (msg) =>
        appendTransactionMessageInstruction(
          { programAddress: address('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4') },
          msg,
        ),
    ),
  )
  const offer = { quote, expires: Date.now() + 30000, decimals: 6 }
  let requestBody: Record<string, unknown> = {}
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.jup.ag/swap/v1/swap')
    assert.equal(init.method, 'POST')
    requestBody = JSON.parse(String(init.body))
    return Response.json({ swapTransaction: getBase64EncodedWireTransaction(tx) })
  })
  assert.deepEqual((await buildSwap(offer, payer, mint, amount)).messageBytes, tx.messageBytes)
  assert.deepEqual(requestBody.quoteResponse, quote)
  assert.equal(requestBody.userPublicKey, payer)
  await assert.rejects(buildSwap(offer, mint, mint, amount), /Unexpected Jupiter transaction/)
})
