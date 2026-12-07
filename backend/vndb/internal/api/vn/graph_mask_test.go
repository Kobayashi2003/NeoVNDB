package vn

import (
	"context"
	"slices"
	"testing"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/vndb"
)

type withholding map[int32]bool

func (w withholding) Withheld(_ context.Context, _ string, ids []int32) (map[int32]bool, error) {
	out := map[int32]bool{}
	for _, id := range ids {
		if w[id] {
			out[id] = true
		}
	}
	return out, nil
}

// Masked, a graph loses its withheld titles and what only they joined to the
// root, and each depth is the shortest all-ages way left -- even when that
// detour is longer than the raw unmasked path (1->3->4 is length 2, but 3 is
// withheld so 4 is reached via 1->5->7->4 at depth 3).
func TestGraphMaskedDetourAndWithheldRoot(t *testing.T) {
	all := slices.Concat(
		link(1, 2, "seq", "preq", true),
		link(2, 3, "seq", "preq", true),
		link(3, 4, "seq", "preq", true),
		link(3, 6, "seq", "preq", true), // 6 hangs off withheld 3 alone
		link(1, 5, "fan", "orig", true),
		link(5, 7, "seq", "preq", true),
		link(7, 4, "seq", "preq", true), // all-ages detour to 4 at depth 3
	)
	ctx := query.WithMask(context.Background(), withholding{3: true})
	unwithheld := func(ids []int32) ([]int32, error) {
		return query.Unwithheld(ctx, vndb.TypeVN, ids)
	}
	edgesOf, nearOf, _ := makeGraph(all, false)

	// At depth 2, 4 is NOT yet included (its only all-ages path has length 3),
	// so truncated is true and deepest is 3.
	w2, err := traverse(1, GraphOpts{Depth: 2}, edgesOf, nearOf, unwithheld)
	if err != nil {
		t.Fatal(err)
	}
	if w2.included[3] || w2.included[6] || w2.included[4] {
		t.Errorf("depth 2 masked included wrong nodes: %+v", w2.included)
	}
	if !w2.truncated || w2.deepest != 3 {
		t.Errorf("depth 2 masked: truncated=%v deepest=%d; want true, 3", w2.truncated, w2.deepest)
	}

	// At depth 3, the all-ages detour reaches 4 cleanly while 3 and 6 stay out.
	w3, err := traverse(1, GraphOpts{Depth: 3}, edgesOf, nearOf, unwithheld)
	if err != nil {
		t.Fatal(err)
	}
	if !w3.included[4] || w3.depthOf[4] != 3 || w3.included[3] || w3.included[6] || w3.truncated {
		t.Errorf("depth 3 masked: included=%+v depthOf=%+v truncated=%v",
			w3.included, w3.depthOf, w3.truncated)
	}

	// A withheld root is refused with a client error.
	rootMasked := query.WithMask(context.Background(), withholding{1: true})
	_, err = traverse(1, GraphOpts{Depth: 2}, edgesOf, nearOf, func(ids []int32) ([]int32, error) {
		return query.Unwithheld(rootMasked, vndb.TypeVN, ids)
	})
	if !query.IsClientError(err) {
		t.Errorf("withheld root: %v, want client error", err)
	}
}
