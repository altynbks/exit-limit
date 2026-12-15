import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getBase64Encoder,
  getProgramDerivedAddress,
  getU64Decoder,
  type Address,
} from '@solana/kit'
import type { Client } from '@wallet-ui/react-native-kit'
import { timed } from '../wallet/execute'

const tokenProgram = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const associatedTokenProgram = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const encoder = getAddressEncoder()

export function splAmount(
  account: { data: readonly [string, 'base64']; owner: Address },
  mint: Address,
  owner: Address,
) {
  const bytes = getBase64Encoder().encode(account.data[0])
  const decoder = getAddressDecoder()
  if (
    bytes.length !== 165 ||
    account.owner !== tokenProgram ||
    decoder.decode(bytes, 0) !== mint ||
    decoder.decode(bytes, 32) !== owner ||
    bytes[108] !== 1
  ) {
    throw new Error('Could not verify the transaction’s SPL token accounts.')
  }
  return getU64Decoder().decode(bytes, 64)
}

export type Position = { mint: Address; account: Address; raw: bigint; decimals: number }

export async function tokenAccount(owner: Address, mint: Address) {
  const [account] = await getProgramDerivedAddress({
    programAddress: associatedTokenProgram,
    seeds: [encoder.encode(owner), encoder.encode(tokenProgram), encoder.encode(mint)],
  })
  return account
}

export async function readPositions(client: Client, owner: Address): Promise<Position[]> {
  const { value } = await timed(async (abortSignal) => {
    const genesis = await client.rpc.getGenesisHash().send({ abortSignal })
    if (genesis !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d') {
      throw new Error('The app is connected to the wrong Solana network.')
    }
    return client.rpc
      .getTokenAccountsByOwner(
        owner,
        { programId: tokenProgram },
        {
          commitment: 'confirmed',
          encoding: 'jsonParsed',
        },
      )
      .send({ abortSignal })
  })
  const positions = value.map(async ({ pubkey, account }): Promise<Position | undefined> => {
    if (typeof account.data !== 'object' || !('parsed' in account.data)) return
    const { mint, tokenAmount, state, owner: tokenOwner } = account.data.parsed.info
    if (account.owner !== tokenProgram || tokenOwner !== owner || state !== 'initialized' || tokenAmount.amount === '0')
      return
    const mintAddress = address(mint)
    if (pubkey !== (await tokenAccount(owner, mintAddress))) return
    return { mint: mintAddress, account: pubkey, raw: BigInt(tokenAmount.amount), decimals: tokenAmount.decimals }
  })
  return (await Promise.all(positions)).filter((position) => position !== undefined)
}

export function exitEstimate(amount: bigint, decimals: number, expected: string, price: number, usdcPrice: number) {
  const referenceUSD = (Number(amount) / 10 ** decimals) * price
  const quoteUSD = (Number(expected) / 1e6) * usdcPrice
  if (!Number.isFinite(referenceUSD) || referenceUSD <= 0 || !Number.isFinite(quoteUSD) || quoteUSD <= 0) return
  return { referenceUSD, quoteUSD, gap: (1 - quoteUSD / referenceUSD) * 100 }
}
