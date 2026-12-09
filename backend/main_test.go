package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestScanProxy(t *testing.T) {
	const mint = "So11111111111111111111111111111111111111112"
	const pool = "11111111111111111111111111111111"
	const key = "backend-only-key"
	const prefix = "/onchain/networks/solana/"
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("x-cg-pro-api-key") != key || r.URL.Query().Has("x_cg_pro_api_key") {
			t.Error("expected key in upstream header only")
		}
		switch r.URL.RequestURI() {
		case prefix + "tokens/" + mint:
			fmt.Fprint(w, `{"data":{"attributes":{"price_usd":"1.25","volume_usd":{"h24":120}}}}`)
		case prefix + "tokens/" + mint + "/info":
			fmt.Fprint(w, `{"data":{"attributes":{"name":"Wrapped SOL","mint_authority":"yes","freeze_authority":"no","holders":{"distribution_percentage":{"top_10":"50.1"}}}}}`)
		case prefix + "tokens/" + mint + "/pools":
			fmt.Fprintf(w, `{"data":[{"attributes":{"address":%q,"reserve_in_usd":"12000","pool_created_at":"2020-01-01T00:00:00Z"}}]}`, pool)
		case prefix + "pools/" + pool + "/trades?token=" + mint:
			fmt.Fprintf(w, `{"data":[{"attributes":{"kind":"sell","to_token_address":%q}},{"attributes":{"kind":"sell","to_token_address":%q}},{"attributes":{"kind":"buy","from_token_address":%q}}]}`, mint, mint, mint)
		default:
			t.Errorf("unexpected request %s", r.URL.RequestURI())
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	h := routes(gecko{srv.URL, key, srv.Client()}.scan)
	for range 2 {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/scan/"+mint, nil))
		if w.Code != 200 || w.Header().Get("Access-Control-Allow-Origin") != "*" || strings.Contains(w.Body.String(), key) {
			t.Fatalf("scan status %d, body %s", w.Code, w.Body)
		}
		for _, want := range []string{`"name":"Wrapped SOL"`, `"price_usd":1.25`, `"volume_24h_usd":120`, `"liquidity_usd":12000`, `"buy_sell_ratio":2`, `"risk_score":55`, `"attribution":"Data provided by CoinGecko"`} {
			if !strings.Contains(w.Body.String(), want) {
				t.Errorf("missing %s in %s", want, w.Body)
			}
		}
	}
	if got := calls.Load(); got != 4 {
		t.Fatalf("upstream calls = %d, want 4 (cached second scan)", got)
	}
}
