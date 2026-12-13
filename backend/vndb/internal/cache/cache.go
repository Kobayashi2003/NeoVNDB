// Package cache stores rendered API responses. The database only changes when
// an import is promoted, so the live generation's code goes at the front of
// every key: promoting a new one makes the previous generation's entries
// unreachable at once, with nothing to invalidate by hand.
package cache

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
)

type Cache interface {
	Get(ctx context.Context, key string) ([]byte, bool)
	Set(ctx context.Context, key string, value []byte)
	Name() string
	Close() error
}

// Key composes a cache key. parts are whatever changes the answer; each part
// is length-prefixed so no embedded delimiter byte can ever collide two tuples.
func Key(generation string, parts ...string) string {
	h := sha256.New()
	var lenBuf [24]byte
	for _, p := range parts {
		b := strconv.AppendInt(lenBuf[:0], int64(len(p)), 10)
		b = append(b, ':')
		_, _ = h.Write(b)
		_, _ = h.Write([]byte(p))
	}
	return "neovndb:" + generation + ":" + hex.EncodeToString(h.Sum(nil)[:12])
}

// Nop is the backend when caching is switched off.
type Nop struct{}

func (Nop) Get(context.Context, string) ([]byte, bool) { return nil, false }
func (Nop) Set(context.Context, string, []byte)        {}
func (Nop) Name() string                               { return "off" }
func (Nop) Close() error                               { return nil }
