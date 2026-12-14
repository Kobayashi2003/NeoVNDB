package img

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/kobayashi/neovndb/internal/vndb"
)

// A Source fetches an image this mirror has never seen. It is the only part of
// this package that talks to vndb, and the only slow one: everything else is a
// file read or a decode.
type Source struct {
	client *http.Client
	max    int64
	// Where to fetch from. vndb's own host, except under test.
	base string
	// Concurrent fetches from vndb's CDN; the flight already removes duplicates.
	slots chan struct{}
}

func NewSource(timeout time.Duration, maxBytes int64, parallel int) *Source {
	return &Source{
		client: &http.Client{Timeout: timeout},
		max:    maxBytes,
		base:   vndb.ImageHost,
		slots:  make(chan struct{}, parallel),
	}
}

// URL is where vndb serves the image.
func (s *Source) URL(ref Ref) string {
	return s.base + vndb.ImagePath(ref.Kind, ref.Num)
}

// Fetch stores the bytes vndb served, unaltered, so the mirror can be
// compared with upstream. Its context is not the caller's: one fetch answers
// every waiter, so one reader leaving must not cancel it. The client timeout
// bounds it instead.
func (s *Source) Fetch(store *Store, ref Ref) ([]byte, error) {
	return s.FetchContext(context.Background(), store, ref)
}

// FetchContext is Fetch bounded by a process-level lifecycle context so
// shutdown can abort waiting for a fetch slot or an in-flight download.
func (s *Source) FetchContext(ctx context.Context, store *Store, ref Ref) ([]byte, error) {
	select {
	case s.slots <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-s.slots }()

	url := s.URL(ref)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetching %s: %w", url, err)
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		// vndb records images it no longer serves, so a 404 is a fact about
		// the image rather than a failure to reach the server.
		return nil, ErrMissing
	default:
		return nil, fmt.Errorf("fetching %s: %s", url, resp.Status)
	}

	return store.ReadFrom(ref, resp.Body, s.max)
}
