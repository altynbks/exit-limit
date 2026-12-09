import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createSolanaDevnet,
  createSolanaMainnet,
  MobileWalletProvider,
  type WalletAuthorization,
} from '@wallet-ui/react-native-kit'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { NetworkProvider } from '../features/network/network-provider'
import { c } from '../features/scan/theme'

const networks = [createSolanaDevnet(), createSolanaMainnet({ url: 'https://api.mainnet-beta.solana.com' })]
const identity = { name: 'Scan Before You Buy' }
const queryClient = new QueryClient()
// Keep the scaffold's persisted devnet authorization. Never reuse its token for mainnet.
let mainnetSession: WalletAuthorization | undefined
const mainnetCache = {
  get: async () => mainnetSession,
  set: async (auth: WalletAuthorization) => {
    mainnetSession = auth
  },
  clear: async () => {
    mainnetSession = undefined
  },
}

export default function Layout() {
  return (
    <QueryClientProvider client={queryClient}>
      <NetworkProvider
        networks={networks}
        render={({ selectedNetwork }) => (
          <MobileWalletProvider
            cluster={selectedNetwork}
            identity={identity}
            cache={selectedNetwork.id === 'solana:mainnet' ? mainnetCache : undefined}
          >
            <StatusBar style="light" />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }} />
          </MobileWalletProvider>
        )}
      />
    </QueryClientProvider>
  )
}
