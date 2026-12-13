import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import {
  AndroidImportance,
  getExpoPushTokenAsync,
  getPermissionsAsync,
  requestPermissionsAsync,
  setNotificationChannelAsync,
} from 'expo-notifications'
import { Platform } from 'react-native'
import { apiBase } from '../scan/model'
import { timed } from '../wallet/execute'
import type { Position } from './model'

const storageKey = 'exit-limit:watch:v1'
const channelId = 'exit-alerts'

type Watch = { token: string; mint: string; amount: string; limit: number; expires: string; owner: string }

export async function activeWatch(): Promise<Watch | null> {
  const raw = await AsyncStorage.getItem(storageKey)
  if (!raw) return null
  const watch: Watch = JSON.parse(raw)
  return Date.parse(watch.expires) > Date.now() ? watch : null
}

async function register(body: Record<string, string | number>) {
  return timed(async (signal) => {
    const response = await fetch(`${apiBase}/api/v1/liquidity-alert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw new Error('Android alerts are unavailable on this backend.')
    return response.json()
  })
}

export async function enableWatch(position: Position, owner: string, limit: number) {
  if (Platform.OS !== 'android') throw new Error('Exit alerts require the Android app.')
  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId
  if (!projectId) throw new Error('Android push setup is missing in this build.')
  await setNotificationChannelAsync(channelId, {
    name: 'Exit alerts',
    importance: AndroidImportance.DEFAULT,
  })
  const current = await getPermissionsAsync()
  const permission = current.granted ? current : await requestPermissionsAsync()
  if (!permission.granted) throw new Error('Allow notifications in Android settings to watch this position.')
  const { data: token } = await getExpoPushTokenAsync({ projectId })
  const amount = String(position.raw)
  const registration = await register({ token, mint: position.mint, amount, decimals: position.decimals, limit })
  const watch: Watch = { token, mint: position.mint, amount, limit, expires: registration.expires, owner }
  await AsyncStorage.setItem(storageKey, JSON.stringify(watch))
  return watch
}

export async function disableWatch(token: string) {
  await register({ token })
  await AsyncStorage.removeItem(storageKey)
}
