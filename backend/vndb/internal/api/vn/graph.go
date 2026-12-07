package vn

import (
	"context"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/db/gen"
	"github.com/kobayashi/neovndb/internal/vndb"
)

// GraphOpts bounds one walk; the ceilings come from configuration. Relation
// graphs need bounds: unofficial crossover links chain into large components
// (~2,000 titles), and even official series can run deep, so the walk stops at
// a depth (and optional node ceiling) and reports whether it cut anything.
type GraphOpts struct {
	Depth      int
	MaxDepth   int
	MaxNodes   int
	Unofficial bool
}

type Graph struct {
	Root       string `json:"root"`
	Depth      int    `json:"depth"`
	Unofficial bool   `json:"unofficial"`
	// MaxDepth is the deepest walk this server allows, so a client can offer
	// every depth there is; Reach is the deepest step any returned title sits at.
	MaxDepth int `json:"max_depth"`
	Reach    int `json:"reach"`
	// Truncated says the component continues past what was returned; Capped
	// says the node ceiling stopped it, which more depth will not get past.
	Truncated bool `json:"truncated"`
	Capped    bool `json:"capped"`
	// Deepest is the deepest depth that draws anything new, at any depth asked:
	// where the component ends, or sooner where MaxDepth or the node ceiling
	// stops it. A client offers the depths up to it and no further.
	Deepest int         `json:"deepest"`
	Nodes   []GraphNode `json:"nodes"`
	Edges   []GraphEdge `json:"edges"`
}

type GraphNode struct {
	ID       string  `json:"id"`
	Title    string  `json:"title"`
	Original *string `json:"original"`
	Released string  `json:"released"`
	Lang     string  `json:"lang"`
	Depth    int     `json:"depth"`
	// What a card shows beside the title: the same shapes as the vn type's
	// devstatus, rating and image fields.
	Devstatus int16          `json:"devstatus"`
	Rating    any            `json:"rating"`
	Image     map[string]any `json:"image"`
}

type GraphEdge struct {
	From     string `json:"from"`
	To       string `json:"to"`
	Relation string `json:"relation"`
	Official bool   `json:"official"`
}

// RelationGraph walks outward from one VN and returns what a graph needs to be
// drawn. By default only official relations are followed; opt.Unofficial opts
// into unofficial ones. Truncated says the component continues past what was
// returned.
func (r *Resolver) RelationGraph(ctx context.Context, rawID string, opt GraphOpts) (*Graph, error) {
	root, err := vndb.ParseID(vndb.TypeVN, rawID)
	if err != nil {
		return nil, query.BadRequest("%v", err)
	}
	depth := opt.Depth
	if depth < 1 {
		depth = 1
	}
	if opt.MaxDepth > 0 && depth > opt.MaxDepth {
		return nil, query.BadRequest("depth may not exceed %d", opt.MaxDepth)
	}
	opt.Depth = depth

	edgesOf := func(ids []int32) ([]gen.VnRelation, error) {
		return r.q.VNGraphEdges(ctx, gen.VNGraphEdgesParams{
			Ids:        ids,
			Unofficial: opt.Unofficial,
		})
	}
	neighboursOf := func(ids []int32) ([]int32, error) {
		return r.q.VNRelationNeighbours(ctx, gen.VNRelationNeighboursParams{
			Ids:        ids,
			Unofficial: opt.Unofficial,
		})
	}
	unwithheld := func(ids []int32) ([]int32, error) {
		return query.Unwithheld(ctx, vndb.TypeVN, ids)
	}

	w, err := traverse(root, opt, edgesOf, neighboursOf, unwithheld)
	if err != nil {
		return nil, err
	}

	graph := &Graph{
		Root:       vndb.FormatID(vndb.TypeVN, root),
		Depth:      depth,
		Unofficial: opt.Unofficial,
		MaxDepth:   opt.MaxDepth,
		Truncated:  w.truncated,
		Capped:     w.capped,
		Deepest:    w.deepest,
		// A title with no relations has none, which is [] and not null.
		Edges: []GraphEdge{},
	}

	for _, e := range w.kept {
		graph.Edges = append(graph.Edges, GraphEdge{
			From:     vndb.FormatID(vndb.TypeVN, e.ID),
			To:       vndb.FormatID(vndb.TypeVN, e.Vid),
			Relation: e.Relation,
			Official: e.Official,
		})
	}

	ids := make([]int32, 0, len(w.included))
	for id := range w.included {
		ids = append(ids, id)
	}
	nodes, err := r.q.VNGraphNodes(ctx, ids)
	if err != nil {
		return nil, err
	}
	var maskedReleased map[int32]int32
	if query.MaskOf(ctx) != nil && len(ids) > 0 {
		rows, err := r.q.VNAllAgesReleased(ctx, ids)
		if err != nil {
			return nil, err
		}
		maskedReleased = make(map[int32]int32, len(rows))
		for _, row := range rows {
			maskedReleased[row.ID] = row.CReleased
		}
	}
	graph.Nodes = make([]GraphNode, 0, len(nodes))
	for _, n := range nodes {
		released := n.CReleased
		if r2, ok := maskedReleased[n.ID]; ok {
			released = r2
		}
		node := GraphNode{
			ID:        vndb.FormatID(vndb.TypeVN, n.ID),
			Released:  vndb.FormatReleased(released),
			Lang:      n.Olang,
			Depth:     w.depthOf[n.ID],
			Devstatus: n.Devstatus,
			Rating:    tenths(n.CRating),
		}
		// Width is null only when the images table has no row for the cover; a
		// cover nobody can size or rate is left out rather than shown unrated.
		if n.CImage != nil && n.Width != nil &&
			query.ImageShown(ctx, *n.CVotecount, *n.CSexualAvg, *n.CViolenceAvg) {
			node.Image = map[string]any{
				"url":      vndb.ImageURL("cv", *n.CImage),
				"dims":     []int16{*n.Width, *n.Height},
				"sexual":   query.ContentLevel(*n.CSexualAvg, *n.CVotecount),
				"violence": query.ContentLevel(*n.CViolenceAvg, *n.CVotecount),
			}
		}
		if n.Title != nil {
			node.Title = query.PreferLatin(*n.Title, n.Latin)
			node.Original = query.OriginalOf(*n.Title, n.Latin)
		}
		graph.Reach = max(graph.Reach, node.Depth)
		graph.Nodes = append(graph.Nodes, node)
	}
	return graph, nil
}

// traversal is the pure BFS outcome for one graph request.
type traversal struct {
	kept      []gen.VnRelation
	included  map[int32]bool
	depthOf   map[int32]int
	truncated bool
	capped    bool
	deepest   int
}

// traverse walks outward from root one disjoint layer at a time so each title
// is visited at most once (avoiding the row blowup of a recursive CTE over
// cyclic edges). Layers 0..opt.Depth collect every edge whose endpoints both
// sit inside the returned graph -- including sibling edges between titles on
// the boundary layer -- and record any unwithheld target beyond opt.Depth so
// the lighter neighbours-only phase can finish computing deepest over the exact
// same official/all-ages edge set.
func traverse(
	root int32,
	opt GraphOpts,
	edgesOf func([]int32) ([]gen.VnRelation, error),
	neighboursOf func([]int32) ([]int32, error),
	unwithheld func([]int32) ([]int32, error),
) (traversal, error) {
	keptRoot, err := unwithheld([]int32{root})
	if err != nil {
		return traversal{}, err
	}
	if len(keptRoot) == 0 {
		return traversal{}, query.BadRequest("%s is not shown in all-ages mode", vndb.FormatID(vndb.TypeVN, root))
	}

	depth := opt.Depth
	if depth < 1 {
		depth = 1
	}

	t := traversal{
		included: map[int32]bool{root: true},
		depthOf:  map[int32]int{root: 0},
	}
	frontier := []int32{root}
	var beyond []int32
	beyondSeen := map[int32]bool{}

	for d := 0; d <= depth && len(frontier) > 0; d++ {
		edges, err := edgesOf(frontier)
		if err != nil {
			return traversal{}, err
		}
		if len(edges) == 0 {
			frontier = nil
			break
		}

		// Check all candidate targets against the all-ages mask once per layer.
		cand := make([]int32, 0, len(edges))
		seenCand := make(map[int32]bool, len(edges))
		for _, e := range edges {
			if !seenCand[e.Vid] {
				seenCand[e.Vid] = true
				cand = append(cand, e.Vid)
			}
		}
		allowedList, err := unwithheld(cand)
		if err != nil {
			return traversal{}, err
		}
		allowed := make(map[int32]bool, len(allowedList))
		for _, id := range allowedList {
			allowed[id] = true
		}

		var next []int32
		for _, e := range edges {
			if !allowed[e.Vid] {
				continue
			}
			// Keep every edge pointing to an already-included title (earlier
			// layer, same layer, or added earlier in this step), including
			// sibling edges between titles sitting on the boundary layer.
			if t.included[e.Vid] {
				t.kept = append(t.kept, e)
				continue
			}
			if d == depth {
				t.truncated = true
				if opt.MaxNodes > 0 && len(t.included) >= opt.MaxNodes {
					t.capped = true
				}
				if !beyondSeen[e.Vid] {
					beyondSeen[e.Vid] = true
					beyond = append(beyond, e.Vid)
				}
				continue
			}
			if opt.MaxNodes > 0 && len(t.included) >= opt.MaxNodes {
				t.truncated = true
				t.capped = true
				continue
			}
			t.included[e.Vid] = true
			t.depthOf[e.Vid] = d + 1
			next = append(next, e.Vid)
			t.kept = append(t.kept, e)
		}
		if len(next) > 0 {
			t.deepest = d + 1
		}
		frontier = next
	}

	// Continue past `depth` fetching only neighbour ids to find `deepest`:
	// where the component ends, or sooner where MaxDepth or MaxNodes stops it.
	if len(beyond) > 0 {
		seen := make(map[int32]bool, len(t.included)+len(beyond))
		for id := range t.included {
			seen[id] = true
		}
		layer := beyond
		d := depth
		for len(layer) > 0 {
			if (opt.MaxDepth > 0 && d >= opt.MaxDepth) || (opt.MaxNodes > 0 && len(seen) >= opt.MaxNodes) {
				break
			}
			for _, id := range layer {
				seen[id] = true
			}
			d++
			t.deepest = d
			if (opt.MaxDepth > 0 && d >= opt.MaxDepth) || (opt.MaxNodes > 0 && len(seen) >= opt.MaxNodes) {
				break
			}
			near, err := neighboursOf(layer)
			if err != nil {
				return traversal{}, err
			}
			unseen := make([]int32, 0, len(near))
			seenUnseen := make(map[int32]bool, len(near))
			for _, id := range near {
				if !seen[id] && !seenUnseen[id] {
					seenUnseen[id] = true
					unseen = append(unseen, id)
				}
			}
			if len(unseen) == 0 {
				break
			}
			allowedList, err := unwithheld(unseen)
			if err != nil {
				return traversal{}, err
			}
			layer = layer[:0]
			for _, id := range allowedList {
				if !seen[id] {
					layer = append(layer, id)
				}
			}
		}
	}

	// A title with no relations still draws as a graph of one step.
	t.deepest = max(t.deepest, 1)
	return t, nil
}
