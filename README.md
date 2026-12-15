<p align="center">
  <img src="docs/exit-limit-banner.svg" alt="Exit Limit — know your exit before you sell" width="100%" />
</p>

<p align="center">
  <a href="https://scan-before-you-buy-api.onrender.com/health"><img src="https://img.shields.io/website?url=https%3A%2F%2Fscan-before-you-buy-api.onrender.com%2Fhealth&label=API&style=flat-square&logo=render&logoColor=white" alt="API status" /></a>
  <img src="https://img.shields.io/badge/Android-native-3DDC84?style=flat-square&logo=android&logoColor=white" alt="Native Android app" />
  <img src="https://img.shields.io/badge/Solana-mainnet-9945FF?style=flat-square&logo=solana&logoColor=white" alt="Solana mainnet" />
  <img src="https://img.shields.io/badge/Wallet-MWA-64748B?style=flat-square" alt="Mobile Wallet Adapter" />
</p>

<p align="center">
  <a href="https://github.com/altynbks/exit-limit">Repository</a> ·
  <a href="https://dashboard.render.com/web/srv-dccq6v59el5s73coo0l0">Live API</a> ·
  <a href="https://scan-before-you-buy-api.onrender.com/health">API health</a>
</p>

---

## Know your exit before you sell

Exit Limit is a native Android app for Solana wallet holders. Compare executable Jupiter quotes for a 25% or full token sale with a CoinGecko market estimate, review the amount and network fee, then approve or decline in your wallet. Monitored tokens also show pool-reserve history and can register an Android price alert.

> **Your wallet signs every sale.** Exit Limit prepares and checks the transaction; it never sells in the background.

### Built during Long Tail

Hackathon development began on December 9, 2026. The distinct feature built for this track is a native, wallet-connected exit workflow: compare 25% and full-position Jupiter quotes with CoinGecko market data, review and simulate the sale through Mobile Wallet Adapter before wallet approval, and monitor pool-reserve changes for alerts. The repository history records this work from December 9–15.

### At a glance

| Compare | Review | Monitor |
| --- | --- | --- |
| Jupiter sale quotes against CoinGecko market estimates | Expected and minimum USDC, slippage, network fee and quote expiry before wallet handoff | Pool reserve history and server-confirmed Android alerts for configured mints |

> Quote comparisons are estimates of execution impact. They are not a guarantee of the final amount; review the wallet request before approving.

## Run the backend

Use Go 1.26+ or Docker. Copy [backend/.env.example](backend/.env.example) to `backend/.env`, fill in the values locally, then export them in your shell and run `go run .` from `backend/`. See the [backend setup](backend/README.md) for PowerShell, Docker, deployment and API details.

| Server variable | Purpose |
| --- | --- |
| `COINGECKO_API_KEY` | Required CoinGecko Pro API key for Solana onchain token and pool data |
| `CG_BASE_URL` | Defaults to the CoinGecko Pro API origin and version path |
| `JUPITER_API_KEY` | Optional for quotes and unsigned sale reviews. Required for push alerts |
| `PORT` | HTTP port, defaults to `8080` |
| `WATCH_MINTS` | Space-separated list of up to five monitored mainnet mints |
| `WATCH_FILE` | Optional JSON file on persistent writable storage for samples and registrations |
| `EXPO_PUSH_ACCESS_TOKEN` | Enables Expo push on the server when Jupiter is configured |

The Render service is named `exit-limit-api`. Its existing public URL remains [scan-before-you-buy-api.onrender.com](https://scan-before-you-buy-api.onrender.com) after the rename. Check [`GET /health`](https://scan-before-you-buy-api.onrender.com/health). Store CoinGecko, Jupiter and Expo keys in Render’s secret configuration; keep them out of Git, Expo mobile variables and APKs.

## Run the Android app

1. From `mobile/`, run `npm ci` with Node.js 24 or later and copy [mobile/.env.example](mobile/.env.example) to `mobile/.env`.
2. Set `EXPO_PUBLIC_API_BASE_URL` to the HTTPS backend origin, without `/api/v1`. Optionally set `EXPO_PUBLIC_SOLANA_RPC_URL` to an app-safe Solana mainnet RPC URL. `EXPO_PUBLIC_*` values ship in the bundle.
3. With a JDK and the Android SDK installed, connect a device with USB debugging enabled and run `npm run android`. Install a mainnet wallet that supports Mobile Wallet Adapter. See the [mobile setup](mobile/README.md). [Solana Mobile Android testing](https://docs.solanamobile.com/recipes/general/test-with-any-android-device)

### What the app reads and signs

- **Solana Mobile.** The React Native Android build uses `@wallet-ui/react-native-kit` and native Mobile Wallet Adapter for authorization and wallet signing. The app reads mainnet balances through Solana RPC. The wallet is the only component that signs and submits sales after an explicit user action. Expo Go cannot run this native wallet integration.
- **Token support.** The portfolio shows positive, initialized Associated Token Accounts from the original SPL Token Program. Native SOL is used for fees and USDC is the proceeds currency. Token-2022, frozen and non-associated accounts are outside this build’s scope. A reported position needs a valid Jupiter route to sell. For small positions, 25% can round down to zero.
- **CoinGecko.** The backend fetches the token and USDC prices plus reserves in the highest-ranked pool with reported liquidity. The app shows attribution next to market and reserve data. It multiplies the sale quantity by the token’s USD price and converts the Jupiter quote using CoinGecko’s USDC price. If either price is missing, the comparison is unavailable. Pool reserves are a market observation. Jupiter provides executable quotes.
- **Sale review.** Selecting a sale requests a fresh exact-input quote, checks Solana mainnet and the current balance, and simulates the transaction including the expected SPL account changes. The review shows the expected and minimum USDC, 0.5% slippage tolerance, the network fee in SOL and an expiry countdown. The app checks the balance, fee funding and quote age again before opening the wallet. The valid quote window is up to 30 seconds.
- **Alerts.** The backend samples up to three pool reserves per monitored mint every five minutes. Two recent checks must show a drop of at least 20% against a comparable baseline with the same pools. A push also needs a fresh Jupiter quote for the saved amount below the selected 1%, 3% or 5% limit. The app shows if history is missing or stale, whether Android push is configured, and whether the server confirms the registration. The watch lasts 48 hours. Receiving a push opens the position for inspection.

## Build and install a release APK

The Android package is `com.longtailscanner.app`. Keep the existing package, linked EAS project and release signing key for updates. Before distributing an update to an installed release, increment `expo.android.versionCode` in [mobile/app.json](mobile/app.json).

1. From `mobile/`, run `npm ci` and `npx eas-cli@latest login` with access to the linked Expo project.
2. The EAS production profile points to the project's public Render service. If using a different backend, update `EXPO_PUBLIC_API_BASE_URL` in [mobile/eas.json](mobile/eas.json). To demo alerts, configure the Firebase client file and FCM credentials as described in the [mobile setup](mobile/README.md).
3. Run `npx eas-cli@latest build --platform android --profile production`. The profile produces an APK. Download it from the build page and verify it with the Android SDK’s `apksigner verify --print-certs <apk>`. Use the intended release certificate. [Expo APK build guide](https://docs.expo.dev/build-reference/apk/)
4. On the connected Android or Seeker, run `adb install -r <apk>`, or open the downloaded APK on the device and approve installation. Test with the actual release build before sharing it.

For a local installable build, run `npm run android:build` from `mobile/`, then run `./gradlew assembleDebug` in `mobile/android/` (`./gradlew.bat assembleDebug` in PowerShell). Use `npm run android` to start Metro for a development APK. For local release distribution, configure your release keystore, run `assembleRelease`, and verify the release certificate on `android/app/build/outputs/apk/release/app-release.apk`.

## Judge demo

1. Open Exit Limit on Android or Seeker. Tap **Connect wallet** and authorize a dedicated Solana mainnet wallet with a small, routable standard SPL position and SOL for fees.
2. Select the token and tap **Compare 25% and full exit**. Show the quoted USDC, the CoinGecko USD reference, the percentage gap and pool reserves. Point out any unavailable data.
3. Select **Review 25% sale**. Show expected and minimum USDC, slippage, fee and quote age. Cancel for a no-spend demo. To exercise the wallet handoff without selling, tap **Sign sale in wallet** and decline in the wallet. A real sale requires approval in the wallet.
4. Select a mint present in `WATCH_MINTS`. Show its actual history and alert status. If push is configured, set a limit and show the server-confirmed registration. A newly configured backend may still be collecting observations.

## Screenshots

Still frames from the Exit Limit demo video. Quote and market values reflect the recording time.

| Compare a partial exit | Review market and reserve data | Confirmed on-chain transaction |
| --- | --- | --- |
| <img src="docs/screenshots/exit-comparison.png" alt="Exit Limit comparing a 25% sale with the full position" width="280" /> | <img src="docs/screenshots/market-reserves.png" alt="Exit Limit market prices, pool reserves, and reserve history" width="280" /> | <img src="docs/screenshots/confirmed-sale.png" alt="Exit Limit showing a wallet-confirmed on-chain transaction" width="280" /> |

## Checks

```sh
(cd backend && go test ./...)
(cd mobile && node --test tests/*.test.ts && npx tsc --noEmit && npm run lint:check)
```

Offline checks use controlled responses for API behavior and transactions. Device verification covers wallet launch, authorization, review and decline or submission, Solana confirmation, and delivery of real Android push alerts.
