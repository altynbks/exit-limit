import { isAddress, type Address } from '@solana/kit'
import { apiUrl } from '../../utils/api'
import { timed } from '../wallet/execute'

type MarketValue = number | null
type Market = {
  token: { mint: string; name: string; symbol: string }
  price_usd: MarketValue
  usdc_price_usd: MarketValue
  liquidity_usd: MarketValue
  pools_unavailable: boolean
  fetched_at: string
}

const marketValue = (value: unknown): value is MarketValue =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)

export const plainText = (text: string) =>
  text.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\u200D\u20E3\uFE0F\u{E0020}-\u{E007F}]/gu, '').trim()

export async function fetchMarket(mint: Address): Promise<Market | null> {
  return timed(async (signal) => {
    const response = await fetch(apiUrl(`market/${mint}`), { signal })
    if (response.status === 404 && (await response.json().catch(() => null))?.error === 'Token not found') return null
    if (!response.ok) throw new Error('CoinGecko market data unavailable.')
    const data = await response.json()
    if (
      data?.token?.mint !== mint ||
      typeof data.token.name !== 'string' ||
      typeof data.token.symbol !== 'string' ||
      ![data.price_usd, data.usdc_price_usd, data.liquidity_usd].every(marketValue) ||
      typeof data.pools_unavailable !== 'boolean' ||
      !Number.isFinite(Date.parse(data.fetched_at))
    ) {
      throw new Error('The market service returned incomplete data.')
    }
    return data
  })
}

type Snapshot = {
  observed_at: string
  price_usd: number
  usdc_price_usd: number
  pools: { address: string; reserve_usd: number }[]
}

export type Liquidity = {
  latest: Snapshot | null
  baseline: Snapshot | null
  reserve_change_pct: number | null
  alerts_enabled: boolean
  state: 'collecting' | 'pool_changed' | 'observed' | 'deteriorating' | 'stale'
}

function isSnapshot(value: unknown): value is Snapshot | null {
  if (value === null) return true
  const point = value as Partial<Snapshot> | undefined
  return (
    !!point &&
    typeof point.observed_at === 'string' &&
    Number.isFinite(Date.parse(point.observed_at)) &&
    typeof point.price_usd === 'number' &&
    marketValue(point.price_usd) &&
    typeof point.usdc_price_usd === 'number' &&
    marketValue(point.usdc_price_usd) &&
    Array.isArray(point.pools) &&
    point.pools.length > 0 &&
    point.pools.every(
      (pool) =>
        pool &&
        typeof pool.address === 'string' &&
        isAddress(pool.address) &&
        typeof pool.reserve_usd === 'number' &&
        marketValue(pool.reserve_usd),
    )
  )
}

export async function fetchLiquidity(mint: Address): Promise<Liquidity | null> {
  return timed(async (signal) => {
    const response = await fetch(apiUrl(`liquidity/${mint}`), { signal })
    if (response.status === 404 && (await response.json().catch(() => null))?.error === 'Mint is not monitored')
      return null
    if (!response.ok) throw new Error('CoinGecko reserve history unavailable.')
    const data = await response.json()
    if (
      !['collecting', 'pool_changed', 'observed', 'deteriorating', 'stale'].includes(data?.state) ||
      typeof data.alerts_enabled !== 'boolean' ||
      !isSnapshot(data.latest) ||
      !isSnapshot(data.baseline) ||
      !(data.reserve_change_pct === null || Number.isFinite(data.reserve_change_pct))
    ) {
      throw new Error('The history service returned incomplete data.')
    }
    return data
  })
}

export function usd(value: MarketValue, price = false) {
  if (value === null) return 'Unavailable'
  if (value > 0 && value < 0.000001) return `$${value.toExponential(2)}`
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: price && value < 1 ? 8 : 2,
  }).format(value)
}
