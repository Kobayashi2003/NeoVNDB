package api

import (
	"context"
	"fmt"
	"strconv"
	"sync"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/cache"
	"github.com/kobayashi/neovndb/internal/config"
	"github.com/kobayashi/neovndb/internal/db"
)

func newCache(ctx context.Context, cfg *config.Config) (cache.Cache, error) {
	switch cfg.CacheBackend {
	case "off", "none", "":
		return cache.Nop{}, nil
	case "memory":
		return cache.NewMemory(cfg.CacheEntries, cfg.CacheBytes, cfg.CacheTTL), nil
	case "redis":
		if cfg.RedisURL == "" {
			return nil, fmt.Errorf("NEOVNDB_CACHE=redis needs NEOVNDB_REDIS_URL")
		}
		return cache.NewRedis(ctx, cfg.RedisURL, cfg.CacheTTL)
	default:
		return nil, fmt.Errorf("unknown cache backend %q", cfg.CacheBackend)
	}
}

type liveStateCtxKey struct{}

// withLiveState attaches one request's single-round-trip LiveState snapshot to
// ctx so masking and cache-key computation share it without extra DB calls.
func withLiveState(ctx context.Context, st db.LiveState) context.Context {
	return context.WithValue(ctx, liveStateCtxKey{}, st)
}

func liveStateOf(ctx context.Context) (db.LiveState, bool) {
	st, ok := ctx.Value(liveStateCtxKey{}).(db.LiveState)
	return st, ok
}

// generations reports which generation is live and which revision of the
// translations it is read with, which every cache key starts with; a masked
// request's keys say so too, and which build of the list masked it, so the two
// kinds of answer never mix and a rebuilt list is not answered from the old.
type generations struct {
	store *db.Store

	mu   sync.Mutex
	last string
	// The last withheld table seen, for when the catalog cannot be read.
	lastList uint32
}

// maskedSuffix starts the part of a masked request's key that the unmasked
// one lacks.
const maskedSuffix = "+m"

// fetch reads the live generation and catalog state in a single query and
// remembers the last known values for fallback on transient DB errors.
func (g *generations) fetch(ctx context.Context) (db.LiveState, error) {
	st, err := g.store.LiveState(ctx)
	if err != nil {
		return db.LiveState{}, err
	}
	g.record(st)
	return st, nil
}

func liveBaseKey(st db.LiveState, lang string) string {
	key := st.Code
	if st.LiveOID != 0 {
		key += "#" + strconv.FormatUint(uint64(st.LiveOID), 10)
	}
	key += "+t" + strconv.FormatInt(st.TransRevision, 10)
	if lang != "" {
		key += "@" + lang
	}
	return key
}

func (g *generations) baseKey(st db.LiveState) string {
	var lang string
	if g.store != nil {
		lang = g.store.TransLang()
	}
	return liveBaseKey(st, lang)
}

func (g *generations) record(st db.LiveState) {
	g.mu.Lock()
	if st.Code != "" {
		g.last = g.baseKey(st)
	}
	g.lastList = st.WithheldOID
	g.mu.Unlock()
}

// current returns the cache key prefix for ctx, reusing the LiveState resolved
// by the request middleware when present so cache hits cost one DB query total.
func (g *generations) current(ctx context.Context) string {
	key, err := g.currentExact(ctx)
	if err != nil {
		return g.fallback(query.MaskOf(ctx) != nil)
	}
	return key
}

// currentExact returns the cache key prefix for ctx without falling back to a
// stale generation on DB errors (reusing middleware LiveState when present).
func (g *generations) currentExact(ctx context.Context) (string, error) {
	if st, ok := liveStateOf(ctx); ok {
		return g.format(st, query.MaskOf(ctx) != nil), nil
	}
	st, err := g.fetch(ctx)
	if err != nil {
		return "", err
	}
	return g.format(st, query.MaskOf(ctx) != nil), nil
}

func (g *generations) format(st db.LiveState, masked bool) string {
	var key string
	if st.Code != "" {
		key = g.baseKey(st)
	} else {
		g.mu.Lock()
		key = g.last
		g.mu.Unlock()
	}
	if masked {
		key += maskedSuffix + strconv.FormatUint(uint64(st.WithheldOID), 10)
	}
	return key
}

func (g *generations) fallback(masked bool) string {
	g.mu.Lock()
	key := g.last
	oid := g.lastList
	g.mu.Unlock()
	if masked {
		key += maskedSuffix + strconv.FormatUint(uint64(oid), 10)
	}
	return key
}
