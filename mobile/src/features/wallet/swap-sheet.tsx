import { address } from '@solana/kit'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useRef, useState, type ComponentRef } from 'react'
import { Linking, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { Action, Attribution, CopyAddress, feedback } from '../../components/terminal'
import { ellipsify } from '../../utils/ellipsify'
import { useNetwork } from '../network/use-network'
import { plainText, type Scan } from '../scan/model'
import { c, risk, s } from '../scan/theme'
import { confirmation, execute, timed } from './execute'
import { amounts, getQuote, sol, tokenUnits, type Amount, type Offer } from './transactions'
import { walletMessage } from './wallet-controls'

type Receipt = { sig: string; url: string; status: string }
export function SwapSheet({ scan }: { scan: Scan }) {
  const wallet = useMobileWallet()
  const { networks, setSelectedNetwork, getExplorerUrl, getFaucetUrl } = useNetwork()
  const [visible, setVisible] = useState(false)
  const [amount, setAmount] = useState<Amount>(10_000_000)
  const [offer, setOffer] = useState<Offer>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [receipt, setReceipt] = useState<Receipt>()
  const lock = useRef(false)
  const details = useRef<ComponentRef<typeof ScrollView>>(null)
  const devnet = wallet.chain === 'solana:devnet'
  const mode = devnet ? 'devnet' : 'mainnet-beta'
  const mint = address(scan.token.mint)
  const symbol = plainText(scan.token.symbol) || 'tokens'
  const reset = () => {
    setOffer(undefined)
    setError('')
  }
  function open() {
    reset()
    setReceipt(undefined)
    setAmount(10_000_000)
    setSelectedNetwork(networks.find((n) => n.id === 'solana:devnet')!)
    setVisible(true)
  }
  async function act() {
    if (lock.current || receipt) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (!wallet.account) {
        await wallet.connect()
        feedback('confirm')
        return
      }
      if (!devnet && !offer) {
        const expires = Date.now() + 30000
        const [quote, supply] = await Promise.all([
          getQuote(mint, amount),
          timed((abortSignal) => wallet.client.rpc.getTokenSupply(mint).send({ abortSignal })),
        ])
        setOffer({ quote, expires, decimals: supply.value.decimals })
        return
      }
      const sig = await execute(wallet, mint, scan.risk_score, amount, offer)
      const record = { sig, url: getExplorerUrl(`tx/${sig}`), status: 'Submitted. Checking confirmation...' }
      setReceipt(record)
      setReceipt({ ...record, status: await confirmation(wallet.client, sig) })
    } catch (cause) {
      setOffer(undefined)
      setError(walletMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function link(url: string) {
    void Linking.openURL(url).catch(() => setError('Could not open the link.'))
  }
  const verdict = risk[scan.risk_level]
  const label = busy
    ? 'Working...'
    : !wallet.account
      ? 'Connect wallet'
      : devnet
        ? `Sign devnet test: ${sol(amount)}`
        : offer
          ? `Approve mainnet swap: ${sol(amount)}`
          : 'Get Jupiter quote'

  return (
    <>
      {!visible && receipt ? (
        <Action
          role="link"
          label={`Last transaction: ${ellipsify(receipt.sig, 6, '...')}`}
          onPress={() => link(receipt.url)}
        />
      ) : null}
      <Action primary label="Quick Buy / Test Swap" onPress={open} disabled={Platform.OS !== 'android'} />
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => {
          if (!lock.current) setVisible(false)
        }}
      >
        <SafeAreaProvider>
          <SafeAreaView edges={['top', 'left', 'right']} style={styles.backdrop}>
            <SafeAreaView edges={['bottom']} style={[s.wrap, styles.sheet]} accessibilityViewIsModal>
              <View style={[s.spread, s.inset, styles.header]}>
                <Text accessibilityRole="header" style={[s.heading, s.fill]}>
                  Quick Buy / Test Swap
                </Text>
                <Action label="Close" disabled={busy} onPress={() => setVisible(false)} />
              </View>
              <ScrollView
                ref={details}
                style={styles.scroll}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={() => {
                  if (offer || receipt) details.current?.scrollToEnd({ animated: false })
                }}
                contentContainerStyle={styles.content}
              >
                <View style={[s.rule, styles.instrument]}>
                  <View style={[s.spread, styles.choices]}>
                    <Text style={[s.heading, s.fill]}>{symbol}</Text>
                    <Text style={[s.text, s.digits, { color: verdict.color }]}>Score {scan.risk_score} / 100</Text>
                  </View>
                  <CopyAddress value={mint} label="Token mint" />
                </View>
                <View style={s.stack}>
                  <Text style={s.meta}>Network</Text>
                  <View style={[s.row, styles.choices]}>
                    {networks.map((n) => (
                      <Action
                        key={n.id}
                        label={n.id === 'solana:devnet' ? 'devnet' : 'mainnet-beta'}
                        selected={wallet.chain === n.id}
                        disabled={busy || !!receipt}
                        onPress={() => {
                          reset()
                          setSelectedNetwork(n)
                        }}
                      />
                    ))}
                  </View>
                </View>
                <View style={s.stack}>
                  <Text style={s.meta}>Amount</Text>
                  <View style={[s.row, styles.choices]}>
                    {amounts.map((a) => (
                      <Action
                        key={a}
                        label={sol(a)}
                        selected={a === amount}
                        disabled={busy || !!receipt}
                        onPress={() => {
                          reset()
                          setAmount(a)
                        }}
                      />
                    ))}
                  </View>
                </View>
                <View style={styles.detail}>
                  <Text style={[s.heading, !devnet && s.warning]}>
                    {devnet ? 'Test funds only' : 'Real funds on mainnet'}
                  </Text>
                  <Text style={[s.meta, s.digits]}>
                    {devnet
                      ? `Send ${sol(amount)} back to your own wallet. You pay only the network fee; no token is purchased.`
                      : 'Swap SOL for the scanned token. Network fees and token account rent may apply.'}
                  </Text>
                  {devnet ? <Text style={s.meta}>The on-chain memo records this mint and score.</Text> : null}
                </View>
                <View>
                  <Text style={s.meta}>{wallet.account ? 'Signing wallet' : `Connect a wallet on ${mode}`}</Text>
                  {wallet.account ? <CopyAddress value={wallet.account.address} label="Wallet public key" /> : null}
                  {devnet && wallet.account && !busy && !receipt ? (
                    <Action label="Get devnet SOL" onPress={() => link(getFaucetUrl(wallet.account?.address))} />
                  ) : null}
                </View>
                {offer ? (
                  <View style={styles.detail}>
                    <Text style={s.heading}>Jupiter quote</Text>
                    <Text style={[s.text, s.digits]}>
                      {sol(amount)} for {tokenUnits(offer.quote.outAmount, offer.decimals)} {symbol}
                    </Text>
                    <Text style={[s.meta, s.digits]}>
                      Minimum: {tokenUnits(offer.quote.otherAmountThreshold, offer.decimals)} {symbol} at 0.5% slippage
                    </Text>
                  </View>
                ) : null}
                {receipt ? (
                  <View style={styles.detail}>
                    <Text
                      accessibilityLiveRegion="polite"
                      style={[
                        s.heading,
                        receipt.status === 'Confirmed on-chain' && s.positive,
                        receipt.status === 'Failed on-chain' && s.error,
                      ]}
                    >
                      {receipt.status}
                    </Text>
                    <CopyAddress value={receipt.sig} label="Transaction signature" />
                  </View>
                ) : null}
              </ScrollView>
              <View style={[s.inset, styles.actions]}>
                {error ? (
                  <Text accessibilityLiveRegion="polite" style={[s.meta, s.digits, s.error]}>
                    {error}
                  </Text>
                ) : null}
                {receipt ? (
                  <Action role="link" primary label="View on Solana Explorer" onPress={() => link(receipt.url)} />
                ) : (
                  <Action primary disabled={busy} onPress={act} label={label} />
                )}
              </View>
              <Attribution />
            </SafeAreaView>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </>
  )
}
const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.72)', justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '100%',
    backgroundColor: c.card,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    borderWidth: 1,
    borderColor: c.line,
    overflow: 'hidden',
  },
  header: { paddingVertical: 8, borderBottomWidth: 1, borderColor: c.line },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { padding: 16, gap: 12 },
  choices: { flexWrap: 'wrap' },
  instrument: { paddingBottom: 8 },
  detail: { padding: 12, gap: 4, borderWidth: 1, borderColor: c.line, borderRadius: 8, backgroundColor: c.bg },
  actions: { paddingVertical: 8, gap: 8, borderTopWidth: 1, borderColor: c.line },
})
