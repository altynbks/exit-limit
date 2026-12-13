import { useQuery } from '@tanstack/react-query'
import { address, type Address } from '@solana/kit'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Action, CopyAddress } from '../../components/terminal'
import { ellipsify } from '../../utils/ellipsify'
import { useNetwork } from '../network/use-network'
import { fetchScan, plainText, quickMints, usd } from '../scan/model'
import { c, s } from '../scan/theme'
import { confirmation, preflight, send, timed } from '../wallet/execute'
import { buildExit, getExitQuote, tokenUnits, USDC, type Offer } from '../wallet/transactions'
import { WalletHeader, walletMessage } from '../wallet/wallet-controls'
import { exitGap, fetchLiquidity, readPositions, splAmount, tokenAccount, type Position } from './model'
import { activeWatch, disableWatch, enableWatch } from './notifications'

const now = (value: string | number) => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
type Receipt = { owner: Address; sig: string; status: string; url: string }

export function Positions({ alertMint }: { alertMint?: string }) {
  const wallet = useMobileWallet()
  const network = useNetwork()
  const owner = wallet.chain === 'solana:mainnet' ? wallet.account?.address : undefined
  const [selected, setSelected] = useState(alertMint)
  const [receipt, setReceipt] = useState<Receipt>()
  const [linkError, setLinkError] = useState(false)
  const positions = useQuery({
    queryKey: ['positions', owner],
    queryFn: () => readPositions(wallet.client, owner!),
    enabled: !!owner,
    retry: false,
  })
  const active = positions.data?.find((position) => position.mint === selected)

  return (
    <ScrollView style={s.fill} contentContainerStyle={[s.wrap, s.page]}>
      <View style={s.stack}>
        <Text accessibilityRole="header" style={s.title}>
          Exit Limit
        </Text>
        <Text style={s.meta}>See what your tokens could sell for today.</Text>
      </View>
      {wallet.chain !== 'solana:mainnet' ? (
        <Action
          label="Switch to Solana mainnet"
          onPress={() => network.setSelectedNetwork(network.networks.find((item) => item.id === 'solana:mainnet')!)}
        />
      ) : (
        <WalletHeader />
      )}
      {owner && (
        <View style={s.stack}>
          <View style={s.spread}>
            <Text accessibilityRole="header" style={s.heading}>
              Your SPL positions
            </Text>
            <Action
              label={positions.isFetching ? 'Loading…' : 'Refresh balance'}
              disabled={positions.isFetching}
              onPress={() => void positions.refetch()}
            />
          </View>
          {positions.error && (
            <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
              {walletMessage(positions.error)}
            </Text>
          )}
          {positions.data?.length === 0 && (
            <Text style={s.meta}>
              This wallet has no supported SPL positions. Exit Limit uses standard SPL associated token accounts.
            </Text>
          )}
          {positions.data?.map((position) => (
            <Action
              key={position.mint}
              label={`${
                Object.entries(quickMints).find(([, mint]) => mint === position.mint)?.[0] ??
                ellipsify(position.mint, 5, '…')
              } · ${tokenUnits(String(position.raw), position.decimals)}`}
              selected={position.mint === selected}
              onPress={() => setSelected(position.mint)}
            />
          ))}
        </View>
      )}
      {owner && alertMint && !active && positions.isSuccess && (
        <Text style={s.meta}>The alerted token is no longer in this wallet.</Text>
      )}
      {active && owner && (
        <PositionDetail
          key={`${owner}/${active.mint}`}
          position={active}
          owner={owner}
          fromAlert={alertMint === active.mint}
          onSettled={() => void positions.refetch()}
          onReceipt={setReceipt}
        />
      )}
      {receipt && receipt.owner === owner && (
        <View style={s.card}>
          <Text accessibilityLiveRegion="polite" style={s.text}>
            {receipt.status}
          </Text>
          <CopyAddress label="Transaction signature" value={receipt.sig} />
          <Action
            role="link"
            label="View transaction"
            onPress={() => {
              setLinkError(false)
              void Linking.openURL(receipt.url).catch(() => setLinkError(true))
            }}
          />
          {linkError && <Text style={[s.text, s.error]}>Could not open Solana Explorer.</Text>}
        </View>
      )}
    </ScrollView>
  )
}

type Comparison = { balance: bigint; at: number; quarter?: Offer; full?: Offer }
type Review = {
  tx: Awaited<ReturnType<typeof buildExit>>
  slot: bigint
  fee: bigint
  offer: Offer
  raw: bigint
  balance: bigint
}

function PositionDetail({
  position,
  owner,
  onSettled,
  onReceipt,
  fromAlert,
}: {
  position: Position
  owner: Address
  onSettled: () => void
  onReceipt: (receipt: Receipt) => void
  fromAlert: boolean
}) {
  const wallet = useMobileWallet()
  const network = useNetwork()
  const market = useQuery({ queryKey: ['scan', position.mint], queryFn: () => fetchScan(position.mint), retry: false })
  const liquidity = useQuery({
    queryKey: ['liquidity', position.mint],
    queryFn: () => fetchLiquidity(position.mint),
    retry: false,
    refetchInterval: 30_000,
  })
  const [limit, setLimit] = useState<number>()
  const watch = useQuery({ queryKey: ['exit-watch'], queryFn: activeWatch, retry: false, refetchInterval: 60_000 })
  const localWatch = watch.data
  const watchingThis = localWatch?.mint === position.mint && localWatch?.owner === owner
  const effectiveLimit = limit ?? (watchingThis ? localWatch.limit : 3)
  const [comparison, setComparison] = useState<Comparison>()
  const [review, setReview] = useState<Review>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const locked = useRef(false)
  const latestWallet = useRef(wallet)
  useLayoutEffect(() => {
    latestWallet.current = wallet
  }, [wallet])
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [checkedSignal, setCheckedSignal] = useState('')
  const signal = liquidity.data
  const latest = signal?.state === 'stale' || liquidity.isError ? null : signal?.latest
  const quote = comparison?.balance === position.raw ? comparison : undefined
  const symbol = plainText(market.data?.token.symbol ?? '') || ellipsify(position.mint, 5, '…')

  function currentWallet() {
    const active = latestWallet.current
    if (!mounted.current || active.account?.address !== owner || active.chain !== 'solana:mainnet') {
      throw new Error('Wallet or network changed. Reopen this position.')
    }
    return active
  }

  async function act(label: string, work: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(label)
    setError('')
    try {
      await work()
    } catch (cause) {
      setError(walletMessage(cause))
    } finally {
      locked.current = false
      setBusy('')
    }
  }

  async function compare() {
    setReview(undefined)
    await act('Getting quotes…', async () => {
      setComparison(undefined)
      const at = Date.now()
      const raw = position.raw
      const portion = raw / 4n
      const [full, quarter] = await Promise.allSettled([
        getExitQuote(position.mint, raw),
        portion > 0n ? getExitQuote(position.mint, portion) : Promise.resolve(undefined),
      ])
      currentWallet()
      if (full.status === 'rejected' && quarter.status === 'rejected') throw full.reason
      setComparison({
        balance: raw,
        at,
        full: full.status === 'fulfilled' ? full.value : undefined,
        quarter: quarter.status === 'fulfilled' ? quarter.value : undefined,
      })
    })
  }

  const refreshFromAlert = useEffectEvent(() => void compare())
  useEffect(() => {
    if (!fromAlert) return
    const refresh = setTimeout(() => refreshFromAlert(), 0)
    return () => clearTimeout(refresh)
  }, [fromAlert])

  const signalAt = signal?.state === 'deteriorating' ? signal.latest?.observed_at : undefined
  const newSignal = !!signalAt && signalAt !== checkedSignal

  function checkPosition(value: Position | undefined, balance: bigint) {
    if (!value || value.raw !== balance) {
      onSettled()
      throw new Error('Position balance changed. Refresh the comparison.')
    }
  }

  async function prepare(portion: 'quarter' | 'full') {
    setReview(undefined)
    await act('Preparing sale…', async () => {
      const { client } = currentWallet()
      const raw = portion === 'quarter' ? position.raw / 4n : position.raw
      const [holdings, offer] = await Promise.all([readPositions(client, owner), getExitQuote(position.mint, raw)])
      checkPosition(
        holdings.find((item) => item.account === position.account),
        position.raw,
      )
      const tx = await buildExit(offer, owner, position.mint, raw)
      const outputMint = address(USDC)
      const output = await tokenAccount(owner, outputMint)
      const { fee, slot } = await timed(async (abortSignal) => {
        const [balance, currentOutput] = await Promise.all([
          client.rpc.getBalance(owner, { commitment: 'confirmed' }).send({ abortSignal }),
          client.rpc.getAccountInfo(output, { commitment: 'confirmed', encoding: 'base64' }).send({ abortSignal }),
        ])
        const result = await preflight(
          client,
          tx,
          balance.value,
          0n,
          'This wallet needs SOL for network fees and any account rent.',
          abortSignal,
          [position.account, output],
        )
        const [nextInput, nextOutput] = result.accounts ?? []
        const previousUSDC = currentOutput.value ? splAmount(currentOutput.value, outputMint, owner) : 0n
        if (
          !nextInput ||
          !nextOutput ||
          splAmount(nextInput, position.mint, owner) !== position.raw - raw ||
          splAmount(nextOutput, outputMint, owner) - previousUSDC < BigInt(offer.quote.otherAmountThreshold)
        ) {
          throw new Error('The simulated sale did not match the reviewed token amounts.')
        }
        return result
      })
      currentWallet()
      if (Date.now() >= offer.expires) throw new Error('Quote expired. Prepare a new sale.')
      setReview({ tx, fee, slot, offer, raw, balance: position.raw })
    })
  }

  async function approve() {
    if (!review) return
    await act('Waiting for wallet…', async () => {
      setReview(undefined)
      const { client } = currentWallet()
      const holdings = await readPositions(client, owner)
      checkPosition(
        holdings.find((item) => item.account === position.account),
        review.balance,
      )
      if (Date.now() >= review.offer.expires) throw new Error('Quote expired. Prepare a new sale.')
      const sig = await send(currentWallet(), review.tx, review.slot)
      const record = {
        owner,
        sig,
        url: network.getExplorerUrl(`tx/${sig}`),
        status: 'Submitted. Checking confirmation…',
      }
      onReceipt(record)
      setComparison(undefined)
      onReceipt({ ...record, status: await confirmation(client, sig) })
      onSettled()
    })
  }

  function row(label: string, offer: Offer | undefined, raw: bigint, fraction: 'quarter' | 'full') {
    const price = latest?.price_usd ?? market.data?.price_usd
    const gap =
      offer && price && exitGap(raw, position.decimals, offer.quote.outAmount, price, latest?.usdc_price_usd ?? 1)
    const overLimit = typeof gap === 'number' && gap >= effectiveLimit
    return (
      <View style={styles.row}>
        <View style={s.spread}>
          <Text style={s.heading}>{label}</Text>
          <Text style={[s.heading, s.digits]}>
            {offer ? `${tokenUnits(offer.quote.outAmount, 6)} USDC` : 'Unavailable'}
          </Text>
        </View>
        {typeof gap === 'number' && (
          <Text style={[s.meta, overLimit && s.warning]}>
            {Math.abs(gap).toFixed(2)}% {gap >= 0 ? 'below' : 'above'} CoinGecko estimate
            {overLimit ? ' · Over your limit' : ''}
          </Text>
        )}
        {offer && (
          <Action
            label={`Review ${fraction === 'quarter' ? '25%' : 'full'} sale`}
            disabled={!!busy || !!review}
            onPress={() => void prepare(fraction)}
          />
        )}
      </View>
    )
  }

  return (
    <View style={s.card}>
      <Text accessibilityRole="header" style={s.heading}>
        {symbol}
      </Text>
      <CopyAddress label="Token mint" value={position.mint} />
      {fromAlert && <Text style={[s.text, s.warning]}>Exit alert opened. Check fresh quotes before selling.</Text>}
      {latest ? (
        <Text style={s.meta}>
          {latest.pools.length} CoinGecko pools · {usd(latest.pools.reduce((sum, pool) => sum + pool.reserve_usd, 0))}
          {' in reserves · '}
          {now(latest.observed_at)}
        </Text>
      ) : (
        <Text style={s.meta}>
          {signal?.state === 'stale'
            ? 'Last reserve sample is stale.'
            : liquidity.isError
              ? 'Reserve history unavailable.'
              : liquidity.isFetching
                ? 'Checking CoinGecko reserve history…'
                : liquidity.data === null
                  ? 'Background history is unavailable for this mint.'
                  : 'Collecting reserve history.'}
        </Text>
      )}
      {signal?.baseline && signal.reserve_change_pct !== null && (
        <Text style={[s.text, signalAt && s.warning]}>
          {signal.reserve_change_pct > 0 ? '+' : ''}
          {signal.reserve_change_pct.toFixed(1)}% reserves since {now(signal.baseline.observed_at)}
        </Text>
      )}
      {signal?.state === 'pool_changed' && (
        <Text style={s.meta}>Tracked pools changed. Waiting for comparable snapshots.</Text>
      )}
      {latest && signal?.state === 'collecting' && <Text style={s.meta}>Collecting comparable reserve snapshots.</Text>}
      {newSignal && (
        <Text accessibilityLiveRegion="polite" style={[s.text, s.warning]}>
          Reserves fell in two checks. Refresh quotes to see what your position could sell for now.
        </Text>
      )}
      <View style={s.stack}>
        <Text style={s.meta}>Flag proceeds below the CoinGecko estimate by</Text>
        <View style={s.row}>
          {[1, 3, 5].map((value) => (
            <Action
              key={value}
              label={`${value}%`}
              selected={effectiveLimit === value}
              onPress={() => setLimit(value)}
            />
          ))}
        </View>
        {localWatch && (
          <Text style={s.meta}>
            {watchingThis
              ? `Alert set at ${localWatch.limit}% for ${tokenUnits(localWatch.amount, position.decimals)} ${symbol} until ${new Date(localWatch.expires).toLocaleString()}.`
              : 'This phone is watching another position. Saving this watch replaces it.'}
          </Text>
        )}
        {signal?.alerts_enabled && (
          <>
            <Text style={s.meta}>Alerts send the selected amount and mint to the server for 48 hours.</Text>
            <Action
              label={watchingThis ? 'Update alert' : 'Enable Android alert'}
              disabled={!!busy || !!review}
              onPress={() =>
                void act('Saving alert…', async () => {
                  await enableWatch(position, owner, effectiveLimit)
                  await watch.refetch()
                })
              }
            />
          </>
        )}
        {signal && !signal.alerts_enabled && <Text style={s.meta}>Android alerts are disabled on this backend.</Text>}
        {localWatch && (
          <Action
            label="Stop Android alert"
            disabled={!!busy || !!review}
            onPress={() =>
              void act('Stopping alert…', async () => {
                await disableWatch(localWatch.token)
                await watch.refetch()
              })
            }
          />
        )}
      </View>
      <Action
        primary
        label={busy || (quote ? 'Refresh quotes' : 'Compare exits')}
        disabled={!!busy || !!review}
        onPress={() => {
          setCheckedSignal(signalAt ?? '')
          void compare()
        }}
      />
      {quote && (
        <>
          <Text style={s.meta}>Quoted {now(quote.at)} · Review fetches a fresh quote</Text>
          {row('25% of position', quote.quarter, position.raw / 4n, 'quarter')}
          {row('Entire position', quote.full, position.raw, 'full')}
        </>
      )}
      {review && (
        <View style={styles.row}>
          <Text style={s.heading}>Review mainnet sale</Text>
          <Text style={s.text}>
            Sell {tokenUnits(String(review.raw), position.decimals)} {symbol}
          </Text>
          <Text style={s.text}>Expected {tokenUnits(review.offer.quote.outAmount, 6)} USDC</Text>
          <Text style={s.meta}>
            Minimum {tokenUnits(review.offer.quote.otherAmountThreshold, 6)} USDC · 0.5% slippage
          </Text>
          <Text style={s.meta}>Network fee {tokenUnits(String(review.fee), 9)} SOL. Account rent may also apply.</Text>
          <Action
            primary
            label="Sign sale in wallet"
            disabled={!!busy || Platform.OS !== 'android'}
            onPress={() => void approve()}
          />
          <Action label="Cancel review" disabled={!!busy} onPress={() => setReview(undefined)} />
        </View>
      )}
      {error && (
        <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
          {error}
        </Text>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  row: { gap: 8, borderTopWidth: 1, borderTopColor: c.line, paddingTop: 12 },
})
