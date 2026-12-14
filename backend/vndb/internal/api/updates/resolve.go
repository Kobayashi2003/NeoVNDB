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

// Bucket describes one contiguous year (or TBA / Unknown) slice of the sorted
// timeline for instant scrubber navigation in the virtualized Updates feed.
type Bucket struct {
	Key    string `json:"key"`
	Label  string `json:"label"`
	Offset int    `json:"offset"`
	Count  int    `json:"count"`
}

// Response is the JSON envelope returned by POST /updates.
type Response struct {
	Results []Item   `json:"results"`
	Count   int      `json:"count"`
	More    bool     `json:"more"`
	Buckets []Bucket `json:"buckets,omitempty"`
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

	tq := buildTimelineQuery(spec, sourceIDs, masked)

	rows, total, err := r.queryPage(ctx, spec, tq)
	if err != nil {
		return nil, err
	}

	var buckets []Bucket
	if spec.IncludeBuckets && total > 0 {
		buckets, err = r.queryBuckets(ctx, tq)
		if err != nil {
			return nil, err
		}
	}

	if len(rows) == 0 {
		return &Response{Results: []Item{}, Count: total, More: false, Buckets: buckets}, nil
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
		Buckets: buckets,
	}, nil
}

type timelineQuery struct {
	matched     string
	fromExpr    string
	idExpr      string
	dateExpr    string
	createdExpr string
	where       string
	orderBy     string
	bucketExpr  string
	args        []any
}

func buildTimelineQuery(spec *Spec, sourceIDs []int32, masked bool) timelineQuery {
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
		bucketExpr  string
	)

	switch spec.Target {
	case TargetVN:
		fromExpr = "matched m JOIN vn t ON t.id = m.id"
		idExpr = "t.id"
		dateExpr = "t.c_released"
		if masked {
			fromExpr += " LEFT JOIN vn_allages va ON va.id = t.id"
			dateExpr = "COALESCE(va.c_released, t.c_released)"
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
		if spec.NoMTL && len(spec.Langs) == 0 {
			// Exclude pure-MTL releases without rejecting multi-language releases
			// that carry official human titles alongside an unrelated MTL row,
			// or sparse releases that have no releases_titles rows at all.
			conds = append(conds, "(NOT EXISTS (SELECT 1 FROM releases_titles rt WHERE rt.id = t.id AND rt.mtl) OR EXISTS (SELECT 1 FROM releases_titles rt WHERE rt.id = t.id AND NOT rt.mtl))")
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
		bucketExpr = fmt.Sprintf("CASE WHEN %s = 0 OR %s >= 99990000 THEN 'tba' ELSE (%s / 10000)::text END", dateExpr, dateExpr, dateExpr)

	case ViewRecent:
		todayArg := a.add(spec.Today)
		conds = append(conds, fmt.Sprintf("(%s > 0 AND %s <= %s)", dateExpr, dateExpr, todayArg))
		orderBy = fmt.Sprintf("%s, %s DESC", recentDateOrder(dateExpr), idExpr)
		bucketExpr = fmt.Sprintf("CASE WHEN %s <= 0 OR %s >= 99990000 THEN 'unknown' ELSE (%s / 10000)::text END", dateExpr, dateExpr, dateExpr)

	case ViewAdded:
		fromExpr += fmt.Sprintf(" LEFT JOIN entry_meta em ON em.entity_type = '%s' AND em.id = %s", spec.Target, idExpr)
		createdExpr = "em.created"
		orderBy = fmt.Sprintf("em.created DESC NULLS LAST, %s DESC", idExpr)
		bucketExpr = "CASE WHEN em.created IS NULL THEN 'unknown' ELSE EXTRACT(YEAR FROM em.created)::int::text END"

	case ViewRecentVN:
		todayArg := a.add(spec.Today)
		spoilCond := ""
		if spec.Spoiler < 2 {
			spoilCond = " AND cv.spoil <= " + a.add(spec.Spoiler)
		}
		vnJoin := ""
		vnRel := "v.c_released"
		if masked {
			vnJoin = "\n\t\t\t\t  LEFT JOIN vn_allages va ON va.id = v.id"
			vnRel = "COALESCE(va.c_released, v.c_released)"
		}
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
				  JOIN vn v ON v.id = cv.vid%s
				 WHERE cv.id = t.id%s%s%s%s
				   AND %s > 0 AND %s <= %s
				 ORDER BY %s
				 LIMIT 1
			) cv_rel ON TRUE`,
			vnRel, vnJoin, spoilCond, visVN, visRel, seiyuuCond, vnRel, vnRel, todayArg, recentDateOrder(vnRel))
		dateExpr = "cv_rel.rel"
		orderBy = recentDateOrder("cv_rel.rel") + ", t.id DESC"
		bucketExpr = "CASE WHEN cv_rel.rel <= 0 OR cv_rel.rel >= 99990000 THEN 'unknown' ELSE (cv_rel.rel / 10000)::text END"
	}

	where := "TRUE"
	if len(conds) > 0 {
		where = strings.Join(conds, " AND ")
	}

	return timelineQuery{
		matched:     matched,
		fromExpr:    fromExpr,
		idExpr:      idExpr,
		dateExpr:    dateExpr,
		createdExpr: createdExpr,
		where:       where,
		orderBy:     orderBy,
		bucketExpr:  bucketExpr,
		args:        a.vals,
	}
}

func (r *Resolver) queryPage(ctx context.Context, spec *Spec, tq timelineQuery) ([]pageRow, int, error) {
	a := argList{vals: append([]any(nil), tq.args...)}
	limitArg := a.add(spec.Limit)
	offsetArg := a.add(spec.Offset())

	sql := fmt.Sprintf(
		"WITH matched AS (%s) SELECT %s, %s, %s, COUNT(*) OVER ()::int AS total FROM %s WHERE %s ORDER BY %s LIMIT %s OFFSET %s",
		tq.matched, tq.idExpr, tq.dateExpr, tq.createdExpr, tq.fromExpr, tq.where, tq.orderBy, limitArg, offsetArg,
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
	countSQL := fmt.Sprintf("WITH matched AS (%s) SELECT COUNT(*)::int FROM %s WHERE %s", tq.matched, tq.fromExpr, tq.where)
	err = r.store.Pool().QueryRow(ctx, countSQL, tq.args...).Scan(&total)
	return page, total, err
}

func bucketLabel(key string) string {
	switch key {
	case "tba":
		return "TBA"
	case "unknown":
		return "Unknown"
	default:
		return key
	}
}

func (r *Resolver) queryBuckets(ctx context.Context, tq timelineQuery) ([]Bucket, error) {
	sql := fmt.Sprintf(
		`WITH matched AS (%s),
		      ordered AS (
		        SELECT %s AS bucket, ROW_NUMBER() OVER (ORDER BY %s) - 1 AS pos
		          FROM %s
		         WHERE %s
		      )
		 SELECT bucket, MIN(pos)::int AS off, COUNT(*)::int AS cnt
		   FROM ordered
		  GROUP BY bucket
		  ORDER BY MIN(pos) ASC`,
		tq.matched, tq.bucketExpr, tq.orderBy, tq.fromExpr, tq.where,
	)
	rows, err := r.store.Pool().Query(ctx, sql, tq.args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Bucket, error) {
		var b Bucket
		if err := row.Scan(&b.Key, &b.Offset, &b.Count); err != nil {
			return b, err
		}
		b.Label = bucketLabel(b.Key)
		return b, nil
	})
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
