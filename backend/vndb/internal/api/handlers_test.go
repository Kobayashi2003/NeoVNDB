package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/api/vn"
	"github.com/kobayashi/neovndb/internal/cache"
	"github.com/kobayashi/neovndb/internal/config"
	"github.com/kobayashi/neovndb/internal/vndb"
)

// A reader leaving is not a server failure, and a timeout is not a crash:
// each gets its own status, so the access log says what happened.
func TestCachedFailureStatus(t *testing.T) {
	s := &Server{log: slog.New(slog.NewTextHandler(io.Discard, nil)), cfg: &config.Config{}, cache: cache.Nop{}}
	for _, tc := range []struct {
		err  error
		want int
	}{
		{fmt.Errorf("vn: %w", context.Canceled), statusClientClosed},
		{fmt.Errorf("vn: %w", context.DeadlineExceeded), http.StatusGatewayTimeout},
		{errors.New("relation does not exist"), http.StatusInternalServerError},
		// A generation from before the description index: not ready, said so.
		{fmt.Errorf("vn: %w", &pgconn.PgError{Code: "42P01", Message: `relation "search_text" does not exist`}), http.StatusServiceUnavailable},
		// Any other missing table is a fault, not something on its way.
		{&pgconn.PgError{Code: "42P01", Message: `relation "vn_titles" does not exist`}, http.StatusInternalServerError},
	} {
		w := httptest.NewRecorder()
		s.cached(context.Background(), w, "k", "vn", func() (any, error) { return nil, tc.err })
		if w.Code != tc.want {
			t.Errorf("%v: status %d, want %d", tc.err, w.Code, tc.want)
		}
	}
}

func TestRelationGraphParamValidation(t *testing.T) {
	s := &Server{
		log:       slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:       &config.Config{GraphDepth: 3, MaxGraphDepth: 8},
		cache:     cache.Nop{},
		resolvers: map[string]query.Resolver{vndb.TypeVN: &vn.Resolver{}},
	}
	for _, raw := range []string{
		"/vn/v17/relations?depth=0",
		"/vn/v17/relations?depth=-2",
		"/vn/v17/relations?depth=abc",
		"/vn/v17/relations?unofficial=maybe",
		"/vn/v17/relations?unofficial=2",
	} {
		req := httptest.NewRequest(http.MethodGet, raw, nil)
		req.SetPathValue("id", "v17")
		w := httptest.NewRecorder()
		s.relationGraph(w, req)
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400 (%s)", raw, w.Code, w.Body.String())
		}
	}
}
