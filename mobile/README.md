# Exit Limit for Android

Run the [backend](../backend/README.md) and put its HTTPS origin in `EXPO_PUBLIC_API_BASE_URL` in a local `.env` copied from [.env.example](.env.example). The optional `EXPO_PUBLIC_SOLANA_RPC_URL` is public to APK recipients. CoinGecko and Jupiter keys belong on the server.

Run `npm ci`, then `npm run android` with the Android SDK and a connected Android device. Use an Android development build or standalone APK and a mainnet Mobile Wallet Adapter wallet. For a distributable APK use the [release instructions](../README.md#build-and-install-a-release-apk).

## Android push

Register `com.longtailscanner.app` as an Android app in Firebase. For a local build place its client configuration in `mobile/google-services.json` or set `GOOGLE_SERVICES_JSON` to the file path. For an EAS build set `GOOGLE_SERVICES_JSON` as a file variable in the production environment. Configure the FCM V1 service-account credential in EAS. Use the linked project ID in [app.json](app.json). Rebuild the APK after configuring Firebase. [Expo FCM setup](https://docs.expo.dev/push-notifications/fcm-credentials/)

On the device, allow Android notifications, then enable an alert on a supported position. The Android build checks local permission and asks the backend to verify the saved registration. Test push delivery on the device independently. The backend evaluates only real samples and quotes.

## Device checks

Use a dedicated mainnet wallet with a standard SPL position held in its Associated Token Account and enough SOL for fees and any USDC-account rent. Confirm connect and disconnect, balance refresh, a genuine pair of exit quotes, a fresh review and wallet decline. To exercise a real sale, explicitly approve a small reviewed sale in the wallet and verify the signature in Solana Explorer. An empty wallet should show funding steps and a working refresh button.

Offline checks on Node.js 24+:

```sh
node --test tests/*.test.ts
npx tsc --noEmit
npm run lint:check
```
