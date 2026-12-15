import {
  getBase58Decoder,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageCodec,
  signature,
  type Address,
  type Signature,
  type Transaction,
  type TransactionMessageBytesBase64,
} from '@solana/kit'
import type { Client, useMobileWallet } from '@wallet-ui/react-native-kit'
import { WalletSaleError } from './errors.ts'
import { reviewedMessageDifference } from './reviewed-message.ts'

type Wallet = Pick<
  ReturnType<typeof useMobileWallet>,
  'account' | 'chain' | 'client' | 'signTransactions' | 'signAndSendTransactions'
>
export async function timed<T>(work: (signal: AbortSignal) => Promise<T>, ms = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await work(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

export async function preflight(
  client: Client,
  tx: Transaction,
  solBalance: bigint,
  funding: string,
  abortSignal: AbortSignal,
  accounts: Address[],
) {
  const opts = { abortSignal }
  const { context, value: lifetime } = await client.rpc.getLatestBlockhash({ commitment: 'finalized' }).send(opts)
  const codec = getCompiledTransactionMessageCodec()
  const message = codec.decode(tx.messageBytes)
  // Change only the blockhash. The instructions, accounts and lookup tables remain those from Jupiter.
  const freshTx: Transaction = {
    ...tx,
    messageBytes: codec.encode({ ...message, lifetimeToken: lifetime.blockhash }) as Transaction['messageBytes'],
  }
  const fee = await client.rpc
    .getFeeForMessage(getBase64Decoder().decode(freshTx.messageBytes) as TransactionMessageBytesBase64, {
      commitment: 'confirmed',
    })
    .send(opts)
  if (fee.value === null) throw new Error('Transaction expired. Start again for a fresh blockhash.')
  if (solBalance < fee.value) throw new Error(funding)
  const wire = getBase64EncodedWireTransaction(freshTx)
  const config = { encoding: 'base64', commitment: 'confirmed', sigVerify: false } as const
  const sim = await client.rpc
    .simulateTransaction(wire, { ...config, accounts: { addresses: accounts, encoding: 'base64' } })
    .send(opts)
  if (sim.value.err) {
    if (
      /insufficient|rent/i.test(String(sim.value.err)) ||
      sim.value.logs?.some((l) => /insufficient|not enough/i.test(l))
    )
      throw new Error(funding)
    throw new Error('The transaction failed simulation. Nothing was sent. Check the network or refresh the quote.')
  }
  return {
    tx: freshTx,
    slot: context.slot,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    fee: fee.value,
    accounts: sim.value.accounts,
  }
}

export async function send(
  wallet: Wallet,
  tx: Transaction,
  slot: bigint,
  expires = Infinity,
  validateSigned: (signedTx: Transaction) => Promise<void>,
) {
  if (wallet.chain !== 'solana:mainnet') {
    throw new Error('Switch your wallet to mainnet before signing.')
  }
  if (!wallet.account || !(wallet.account.address in tx.signatures)) {
    throw new Error('Reconnect the wallet shown in the sale review before signing.')
  }
  let signedTx: Transaction
  try {
    signedTx = await wallet.signTransactions(tx)
  } catch (cause) {
    // Only a missing method permits a second handoff. A refusal ends this sale.
    if (!cause || typeof cause !== 'object' || !('code' in cause) || String(cause.code) !== '-32601') {
      throw new WalletSaleError(cause)
    }
    if (Date.now() >= expires) throw new Error('Quote expired. Prepare a new sale.')
    try {
      return signature(getBase58Decoder().decode(await wallet.signAndSendTransactions(tx, slot)))
    } catch (error) {
      throw new WalletSaleError(error)
    }
  }
  if (Date.now() >= expires) throw new Error('Quote expired during signing. Prepare a new sale.')
  if (!signedTx.signatures[wallet.account.address]) {
    throw new Error('The wallet returned the sale without your signature. Nothing was submitted.')
  }
  let difference: string | undefined
  try {
    difference = reviewedMessageDifference(tx, signedTx)
  } catch (cause) {
    throw new Error('The wallet returned an invalid sale transaction. Nothing was submitted.', { cause })
  }
  if (difference) {
    throw new Error(`The wallet changed the reviewed sale (${difference}). Nothing was submitted.`)
  }
  await validateSigned(signedTx)
  if (Date.now() >= expires) throw new Error('Quote expired during validation. Prepare a new sale.')
  try {
    return await timed((abortSignal) =>
      wallet.client.rpc
        .sendTransaction(getBase64EncodedWireTransaction(signedTx), {
          encoding: 'base64',
          preflightCommitment: 'confirmed',
          minContextSlot: slot,
          maxRetries: 3n,
        })
        .send({ abortSignal }),
    )
  } catch (cause) {
    const sig = getBase58Decoder().decode(signedTx.signatures[wallet.account.address]!)
    throw new Error(
      `Signed sale. RPC submission could not be confirmed. Check this signature before retrying: ${sig}`,
      { cause },
    )
  }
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
