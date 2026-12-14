package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestMarketProxy(t *testing.T) {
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
			fmt.Fprint(w, `{"data":{"attributes":{"name":"Wrapped SOL","symbol":"WSOL","price_usd":"1.25"}}}`)
		case prefix + "tokens/" + usdcMint:
			fmt.Fprint(w, `{"data":{"attributes":{"price_usd":"0.99"}}}`)
		case prefix + "tokens/" + mint + "/pools":
			fmt.Fprintf(w, `{"data":[{"attributes":{"address":%q,"reserve_in_usd":"12000"}}]}`, pool)
		default:
			t.Errorf("unexpected request %s", r.URL.RequestURI())
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	g := gecko{srv.URL, key, srv.Client()}
	usdc := marketCache{entries: make(map[string]*entry)}
	h := routes(func(ctx context.Context, mint string) (marketResult, error) { return g.market(ctx, mint, &usdc) })
	for range 2 {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/market/"+mint, nil))
		if w.Code != 200 || strings.Contains(w.Body.String(), key) {
			t.Fatalf("market status %d, body %s", w.Code, w.Body)
		}
		for _, want := range []string{`"name":"Wrapped SOL"`, `"price_usd":1.25`, `"usdc_price_usd":0.99`, `"liquidity_usd":12000`, `"attribution":"Data provided by CoinGecko"`} {
			if !strings.Contains(w.Body.String(), want) {
				t.Errorf("missing %s in %s", want, w.Body)
			}
		}
	}
	if got := calls.Load(); got != 3 {
		t.Fatalf("upstream calls = %d, want 3 (cached second request)", got)
	}
}

func TestSwapBuildUsesTheOriginalQuote(t *testing.T) {
	const key = "test-jupiter-key"
	builds := 0
	client := &http.Client{Transport: testHTTP(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("x-api-key") != key || r.URL.Host != "api.jup.ag" {
			t.Errorf("unexpected Jupiter request")
		}
		var body string
		switch r.URL.Path {
		case "/swap/v1/quote":
			if r.URL.Query().Get("inputMint") != testMint || r.URL.Query().Get("outputMint") != usdcMint ||
				r.URL.Query().Get("amount") != "9007199254740999" || r.URL.Query().Get("slippageBps") != "50" {
				t.Error("unexpected quote parameters")
			}
			body = `{"inAmount":"9007199254740999","outAmount":"1000","routePlan":[]}`
		case "/swap/v1/swap":
			builds++
			var request struct {
				UserPublicKey string
				QuoteResponse struct{ InAmount string }
			}
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil ||
				request.UserPublicKey != testMint || request.QuoteResponse.InAmount != "9007199254740999" {
				t.Error("build did not forward the original quote for the payer")
			}
			body = `{"swapTransaction":"test-unsigned-wire"}`
		default:
			t.Errorf("unexpected Jupiter path %s", r.URL.Path)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	proxy := newSwapProxy(key, client)
	quoted := httptest.NewRecorder()
	proxy.quote(quoted, httptest.NewRequest("GET", "/api/v1/exit/quote?mint="+testMint+"&amount=9007199254740999", nil))
	var quote map[string]string
	if quoted.Code != http.StatusOK || json.Unmarshal(quoted.Body.Bytes(), &quote) != nil {
		t.Fatalf("quote status %d, body %s", quoted.Code, quoted.Body)
	}
	for _, wire := range []string{quote["quote"], strings.Replace(quote["quote"], "1000", "1", 1)} {
		body, _ := json.Marshal(map[string]string{
			"userPublicKey": testMint, "quoteResponse": wire, "until": quote["until"], "proof": quote["proof"],
		})
		built := httptest.NewRecorder()
		proxy.swap(built, httptest.NewRequest("POST", "/api/v1/exit/swap", strings.NewReader(string(body))))
		want := http.StatusBadRequest
		if wire == quote["quote"] {
			want = http.StatusOK
		}
		if built.Code != want {
			t.Fatalf("build status = %d, want %d, body %s", built.Code, want, built.Body)
		}
	}
	if builds != 1 {
		t.Fatalf("Jupiter builds = %d, want 1", builds)
	}
}
