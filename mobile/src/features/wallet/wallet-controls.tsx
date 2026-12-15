import { WalletArt } from '../../components/position-visuals'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useRef, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { Action, CopyAddress, feedback } from '../../components/terminal'
import { formatError } from '../../utils/format-error'
import { s, space } from '../../components/theme'
import { plainText } from '../market/model'
import { WalletSaleError, walletRequestMessage } from './errors'

export function walletMessage(error: unknown) {
  if (error instanceof WalletSaleError) return error.message
  const message = formatError(error)
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  const walletError = walletRequestMessage(error)
  if (walletError) return walletError
  if (/insufficient|not enough|AccountNotFound|Attempt to debit/i.test(message))
    return 'Not enough SOL to cover the network fee or create the USDC account.'
  if (/wallet.not.found|no wallet|activitynotfound/i.test(`${code} ${message}`))
    return 'No compatible wallet found. Install an Android wallet that supports Solana Mobile Wallet Adapter.'
  if (/AbortError|timed? ?out|aborted/i.test(message)) return 'The request timed out. Try again.'
  return plainText(message) || 'Wallet request failed. Try again.'
}

export function WalletHeader() {
  const { account, chain, connect, disconnect } = useMobileWallet()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  async function toggle() {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      if (account) await disconnect()
      else {
        await connect()
        feedback('confirm')
      }
    } catch (cause) {
      setError(walletMessage(cause))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <View style={[account ? s.rule : { flexGrow: 1 }, { paddingBottom: space.sm, gap: space.sm }]}>
      <View style={[s.spread, { flexWrap: 'wrap' }]}>
        <Text accessibilityRole="header" style={s.title}>
          Exit Limit
        </Text>
        <Text style={[s.meta, account && s.positive]}>{account ? 'Wallet connected' : 'Wallet disconnected'}</Text>
      </View>
      {!account && (
        <View style={s.heroStack}>
          <WalletArt />
          <Text accessibilityRole="header" style={[s.title, s.center]}>
            Check your exit price
          </Text>
          <Text style={[s.text, s.center]}>
            Connect your wallet to check what you could receive in USDC for part or all of a token balance.
          </Text>
        </View>
      )}
      {account && chain !== 'solana:mainnet' && (
        <Text accessibilityRole="alert" style={[s.text, s.warning]}>
          Switch to Solana’s main network in your wallet, then reconnect.
        </Text>
      )}
      <View style={[s.spread, { flexWrap: 'wrap' }]}>
        {account && <CopyAddress value={account.address} label="Wallet public key" />}
        <Action
          label={busy ? 'Waiting for wallet…' : account ? 'Disconnect' : 'Connect wallet'}
          primary={!account}
          quiet={!!account}
          style={account ? { maxWidth: '100%' } : { width: '100%' }}
          onPress={toggle}
          disabled={busy || Platform.OS !== 'android'}
        />
      </View>
      {error ? (
        <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
          {error}
        </Text>
      ) : null}
    </View>
  )
}
