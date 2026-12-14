package main

import (
	"context"
	"sync"
	"time"
)

type marketCache struct {
	sync.Mutex
	entries map[string]*entry
}

type entry struct {
	ready  chan struct{}
	until  time.Time
	result marketResult
	err    error
}

func (c *marketCache) get(ctx context.Context, mint string, load func(context.Context, string) (marketResult, error)) (marketResult, error) {
	c.Lock()
	now := time.Now()
	if e := c.entries[mint]; e != nil && (e.until.IsZero() || now.Before(e.until)) {
		c.Unlock()
		select {
		case <-e.ready:
			return e.result, e.err
		case <-ctx.Done():
			return marketResult{}, ctx.Err()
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
			return marketResult{}, errBusy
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
