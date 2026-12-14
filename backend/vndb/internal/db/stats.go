package db

import (
	"context"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/kobayashi/neovndb/internal/vndb"
)

// Count is one value of a field and how many entries hold it.
type Count struct {
	Key   string `json:"key"`
	Count int64  `json:"count"`
}

// Ranked is one entry and how many of another it is counted against: a
// producer and its titles, a tag and its titles.
type Ranked struct {
	ID string `json:"id"`
	// Latin where there is one; the original script then goes in Original.
	Name     string  `json:"name"`
	Original *string `json:"original"`
	// The project's translation of a tag or trait name, filled by the caller.
	Translation *string `json:"translation,omitempty"`
	Count       int64   `json:"count"`
}

// BySex is one count per character sex: "f", "m", "b" (both), "n" (sexless)
// and "u" for a sex not given. The reader picks one or adds them up.
type BySex map[string][]Count

// SiteStats is the whole live generation counted, for the public statistics
// page: how much of each kind there is, when it came in, and how its fields
// spread.
type SiteStats struct {
	Totals []Count `json:"totals"`
	// Entries created on vndb per month, by entity type (v, r, p, c, s).
	Added map[string][]Count `json:"added"`

	VNYears     []Count `json:"vn_years"`
	VNLanguages []Count `json:"vn_languages"`
	VNPlatforms []Count `json:"vn_platforms"`
	VNLengths   []Count `json:"vn_lengths"`
	VNStatus    []Count `json:"vn_status"`
	// Bayesian rating by half point, keyed ×10 (65 is 6.5 to 6.99); a 10
	// counts with 9.5.
	VNRatings []Count `json:"vn_ratings"`
	// Count is the rating ×100 here, of titles with 100 votes or more.
	VNTopRated  []Ranked `json:"vn_top_rated"`
	VNMostVoted []Ranked `json:"vn_most_voted"`

	ReleaseYears     []Count `json:"release_years"`
	ReleasePlatforms []Count `json:"release_platforms"`
	ReleaseLanguages []Count `json:"release_languages"`
	ReleaseAges      []Count `json:"release_ages"`
	ReleaseVoiced    []Count `json:"release_voiced"`
	// Releases that are each of: official, freeware, a patch, erotic,
	// uncensored.
	ReleaseKinds   []Count  `json:"release_kinds"`
	ReleaseEngines []Count  `json:"release_engines"`
	Developers     []Ranked `json:"developers"`
	Publishers     []Ranked `json:"publishers"`
	ProducerTypes  []Count  `json:"producer_types"`
	ProducerLangs  []Count  `json:"producer_languages"`

	CharSex    []Count `json:"char_sex"`
	CharGender []Count `json:"char_gender"`
	CharRoles  BySex   `json:"char_roles"`
	// Years, 1-100: past that an age is a dragon's or a joke's.
	CharAges BySex `json:"char_ages"`
	// Centimetres, 50-250.
	CharHeights BySex `json:"char_heights"`
	// Bust in centimetres, 40-150.
	CharBust  BySex `json:"char_bust"`
	CharCups  BySex `json:"char_cups"`
	CharBlood BySex `json:"char_blood"`
	// Birth month, 1-12.
	CharBirthMonths BySex `json:"char_birth_months"`

	StaffGender []Count             `json:"staff_gender"`
	StaffLangs  []Count             `json:"staff_languages"`
	StaffRoles  []Count             `json:"staff_roles"`
	StaffTop    map[string][]Ranked `json:"staff_top"`
	Seiyuu      []Ranked            `json:"seiyuu"`

	TagCategories []Count             `json:"tag_categories"`
	Tags          map[string][]Ranked `json:"tags"`
	TraitGroups   []Ranked            `json:"trait_groups"`
	Traits        map[string][]Ranked `json:"traits"`
}

// statsTop is how many entries each ranking keeps.
const statsTop = 15

// listed is every entry the site can show, by type. entry_meta alone counts
// more: it keeps rows for entries the dump leaves out of the type's own table
// (some hundreds of characters and releases), which no list would ever find.
const listed = `WITH listed(entity_type, id) AS (
	SELECT 'v', id FROM vn UNION ALL SELECT 'r', id FROM releases
	UNION ALL SELECT 'c', id FROM chars UNION ALL SELECT 'p', id FROM producers
	UNION ALL SELECT 's', id FROM staff UNION ALL SELECT 'g', id FROM tags
	UNION ALL SELECT 'i', id FROM traits) `

// querier is the pool, or the one transaction a masked count runs in.
type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// maskedViews stand in, for one transaction, for every table the count reads
// that holds or reaches what all-ages mode withholds: a temporary relation is
// found before the search path's, so the statements below count only what a
// masked reader can see without a word of them changing. They are dropped
// with the transaction, which is rolled back. vn comes first, from maskedVN.
const maskedViews = `
	CREATE TEMP VIEW releases AS SELECT * FROM vndb.releases t
	 WHERE NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = 'r' AND w.id = t.id);
	CREATE TEMP VIEW chars AS SELECT * FROM vndb.chars t
	 WHERE NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = 'c' AND w.id = t.id);
	CREATE TEMP VIEW tags AS SELECT * FROM vndb.tags t
	 WHERE NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = 'g' AND w.id = t.id);
	CREATE TEMP VIEW traits AS SELECT * FROM vndb.traits t
	 WHERE NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = 'i' AND w.id = t.id);
	CREATE TEMP VIEW vn_titles AS SELECT t.* FROM vndb.vn_titles t JOIN vn USING (id);
	CREATE TEMP VIEW vn_staff AS SELECT t.* FROM vndb.vn_staff t JOIN vn USING (id);
	CREATE TEMP VIEW vn_seiyuu AS SELECT t.* FROM vndb.vn_seiyuu t
	  JOIN vn ON vn.id = t.id JOIN chars ON chars.id = t.cid;
	CREATE TEMP VIEW releases_vn AS SELECT t.* FROM vndb.releases_vn t
	  JOIN releases r ON r.id = t.id JOIN vn ON vn.id = t.vid;
	CREATE TEMP VIEW releases_titles AS SELECT t.* FROM vndb.releases_titles t JOIN releases USING (id);
	CREATE TEMP VIEW releases_platforms AS SELECT t.* FROM vndb.releases_platforms t JOIN releases USING (id);
	CREATE TEMP VIEW releases_producers AS SELECT t.* FROM vndb.releases_producers t JOIN releases USING (id);
	CREATE TEMP VIEW chars_vns AS SELECT t.* FROM vndb.chars_vns t
	  JOIN chars c ON c.id = t.id JOIN vn ON vn.id = t.vid
	 WHERE t.rid IS NULL OR EXISTS (SELECT 1 FROM releases r WHERE r.id = t.rid);
	CREATE TEMP VIEW chars_traits AS SELECT t.* FROM vndb.chars_traits t
	  JOIN chars c ON c.id = t.id JOIN traits ON traits.id = t.tid;`

// SiteStats counts the live generation, everything in it or, masked, only
// what all-ages mode shows, and returns the LiveState observed inside the same
// REPEATABLE READ snapshot so callers cache the reply under an exact key.
func (s *Store) SiteStats(ctx context.Context, masked bool) (*SiteStats, LiveState, error) {
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead}
	if !masked {
		opts.AccessMode = pgx.ReadOnly
	}
	tx, err := s.pool.BeginTx(ctx, opts)
	if err != nil {
		return nil, LiveState{}, err
	}
	defer tx.Rollback(ctx)
	snap, err := queryLiveState(ctx, tx)
	if err != nil {
		return nil, LiveState{}, fmt.Errorf("stats: live state: %w", err)
	}
	if masked {
		vn, err := maskedVN(ctx, tx)
		if err != nil {
			return nil, LiveState{}, fmt.Errorf("stats: masking: %w", err)
		}
		if _, err := tx.Exec(ctx, vn+";"+maskedViews); err != nil {
			return nil, LiveState{}, fmt.Errorf("stats: masking: %w", err)
		}
	}
	stats, err := siteStats(ctx, tx, masked)
	if err != nil {
		return nil, LiveState{}, err
	}
	// Read translations inside the same REPEATABLE READ snapshot as snap.TransRevision
	// so a concurrent translation edit never lands under the prior revision's cache key.
	found, err := s.translationsWith(ctx, s.Queries.WithTx(tx), stats.TagNames(), nil)
	if err != nil {
		return nil, LiveState{}, err
	}
	stats.Translate(found.Name)
	return stats, snap, nil
}

// vnShown are vn's columns that vn_allages gives again for all-ages mode.
var vnShown = map[string]bool{"c_released": true, "c_languages": true, "c_platforms": true, "c_developers": true}

// maskedVN is the view of vn a masked count reads: the works shown, each
// with the derived columns the mask leaves it. Its columns are read from the
// table, so it keeps step with the DDL as SELECT * would.
func maskedVN(ctx context.Context, tx pgx.Tx) (string, error) {
	rows, err := tx.Query(ctx, `SELECT attname FROM pg_attribute
		 WHERE attrelid = 'vndb.vn'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`)
	if err != nil {
		return "", err
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return "", err
	}
	cols := make([]string, len(names))
	for i, name := range names {
		col := pgx.Identifier{name}.Sanitize()
		cols[i] = "t." + col
		if vnShown[name] {
			cols[i] = fmt.Sprintf("COALESCE(a.%[1]s, t.%[1]s) AS %[1]s", col)
		}
	}
	return `CREATE TEMP VIEW vn AS SELECT ` + strings.Join(cols, ", ") + `
		  FROM vndb.vn t LEFT JOIN vn_allages a ON a.id = t.id
		 WHERE NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = 'v' AND w.id = t.id)`, nil
}

func siteStats(ctx context.Context, q querier, masked bool) (*SiteStats, error) {
	out := &SiteStats{Added: map[string][]Count{}, StaffTop: map[string][]Ranked{},
		Tags: map[string][]Ranked{}, Traits: map[string][]Ranked{}}

	counted := []struct {
		into *[]Count
		sql  string
	}{
		{&out.Totals, listed + `SELECT entity_type, COUNT(*) FROM listed GROUP BY 1 ORDER BY 2 DESC`},
		// 0 is no release yet and 9999xxxx is "TBA"; neither is a year.
		{&out.VNYears, `SELECT c_released / 10000, COUNT(*) FROM vn
			WHERE c_released > 0 AND c_released < 99990000 GROUP BY 1 ORDER BY 1`},
		{&out.VNLanguages, `SELECT olang, COUNT(*) FROM vn GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},
		{&out.VNPlatforms, `SELECT p, COUNT(*) FROM vn, unnest(c_platforms) p
			GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},
		{&out.VNLengths, `SELECT length, COUNT(*) FROM vn GROUP BY 1 ORDER BY 1`},
		{&out.VNStatus, `SELECT devstatus, COUNT(*) FROM vn GROUP BY 1 ORDER BY 1`},
		{&out.VNRatings, `SELECT LEAST(c_rating / 50, 19) * 5, COUNT(*) FROM vn
			WHERE c_rating IS NOT NULL GROUP BY 1 ORDER BY 1`},

		{&out.ReleaseYears, `SELECT released / 10000, COUNT(*) FROM releases
			WHERE released > 0 AND released < 99990000 GROUP BY 1 ORDER BY 1`},
		{&out.ReleasePlatforms, `SELECT platform, COUNT(*) FROM releases_platforms
			GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},
		{&out.ReleaseLanguages, `SELECT lang, COUNT(*) FROM releases_titles
			GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},
		{&out.ReleaseAges, `SELECT minage, COUNT(*) FROM releases
			WHERE minage IS NOT NULL GROUP BY 1 ORDER BY 1`},
		{&out.ReleaseVoiced, `SELECT voiced, COUNT(*) FROM releases
			WHERE voiced > 0 GROUP BY 1 ORDER BY 1`},
		{&out.ReleaseKinds, `SELECT unnest(ARRAY['official', 'freeware', 'patch', 'erotic', 'uncensored']),
			       unnest(ARRAY[o, f, p, e, u]) FROM (SELECT
			COUNT(*) FILTER (WHERE official) AS o, COUNT(*) FILTER (WHERE freeware) AS f,
			COUNT(*) FILTER (WHERE patch) AS p, COUNT(*) FILTER (WHERE has_ero) AS e,
			COUNT(*) FILTER (WHERE uncensored) AS u FROM releases) c`},
		{&out.ReleaseEngines, `SELECT e.name, COUNT(*) FROM releases r JOIN engines e ON e.id = r.engine
			GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},
		{&out.ProducerTypes, `SELECT type, COUNT(*) FROM producers GROUP BY 1 ORDER BY 2 DESC`},
		{&out.ProducerLangs, `SELECT lang, COUNT(*) FROM producers GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},

		{&out.CharSex, `SELECT sex, COUNT(*) FROM chars WHERE sex <> '' GROUP BY 1 ORDER BY 2 DESC`},
		{&out.CharGender, `SELECT gender, COUNT(*) FROM chars WHERE gender <> '' GROUP BY 1 ORDER BY 2 DESC`},

		{&out.StaffGender, `SELECT gender, COUNT(*) FROM staff WHERE gender <> '' GROUP BY 1 ORDER BY 2 DESC`},
		{&out.StaffLangs, `SELECT lang, COUNT(*) FROM staff GROUP BY 1 ORDER BY 2 DESC LIMIT 15`},
		{&out.StaffRoles, `SELECT vs.role, COUNT(DISTINCT sa.id) FROM vn_staff vs
			JOIN staff_alias sa ON sa.aid = vs.aid GROUP BY 1 ORDER BY 2 DESC`},
		{&out.TagCategories, `SELECT cat, COUNT(*) FROM tags GROUP BY 1 ORDER BY 2 DESC`},
	}
	for _, c := range counted {
		got, err := counts(ctx, q, c.sql)
		if err != nil {
			return nil, err
		}
		*c.into = got
	}

	// Each counted per sex, keyed by it in the row's first column.
	bySex := []struct {
		into *BySex
		sql  string
	}{
		{&out.CharRoles, `SELECT c.sex, cv.role, COUNT(DISTINCT c.id) FROM chars_vns cv
			JOIN chars c ON c.id = cv.id GROUP BY 1, 2 ORDER BY 3 DESC`},
		{&out.CharAges, `SELECT sex, age, COUNT(*) FROM chars WHERE age BETWEEN 1 AND 100
			GROUP BY 1, 2 ORDER BY 2`},
		{&out.CharHeights, `SELECT sex, height, COUNT(*) FROM chars WHERE height BETWEEN 50 AND 250
			GROUP BY 1, 2 ORDER BY 2`},
		{&out.CharBust, `SELECT sex, s_bust, COUNT(*) FROM chars WHERE s_bust BETWEEN 40 AND 150
			GROUP BY 1, 2 ORDER BY 2`},
		{&out.CharCups, `SELECT sex, cup_size, COUNT(*) FROM chars WHERE cup_size <> ''
			GROUP BY 1, 2 ORDER BY CASE cup_size WHEN 'AAA' THEN 0 WHEN 'AA' THEN 1 ELSE 2 END, cup_size`},
		{&out.CharBlood, `SELECT sex, bloodt, COUNT(*) FROM chars WHERE bloodt <> 'unknown'
			GROUP BY 1, 2 ORDER BY 3 DESC`},
		{&out.CharBirthMonths, `SELECT sex, birthday / 100, COUNT(*) FROM chars WHERE birthday > 0
			GROUP BY 1, 2 ORDER BY 2`},
	}
	for _, b := range bySex {
		got, err := countsBySex(ctx, q, b.sql)
		if err != nil {
			return nil, err
		}
		*b.into = got
	}

	rows, err := q.Query(ctx, listed+`
		SELECT m.entity_type, to_char(m.created, 'YYYY-MM'), COUNT(*)
		  FROM entry_meta m JOIN listed l ON l.entity_type = m.entity_type AND l.id = m.id
		 WHERE m.entity_type IN ('v', 'r', 'p', 'c', 's') GROUP BY 1, 2 ORDER BY 1, 2`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind string
		var c Count
		if err := rows.Scan(&kind, &c.Key, &c.Count); err != nil {
			return nil, err
		}
		out.Added[kind] = append(out.Added[kind], c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	ranked := []struct {
		into *[]Ranked
		kind string
		sql  string
	}{
		// Named by the title in the original language, as a card names it.
		{&out.VNTopRated, vndb.TypeVN, `SELECT '', v.id, t.title, t.latin, v.c_rating::bigint FROM vn v
			JOIN vn_titles t ON t.id = v.id AND t.lang = v.olang
			WHERE v.c_votecount >= 100 AND v.c_rating IS NOT NULL ORDER BY 5 DESC, v.id LIMIT $1`},
		{&out.VNMostVoted, vndb.TypeVN, `SELECT '', v.id, t.title, t.latin, v.c_votecount::bigint FROM vn v
			JOIN vn_titles t ON t.id = v.id AND t.lang = v.olang ORDER BY 5 DESC, v.id LIMIT $1`},
		{&out.Developers, vndb.TypeProducer, `SELECT '', p.id, p.name, p.latin, COUNT(*) FROM vn, unnest(vn.c_developers) d(pid)
			JOIN producers p ON p.id = d.pid GROUP BY p.id ORDER BY 5 DESC, p.id LIMIT $1`},
		{&out.Publishers, vndb.TypeProducer, `SELECT '', p.id, p.name, p.latin, COUNT(DISTINCT rv.vid) FROM releases_producers rp
			JOIN releases r ON r.id = rp.id AND r.official
			JOIN releases_vn rv ON rv.id = rp.id
			JOIN producers p ON p.id = rp.pid
			WHERE rp.publisher GROUP BY p.id ORDER BY 5 DESC, p.id LIMIT $1`},
		// People by how many characters they voiced, named by their main name.
		{&out.Seiyuu, vndb.TypeStaff, `SELECT '', s.id, m.name, m.latin, COUNT(DISTINCT vs.cid) FROM vn_seiyuu vs
			JOIN staff_alias sa ON sa.aid = vs.aid
			JOIN staff s ON s.id = sa.id
			JOIN staff_alias m ON m.aid = s.main
			GROUP BY s.id, m.name, m.latin ORDER BY 5 DESC, s.id LIMIT $1`},
		{&out.TraitGroups, vndb.TypeTrait, `SELECT '', g.id, g.name, NULL::text, COUNT(DISTINCT ct.id) FROM chars_traits ct
			JOIN traits t ON t.id = ct.tid
			JOIN traits g ON g.id = t.gid
			WHERE ct.spoil = 0 AND NOT ct.lie GROUP BY g.id, g.name ORDER BY 5 DESC, g.id LIMIT $1`},
	}
	for _, r := range ranked {
		got := map[string][]Ranked{}
		if err := rankedBy(ctx, q, got, r.kind, r.sql); err != nil {
			return nil, err
		}
		if list := got[""]; list != nil {
			*r.into = list
		} else {
			*r.into = []Ranked{}
		}
	}

	// Per role, the people credited on the most titles.
	if err := rankedBy(ctx, q, out.StaffTop, vndb.TypeStaff, `
		WITH counted AS (
			SELECT vs.role, sa.id AS sid, COUNT(DISTINCT vs.id) AS n FROM vn_staff vs
			  JOIN staff_alias sa ON sa.aid = vs.aid GROUP BY 1, 2),
		ranked AS (SELECT *, row_number() OVER (PARTITION BY role ORDER BY n DESC, sid) AS rk FROM counted)
		SELECT r.role, r.sid, m.name, m.latin, r.n FROM ranked r
		  JOIN staff s ON s.id = r.sid JOIN staff_alias m ON m.aid = s.main
		 WHERE r.rk <= $1 ORDER BY r.role, r.rk`); err != nil {
		return nil, err
	}
	// Tags per category and traits per group, by the titles or characters
	// carrying them (children included). Masked, count through the masked
	// vn/chars views rather than raw c_items, which includes withheld titles.
	tagsSQL := `
		WITH ranked AS (SELECT *, row_number() OVER (PARTITION BY cat ORDER BY c_items DESC, id) AS rk
		                  FROM tags WHERE applicable)
		SELECT cat, id, name, NULL::text, c_items FROM ranked WHERE rk <= $1 ORDER BY cat, rk`
	traitsSQL := `
		WITH ranked AS (SELECT t.*, row_number() OVER (PARTITION BY t.gid ORDER BY t.c_items DESC, t.id) AS rk
		                  FROM traits t WHERE t.applicable AND t.gid IS NOT NULL)
		SELECT 'i' || gid, id, name, NULL::text, c_items FROM ranked WHERE rk <= $1 ORDER BY gid, rk`
	if masked {
		tagsSQL = `
			WITH counted AS (
				SELECT ti.tag AS id, COUNT(*) AS n
				  FROM vndb.tags_vn_inherit ti
				  JOIN vn ON vn.id = ti.vid
				 WHERE NOT ti.lie AND ti.rating > 0
				 GROUP BY ti.tag),
			ranked AS (
				SELECT t.cat, t.id, t.name, c.n,
				       row_number() OVER (PARTITION BY t.cat ORDER BY c.n DESC, t.id) AS rk
				  FROM tags t JOIN counted c ON c.id = t.id
				 WHERE t.applicable)
			SELECT cat, id, name, NULL::text, n FROM ranked WHERE rk <= $1 ORDER BY cat, rk`
		traitsSQL = `
			WITH counted AS (
				SELECT cti.tid AS id, COUNT(*) AS n
				  FROM vndb.chars_traits_inherit cti
				  JOIN chars ON chars.id = cti.id
				 WHERE NOT cti.lie
				 GROUP BY cti.tid),
			ranked AS (
				SELECT t.gid, t.id, t.name, c.n,
				       row_number() OVER (PARTITION BY t.gid ORDER BY c.n DESC, t.id) AS rk
				  FROM traits t JOIN counted c ON c.id = t.id
				 WHERE t.applicable AND t.gid IS NOT NULL)
			SELECT 'i' || gid, id, name, NULL::text, n FROM ranked WHERE rk <= $1 ORDER BY gid, rk`
	}
	if err := rankedBy(ctx, q, out.Tags, vndb.TypeTag, tagsSQL); err != nil {
		return nil, err
	}
	// Keyed by the group's id, as TraitGroups names it.
	if err := rankedBy(ctx, q, out.Traits, vndb.TypeTrait, traitsSQL); err != nil {
		return nil, err
	}
	return out, nil
}

// TagNames is every tag and trait name the stats show, for translating.
func (m *SiteStats) TagNames() []string {
	var names []string
	for _, group := range []map[string][]Ranked{m.Tags, m.Traits, {"": m.TraitGroups}} {
		for _, list := range group {
			for _, r := range list {
				names = append(names, r.Name)
			}
		}
	}
	return names
}

// Translate puts a translation beside each tag and trait name that has one.
func (m *SiteStats) Translate(name func(string) string) {
	for _, group := range []map[string][]Ranked{m.Tags, m.Traits, {"": m.TraitGroups}} {
		for _, list := range group {
			for i := range list {
				if to := name(list[i].Name); to != "" {
					list[i].Translation = &to
				}
			}
		}
	}
}

func counts(ctx context.Context, q querier, sql string) ([]Count, error) {
	rows, err := q.Query(ctx, sql)
	if err != nil {
		return nil, fmt.Errorf("stats: %w", err)
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Count, error) {
		var c Count
		// A text value or a number, whichever the field is.
		var key any
		err := row.Scan(&key, &c.Count)
		if key != nil {
			c.Key = fmt.Sprint(key)
		}
		return c, err
	})
}

// countsBySex reads rows of (sex, key, count), a sex not given as "u".
func countsBySex(ctx context.Context, q querier, sql string) (BySex, error) {
	rows, err := q.Query(ctx, sql)
	if err != nil {
		return nil, fmt.Errorf("stats: %w", err)
	}
	defer rows.Close()
	out := BySex{}
	for rows.Next() {
		var sex string
		var key any
		var c Count
		if err := rows.Scan(&sex, &key, &c.Count); err != nil {
			return nil, err
		}
		if sex == "" {
			sex = "u"
		}
		c.Key = fmt.Sprint(key)
		out[sex] = append(out[sex], c)
	}
	return out, rows.Err()
}

// rankedBy fills into from rows of (group, id, name, latin, count), ids of
// kind; $1 is how many to keep.
func rankedBy(ctx context.Context, q querier, into map[string][]Ranked, kind, sql string) error {
	rows, err := q.Query(ctx, sql, statsTop)
	if err != nil {
		return fmt.Errorf("stats: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var group, name string
		var latin *string
		var id int32
		var n int64
		if err := rows.Scan(&group, &id, &name, &latin, &n); err != nil {
			return err
		}
		r := Ranked{ID: vndb.FormatID(kind, id), Name: name, Count: n}
		if latin != nil {
			r.Name, r.Original = *latin, &name
		}
		into[group] = append(into[group], r)
	}
	return rows.Err()
}
