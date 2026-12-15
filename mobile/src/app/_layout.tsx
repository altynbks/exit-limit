import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createSolanaMainnet, MobileWalletProvider, type WalletAuthorization } from '@wallet-ui/react-native-kit'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import { c } from '../components/theme'

const cluster = createSolanaMainnet({
  url: process.env.EXPO_PUBLIC_SOLANA_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com',
})
const identity = { name: 'Exit Limit', uri: 'https://scan-before-you-buy-api.onrender.com' }
const queryClient = new QueryClient()
// Keep mainnet authorization separate from older builds' persisted devnet session.
let session: WalletAuthorization | undefined
const cache = {
  get: async () => session,
  set: async (auth: WalletAuthorization) => {
    session = auth
  },
  clear: async () => {
    session = undefined
  },
}

export default function Layout() {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'))
    return () => subscription.remove()
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <MobileWalletProvider cluster={cluster} identity={identity} cache={cache}>
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }} />
      </MobileWalletProvider>
    </QueryClientProvider>
  )
}
