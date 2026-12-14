package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/kobayashi/neovndb-users/internal/config"
)

func TestCrossOriginProtectionRejectsForeignWrites(t *testing.T) {
	cfg := &config.Config{BcryptCost: 4, PageSize: 24}
	h := NewServer(nil, cfg, slog.New(slog.NewTextHandler(io.Discard, nil))).Routes()

	for _, site := range []string{"cross-site", "same-site"} {
		req := httptest.NewRequest(http.MethodPost, "/logout-everywhere", nil)
		req.Header.Set("Sec-Fetch-Site", site)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("Sec-Fetch-Site=%s: got %d, want 403", site, rec.Code)
		}
	}

	// Same-origin POST proceeds past CSRF to session auth (401 without cookie).
	req := httptest.NewRequest(http.MethodPost, "/logout-everywhere", nil)
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("Sec-Fetch-Site=same-origin: got %d, want 401", rec.Code)
	}
}

func TestParseID(t *testing.T) {
	cases := []struct {
		in   string
		kind string
		num  int32
		ok   bool
	}{
		{"v17", "v", 17, true},
		{"g749", "g", 749, true},
		{"x17", "", 0, false},
		{"v", "", 0, false},
		{"vx", "", 0, false},
		{"v0", "", 0, false},
		{"v-1", "", 0, false},
		{"v+17", "", 0, false},
		{"v017", "", 0, false},
		{"v99999999999", "", 0, false},
	}
	for _, c := range cases {
		kind, num, ok := parseID(c.in)
		if kind != c.kind || num != c.num || ok != c.ok {
			t.Errorf("parseID(%q) = %q %d %v, want %q %d %v", c.in, kind, num, ok, c.kind, c.num, c.ok)
		}
	}
}
