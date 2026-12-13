import {
  address,
  getBase58Decoder,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  signature,
  type Address,
  type Signature,
  type Transaction,
  type TransactionMessageBytesBase64,
} from '@solana/kit'
import type { Client, useMobileWallet } from '@wallet-ui/react-native-kit'
import { buildSwap, devnetTest, type Amount, type Offer } from './transactions.ts'

type Wallet = Pick<ReturnType<typeof useMobileWallet>, 'account' | 'chain' | 'client' | 'signAndSendTransactions'>
export async function timed<T>(work: (signal: AbortSignal) => Promise<T>, ms = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await work(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

export async function execute(wallet: Wallet, mint: string, score: number, amount: Amount, offer?: Offer) {
  const { account, chain, client } = wallet
  if (!account) throw new Error('Connect a wallet before signing.')
  if (chain !== 'solana:devnet' && chain !== 'solana:mainnet') throw new Error('Unsupported wallet network.')
  const devnet = chain === 'solana:devnet'
  if (!devnet && !offer) throw new Error('Review a mainnet quote before signing.')
  const payer = account.address
  const { tx, slot } = await timed(async (abortSignal) => {
    const opts = { abortSignal }
    const balance = await client.rpc.getBalance(payer, { commitment: 'confirmed' }).send(opts)
    const funding = `Insufficient SOL. Fund ${devnet ? 'this devnet wallet with test SOL' : 'this mainnet wallet'} for the amount and fees.`
    if (balance.value <= BigInt(amount)) throw new Error(funding)
    const tx = devnet
      ? devnetTest(
          payer,
          amount,
          address(mint),
          score,
          (await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send(opts)).value,
        )
      : await buildSwap(offer!, payer, address(mint), amount)
    const { slot } = await preflight(client, tx, balance.value, BigInt(amount), funding, abortSignal)
    return { tx, slot }
  })
  if (!devnet && Date.now() >= offer!.expires) throw new Error('Quote expired. Request a new quote.')
  return send(wallet, tx, slot)
}

export async function preflight(
  client: Client,
  tx: Transaction,
  solBalance: bigint,
  spendLamports: bigint,
  funding: string,
  abortSignal: AbortSignal,
  accounts?: Address[],
) {
  const opts = { abortSignal }
  const fee = await client.rpc
    .getFeeForMessage(getBase64Decoder().decode(tx.messageBytes) as TransactionMessageBytesBase64, {
      commitment: 'confirmed',
    })
    .send(opts)
  if (fee.value === null) throw new Error('Transaction expired. Start again for a fresh blockhash.')
  if (solBalance < spendLamports + fee.value) throw new Error(funding)
  const wire = getBase64EncodedWireTransaction(tx)
  const config = { encoding: 'base64', commitment: 'confirmed', sigVerify: false } as const
  const sim = accounts
    ? await client.rpc
        .simulateTransaction(wire, { ...config, accounts: { addresses: accounts, encoding: 'base64' } })
        .send(opts)
    : await client.rpc.simulateTransaction(wire, config).send(opts)
  if (sim.value.err) {
    if (
      /insufficient|rent/i.test(String(sim.value.err)) ||
      sim.value.logs?.some((l) => /insufficient|not enough/i.test(l))
    )
      throw new Error(funding)
    throw new Error('The transaction failed simulation. Nothing was sent. Check the network or refresh the quote.')
  }
  return { slot: sim.context.slot, fee: fee.value, accounts: 'accounts' in sim.value ? sim.value.accounts : undefined }
}

export async function send(wallet: Wallet, tx: Transaction, slot: bigint) {
  // This hook reauthorizes via MWA transact, then calls wallet.signAndSendTransactions.
  return signature(getBase58Decoder().decode(await wallet.signAndSendTransactions(tx, slot)))
}

export async function confirmation(client: Client, sig: Signature) {
  try {
    return await timed(async (abortSignal) => {
      while (!abortSignal.aborted) {
        const {
          value: [status],
        } = await client.rpc.getSignatureStatuses([sig], { searchTransactionHistory: true }).send({ abortSignal })
        if (status?.err) return 'Failed on-chain'
        if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized')
          return 'Confirmed on-chain'
        await new Promise((resolve) => setTimeout(resolve, 1400))
      }
      return 'Not yet confirmed. Check Explorer before retrying.'
    }, 18000)
  } catch {
    return 'Confirmation unavailable. Check Explorer before retrying.'
  }
}
