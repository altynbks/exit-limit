import { openURL } from 'expo-linking'
import { Text, View } from 'react-native'
import { useNetwork } from '../features/network/use-network'
import { s } from '../features/scan/theme'
import { Action, CopyAddress } from './terminal'

export function AppAddressLink({ address, label }: { address: string; label: string }) {
  const { getExplorerUrl } = useNetwork()
  return (
    <View style={s.spread}>
      <View style={s.fill}>
        <Text style={s.meta}>{label}</Text>
        <CopyAddress value={address} label={label} />
      </View>
      <Action role="link" label="Explorer" onPress={() => void openURL(getExplorerUrl(`address/${address}`))} />
    </View>
  )
}
