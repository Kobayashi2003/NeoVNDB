package character

import (
	"strconv"
	"strings"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/vndb"
)

var filters = map[string]query.FilterFunc{
	"has_image": query.Masked(
		query.BoolFilter("c.image IS NOT NULL", "c.image IS NULL"),
		query.BoolFilter(
			`EXISTS (SELECT 1 FROM images im WHERE im.kind = 'ch' AND im.num = c.image AND `+query.ImageShownSQL("im")+`)`,
			`NOT EXISTS (SELECT 1 FROM images im WHERE im.kind = 'ch' AND im.num = c.image AND `+query.ImageShownSQL("im")+`)`),
	),
	// Variants: vndb files a character's other forms under one main entry.
	"is_variant": query.Masked(
		query.BoolFilter("c.main IS NOT NULL", "c.main IS NULL"),
		query.BoolFilter(
			"c.main IS NOT NULL AND "+query.VisibleColSQL(vndb.TypeCharacter, "c.main"),
			"c.main IS NULL OR NOT ("+query.VisibleColSQL(vndb.TypeCharacter, "c.main")+")"),
	),
	"variant_of": query.Relation{Type: vndb.TypeCharacter,
		From: "chars cm", Owner: "cm.id = c.main", ID: "cm.id",
		Join: "chars c ON c.id = cm.id"}.Filter(),
	// Stored as mmdd, 0 for unknown: birthday=12-25, or birthday=12 for a month.
	"birthday": query.Match(func(b *query.Builder, v string) error {
		month, day, withDay := strings.Cut(v, "-")
		m, err := strconv.Atoi(strings.TrimSpace(month))
		if err != nil || m < 1 || m > 12 {
			return query.BadRequest("%q is not a birthday; MM-DD or MM", v)
		}
		if !withDay {
			b.Where("c.birthday BETWEEN %s AND %s", m*100+1, m*100+31)
			return nil
		}
		d, err := strconv.Atoi(strings.TrimSpace(day))
		if err != nil || d < 1 || d > 31 {
			return query.BadRequest("%q is not a birthday; MM-DD or MM", v)
		}
		b.Where("c.birthday = %s", m*100+d)
		return nil
	}),
	"blood_type": query.TextColumn("c.bloodt"),
	"cup":        query.TextColumn("c.cup_size"),
	"sex":        query.TextColumn("c.sex"),
	"gender":     query.TextColumn("c.gender"),
	"height":     query.IntColumn("c.height", 1),
	"weight":     query.IntColumn("c.weight", 1),
	"bust":       query.IntColumn("c.s_bust", 1),
	"waist":      query.IntColumn("c.s_waist", 1),
	"hips":       query.IntColumn("c.s_hip", 1),
	"age":        query.IntColumn("c.age", 1),

	"search":      query.SearchFilter("c", "c"),
	"description": query.TextFilter("c", "c"),

	// trait expands through the closure, so a parent trait also matches
	// characters carrying any of its children; dtrait matches only what was
	// assigned directly.
	// Traits carry no score, so a second part is the spoiler ceiling.
	"trait": query.Related{Entity: vndb.TypeTrait, From: "chars_traits_inherit ct",
		Owner: "ct.id = c.id", ID: "ct.tid", Spoiler: "ct.spoil",
		Join: "traits i ON i.id = ct.tid"}.Filter(),
	"dtrait": query.Related{Entity: vndb.TypeTrait, From: "chars_traits ct",
		Owner: "ct.id = c.id", ID: "ct.tid", Spoiler: "ct.spoil",
		Join: "traits i ON i.id = ct.tid"}.Filter(),

	"vn": query.Masked(
		query.Relation{Type: vndb.TypeVN,
			From: "chars_vns cv", Owner: "cv.id = c.id", ID: "cv.vid",
			Join: "vn ON vn.id = cv.vid"}.Filter(),
		query.Relation{Type: vndb.TypeVN,
			From:  "chars_vns cv",
			Owner: "cv.id = c.id AND (cv.rid IS NULL OR " + query.VisibleColSQL(vndb.TypeRelease, "cv.rid") + ")",
			ID:    "cv.vid",
			Join:  "vn ON vn.id = cv.vid"}.Filter(),
	),
	// Voiced under an alias, so the person is reached through staff_alias.
	"seiyuu": query.Masked(
		query.Relation{Type: vndb.TypeStaff,
			From: "vn_seiyuu vs JOIN staff_alias sa ON sa.aid = vs.aid", Owner: "vs.cid = c.id", ID: "sa.id",
			Join: "staff s ON s.id = sa.id"}.Filter(),
		query.Relation{Type: vndb.TypeStaff,
			From:  "vn_seiyuu vs JOIN staff_alias sa ON sa.aid = vs.aid",
			Owner: "vs.cid = c.id AND " + query.VisibleColSQL(vndb.TypeVN, "vs.id"),
			ID:    "sa.id",
			Join:  "staff s ON s.id = sa.id"}.Filter(),
	),

	// A role belongs to an appearance, not to the character, so it only makes
	// sense as a condition on some VN.
	"role": query.Masked(
		query.Match(func(b *query.Builder, v string) error {
			b.Where(`EXISTS (
				SELECT 1 FROM chars_vns cv WHERE cv.id = c.id AND cv.role = %s)`, v)
			return nil
		}),
		query.Match(func(b *query.Builder, v string) error {
			b.Where(`EXISTS (
				SELECT 1 FROM chars_vns cv
				 WHERE cv.id = c.id AND cv.role = %s
				   AND `+query.VisibleColSQL(vndb.TypeVN, "cv.vid")+`
				   AND (cv.rid IS NULL OR `+query.VisibleColSQL(vndb.TypeRelease, "cv.rid")+`))`, v)
			return nil
		}),
	),
}

var sorts = map[string]query.Sort{
	"id":       {Expr: "c.id"},
	"name":     {Expr: "COALESCE(cn.latin, cn.name)", Join: "LEFT JOIN chars_names cn ON cn.id = c.id AND cn.lang = c.c_lang"},
	"height":   {Expr: "c.height"},
	"weight":   {Expr: "c.weight"},
	"bust":     {Expr: "c.s_bust"},
	"waist":    {Expr: "c.s_waist"},
	"hips":     {Expr: "c.s_hip"},
	"age":      {Expr: "c.age"},
	"birthday": {Expr: "c.birthday"},
	// Ranks by the strength of the match; only meaningful with a search term.
	"searchrank": {},
}

// The join to the name in the character's own language is one-to-one, so it
// adds a sortable name without multiplying rows.
var spec = query.PageSpec{
	Table: "chars c", Alias: "c", IDType: vndb.TypeCharacter, SearchEntity: "c",
	Filters: filters, Sorts: sorts,
}
