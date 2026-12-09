package main

import "strings"

type assessment struct {
	Score    int      `json:"risk_score"`
	Level    string   `json:"risk_level"`
	Warnings []string `json:"warning_flags"`
}

// A higher score means fewer observed risk signals, not proof of safety.
func score(liquidity, age *float64, buys, sells int, mint, freeze string, top10 *float64) assessment {
	r := assessment{Score: 100, Warnings: []string{}}
	warn := func(cost int, text string) {
		r.Score -= cost
		r.Warnings = append(r.Warnings, text)
	}
	switch {
	case liquidity == nil:
		warn(30, "Pool liquidity is unavailable")
	case *liquidity < 10_000:
		warn(55, "Pool liquidity is below $10,000")
	}
	switch {
	case age == nil:
		warn(20, "Pool age is unavailable")
	case *age < 24*60*60:
		warn(55, "Pool is less than 24 hours old")
	}
	switch {
	case buys+sells < 5:
		warn(5, "Fewer than five recent trades; trade pressure is uncertain")
	case sells > 2*buys:
		warn(20, "Recent sells outnumber buys by more than two to one")
	}
	mint, freeze = strings.ToLower(strings.TrimSpace(mint)), strings.ToLower(strings.TrimSpace(freeze))
	if mint == "yes" {
		warn(20, "Mint authority is active: more tokens can be issued")
	}
	if freeze == "yes" {
		warn(20, "Freeze authority is active: token accounts can be frozen")
	}
	if top10 != nil && *top10 >= 50 && *top10 <= 100 {
		warn(20, "The top 10 holders own at least half of the token supply")
	}
	if (mint != "yes" && mint != "no") || (freeze != "yes" && freeze != "no") || top10 == nil || *top10 > 100 {
		warn(10, "Some authority or holder concentration data is unavailable")
	}
	r.Level = "LOW_RISK"
	switch {
	case r.Score < 50:
		r.Level = "HIGH_RISK"
	case r.Score < 80:
		r.Level = "MEDIUM_RISK"
	}
	r.Score = max(0, r.Score)
	return r
}
