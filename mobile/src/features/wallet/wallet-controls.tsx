import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useRef, useState } from 'react'
import { Platform, StyleSheet, Text, View } from 'react-native'
import { Action, CopyAddress, feedback } from '../../components/terminal'
import { formatError } from '../../utils/format-error'
import { plainText } from '../scan/model'
import { c, s } from '../scan/theme'

export function walletMessage(error: unknown) {
  const message = formatError(error)
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  if (
    /cancel|declin|reject|not signed|not sign all|authorization failed|not authorized/i.test(`${code} ${message}`) ||
    ['-1', '-3'].includes(code)
  )
    return 'Wallet request declined. You can try again.'
  if (/insufficient|not enough|AccountNotFound|Attempt to debit/i.test(message))
    return 'Insufficient SOL. Fund this wallet on the selected network for the amount and fees.'
  if (/wallet.not.found|no wallet|activitynotfound/i.test(`${code} ${message}`))
    return 'No compatible wallet found. Install Fake Wallet on Android for the devnet test.'
  if (code === '-4') return 'The wallet could not confirm submission. Check wallet activity before retrying.'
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
    <View style={styles.bar}>
      <View style={[s.wrap, s.inset, styles.inner]}>
        <View style={s.spread}>
          <View style={s.fill}>
            <View style={s.row}>
              <Text style={[s.meta, account && s.positive]}>{account ? 'Connected' : 'Wallet'}</Text>
              <Text style={[s.meta, styles.mode]}>{chain === 'solana:devnet' ? 'devnet' : 'mainnet-beta'}</Text>
            </View>
            {account ? (
              <CopyAddress value={account.address} label="Wallet public key" />
            ) : (
              <Text style={s.text}>Not connected</Text>
            )}
          </View>
          <Action
            label={busy ? 'Working...' : account ? 'Disconnect' : 'Connect'}
            onPress={toggle}
            disabled={busy || Platform.OS !== 'android'}
          />
        </View>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[s.meta, s.digits, s.error]}>
            {error}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { backgroundColor: c.card, borderBottomWidth: 1, borderColor: c.line },
  inner: { paddingVertical: 8, gap: 4 },
  mode: { flexShrink: 1 },
})
