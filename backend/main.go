package main

import (
	"context"
	"embed"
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

//go:embed web/index.html web/scanner.css web/scanner.js
var scannerFiles embed.FS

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
	watch, err := openWatch(strings.Fields(os.Getenv("WATCH_MINTS")), os.Getenv("WATCH_FILE"))
	if err != nil {
		log.Fatal(err)
	}
	alerts, err := openAlerts(watch, os.Getenv("EXPO_PUSH_ACCESS_TOKEN"), os.Getenv("JUPITER_API_KEY"))
	if err != nil {
		log.Fatal(err)
	}
	watch.pushEnabled = alerts.expo != ""
	mux.HandleFunc("GET /api/v1/liquidity/{mint}", watch.serve)
	mux.HandleFunc("POST /api/v1/liquidity-alert", alerts.serve)
	mux.Handle("/", routes(cg.scan))
	go watch.run(cg, alerts.check)
	server := &http.Server{Addr: ":" + env("PORT", "8080"), Handler: mux,
		ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 12 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(server.ListenAndServe())
}

func routes(scan func(context.Context, string) (scanResult, error)) http.Handler {
	cache := scanCache{entries: make(map[string]*entry)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, scannerFiles, "web/index.html")
	})
	mux.HandleFunc("GET /scanner.css", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, scannerFiles, "web/scanner.css")
	})
	mux.HandleFunc("GET /scanner.js", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFileFS(w, r, scannerFiles, "web/scanner.js")
	})
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/v1/scan/{mint}", func(w http.ResponseWriter, r *http.Request) {
		mint := r.PathValue("mint")
		if !validAddress(mint) {
			writeJSON(w, 400, map[string]string{"error": "Invalid Solana mint address"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		result, err := cache.get(ctx, mint, scan)
		switch {
		case err == nil:
			writeJSON(w, 200, result)
		case errors.Is(err, errNotFound):
			writeJSON(w, 404, map[string]string{"error": "Token not found"})
		case errors.Is(err, errBusy):
			writeJSON(w, 503, map[string]string{"error": "Scan service busy; try again shortly"})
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
