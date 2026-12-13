package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
)

var (
	errNotFound = errors.New("not found")
	errBusy     = errors.New("busy")
	errUpstream = errors.New("upstream data unavailable")
)

type gecko struct {
	base, key string
	client    *http.Client
}

type resource[T any] struct{ Attributes T }
type envelope[T any] struct{ Data T }
type number = json.RawMessage
type volume struct{ H24 number }

type metadata struct {
	Mint     string `json:"mint"`
	Name     string `json:"name"`
	Symbol   string `json:"symbol"`
	ImageURL string `json:"image_url"`
}

type tokenData struct {
	metadata
	Price  number `json:"price_usd"`
	Volume volume `json:"volume_usd"`
}

func (g gecko) tokenMarket(ctx context.Context, mint string) (tokenData, error) {
	var market envelope[*resource[tokenData]]
	if err := g.get(ctx, "tokens/"+mint, &market); err != nil {
		return tokenData{}, err
	}
	if market.Data == nil {
		return tokenData{}, errUpstream
	}
	return market.Data.Attributes, nil
}

type tokenInfo struct {
	metadata
	MintAuthority   string `json:"mint_authority"`
	FreezeAuthority string `json:"freeze_authority"`
	Holders         struct {
		Distribution struct {
			Top10 number `json:"top_10"`
		} `json:"distribution_percentage"`
	}
}

type pool struct {
	Address   string
	Liquidity number `json:"reserve_in_usd"`
	CreatedAt string `json:"pool_created_at"`
	Price     number `json:"token_price_usd"`
}

type trade struct {
	Kind string
	From string `json:"from_token_address"`
	To   string `json:"to_token_address"`
}

type scanResult struct {
	Token           metadata     `json:"token"`
	PriceUSD        *float64     `json:"price_usd"`
	Volume24hUSD    *float64     `json:"volume_24h_usd"`
	PoolAddress     string       `json:"pool_address,omitempty"`
	LiquidityUSD    *float64     `json:"liquidity_usd"`
	PoolAgeSeconds  *float64     `json:"pool_age_seconds"`
	BuySellRatio    *float64     `json:"buy_sell_ratio"`
	MintAuthority   *bool        `json:"mint_authority_active"`
	FreezeAuthority *bool        `json:"freeze_authority_active"`
	Top10Holders    *float64     `json:"top_10_holders_percent"`
	RecentTrades    *tradeCounts `json:"recent_trades"`
	Attribution     string       `json:"attribution"`
	assessment
}

type tradeCounts struct {
	Buys  int `json:"buys"`
	Sells int `json:"sells"`
}

func authorityActive(raw string) *bool {
	var active bool
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "yes":
		active = true
	case "no":
	default:
		return nil
	}
	return &active
}

func (g gecko) get(ctx context.Context, path string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.base+"/onchain/networks/solana/"+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("x-cg-pro-api-key", g.key)
	res, err := g.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 404:
		return errNotFound
	case 429:
		return errBusy
	case 200:
		return json.NewDecoder(io.LimitReader(res.Body, 2<<20)).Decode(dst)
	default:
		return errUpstream
	}
}

func (g gecko) scan(ctx context.Context, mint string) (scanResult, error) {
	path := "tokens/" + mint
	var market envelope[*resource[tokenData]]
	var info envelope[resource[tokenInfo]]
	var pools envelope[[]resource[pool]]
	var trades envelope[[]resource[trade]]
	if err := g.get(ctx, path, &market); err != nil {
		return scanResult{}, err
	}
	if market.Data == nil {
		return scanResult{}, errUpstream
	}
	if err := g.get(ctx, path+"/info", &info); err != nil && err != errNotFound {
		return scanResult{}, err
	}
	if err := g.get(ctx, path+"/pools", &pools); err != nil && err != errNotFound {
		return scanResult{}, err
	}
	m, i := market.Data.Attributes, info.Data.Attributes
	r := scanResult{Token: metadata{mint, cmp.Or(i.Name, m.Name), cmp.Or(i.Symbol, m.Symbol), cmp.Or(i.ImageURL, m.ImageURL)},
		PriceUSD: numeric(m.Price), Volume24hUSD: numeric(m.Volume.H24), Attribution: "Data provided by CoinGecko"}
	r.MintAuthority = authorityActive(i.MintAuthority)
	r.FreezeAuthority = authorityActive(i.FreezeAuthority)
	r.Top10Holders = numeric(i.Holders.Distribution.Top10)
	if r.Top10Holders != nil && *r.Top10Holders > 100 {
		r.Top10Holders = nil
	}
	var buys, sells int
	if len(pools.Data) > 0 {
		p := pools.Data[0].Attributes
		if !validAddress(p.Address) {
			return scanResult{}, errUpstream
		}
		r.PoolAddress, r.LiquidityUSD = p.Address, numeric(p.Liquidity)
		if created, err := time.Parse(time.RFC3339, p.CreatedAt); err == nil && !created.IsZero() {
			if age := time.Since(created).Seconds(); age >= 0 {
				r.PoolAgeSeconds = &age
			}
		}
		if err := g.get(ctx, "pools/"+p.Address+"/trades?token="+mint, &trades); err != nil && err != errNotFound {
			return scanResult{}, err
		}
		for _, item := range trades.Data {
			t := item.Attributes
			switch {
			case t.To == mint || (t.To == "" && t.From == "" && t.Kind == "buy"):
				buys++
			case t.From == mint || (t.To == "" && t.From == "" && t.Kind == "sell"):
				sells++
			}
		}
		if trades.Data != nil {
			r.RecentTrades = &tradeCounts{Buys: buys, Sells: sells}
		}
	}
	if sells > 0 {
		ratio := float64(buys) / float64(sells)
		r.BuySellRatio = &ratio
	}
	r.assessment = score(r.LiquidityUSD, r.PoolAgeSeconds, buys, sells, i.MintAuthority, i.FreezeAuthority, r.Top10Holders)
	return r, nil
}

func numeric(raw number) *float64 {
	v, err := strconv.ParseFloat(strings.Trim(string(raw), `"`), 64)
	if err != nil || v < 0 || math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	return &v
}
