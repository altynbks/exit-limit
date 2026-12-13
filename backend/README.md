# Long Tail scan proxy

In `backend/`, copy `.env.example` to `.env`, set `COINGECKO_API_KEY`, then run:

```sh
set -a; . ./.env; set +a
go run . # in another shell, request GET /api/v1/scan/<mint>
```

`GET /health` checks liveness. Scans use CoinGecko's first-ranked pool for liquidity, age (seconds), and recent trades. The buy/sell ratio counts trades for the requested mint and is `null` if there are no sells. Unknown market values are `null`. Higher scores mean fewer observed risk signals, not a guarantee of safety.

`GET /api/v1/liquidity/{mint}` returns observations for the configured `WATCH_MINTS`. At five-minute intervals, it records up to three pool reserves and a market reference price. The latest observation and the one immediately before it must both show a 20% drop against the oldest comparable observation from the past hour. Set `WATCH_FILE` to a file in a writable directory to keep the last day of samples after a restart.

With `EXPO_PUSH_ACCESS_TOKEN` configured, `POST /api/v1/liquidity-alert` sets one watch per Expo push token. A confirmed CoinGecko reserve signal triggers a Jupiter quote for the registered quantity. Expo receives a notification when the gap between the quote and the market estimate reaches the registered percentage. This endpoint accepts only configured mints and limits registrations to 20 devices for 48 hours. Setting an empty mint with the same push token removes the watch. The Android build must have its own FCM and EAS configuration.

Run `go test ./...`. For Docker, run `docker build -t longtail-scan .` and `docker run --rm --env-file .env -p 8080:8080 longtail-scan` (adjust the mapping if changing `PORT`).
