import { ComparisonBar, knownTokens, MintMark, Portion as PortionMark } from '../../components/position-visuals'
import { useQuery } from '@tanstack/react-query'
import {
  address,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  type Address,
  type TransactionMessageBytesBase64,
} from '@solana/kit'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { type ComponentRef, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { Action, Attribution, CopyAddress, feedback } from '../../components/terminal'
import { MotionProvider, Reveal } from '../../components/reveal'
import { c, s, space } from '../../components/theme'
import { ellipsify } from '../../utils/ellipsify'
import { fetchLiquidity, fetchMarket, plainText, usd } from '../market/model'
import { confirmation, preflight, send, timed } from '../wallet/execute'
import { buildExit, getExitQuote, slippageBps, tokenUnits, USDC, type Offer } from '../wallet/transactions'
import { WalletHeader, walletMessage } from '../wallet/wallet-controls'
import { exitEstimate, readPositions, splAmount, tokenAccount, type Position } from './model'
import { activeWatch, disableWatch, enableWatch, pushInBuild } from './notifications'

const time = (value: string | number) => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const funding = 'Not enough SOL to cover the network fee or create the USDC account.'
const maxNetworkFee = 50_000n
type Receipt = { owner: Address; sig: string; status: string }
type Alert = { mint: string; id: string }

export function Positions({ alert }: { alert?: Alert }) {
  const wallet = useMobileWallet()
  const owner = wallet.chain === 'solana:mainnet' ? wallet.account?.address : undefined
  const [selection, setSelection] = useState<{ mint: string; owner: Address; alertId?: string }>()
  const [receipt, setReceipt] = useState<Receipt>()
  const [linkError, setLinkError] = useState(false)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const positions = useQuery({
    queryKey: ['positions', owner],
    queryFn: () => readPositions(wallet.client, owner!),
    enabled: !!owner,
    retry: false,
  })
  const selectionIsCurrent = selection?.owner === owner && selection?.alertId === alert?.id
  const mint = selectionIsCurrent ? selection?.mint : alert?.mint
  const active = positions.data?.find((position) => position.mint === mint)

  const [choosing, setChoosing] = useState(false)
  return (
    <MotionProvider>
      <ScrollView ref={scroll} style={s.fill} contentContainerStyle={[s.wrap, s.page]}>
        <WalletHeader />
        {owner && (
          <View style={s.stack}>
            <View style={[s.spread, styles.wrap]}>
              <Text accessibilityRole="header" style={s.heading}>
                {active && !choosing ? 'Selected token' : 'Your tokens'}
              </Text>
              <View style={s.row}>
                {active && (
                  <Action
                    quiet
                    expanded={choosing}
                    label={choosing ? 'Close' : 'Change token'}
                    onPress={() => setChoosing(!choosing)}
                  />
                )}
                <Action
                  quiet
                  label={positions.isFetching ? 'Refreshing…' : positions.isError ? 'Retry' : 'Refresh'}
                  disabled={positions.isFetching}
                  onPress={() => void positions.refetch()}
                />
              </View>
            </View>
            {positions.isPending && (
              <View style={s.row}>
                <ActivityIndicator color={c.mint} />
                <Text accessibilityLiveRegion="polite" style={[s.meta, s.fill]}>
                  Loading balances…
                </Text>
              </View>
            )}
            {positions.isError && (
              <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
                Couldn’t load your token balances. {walletMessage(positions.error)}
              </Text>
            )}
            {positions.isSuccess && positions.data.length === 0 && (
              <Reveal style={s.section}>
                <Text accessibilityRole="header" style={s.heading}>
                  No supported SPL positions yet
                </Text>
                <Text style={s.text}>Check your wallet or refresh after receiving SPL tokens.</Text>
              </Reveal>
            )}
            {(!active || choosing) && positions.data?.length ? (
              <Reveal>
                <Text style={s.meta}>Choose a token to view its balance and sale options.</Text>
                {positions.data.map((position) => (
                  <PositionButton
                    key={position.mint}
                    position={position}
                    selected={position.mint === mint}
                    onPress={() => {
                      setSelection({ mint: position.mint, owner, alertId: alert?.id })
                      setChoosing(false)
                      scroll.current?.scrollTo({ y: 0, animated: false })
                    }}
                  />
                ))}
              </Reveal>
            ) : null}
          </View>
        )}
        {owner && alert && alert.mint === mint && !active && positions.isSuccess && (
          <Text style={s.meta}>The alerted token is unavailable in this wallet.</Text>
        )}
        {receipt && receipt.owner === owner && (
          <View style={s.card}>
            <Text style={s.heading}>Transaction status</Text>
            <Text accessibilityLiveRegion="polite" style={s.text}>
              {receipt.status}
            </Text>
            <CopyAddress label="Transaction signature" value={receipt.sig} />
            <Action
              role="link"
              label="View on Solana Explorer"
              onPress={() => {
                setLinkError(false)
                void Linking.openURL(`https://explorer.solana.com/tx/${receipt.sig}`).catch(() => setLinkError(true))
              }}
            />
            {linkError && <Text style={[s.text, s.error]}>Could not open Solana Explorer.</Text>}
          </View>
        )}
        {active && owner && (
          <View key={`${owner}/${active.mint}/${alert?.id ?? ''}`} style={styles.details}>
            <PositionDetail
              position={active}
              owner={owner}
              fromAlert={alert?.mint === active.mint}
              onSettled={() => void positions.refetch()}
              onReceipt={(next, update) => {
                if (!update) scroll.current?.scrollTo({ y: 0, animated: false })
                setReceipt((previous) => (!update || previous?.sig === next.sig ? next : previous))
              }}
            />
          </View>
        )}
      </ScrollView>
    </MotionProvider>
  )
}

function useMarket(mint: Address, enabled = true) {
  return useQuery({
    queryKey: ['market', mint],
    queryFn: () => fetchMarket(mint),
    enabled,
    staleTime: 30_000,
    retry: false,
  })
}

function PositionButton({
  position,
  selected,
  onPress,
}: {
  position: Position
  selected: boolean
  onPress: () => void
}) {
  const market = useMarket(position.mint, selected && position.mint !== USDC)
  const name = plainText(market.data?.token.symbol ?? '') || knownTokens[position.mint]?.symbol
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens your token balance and available actions"
      android_ripple={{ color: c.pressed }}
      accessibilityState={{ selected }}
      onPress={() => {
        feedback()
        onPress()
      }}
      style={({ pressed }) => [s.touch, s.rule, s.row, styles.asset, pressed && s.pressed]}
    >
      <MintMark mint={position.mint} />
      <View style={[s.fill, { gap: space.xs }]}>
        <View style={[s.spread, styles.wrap]}>
          <Text style={[s.heading, selected && s.accent]}>{name || ellipsify(position.mint, 6, '…')}</Text>
          <Text style={[s.text, s.digits, styles.right]}>{tokenUnits(String(position.raw), position.decimals)}</Text>
        </View>
        {name && <Text style={s.meta}>{ellipsify(position.mint, 6, '…')}</Text>}
      </View>
      <Text accessible={false} style={[s.heading, selected ? s.accent : s.meta]}>
        {selected ? '✓' : '›'}
      </Text>
    </Pressable>
  )
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: 'warning' | 'positive' }) {
  return (
    <View style={[s.spread, styles.wrap]}>
      <Text style={s.meta}>{label}</Text>
      <Text style={[s.text, s.digits, styles.right, tone && s[tone]]}>{value}</Text>
    </View>
  )
}

type Portion = 'quarter' | 'full'
type Comparison = {
  balance: bigint
  at: number
  quarter: PromiseSettledResult<Offer>
  full: PromiseSettledResult<Offer>
}
type Review = {
  tx: Awaited<ReturnType<typeof buildExit>>
  slot: bigint
  lastValidBlockHeight: bigint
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
  onReceipt: (receipt: Receipt, update?: boolean) => void
  fromAlert: boolean
}) {
  const wallet = useMobileWallet()
  const isUSDC = position.mint === USDC
  const market = useMarket(position.mint, !isUSDC)
  const liquidity = useQuery({
    queryKey: ['liquidity', position.mint],
    queryFn: () => fetchLiquidity(position.mint),
    enabled: !isUSDC,
    retry: false,
    refetchInterval: 30_000,
  })
  const [expanded, setExpanded] = useState(false)
  const [saved, setSaved] = useState(0)
  const [limit, setLimit] = useState<number>()
  const watch = useQuery({
    queryKey: ['exit-watch'],
    queryFn: activeWatch,
    enabled: !isUSDC,
    retry: false,
    refetchInterval: 30_000,
  })
  const local = watch.data?.watch
  const watchStatus = watch.data?.status
  const watchingThis = local?.mint === position.mint && local.owner === owner
  const effectiveLimit = limit ?? (watchingThis ? local.limit : 3)
  const [comparison, setComparison] = useState<Comparison>()
  const [review, setReview] = useState<Review>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<{ message: string; area: 'exit' | 'alert' }>()
  const locked = useRef(false)
  const latestWallet = useRef(wallet)
  useLayoutEffect(() => {
    latestWallet.current = wallet
  }, [wallet])
  const mounted = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const signal = liquidity.isError ? undefined : liquidity.data
  const reserves = signal?.latest?.pools.reduce((total, pool) => total + pool.reserve_usd, 0)
  const baseline = signal?.baseline?.pools.reduce((total, pool) => total + pool.reserve_usd, 0)
  const currentMarket = market.isError ? undefined : market.data
  const quote = comparison?.balance === position.raw ? comparison : undefined
  const sharedQuoteError =
    quote?.full.status === 'rejected' &&
    quote.quarter.status === 'rejected' &&
    walletMessage(quote.full.reason) === walletMessage(quote.quarter.reason)
      ? walletMessage(quote.full.reason)
      : undefined
  const quarter = position.raw / 4n
  const symbol =
    plainText(currentMarket?.token.symbol ?? '') ||
    knownTokens[position.mint]?.symbol ||
    ellipsify(position.mint, 6, '…')
  const registered = watchStatus === 'registered' || watchStatus === 'blocked'
  const confirmAction = 'Waiting for wallet…'

  function currentWallet() {
    const active = latestWallet.current
    if (!mounted.current || active.account?.address !== owner || active.chain !== 'solana:mainnet') {
      throw new Error('Wallet or network changed. Reopen this position.')
    }
    return active
  }

  async function act(label: string, work: () => Promise<void>, area: 'exit' | 'alert' = 'exit') {
    if (locked.current) return
    locked.current = true
    setBusy(label)
    setError(undefined)
    try {
      await work()
    } catch (cause) {
      setError({ message: walletMessage(cause), area })
    } finally {
      locked.current = false
      setBusy('')
    }
  }

  async function compare() {
    await act('Getting quotes…', async () => {
      setComparison(undefined)
      const raw = position.raw
      const at = Date.now()
      const [full, quarterResult] = await Promise.allSettled([
        getExitQuote(position.mint, raw),
        quarter > 0n ? getExitQuote(position.mint, quarter) : Promise.reject(new Error('25% rounds down to zero.')),
        market.refetch(),
      ])
      currentWallet()
      setComparison({ balance: raw, at, full, quarter: quarterResult })
    })
  }

  function checkPosition(holdings: Position[], balance: bigint) {
    if (holdings.find((item) => item.account === position.account)?.raw !== balance) {
      onSettled()
      throw new Error('Position balance changed. Refresh the comparison.')
    }
  }

  async function prepare(portion: Portion) {
    await act('Preparing sale…', async () => {
      const { client } = currentWallet()
      const raw = portion === 'quarter' ? quarter : position.raw
      const [holdings, offer] = await Promise.all([readPositions(client, owner), getExitQuote(position.mint, raw)])
      checkPosition(holdings, position.raw)
      const tx = await buildExit(offer, owner, position.mint, raw)
      const outputMint = address(USDC)
      const output = await tokenAccount(owner, outputMint)
      const prepared = await timed(async (abortSignal) => {
        const [balance, currentOutput] = await Promise.all([
          client.rpc.getBalance(owner, { commitment: 'confirmed' }).send({ abortSignal }),
          client.rpc.getAccountInfo(output, { commitment: 'confirmed', encoding: 'base64' }).send({ abortSignal }),
        ])
        const result = await preflight(client, tx, balance.value, funding, abortSignal, [position.account, output])
        if (balance.value < maxNetworkFee) throw new Error(funding)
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
      const { tx: reviewedTx, fee, slot, lastValidBlockHeight } = prepared
      setReview({ tx: reviewedTx, fee, slot, lastValidBlockHeight, offer, raw, balance: position.raw })
    })
  }

  async function approve() {
    if (!review) return
    await act(confirmAction, async () => {
      try {
        const { client } = currentWallet()
        const [holdings, sol, blockHeight] = await Promise.all([
          readPositions(client, owner),
          timed((abortSignal) => client.rpc.getBalance(owner, { commitment: 'confirmed' }).send({ abortSignal })),
          timed((abortSignal) => client.rpc.getBlockHeight({ commitment: 'confirmed' }).send({ abortSignal })),
        ])
        checkPosition(holdings, review.balance)
        if (sol.value < maxNetworkFee) throw new Error(funding)
        if (blockHeight > review.lastValidBlockHeight) throw new Error('The transaction expired. Prepare a new sale.')
        if (Date.now() >= review.offer.expires) throw new Error('Quote expired. Prepare a new sale.')
        const sig = await send(currentWallet(), review.tx, review.slot, review.offer.expires, async (signedTx) => {
          const signedWire = getBase64EncodedWireTransaction(signedTx)
          const output = await tokenAccount(owner, address(USDC))
          const [latestHoldings, balance, currentOutput, fee, simulation] = await timed(async (abortSignal) =>
            Promise.all([
              readPositions(client, owner),
              client.rpc.getBalance(owner, { commitment: 'confirmed' }).send({ abortSignal }),
              client.rpc.getAccountInfo(output, { commitment: 'confirmed', encoding: 'base64' }).send({ abortSignal }),
              client.rpc
                .getFeeForMessage(getBase64Decoder().decode(signedTx.messageBytes) as TransactionMessageBytesBase64, {
                  commitment: 'confirmed',
                })
                .send({ abortSignal }),
              client.rpc
                .simulateTransaction(signedWire, {
                  encoding: 'base64',
                  commitment: 'confirmed',
                  sigVerify: true,
                  accounts: { addresses: [position.account, output], encoding: 'base64' },
                })
                .send({ abortSignal }),
            ]),
          )
          checkPosition(latestHoldings, review.balance)
          if (fee.value === null)
            throw new Error('The signed transaction blockhash is no longer valid. Prepare a new sale.')
          if (fee.value > maxNetworkFee)
            throw new Error('Phantom raised the network fee above the reviewed 0.00005 SOL limit. Nothing was sent.')
          if (balance.value < fee.value) throw new Error(funding)
          if (simulation.value.err) {
            if (
              /insufficient|rent/i.test(String(simulation.value.err)) ||
              simulation.value.logs?.some((line) => /insufficient|not enough/i.test(line))
            ) {
              throw new Error(funding)
            }
            throw new Error('The signed transaction failed simulation. Nothing was sent. Refresh the quote.')
          }
          const [nextInput, nextOutput] = simulation.value.accounts ?? []
          const previousUSDC = currentOutput.value ? splAmount(currentOutput.value, address(USDC), owner) : 0n
          if (
            !nextInput ||
            !nextOutput ||
            splAmount(nextInput, position.mint, owner) !== review.balance - review.raw ||
            splAmount(nextOutput, address(USDC), owner) - previousUSDC < BigInt(review.offer.quote.otherAmountThreshold)
          ) {
            throw new Error('The signed sale no longer matches the reviewed token amounts. Nothing was sent.')
          }
        })
        onReceipt({ owner, sig, status: 'Submitted. Checking confirmation…' })
        setComparison(undefined)
        setReview(undefined)
        setBusy('Checking confirmation…')
        onReceipt({ owner, sig, status: await confirmation(client, sig) }, true)
        onSettled()
      } finally {
        setReview(undefined)
      }
    })
  }

  function row(label: string, result: PromiseSettledResult<Offer>, raw: bigint, fraction: Portion) {
    const offer = result.status === 'fulfilled' ? result.value : undefined
    const price = currentMarket?.price_usd
    const usdc = currentMarket?.usdc_price_usd
    const estimate =
      offer && price && usdc ? exitEstimate(raw, position.decimals, offer.quote.outAmount, price, usdc) : undefined
    const gap = estimate?.gap ?? 0
    const overLimit = estimate && gap >= effectiveLimit
    return (
      <View style={styles.divided}>
        <View style={s.row}>
          <PortionMark full={fraction === 'full'} />
          <Text style={s.heading}>{label}</Text>
        </View>
        {offer ? (
          <>
            <Metric label="Estimated USDC received" value={tokenUnits(offer.quote.outAmount, 6) + ' USDC'} />
            {estimate ? (
              <View style={s.stack}>
                <Metric label="Jupiter quote (USD)" value={usd(estimate.quoteUSD)} />
                <ComparisonBar
                  highlight
                  value={estimate.quoteUSD}
                  maximum={Math.max(estimate.quoteUSD, estimate.referenceUSD)}
                />
                <Metric label="CoinGecko estimate" value={usd(estimate.referenceUSD)} />
                <ComparisonBar
                  value={estimate.referenceUSD}
                  maximum={Math.max(estimate.quoteUSD, estimate.referenceUSD)}
                />
                <Metric
                  label="Difference"
                  value={Math.abs(gap).toFixed(2) + '% ' + (gap >= 0 ? 'below' : 'above')}
                  tone={gap > 0 ? 'warning' : gap < 0 ? 'positive' : undefined}
                />
                {overLimit && <Text style={[s.text, s.warning]}>Over your limit</Text>}
              </View>
            ) : (
              <Text style={s.meta}>CoinGecko comparison needs both the token and USDC prices.</Text>
            )}
            <Action
              label={`Review ${fraction === 'quarter' ? '25%' : 'full'} sale`}
              disabled={!!busy || !!review}
              onPress={() => void prepare(fraction)}
            />
          </>
        ) : (
          <Text style={[s.text, s.error]}>{result.status === 'rejected' && walletMessage(result.reason)}</Text>
        )}
      </View>
    )
  }

  const price = currentMarket?.price_usd
  const valuation = price && price > 0 ? (Number(position.raw) / 10 ** position.decimals) * price : undefined
  const balance = (
    <View style={s.row}>
      <MintMark mint={position.mint} />
      <View style={[s.fill, s.spread, styles.wrap]}>
        <Text accessibilityRole="header" style={[s.heading, { flexShrink: 1 }]}>
          {symbol}
        </Text>
        <Text style={[styles.value, styles.right]}>{tokenUnits(String(position.raw), position.decimals)}</Text>
      </View>
    </View>
  )
  if (isUSDC)
    return (
      <View style={s.card}>
        {balance}
        <Text style={s.meta}>This is the currency you receive when you sell other tokens.</Text>
      </View>
    )

  return (
    <>
      <Reveal style={styles.summary}>
        <View style={s.card}>
          {balance}
          {valuation !== undefined && Number.isFinite(valuation) && valuation > 0 && (
            <Metric label="CoinGecko estimate" value={usd(valuation)} />
          )}
          {market.isPending && <Text style={s.meta}>Loading CoinGecko price…</Text>}
          {!market.isPending && !valuation && <Text style={s.meta}>CoinGecko estimate unavailable</Text>}
          <CopyAddress label="Token mint" value={position.mint} />
        </View>
        {fromAlert && <Text style={s.warning}>Exit alert opened. Get fresh quotes to check the position.</Text>}
        {!quote && <Text style={s.meta}>Compare selling 25% of your balance or the entire amount.</Text>}
        <Action
          primary
          label={busy || (sharedQuoteError ? 'Retry quotes' : quote ? 'Refresh quotes' : 'Compare sale quotes')}
          disabled={!!busy || !!review}
          onPress={() => void compare()}
        />
        {error?.area === 'exit' && (
          <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
            {error.message}
          </Text>
        )}
        {sharedQuoteError && (
          <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
            {sharedQuoteError}
          </Text>
        )}
        {quote && !sharedQuoteError && (
          <Reveal kind="quote" style={styles.results}>
            <Text style={s.meta}>Jupiter quotes · {time(quote.at)}</Text>
            {row('25% of position', quote.quarter, quarter, 'quarter')}
            {row('Entire position', quote.full, position.raw, 'full')}
          </Reveal>
        )}
      </Reveal>
      <View style={s.section}>
        <Text accessibilityRole="header" style={s.heading}>
          Market &amp; liquidity
        </Text>
        {market.isPending && <Text style={s.meta}>Loading market data…</Text>}
        {market.isError && <Text style={[s.text, s.error]}>CoinGecko market data is unavailable.</Text>}
        {market.isSuccess && !currentMarket && <Text style={s.meta}>CoinGecko has no market data for this mint.</Text>}
        {currentMarket && (
          <>
            <Metric label="CoinGecko price" value={price && price > 0 ? usd(price, true) : 'Unavailable'} />
            {currentMarket.liquidity_usd !== null ? (
              <Metric label="Top pool reserves" value={usd(currentMarket.liquidity_usd)} />
            ) : (
              <Text style={s.meta}>
                {currentMarket.pools_unavailable
                  ? 'CoinGecko pool data unavailable.'
                  : 'CoinGecko reported no pool reserves.'}
              </Text>
            )}
            <Text style={s.meta}>Retrieved {time(currentMarket.fetched_at)}</Text>
          </>
        )}
        <Action
          quiet
          label={market.isFetching || liquidity.isFetching ? 'Refreshing…' : 'Refresh CoinGecko data'}
          disabled={market.isFetching || liquidity.isFetching}
          onPress={() => {
            void market.refetch()
            void liquidity.refetch()
          }}
        />
        <View style={styles.divided}>
          <Text style={s.heading}>Reserve history</Text>
          {liquidity.isPending && <Text style={s.meta}>Checking for observations…</Text>}
          {liquidity.isError && <Text style={[s.text, s.error]}>Could not load reserve history.</Text>}
          {signal === null && <Text style={s.meta}>No reserve history for this token.</Text>}
          {signal?.baseline &&
          signal.latest &&
          (signal.state === 'observed' || signal.state === 'deteriorating') &&
          signal.reserve_change_pct !== null &&
          baseline !== undefined &&
          reserves !== undefined ? (
            <View style={s.stack}>
              <Metric label={'Reserves · ' + time(signal.baseline.observed_at)} value={usd(baseline)} />
              <ComparisonBar value={baseline} maximum={Math.max(baseline, reserves)} />
              <Metric label={'Reserves · ' + time(signal.latest.observed_at)} value={usd(reserves)} />
              <ComparisonBar highlight value={reserves} maximum={Math.max(baseline, reserves)} />
              <Text style={s.meta}>{signal.latest.pools.length} tracked pools</Text>
            </View>
          ) : (
            signal?.latest &&
            signal.state !== 'stale' && (
              <Text style={s.text}>
                {reserves !== undefined && usd(reserves)} across {signal.latest.pools.length} tracked pools ·{' '}
                {time(signal.latest.observed_at)}
              </Text>
            )
          )}
          {signal?.state === 'collecting' && (
            <Text style={s.meta}>
              {signal.latest ? 'Collecting reserve history…' : 'Waiting for the first reading…'}
            </Text>
          )}
          {signal?.state === 'pool_changed' && (
            <Text style={s.meta}>Waiting for comparable observations from the same pools.</Text>
          )}
          {signal?.state === 'stale' && (
            <Text style={[s.text, s.warning]}>
              History is stale.
              {signal.latest && ' Last observation ' + new Date(signal.latest.observed_at).toLocaleString() + '.'}
            </Text>
          )}
          {signal?.baseline && signal.reserve_change_pct !== null && (
            <Text style={[s.text, signal.state === 'deteriorating' && s.warning]}>
              {signal.reserve_change_pct > 0 ? '+' : ''}
              {signal.reserve_change_pct.toFixed(1)}% reserves since {time(signal.baseline.observed_at)}
              {signal.state === 'deteriorating' ? ' · Two checks showed a sustained drop' : ''}
            </Text>
          )}
        </View>
        <Attribution />
      </View>
      <View style={s.section}>
        <View style={[s.spread, styles.wrap]}>
          <Text accessibilityRole="header" style={s.heading}>
            Exit alert
          </Text>
          <Action
            quiet
            expanded={expanded}
            label={expanded ? 'Hide settings' : 'Set alert threshold'}
            onPress={() => setExpanded(!expanded)}
          />
        </View>
        {liquidity.isPending && <Text style={s.meta}>Checking alerts…</Text>}
        {liquidity.isError && <Text style={s.meta}>Could not check alerts.</Text>}
        {signal === null && <Text style={s.meta}>Alerts unavailable for this token.</Text>}
        {signal && (!signal.alerts_enabled || !pushInBuild()) && <Text style={s.meta}>Push alerts unavailable.</Text>}
        {watch.isPending && pushInBuild() && <Text style={s.meta}>Checking for a saved alert…</Text>}
        {watchingThis && registered && (
          <Text style={s.text}>
            Registered at {local.limit}% for {tokenUnits(local.amount, position.decimals)} {symbol} until{' '}
            {new Date(local.expires).toLocaleString()}.
            {watchStatus === 'blocked' ? ' Android notifications are blocked.' : ''}
            {local.amount !== String(position.raw) ? ' Update the alert to watch your current balance.' : ''}
          </Text>
        )}
        {!watchingThis && registered && <Text style={s.meta}>Saving here replaces the other alert on this phone.</Text>}
        {watchStatus === 'unknown' && <Text style={s.meta}>Could not verify your alert.</Text>}
        {watchStatus === 'inactive' && watchingThis && <Text style={s.meta}>Your saved alert is inactive.</Text>}
        {watch.isError && <Text style={s.meta}>Could not read the alert saved on this device.</Text>}
        {expanded && (
          <Reveal style={styles.results}>
            <Text style={s.meta}>Flag a quote this far below the CoinGecko estimate.</Text>
            <View style={s.row}>
              {[1, 3, 5].map((value) => (
                <Action
                  key={value}
                  style={{ flex: 1 }}
                  label={value + '%'}
                  selected={effectiveLimit === value}
                  onPress={() => {
                    setSaved(0)
                    setLimit(value)
                  }}
                />
              ))}
            </View>
            {signal?.alerts_enabled && pushInBuild() && (
              <>
                <Text style={s.meta}>
                  An alert watches the saved amount for 48 hours. A push needs a sustained reserve drop and a quote
                  beyond your limit.
                </Text>
                {signal.latest &&
                  signal.state !== 'stale' &&
                  (!signal.latest.price_usd || !signal.latest.usdc_price_usd) && (
                    <Text style={s.meta}>The latest sample is missing a price required to evaluate an alert.</Text>
                  )}
                <Action
                  label={
                    busy === 'Saving alert…'
                      ? busy
                      : watchingThis && registered
                        ? 'Update alert'
                        : 'Enable Android alert'
                  }
                  disabled={!!busy || !!review}
                  onPress={() =>
                    void act(
                      'Saving alert…',
                      async () => {
                        setSaved(0)
                        await enableWatch(position, owner, effectiveLimit)
                        setSaved(Date.now())
                        await watch.refetch()
                      },
                      'alert',
                    )
                  }
                />
              </>
            )}
            {local && watchStatus !== 'inactive' && (
              <Action
                label={busy === 'Stopping alert…' ? busy : watchingThis ? 'Stop Android alert' : 'Stop saved alert'}
                disabled={!!busy || !!review}
                onPress={() =>
                  void act(
                    'Stopping alert…',
                    async () => {
                      setSaved(0)
                      await disableWatch(local.token)
                      await watch.refetch()
                    },
                    'alert',
                  )
                }
              />
            )}
          </Reveal>
        )}
        {saved > 0 && watchingThis && registered && (
          <Reveal key={saved} kind="saved">
            <Text accessibilityLiveRegion="polite" style={[s.text, s.positive]}>
              Alert saved · {local.limit}%
            </Text>
          </Reveal>
        )}
        {error?.area === 'alert' && (
          <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
            {error.message}
          </Text>
        )}
      </View>
      {review && (
        <SaleReview
          review={review}
          mint={position.mint}
          symbol={symbol}
          decimals={position.decimals}
          balanceChanged={review.balance !== position.raw}
          busy={!!busy}
          onClose={() => setReview(undefined)}
          onApprove={() => void approve()}
        />
      )}
    </>
  )
}

function SaleReview({
  mint,
  review,
  symbol,
  decimals,
  balanceChanged,
  busy,
  onClose,
  onApprove,
}: {
  review: Review
  mint: string
  symbol: string
  decimals: number
  balanceChanged: boolean
  busy: boolean
  onClose: () => void
  onApprove: () => void
}) {
  const [clock, setClock] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((review.offer.expires - clock) / 1000))
  return (
    <Modal
      transparent
      animationType="none"
      onRequestClose={() => {
        if (!busy) onClose()
      }}
    >
      <SafeAreaProvider>
        <SafeAreaView style={[s.screen, { backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'flex-end' }]}>
          <ScrollView style={styles.sheet} contentContainerStyle={[s.wrap, s.page, { flexGrow: 0 }]}>
            <View style={styles.handle} />
            <Text accessibilityRole="header" style={s.title}>
              Review sale
            </Text>
            <Text style={s.meta}>Continuing opens your wallet to approve the sale.</Text>
            <View style={s.card}>
              <View style={s.row}>
                <MintMark mint={mint} />
                <View style={[s.fill, s.stack]}>
                  <Text style={s.meta}>You sell</Text>
                  <Text style={styles.value}>
                    {tokenUnits(String(review.raw), decimals)} {symbol}
                  </Text>
                </View>
              </View>
              <View style={[s.row, s.section]}>
                <MintMark mint={USDC} />
                <View style={[s.fill, s.stack]}>
                  <Text style={s.meta}>You receive (estimated)</Text>
                  <Text style={styles.value}>{tokenUnits(review.offer.quote.outAmount, 6)} USDC</Text>
                </View>
              </View>
              <Metric
                label="Minimum you receive"
                value={tokenUnits(review.offer.quote.otherAmountThreshold, 6) + ' USDC'}
              />
              <Metric label="Slippage tolerance" value={slippageBps / 100 + '%'} />
              <Metric label="Estimated network fee" value={tokenUnits(String(review.fee), 9) + ' SOL'} />
              <Text style={s.meta}>
                Phantom may add priority fees. Exit Limit caps the final network fee at 0.00005 SOL. Creating a USDC
                account may require extra SOL.
              </Text>
            </View>
            <Text style={[s.text, (!seconds || balanceChanged) && s.warning]}>
              {balanceChanged
                ? 'Balance changed. Close and prepare a new sale.'
                : seconds
                  ? `Fresh quote · ${seconds}s remaining`
                  : 'Quote expired. Close and prepare a new sale.'}
            </Text>
            <Action
              primary
              label={busy ? 'Waiting for wallet…' : 'Continue to wallet'}
              disabled={busy || !seconds || balanceChanged || Platform.OS !== 'android'}
              onPress={onApprove}
            />
            <Action quiet label="Cancel" disabled={busy} onPress={onClose} />
          </ScrollView>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  )
}

const styles = StyleSheet.create({
  wrap: { flexWrap: 'wrap', rowGap: space.xs },
  asset: { paddingVertical: space.lg, gap: space.md },
  right: { marginLeft: 'auto', textAlign: 'right', maxWidth: '100%' },
  sheet: { flexGrow: 0, backgroundColor: c.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: c.track, alignSelf: 'center' },
  summary: { gap: space.md },
  results: { gap: space.md },
  details: { gap: space.page },
  value: { color: c.text, fontSize: 21, fontWeight: '600', fontVariant: ['tabular-nums'] },
  divided: { gap: space.sm, borderTopWidth: 1, borderTopColor: c.line, paddingTop: space.md },
})
