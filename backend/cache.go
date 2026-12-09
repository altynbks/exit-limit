package main

import (
	"context"
	"sync"
	"time"
)

type scanCache struct {
	sync.Mutex
	entries map[string]*entry
}

type entry struct {
	ready  chan struct{}
	until  time.Time
	result scanResult
	err    error
}

func (c *scanCache) get(ctx context.Context, mint string, load func(context.Context, string) (scanResult, error)) (scanResult, error) {
	c.Lock()
	now := time.Now()
	if e := c.entries[mint]; e != nil && (e.until.IsZero() || now.Before(e.until)) {
		c.Unlock()
		select {
		case <-e.ready:
			return e.result, e.err
		case <-ctx.Done():
			return scanResult{}, ctx.Err()
		}
	}
	if len(c.entries) >= 1024 {
		for key, e := range c.entries {
			if !e.until.IsZero() && !now.Before(e.until) {
				delete(c.entries, key)
			}
		}
		if len(c.entries) >= 1024 {
			c.Unlock()
			return scanResult{}, errBusy
		}
	}
	e := &entry{ready: make(chan struct{})}
	c.entries[mint] = e
	c.Unlock()
	e.result, e.err = load(ctx, mint)
	c.Lock()
	if e.err != nil {
		delete(c.entries, mint)
	}
	e.until = time.Now().Add(30 * time.Second)
	close(e.ready)
	c.Unlock()
	return e.result, e.err
}
