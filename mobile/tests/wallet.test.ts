import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AccountRole,
  address,
  appendTransactionMessageInstruction,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageCodec,
  getCompiledTransactionMessageDecoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signature,
} from '@solana/kit'
import { confirmation, preflight, send } from '../src/features/wallet/execute.ts'
import { reviewedMessageDifference } from '../src/features/wallet/reviewed-message.ts'
import { buildExit, getExitQuote, tokenUnits, USDC } from '../src/features/wallet/transactions.ts'

process.env.EXPO_PUBLIC_API_BASE_URL = 'https://exit-limit.example'
const payer = address('So11111111111111111111111111111111111111112')
const mint = address('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN')
const lifetime = { blockhash: blockhash('11111111111111111111111111111111'), lastValidBlockHeight: 100n }
const amount = 9_007_199_254_740_999n
const quote = {
  inputMint: mint,
  outputMint: USDC,
  inAmount: String(amount),
  outAmount: '1000',
  otherAmountThreshold: '995',
  swapMode: 'ExactIn',
  slippageBps: 50,
  routePlan: [{}],
}
const proof = 'a'.repeat(43)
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

test('exit quotes preserve raw SPL amounts and reject mismatched routes', async (t) => {
  let response = quote
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const request = new URL(url)
    assert.equal(request.pathname, '/api/v1/exit/quote')
    assert.equal(request.searchParams.get('mint'), mint)
    assert.equal(request.searchParams.get('amount'), String(amount))
    return Response.json({ quote: JSON.stringify(response), until: String(Math.floor(Date.now() / 1000) + 30), proof })
  })
  assert.deepEqual((await getExitQuote(mint, amount)).quote, quote)
  assert.equal(tokenUnits('1000100', 6), '1.0001')
  for (const edit of [
    { inAmount: '1' },
    { outputMint: payer },
    { otherAmountThreshold: '1' },
    { slippageBps: 100 },
    { routePlan: [] },
  ]) {
    response = { ...quote, ...edit }
    await assert.rejects(getExitQuote(mint, amount), /matching/)
  }
})

const rpcValue = (value: unknown) => ({ send: async () => ({ value, context: { slot: 42n } }) })
test('checks fee funding and simulation before the explicit MWA handoff', async () => {
  let signCalls = 0
  let submitCalls = 0
  let walletError: { code: number; message: string } | undefined
  let walletTxOverride: typeof tx | undefined
  let simulationError: string | null = null
  const latest = { blockhash: blockhash(payer), lastValidBlockHeight: 200n }
  let simulatedWire: string | undefined
  const wallet = {
    chain: 'solana:mainnet',
    account: { address: payer },
    client: {
      rpc: {
        getLatestBlockhash: () => ({ send: async () => ({ value: latest, context: { slot: 40n } }) }),
        getFeeForMessage: () => rpcValue(5000n),
        sendTransaction: (wire: string, config: Record<string, unknown>) => {
          submitCalls++
          assert.equal(config.encoding, 'base64')
          assert.equal(config.preflightCommitment, 'confirmed')
          assert.equal(config.minContextSlot, 40n)
          assert.equal(config.maxRetries, 3n)
          assert.notEqual(wire, undefined)
          return { send: async () => '1'.repeat(64) }
        },
        simulateTransaction: (wire: string) => {
          simulatedWire = wire
          return rpcValue({ err: simulationError })
        },
      },
    },
    signTransactions: async (prepared: typeof tx) => {
      assert.equal(getBase64EncodedWireTransaction(prepared), simulatedWire)
      signCalls++
      if (walletError) throw walletError
      const result = walletTxOverride ?? prepared
      return { ...result, signatures: { ...result.signatures, [payer]: new Uint8Array(64).fill(1) } }
    },
  } as unknown as Parameters<typeof send>[0]
  const check = (balance: bigint) =>
    preflight(wallet.client, tx, balance, 'Insufficient SOL', new AbortController().signal, [mint])
  await assert.rejects(check(0n), /Insufficient SOL/)
  simulationError = 'InstructionError'
  await assert.rejects(check(5000n), /failed simulation/)
  simulationError = null
  const { tx: prepared, slot, fee } = await check(5000n)
  assert.equal(fee, 5000n)
  const decoder = getCompiledTransactionMessageDecoder()
  assert.deepEqual(decoder.decode(prepared.messageBytes), {
    ...decoder.decode(tx.messageBytes),
    lifetimeToken: latest.blockhash,
  })
  assert.equal(signCalls, 0)
  await assert.rejects(
    send({ ...wallet, chain: 'solana:devnet' }, prepared, slot, Infinity, async () => {}),
    /mainnet/,
  )
  assert.equal(await send(wallet, prepared, slot, Infinity, async () => {}), '1'.repeat(64))
  assert.equal(signCalls, 1)
  assert.equal(submitCalls, 1)
  const codec = getCompiledTransactionMessageCodec()
  const message = codec.decode(prepared.messageBytes)
  if (message.version !== 0) throw new Error('Expected a v0 message in the fixture.')
  walletTxOverride = {
    ...prepared,
    lifetimeConstraint: tx.lifetimeConstraint,
    messageBytes: codec.encode({
      ...message,
      header: { ...message.header, numReadonlyNonSignerAccounts: message.header.numReadonlyNonSignerAccounts + 1 },
      staticAccounts: [...message.staticAccounts, address('ComputeBudget111111111111111111111111111111')],
      instructions: [
        ...message.instructions,
        {
          programAddressIndex: message.staticAccounts.length,
          accountIndices: [],
          data: new Uint8Array([2, 0, 0, 0, 0]),
        },
        {
          programAddressIndex: message.staticAccounts.length,
          accountIndices: [],
          data: new Uint8Array([2, 16, 39, 0, 0]),
        },
      ],
    }) as typeof prepared.messageBytes,
  }
  assert.equal(await send(wallet, prepared, slot, Infinity, async () => {}), '1'.repeat(64))
  assert.equal(submitCalls, 2)
  walletTxOverride = undefined
  for (const [code, expected] of [
    [-1, /authorization failed \(MWA -1\)/],
    [-3, /did not sign the transaction \(MWA -3\)/],
    [-4, /Check wallet activity before retrying/],
  ] as const) {
    walletError = { code, message: 'Wallet request declined' }
    await assert.rejects(
      send(wallet, prepared, slot, Infinity, async () => {}),
      expected,
    )
  }
  assert.equal(signCalls, 5)
  assert.equal(submitCalls, 2)
})

test('accepts Phantom read-only assertions and rejects changes to the reviewed swap', () => {
  const compute = address('ComputeBudget111111111111111111111111111111')
  const lighthouse = address('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')
  const destination = { address: address(USDC), role: AccountRole.WRITABLE }
  const swap = {
    programAddress: address('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'),
    accounts: [destination],
    data: new Uint8Array([42]),
  }
  const guard = {
    programAddress: lighthouse,
    accounts: [{ ...destination, role: AccountRole.READONLY }],
    data: new Uint8Array([6, 0, 0]),
  }
  const limit = { programAddress: compute, data: new Uint8Array([2, 0xa0, 0x86, 1, 0]) }
  const base = pipe(
    createTransactionMessage({ version: 0 }),
    (msg) => setTransactionMessageFeePayer(payer, msg),
    (msg) => setTransactionMessageLifetimeUsingBlockhash(lifetime, msg),
  )
  const reviewed = compileTransaction(appendTransactionMessageInstructions([limit, swap], base))
  const signed = compileTransaction(appendTransactionMessageInstructions([swap, limit, guard], base))
  assert.equal(reviewedMessageDifference(reviewed, signed), undefined)
  for (const instructions of [
    [{ ...swap, data: new Uint8Array([43]) }, limit, guard],
    [{ ...swap, accounts: [{ ...destination, role: AccountRole.READONLY }] }, limit, guard],
    [swap, limit, { ...guard, data: new Uint8Array([0, 0, 0]) }],
    [swap, limit, { ...guard, accounts: [{ ...guard.accounts[0], address: mint }] }],
  ]) {
    assert.ok(
      reviewedMessageDifference(reviewed, compileTransaction(appendTransactionMessageInstructions(instructions, base))),
    )
  }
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

test('builds only the current reviewed exit quote for the connected payer', async (t) => {
  const wire = JSON.stringify(quote)
  const offer = { quote, wire, until: String(Math.floor(Date.now() / 1000) + 30), proof, expires: Date.now() + 30000 }
  let requestBody: Record<string, unknown> = {}
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://exit-limit.example/api/v1/exit/swap')
    assert.equal(init.method, 'POST')
    requestBody = JSON.parse(String(init.body))
    return Response.json({
      swapTransaction: getBase64EncodedWireTransaction(tx),
      simulationError: { InstructionError: [0, 'Custom'] },
    })
  })
  await assert.rejects(buildExit({ ...offer, expires: 0 }, payer, mint, amount), /expired/)
  assert.deepEqual((await buildExit(offer, payer, mint, amount)).messageBytes, tx.messageBytes)
  assert.equal(requestBody.quoteResponse, wire)
  assert.equal(requestBody.proof, proof)
  assert.equal(requestBody.userPublicKey, payer)
  await assert.rejects(buildExit(offer, mint, mint, amount), /Unexpected Jupiter transaction/)
})
