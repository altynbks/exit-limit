import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Animated, Easing, type ViewStyle } from 'react-native'

// Each transition starts at mount, with no delays or amount interpolation.
//   0 ms | content available
// 150 ms | updated quote
// 180 ms | positions or details
// 210 ms | saved alert
const timing = { quote: 150, content: 180, saved: 210 }
const Motion = createContext(false)
export function MotionProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    let pending = true
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      pending = false
      setEnabled(!reduced)
    })
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (pending) setEnabled(!reduced)
      })
      .catch(() => {})
    return () => {
      pending = false
      subscription.remove()
    }
  }, [])
  return <Motion.Provider value={enabled}>{children}</Motion.Provider>
}
export function Reveal({
  children,
  kind = 'content',
  style,
}: {
  children: ReactNode
  kind?: keyof typeof timing
  style?: ViewStyle
}) {
  const enabled = useContext(Motion)
  const [opacity] = useState(() => new Animated.Value(enabled ? (kind === 'quote' ? 0.8 : 0.45) : 1))
  useEffect(() => {
    if (!enabled) {
      opacity.setValue(1)
      return
    }
    const fade = Animated.timing(opacity, {
      toValue: 1,
      duration: timing[kind],
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    })
    fade.start()
    return () => fade.stop()
  }, [enabled, kind, opacity])
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>
}
