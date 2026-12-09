package main

import "testing"

func TestScore(t *testing.T) {
	ptr := func(v float64) *float64 { return &v }
	for _, tc := range []struct {
		name           string
		liquidity, age *float64
		buys, sells    int
		mint, freeze   string
		holders        *float64
		want, flags    int
		level          string
	}{
		{"at market thresholds", ptr(10000), ptr(86400), 2, 4, "no", "no", ptr(49.99), 100, 0, "LOW_RISK"},
		{"shallow pool", ptr(9999.99), ptr(86400), 5, 0, "no", "no", ptr(0), 45, 1, "HIGH_RISK"},
		{"young pool", ptr(10000), ptr(86399), 5, 0, "no", "no", ptr(0), 45, 1, "HIGH_RISK"},
		{"no buys", ptr(10000), ptr(86400), 0, 5, "no", "no", ptr(0), 80, 1, "LOW_RISK"},
		{"small trade sample", ptr(10000), ptr(86400), 0, 4, "no", "no", ptr(0), 95, 1, "LOW_RISK"},
		{"missing data", nil, nil, 0, 0, "unknown", "", nil, 35, 4, "HIGH_RISK"},
		{"authorities and concentration", ptr(10000), ptr(86400), 5, 0, "YES", "yes", ptr(50), 40, 3, "HIGH_RISK"},
		{"only one authority active", ptr(10000), ptr(86400), 2, 3, "yes", "unknown", ptr(0), 70, 2, "MEDIUM_RISK"},
		{"clamped to zero", ptr(0), ptr(0), 0, 5, "yes", "yes", ptr(100), 0, 6, "HIGH_RISK"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := score(tc.liquidity, tc.age, tc.buys, tc.sells, tc.mint, tc.freeze, tc.holders)
			if got.Score != tc.want || got.Level != tc.level || len(got.Warnings) != tc.flags || got.Warnings == nil {
				t.Fatalf("score = %+v; want %d, %s, %d flags", got, tc.want, tc.level, tc.flags)
			}
		})
	}
}
