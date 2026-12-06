package updates

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/db"
	"github.com/kobayashi/neovndb/internal/vndb"
)

// MaxReasons is how many matching source entries are returned per item; the
// total count is returned separately so the UI can render "+N".
const MaxReasons = 6

// Reason names one source entity from the reader's collection that caused an
// update item to appear.
type Reason struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Original    *string `json:"original,omitempty"`
	Translation *string `json:"translation,omitempty"`
	Detail      string  `json:"detail,omitempty"`
}

// Item is one entry on a page of updates.
type Item struct {
	ID           string   `json:"id"`
	Date         string   `json:"date,omitempty"`
	Created      string   `json:"created,omitempty"`
	Because      []Reason `json:"because"`
	TotalReasons int      `json:"total_reasons"`
}

// Response is the JSON envelope returned by POST /updates.
type Response struct {
	Results []Item `json:"results"`
	Count   int    `json:"count"`
	More    bool   `json:"more"`
}

// Resolver executes collection update queries against the live mirror store.
type Resolver struct {
	store *db.Store
}

// New constructs an updates Resolver.
func New(store *db.Store) *Resolver { return &Resolver{store: store} }

type pageRow struct {
	id      int32
	date    int32
	created *time.Time
	total   int32
}

// argList builds positional Postgres parameters ($1, $2, ...).
type argList struct {
	vals []any
}

func (a *argList) add(v any) string {
	a.vals = append(a.vals, v)
	return fmt.Sprintf("$%d", len(a.vals))
}

// Resolve runs the paged update query and loads attribution for the returned page.
func (r *Resolver) Resolve(ctx context.Context, spec *Spec) (*Response, error) {
	masked := query.MaskOf(ctx) != nil
	sourceEntity := EntityOf(spec.Source)
	targetEntity := EntityOf(spec.Target)

	// Under the all-ages mask, drop any withheld source IDs before matching so a
	// withheld tag, trait or VN cannot reveal anything through the feed.
	sourceIDs := spec.IDs
	if masked {
		var err error
		sourceIDs, err = query.Unwithheld(ctx, sourceEntity, sourceIDs)
		if err != nil {
			return nil, err
		}
		if len(sourceIDs) == 0 {
			return &Response{Results: []Item{}, Count: 0, More: false}, nil
		}
	}

	rows, total, err := r.queryPage(ctx, spec, sourceIDs, masked)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return &Response{Results: []Item{}, Count: total, More: false}, nil
	}

	pageIDs := make([]int32, len(rows))
	for i, row := range rows {
		pageIDs[i] = row.id
	}

	reasons, totals, err := r.loadReasons(ctx, spec, sourceIDs, pageIDs, masked)
	if err != nil {
		return nil, err
	}

	// Load entry_meta.created for returned rows when queryPage didn't join it.
	var createdByID map[int32]string
	if spec.View != ViewAdded {
		createdByID, err = r.loadCreated(ctx, spec.Target, pageIDs)
		if err != nil {
			return nil, err
		}
	}

	out := make([]Item, len(rows))
	for i, row := range rows {
		created := ""
		if row.created != nil {
			created = row.created.Format("2006-01-02")
		} else if c, ok := createdByID[row.id]; ok {
			created = c
		}
		because := reasons[row.id]
		if because == nil {
			because = []Reason{}
		}
		out[i] = Item{
			ID:           vndb.FormatID(targetEntity, row.id),
			Date:         vndb.FormatReleased(row.date),
			Created:      created,
			Because:      because,
			TotalReasons: totals[row.id],
		}
	}
	return &Response{
		Results: out,
		Count:   total,
		More:    spec.Offset()+len(out) < total,
	}, nil
}

func (r *Resolver) queryPage(ctx context.Context, spec *Spec, sourceIDs []int32, masked bool) ([]pageRow, int, error) {
	var a argList
	srcArg := a.add(sourceIDs)
	matched := matchCTE(spec, masked, srcArg, &a)

	var (
		fromExpr    string
		idExpr      string
		dateExpr    string
		createdExpr = "NULL::date"
		conds       []string
		orderBy     string
	)

	switch spec.Target {
	case TargetVN:
		fromExpr = "matched m JOIN vn t ON t.id = m.id"
		idExpr = "t.id"
		dateExpr = vnReleasedExpr(masked, "t")
		if masked {
			conds = append(conds, query.VisibleSQL(vndb.TypeVN, "t"))
		}
	case TargetRelease:
		fromExpr = "matched m JOIN releases t ON t.id = m.id"
		idExpr = "t.id"
		dateExpr = "t.released"
		if masked {
			conds = append(conds, query.VisibleSQL(vndb.TypeRelease, "t"))
		}
		if spec.Official {
			conds = append(conds, "t.official")
		}
		if spec.NoMTL {
			conds = append(conds, "NOT EXISTS (SELECT 1 FROM releases_titles rt WHERE rt.id = t.id AND rt.mtl)")
		}
		if len(spec.Langs) > 0 {
			conds = append(conds, fmt.Sprintf(
				"EXISTS (SELECT 1 FROM releases_titles rt WHERE rt.id = t.id AND NOT rt.mtl AND rt.lang = ANY(%s::text[]))",
				a.add(spec.Langs)))
		}
	case TargetCharacter:
		fromExpr = "matched m JOIN chars t ON t.id = m.id"
		idExpr = "t.id"
		dateExpr = "0::int"
		if masked {
			conds = append(conds, query.VisibleSQL(vndb.TypeCharacter, "t"))
		}
	}

	if len(spec.Exclude) > 0 {
		conds = append(conds, fmt.Sprintf("NOT (%s = ANY(%s::int[]))", idExpr, a.add(spec.Exclude)))
	}

	switch spec.View {
	case ViewUpcoming:
		todayArg := a.add(spec.Today)
		switch spec.Dates {
		case DatesKnown:
			conds = append(conds, fmt.Sprintf("(%s > %s AND %s < 99990000)", dateExpr, todayArg, dateExpr))
		case DatesMonth:
			conds = append(conds, fmt.Sprintf("(%s > %s AND %s < 99990000 AND %s %% 10000 <> 9999)", dateExpr, todayArg, dateExpr, dateExpr))
		case DatesAll:
			conds = append(conds, fmt.Sprintf("(%s > %s OR %s = 0)", dateExpr, todayArg, dateExpr))
		}
		orderBy = fmt.Sprintf("CASE WHEN %s = 0 THEN 99999999 ELSE %s END ASC, %s ASC", dateExpr, dateExpr, idExpr)

	case ViewRecent:
		todayArg := a.add(spec.Today)
		conds = append(conds, fmt.Sprintf("(%s > 0 AND %s <= %s)", dateExpr, dateExpr, todayArg))
		orderBy = fmt.Sprintf("%s, %s DESC", recentDateOrder(dateExpr), idExpr)

	case ViewAdded:
		fromExpr += fmt.Sprintf(" LEFT JOIN entry_meta em ON em.entity_type = '%s' AND em.id = %s", spec.Target, idExpr)
		createdExpr = "em.created"
		orderBy = fmt.Sprintf("em.created DESC NULLS LAST, %s DESC", idExpr)

	case ViewRecentVN:
		todayArg := a.add(spec.Today)
		spoilCond := ""
		if spec.Spoiler < 2 {
			spoilCond = " AND cv.spoil <= " + a.add(spec.Spoiler)
		}
		vnRel := vnReleasedExpr(masked, "v")
		visVN := visCond(masked, vndb.TypeVN, "v.id")
		visRel := ""
		if masked {
			visRel = " AND (cv.rid IS NULL OR NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = 'r' AND w.id = cv.rid))"
		}
		seiyuuCond := ""
		if spec.Source == SourceStaff {
			seiyuuCond = fmt.Sprintf(
				" AND EXISTS (SELECT 1 FROM vn_seiyuu vs JOIN staff_alias sa ON sa.aid = vs.aid WHERE vs.id = v.id AND vs.cid = t.id AND sa.id = ANY(%s::int[]))",
				srcArg)
		}
		fromExpr += fmt.Sprintf(`
			JOIN LATERAL (
				SELECT %s AS rel
				  FROM chars_vns cv
				  JOIN vn v ON v.id = cv.vid
				 WHERE cv.id = t.id%s%s%s%s
				   AND %s > 0 AND %s <= %s
				 ORDER BY %s
				 LIMIT 1
			) cv_rel ON TRUE`,
			vnRel, spoilCond, visVN, visRel, seiyuuCond, vnRel, vnRel, todayArg, recentDateOrder(vnRel))
		dateExpr = "cv_rel.rel"
		orderBy = recentDateOrder("cv_rel.rel") + ", t.id DESC"
	}

	where := "TRUE"
	if len(conds) > 0 {
		where = strings.Join(conds, " AND ")
	}

	// Keep args before LIMIT/OFFSET so an empty past-the-end page can reuse them
	// for an exact COUNT(*).
	countArgs := append([]any(nil), a.vals...)
	limitArg := a.add(spec.Limit)
	offsetArg := a.add(spec.Offset())

	sql := fmt.Sprintf(
		"WITH matched AS (%s) SELECT %s, %s, %s, COUNT(*) OVER ()::int AS total FROM %s WHERE %s ORDER BY %s LIMIT %s OFFSET %s",
		matched, idExpr, dateExpr, createdExpr, fromExpr, where, orderBy, limitArg, offsetArg,
	)

	rows, err := r.store.Pool().Query(ctx, sql, a.vals...)
	if err != nil {
		return nil, 0, err
	}
	page, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (pageRow, error) {
		var p pageRow
		err := row.Scan(&p.id, &p.date, &p.created, &p.total)
		return p, err
	})
	if err != nil {
		return nil, 0, err
	}
	if len(page) > 0 {
		return page, int(page[0].total), nil
	}
	if spec.Offset() == 0 {
		return page, 0, nil
	}
	var total int
	countSQL := fmt.Sprintf("WITH matched AS (%s) SELECT COUNT(*)::int FROM %s WHERE %s", matched, fromExpr, where)
	err = r.store.Pool().QueryRow(ctx, countSQL, countArgs...).Scan(&total)
	return page, total, err
}

func (r *Resolver) loadCreated(ctx context.Context, targetLetter string, pageIDs []int32) (map[int32]string, error) {
	rows, err := r.store.Pool().Query(ctx,
		`SELECT id, created FROM entry_meta WHERE entity_type = $1 AND id = ANY($2::int[])`,
		targetLetter, pageIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[int32]string, len(pageIDs))
	for rows.Next() {
		var id int32
		var created time.Time
		if err := rows.Scan(&id, &created); err != nil {
			return nil, err
		}
		out[id] = created.Format("2006-01-02")
	}
	return out, rows.Err()
}
