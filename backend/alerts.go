package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"sync"
	"time"
)

type exitAlert struct {
	Token    string    `json:"token"`
	Mint     string    `json:"mint"`
	Amount   string    `json:"amount"`
	Decimals int       `json:"decimals"`
	Limit    float64   `json:"limit"`
	Expires  time.Time `json:"expires"`
	Sent     bool      `json:"sent"`
}

type exitAlerts struct {
	sync.Mutex
	items  map[string]exitAlert
	watch  *liquidityWatch
	expo   string
	jup    string
	file   string
	client *http.Client
}

var expoPushToken = regexp.MustCompile(`^(ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]{10,120}\]$`)

func openAlerts(watch *liquidityWatch, expo, jup string) (*exitAlerts, error) {
	a := &exitAlerts{items: make(map[string]exitAlert), watch: watch, expo: expo, jup: jup, client: &http.Client{
		Timeout:       6 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
	if watch.file == "" {
		return a, nil
	}
	a.file = watch.file + ".alerts"
	data, err := os.ReadFile(a.file)
	if errors.Is(err, os.ErrNotExist) {
		return a, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &a.items); err != nil {
		return nil, err
	}
	if a.items == nil {
		a.items = make(map[string]exitAlert)
	}
	return a, nil
}

func (a *exitAlerts) configured() bool {
	return a.expo != "" && a.jup != ""
}

func (a *exitAlerts) status(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct{ Token string }
	r.Body = http.MaxBytesReader(w, r.Body, 2048)
	if json.NewDecoder(r.Body).Decode(&input) != nil || !expoPushToken.MatchString(input.Token) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid push registration"})
		return
	}
	a.Lock()
	alert, exists := a.items[input.Token]
	a.Unlock()
	a.watch.RLock()
	_, tracked := a.watch.history[alert.Mint]
	a.watch.RUnlock()
	if !a.configured() || !exists || !tracked || !time.Now().Before(alert.Expires) {
		writeJSON(w, http.StatusOK, map[string]bool{"enabled": false})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": true, "mint": alert.Mint, "amount": alert.Amount, "limit": alert.Limit, "expires": alert.Expires,
	})
}

func (a *exitAlerts) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input exitAlert
	r.Body = http.MaxBytesReader(w, r.Body, 2048)
	if json.NewDecoder(r.Body).Decode(&input) != nil || !expoPushToken.MatchString(input.Token) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid push registration"})
		return
	}
	if input.Mint != "" {
		if !a.configured() {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Push is unavailable on this deployment"})
			return
		}
		a.watch.RLock()
		_, tracked := a.watch.history[input.Mint]
		a.watch.RUnlock()
		raw, err := strconv.ParseUint(input.Amount, 10, 64)
		if !tracked || err != nil || raw == 0 || input.Decimals < 0 || input.Decimals > 18 ||
			(input.Limit != 1 && input.Limit != 3 && input.Limit != 5) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid position or limit"})
			return
		}
	}
	a.Lock()
	defer a.Unlock()
	now := time.Now()
	for key, alert := range a.items {
		if !now.Before(alert.Expires) {
			delete(a.items, key)
		}
	}
	old, exists := a.items[input.Token]
	if input.Mint == "" {
		delete(a.items, input.Token)
	} else {
		if !exists && len(a.items) >= 20 {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "All watch slots are in use"})
			return
		}
		input.Expires = now.Add(48 * time.Hour)
		input.Sent = exists && old.Mint == input.Mint && old.Amount == input.Amount && old.Limit == input.Limit && old.Sent
		a.items[input.Token] = input
	}
	if err := a.persist(); err != nil {
		if exists {
			a.items[input.Token] = old
		} else {
			delete(a.items, input.Token)
		}
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not save watch"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"enabled": input.Mint != "", "expires": input.Expires})
}

func (a *exitAlerts) persist() error {
	if a.file == "" {
		return nil
	}
	return saveJSON(a.file, a.items)
}

func (a *exitAlerts) check(mint string) {
	if !a.configured() {
		return
	}
	now := time.Now()
	a.watch.RLock()
	status := watchStatus(a.watch.history[mint], now)
	a.watch.RUnlock()
	if status.State != "deteriorating" && status.State != "observed" {
		return
	}
	a.Lock()
	var pending []exitAlert
	for _, alert := range a.items {
		if alert.Mint == mint && now.Before(alert.Expires) {
			pending = append(pending, alert)
		}
	}
	a.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	for _, alert := range pending {
		if ctx.Err() != nil {
			return
		}
		if status.State == "observed" {
			if alert.Sent {
				a.finish(alert, false, false)
			}
			continue
		}
		if alert.Sent {
			continue
		}
		if status.Latest.PriceUSD <= 0 || status.Latest.USDCPrice <= 0 {
			continue
		}
		gap, err := a.quoteGap(ctx, alert, status.Latest)
		if err != nil || gap < alert.Limit {
			continue
		}
		a.Lock()
		same := a.items[alert.Token] == alert
		a.Unlock()
		if !same {
			continue
		}
		removed, err := a.push(ctx, alert, gap)
		if err == nil {
			a.finish(alert, true, removed)
		} else {
			log.Printf("exit push: %v", err)
		}
	}
}

func (a *exitAlerts) finish(old exitAlert, sent, removed bool) {
	a.Lock()
	defer a.Unlock()
	if a.items[old.Token] != old {
		return
	}
	if removed {
		delete(a.items, old.Token)
	} else {
		updated := old
		updated.Sent = sent
		a.items[old.Token] = updated
	}
	if err := a.persist(); err != nil {
		log.Printf("saving exit push status: %v", err)
	}
}

func (a *exitAlerts) quoteGap(ctx context.Context, alert exitAlert, point *liquiditySnapshot) (float64, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, jupiterBase+exitQuotePath(alert.Mint, alert.Amount), nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("x-api-key", a.jup)
	var quote struct {
		InputMint, OutputMint, InAmount, OutAmount string
	}
	if err := requestJSON(a.client, req, &quote); err != nil {
		return 0, err
	}
	in, inErr := strconv.ParseUint(quote.InAmount, 10, 64)
	out, outErr := strconv.ParseUint(quote.OutAmount, 10, 64)
	if quote.InputMint != alert.Mint || quote.OutputMint != usdcMint || quote.InAmount != alert.Amount ||
		inErr != nil || outErr != nil || out == 0 || point.PriceUSD <= 0 || point.USDCPrice <= 0 {
		return 0, errors.New("invalid exit reference or quote")
	}
	referenceUSD := float64(in) / math.Pow10(alert.Decimals) * point.PriceUSD
	expectedUSD := float64(out) / 1e6 * point.USDCPrice
	return (1 - expectedUSD/referenceUSD) * 100, nil
}

func (a *exitAlerts) push(ctx context.Context, alert exitAlert, gap float64) (bool, error) {
	data, err := json.Marshal(map[string]any{
		"to": alert.Token, "title": "Full exit is over your limit",
		"body": fmt.Sprintf("After a CoinGecko reserve drop, the quote for your saved amount was %.1f%% below the market estimate.", gap),
		"data": map[string]string{"mint": alert.Mint}, "channelId": "exit-alerts", "ttl": 300,
	})
	if err != nil {
		return false, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://exp.host/--/api/v2/push/send", bytes.NewReader(data))
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bearer "+a.expo)
	req.Header.Set("Content-Type", "application/json")
	var ticket struct {
		Data struct {
			Status  string
			Details struct{ Error string }
		}
	}
	if err := requestJSON(a.client, req, &ticket); err != nil {
		return false, err
	}
	if ticket.Data.Details.Error == "DeviceNotRegistered" {
		return true, nil
	}
	if ticket.Data.Status != "ok" {
		return false, errors.New("Expo rejected the message")
	}
	return false, nil
}

type upstreamStatus int

func (status upstreamStatus) Error() string { return fmt.Sprintf("upstream HTTP %d", status) }

func requestJSON(client *http.Client, req *http.Request, target any) error {
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return upstreamStatus(resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(target)
}
