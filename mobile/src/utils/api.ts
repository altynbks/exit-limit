const productionOrigin = 'https://scan-before-you-buy-api.onrender.com'

export function apiUrl(path: string) {
  const base = (process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || productionOrigin).replace(/\/+$/, '')
  return `${base}/api/v1/${path}`
}
