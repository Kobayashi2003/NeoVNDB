package updates

import (
	"math"
	"testing"
	"time"

	"github.com/kobayashi/neovndb/internal/api/query"
)

func TestParseAndCanonical(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	lim := query.DefaultLimits()

	spec, err := Parse(Input{
		Source:  "p",
		Target:  "v",
		IDs:     []string{"p24", "p1", "p24"},
		Exclude: []string{"v17", "v11", "v17"},
		Today:   "2026-12-03",
		Role:    "developer",
	}, lim, now)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if spec.View != ViewUpcoming || spec.Dates != DatesKnown {
		t.Fatalf("defaults: view=%q dates=%q", spec.View, spec.Dates)
	}
	if spec.Today != 20261203 {
		t.Fatalf("today=%d, want 20261203", spec.Today)
	}
	if len(spec.IDs) != 2 || spec.IDs[0] != 1 || spec.IDs[1] != 24 {
		t.Fatalf("ids=%v, want [1 24]", spec.IDs)
	}
	if len(spec.Exclude) != 2 || spec.Exclude[0] != 11 || spec.Exclude[1] != 17 {
		t.Fatalf("exclude=%v, want [11 17]", spec.Exclude)
	}

	// Reordered duplicates must produce the exact same cache key.
	same, err := Parse(Input{
		Source:  "p",
		Target:  "v",
		IDs:     []string{"p1", "p24"},
		Exclude: []string{"v11", "v17"},
		View:    "upcoming",
		Dates:   "known",
		Today:   "2026-12-03",
		Role:    "developer",
	}, lim, now)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if spec.Canonical(lim) != same.Canonical(lim) {
		t.Fatalf("canonical keys differed: %s vs %s", spec.Canonical(lim), same.Canonical(lim))
	}

	// Character defaults to ViewAdded.
	charSpec, err := Parse(Input{Source: "i", Target: "c", IDs: []string{"i5"}}, lim, now)
	if err != nil {
		t.Fatalf("trait->char: %v", err)
	}
	if charSpec.View != ViewAdded || charSpec.Today != 20261203 {
		t.Fatalf("char defaults: view=%q today=%d", charSpec.View, charSpec.Today)
	}
}

func TestParseRejections(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	lim := query.Limits{PageSize: 24, MaxPageSize: 50, MaxIDs: 2}

	cases := []struct {
		name string
		in   Input
	}{
		{"bad source", Input{Source: "x", Target: "v", IDs: []string{"p1"}}},
		{"unsupported pair", Input{Source: "i", Target: "v", IDs: []string{"i1"}}},
		{"empty ids", Input{Source: "p", Target: "v"}},
		{"too many ids", Input{Source: "p", Target: "v", IDs: []string{"p1", "p2", "p3"}}},
		{"too many exclude", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Exclude: []string{"v1", "v2", "v3"}}},
		{"wrong id prefix", Input{Source: "p", Target: "v", IDs: []string{"v1"}}},
		{"bad vn view", Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "recent_vn"}},
		{"bad char view", Input{Source: "i", Target: "c", IDs: []string{"i1"}, View: "upcoming"}},
		{"bad dates", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Dates: "exact"}},
		{"bad today", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Today: "2026-13-40"}},
		{"bad producer role", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Role: "seiyuu"}},
		{"bad staff role", Input{Source: "s", Target: "v", IDs: []string{"s1"}, Role: "developer"}},
		{"role on trait", Input{Source: "i", Target: "c", IDs: []string{"i1"}, Role: "seiyuu"}},
		{"bad spoiler", Input{Source: "g", Target: "v", IDs: []string{"g1"}, Spoiler: 3}},
		{"negative page", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Page: -1}},
		{"overflow page", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Page: math.MaxInt32 + 1}},
		{"limit past ceiling", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Limit: 51}},
		{"overflow limit", Input{Source: "p", Target: "v", IDs: []string{"p1"}, Limit: math.MaxInt32 + 1}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := Parse(tc.in, lim, now); err == nil || !query.IsClientError(err) {
				t.Errorf("got err=%v, want ClientError", err)
			}
		})
	}
}
