package main

import (
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const testMint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"

func TestWatchNeedsTwoComparableReserveDrops(t *testing.T) {
	now := time.Now().UTC()
	point := func(minutes int, pool string, reserve float64) liquiditySnapshot {
		return liquiditySnapshot{At: now.Add(time.Duration(minutes) * time.Minute),
			Pools: []poolSnapshot{{Address: pool, ReserveUSD: reserve}}, PriceUSD: 1, USDCPrice: 1}
	}
	history := []liquiditySnapshot{point(-10, "pool", 100), point(-5, "pool", 85), point(0, "pool", 70)}
	if status := watchStatus(history, now); status.State != "observed" {
		t.Fatalf("one drop crossing threshold: %+v", status)
	}
	history[1].Pools[0].ReserveUSD = 75
	if status := watchStatus(history, now); status.State != "deteriorating" || *status.Change > -29 {
		t.Fatalf("two comparable drops: %+v", status)
	}
	if status := watchStatus(history, now.Add(15*time.Minute)); status.State != "stale" {
		t.Fatalf("old sample: %+v", status)
	}
	history[2].Pools[0].Address = "other pool"
	if status := watchStatus(history, now); status.State != "pool_changed" || status.Change != nil {
		t.Fatalf("different pool: %+v", status)
	}
}

func TestWatchReloadsHistory(t *testing.T) {
	file := filepath.Join(t.TempDir(), "watch.json")
	w, err := openWatch([]string{testMint}, file)
	if err != nil {
		t.Fatal(err)
	}
	w.history[testMint] = []liquiditySnapshot{{At: time.Now().UTC()}}
	if err := w.persist(); err != nil {
		t.Fatal(err)
	}
	reloaded, err := openWatch([]string{testMint}, file)
	if err != nil || len(reloaded.history[testMint]) != 1 {
		t.Fatalf("could not reload history: %v", err)
	}
}

type testHTTP func(*http.Request) (*http.Response, error)

func (send testHTTP) RoundTrip(r *http.Request) (*http.Response, error) { return send(r) }

func TestAlertQuotesActualAmountAndDeduplicates(t *testing.T) {
	now := time.Now().UTC()
	w, err := openWatch([]string{testMint}, "")
	if err != nil {
		t.Fatal(err)
	}
	w.history[testMint] = []liquiditySnapshot{
		{At: now.Add(-10 * time.Minute), Pools: []poolSnapshot{{"pool", 100}}},
		{At: now.Add(-5 * time.Minute), Pools: []poolSnapshot{{"pool", 75}}},
		{At: now, Pools: []poolSnapshot{{"pool", 70}}, PriceUSD: 1, USDCPrice: 1},
	}
	a, err := openAlerts(w, "test-expo-key", "test-jupiter-key")
	if err != nil {
		t.Fatal(err)
	}
	const token = "ExpoPushToken[test-device-123]"
	alert := exitAlert{Token: token, Mint: testMint, Amount: "100", Limit: 3, Expires: now.Add(time.Hour)}
	a.items[token] = alert
	quotes, pushes := 0, 0
	output := "99000000"
	a.client.Transport = testHTTP(func(req *http.Request) (*http.Response, error) {
		var response string
		switch req.URL.Host {
		case "api.jup.ag":
			quotes++
			if got := req.URL.Query().Get("amount"); got != "100" {
				t.Errorf("quote amount = %q", got)
			}
			data, _ := json.Marshal(map[string]string{"inputMint": testMint, "outputMint": usdcMint,
				"inAmount": "100", "outAmount": output})
			response = string(data)
		case "exp.host":
			pushes++
			body, _ := io.ReadAll(req.Body)
			if !strings.Contains(string(body), testMint) || req.Header.Get("Authorization") != "Bearer test-expo-key" {
				t.Error("push missing mint or authentication")
			}
			response = `{"data":{"status":"ok"}}`
		default:
			t.Fatalf("unexpected host %s", req.URL.Host)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(response))}, nil
	})
	a.check(testMint)
	if pushes != 0 {
		t.Fatal("a reserve drop alone should not send a push")
	}
	output = "90000000"
	a.check(testMint)
	a.check(testMint)
	if quotes != 2 || pushes != 1 || !a.items[token].Sent {
		t.Fatalf("quotes=%d pushes=%d sent=%v", quotes, pushes, a.items[token].Sent)
	}
}
