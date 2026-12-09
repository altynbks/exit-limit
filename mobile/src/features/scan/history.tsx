import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { Action, CopyAddress } from '../../components/terminal'
import { Entry, plainText, usd } from './model'
import { c, s } from './theme'

type Props = { entries: Entry[]; ready: boolean; run: (mint: string) => void; disabled: boolean }

export function History({ entries, ready, run, disabled }: Props) {
  return (
    <>
      <View style={s.stack}>
        <Text accessibilityRole="header" style={s.title}>
          Recent scans
        </Text>
        <Text style={[s.meta, s.digits]}>
          {ready ? `${entries.length} of 10 saved on this device` : 'Loading saved scans'}
        </Text>
      </View>
      {!ready ? <ActivityIndicator color={c.green} accessibilityLabel="Loading saved scans" /> : null}
      {ready && !entries.length ? (
        <View style={s.card}>
          <Text style={s.heading}>No scans yet</Text>
          <Text style={s.meta}>Scan a token to save its liquidity here. Re-check it later to compare.</Text>
        </View>
      ) : null}
      {entries.length ? (
        <View style={styles.ledger}>
          {entries.map((entry, index) => {
            const name = plainText(entry.name)
            const title = plainText(entry.symbol) || name || 'Solana token'
            return (
              <View key={entry.mint} style={[styles.entry, index > 0 && styles.separator]}>
                <View style={s.spread}>
                  <View style={s.fill}>
                    <Text style={s.heading}>{title}</Text>
                    {name && name !== title ? <Text style={s.meta}>{name}</Text> : null}
                  </View>
                  <Action label="Re-check" disabled={disabled} onPress={() => run(entry.mint)} />
                </View>
                <CopyAddress value={entry.mint} label="Token mint" />
                <View style={s.spread}>
                  <Text style={[s.meta, s.fill]}>Last liquidity</Text>
                  <Text style={[s.text, s.digits, styles.value]}>{usd(entry.liquidity)}</Text>
                </View>
                <Text style={[s.meta, s.digits]}>{new Date(entry.time).toLocaleString()}</Text>
              </View>
            )
          })}
        </View>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  ledger: { backgroundColor: c.card, borderWidth: 1, borderColor: c.line, borderRadius: 8 },
  entry: { padding: 12, gap: 4 },
  separator: { borderTopWidth: 1, borderColor: c.line },
  value: { flexShrink: 1, textAlign: 'right', fontWeight: '600' },
})
