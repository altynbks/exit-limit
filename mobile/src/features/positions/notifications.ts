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
import { apiUrl } from '../../utils/api'
import { timed } from '../wallet/execute'
import type { Position } from './model'

const storageKey = 'exit-limit:watch:v1'
const channelId = 'exit-alerts'

type Watch = { token: string; mint: string; amount: string; limit: number; expires: string; owner: string }
type WatchStatus = { watch: Watch; status: 'registered' | 'inactive' | 'blocked' | 'unknown' }

export const pushInBuild = () =>
  Platform.OS === 'android' && Constants.expoConfig?.extra?.androidPushConfigured === true

export async function activeWatch(): Promise<WatchStatus | null> {
  const raw = await AsyncStorage.getItem(storageKey)
  if (!raw) return null
  const watch: Watch = JSON.parse(raw)
  if (Date.parse(watch.expires) <= Date.now()) return { watch, status: 'inactive' }
  try {
    const registration = await register({ token: watch.token }, '/status')
    if (registration.enabled === false) return { watch, status: 'inactive' }
    if (
      registration.enabled !== true ||
      registration.mint !== watch.mint ||
      registration.amount !== watch.amount ||
      registration.limit !== watch.limit ||
      Date.parse(registration.expires) !== Date.parse(watch.expires)
    ) {
      return { watch, status: 'unknown' }
    }
    const permission = await getPermissionsAsync()
    return { watch, status: permission.granted ? 'registered' : 'blocked' }
  } catch {
    return { watch, status: 'unknown' }
  }
}

async function register(body: Record<string, string | number>, suffix = '') {
  return timed(async (signal) => {
    const response = await fetch(apiUrl(`liquidity-alert${suffix}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    const data = await response.json().catch(() => null)
    if (!response.ok || typeof data?.enabled !== 'boolean') {
      throw new Error(typeof data?.error === 'string' ? data.error : 'Android alert service unavailable.')
    }
    return data
  })
}

export async function enableWatch(position: Position, owner: string, limit: number) {
  if (!pushInBuild()) throw new Error('Android push setup is missing in this build.')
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
  if (!registration.enabled || !Number.isFinite(Date.parse(registration.expires))) {
    throw new Error('The backend did not confirm this alert.')
  }
  const watch: Watch = { token, mint: position.mint, amount, limit, expires: registration.expires, owner }
  await AsyncStorage.setItem(storageKey, JSON.stringify(watch))
  return watch
}

export async function disableWatch(token: string) {
  await register({ token })
  await AsyncStorage.removeItem(storageKey)
}
