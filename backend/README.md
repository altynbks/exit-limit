# Exit Limit backend

Run the Go API locally or deploy it behind HTTPS. Start with [the environment template](.env.example). With Go 1.26+, export the variables from `.env` and run `go run .` from this directory.

```sh
set -a
. ./.env
set +a
go run .
```

In PowerShell 7, load keys into the backend process environment:

```powershell
$env:COINGECKO_API_KEY = Read-Host 'CoinGecko Pro API key' -MaskInput
$env:JUPITER_API_KEY = Read-Host 'Jupiter API key' -MaskInput
go run .
```

Or use Docker with the environment file:

```powershell
docker build -t exit-limit-api .
docker run --rm --env-file .env -p 8080:8080 exit-limit-api
```

`render.yaml` at the repository root reuses the existing service name. Configure the keys in the service environment, the public HTTPS origin in the Android build and, if available, persistent writable storage for `WATCH_FILE`.

| Endpoint | Result |
| --- | --- |
| `GET /health` | Process liveness |
| `GET /api/v1/market/{mint}` | CoinGecko token metadata and price, USDC price and current pool reserves, with a 30-second cache |
| `GET /api/v1/exit/quote?mint=…&amount=…` | Jupiter exact-input quote to USDC at 50 bps. Amount is in raw SPL units |
| `POST /api/v1/exit/swap` | Builds an unsigned Jupiter transaction for a recent quote returned by this backend |
| `GET /api/v1/liquidity/{mint}` | Reserve observations and alert capability for a monitored mint. Untracked mints return 404 |
| `POST /api/v1/liquidity-alert` | Registers one watch per Expo token for 48 hours. The same token with no mint removes it |
| `POST /api/v1/liquidity-alert/status` | Checks a saved registration by push token |

The CoinGecko key is attached only to CoinGecko requests. A missing price or pool reserve stays unknown. Without a Jupiter key, the backend spaces requests at least two seconds apart. Set a server-side key for regular use and push alerts. The backend restricts mobile quote requests to exact-input exits to USDC. Swap builds accept the original, short-lived quote string returned by this backend. Builds return unsigned bytes. [Jupiter developer platform](https://developers.jup.ag/)

The sampler records up to three CoinGecko pools per configured mint every five minutes. It keeps reserve observations even when a token price is temporarily unavailable. Two recent samples with the same pools must show a 20% drop against the oldest comparable sample in the previous hour. A sample older than ten minutes is stale. Set `WATCH_FILE` to retain samples and push registrations across restarts. With in-memory storage, a backend restart clears them.

Expo push requires both `EXPO_PUSH_ACCESS_TOKEN` and `JUPITER_API_KEY`, a valid Android push token and a build configured for FCM. The API limits registration to 20 devices and configured mints only. The backend requests a quote for the registered amount when a reserve drop is confirmed and requires valid CoinGecko prices for both assets. A registration confirms that the server saved the watch. Delivery depends on Expo, FCM and Android permission.

Run `go test ./...`. Provide the device a reachable HTTPS deployment for the mainnet walkthrough.
