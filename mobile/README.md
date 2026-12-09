# Scan Before You Buy

A native Expo app for Solana Seeker. Scan a token QR code, paste a mint address, or try SOL, BONK, or JUP. Recent scans are saved only on the device. A re-check requests the same mint again and compares against the last snapshot if the pool is unchanged.

## Run on Android

1. Run the [scan backend](../backend/README.md) or deploy it to a device-reachable HTTPS URL.
2. In `mobile/`, run `npm ci` and copy `.env.example` to `.env`.
3. Set `EXPO_PUBLIC_API_BASE_URL` to the backend origin, without `/api/v1`. Use a URL the Seeker can reach, not `localhost`. Only the backend holds the CoinGecko credential.
4. With the Android SDK and a connected device, run `npm run android` to build and install the Expo development client. Rebuild after native dependency or permission changes.

The backend can serve a cached snapshot for up to 30 seconds, so an immediate re-check may show no change. Higher risk scores mean fewer observed signals, not that a token is safe.

## Android judge walkthrough: Fake Wallet on devnet

1. Use an Android **development build**, not Expo Go. Install Fake Wallet on a connected test device with `npx solana-mobile@latest device install fakewallet` and launch the app. No Anchor deployment is needed.
2. Tap **Connect** in the scanner and approve in Fake Wallet. Scan JUP or BONK. Open **Quick Buy / Test Swap**; each new sheet starts on **devnet** at **0.01 SOL**. If the account is unfunded, tap **Get devnet SOL** and fund the connected address with more than the selected amount (enough for fees as well).
3. Tap **Sign devnet test**, approve signing in Fake Wallet, then select **Send transaction to cluster**, not **Simulate submitted**. The System Program transfers the selected test amount back to the signer; the SPL Memo records the scanned mint and score. This is not a token purchase.
4. Tap **View on Solana Explorer**. Verify the devnet cluster, signature, self-transfer amount and memo. The app shows _Confirmed on-chain_ only when RPC confirms success. If confirmation is unavailable, check Explorer before retrying.
5. To test rejection, decline the wallet request. To test insufficient funds, use an empty devnet account. Neither case should show a successful receipt. Use **Disconnect** to clear the current network's authorization.

**Mainnet is optional and spends real SOL.** Do not fund Fake Wallet on mainnet. With a real MWA wallet, explicitly select `mainnet-beta`, connect, and request a Jupiter quote for a non-SOL mint. Review input, estimated output and minimum output (0.5% slippage) before approving. Quotes expire after 30 seconds. There is no fallback from devnet to mainnet.

Run the offline checks with `node --test tests/*.test.ts` on Node 24+, and `npx tsc --noEmit`.
