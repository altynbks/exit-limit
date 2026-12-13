import { StyleSheet, Text, View } from 'react-native'
import { CopyAddress } from '../../components/terminal'
import { Entry, liquidityChange, plainText, poolAge, Scan, usd } from './model'
import { c, risk, s } from './theme'

function authority(active: boolean | null | undefined, effect: string) {
  if (typeof active !== 'boolean') return 'Unavailable'
  return active ? effect : 'Disabled'
}

function tradePressure(trades: Scan['recent_trades']) {
  if (!trades) return 'Unavailable'
  const { buys, sells } = trades
  if (buys + sells === 0) return 'No trades in sample'
  return `${buys} buys · ${sells} sells${sells > 2 * buys && buys + sells >= 5 ? ' · heavy selling' : ''}`
}

export function Result({ scan, previous }: { scan: Scan; previous?: Entry }) {
  const { token, risk_score: score } = scan
  const { label, color } = risk[scan.risk_level]
  const flags = scan.warning_flags.map(plainText).filter(Boolean)
  return (
    <>
      <View>
        <Text accessibilityRole="header" style={s.title}>
          {plainText(token.name) || 'Unnamed token'}
        </Text>
        <Text style={s.meta}>{plainText(token.symbol) || 'Solana token'}</Text>
        <CopyAddress value={token.mint} label="Token mint" />
      </View>
      <View style={s.card}>
        <View style={styles.gaugeHeader}>
          <View style={s.stack}>
            <Text accessibilityRole="header" style={s.heading}>
              Risk score
            </Text>
            <Text style={[s.text, { color }]}>{label}</Text>
          </View>
          <Text style={[styles.score, s.digits, { color }]}>
            {score}
            <Text style={styles.maximum}> / 100</Text>
          </Text>
        </View>
        <View style={s.stack}>
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Risk score, higher means fewer observed signals"
            accessibilityValue={{ min: 0, max: 100, now: score }}
            style={styles.scale}
          >
            {Array.from({ length: 20 }, (_, index) => {
              const value = Math.max(0, Math.min(100, (score - index * 5) * 20))
              return (
                <View key={index} style={styles.segment}>
                  <View style={{ width: `${value}%`, backgroundColor: color, height: '100%' }} />
                </View>
              )
            })}
          </View>
          <View style={s.spread} importantForAccessibility="no-hide-descendants">
            {[0, 25, 50, 75, 100].map((value) => (
              <Text key={value} style={[s.meta, s.digits]}>
                {value}
              </Text>
            ))}
          </View>
        </View>
        <Text style={s.meta}>Higher scores mean fewer observed signals, not a guarantee of safety.</Text>
      </View>
      <View style={s.card}>
        <View style={s.stack}>
          <Text style={s.meta}>Live price (USD)</Text>
          <Text selectable style={[styles.price, s.digits]}>
            {usd(scan.price_usd, true)}
          </Text>
        </View>
        {[
          ['Liquidity (USD)', usd(scan.liquidity_usd)],
          ['Top pool age', poolAge(scan.pool_age_seconds)],
        ].map(([name, value]) => (
          <View key={name} style={[s.spread, styles.metric]}>
            <Text style={[s.meta, s.fill]}>{name}</Text>
            <Text selectable style={[s.text, s.digits, styles.value]}>
              {value}
            </Text>
          </View>
        ))}
        {previous ? <Text style={[s.meta, s.digits]}>{liquidityChange(scan, previous)}</Text> : null}
      </View>
      <View style={s.card}>
        <Text accessibilityRole="header" style={s.heading}>
          Token security and trading
        </Text>
        {[
          ['Mint authority', authority(scan.mint_authority_active, 'Can issue more tokens')],
          ['Freeze authority', authority(scan.freeze_authority_active, 'Can freeze token accounts')],
          [
            'Supply held by top 10',
            scan.top_10_holders_percent == null ? 'Unavailable' : `${scan.top_10_holders_percent.toFixed(2)}%`,
          ],
          ['Recent top-pool trades', tradePressure(scan.recent_trades)],
        ].map(([name, value]) => (
          <View key={name} style={[s.spread, styles.metric]}>
            <Text style={[s.meta, s.fill]}>{name}</Text>
            <Text style={[s.text, s.digits, styles.value]}>{value}</Text>
          </View>
        ))}
      </View>
      <View style={s.stack}>
        <Text accessibilityRole="header" style={s.heading}>
          Risk flags
        </Text>
        {flags.length ? (
          flags.map((flag, index) => (
            <Text key={index} style={[s.text, s.digits, s.rule, styles.flag]}>
              {flag}
            </Text>
          ))
        ) : (
          <Text style={s.meta}>No risk flags reported</Text>
        )}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  gaugeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  score: { color: c.text, fontSize: 44, fontWeight: '700', letterSpacing: -1.2 },
  maximum: { color: c.muted, fontSize: 17, fontWeight: '500', letterSpacing: 0, fontVariant: ['tabular-nums'] },
  scale: { flexDirection: 'row', gap: 3 },
  segment: { flex: 1, height: 10, backgroundColor: c.track },
  price: { color: c.text, fontSize: 28, fontWeight: '700', letterSpacing: -0.5 },
  metric: { paddingTop: 8, borderTopWidth: 1, borderColor: c.line },
  value: { flexShrink: 1, textAlign: 'right', fontWeight: '600' },
  flag: { paddingVertical: 8 },
})
