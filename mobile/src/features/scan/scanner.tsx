import { CameraView, useCameraPermissions } from 'expo-camera'
import { useRef, useState } from 'react'
import { ActivityIndicator, Keyboard, Linking, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Action, feedback } from '../../components/terminal'
import { SwapSheet } from '../wallet/swap-sheet'
import { WalletHeader } from '../wallet/wallet-controls'
import { Entry, mintFrom, quickMints, Scan } from './model'
import { Result } from './result'
import { c, s } from './theme'

type Props = {
  mint: string
  setMint: (mint: string) => void
  run: (input: string) => void
  disabled: boolean
  loading: boolean
  error: string
  storageNote: string
  result?: { scan: Scan; previous?: Entry }
}

export function Scanner({ mint, setMint, run, disabled, loading, error, storageNote, result }: Props) {
  const [permission, requestPermission] = useCameraPermissions()
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [focused, setFocused] = useState(false)
  const capturing = useRef(false)
  const settings = permission?.canAskAgain === false && !permission.granted

  function submit(input: string) {
    Keyboard.dismiss()
    run(input)
  }

  async function start() {
    Keyboard.dismiss()
    setNote('')
    try {
      if (permission && !permission.granted && !permission.canAskAgain) {
        await Linking.openSettings()
        return
      }
      if (!(permission?.granted || (await requestPermission()).granted)) {
        setNote('Camera access is off. You can still paste a mint.')
        return
      }
      capturing.current = true
      setOpen(true)
    } catch {
      setNote('Could not open the camera. Paste a mint to continue.')
    }
  }

  function close() {
    capturing.current = false
    setOpen(false)
    setNote('')
  }

  return (
    <View style={s.fill}>
      <WalletHeader />
      <ScrollView
        key={open ? 'camera' : result ? 'result' : 'scanner'}
        style={s.fill}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[s.wrap, s.page]}
      >
        {result && !open ? (
          <Result {...result} />
        ) : (
          <>
            <View style={s.stack}>
              <Text accessibilityRole="header" style={s.title}>
                Scan Before You Buy
              </Text>
              <Text style={s.meta}>Check a Solana token before trading</Text>
            </View>
            <View style={styles.stage}>
              <View style={styles.preview}>
                {open && !disabled ? (
                  <CameraView
                    style={StyleSheet.absoluteFill}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onMountError={() => {
                      close()
                      setNote('Camera unavailable. Paste a mint to continue.')
                    }}
                    onBarcodeScanned={({ data }) => {
                      if (!capturing.current) return
                      const address = mintFrom(data)
                      if (!address) {
                        setNote('No Solana mint found in this QR code')
                        return
                      }
                      feedback('confirm')
                      close()
                      submit(address)
                    }}
                  />
                ) : null}
                <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={styles.finder}>
                  <View style={[styles.corner, styles.tl]} />
                  <View style={[styles.corner, styles.tr]} />
                  <View style={[styles.corner, styles.bl]} />
                  <View style={[styles.corner, styles.br]} />
                  <View style={styles.horizontal} />
                  <View style={styles.vertical} />
                </View>
              </View>
              <View style={styles.stageLabel}>
                <Text style={s.heading}>{open ? 'Align a QR code' : 'Scan a token QR'}</Text>
                <Text style={s.meta}>
                  {open ? 'Keep the code inside the frame' : 'Or enter its mint address below'}
                </Text>
              </View>
            </View>
          </>
        )}
        {note ? (
          <Text accessibilityLiveRegion="polite" style={[s.text, s.error]}>
            {note}
          </Text>
        ) : null}
        {error || (loading && !result) ? (
          <View style={[s.row, s.card]}>
            {error ? null : <ActivityIndicator color={c.green} />}
            <Text accessibilityLiveRegion="polite" style={[s.fill, s.text, !!error && s.error]}>
              {error || 'Checking the token and its top pool'}
            </Text>
          </View>
        ) : null}
        <View style={s.stack}>
          <Text style={s.meta}>Quick tests</Text>
          <View style={s.row}>
            {Object.entries(quickMints).map(([symbol, address]) => (
              <Action key={symbol} label={symbol} style={s.fill} disabled={disabled} onPress={() => submit(address)} />
            ))}
          </View>
        </View>
        {storageNote ? (
          <Text accessibilityLiveRegion="polite" style={[s.meta, s.error]}>
            {storageNote}
          </Text>
        ) : null}
      </ScrollView>
      <View style={styles.dock}>
        <View style={[s.wrap, s.inset, styles.controls]}>
          <TextInput
            accessibilityLabel="Solana mint address"
            placeholder="Enter or paste a Solana mint"
            placeholderTextColor={c.muted}
            style={[styles.input, s.mono, focused && s.selected]}
            value={mint}
            onChangeText={setMint}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            selectionColor={c.green}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!disabled}
            returnKeyType="search"
            onSubmitEditing={() => submit(mint)}
          />
          <View style={[s.row, styles.actions]}>
            <Action
              label={open ? 'Close camera' : settings ? 'Camera settings' : 'Open camera'}
              onPress={open ? close : start}
              disabled={!open && disabled}
            />
            <Action
              label="Scan mint"
              primary={!result}
              style={s.fill}
              disabled={disabled}
              onPress={() => submit(mint)}
            />
          </View>
          {result ? <SwapSheet scan={result.scan} /> : null}
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  stage: { backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: 8, overflow: 'hidden' },
  preview: { height: 192, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg, overflow: 'hidden' },
  stageLabel: { padding: 12, gap: 4, borderTopWidth: 1, borderColor: c.line },
  finder: { width: 140, height: 140, alignItems: 'center', justifyContent: 'center' },
  corner: { position: 'absolute', borderColor: c.green, width: 20, height: 20 },
  tl: { top: 0, left: 0, borderTopWidth: 2, borderLeftWidth: 2 },
  tr: { top: 0, right: 0, borderTopWidth: 2, borderRightWidth: 2 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 2, borderLeftWidth: 2 },
  br: { bottom: 0, right: 0, borderBottomWidth: 2, borderRightWidth: 2 },
  horizontal: { width: 28, height: 1, backgroundColor: c.muted },
  vertical: { position: 'absolute', height: 28, width: 1, backgroundColor: c.muted },
  dock: { borderTopWidth: 1, borderColor: c.line, backgroundColor: c.card },
  controls: { paddingVertical: 8, gap: 8 },
  actions: { alignItems: 'stretch' },
  input: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: c.text,
    fontSize: 14,
    backgroundColor: c.bg,
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 8,
  },
})
