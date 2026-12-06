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

// argList builds positional Postgres parameters ($1, $2, ...).
type argList struct {
	vals []any
}

func (a *argList) add(v any) string {
	a.vals = append(a.vals, v)
	return fmt.Sprintf("$%d", len(a.vals))
}

func visCond(masked bool, entity, idExpr string) string {
	letter, ok := query.Withholdable(entity)
	if !masked || !ok {
		return ""
	}
	return fmt.Sprintf(" AND NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = '%s' AND w.id = %s)", letter, idExpr)
}

func vnReleasedExpr(masked bool, alias string) string {
	if !masked {
		return alias + ".c_released"
	}
	return fmt.Sprintf("COALESCE((SELECT a.c_released FROM vn_allages a WHERE a.id = %s.id), %s.c_released)", alias, alias)
}

// recentDateOrder sorts YYYYMMDD released integers descending while keeping
// less-precise partial dates at the end of their own bucket: year-only
// (YYYY9999) after YYYY-01, and month-only (YYYYMM99) after exact days in YYYY-MM.
func recentDateOrder(expr string) string {
	return fmt.Sprintf("(%s / 10000) DESC, (%s %% 10000 = 9999) ASC, (%s / 100) DESC, (%s %% 100 = 99) ASC, %s DESC",
		expr, expr, expr, expr, expr)
}

func matchCTE(spec *Spec, masked bool, srcArg string, a *argList) string {
	visR := func(col string) string { return visCond(masked, vndb.TypeRelease, col) }
	visV := func(col string) string { return visCond(masked, vndb.TypeVN, col) }

	switch spec.Source + ":" + spec.Target {
	case "p:v":
		switch spec.Role {
		case RoleDeveloper:
			return `SELECT DISTINCT rv.vid AS id
			          FROM releases_producers rp
			          JOIN releases rel ON rel.id = rp.id
			          JOIN releases_vn rv ON rv.id = rp.id
			         WHERE rp.pid = ANY(` + srcArg + `::int[]) AND rp.developer AND rel.official` + visR("rp.id")
		case RolePublisher:
			return `SELECT DISTINCT rv.vid AS id
			          FROM releases_producers rp
			          JOIN releases_vn rv ON rv.id = rp.id
			         WHERE rp.pid = ANY(` + srcArg + `::int[]) AND rp.publisher` + visR("rp.id")
		default:
			return `SELECT DISTINCT rv.vid AS id
			          FROM releases_producers rp
			          JOIN releases_vn rv ON rv.id = rp.id
			         WHERE rp.pid = ANY(` + srcArg + `::int[])` + visR("rp.id")
		}
	case "p:r":
		cond := ""
		switch spec.Role {
		case RoleDeveloper:
			cond = " AND rp.developer"
		case RolePublisher:
			cond = " AND rp.publisher"
		}
		return `SELECT DISTINCT rp.id AS id
		          FROM releases_producers rp
		         WHERE rp.pid = ANY(` + srcArg + `::int[])` + cond
	case "s:v":
		return staffVNsSQL(spec.Role, srcArg)
	case "s:r":
		return `SELECT DISTINCT rv.id AS id
		          FROM (` + staffVNsSQL(spec.Role, srcArg) + `) sv
		          JOIN releases_vn rv ON rv.vid = sv.id
		         WHERE TRUE` + visV("rv.vid")
	case "s:c":
		return `SELECT DISTINCT vs.cid AS id
		          FROM staff_alias sa
		          JOIN vn_seiyuu vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])` + visV("vs.id")
	case "g:v":
		table := "tags_vn_inherit"
		if spec.Direct {
			table = "tags_vn_direct"
		}
		spoil := ""
		if spec.Spoiler < 2 {
			spoil = " AND t.spoiler <= " + a.add(spec.Spoiler)
		}
		return `SELECT DISTINCT t.vid AS id
		          FROM ` + table + ` t
		         WHERE t.tag = ANY(` + srcArg + `::int[])` + spoil
	case "g:r":
		table := "tags_vn_inherit"
		if spec.Direct {
			table = "tags_vn_direct"
		}
		spoil := ""
		if spec.Spoiler < 2 {
			spoil = " AND t.spoiler <= " + a.add(spec.Spoiler)
		}
		return `SELECT DISTINCT rv.id AS id
		          FROM ` + table + ` t
		          JOIN releases_vn rv ON rv.vid = t.vid
		         WHERE t.tag = ANY(` + srcArg + `::int[])` + spoil + visV("t.vid")
	case "v:r":
		return `SELECT DISTINCT rv.id AS id
		          FROM releases_vn rv
		         WHERE rv.vid = ANY(` + srcArg + `::int[])`
	case "v:v":
		return `SELECT DISTINCT vr.vid AS id
		          FROM vn_relations vr
		         WHERE vr.id = ANY(` + srcArg + `::int[])
		           AND NOT (vr.vid = ANY(` + srcArg + `::int[]))`
	case "i:c":
		table := "chars_traits_inherit"
		if spec.Direct {
			table = "chars_traits"
		}
		spoil := ""
		if spec.Spoiler < 2 {
			spoil = " AND ct.spoil <= " + a.add(spec.Spoiler)
		}
		return `SELECT DISTINCT ct.id AS id
		          FROM ` + table + ` ct
		         WHERE ct.tid = ANY(` + srcArg + `::int[])` + spoil
	default:
		panic("unexpected updates pair: " + spec.Source + ":" + spec.Target)
	}
}

func staffVNsSQL(role, srcArg string) string {
	switch role {
	case RoleStaff:
		return `SELECT DISTINCT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_staff vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])`
	case RoleSeiyuu:
		return `SELECT DISTINCT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_seiyuu vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])`
	default:
		return `SELECT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_staff vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])
		        UNION
		        SELECT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_seiyuu vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])`
	}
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
		// Order descending with less-precise dates at the end of their bucket:
		// year-only (YYYY9999) after YYYY-01, and month-only (YYYYMM99) after
		// exact days in YYYY-MM.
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

type rawReason struct {
	targetID int32
	sourceID int32
	name     string
	latin    *string
	detail   string
}

func (r *Resolver) loadReasons(ctx context.Context, spec *Spec, sourceIDs, pageIDs []int32, masked bool) (map[int32][]Reason, map[int32]int, error) {
	visR := func(col string) string { return visCond(masked, vndb.TypeRelease, col) }
	visV := func(col string) string { return visCond(masked, vndb.TypeVN, col) }

	var (
		sql  string
		args = []any{pageIDs, sourceIDs}
	)

	switch spec.Source + ":" + spec.Target {
	case "p:v":
		roleCond := ""
		switch spec.Role {
		case RoleDeveloper:
			roleCond = " AND rp.developer AND rel.official"
		case RolePublisher:
			roleCond = " AND rp.publisher"
		}
		sql = `SELECT rv.vid, p.id, p.name, p.latin,
		              CASE WHEN bool_or(rp.developer) AND bool_or(rp.publisher) THEN ''
		                   WHEN bool_or(rp.developer) THEN 'developer'
		                   WHEN bool_or(rp.publisher) THEN 'publisher'
		                   ELSE '' END
		         FROM releases_vn rv
		         JOIN releases rel ON rel.id = rv.id
		         JOIN releases_producers rp ON rp.id = rv.id
		         JOIN producers p ON p.id = rp.pid
		        WHERE rv.vid = ANY($1::int[]) AND rp.pid = ANY($2::int[])` + roleCond + visR("rv.id") + `
		        GROUP BY rv.vid, p.id, p.name, p.latin
		        ORDER BY rv.vid, p.name, p.id`

	case "p:r":
		roleCond := ""
		switch spec.Role {
		case RoleDeveloper:
			roleCond = " AND rp.developer"
		case RolePublisher:
			roleCond = " AND rp.publisher"
		}
		sql = `SELECT rp.id, p.id, p.name, p.latin,
		              CASE WHEN rp.developer AND rp.publisher THEN ''
		                   WHEN rp.developer THEN 'developer'
		                   WHEN rp.publisher THEN 'publisher'
		                   ELSE '' END
		         FROM releases_producers rp
		         JOIN producers p ON p.id = rp.pid
		        WHERE rp.id = ANY($1::int[]) AND rp.pid = ANY($2::int[])` + roleCond + `
		        ORDER BY rp.id, p.name, p.id`

	case "s:v":
		sql = staffReasonsSQL("v", spec.Role, "")
	case "s:r":
		sql = staffReasonsSQL("r", spec.Role, visV("rv.vid"))
	case "s:c":
		sql = `SELECT vs.cid, s.id, m.name, m.latin, 'seiyuu'::text
		         FROM vn_seiyuu vs
		         JOIN staff_alias sa ON sa.aid = vs.aid
		         JOIN staff s ON s.id = sa.id
		         JOIN staff_alias m ON m.aid = s.main
		        WHERE vs.cid = ANY($1::int[]) AND sa.id = ANY($2::int[])` + visV("vs.id") + `
		        GROUP BY vs.cid, s.id, m.name, m.latin
		        ORDER BY vs.cid, m.name, s.id`

	case "g:v":
		table := "tags_vn_inherit"
		if spec.Direct {
			table = "tags_vn_direct"
		}
		spoil := ""
		if spec.Spoiler < 2 {
			args = append(args, spec.Spoiler)
			spoil = " AND t.spoiler <= $3"
		}
		sql = `SELECT t.vid, g.id, g.name, NULL::text, ''::text
		         FROM ` + table + ` t
		         JOIN tags g ON g.id = t.tag
		        WHERE t.vid = ANY($1::int[]) AND t.tag = ANY($2::int[])` + spoil + `
		        ORDER BY t.vid, t.rating DESC, g.name, g.id`

	case "g:r":
		table := "tags_vn_inherit"
		if spec.Direct {
			table = "tags_vn_direct"
		}
		spoil := ""
		if spec.Spoiler < 2 {
			args = append(args, spec.Spoiler)
			spoil = " AND t.spoiler <= $3"
		}
		sql = `SELECT rv.id, g.id, g.name, NULL::text, ''::text
		         FROM releases_vn rv
		         JOIN ` + table + ` t ON t.vid = rv.vid
		         JOIN tags g ON g.id = t.tag
		        WHERE rv.id = ANY($1::int[]) AND t.tag = ANY($2::int[])` + spoil + visV("rv.vid") + `
		        GROUP BY rv.id, g.id, g.name
		        ORDER BY rv.id, MAX(t.rating) DESC, g.name, g.id`

	case "v:r":
		sql = `SELECT rv.id, v.id, COALESCE(vt.title, ''), vt.latin, rv.rtype
		         FROM releases_vn rv
		         JOIN vn v ON v.id = rv.vid
		         LEFT JOIN vn_titles vt ON vt.id = v.id AND vt.lang = v.olang
		        WHERE rv.id = ANY($1::int[]) AND rv.vid = ANY($2::int[])
		        ORDER BY rv.id, v.id`

	case "v:v":
		sql = `SELECT vr.vid, v.id, COALESCE(vt.title, ''), vt.latin, vr.relation
		         FROM vn_relations vr
		         JOIN vn v ON v.id = vr.id
		         LEFT JOIN vn_titles vt ON vt.id = v.id AND vt.lang = v.olang
		        WHERE vr.vid = ANY($1::int[]) AND vr.id = ANY($2::int[])
		        ORDER BY vr.vid, vr.official DESC, v.id`

	case "i:c":
		table := "chars_traits_inherit"
		if spec.Direct {
			table = "chars_traits"
		}
		spoil := ""
		if spec.Spoiler < 2 {
			args = append(args, spec.Spoiler)
			spoil = " AND ct.spoil <= $3"
		}
		sql = `SELECT ct.id, i.id, i.name, NULL::text, ''::text
		         FROM ` + table + ` ct
		         JOIN traits i ON i.id = ct.tid
		        WHERE ct.id = ANY($1::int[]) AND ct.tid = ANY($2::int[])` + spoil + `
		        ORDER BY ct.id, i.name, i.id`
	}

	rows, err := r.store.Pool().Query(ctx, sql, args...)
	if err != nil {
		return nil, nil, err
	}
	raw, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (rawReason, error) {
		var rr rawReason
		err := row.Scan(&rr.targetID, &rr.sourceID, &rr.name, &rr.latin, &rr.detail)
		return rr, err
	})
	if err != nil {
		return nil, nil, err
	}

	// Look up translated names once for tags and traits.
	var translations *db.Translations
	if spec.Source == SourceTag || spec.Source == SourceTrait {
		names := make([]string, 0, len(raw))
		seen := map[string]bool{}
		for _, rr := range raw {
			if !seen[rr.name] {
				seen[rr.name] = true
				names = append(names, rr.name)
			}
		}
		if len(names) > 0 {
			translations, err = r.store.Translations(ctx, names, nil)
			if err != nil {
				return nil, nil, err
			}
		}
	}

	sourceEntity := EntityOf(spec.Source)
	reasons := make(map[int32][]Reason, len(pageIDs))
	totals := make(map[int32]int, len(pageIDs))
	for _, rr := range raw {
		totals[rr.targetID]++
		if len(reasons[rr.targetID]) >= MaxReasons {
			continue
		}
		reason := Reason{
			ID:     vndb.FormatID(sourceEntity, rr.sourceID),
			Detail: rr.detail,
		}
		if spec.Source == SourceTag || spec.Source == SourceTrait {
			reason.Name = rr.name
			if translations != nil {
				if tr := translations.Name(rr.name); tr != "" {
					reason.Translation = &tr
				}
			}
		} else {
			reason.Name = query.PreferLatin(rr.name, rr.latin)
			reason.Original = query.OriginalOf(rr.name, rr.latin)
		}
		reasons[rr.targetID] = append(reasons[rr.targetID], reason)
	}
	return reasons, totals, nil
}

func staffReasonsSQL(target, role, visV string) string {
	var parts []string
	if role == RoleAll || role == RoleStaff {
		if target == "v" {
			parts = append(parts, `
				SELECT vs.id AS target_id, sa.id AS sid, vs.role AS detail
				  FROM vn_staff vs
				  JOIN staff_alias sa ON sa.aid = vs.aid
				 WHERE vs.id = ANY($1::int[]) AND sa.id = ANY($2::int[])`)
		} else {
			parts = append(parts, `
				SELECT rv.id AS target_id, sa.id AS sid, vs.role AS detail
				  FROM releases_vn rv
				  JOIN vn_staff vs ON vs.id = rv.vid
				  JOIN staff_alias sa ON sa.aid = vs.aid
				 WHERE rv.id = ANY($1::int[]) AND sa.id = ANY($2::int[])`+visV)
		}
	}
	if role == RoleAll || role == RoleSeiyuu {
		if target == "v" {
			parts = append(parts, `
				SELECT vs.id AS target_id, sa.id AS sid, 'seiyuu'::text AS detail
				  FROM vn_seiyuu vs
				  JOIN staff_alias sa ON sa.aid = vs.aid
				 WHERE vs.id = ANY($1::int[]) AND sa.id = ANY($2::int[])`)
		} else {
			parts = append(parts, `
				SELECT rv.id AS target_id, sa.id AS sid, 'seiyuu'::text AS detail
				  FROM releases_vn rv
				  JOIN vn_seiyuu vs ON vs.id = rv.vid
				  JOIN staff_alias sa ON sa.aid = vs.aid
				 WHERE rv.id = ANY($1::int[]) AND sa.id = ANY($2::int[])`+visV)
		}
	}
	// Prefer a specific credit role over generic "staff" / "seiyuu" when someone
	// wears multiple hats on one work.
	return `WITH hits AS (` + strings.Join(parts, " UNION ") + `)
		SELECT h.target_id, s.id, m.name, m.latin,
		       (array_agg(h.detail ORDER BY CASE WHEN h.detail IN ('staff', 'seiyuu') THEN 1 ELSE 0 END, h.detail))[1]::text
		  FROM hits h
		  JOIN staff s ON s.id = h.sid
		  JOIN staff_alias m ON m.aid = s.main
		 GROUP BY h.target_id, s.id, m.name, m.latin
		 ORDER BY h.target_id, m.name, s.id`
}
