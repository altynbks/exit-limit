import { formatError } from '../../utils/format-error.ts'

export class WalletSaleError extends Error {
  constructor(cause: unknown) {
    super(walletRequestMessage(cause) ?? 'No transaction signature returned. Check wallet activity before retrying.', {
      cause,
    })
  }
}

export function walletRequestMessage(error: unknown) {
  const message = formatError(error)
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''

  switch (code) {
    case '-1':
      return 'Wallet authorization failed (MWA -1). Disconnect and reconnect your wallet.'
    case '-2':
    case '-32602':
      return `The wallet reported an invalid transaction request (MWA ${code}). Prepare a new sale.`
    case '-3':
      if (/blockhash|transaction expired/i.test(message)) {
        return 'The transaction expired in the wallet (MWA -3). Prepare a new sale.'
      }
      if (message && !/^(?:wallet request declined|(?:user )?(?:declined|rejected)(?: the request)?|not signed|unknown error occurred)[.! ]*$/i.test(message)) {
        return `The wallet did not sign the transaction (MWA -3). Wallet message: ${message.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 240)}`
      }
      return 'The wallet did not sign the transaction (MWA -3). Check the message in your wallet.'
    case '-4':
      return 'The wallet could not confirm submission (MWA -4). Check wallet activity before retrying.'
    case '-7':
      return 'The wallet does not support the requested Solana network (MWA -7).'
    case '-100':
      return 'The wallet could not verify the app (MWA -100).'
    case 'ERROR_ASSOCIATION_CANCELLED':
      return 'The wallet connection was closed before it finished opening.'
    case 'ERROR_SESSION_CLOSED':
    case 'ERROR_SESSION_TIMEOUT':
      return 'The wallet session ended without a result. Check wallet activity before retrying.'
    case 'ERROR_WALLET_NOT_FOUND':
      return 'No compatible Android wallet found. Install one that supports Solana Mobile Wallet Adapter.'
  }
  if (/authorization failed|not authorized/i.test(message)) {
    return 'Wallet authorization failed. Disconnect and reconnect your wallet.'
  }
  if (/blockhash not found|transaction expired/i.test(message)) {
    return 'The transaction expired. Prepare a new sale.'
  }
  if (/cancel|declin|reject|not signed|not sign all/i.test(message)) {
    return 'The wallet did not approve the request. Check the message in your wallet.'
  }
}
