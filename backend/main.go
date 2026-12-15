package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func main() {
	key := strings.TrimSpace(os.Getenv("COINGECKO_API_KEY"))
	if key == "" {
		log.Fatal("COINGECKO_API_KEY is required")
	}
	base, err := url.Parse(env("CG_BASE_URL", "https://pro-api.coingecko.com/api/v3"))
	if err != nil || (base.Scheme != "https" && base.Scheme != "http") || base.Host == "" || base.User != nil || base.ForceQuery || base.RawQuery != "" || base.Fragment != "" {
		log.Fatal("CG_BASE_URL must be an HTTP(S) base URL without credentials, query or fragment")
	}
	cg := gecko{strings.TrimRight(base.String(), "/"), key, &http.Client{
		Timeout: 5 * time.Second,
		// Never forward a credential to a redirect target.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/assetlinks.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "public, max-age=300")
		json.NewEncoder(w).Encode([]map[string]any{{
			"relation": []string{"delegate_permission/common.handle_all_urls"},
			"target": map[string]any{
				"namespace": "android_app",
				"package_name": "com.longtailscanner.app",
				"sha256_cert_fingerprints": []string{"14:EB:5F:E0:35:1F:95:7E:02:7C:9D:0F:FE:41:1B:A0:55:22:33:15:CD:63:AD:C7:1A:70:B1:89:61:F3:44:E7"},
			},
		}})
	})
	watch, err := openWatch(strings.Fields(os.Getenv("WATCH_MINTS")), os.Getenv("WATCH_FILE"))
	if err != nil {
		log.Fatal(err)
	}
	alerts, err := openAlerts(watch, strings.TrimSpace(os.Getenv("EXPO_PUSH_ACCESS_TOKEN")), strings.TrimSpace(os.Getenv("JUPITER_API_KEY")))
	if err != nil {
		log.Fatal(err)
	}
	watch.pushEnabled = alerts.configured()
	mux.HandleFunc("GET /api/v1/liquidity/{mint}", watch.serve)
	mux.HandleFunc("POST /api/v1/liquidity-alert", alerts.serve)
	mux.HandleFunc("POST /api/v1/liquidity-alert/status", alerts.status)
	jupiter := newSwapProxy(alerts.jup, alerts.client)
	mux.HandleFunc("GET /api/v1/exit/quote", jupiter.quote)
	mux.HandleFunc("POST /api/v1/exit/swap", jupiter.swap)
	usdcCache := marketCache{entries: make(map[string]*entry)}
	mux.Handle("/", routes(func(ctx context.Context, mint string) (marketResult, error) {
		return cg.market(ctx, mint, &usdcCache)
	}))
	go watch.run(cg, alerts.check)
	server := &http.Server{Addr: ":" + env("PORT", "8080"), Handler: mux,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 8 * time.Second, WriteTimeout: 12 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(server.ListenAndServe())
}

func routes(market func(context.Context, string) (marketResult, error)) http.Handler {
	cache := marketCache{entries: make(map[string]*entry)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/v1/market/{mint}", func(w http.ResponseWriter, r *http.Request) {
		mint := r.PathValue("mint")
		if !validAddress(mint) {
			writeJSON(w, 400, map[string]string{"error": "Invalid Solana mint address"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		result, err := cache.get(ctx, mint, market)
		switch {
		case err == nil:
			writeJSON(w, 200, result)
		case errors.Is(err, errNotFound):
			writeJSON(w, 404, map[string]string{"error": "Token not found"})
		case errors.Is(err, errBusy):
			writeJSON(w, 503, map[string]string{"error": "Market service busy; try again shortly"})
		case errors.Is(err, context.DeadlineExceeded):
			writeJSON(w, 504, map[string]string{"error": "CoinGecko timed out"})
		default:
			writeJSON(w, 502, map[string]string{"error": "CoinGecko data unavailable"})
		}
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func validAddress(s string) bool {
	if len(s) < 32 || len(s) > 44 {
		return false
	}
	const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
	var n, digit big.Int
	radix := big.NewInt(58)
	for i := range len(s) {
		v := strings.IndexByte(alphabet, s[i])
		if v < 0 {
			return false
		}
		n.Mul(&n, radix).Add(&n, digit.SetInt64(int64(v)))
	}
	return len(s)-len(strings.TrimLeft(s, "1"))+len(n.Bytes()) == 32
}
