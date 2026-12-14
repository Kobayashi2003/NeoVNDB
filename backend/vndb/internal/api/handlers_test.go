package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/api/vn"
	"github.com/kobayashi/neovndb/internal/cache"
	"github.com/kobayashi/neovndb/internal/config"
	"github.com/kobayashi/neovndb/internal/db"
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

func TestRecovering(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	t.Run("uncommitted panic returns 500", func(t *testing.T) {
		h := recovering(log, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			panic("boom")
		}))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
		if w.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want 500", w.Code)
		}
	})

	t.Run("committed response is not corrupted on panic", func(t *testing.T) {
		h := recovering(log, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("partial"))
			panic("mid-stream")
		}))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
		if w.Code != http.StatusOK || w.Body.String() != "partial" {
			t.Fatalf("status=%d body=%q, want 200 \"partial\"", w.Code, w.Body.String())
		}
	})

	t.Run("ErrAbortHandler is re-panicked", func(t *testing.T) {
		h := recovering(log, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			panic(http.ErrAbortHandler)
		}))
		defer func() {
			r := recover()
			if r != http.ErrAbortHandler {
				t.Fatalf("recovered %v, want http.ErrAbortHandler", r)
			}
		}()
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
	})
}

func TestLiveBaseKeyIncludesTransLangAndNeverCollidesWithMaskedSuffix(t *testing.T) {
	st := db.LiveState{Code: "20261214", LiveOID: 42, TransRevision: 7, WithheldOID: 99}
	ja := liveBaseKey(st, "ja")
	zh := liveBaseKey(st, "zh")
	if ja == zh {
		t.Fatalf("different target languages collided: %q", ja)
	}
	// A language starting with 'm' (e.g. "ms") must not split on maskedSuffix ("+m").
	msMasked := liveBaseKey(st, "ms") + maskedSuffix + "99"
	live, oid, ok := strings.Cut(msMasked, maskedSuffix)
	if !ok || live != "20261214#42+t7@ms" || oid != "99" {
		t.Fatalf("strings.Cut(%q, %q) = (%q, %q, %v)", msMasked, maskedSuffix, live, oid, ok)
	}
}
