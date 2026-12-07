package db

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/kobayashi/neovndb/internal/db/gen"
)

// Seeded ids sit far outside the space a real dump uses, so they can never
// collide with imported rows or be mistaken for them if a rollback failed.
const (
	verifyID     int32 = 999999999
	verifyChild  int32 = 999999998
	verifyParent int32 = 999999997
)

// Verify seeds a small graph, reads it back through the queries the API
// actually uses, then rolls everything back. It catches the case where the SQL
// still compiles but the generated Go no longer matches the schema.
func (s *Store) Verify(ctx context.Context) ([]string, error) {
	var steps []string
	record := func(format string, args ...any) {
		steps = append(steps, fmt.Sprintf(format, args...))
	}

	err := s.Rehearse(ctx, func(tx pgx.Tx, q *gen.Queries) error {
		if err := seed(ctx, tx); err != nil {
			return err
		}

		vns, err := q.GetVNs(ctx, []int32{verifyID})
		if err != nil {
			return fmt.Errorf("GetVNs: %w", err)
		}
		if len(vns) != 1 {
			return fmt.Errorf("GetVNs: got %d row(s), want 1", len(vns))
		}
		vn := vns[0]
		record("vn           id=%d olang=%s c_released=%d", vn.ID, vn.Olang, vn.CReleased)

		titles, err := q.VNTitles(ctx, []int32{verifyID})
		if err != nil {
			return fmt.Errorf("VNTitles: %w", err)
		}
		record("vn_titles    %d row(s), first=%q latin=%v", len(titles), titles[0].Title, deref(titles[0].Latin))

		tags, err := q.VNTags(ctx, []int32{verifyID})
		if err != nil {
			return fmt.Errorf("VNTags: %w", err)
		}
		record("tags         %d row(s), rating=%.2f", len(tags), tags[0].Rating)

		edges, err := q.VNGraphEdges(ctx, gen.VNGraphEdgesParams{
			Ids: []int32{verifyID}, Unofficial: false,
		})
		if err != nil {
			return fmt.Errorf("VNGraphEdges: %w", err)
		}
		near, err := q.VNRelationNeighbours(ctx, gen.VNRelationNeighboursParams{
			Ids: []int32{verifyID}, Unofficial: false,
		})
		if err != nil {
			return fmt.Errorf("VNRelationNeighbours: %w", err)
		}
		nodes, err := q.VNGraphNodes(ctx, []int32{verifyID})
		if err != nil {
			return fmt.Errorf("VNGraphNodes: %w", err)
		}
		record("graph        layer queries ran, %d node(s), %d edge(s), %d neighbour(s)", len(nodes), len(edges), len(near))

		info, err := s.Describe(ctx, SchemaLive)
		if err != nil {
			return fmt.Errorf("Describe: %w", err)
		}
		if info != nil {
			record("import_info  code=%s ddl=%s", info.Code, info.DDLChecksum[:min(12, len(info.DDLChecksum))])
		}

		return nil
	})
	if err != nil {
		return steps, err
	}

	record("rolled back  nothing was left behind")
	return steps, nil
}

// seed inserts the smallest graph that exercises every query above: one VN
// with a title, a tag score, a tag hierarchy and a search entry.
func seed(ctx context.Context, tx pgx.Tx) error {
	statements := []struct {
		label string
		sql   string
		args  []any
	}{
		{"vn", `INSERT INTO vn (id, olang, c_votecount, c_lengthnum, length, devstatus,
		                        alias, description, c_released)
		        VALUES ($1, 'ja', 0, 0, 0, 0, '', '', 20020829)`, []any{verifyID}},
		{"vn_titles", `INSERT INTO vn_titles (id, lang, official, title, latin)
		               VALUES ($1, 'ja', true, $2, $3)`,
			[]any{verifyID, "エヴァー17", "Ever17 -the out of infinity-"}},
		{"tags", `INSERT INTO tags (id, cat, defaultspoil, searchable, applicable,
		                            name, alias, description)
		          VALUES ($1, 'cont', 0, true, true, 'Parent', '', ''),
		                 ($2, 'cont', 0, true, true, 'Child',  '', '')`,
			[]any{verifyParent, verifyChild}},
		{"tags_closure", `INSERT INTO tags_closure (ancestor, descendant, depth)
		                  VALUES ($1, $1, 0), ($2, $2, 0), ($1, $2, 1)`,
			[]any{verifyParent, verifyChild}},
		{"tags_vn_direct", `INSERT INTO tags_vn_direct (tag, vid, rating, spoiler, count, lie)
		                    VALUES ($1, $2, 2.5, 0, 4, false)`, []any{verifyChild, verifyID}},
		{"tags_vn_inherit", `INSERT INTO tags_vn_inherit (tag, vid, rating, spoiler, lie)
		                     VALUES ($1, $2, 2.5, 0, false)`, []any{verifyChild, verifyID}},
		{"search_cache", `INSERT INTO search_cache (entity_type, id, prio, label)
		                  VALUES ('v', $1, 3, search_norm_term($2))`,
			[]any{verifyID, "Ever17 -the out of infinity-"}},
	}

	for _, s := range statements {
		if _, err := tx.Exec(ctx, s.sql, s.args...); err != nil {
			return fmt.Errorf("seed %s: %w", s.label, err)
		}
	}
	return nil
}

func deref[T any](p *T) any {
	if p == nil {
		return nil
	}
	return *p
}
