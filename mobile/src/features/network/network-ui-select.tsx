import { StyleSheet, View } from 'react-native'
import { Action } from '../../components/terminal'
import { s } from '../../components/theme'
import { useNetwork } from './use-network'

export function NetworkUiSelect() {
  const { networks, selectedNetwork, setSelectedNetwork } = useNetwork()
  return (
    <View style={[s.row, styles.choices]}>
      {networks.map((network) => (
        <Action
          key={network.id}
          label={network.label}
          selected={network.id === selectedNetwork.id}
          onPress={() => setSelectedNetwork(network)}
        />
      ))}
    </View>
  )
}
const styles = StyleSheet.create({ choices: { flexWrap: 'wrap' } })
