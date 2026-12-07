package vn

import (
	"context"
	"slices"
	"testing"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/db/gen"
)

// makeGraph builds in-memory layer callbacks mirroring VNGraphEdges and
// VNRelationNeighbours (filtering by official unless opt.Unofficial is true).
func makeGraph(all []gen.VnRelation, unofficial bool) (
	func([]int32) ([]gen.VnRelation, error),
	func([]int32) ([]int32, error),
	*int,
) {
	byID := map[int32][]gen.VnRelation{}
	for _, e := range all {
		if !unofficial && !e.Official {
			continue
		}
		byID[e.ID] = append(byID[e.ID], e)
	}
	calls := new(int)
	edgesOf := func(ids []int32) ([]gen.VnRelation, error) {
		*calls++
		var out []gen.VnRelation
		for _, id := range ids {
			out = append(out, byID[id]...)
		}
		return out, nil
	}
	neighboursOf := func(ids []int32) ([]int32, error) {
		*calls++
		seen := map[int32]bool{}
		var out []int32
		for _, id := range ids {
			for _, e := range byID[id] {
				if !seen[e.Vid] {
					seen[e.Vid] = true
					out = append(out, e.Vid)
				}
			}
		}
		return out, nil
	}
	return edgesOf, neighboursOf, calls
}

func noMask(ids []int32) ([]int32, error) { return ids, nil }

// Undirected helper matching vn_relations storing both directions.
func link(a, b int32, fwd, rev string, official bool) []gen.VnRelation {
	return []gen.VnRelation{
		{ID: a, Vid: b, Relation: fwd, Official: official},
		{ID: b, Vid: a, Relation: rev, Official: official},
	}
}

// 1 <-> 2 <-> 4 <-> 5, and 1 <-> 3 (all official).
var chainEdges = slices.Concat(
	link(1, 2, "seq", "preq", true),
	link(1, 3, "fan", "orig", true),
	link(2, 4, "seq", "preq", true),
	link(4, 5, "seq", "preq", true),
)

func TestTraverseDepth(t *testing.T) {
	edgesOf, nearOf, _ := makeGraph(chainEdges, false)
	w, err := traverse(1, GraphOpts{Depth: 2}, edgesOf, nearOf, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(w.included) != 4 || !w.truncated || w.capped || w.deepest != 3 {
		t.Errorf("depth 2: %d titles, truncated %v, capped %v, deepest %d",
			len(w.included), w.truncated, w.capped, w.deepest)
	}
	// 3 undirected edges kept in both directions (6 rows) between {1,2,3,4}.
	if len(w.kept) != 6 {
		t.Errorf("depth 2: kept %d directed edges, want 6: %+v", len(w.kept), w.kept)
	}
	if w.depthOf[4] != 2 {
		t.Errorf("v4 sits at %d, want 2", w.depthOf[4])
	}

	w, err = traverse(1, GraphOpts{Depth: 3}, edgesOf, nearOf, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(w.included) != 5 || len(w.kept) != 8 || w.truncated || w.deepest != 3 {
		t.Errorf("depth 3: %d titles, %d edges, truncated %v, deepest %d",
			len(w.included), len(w.kept), w.truncated, w.deepest)
	}
}

// Sibling edges between two titles sitting on the requested depth boundary
// must be kept rather than dropped until depth+1.
func TestTraverseKeepsBoundarySiblingEdges(t *testing.T) {
	triangle := slices.Concat(
		link(1, 2, "seq", "preq", true),
		link(1, 3, "fan", "orig", true),
		link(2, 3, "set", "set", true),
	)
	edgesOf, nearOf, _ := makeGraph(triangle, false)
	w, err := traverse(1, GraphOpts{Depth: 1}, edgesOf, nearOf, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(w.included) != 3 || w.truncated || w.deepest != 1 {
		t.Errorf("triangle at depth 1: %d titles, truncated %v, deepest %d",
			len(w.included), w.truncated, w.deepest)
	}
	// All 3 undirected edges (6 directed rows), including 2<->3 on the boundary.
	if len(w.kept) != 6 {
		t.Errorf("triangle at depth 1: kept %d directed edges, want 6: %+v", len(w.kept), w.kept)
	}
	hasSibling := false
	for _, e := range w.kept {
		if e.ID == 2 && e.Vid == 3 && e.Relation == "set" {
			hasSibling = true
		}
	}
	if !hasSibling {
		t.Errorf("missing boundary sibling edge 2->3: %+v", w.kept)
	}
}

// Default traversal ignores unofficial bridge edges so a cameo cannot inflate
// deepest or consume the node ceiling; Unofficial: true walks across them.
func TestTraverseOfficialVsUnofficial(t *testing.T) {
	// Official chain 1 <-> 2 (depth 1); unofficial bridge 2 <-> 10 <-> 11 <-> 12 (depth 4).
	bridged := slices.Concat(
		link(1, 2, "preq", "seq", true),
		link(2, 10, "char", "char", false),
		link(10, 11, "seq", "preq", true),
		link(11, 12, "seq", "preq", true),
	)

	offEdges, offNear, _ := makeGraph(bridged, false)
	off, err := traverse(1, GraphOpts{Depth: 20}, offEdges, offNear, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(off.included) != 2 || off.deepest != 1 || off.truncated {
		t.Errorf("official only: %d titles, deepest %d, truncated %v; want 2, 1, false",
			len(off.included), off.deepest, off.truncated)
	}

	allEdges, allNear, _ := makeGraph(bridged, true)
	all, err := traverse(1, GraphOpts{Depth: 20, Unofficial: true}, allEdges, allNear, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(all.included) != 5 || all.deepest != 4 || all.truncated {
		t.Errorf("with unofficial: %d titles, deepest %d, truncated %v; want 5, 4, false",
			len(all.included), all.deepest, all.truncated)
	}
}

func TestTraverseNodeCeiling(t *testing.T) {
	edgesOf, nearOf, _ := makeGraph(chainEdges, false)
	w, err := traverse(1, GraphOpts{Depth: 3, MaxNodes: 3}, edgesOf, nearOf, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(w.included) != 3 || !w.capped || !w.truncated || w.deepest != 1 {
		t.Errorf("ceiling of 3: %d titles, capped %v, truncated %v, deepest %d",
			len(w.included), w.capped, w.truncated, w.deepest)
	}

	// An edge between titles already in is kept: the ceiling counts titles.
	triangle := slices.Concat(
		link(1, 2, "seq", "preq", true),
		link(1, 3, "fan", "orig", true),
		link(2, 3, "set", "set", true),
	)
	triEdges, triNear, _ := makeGraph(triangle, false)
	w, err = traverse(1, GraphOpts{Depth: 3, MaxNodes: 3}, triEdges, triNear, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(w.kept) != 6 || w.capped || w.truncated {
		t.Errorf("edge inside ceiling: %d edges, capped %v, truncated %v",
			len(w.kept), w.capped, w.truncated)
	}

	// Exact ceiling hit right at the depth boundary (3 titles at depth 1,
	// with v4 sitting at depth 2): more depth cannot add v4, so capped is true.
	exact, err := traverse(1, GraphOpts{Depth: 1, MaxNodes: 3}, edgesOf, nearOf, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(exact.included) != 3 || !exact.capped || !exact.truncated || exact.deepest != 1 {
		t.Errorf("exact ceiling at boundary: %d titles, capped %v, truncated %v, deepest %d",
			len(exact.included), exact.capped, exact.truncated, exact.deepest)
	}
}

// Each included node's outgoing edges are visited in one disjoint layer, so
// cycles never emit duplicate directed edges and huge depth stops as soon as
// the component ends without extra queries or int32 overflow.
func TestTraverseCyclesAndHugeDepth(t *testing.T) {
	edgesOf, nearOf, calls := makeGraph(link(1, 2, "seq", "preq", true), false)
	w, err := traverse(1, GraphOpts{Depth: 2_147_483_648}, edgesOf, nearOf, noMask)
	if err != nil {
		t.Fatal(err)
	}
	if len(w.kept) != 2 || w.deepest != 1 || w.truncated {
		t.Errorf("pair at huge depth: %d edges, deepest %d, truncated %v",
			len(w.kept), w.deepest, w.truncated)
	}
	// Layer 0 (root 1) + Layer 1 (node 2), then stops immediately.
	if *calls != 2 {
		t.Errorf("expected 2 layer queries before stopping, got %d", *calls)
	}
}

func TestTraverseDeepestBounds(t *testing.T) {
	edgesOf, nearOf, _ := makeGraph(chainEdges, false)
	for _, c := range []struct {
		name string
		root int32
		opt  GraphOpts
		want int
	}{
		{"where the component ends", 1, GraphOpts{Depth: 1}, 3},
		{"from the middle of it", 2, GraphOpts{Depth: 1}, 2},
		{"at the depth ceiling", 1, GraphOpts{Depth: 1, MaxDepth: 2}, 2},
		// Within one step there are three titles, which fill a ceiling of 3.
		{"at the node ceiling", 1, GraphOpts{Depth: 1, MaxNodes: 3}, 1},
		{"one past a step that leaves room", 1, GraphOpts{Depth: 1, MaxNodes: 4}, 2},
		{"mid-layer cap stops deepest at capped layer", 1, GraphOpts{Depth: 3, MaxNodes: 4}, 2},
		{"a title alone", 9, GraphOpts{Depth: 2}, 1},
	} {
		got, err := traverse(c.root, c.opt, edgesOf, nearOf, noMask)
		if err != nil || got.deepest != c.want {
			t.Errorf("%s: deepest=%d, err=%v; want %d", c.name, got.deepest, err, c.want)
		}
	}
}

func TestGraphDepthCeiling(t *testing.T) {
	// Refused before the database is asked anything, so no database is needed.
	_, err := (&Resolver{}).RelationGraph(context.Background(), "v17", GraphOpts{Depth: 9, MaxDepth: 8})
	if err == nil || !query.IsClientError(err) {
		t.Errorf("depth 9 over a ceiling of 8: %v", err)
	}
}
