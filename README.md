# Exit Limit

Exit Limit is a native Expo Android app for Solana holders who want to know what their long-tail SPL positions can sell for. Connect your wallet, choose a position, compare selling 25% and 100% for USDC, and review a fresh quote before signing.

## What was built after 1 December 2026

**Exit Limit** adds wallet positions, a CoinGecko reserve sampler, position-sized Jupiter sell quotes, an Android exit alert and a reviewed sell transaction. The original **Scan Before You Buy** QR scanner and devnet test are available in the Scanner tab. The repository began on 9 December from an Expo Kit Anchor scaffold.

## Try Exit Limit

1. Connect a mainnet MWA wallet on Android. Choose a standard SPL position held in its associated token account, such as BONK. The demo backend tracks only mints in `WATCH_MINTS`.
2. Compare the 25% and full-position quotes. The app compares expected proceeds with the CoinGecko market estimate using the token amount and price. For tracked positions with a current sample, it also uses CoinGecko's USDC/USD price. Outside that coverage it uses 1 USDC ≈ $1. The percentage includes differences between the two price sources and any fees already included in the quote.
3. Pick an exit limit of 1%, 3% or 5%. A push-enabled deployment checks the registered full position when the same CoinGecko pool set shows a reserve drop of 20% or more in two consecutive samples. Push opens the position and refreshes the quotes. A watch lasts 48 hours and uses the amount at registration. Update or stop it if the position changes.
4. On the Android device, select **Review 25% sale** or **Review full sale**. Review the fresh estimate, the minimum output and the network fee. Select **Sign sale in wallet** only when ready to spend real mainnet funds. The app shows the transaction status and links to Solana Explorer.

For the APK judge check, use a wallet that holds one of the supported SPL tokens plus SOL for fees. A separate Fake Wallet devnet walkthrough appears below. It signs a self-transfer with a scan memo and can be run with test funds.

## Exit monitoring setup

In `backend/.env`, set `WATCH_MINTS` to a space-separated list of up to five Solana mints and `WATCH_FILE` to a writable file path on a persistent volume. The backend samples every five minutes while running. History starts with the first sample, expires after 24 hours, and needs at least three observations before it can detect a drop. The rolling comparison looks back up to one hour. A changed pool set or a stale sample pauses the trigger. The free Render blueprint monitors BONK while the process is awake and keeps samples in memory. Continuous monitoring requires an always-running service and a mounted persistent volume.

For Android push, link the Expo project, configure FCM v1 for `com.longtailscanner.app`, and supply the Firebase client configuration as `mobile/google-services.json` for local builds or the `GOOGLE_SERVICES_JSON` EAS file variable. The Go service needs `EXPO_PUSH_ACCESS_TOKEN` for authenticated requests to Expo. Push registration sends the mint, raw position amount, decimals, alert threshold and push token. The wallet address stays in the Android app. See the [Expo push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/).

**Demo outline (2:40).** Connect the wallet and choose a funded position (0:00–0:35). Open an exit alert and show the comparable CoinGecko reserve readings (0:35–1:20). Compare the two exit quotes (1:20–2:00). Review and sign a small sale in the wallet, then show its confirmation and updated position (2:00–2:40). When showing a historical event, identify it as recorded and show the original observation times.

## Architecture

```text
                         CoinGecko Analyst / Onchain API
                                      ^
                                      | API key stays here
                                      |
Seeker / Android                 Go scan proxy
Native Expo app  -- HTTPS -->  GET /api/v1/scan/{mint}
     |                              (30-second cache)
     |
     +-- native camera QR reader and local scan history
     +-- Solana Mobile Wallet Adapter --> wallet app --> Solana devnet / mainnet
     +-- Jupiter quote and swap API (mainnet only)
```

The scanner calls the proxy, which scores the first-ranked pool and returns `null` for unknown market values. Cached results may be up to 30 seconds old. No wallet is needed to scan. The devnet wallet action signs a self-transfer and memo.

Exit Limit reads the connected wallet's associated token accounts from Solana and requests sell quotes from Jupiter. The Go service samples pool reserves independently of the phone. When the reserve and quote checks pass, the push service sends the mint back to Android so the notification opens the relevant position.

## Requirements

- Node.js 24+ and npm; Go 1.22+ (see `backend/go.mod`).
- Android SDK, Java/JDK and a Seeker or Android emulator/device. Follow the [Expo Android setup guide](https://docs.expo.dev/get-started/set-up-your-environment/) and check the toolchain with `npx solana-mobile@latest doctor`.
- A CoinGecko API plan/key with access to the onchain endpoints below. The backend currently uses the **Pro API key header** and defaults to the Pro base URL; a Demo key is not interchangeable without changing backend authentication.
- A device-reachable HTTPS URL for the backend. On a physical phone, `localhost` refers to the phone, not your computer. Expo embeds `EXPO_PUBLIC_*` variables in the app; the backend URL is public, never a secret.

## Setup

### Go proxy

```sh
cd backend
cp .env.example .env
# Edit .env privately: set COINGECKO_API_KEY, and optionally PORT / CG_BASE_URL.
set -a
. ./.env
set +a
go run .
```

The default port is `8080`. Verify `GET /health`, then request `GET /api/v1/scan/{mint}` from a separate shell. Deploy behind HTTPS for device and release use. Do not commit `.env`; do not put the CoinGecko key in the mobile app, its Expo environment, EAS variables, APK or repository. See [`backend/README.md`](backend/README.md) for Docker and tests.

### Mobile app

```sh
cd mobile
npm ci
cp .env.example .env
# Set EXPO_PUBLIC_API_BASE_URL=https://your-device-reachable-backend
npm run android
```

The URL is the origin or base path only, without `/api/v1`. Restart Metro after changing it and rebuild the native app after native dependency or permission changes. `npm run android` builds a development client: Expo Go cannot run Mobile Wallet Adapter. A standalone release APK does not require Metro; release steps are below. No Anchor program deployment is required.

## Deploy the backend on Render

[Deploy to Render](https://render.com/deploy?repo=https://github.com/altynbks/scan-before-you-buy) and connect your GitHub account if prompted. The included [Blueprint](render.yaml) builds the Go backend from its Dockerfile on the free plan. Enter the Pro CoinGecko key from your local `backend/.env` in Render's `COINGECKO_API_KEY` prompt. Do not put it in GitHub or Expo.

After the deploy, open `https://<your-service>.onrender.com/health` and check that it returns `{"status":"ok"}`. Render's free service sleeps when idle, so the first scan after inactivity can be slow.

Open the service's root URL to scan a Solana mint in the browser. The Android app defaults to the project's Render service. Set `EXPO_PUBLIC_API_BASE_URL` to override it for another deployment.

## How Coingecko API is used

The Go proxy requests the following **exact GET paths**, under the default base `https://pro-api.coingecko.com/api/v3`:

| Endpoint                                                            | Use                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `/onchain/networks/solana/tokens/{mint}`                            | Token metadata and USD price                                                   |
| `/onchain/networks/solana/tokens/{mint}/info`                       | Token name/symbol and authority and holder-distribution signals when available |
| `/onchain/networks/solana/tokens/{mint}/pools`                      | First-ranked pool address, USD liquidity and creation time                     |
| `/onchain/networks/solana/pools/{pool_address}/trades?token={mint}` | Recent token trades used in the buy/sell risk signal                           |

The backend sends `COINGECKO_API_KEY` only in the `x-cg-pro-api-key` header to its configured CoinGecko base. It does not forward credentials across redirects. The app receives only the proxy response; **no CoinGecko API key is included in mobile configuration or source**. In production, restrict `CG_BASE_URL` and backend configuration to trusted operators and use HTTPS: the proxy sends its key to the configured host. Access and rate limits depend on your CoinGecko plan.

**Attribution: Market & onchain data provided by CoinGecko.** This notice is also visible in the scanner footer. Risk scores are calculated by this project using observed signals, not certified by CoinGecko or a guarantee of safety.

Exit Limit uses the same CoinGecko token and top-pools endpoints. The server stores time-stamped observations for up to three pools per mint, checks for a sustained drop on the same pool addresses, and uses the reserve signal to decide when to quote registered positions. The CoinGecko token and USDC prices determine the reference value used by the alert.

## How Solana Mobile is used

- The Expo/React Native Android app uses `expo-camera` for native QR scanning and supports manual Solana mint entry. It is not a WebView.
- The scaffold's `MobileWalletProvider` and `useMobileWallet` wrap Mobile Wallet Adapter (`transact` / authorization). Connect and disconnect are exposed in the scanner; the wallet approves signing and submission. Native wallet support requires an Android development build or standalone APK, not Expo Go.
- The result card's **Quick Buy / Test Swap** sheet defaults to **devnet** and 0.01 SOL. It constructs a System Program self-transfer and Memo transaction containing `Verified via CoinGecko LongTail Scanner: <MINT> Score <SCORE>`. The transfer goes back to the signer; the fee costs devnet SOL. The memo records the app's assessment, not an attestation signed by CoinGecko.
- An explicit switch to `mainnet-beta` fetches a Jupiter quote, shows the expected and minimum output at 0.5% slippage, then asks the wallet to approve a real swap. **Mainnet spends real funds.**

### Fake Wallet / Seeker judge walkthrough

1. Run the backend and install a development build or standalone APK on a Seeker or Android device. For the development build, run `npm run android` in `mobile/`.
2. Install Solana Mobile Fake Wallet: `npx solana-mobile@latest device install fakewallet`. Open the app, tap **Connect**, and approve. Fund that connected **devnet** address with more than the chosen amount plus fees using **Get devnet SOL** in the sheet.
3. Scan JUP or BONK, open **Quick Buy / Test Swap**, and leave the default **devnet** selection. Tap **Sign devnet test** and approve in Fake Wallet. Select **Send transaction to cluster**, not **Simulate submitted**.
4. Open the resulting Solana Explorer link to check the devnet signature, self-transfer and memo. The app labels it confirmed only after RPC confirms success. If confirmation is unavailable, check Explorer before retrying. A declined or unfunded request should show an error rather than a success receipt.
5. Optionally test a real mainnet swap with a supported wallet and a deliberate network switch. **Do not fund Fake Wallet with real mainnet assets.**

### Three-minute judge demo

| Time | What to show |
| --- | --- |
| 0:00–0:25 | On Android, open the installed APK. Explain the use case: a Seeker user sees a token QR and wants to inspect it before approving a trade. |
| 0:25–1:15 | Scan a QR for a Solana token, or paste its mint. In one result show liquidity, pool age, both authorities, the top 10 holders’ share, and recent buys and sells. Point out which observations explain a risk flag. |
| 1:15–2:35 | Tap **Connect**, approve in the wallet, then use **Quick Buy / Test Swap** and approve the devnet test. Show the confirmed signature in Solana Explorer. |
| 2:35–3:00 | Open the mainnet quote preview and explain its expected and minimum output. Return to the scanner without submitting a purchase. |

Before recording or handing the phone to a judge, verify the APK on that device, prepare a QR with a token mint, and fund the demo wallet with devnet SOL.

## Build an installable APK

The Android package is currently `com.longtailscanner.app` and the app version is `1.0.0` / Android `versionCode` 1. Confirm ownership of the package name **before the first release**; changing it later creates a different app. Increment `expo.version` and `expo.android.versionCode` in `mobile/app.json` for updates. Use the same release signing key for every update and keep its backup outside the repository.

### EAS cloud build

1. In `mobile/`, run `npm ci`, then `npx eas-cli@latest login` and `npx eas-cli@latest init` to link your own Expo project. This writes an EAS project ID to app configuration; commit that non-secret ID for reproducible builds.
2. In the linked EAS project's **production** environment, set `EXPO_PUBLIC_API_BASE_URL` to the deployed HTTPS backend URL. Never upload the CoinGecko key. EAS builds cannot rely on a local ignored `.env` being uploaded.
3. Run:

   ```sh
   npx eas-cli@latest build --platform android --profile production
   ```

   [`mobile/eas.json`](mobile/eas.json) selects an **APK**, not an AAB. Let EAS manage an Android release keystore or provide your own existing release credentials. Download the resulting APK from the EAS build page.

4. Verify the signing certificate as described below, install and exercise the release APK on Android, and attach it to a GitHub Release. Keep EAS's release credentials backed up and use the same signing key for updates.

### Local Gradle release APK

Install the Android SDK and build tools, JDK, and Node.js. Set `ANDROID_HOME` to the SDK. From `mobile/`, with `.env` containing the deployed backend URL:

```sh
npm ci
npx expo prebuild --platform android
(cd android && ./gradlew assembleRelease)
```

The generated APK is `mobile/android/app/build/outputs/apk/release/app-release.apk`. **Stock Expo prebuild may sign this release variant with the debug key. Do not publish that artifact as a production release.** Sign it with your own release keystore, kept outside the repository. If you do not already have a release keystore, create one interactively with `keytool -genkeypair -v -keystore <outside-repository-path> -alias <release-alias> -keyalg RSA -keysize 2048 -validity 10000`; enter passwords privately when prompted, then back up the keystore securely. The following re-signs the Gradle APK into a separate file using the SDK's `apksigner` (replace `<build-tools-version>` with the installed version). Supply the path, alias, and passwords from your secure local environment; do not put them in `app.json`, Git, or shell history.

```sh
# Set these from a secrets manager in your own shell:
# ANDROID_KEYSTORE_PATH, ANDROID_KEY_ALIAS, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_PASSWORD
# Continue from mobile/ after the Gradle build above.
APK=android/app/build/outputs/apk/release/app-release.apk
SIGNED=android/app/build/outputs/apk/release/exit-limit-release.apk
"$ANDROID_HOME/build-tools/<build-tools-version>/apksigner" sign \
  --ks "$ANDROID_KEYSTORE_PATH" --ks-key-alias "$ANDROID_KEY_ALIAS" \
  --ks-pass env:ANDROID_KEYSTORE_PASSWORD --key-pass env:ANDROID_KEY_PASSWORD \
  --out "$SIGNED" "$APK"
"$ANDROID_HOME/build-tools/<build-tools-version>/apksigner" verify --verbose --print-certs "$SIGNED"
```

Inspect the printed certificate and SHA-256 fingerprint: it must be your intended release key, **not `CN=Android Debug`**. For updates, compare it to the previous release. If you use EAS and local builds for the same app, use the same release key. Store the keystore and backups outside the repo; losing it prevents updates signed by that key. APKs from EAS should also be checked with `apksigner verify --print-certs` before release. Install it on a connected device with `adb install -r "$SIGNED"`, test camera, wallet handoff, and backend access, then upload the signed APK to GitHub Releases. The generated `android/` directory is ignored and can be recreated; never rely on hand-edits in it surviving prebuild.

## Screenshots and APK

Submission assets pending device verification. Publish the installable APK in GitHub Releases and link it here. Capture two to four screenshots or GIFs and link to the public demo video.

## Tests

```sh
(cd backend && go test ./...)
(cd mobile && node --test tests/*.test.ts && npx tsc --noEmit && npm run lint:check)
```

The mobile tests cover mint parsing, history, devnet transaction contents, wallet rejection/funding paths, confirmation handling, and Jupiter quote/build validation. A device test is still required for the camera, wallet handoff, network access and release signing.
