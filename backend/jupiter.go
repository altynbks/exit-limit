package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const jupiterBase = "https://api.jup.ag/swap/v1"
const exitSlippageBps = "50"

type swapProxy struct {
	key      string
	proofKey []byte
	client   *http.Client
	ready    chan struct{}
	keyless  chan struct{}
}

func newSwapProxy(key string, client *http.Client) swapProxy {
	p := swapProxy{key: key, proofKey: []byte(key), client: client, ready: make(chan struct{}, 8)}
	if key == "" {
		// A public request must never imply a public HMAC secret.
		p.proofKey = make([]byte, 32)
		if _, err := rand.Read(p.proofKey); err != nil {
			panic(err)
		}
		p.ready = make(chan struct{}, 3)
		p.keyless = make(chan struct{}, 1)
	}
	return p
}

func exitQuotePath(mint, amount string) string {
	query := url.Values{"inputMint": {mint}, "outputMint": {usdcMint}, "amount": {amount},
		"slippageBps": {exitSlippageBps}, "swapMode": {"ExactIn"}}
	return "/quote?" + query.Encode()
}

func validExit(mint, amount string) bool {
	raw, err := strconv.ParseUint(amount, 10, 64)
	return validAddress(mint) && mint != usdcMint && err == nil && raw > 0 && strconv.FormatUint(raw, 10) == amount
}

// The build endpoint only accepts a quote this backend returned recently.
func (p swapProxy) quoteProof(quote, until string) string {
	mac := hmac.New(sha256.New, p.proofKey)
	mac.Write([]byte("exit-limit:quote:v1:" + until + ":"))
	mac.Write([]byte(quote))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (p swapProxy) available(w http.ResponseWriter) bool {
	w.Header().Set("Cache-Control", "no-store")
	if len(p.proofKey) > 0 {
		return true
	}
	writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Jupiter is not configured on this backend."})
	return false
}

func (p swapProxy) quote(w http.ResponseWriter, r *http.Request) {
	if !p.available(w) {
		return
	}
	mint, amount := r.URL.Query().Get("mint"), r.URL.Query().Get("amount")
	if !validExit(mint, amount) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Choose a valid token position and amount."})
		return
	}
	until := strconv.FormatInt(time.Now().Add(30*time.Second).Unix(), 10)
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, jupiterBase+exitQuotePath(mint, amount), nil)
	var quote json.RawMessage
	if err != nil || !p.upstream(w, req, &quote) {
		return
	}
	wire := string(quote)
	writeJSON(w, http.StatusOK, map[string]string{"quote": wire, "until": until, "proof": p.quoteProof(wire, until)})
}

func (p swapProxy) swap(w http.ResponseWriter, r *http.Request) {
	if !p.available(w) {
		return
	}
	var input struct {
		Payer string `json:"userPublicKey"`
		Quote string `json:"quoteResponse"`
		Until string `json:"until"`
		Proof string `json:"proof"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if json.NewDecoder(r.Body).Decode(&input) != nil || !validAddress(input.Payer) || len(input.Quote) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid sale review request."})
		return
	}
	expires, err := strconv.ParseInt(input.Until, 10, 64)
	if err != nil || time.Now().Unix() >= expires ||
		!hmac.Equal([]byte(input.Proof), []byte(p.quoteProof(input.Quote, input.Until))) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Quote expired or changed. Prepare a fresh sale."})
		return
	}
	body, err := json.Marshal(map[string]any{
		"userPublicKey": input.Payer, "quoteResponse": json.RawMessage(input.Quote), "wrapAndUnwrapSol": false,
		"dynamicComputeUnitLimit": true,
		"prioritizationFeeLamports": map[string]any{
			"priorityLevelWithMaxLamports": map[string]any{"priorityLevel": "medium", "maxLamports": 10000},
		},
	})
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid sale quote."})
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, jupiterBase+"/swap", strings.NewReader(string(body)))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Could not request a swap from Jupiter."})
		return
	}
	req.Header.Set("Content-Type", "application/json")
	var result struct {
		Transaction     string          `json:"swapTransaction"`
		SimulationError json.RawMessage `json:"simulationError"`
	}
	if p.upstream(w, req, &result) {
		writeJSON(w, http.StatusOK, result)
	}
}

func (p swapProxy) upstream(w http.ResponseWriter, req *http.Request, target any) bool {
	select {
	case p.ready <- struct{}{}:
		defer func() { <-p.ready }()
	default:
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "The swap service is busy. Try again shortly."})
		return false
	}
	if p.keyless != nil {
		// Jupiter allows one keyless request every two seconds, shared by quotes and swaps.
		select {
		case p.keyless <- struct{}{}:
			time.AfterFunc(2100*time.Millisecond, func() { <-p.keyless })
		case <-req.Context().Done():
			return false
		}
	} else {
		req.Header.Set("x-api-key", p.key)
	}
	err := requestJSON(p.client, req, target)
	if err == nil {
		return true
	}
	var status upstreamStatus
	if errors.As(err, &status) && int(status) == http.StatusTooManyRequests {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "Jupiter is busy. Wait a few seconds and refresh quotes."})
	} else if int(status) == http.StatusBadRequest {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "Jupiter could not find or build this route."})
	} else {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Jupiter is unavailable. Try again shortly."})
	}
	return false
}
