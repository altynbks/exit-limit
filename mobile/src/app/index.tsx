import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Notifications from 'expo-notifications'
import { isAddress } from '@solana/kit'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Attribution, feedback } from '../components/terminal'
import { History } from '../features/scan/history'
import { Positions } from '../features/positions/screen'
import { Entry, fetchScan, isEntry, mintFrom, recent, Scan } from '../features/scan/model'
import { Scanner } from '../features/scan/scanner'
import { s } from '../features/scan/theme'

const historyKey = 'scan-before-you-buy:recent:v1'
const tabs = ['Positions', 'Scanner', 'Recent scans'] as const

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
})

export default function App() {
  const [tab, setTab] = useState<(typeof tabs)[number]>('Positions')
  const [alert, setAlert] = useState<{ mint: string; id: string }>()
  const [mint, setMint] = useState('')
  const [entries, setEntries] = useState<Entry[]>([])
  const [ready, setReady] = useState(false)
  const [storageNote, setStorageNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ scan: Scan; previous?: Entry }>()
  const running = useRef(false)
  const seenNotification = useRef('')
  const lastNotification = Notifications.useLastNotificationResponse()
  useEffect(() => {
    const mint = lastNotification?.notification.request.content.data?.mint
    const id = lastNotification?.notification.request.identifier
    if (id && id !== seenNotification.current && typeof mint === 'string' && isAddress(mint)) {
      seenNotification.current = id
      setAlert({ mint, id })
      setTab('Positions')
      Notifications.clearLastNotificationResponse()
    }
  }, [lastNotification])
  useEffect(() => {
    AsyncStorage.getItem(historyKey)
      .then((raw) => {
        const data = raw ? JSON.parse(raw) : []
        if (Array.isArray(data)) setEntries(data.filter(isEntry).slice(0, 10))
      })
      .catch(() => setStorageNote('Saved scans could not be loaded'))
      .finally(() => setReady(true))
  }, [])

  async function run(input: string) {
    if (!ready || running.current) return
    setTab('Scanner')
    setResult(undefined)
    const address = mintFrom(input)
    if (!address) {
      setError('Enter a valid Solana mint address')
      return
    }
    running.current = true
    setMint(address)
    setLoading(true)
    setError('')
    try {
      const scan = await fetchScan(address)
      setResult({ scan, previous: entries.find((e) => e.mint === address) })
      const next = recent(entries, {
        ...scan.token,
        liquidity: scan.liquidity_usd,
        pool: scan.pool_address,
        time: Date.now(),
      })
      setEntries(next)
      try {
        await AsyncStorage.setItem(historyKey, JSON.stringify(next))
        setStorageNote('')
      } catch {
        setStorageNote('This scan could not be saved to this device')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Scan failed. Try again.')
    } finally {
      running.current = false
      setLoading(false)
    }
  }

  return (
    <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={s.screen}>
      {tab === 'Positions' ? (
        <Positions key={alert?.id} alertMint={alert?.mint} />
      ) : tab === 'Scanner' ? (
        <Scanner {...{ mint, setMint, run, error, result, loading, storageNote }} disabled={!ready || loading} />
      ) : (
        <ScrollView style={s.fill} keyboardShouldPersistTaps="handled" contentContainerStyle={[s.wrap, s.page]}>
          <History {...{ entries, ready, run }} disabled={!ready || loading} />
          {storageNote ? (
            <Text accessibilityLiveRegion="polite" style={[s.meta, s.error]}>
              {storageNote}
            </Text>
          ) : null}
        </ScrollView>
      )}
      <Attribution />
      <View style={s.nav}>
        <View style={[s.wrap, s.row]} accessibilityRole="tablist">
          {tabs.map((name) => (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: name === tab }}
              style={({ pressed }) => [s.navItem, name === tab && s.navActive, pressed && s.pressed]}
              onPress={() => {
                feedback()
                setTab(name)
              }}
            >
              <Text style={[s.buttonText, name === tab && s.positive]}>{name}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </SafeAreaView>
  )
}
