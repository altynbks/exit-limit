import { isAddress } from '@solana/kit'

export const quickMints = {
  SOL: 'So11111111111111111111111111111111111111112',
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
}

export function mintFrom(input: string) {
  const text = input.trim()
  if (isAddress(text)) return text
  const pay = text.match(/^solana:([^?#]+)(?:\?([^#]*))?$/i)
  const explorer = text.match(
    /^https:\/\/(?:solscan\.io|explorer\.solana\.com)\/(?:token|address)\/([^/?#]+)\/?(?:[?#].*)?$/i,
  )
  try {
    const candidate = pay
      ? pay[2] === undefined
        ? pay[1]
        : new URLSearchParams(pay[2]).get('spl-token')
      : explorer?.[1]
    return candidate && isAddress(candidate) ? candidate : null
  } catch {
    return null
  }
}

type MarketValue = number | null
export type Scan = {
  token: { mint: string; name: string; symbol: string }
  price_usd: MarketValue
  liquidity_usd: MarketValue
  pool_age_seconds: MarketValue
  pool_address?: string
  mint_authority_active?: boolean | null
  freeze_authority_active?: boolean | null
  top_10_holders_percent?: MarketValue
  recent_trades?: { buys: number; sells: number } | null
  risk_score: number
  risk_level: 'LOW_RISK' | 'MEDIUM_RISK' | 'HIGH_RISK'
  warning_flags: string[]
}
export type Entry = Scan['token'] & { liquidity: MarketValue; pool?: string; time: number }

const marketValue = (value: unknown) =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)
const optionalAuthority = (value: unknown) => value == null || typeof value === 'boolean'
const tradeCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
export const plainText = (text: string) =>
  text.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\u200D\u20E3\uFE0F\u{E0020}-\u{E007F}]/gu, '').trim()

export const apiBase =
  process.env.EXPO_PUBLIC_API_BASE_URL?.trim().replace(/\/+$/, '') || 'https://scan-before-you-buy-api.onrender.com'

export async function fetchScan(mint: string): Promise<Scan> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${apiBase}/api/v1/scan/${mint}`, { signal: controller.signal })
    if (response.status === 404) throw new Error('Token not found. Check the mint and try again.')
    if (!response.ok) throw new Error('Scan service unavailable. Try again shortly.')
    const data = await response.json().catch(() => null)
    if (
      data?.token?.mint !== mint ||
      typeof data.token.name !== 'string' ||
      typeof data.token.symbol !== 'string' ||
      ![data.price_usd, data.liquidity_usd, data.pool_age_seconds].every(marketValue) ||
      !optionalAuthority(data.mint_authority_active) ||
      !optionalAuthority(data.freeze_authority_active) ||
      (data.top_10_holders_percent != null &&
        (!marketValue(data.top_10_holders_percent) || data.top_10_holders_percent > 100)) ||
      (data.recent_trades != null && (!tradeCount(data.recent_trades.buys) || !tradeCount(data.recent_trades.sells))) ||
      !Number.isInteger(data.risk_score) ||
      data.risk_score < 0 ||
      data.risk_score > 100 ||
      !['LOW_RISK', 'MEDIUM_RISK', 'HIGH_RISK'].includes(data.risk_level) ||
      !Array.isArray(data.warning_flags) ||
      !data.warning_flags.every((flag: unknown) => typeof flag === 'string') ||
      (data.pool_address !== undefined && typeof data.pool_address !== 'string')
    )
      throw new Error('The scan service returned an incomplete result')
    return data
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The scan timed out. Try again.')
    if (error instanceof TypeError) throw new Error('Could not reach the scan backend. Check the connection.')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export const recent = (entries: Entry[], entry: Entry) =>
  [entry, ...entries.filter((e) => e.mint !== entry.mint)].slice(0, 10)
export const isEntry = (e: Entry) =>
  e &&
  typeof e.mint === 'string' &&
  isAddress(e.mint) &&
  typeof e.symbol === 'string' &&
  typeof e.name === 'string' &&
  Number.isFinite(e.time) &&
  marketValue(e.liquidity) &&
  (e.pool === undefined || typeof e.pool === 'string')

export function liquidityChange(scan: Scan, previous: Entry) {
  if (scan.pool_address !== previous.pool) return 'Pool changed since last scan'
  if (scan.liquidity_usd === null || previous.liquidity === null) return 'No comparable liquidity on last scan'
  const change = scan.liquidity_usd - previous.liquidity
  return change === 0
    ? 'Liquidity unchanged vs last scan'
    : `${change > 0 ? '+' : '-'}${usd(Math.abs(change))} liquidity vs last scan`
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

export function poolAge(seconds: MarketValue) {
  if (seconds === null) return 'Unavailable'
  if (seconds < 60) return '<1 min'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr`
  return `${Math.floor(seconds / 86400)} d`
}
