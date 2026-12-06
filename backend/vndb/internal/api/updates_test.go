package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/kobayashi/neovndb/internal/api/updates"
	"github.com/kobayashi/neovndb/internal/config"
	"github.com/kobayashi/neovndb/internal/db"
)

// TestUpdates exercises every (source, target) pair, timeline view, upcoming
// date precision, partial-date ordering, release filters, exclude, reasons and
// all-ages masking against a real temporary vndb schema.
func TestUpdates(t *testing.T) {
	url := os.Getenv("NEOVNDB_TEST_DB_URL")
	if url == "" {
		t.Skip("set NEOVNDB_TEST_DB_URL to a database whose name ends in _test")
	}
	pc, err := pgx.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(pc.Database, "_test") {
		t.Fatalf("NEOVNDB_TEST_DB_URL names %q; it must end in _test", pc.Database)
	}

	ctx := context.Background()
	cfg := &config.Config{
		DatabaseURL: url, MaxConns: 4, MinConns: 0, ConnLifetime: time.Hour,
		ConnectTimeout: 10 * time.Second, TransLang: "ja",
		PageSize: 24, MaxPageSize: 100, MaxIDs: 100, MaxFieldDepth: 4,
		MaxFilterNodes: 64, MaxRelationDepth: 8, MaxSearchTerms: 8,
		CacheBackend: "memory", CacheEntries: 100, CacheTTL: time.Hour, RequestTimeout: 30 * time.Second,
		GraphDepth: 3, MaxGraphDepth: 8, MaxGraphNodes: 300,
	}
	store, err := db.Open(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(store.Close)
	pool := store.Pool()

	var taken bool
	if err := pool.QueryRow(ctx, `SELECT to_regnamespace('vndb') IS NOT NULL`).Scan(&taken); err != nil {
		t.Fatal(err)
	}
	if taken {
		t.Fatal("the test database already has a vndb schema")
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DROP SCHEMA IF EXISTS vndb, vndb_next, vndb_prev, trans CASCADE`)
	})

	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatalf("%v\n%.300s", err, sql)
		}
	}
	if err := store.CreateNext(ctx, "20990102", "test"); err != nil {
		t.Fatal(err)
	}
	exec(`DO $$ DECLARE c record; BEGIN
	        FOR c IN SELECT table_name, column_name FROM information_schema.columns
	                  WHERE table_schema = 'vndb_next' AND is_nullable = 'NO' LOOP
	          BEGIN
	            EXECUTE format('ALTER TABLE vndb_next.%I ALTER COLUMN %I DROP NOT NULL', c.table_name, c.column_name);
	          EXCEPTION WHEN others THEN NULL;
	          END;
	        END LOOP;
	      END $$`)

	// Today in this fixture is 2026-12-03. Wrap in a transaction with SET LOCAL
	// so pooled connections keep their default search_path (vndb, public).
	exec(`BEGIN;
	  SET LOCAL search_path TO vndb_next, public;
	  INSERT INTO vn (id, olang, c_votecount, c_lengthnum, length, devstatus, alias, description) VALUES
	    (10, 'ja', 0, 0, 0, 0, '', ''), -- recent 2026-11-28 (exact)
	    (11, 'ja', 0, 0, 0, 0, '', ''), -- recent 2026-11    (month-only, must sort AFTER 2026-11-28)
	    (12, 'ja', 0, 0, 0, 1, '', ''), -- upcoming 2026-12-18 (exact)
	    (13, 'ja', 0, 0, 0, 1, '', ''), -- upcoming 2027-03    (month-only)
	    (14, 'ja', 0, 0, 0, 1, '', ''), -- upcoming 2027       (year-only)
	    (15, 'ja', 0, 0, 0, 1, '', ''), -- upcoming TBA        (99999999)
	    (16, 'ja', 0, 0, 0, 1, '', ''), -- adult-only upcoming 2026-12-20 (withheld for guests)
	    (17, 'ja', 0, 0, 0, 0, '', ''); -- sequel of v10, upcoming 2027-01-29
	  INSERT INTO vn_titles (id, lang, official, title, latin) VALUES
	    (10, 'ja', true, '過去作A', 'Past A'),
	    (11, 'ja', true, '過去作B', 'Past B'),
	    (12, 'ja', true, '新作A', 'Next A'),
	    (13, 'ja', true, '新作B', 'Next B'),
	    (14, 'ja', true, '新作C', 'Next C'),
	    (15, 'ja', true, '未定作', 'TBA D'),
	    (16, 'ja', true, '成人作', 'Adult E'),
	    (17, 'ja', true, '続編作', 'Sequel F');
	  INSERT INTO releases (id, minage, has_ero, released, gtin, olang, voiced, reso_x, reso_y,
	                        ani_story, ani_ero, patch, freeware, official, catalog, notes) VALUES
	    (100, 0,  false, 20261128, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (101, 0,  false, 20261199, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (102, 0,  false, 20261218, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (103, 0,  false, 20270399, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (104, 0,  false, 20279999, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (105, 0,  false, 99999999, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (106, 18, true,  20261220, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (107, 0,  false, 20270129, 0, 'ja', 0, 0, 0, 0, 0, false, false, true,  '', ''),
	    (108, 0,  false, 20261225, 0, 'en', 0, 0, 0, 0, 0, true,  true,  false, '', ''); -- unofficial MTL patch for v10
	  INSERT INTO releases_vn (id, vid, rtype) VALUES
	    (100, 10, 'complete'), (101, 11, 'complete'), (102, 12, 'complete'),
	    (103, 13, 'complete'), (104, 14, 'complete'), (105, 15, 'complete'),
	    (106, 16, 'complete'), (107, 17, 'complete'), (108, 10, 'complete');
	  INSERT INTO releases_titles (id, lang, mtl, title) VALUES
	    (100, 'ja', false, 'r100'), (101, 'ja', false, 'r101'), (102, 'ja', false, 'r102'),
	    (103, 'ja', false, 'r103'), (104, 'ja', false, 'r104'), (105, 'ja', false, 'r105'),
	    (106, 'ja', false, 'r106'), (107, 'ja', false, 'r107'),
	    (108, 'zh-Hans', true, 'r108-mtl');
	  INSERT INTO producers (id, name, latin, type, lang, alias, description) VALUES
	    (1, '鍵', 'Key', 'co', 'ja', '', ''),
	    (2, '白舟', 'Shiravune', 'co', 'en', '', '');
	  INSERT INTO releases_producers (id, pid, developer, publisher) VALUES
	    (100, 1, true,  true),  (101, 1, true,  false), (102, 1, true,  false),
	    (103, 1, true,  false), (104, 1, true,  false), (105, 1, true,  false),
	    (106, 1, true,  false), (102, 2, false, true);
	  INSERT INTO staff (id, gender, lang, main, description) VALUES
	    (1, 'm', 'ja', 10, ''), (2, 'f', 'ja', 20, '');
	  INSERT INTO staff_alias (id, aid, name, latin) VALUES
	    (1, 10, '麻枝准', 'Maeda Jun'),
	    (2, 20, '花澤香菜', 'Hanazawa Kana');
	  INSERT INTO vn_staff (id, aid, role, note) VALUES (12, 10, 'scenario', '');
	  INSERT INTO chars (id, bloodt, cup_size, sex, main_spoil, s_bust, s_waist, s_hip, birthday, height, description, c_lang) VALUES
	    (50, 'unknown', '', 'f', 0, 0, 0, 0, 0, 0, '', 'ja'),
	    (51, 'unknown', '', 'f', 0, 0, 0, 0, 0, 0, '', 'ja'),
	    (52, 'unknown', '', 'f', 0, 0, 0, 0, 0, 0, '', 'ja'); -- only in adult v16
	  INSERT INTO chars_names (id, lang, name, latin) VALUES
	    (50, 'ja', 'キャラA', 'Chara A'),
	    (51, 'ja', 'キャラB', 'Chara B'),
	    (52, 'ja', '成人キャラ', 'Adult C');
	  INSERT INTO chars_vns (id, vid, role, spoil) VALUES
	    (50, 10, 'main', 0), (51, 12, 'primary', 0), (52, 16, 'main', 0);
	  INSERT INTO vn_seiyuu (id, cid, aid, note) VALUES
	    (10, 50, 20, ''), (12, 51, 20, ''), (16, 52, 20, '');
	  INSERT INTO tags (id, cat, name, defaultspoil, searchable, applicable, alias, description, c_items) VALUES
	    (1, 'cont', 'School', 0, true, true, '', '', 0),
	    (2, 'ero',  'Sex',    0, true, true, '', '', 0);
	  INSERT INTO tags_vn (date, tag, vid, vote, spoiler, ignore, lie, notes, counts) VALUES
	    ('2026-11-01', 1, 12, 3, 0, false, false, '', true),
	    ('2026-11-01', 1, 13, 3, 2, false, false, '', true), -- major spoiler tag on v13
	    ('2026-11-01', 2, 16, 3, 0, false, false, '', true);
	  INSERT INTO traits (id, gorder, defaultspoil, sexual, searchable, applicable, name, alias, description, c_items) VALUES
	    (1, 0, 0, false, true, true, 'Silver Hair', '', '', 0),
	    (2, 0, 0, true,  true, true, 'Sexual Trait', '', '', 0);
	  INSERT INTO chars_traits (id, tid, spoil, lie) VALUES
	    (50, 1, 0, false), (51, 1, 1, false), (52, 2, 0, false);
	  INSERT INTO vn_relations (id, vid, relation, official) VALUES
	    (10, 17, 'seq', true), (17, 10, 'preq', true);
	  INSERT INTO entry_meta (entity_type, id, created, lastmod, revision, num_edits, num_users) VALUES
	    ('v', 10, '2026-10-01', '2026-10-01', 1, 1, 1),
	    ('v', 11, '2026-10-15', '2026-10-15', 1, 1, 1),
	    ('v', 12, '2026-11-20', '2026-11-20', 1, 1, 1),
	    ('v', 13, '2026-11-25', '2026-11-25', 1, 1, 1),
	    ('v', 14, '2026-11-28', '2026-11-28', 1, 1, 1),
	    ('v', 15, '2026-12-02', '2026-12-02', 1, 1, 1),
	    ('v', 16, '2026-12-03', '2026-12-03', 1, 1, 1),
	    ('v', 17, '2026-12-01', '2026-12-01', 1, 1, 1),
	    ('r', 100, '2026-10-01', '2026-10-01', 1, 1, 1),
	    ('r', 102, '2026-11-20', '2026-11-20', 1, 1, 1),
	    ('r', 108, '2026-12-02', '2026-12-02', 1, 1, 1),
	    ('c', 50, '2026-10-01', '2026-10-01', 1, 1, 1),
	    ('c', 51, '2026-12-02', '2026-12-02', 1, 1, 1),
	    ('c', 52, '2026-12-03', '2026-12-03', 1, 1, 1);
	  COMMIT;`)

	if err := store.Index(ctx, db.SchemaNext); err != nil {
		t.Fatal(err)
	}
	if err := store.Derive(ctx, db.SchemaNext, nil); err != nil {
		t.Fatal(err)
	}
	if err := store.FinishNext(ctx, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	if err := store.Promote(ctx); err != nil {
		t.Fatal(err)
	}

	srvCtx, cancel := context.WithCancel(ctx)
	t.Cleanup(cancel)
	srv, err := NewServer(srvCtx, store, slog.New(slog.NewTextHandler(io.Discard, nil)), cfg, func() bool { return false })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srv.Close() })
	handler := srv.Routes(nil)

	ask := func(member bool, in updates.Input) updates.Response {
		t.Helper()
		body, _ := json.Marshal(in)
		req := httptest.NewRequest(http.MethodPost, "/updates", bytes.NewReader(body))
		if member {
			req.Header.Set(viewerHeader, "member")
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("POST /updates status=%d body=%s", w.Code, w.Body.String())
		}
		var out updates.Response
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode: %v", err)
		}
		return out
	}
	idsOf := func(r updates.Response) []string {
		out := make([]string, len(r.Results))
		for i, item := range r.Results {
			out[i] = item.ID
		}
		return out
	}
	eq := func(got, want []string, label string) {
		t.Helper()
		if strings.Join(got, ",") != strings.Join(want, ",") {
			t.Errorf("%s: got %v, want %v", label, got, want)
		}
	}

	// 1. Producer -> VN upcoming date precisions (member vs guest masking).
	eq(idsOf(ask(true, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "upcoming", Dates: "known", Today: "2026-12-03"})),
		[]string{"v12", "v16", "v13", "v14"}, "p->v upcoming known (member)")
	eq(idsOf(ask(false, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "upcoming", Dates: "known", Today: "2026-12-03"})),
		[]string{"v12", "v13", "v14"}, "p->v upcoming known (guest masks v16)")
	eq(idsOf(ask(false, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "upcoming", Dates: "month", Today: "2026-12-03"})),
		[]string{"v12", "v13"}, "p->v upcoming month excludes year-only v14")
	eq(idsOf(ask(false, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "upcoming", Dates: "all", Today: "2026-12-03"})),
		[]string{"v12", "v13", "v14", "v15"}, "p->v upcoming all includes TBA v15 at end")

	// 2. Producer -> VN recent partial-date ordering: exact 2026-11-28 BEFORE month-only 2026-11,
	// and year-only 2027 (v14) placed at the END of 2027 (after 2027-02 and 2027-01, before 2026-12).
	recent := ask(true, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "recent", Today: "2026-12-03"})
	eq(idsOf(recent), []string{"v10", "v11"}, "p->v recent exact before month-only")
	if len(recent.Results[0].Because) != 1 || recent.Results[0].Because[0].Name != "Key" {
		t.Errorf("unexpected reason: %+v", recent.Results[0].Because)
	}
	recentYearOnly := ask(true, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "recent", Today: "2028-01-01"})
	eq(idsOf(recentYearOnly), []string{"v13", "v14", "v16", "v12", "v10", "v11"}, "p->v recent year-only after dated months of same year")

	// 3. Producer -> VN newly added puts TBA v15 at top (guest) / v16 at top (member).
	added := ask(false, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "added", Today: "2026-12-03"})
	eq(idsOf(added), []string{"v15", "v14", "v13", "v12", "v11", "v10"}, "p->v added order")
	if added.Results[0].Created != "2026-12-02" {
		t.Errorf("created=%q, want 2026-12-02", added.Results[0].Created)
	}

	// 4. Producer role publisher & exclude.
	eq(idsOf(ask(true, updates.Input{Source: "p", Target: "v", IDs: []string{"p2"}, Role: "publisher", View: "upcoming", Today: "2026-12-03"})),
		[]string{"v12"}, "p->v publisher")
	eq(idsOf(ask(true, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, Exclude: []string{"v12", "v16"}, View: "upcoming", Today: "2026-12-03"})),
		[]string{"v13", "v14"}, "p->v exclude")

	// 5. Staff -> VN (staff vs seiyuu vs all), Release, Character (added & recent_vn).
	eq(idsOf(ask(true, updates.Input{Source: "s", Target: "v", IDs: []string{"s1", "s2"}, Role: "all", View: "upcoming", Today: "2026-12-03"})),
		[]string{"v12", "v16"}, "s->v all")
	eq(idsOf(ask(true, updates.Input{Source: "s", Target: "v", IDs: []string{"s1", "s2"}, Role: "staff", View: "upcoming", Today: "2026-12-03"})),
		[]string{"v12"}, "s->v staff only")
	eq(idsOf(ask(false, updates.Input{Source: "s", Target: "c", IDs: []string{"s2"}, View: "added", Today: "2026-12-03"})),
		[]string{"c51", "c50"}, "s->c added masks c52")
	eq(idsOf(ask(false, updates.Input{Source: "s", Target: "c", IDs: []string{"s2"}, View: "recent_vn", Today: "2026-12-03"})),
		[]string{"c50"}, "s->c recent_vn only already released VN")

	// 6. VN -> Release with official / no_mtl filters, and VN -> Related VNs.
	eq(idsOf(ask(true, updates.Input{Source: "v", Target: "r", IDs: []string{"v10"}, View: "upcoming", Today: "2026-12-03"})),
		[]string{"r108"}, "v->r upcoming includes unofficial patch")
	eq(idsOf(ask(true, updates.Input{Source: "v", Target: "r", IDs: []string{"v10"}, View: "upcoming", Official: true, Today: "2026-12-03"})),
		[]string{}, "v->r official excludes r108")
	eq(idsOf(ask(true, updates.Input{Source: "v", Target: "r", IDs: []string{"v10"}, View: "upcoming", NoMTL: true, Today: "2026-12-03"})),
		[]string{}, "v->r no_mtl excludes r108")
	rel := ask(true, updates.Input{Source: "v", Target: "v", IDs: []string{"v10"}, View: "upcoming", Today: "2026-12-03"})
	eq(idsOf(rel), []string{"v17"}, "v->v related sequel")
	if len(rel.Results[0].Because) != 1 || rel.Results[0].Because[0].Detail != "seq" {
		t.Errorf("v->v reason=%+v, want detail=seq", rel.Results[0].Because)
	}

	// 7. Tag -> VN spoiler cap & withheld tag masking.
	eq(idsOf(ask(true, updates.Input{Source: "g", Target: "v", IDs: []string{"g1"}, Spoiler: 0, View: "upcoming", Today: "2026-12-03"})),
		[]string{"v12"}, "g->v spoiler=0 hides v13")
	eq(idsOf(ask(true, updates.Input{Source: "g", Target: "v", IDs: []string{"g1"}, Spoiler: 2, View: "upcoming", Today: "2026-12-03"})),
		[]string{"v12", "v13"}, "g->v spoiler=2 includes v13")
	eq(idsOf(ask(false, updates.Input{Source: "g", Target: "v", IDs: []string{"g2"}, View: "upcoming", Today: "2026-12-03"})),
		[]string{}, "g->v guest withheld ero tag yields empty")

	// 8. Trait -> Character spoiler cap & withheld trait masking.
	eq(idsOf(ask(true, updates.Input{Source: "i", Target: "c", IDs: []string{"i1"}, Spoiler: 0, View: "added", Today: "2026-12-03"})),
		[]string{"c50"}, "i->c spoiler=0 hides c51")
	eq(idsOf(ask(true, updates.Input{Source: "i", Target: "c", IDs: []string{"i1"}, Spoiler: 1, View: "added", Today: "2026-12-03"})),
		[]string{"c51", "c50"}, "i->c spoiler=1 includes c51")
	eq(idsOf(ask(false, updates.Input{Source: "i", Target: "c", IDs: []string{"i2"}, View: "added", Today: "2026-12-03"})),
		[]string{}, "i->c guest withheld sexual trait yields empty")

	// 9. Producer/Staff/Tag -> Release, language filter, and pagination count past the end.
	eq(idsOf(ask(true, updates.Input{Source: "p", Target: "r", IDs: []string{"p1"}, View: "upcoming", Dates: "month", Today: "2026-12-03"})),
		[]string{"r102", "r106", "r103"}, "p->r upcoming month")
	eq(idsOf(ask(false, updates.Input{Source: "s", Target: "r", IDs: []string{"s1"}, View: "upcoming", Dates: "month", Today: "2026-12-03"})),
		[]string{"r102"}, "s->r upcoming")
	eq(idsOf(ask(false, updates.Input{Source: "g", Target: "r", IDs: []string{"g1"}, Lang: "ja", View: "upcoming", Dates: "month", Today: "2026-12-03"})),
		[]string{"r102"}, "g->r lang=ja")
	eq(idsOf(ask(false, updates.Input{Source: "g", Target: "r", IDs: []string{"g1"}, Lang: "en", View: "upcoming", Dates: "month", Today: "2026-12-03"})),
		[]string{}, "g->r lang=en matches none")

	p1 := ask(false, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "added", Limit: 2, Page: 1, Today: "2026-12-03"})
	p2 := ask(false, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "added", Limit: 2, Page: 2, Today: "2026-12-03"})
	past := ask(false, updates.Input{Source: "p", Target: "v", IDs: []string{"p1"}, View: "added", Limit: 2, Page: 10, Today: "2026-12-03"})
	if p1.Count != 6 || !p1.More || len(p1.Results) != 2 {
		t.Errorf("page 1: %+v", p1)
	}
	if p2.Count != 6 || !p2.More || p2.Results[0].ID != "v13" {
		t.Errorf("page 2: %+v", p2)
	}
	if past.Count != 6 || past.More || len(past.Results) != 0 {
		t.Errorf("past-last-page should keep exact count=6: %+v", past)
	}

	// 10. Direct offset positioning and year-bucket index (upcoming with TBA, recent, added).
	zeroOff := 0
	upBuckets := ask(true, updates.Input{
		Source:         "p",
		Target:         "v",
		IDs:            []string{"p1"},
		View:           "upcoming",
		Dates:          "all",
		Today:          "2026-12-03",
		Offset:         &zeroOff,
		Limit:          2,
		IncludeBuckets: true,
	})
	if len(upBuckets.Buckets) != 3 ||
		upBuckets.Buckets[0] != (updates.Bucket{Key: "2026", Label: "2026", Offset: 0, Count: 2}) ||
		upBuckets.Buckets[1] != (updates.Bucket{Key: "2027", Label: "2027", Offset: 2, Count: 2}) ||
		upBuckets.Buckets[2] != (updates.Bucket{Key: "tba", Label: "TBA", Offset: 4, Count: 1}) {
		t.Errorf("upcoming buckets=%+v", upBuckets.Buckets)
	}
	// Jump directly to the TBA bucket's offset without fetching intermediate slices.
	tbaOff := upBuckets.Buckets[2].Offset
	jumped := ask(true, updates.Input{
		Source: "p",
		Target: "v",
		IDs:    []string{"p1"},
		View:   "upcoming",
		Dates:  "all",
		Today:  "2026-12-03",
		Offset: &tbaOff,
		Limit:  2,
	})
	eq(idsOf(jumped), []string{"v15"}, "offset jump to TBA bucket")
	if len(jumped.Buckets) != 0 {
		t.Errorf("non-bucket request should omit buckets, got %+v", jumped.Buckets)
	}

	// Recent view orders year buckets descending (2027 then 2026).
	recentBuckets := ask(true, updates.Input{
		Source:         "p",
		Target:         "v",
		IDs:            []string{"p1"},
		View:           "recent",
		Today:          "2028-01-01",
		Offset:         &zeroOff,
		Limit:          2,
		IncludeBuckets: true,
	})
	if len(recentBuckets.Buckets) != 2 ||
		recentBuckets.Buckets[0] != (updates.Bucket{Key: "2027", Label: "2027", Offset: 0, Count: 2}) ||
		recentBuckets.Buckets[1] != (updates.Bucket{Key: "2026", Label: "2026", Offset: 2, Count: 4}) {
		t.Errorf("recent buckets=%+v", recentBuckets.Buckets)
	}

	addedBuckets := ask(false, updates.Input{
		Source:         "p",
		Target:         "v",
		IDs:            []string{"p1"},
		View:           "added",
		Today:          "2026-12-03",
		Offset:         &zeroOff,
		Limit:          2,
		IncludeBuckets: true,
	})
	if len(addedBuckets.Buckets) != 1 || addedBuckets.Buckets[0] != (updates.Bucket{Key: "2026", Label: "2026", Offset: 0, Count: 6}) {
		t.Errorf("added buckets=%+v", addedBuckets.Buckets)
	}

	// 11. Trailing garbage after JSON body is rejected with 400.
	badReq := httptest.NewRequest(http.MethodPost, "/updates", strings.NewReader(`{"source":"p","target":"v","ids":["p1"]} trailing`))
	badW := httptest.NewRecorder()
	handler.ServeHTTP(badW, badReq)
	if badW.Code != http.StatusBadRequest {
		t.Errorf("trailing JSON status=%d, want 400", badW.Code)
	}
}
