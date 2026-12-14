package vn

import (
	"context"
	"sort"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/db/gen"
	"github.com/kobayashi/neovndb/internal/vndb"
)

// loadTitles serves title, alttitle and titles from one read of vn_titles;
// title and alttitle come from the row in the VN's own language.
func loadTitles(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	olang := make(map[int32]string, len(page))
	for _, v := range page {
		olang[v.ID] = v.Olang
	}
	rows, err := r.q.VNTitles(ctx, idsOf(page))
	if err != nil {
		return err
	}

	wantTitle, wantAlt, wantAll := sel.Has("title"), sel.Has("alttitle"), sel.Has("titles")
	var grouped map[int32][]map[string]any
	if wantAll {
		grouped = make(map[int32][]map[string]any, len(page))
	}
	for _, t := range rows {
		obj, ok := byID[t.ID]
		if !ok {
			continue
		}
		if t.Lang == olang[t.ID] {
			if wantTitle {
				obj["title"] = query.PreferLatin(t.Title, t.Latin)
			}
			if wantAlt {
				obj["alttitle"] = query.OriginalOf(t.Title, t.Latin)
			}
		}
		if wantAll {
			grouped[t.ID] = append(grouped[t.ID], map[string]any{
				"lang": t.Lang, "title": t.Title, "latin": t.Latin, "official": t.Official,
			})
		}
	}
	if !wantAll {
		return nil
	}
	for id, obj := range byID {
		obj["titles"] = query.OrEmpty(grouped[id])
	}
	return nil
}

func loadImage(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	nums := make([]int32, 0, len(page))
	cover := map[int32]int32{}
	for _, v := range page {
		if v.CImage != nil {
			cover[v.ID] = *v.CImage
			nums = append(nums, *v.CImage)
		}
	}
	for _, obj := range byID {
		obj["image"] = nil
	}
	if len(nums) == 0 {
		return nil
	}

	images, err := r.q.GetCovers(ctx, nums)
	if err != nil {
		return err
	}
	meta := map[int32]gen.GetCoversRow{}
	for _, i := range images {
		meta[i.Num] = i
	}

	for id, obj := range byID {
		num, ok := cover[id]
		if !ok {
			continue
		}
		// A cover the images table has no row for has no size to lay it out by
		// and no votes to judge it by: none, rather than one every reader of
		// the field has to guard against.
		m, known := meta[num]
		if !known || !query.ImageShown(ctx, m.CVotecount, m.CSexualAvg, m.CViolenceAvg) {
			continue
		}
		obj["image"] = map[string]any{
			"url":       vndb.ImageURL("cv", num),
			"dims":      []int16{m.Width, m.Height},
			"sexual":    query.ContentLevel(m.CSexualAvg, m.CVotecount),
			"violence":  query.ContentLevel(m.CViolenceAvg, m.CVotecount),
			"votecount": m.CVotecount,
		}
	}
	return nil
}

// The dump carries no ordering column for screenshots, so the image id is the
// only stable order available.
func loadScreenshots(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNScreenshotList(ctx, idsOf(page))
	if err != nil {
		return err
	}
	var rids []int32
	for _, s := range rows {
		if s.Rid != nil {
			rids = append(rids, *s.Rid)
		}
	}
	// A shot passed on its own votes keeps its place, but not a link to a
	// release that is not shown.
	gone, err := query.WithheldOf(ctx, vndb.TypeRelease, rids)
	if err != nil {
		return err
	}
	grouped := map[int32][]map[string]any{}
	for _, s := range rows {
		if !query.ImageShown(ctx, s.CVotecount, s.CSexualAvg, s.CViolenceAvg) {
			continue
		}
		shot := map[string]any{
			"url": vndb.ImageURL("sf", s.Scr),
			// st is not an image row: vndb serves a screenshot's thumbnail under a
			// different kind with the same id and aspect ratio, so dims still applies.
			"thumbnail": vndb.ImageURL("st", s.Scr),
			"dims":      []int16{s.Width, s.Height},
			"sexual":    query.ContentLevel(s.CSexualAvg, s.CVotecount),
			"violence":  query.ContentLevel(s.CViolenceAvg, s.CVotecount),
			"release":   nil,
		}
		if s.Rid != nil && !gone[*s.Rid] {
			shot["release"] = vndb.FormatID(vndb.TypeRelease, *s.Rid)
		}
		grouped[s.VnID] = append(grouped[s.VnID], shot)
	}
	for id, obj := range byID {
		obj["screenshots"] = query.OrEmpty(grouped[id])
	}
	return nil
}

// loadExtLinks renders each stored (site, value) pair through the recipe
// table. A site with no recipe is dropped rather than shown broken.
func loadExtLinks(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNExtLinks(ctx, idsOf(page))
	if err != nil {
		return err
	}
	grouped := map[int32][]vndb.ExtLink{}
	for _, l := range rows {
		if link, ok := vndb.BuildExtLink(l.Site, l.Value); ok {
			grouped[l.ID] = append(grouped[l.ID], link)
		}
	}
	for id, obj := range byID {
		obj["extlinks"] = query.OrEmpty(grouped[id])
	}
	return nil
}

// The sources below fetch only the pairings; the type at the other end renders
// itself, so every field it has is reachable from here.

func loadTags(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNTags(ctx, idsOf(page))
	if err != nil {
		return err
	}
	edges := make([]query.Edge, len(rows))
	for i, t := range rows {
		edges[i] = query.Edge{Parent: t.Vid, Child: t.Tag, Attrs: map[string]any{
			"rating": t.Rating, "spoiler": t.Spoiler, "lie": t.Lie,
		}}
	}
	return query.Relate(ctx, r.cat, vndb.TypeVN, "tags", edges, sel, byID)
}

func loadRelations(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNRelations(ctx, idsOf(page))
	if err != nil {
		return err
	}
	edges := make([]query.Edge, len(rows))
	for i, rel := range rows {
		edges[i] = query.Edge{Parent: rel.ID, Child: rel.Vid, Attrs: map[string]any{
			"relation": rel.Relation, "official": rel.Official,
		}}
	}
	return query.Relate(ctx, r.cat, vndb.TypeVN, "relations", edges, sel, byID)
}

func loadSimilar(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNSimilar(ctx, idsOf(page))
	if err != nil {
		return err
	}
	edges := make([]query.Edge, len(rows))
	for i, s := range rows {
		edges[i] = query.Edge{Parent: s.ID, Child: s.Vid, Attrs: map[string]any{"score": s.Score}}
	}
	return query.Relate(ctx, r.cat, vndb.TypeVN, "similar", edges, sel, byID)
}

// c_developers is a cached array on the row, already narrowed to vn_allages by
// asShown() when masked. Reading producer names once by PK keeps the name
// ordering without re-running correlated vn_allages subqueries.
func loadDevelopers(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	var pids []int32
	seen := map[int32]bool{}
	for _, v := range page {
		for _, pid := range v.CDevelopers {
			if !seen[pid] {
				seen[pid] = true
				pids = append(pids, pid)
			}
		}
	}
	if len(pids) == 0 {
		return query.Relate(ctx, r.cat, vndb.TypeVN, "developers", nil, sel, byID)
	}
	names := make(map[int32]string, len(pids))
	rows, err := r.store.Pool().Query(ctx, `SELECT id, name FROM producers WHERE id = ANY($1::int[])`, pids)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int32
		var name string
		if err := rows.Scan(&id, &name); err != nil {
			return err
		}
		names[id] = name
	}
	if err := rows.Err(); err != nil {
		return err
	}

	var edges []query.Edge
	for _, v := range page {
		if len(v.CDevelopers) == 0 {
			continue
		}
		ids := make([]int32, 0, len(v.CDevelopers))
		for _, pid := range v.CDevelopers {
			if _, ok := names[pid]; ok {
				ids = append(ids, pid)
			}
		}
		sort.Slice(ids, func(i, j int) bool {
			if names[ids[i]] != names[ids[j]] {
				return names[ids[i]] < names[ids[j]]
			}
			return ids[i] < ids[j]
		})
		for _, pid := range ids {
			edges = append(edges, query.Edge{Parent: v.ID, Child: pid})
		}
	}
	return query.Relate(ctx, r.cat, vndb.TypeVN, "developers", edges, sel, byID)
}

// loadEditions reads the named versions of a work. They are worth returning on
// their own only because the staff credits point at them: a credit carries an
// eid and nothing else could say which version that is.
func loadEditions(ctx context.Context, r *Resolver, page []gen.Vn,
	_ query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNEditionList(ctx, idsOf(page))
	if err != nil {
		return err
	}
	grouped := map[int32][]map[string]any{}
	for _, e := range rows {
		grouped[e.VnID] = append(grouped[e.VnID], map[string]any{
			"eid": e.Eid, "name": e.Name, "lang": e.Lang, "official": e.Official,
		})
	}
	for id, obj := range byID {
		obj["editions"] = query.OrEmpty(grouped[id])
	}
	return nil
}

// loadAnime reads what a work was adapted into. Titles are folded by hand:
// here the romanisation is always present and the original may be NULL, the
// reverse of what PreferLatin/OriginalOf expect.
func loadAnime(ctx context.Context, r *Resolver, page []gen.Vn,
	_ query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNAnimeList(ctx, idsOf(page))
	if err != nil {
		return err
	}
	grouped := map[int32][]map[string]any{}
	for _, a := range rows {
		title := ""
		if a.TitleRomaji != nil {
			title = *a.TitleRomaji
		}
		grouped[a.VnID] = append(grouped[a.VnID], map[string]any{
			"id":       a.ID,
			"type":     query.BlankToNil(a.Type),
			"year":     a.Year,
			"title":    title,
			"original": query.BlankToNil(a.TitleKanji),
		})
	}
	for id, obj := range byID {
		obj["anime"] = query.OrEmpty(grouped[id])
	}
	return nil
}

func loadStaff(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNStaffList(ctx, idsOf(page))
	if err != nil {
		return err
	}
	edges := make([]query.Edge, len(rows))
	for i, s := range rows {
		attrs := map[string]any{
			"role": s.Role, "note": query.EmptyToNil(s.Note), "eid": nil,
			"name": query.PreferLatin(s.Name, s.Latin), "original": query.OriginalOf(s.Name, s.Latin),
		}
		if s.Eid != nil {
			attrs["eid"] = *s.Eid
		}
		edges[i] = query.Edge{Parent: s.VnID, Child: s.StaffID, Attrs: attrs}
	}
	return query.Relate(ctx, r.cat, vndb.TypeVN, "staff", edges, sel, byID)
}

func loadReleases(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	rows, err := r.q.VNReleaseList(ctx, idsOf(page))
	if err != nil {
		return err
	}
	edges := make([]query.Edge, len(rows))
	for i, rel := range rows {
		edges[i] = query.Edge{Parent: rel.VnID, Child: rel.ID,
			Attrs: map[string]any{"rtype": rel.Rtype}}
	}
	return query.Relate(ctx, r.cat, vndb.TypeVN, "releases", edges, sel, byID)
}

func loadCharacters(ctx context.Context, r *Resolver, page []gen.Vn,
	sel query.Selection, byID map[int32]map[string]any) error {

	var rows []gen.VNCharacterListRow
	var err error
	if query.MaskOf(ctx) != nil {
		var masked []gen.VNCharacterListAllAgesRow
		masked, err = r.q.VNCharacterListAllAges(ctx, idsOf(page))
		for _, m := range masked {
			rows = append(rows, gen.VNCharacterListRow(m))
		}
	} else {
		rows, err = r.q.VNCharacterList(ctx, idsOf(page))
	}
	if err != nil {
		return err
	}
	edges := make([]query.Edge, len(rows))
	for i, c := range rows {
		edges[i] = query.Edge{Parent: c.VnID, Child: c.ID,
			Attrs: map[string]any{"role": c.Role, "spoiler": c.Spoil}}
	}
	return query.Relate(ctx, r.cat, vndb.TypeVN, "characters", edges, sel, byID)
}

func idsOf(page []gen.Vn) []int32 {
	ids := make([]int32, len(page))
	for i, v := range page {
		ids[i] = v.ID
	}
	return ids
}
