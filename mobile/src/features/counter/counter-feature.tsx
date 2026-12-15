import { openURL } from 'expo-linking'
import { Text, View } from 'react-native'
import { Action } from '../../components/terminal'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { AppAddressLink } from '../../components/app-address-link'
import { formatError } from '../../utils/format-error'
import { useAirdropMutation } from '../account/data-access/use-airdrop-mutation'
import { useBalanceQuery } from '../account/data-access/use-balance-query'
import { useNetwork } from '../network/use-network'
import { s } from '../../components/theme'
import { useCounterQuery } from './data-access/use-counter-query'
import { useCounterProgram } from './data-access/use-counter-program'

export function CounterFeature() {
  const { account } = useMobileWallet()
  const { chain, getExplorerUrl, getFaucetUrl } = useNetwork()
  const airdropMutation = useAirdropMutation()
  const balanceQuery = useBalanceQuery()
  const counterQuery = useCounterQuery()
  const { incrementMutation, initializeMutation } = useCounterProgram()

  const count = counterQuery.data?.count
  const counterAddress = counterQuery.data?.address
  const isBusy =
    airdropMutation.isPending || counterQuery.isFetching || incrementMutation.isPending || initializeMutation.isPending
  const error = airdropMutation.error ?? counterQuery.error ?? incrementMutation.error ?? initializeMutation.error
  const mutation = count === null ? initializeMutation : incrementMutation
  const lastSignature = incrementMutation.data ?? initializeMutation.data
  const label = counterQuery.isError ? 'Retry' : count === null ? 'Initialize Counter' : 'Increment Counter'
  const hasNoSol = balanceQuery.data === 0n
  const isLocalnet = chain === 'solana:localnet'

  return (
    <View style={s.card}>
      <Text style={[s.heading, s.digits]}>
        Counter: {counterQuery.isLoading ? 'Loading' : count === null ? 'not initialized' : (count?.toString() ?? '?')}
      </Text>
      {typeof count === 'bigint' && counterAddress ? <AppAddressLink address={counterAddress} label="Counter" /> : null}
      <Action
        primary
        label={isBusy ? 'Working...' : label}
        disabled={isBusy}
        onPress={() => (counterQuery.isError ? void counterQuery.refetch() : mutation.mutate())}
      />
      {hasNoSol && isLocalnet ? (
        <Action
          disabled={isBusy}
          label={airdropMutation.isPending ? 'Working...' : 'Request airdrop'}
          onPress={() => airdropMutation.mutate()}
        />
      ) : null}
      {hasNoSol && !isLocalnet ? (
        <View style={s.stack}>
          <Text style={[s.meta, s.warning]}>Your wallet has no SOL to pay for transactions.</Text>
          <Action
            role="link"
            label="Open Solana faucet"
            onPress={() => void openURL(getFaucetUrl(account?.address.toString()))}
          />
        </View>
      ) : null}
      {lastSignature ? (
        <Action
          role="link"
          label="View transaction in Explorer"
          onPress={() => void openURL(getExplorerUrl(`tx/${lastSignature}`))}
        />
      ) : null}
      {error ? <Text style={[s.meta, s.error]}>{formatError(error)}</Text> : null}
    </View>
  )
}
