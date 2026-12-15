import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { useRef, useState } from 'react'
import {
  AccessibilityInfo,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { ellipsify } from '../utils/ellipsify'
import { s } from './theme'

export function feedback(kind: 'press' | 'confirm' = 'press') {
  const request =
    Platform.OS === 'android'
      ? Haptics.performAndroidHapticsAsync(
          kind === 'confirm' ? Haptics.AndroidHaptics.Confirm : Haptics.AndroidHaptics.Virtual_Key,
        )
      : kind === 'confirm'
        ? Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
        : Haptics.selectionAsync()
  void request.catch(() => {})
}

export function Action({
  label,
  onPress,
  disabled,
  quiet,
  primary,
  selected,
  expanded,
  style,
  role = 'button',
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  quiet?: boolean
  primary?: boolean
  selected?: boolean
  expanded?: boolean
  style?: StyleProp<ViewStyle>
  role?: 'button' | 'link'
}) {
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ disabled: !!disabled, selected, expanded }}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={() => {
        feedback()
        onPress()
      }}
      style={({ pressed }) => [
        s.button,
        (quiet || role === 'link') && s.quiet,
        style,
        primary && s.primary,
        selected && s.selected,
        focused && s.focus,
        pressed && !primary && s.pressed,
        pressed && primary && s.pressedPrimary,
        disabled && s.disabledButton,
      ]}
    >
      <Text
        style={[s.buttonText, s.digits, selected && s.accent, primary && s.primaryText, disabled && s.disabledText]}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export function CopyAddress({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState<{ value: string; text: string }>()
  const attempt = useRef(0)
  async function copy() {
    const id = ++attempt.current
    const copied = await Clipboard.setStringAsync(value).catch(() => false)
    if (id !== attempt.current) return
    if (copied) feedback()
    setStatus({ value, text: copied ? 'Copied' : 'Try copy again' })
    AccessibilityInfo.announceForAccessibility(copied ? `${label} copied` : `Could not copy ${label.toLowerCase()}`)
  }
  const statusText = status?.value === value ? status.text : 'Copy'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Copy ${label.toLowerCase()} ${value}`}
      onPress={copy}
      style={({ pressed }) => [s.touch, styles.copy, pressed && s.pressed]}
    >
      <Text style={[s.text, s.mono, styles.key]}>
        {label === 'Token mint' ? 'Mint ' : ''}
        {ellipsify(value, 4, '...')}
      </Text>
      <Text style={[s.meta, statusText === 'Copied' && s.positive]}>{statusText}</Text>
    </Pressable>
  )
}

export function Attribution() {
  return (
    <Pressable
      accessibilityRole="link"
      style={({ pressed }) => [s.touch, s.footer, pressed && s.pressed]}
      onPress={() => {
        feedback()
        void Linking.openURL('https://www.coingecko.com/').catch(() => {})
      }}
    >
      <Text style={s.badge}>Data provided by CoinGecko</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  copy: {
    flexDirection: 'row',
    maxWidth: '100%',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  key: { flexShrink: 1 },
})
