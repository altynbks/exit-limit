package main

import (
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

type tokenData struct {
	Name   string `json:"name"`
	Symbol string `json:"symbol"`
	Price  number `json:"price_usd"`
}

type pool struct {
	Address   string `json:"address"`
	Liquidity number `json:"reserve_in_usd"`
}

type marketResult struct {
	Token struct {
		Mint   string `json:"mint"`
		Name   string `json:"name"`
		Symbol string `json:"symbol"`
	} `json:"token"`
	PriceUSD     *float64  `json:"price_usd"`
	USDCPriceUSD *float64  `json:"usdc_price_usd"`
	LiquidityUSD *float64  `json:"liquidity_usd"`
	PoolAddress  string    `json:"pool_address,omitempty"`
	PoolsError   bool      `json:"pools_unavailable"`
	FetchedAt    time.Time `json:"fetched_at"`
	Attribution  string    `json:"attribution"`
}

func (g gecko) tokenMarket(ctx context.Context, mint string) (tokenData, error) {
	var result envelope[*resource[tokenData]]
	if err := g.get(ctx, "tokens/"+mint, &result); err != nil {
		return tokenData{}, err
	}
	if result.Data == nil {
		return tokenData{}, errUpstream
	}
	return result.Data.Attributes, nil
}

func (g gecko) topPools(ctx context.Context, mint string) ([]resource[pool], error) {
	var result envelope[[]resource[pool]]
	err := g.get(ctx, "tokens/"+mint+"/pools", &result)
	return result.Data, err
}

func (g gecko) market(ctx context.Context, mint string, usdcCache *marketCache) (marketResult, error) {
	token, err := g.tokenMarket(ctx, mint)
	if err != nil {
		return marketResult{}, err
	}
	result := marketResult{
		PriceUSD: numeric(token.Price), FetchedAt: time.Now().UTC(),
		Attribution: "Data provided by CoinGecko",
	}
	result.Token.Mint, result.Token.Name, result.Token.Symbol = mint, token.Name, token.Symbol
	// Fetch independently so a missing quote reference never hides available pool data.
	usdc := make(chan *float64, 1)
	go func() {
		dollar, _ := usdcCache.get(ctx, usdcMint, func(ctx context.Context, mint string) (marketResult, error) {
			token, err := g.tokenMarket(ctx, mint)
			return marketResult{PriceUSD: numeric(token.Price)}, err
		})
		usdc <- dollar.PriceUSD
	}()
	pools, err := g.topPools(ctx, mint)
	result.PoolsError = err != nil && !errors.Is(err, errNotFound)
	for _, item := range pools {
		p := item.Attributes
		if reserve := numeric(p.Liquidity); validAddress(p.Address) && reserve != nil {
			result.PoolAddress, result.LiquidityUSD = p.Address, reserve
			break
		}
	}
	result.USDCPriceUSD = <-usdc
	return result, nil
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

func numeric(raw number) *float64 {
	v, err := strconv.ParseFloat(strings.Trim(string(raw), `"`), 64)
	if err != nil || v < 0 || math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	return &v
}
