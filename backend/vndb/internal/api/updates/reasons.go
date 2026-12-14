package updates

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/db"
	"github.com/kobayashi/neovndb/internal/vndb"
)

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
	visC := func(col string) string { return visCond(masked, vndb.TypeCharacter, col) }

	var (
		sql  string
		args = []any{pageIDs, sourceIDs}
	)

	switch spec.Source + ":" + spec.Target {
	case "p:v":
		sql = `SELECT rv.vid, p.id, p.name, p.latin,
		              CASE WHEN bool_or(rp.developer) AND bool_or(rp.publisher) THEN ''
		                   WHEN bool_or(rp.developer) THEN 'developer'
		                   WHEN bool_or(rp.publisher) THEN 'publisher'
		                   ELSE '' END
		         FROM releases_vn rv
		         JOIN releases rel ON rel.id = rv.id
		         JOIN releases_producers rp ON rp.id = rv.id
		         JOIN producers p ON p.id = rp.pid
		        WHERE rv.vid = ANY($1::int[]) AND rp.pid = ANY($2::int[])` + producerRoleCond(spec.Role, true) + visR("rv.id") + `
		        GROUP BY rv.vid, p.id, p.name, p.latin
		        ORDER BY rv.vid, p.name, p.id`

	case "p:r":
		sql = `SELECT rp.id, p.id, p.name, p.latin,
		              CASE WHEN rp.developer AND rp.publisher THEN ''
		                   WHEN rp.developer THEN 'developer'
		                   WHEN rp.publisher THEN 'publisher'
		                   ELSE '' END
		         FROM releases_producers rp
		         JOIN producers p ON p.id = rp.pid
		        WHERE rp.id = ANY($1::int[]) AND rp.pid = ANY($2::int[])` + producerRoleCond(spec.Role, false) + `
		        ORDER BY rp.id, p.name, p.id`

	case "s:v":
		sql = staffReasonsSQL("v", spec.Role, "", visC("vs.cid"))
	case "s:r":
		sql = staffReasonsSQL("r", spec.Role, visV("rv.vid"), visC("vs.cid"))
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
		spoil := ""
		if spec.Spoiler < 2 {
			args = append(args, spec.Spoiler)
			spoil = " AND t.spoiler <= $3"
		}
		sql = `SELECT t.vid, g.id, g.name, NULL::text, ''::text
		         FROM ` + tagVNTable(spec.Direct) + ` t
		         JOIN tags g ON g.id = t.tag
		        WHERE t.vid = ANY($1::int[]) AND t.tag = ANY($2::int[])` + spoil + `
		        ORDER BY t.vid, t.rating DESC, g.name, g.id`

	case "g:r":
		spoil := ""
		if spec.Spoiler < 2 {
			args = append(args, spec.Spoiler)
			spoil = " AND t.spoiler <= $3"
		}
		sql = `SELECT rv.id, g.id, g.name, NULL::text, ''::text
		         FROM releases_vn rv
		         JOIN ` + tagVNTable(spec.Direct) + ` t ON t.vid = rv.vid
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
		spoil := ""
		if spec.Spoiler < 2 {
			args = append(args, spec.Spoiler)
			spoil = " AND ct.spoil <= $3"
		}
		sql = `SELECT ct.id, i.id, i.name, NULL::text, ''::text
		         FROM ` + traitCharTable(spec.Direct) + ` ct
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

func staffReasonsSQL(target, role, visV, visC string) string {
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
				 WHERE vs.id = ANY($1::int[]) AND sa.id = ANY($2::int[])`+visC)
		} else {
			parts = append(parts, `
				SELECT rv.id AS target_id, sa.id AS sid, 'seiyuu'::text AS detail
				  FROM releases_vn rv
				  JOIN vn_seiyuu vs ON vs.id = rv.vid
				  JOIN staff_alias sa ON sa.aid = vs.aid
				 WHERE rv.id = ANY($1::int[]) AND sa.id = ANY($2::int[])`+visV+visC)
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
