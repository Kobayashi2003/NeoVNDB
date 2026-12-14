package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/kobayashi/neovndb/internal/api/query"
)

const (
	// siteStatsTimeout bounds one count of the whole mirror: seconds normally.
	siteStatsTimeout = 2 * time.Minute
	// siteStatsCheck is how often the server looks for a new generation to
	// count before anyone asks.
	siteStatsCheck = time.Minute
)

// siteStats holds the mirror counted once per generation and translation
// revision, outside the response cache: counting takes seconds, longer than
// a request may run, and the answer only changes with an import.
type siteStats struct {
	// mu guards only the in-memory bodies map (never held across I/O).
	mu sync.RWMutex
	// buildMu serializes recomputation without blocking cache hits.
	buildMu sync.Mutex
	// The replies, encoded, by the generations key each was counted under:
	// the live generation's, and its masked one's.
	bodies map[string][]byte
}

// keepSiteStats counts each new generation as soon as it is live, both ways,
// so the statistics page never waits on a count.
func (s *Server) keepSiteStats(ctx context.Context) {
	tick := time.NewTicker(siteStatsCheck)
	defer tick.Stop()
	for {
		ways := []context.Context{ctx}
		// An error only skips the masked count; a guest asking waits for one.
		if st, err := s.gen.fetch(ctx); err == nil && st.WithheldReady {
			ways = append(ways, query.WithMask(ctx, s.mask))
		}
		for _, way := range ways {
			if _, err := s.siteStatsBody(way); err != nil && ctx.Err() == nil {
				s.log.Warn("counting the site statistics", "err", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// siteStatsBody is the reply for the live generation, counted now if it has
// not been. Cache hits reuse the request's LiveState under RLock without DB
// I/O or waiting on another mode's build; misses serialize via buildMu and
// bind the cache key to the REPEATABLE READ snapshot returned by SiteStats.
func (s *Server) siteStatsBody(ctx context.Context) ([]byte, error) {
	masked := query.MaskOf(ctx) != nil
	st := s.site

	key, err := s.gen.currentExact(ctx)
	if err != nil {
		return nil, err
	}
	if key != "" {
		st.mu.RLock()
		body, ok := st.bodies[key]
		st.mu.RUnlock()
		if ok {
			return body, nil
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	st.buildMu.Lock()
	defer st.buildMu.Unlock()

	// Re-check with fresh live state in case a concurrent build just finished.
	fresh, err := s.gen.fetch(s.base)
	if err != nil {
		return nil, err
	}
	if freshKey := s.gen.format(fresh, masked); freshKey != "" {
		st.mu.RLock()
		body, ok := st.bodies[freshKey]
		st.mu.RUnlock()
		if ok {
			return body, nil
		}
	}

	// The server's context, not the request's: a reader leaving mid-count
	// should not waste it for the next.
	count, cancel := context.WithTimeout(s.base, siteStatsTimeout)
	defer cancel()
	stats, snap, err := s.store.SiteStats(count, masked)
	if err != nil {
		return nil, err
	}
	s.gen.record(snap)
	snapKey := s.gen.format(snap, masked)
	body, err := json.Marshal(map[string]any{
		"generation": snapKey,
		"counted_at": time.Now().UTC(),
		"stats":      stats,
	})
	if err != nil {
		return nil, err
	}
	if snap.Code != "" {
		// Only this generation's are worth keeping, and of the masked ones only
		// those counted with the list as it is.
		live, _, _ := strings.Cut(snapKey, maskedSuffix)
		st.mu.Lock()
		for k := range st.bodies {
			if gen, _, isMasked := strings.Cut(k, maskedSuffix); gen != live || (masked && isMasked && k != snapKey) {
				delete(st.bodies, k)
			}
		}
		st.bodies[snapKey] = body
		st.mu.Unlock()
	}
	return body, nil
}

// siteStatsHandler is the whole mirror counted: totals, when entries came in,
// how their fields spread, and the leaders of each kind.
func (s *Server) siteStatsHandler(w http.ResponseWriter, r *http.Request) {
	body, err := s.siteStatsBody(r.Context())
	if errors.Is(err, context.Canceled) {
		s.log.Info("request abandoned", "what", "site statistics")
		w.WriteHeader(statusClientClosed)
		return
	}
	if errors.Is(err, context.DeadlineExceeded) {
		s.log.Warn("site statistics timed out", "err", err)
		fail(w, http.StatusGatewayTimeout, "query timed out")
		return
	}
	if err != nil {
		s.log.Error("site statistics", "err", err)
		fail(w, http.StatusInternalServerError, "query failed")
		return
	}
	writeJSON(w, http.StatusOK, body)
}
