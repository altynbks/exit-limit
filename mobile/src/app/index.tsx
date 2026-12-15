import { isAddress } from '@solana/kit'
import * as Notifications from 'expo-notifications'
import { useEffect, useRef, useState } from 'react'
import { SafeAreaView } from 'react-native-safe-area-context'
import { s } from '../components/theme'
import { Positions } from '../features/positions/screen'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
})

export default function App() {
  const [alert, setAlert] = useState<{ mint: string; id: string }>()
  const seen = useRef('')
  const response = Notifications.useLastNotificationResponse()
  useEffect(() => {
    const mint = response?.notification.request.content.data?.mint
    const id = response?.notification.request.identifier
    if (id && id !== seen.current && typeof mint === 'string' && isAddress(mint)) {
      seen.current = id
      setAlert({ mint, id })
      Notifications.clearLastNotificationResponse()
    }
  }, [response])

  return (
    <SafeAreaView style={s.screen}>
      <Positions alert={alert} />
    </SafeAreaView>
  )
}
