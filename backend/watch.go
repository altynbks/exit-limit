package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

const samplingInterval = 5 * time.Minute
const usdcMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"

type poolSnapshot struct {
	Address    string  `json:"address"`
	ReserveUSD float64 `json:"reserve_usd"`
}

type liquiditySnapshot struct {
	At        time.Time      `json:"observed_at"`
	Pools     []poolSnapshot `json:"pools"`
	PriceUSD  float64        `json:"price_usd"`
	USDCPrice float64        `json:"usdc_price_usd"`
}

type liquidityWatch struct {
	sync.RWMutex
	file        string
	mints       []string
	history     map[string][]liquiditySnapshot
	pushEnabled bool
}

func openWatch(mints []string, file string) (*liquidityWatch, error) {
	w := &liquidityWatch{file: file, history: make(map[string][]liquiditySnapshot)}
	for _, mint := range mints {
		if !validAddress(mint) || mint == usdcMint {
			return nil, fmt.Errorf("invalid monitored mint: %s", mint)
		}
		if _, exists := w.history[mint]; !exists {
			w.mints = append(w.mints, mint)
			w.history[mint] = nil
		}
	}
	if len(w.mints) > 5 {
		return nil, errors.New("WATCH_MINTS supports up to five mints")
	}
	if file == "" {
		return w, nil
	}
	data, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return w, nil
	}
	if err != nil {
		return nil, err
	}
	var stored map[string][]liquiditySnapshot
	if err := json.Unmarshal(data, &stored); err != nil {
		return nil, err
	}
	for _, mint := range w.mints {
		w.history[mint] = stored[mint]
	}
	return w, nil
}

func (w *liquidityWatch) run(g gecko, afterSample func(string)) {
	if len(w.mints) == 0 {
		return
	}
	ticker := time.NewTicker(samplingInterval)
	defer ticker.Stop()
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		usdc, err := g.tokenMarket(ctx, usdcMint)
		cancel()
		usdcPrice := numeric(usdc.Price)
		if err == nil && usdcPrice != nil && *usdcPrice > 0 {
			for _, mint := range w.mints {
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
				err := w.sample(ctx, g, mint, *usdcPrice)
				cancel()
				if err != nil {
					log.Printf("liquidity sample for %s: %v", mint, err)
				} else {
					afterSample(mint)
				}
			}
		} else {
			log.Print("liquidity sample skipped: USDC reference price unavailable")
		}
		<-ticker.C
	}
}

func (w *liquidityWatch) sample(ctx context.Context, g gecko, mint string, usdcPrice float64) error {
	var pools envelope[[]resource[pool]]
	if err := g.get(ctx, "tokens/"+mint+"/pools", &pools); err != nil {
		return err
	}
	point := liquiditySnapshot{At: time.Now().UTC(), USDCPrice: usdcPrice}
	seen := make(map[string]bool)
	for _, item := range pools.Data {
		p := item.Attributes
		reserve, price := numeric(p.Liquidity), numeric(p.Price)
		if !validAddress(p.Address) || reserve == nil || seen[p.Address] {
			continue
		}
		seen[p.Address] = true
		if point.PriceUSD == 0 && price != nil {
			point.PriceUSD = *price
		}
		point.Pools = append(point.Pools, poolSnapshot{p.Address, *reserve})
		if len(point.Pools) == 3 {
			break
		}
	}
	if len(point.Pools) == 0 {
		return errors.New("no observed pool reserves")
	}
	if point.PriceUSD == 0 {
		market, err := g.tokenMarket(ctx, mint)
		if err != nil {
			return err
		}
		if price := numeric(market.Price); price != nil {
			point.PriceUSD = *price
		}
	}
	sort.Slice(point.Pools, func(i, j int) bool { return point.Pools[i].Address < point.Pools[j].Address })
	w.Lock()
	defer w.Unlock()
	previous := w.history[mint]
	if len(previous) > 0 && point.At.Sub(previous[len(previous)-1].At) < samplingInterval/2 {
		return nil
	}
	first := sort.Search(len(previous), func(i int) bool {
		return !previous[i].At.Before(point.At.Add(-24 * time.Hour))
	})
	w.history[mint] = append(previous[first:len(previous):len(previous)], point)
	if err := w.persist(); err != nil {
		w.history[mint] = previous
		return err
	}
	return nil
}

func (w *liquidityWatch) persist() error {
	if w.file == "" {
		return nil
	}
	return saveJSON(w.file, w.history)
}

func saveJSON(path string, value any) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".liquidity-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	writeErr := json.NewEncoder(f).Encode(value)
	closeErr := f.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func poolChange(baseline, current liquiditySnapshot) *float64 {
	if len(baseline.Pools) == 0 || len(baseline.Pools) != len(current.Pools) {
		return nil
	}
	var before, after float64
	for i, pool := range baseline.Pools {
		if pool.Address != current.Pools[i].Address {
			return nil
		}
		before += pool.ReserveUSD
		after += current.Pools[i].ReserveUSD
	}
	if before == 0 {
		return nil
	}
	change := 100 * (after/before - 1)
	return &change
}

type liquidityStatus struct {
	Latest      *liquiditySnapshot `json:"latest"`
	Baseline    *liquiditySnapshot `json:"baseline"`
	Change      *float64           `json:"reserve_change_pct"`
	State       string             `json:"state"`
	Attribution string             `json:"attribution"`
	Alerts      bool               `json:"alerts_enabled"`
}

func watchStatus(points []liquiditySnapshot, now time.Time) liquidityStatus {
	result := liquidityStatus{State: "collecting", Attribution: "Data provided by CoinGecko"}
	n := len(points)
	if n == 0 {
		return result
	}
	latest := points[n-1]
	result.Latest = &latest
	if now.Sub(latest.At) > 2*samplingInterval {
		result.State = "stale"
		return result
	}
	if n < 3 {
		return result
	}
	previous := points[n-2]
	first := sort.Search(n-2, func(i int) bool { return !points[i].At.Before(latest.At.Add(-time.Hour)) })
	if first == n-2 || latest.At.Sub(previous.At) > 2*samplingInterval {
		return result
	}
	baseline := points[first]
	result.Baseline = &baseline
	result.Change = poolChange(baseline, latest)
	earlier := poolChange(baseline, previous)
	switch {
	case result.Change == nil || earlier == nil:
		result.State = "pool_changed"
		result.Change = nil
	case *result.Change <= -20+1e-9 && *earlier <= -20+1e-9:
		result.State = "deteriorating"
	default:
		result.State = "observed"
	}
	return result
}

func (w *liquidityWatch) serve(rw http.ResponseWriter, r *http.Request) {
	w.RLock()
	defer w.RUnlock()
	points, tracked := w.history[r.PathValue("mint")]
	rw.Header().Set("Cache-Control", "no-store")
	if !tracked {
		writeJSON(rw, http.StatusNotFound, map[string]string{"error": "Mint is not monitored"})
		return
	}
	result := watchStatus(points, time.Now())
	result.Alerts = w.pushEnabled
	writeJSON(rw, http.StatusOK, result)
}
