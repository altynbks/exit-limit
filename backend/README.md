# Long Tail scan proxy

In `backend/`, copy `.env.example` to `.env`, set `COINGECKO_API_KEY`, then run:

```sh
set -a; . ./.env; set +a
go run . # in another shell, request GET /api/v1/scan/<mint>
```

`GET /health` checks liveness. Scans use CoinGecko's first-ranked pool for liquidity, age (seconds), and recent trades. The buy/sell ratio counts trades for the requested mint and is `null` if there are no sells. Unknown market values are `null`. Higher scores mean fewer observed risk signals, not a guarantee of safety.

Run `go test ./...`. For Docker, run `docker build -t longtail-scan .` and `docker run --rm --env-file .env -p 8080:8080 longtail-scan` (adjust the mapping if changing `PORT`).
