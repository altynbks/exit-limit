import { Image, StyleSheet, View } from 'react-native'
import { USDC } from '../features/wallet/transactions'
import { c } from './theme'

export function WalletArt() {
  return (
    <Image accessible={false} resizeMode="contain" source={require('../assets/wallet.png')} style={styles.wallet} />
  )
}

export const knownTokens: Partial<Record<string, { symbol: string; icon: number }>> = {
  [USDC]: { symbol: 'USDC', icon: require('../assets/usdc.png') },
  So11111111111111111111111111111111111111112: { symbol: 'WSOL', icon: require('../assets/sol.png') },
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: 'BONK', icon: require('../assets/bonk.png') },
  // Jupiter token metadata: https://static.jup.ag/jup/icon.png
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: 'JUP', icon: require('../assets/jup.png') },
}

export function MintMark({ mint }: { mint: string }) {
  const token = knownTokens[mint]
  if (token) return <Image accessible={false} resizeMode="contain" source={token.icon} style={styles.mark} />

  // Unknown mints retain a distinct mark even if they share a familiar ticker.
  let hash = 0
  for (const char of mint) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
  const color = ['#D4DADD', '#ADC1D6', '#DBCFBD', '#BEBBD0'][hash % 4]
  return (
    <View accessible={false} style={styles.mark}>
      {[0, 1, 2, 3, 4].map((y) => (
        <View key={y} style={styles.pixels}>
          {[0, 1, 2, 1, 0].map((x, i) => (
            <View
              key={i}
              style={[styles.pixel, ((hash >>> (2 + y * 3 + x)) & 1) === 1 && { backgroundColor: color }]}
            />
          ))}
        </View>
      ))}
    </View>
  )
}

export function Portion({ full }: { full: boolean }) {
  return (
    <View accessible={false} style={styles.portion}>
      {[0, 1, 2, 3].map((i) => (
        <View key={i} style={[styles.part, (full || i === 0) && styles.filled]} />
      ))}
    </View>
  )
}

export function ComparisonBar({
  value,
  maximum,
  highlight = false,
}: {
  value: number
  maximum: number
  highlight?: boolean
}) {
  if (!Number.isFinite(maximum) || maximum <= 0 || value < 0 || !Number.isFinite(value)) return null
  return (
    <View accessible={false} style={styles.track}>
      <View style={[styles.bar, { width: `${100 * (value / maximum)}%` }, highlight && styles.filled]} />
    </View>
  )
}

const styles = StyleSheet.create({
  wallet: { width: 120, height: 80, alignSelf: 'center' },
  mark: {
    width: 40,
    height: 40,
    backgroundColor: '#282F32',
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 1,
  },
  pixels: { flexDirection: 'row', gap: 1 },
  pixel: { width: 4, height: 4, borderRadius: 1 },
  portion: { flexDirection: 'row', gap: 3 },
  part: { height: 16, width: 6, borderRadius: 2, backgroundColor: c.line },
  filled: { backgroundColor: c.mint },
  track: { height: 5, backgroundColor: c.line, borderRadius: 3, overflow: 'hidden', marginBottom: 6 },
  bar: { height: '100%', backgroundColor: c.muted, borderRadius: 3 },
})
