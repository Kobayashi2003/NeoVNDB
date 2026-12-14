package api

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	neturl "net/url"
	"os"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/kobayashi/neovndb/internal/config"
	"github.com/kobayashi/neovndb/internal/db"
)

func ptr(s string) *string { return &s }

// All-ages mode from end to end: a generation built the way an import builds
// one (the real DDL, every derive step, a promote) from a few rows, then the
// read API over HTTP as a guest, as a member, and with the site set to all
// ages. It needs a database of its own -- NEOVNDB_TEST_DB_URL, named *_test --
// and leaves it as it found it: it refuses one that already has a vndb schema,
// and drops what it made.
func TestAllAges(t *testing.T) {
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
		PageSize: 24, MaxIDs: 100, MaxFieldDepth: 4, MaxFilterNodes: 64, MaxRelationDepth: 8, MaxSearchTerms: 8,
		// Cached, as deployed: a rebuilt list must not be answered from the old.
		CacheBackend: "memory", CacheEntries: 100, CacheTTL: time.Hour, RequestTimeout: 30 * time.Second,
		GraphDepth: 3, MaxGraphDepth: 8, MaxGraphNodes: 300,
	}
	store, err := db.Open(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	// Closed after the cleanup below has dropped what this made: cleanups
	// run last first, and a defer here would close the pool before either.
	t.Cleanup(store.Close)
	pool := store.Pool()
	exec := func(sql string) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatalf("%v\n%.300s", err, sql)
		}
	}
	var taken bool
	if err := pool.QueryRow(ctx, `SELECT to_regnamespace('vndb') IS NOT NULL`).Scan(&taken); err != nil {
		t.Fatal(err)
	}
	if taken {
		t.Fatal("the test database already has a vndb schema; this test builds its own and will not touch it")
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DROP SCHEMA IF EXISTS vndb, vndb_next, vndb_prev, trans CASCADE`)
	})

	if err := store.CreateNext(ctx, "20990101", "test"); err != nil {
		t.Fatal(err)
	}
	// The derive steps read a handful of columns; the rows set only those.
	exec(`DO $$ DECLARE c record; BEGIN
	        FOR c IN SELECT table_name, column_name FROM information_schema.columns
	                  WHERE table_schema = 'vndb_next' AND is_nullable = 'NO' LOOP
	          BEGIN
	            EXECUTE format('ALTER TABLE vndb_next.%I ALTER COLUMN %I DROP NOT NULL', c.table_name, c.column_name);
	          EXCEPTION WHEN others THEN NULL; -- a key column keeps it
	          END;
	        END LOOP;
	      END $$`)
	exec(`SET search_path TO vndb_next, public;
	  INSERT INTO vn (id, c_image, olang, c_votecount, c_lengthnum, length, devstatus, alias, description)
	  SELECT id, img, 'ja', 0, 0, 0, 0, '', '' FROM (VALUES (100, 1), (101, 2), (102, 3)) v(id, img);
	  INSERT INTO images (kind, num, width, height, c_votecount, c_sexual_avg, c_violence_avg) VALUES
	    ('cv', 1, 256, 360, 5, 0, 0),   -- v100's, but v100 goes
	    ('cv', 2, 256, 360, 5, 0, 0),   -- safe and tame
	    ('cv', 3, 256, 360, 5, 150, 0); -- explicit
	  INSERT INTO releases (id, minage, has_ero, released, gtin, olang, voiced, reso_x, reso_y,
	                        ani_story, ani_ero, patch, freeware, official, catalog, notes)
	  SELECT id, minage, ero, 20200101, 0, 'ja', 0, 0, 0, 0, 0, false, false, true, '', ''
	    FROM (VALUES
	      (200, 18, true),   -- v100's only release
	      (201, 18, false),  -- v101's adult original...
	      (202, 0, false),   -- ...and its all-ages version
	      (203, 12, false)   -- v102, for all ages
	    ) r(id, minage, ero);
	  INSERT INTO releases_vn (id, vid, rtype) VALUES
	    (200, 100, 'complete'), (201, 101, 'complete'), (202, 101, 'complete'), (203, 102, 'complete');
	  -- v101's adult original came first, on another platform, in another
	  -- language, by another developer: none of it is the all-ages version's.
	  UPDATE releases SET released = 20190101 WHERE id = 201;
	  INSERT INTO producers (id, name, type, lang, alias, description) VALUES
	    (1, 'Adult Dev', 'co', 'ja', '', ''), (2, 'Clean Dev', 'co', 'ja', '', '');
	  INSERT INTO releases_producers (id, pid, developer, publisher) VALUES (201, 1, true, true), (202, 2, true, true);
	  INSERT INTO releases_platforms (id, platform) VALUES (201, 'win'), (202, 'swi');
	  INSERT INTO releases_titles (id, lang, mtl, title) VALUES (201, 'ja', false, 'x'), (202, 'en', false, 'x');
	  -- A tag about sex, withheld, and one that is not.
	  INSERT INTO tags (id, cat, name, defaultspoil, searchable, applicable, alias, description, c_items)
	  VALUES (1, 'ero', 'Sex', 0, true, true, '', '', 0), (2, 'cont', 'School', 0, true, true, '', '', 0);
	  -- A tame screenshot of v101's adult release, and c301's voice in both
	  -- v100 (withheld) and v101.
	  INSERT INTO images (kind, num, width, height, c_votecount, c_sexual_avg, c_violence_avg) VALUES
	    ('sf', 9, 1280, 720, 5, 0, 0);
	  INSERT INTO vn_screenshots (id, scr, rid) VALUES (101, 9, 201);
	  INSERT INTO staff (id, main, lang, gender, description) VALUES (1, 1, 'ja', 'f', '');
	  INSERT INTO staff_alias (aid, id, name) VALUES (1, 1, 'Voice');
	  INSERT INTO vn_seiyuu (id, aid, cid, note) VALUES (100, 1, 301, ''), (101, 1, 301, '');
	  INSERT INTO chars (id, bloodt, cup_size, sex, main_spoil, s_bust, s_waist, s_hip, birthday, height, description)
	  SELECT id, 'unknown', '', '', 0, 0, 0, 0, 0, 0, '' FROM (VALUES (300), (301), (302)) c(id);
	  -- c302 is in v101 throughout as a side character, and the lead of its
	  -- adult release; an instance of c300, which only withheld v100 has.
	  UPDATE chars SET main = 300, main_spoil = 1 WHERE id = 302;
	  INSERT INTO chars_vns (id, vid, rid, role, spoil) VALUES
	    (300, 100, NULL, 'main', 0), (301, 101, NULL, 'main', 0),
	    (302, 101, NULL, 'side', 0), (302, 101, 201, 'main', 0);
	  SET search_path TO DEFAULT`)
	// The derive step analyses the generation it built and nothing else in
	// the database.
	exec(`CREATE SCHEMA analyze_test; CREATE TABLE analyze_test.t (n int)`)
	t.Cleanup(func() { _, _ = pool.Exec(ctx, `DROP SCHEMA IF EXISTS analyze_test CASCADE`) })
	if err := store.Derive(ctx, db.SchemaNext, nil); err != nil {
		t.Fatal(err)
	}
	var elsewhere, here bool
	if err := pool.QueryRow(ctx, `SELECT
	      (SELECT last_analyze IS NOT NULL FROM pg_stat_user_tables WHERE schemaname = 'analyze_test' AND relname = 't'),
	      (SELECT last_analyze IS NOT NULL FROM pg_stat_user_tables WHERE schemaname = 'vndb_next' AND relname = 'vn')`).
		Scan(&elsewhere, &here); err != nil {
		t.Fatal(err)
	}
	if elsewhere || !here {
		t.Errorf("analysed: another schema's table %v, the generation's vn %v", elsewhere, here)
	}
	if err := store.FinishNext(ctx, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	if err := store.Promote(ctx); err != nil {
		t.Fatal(err)
	}
	// Votes are not among the fixtures, so v101's tags go straight in, and
	// likewise how alike the works are.
	exec(`INSERT INTO vndb.tags_vn_inherit (tag, vid, rating, spoiler, lie) VALUES
	        (1, 101, 2, 0, false), (2, 101, 2, 0, false);
	      INSERT INTO vndb.vn_similar (id, vid, score) VALUES (101, 102, 0.5), (100, 102, 0.4)
	        ON CONFLICT (id, vid) DO UPDATE SET score = EXCLUDED.score`)

	// As the live generation was when all-ages mode came in (see below);
	// before the server starts, which looks at once.
	exec(`DROP TABLE vndb.withheld`)

	var allAges atomic.Bool
	srv, err := NewServer(ctx, store, slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelError})), cfg, allAges.Load)
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close()
	routes := srv.Routes(nil)

	type page struct {
		Results []struct {
			ID       string                `json:"id"`
			Image    *struct{ URL string } `json:"image"`
			Releases []struct{ ID string } `json:"releases"`
		} `json:"results"`
		Count    int      `json:"count"`
		Withheld []string `json:"withheld"`
	}
	ask := func(viewer, path string, into any) {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		if viewer != "" {
			r.Header.Set(viewerHeader, viewer)
		}
		w := httptest.NewRecorder()
		routes.ServeHTTP(w, r)
		if w.Code != http.StatusOK {
			t.Fatalf("%s as %q: %d %s", path, viewer, w.Code, w.Body)
		}
		if err := json.Unmarshal(w.Body.Bytes(), into); err != nil {
			t.Fatal(err)
		}
	}
	ids := func(p page) []string {
		var out []string
		for _, r := range p.Results {
			out = append(out, r.ID)
		}
		return out
	}

	// A generation from before all-ages mode, as the live one was when it
	// came in: nothing to mask with, so nobody is masked, and the server says
	// so. Building the list into it from the admin page masks guests at once,
	// without a restart.
	var before page
	ask("", "/vn?fields=id", &before)
	var unready struct {
		Masked bool `json:"masked"`
		Ready  bool `json:"ready"`
	}
	ask("", "/meta/viewer", &unready)
	if len(before.Results) != 3 || unready.Masked || unready.Ready {
		t.Errorf("before the list: %v, viewer %+v", ids(before), unready)
	}
	built, err := store.BuildWithheld(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if built["v"] != 1 || built["r"] != 2 || built["c"] != 1 {
		t.Errorf("built %v, want v 1, r 2, c 1", built)
	}

	// Before any guest has been answered, the server has yet to see the list;
	// failing to look for it is no reason to answer a guest unmasked.
	gone, cancel := context.WithCancel(ctx)
	cancel()
	r := httptest.NewRequestWithContext(gone, http.MethodGet, "/vn?fields=id", nil)
	w := httptest.NewRecorder()
	routes.ServeHTTP(w, r)
	if w.Code != http.StatusServiceUnavailable {
		t.Errorf("a guest when the list cannot be looked for: %d %s", w.Code, w.Body)
	}

	// A member sees everything.
	var member page
	ask("member", "/vn?fields=id&sort=id", &member)
	if !slices.Equal(ids(member), []string{"v100", "v101", "v102"}) || member.Withheld != nil {
		t.Errorf("member: %v, withheld %v", ids(member), member.Withheld)
	}

	// Inputs that once made a 500: a work with no relations has edges [], not
	// null; a number past what the column holds matches nothing.
	var lone struct {
		Edges []json.RawMessage `json:"edges"`
	}
	graphReq := httptest.NewRequest(http.MethodGet, "/vn/v102/relations", nil)
	graphReq.Header.Set(viewerHeader, "member")
	graph := httptest.NewRecorder()
	routes.ServeHTTP(graph, graphReq)
	if err := json.Unmarshal(graph.Body.Bytes(), &lone); graph.Code != http.StatusOK || err != nil ||
		lone.Edges == nil || !strings.Contains(graph.Body.String(), `"edges":[]`) {
		t.Errorf("a graph of one: %d %s", graph.Code, graph.Body)
	}
	// A search of punctuation alone matches nothing rather than everything; one
	// ending in a backslash, or starting like a comparison, is only text.
	for _, q := range []string{"length_minutes=%3E%3D40000", "search=!!!", "search=a%5C", "search=%3C3",
		"search=%3C3&sort=searchrank", "f=search%3Dzzq&sort=searchrank"} {
		var none page
		ask("member", "/vn?fields=id&"+q, &none)
		if len(none.Results) != 0 {
			t.Errorf("%s: %v", q, ids(none))
		}
	}
	// Every relation takes conditions, and the right rows answer them. c302 is a
	// variant of c300, which only v100 has: the inner character is c300, not
	// the one asked about under the same alias. c301 is voiced by s1 (ja),
	// three types down from the work.
	for q, want := range map[string][]string{
		"/character?fields=id&sort=id&variant_of=(vn=v100)": {"c302"},
		"/character?fields=id&sort=id&variant_of=(vn=v101)": {},
		// c301 has a voice in v100 too, but only appears in v101.
		"/vn?fields=id&sort=id&character=(seiyuu=(lang=ja))":       {"v101"},
		"/staff?fields=id&character=(vn=v101)":                     {"s1"},
		"/producer?fields=id&sort=id&vn=(olang=ja)":                {"p1", "p2"},
		"/producer?fields=id&sort=id&release=(minage=0)":           {"p2"},
		"/vn?fields=id&sort=id&character=(variant_of=(role=main))": {"v101"},
	} {
		var hit page
		ask("member", q, &hit)
		if got := ids(hit); !slices.Equal(got, want) && !(len(got) == 0 && len(want) == 0) {
			t.Errorf("%s: %v, want %v", q, got, want)
		}
	}
	// Every other relation, by id and by conditions, against the real tables:
	// a wrong column would only show here, as a 500.
	for _, q := range []string{
		"/vn?fields=id&character=(trait=i1:0)", "/vn?fields=id&character=(dtrait=(sexual=false))",
		"/staff?fields=id&vn=v101", "/staff?fields=id&vn=(olang=ja)",
		"/staff?fields=id&voiced=v101", "/staff?fields=id&voiced=(olang=ja)",
		"/staff?fields=id&character=c301",
		"/producer?fields=id&relation=p1", "/producer?fields=id&relation=(type=co)",
		"/producer?fields=id&release=r202", "/producer?fields=id&vn=v101",
		"/tag?fields=id&parent=g1", "/tag?fields=id&parent=(category=cont)",
		"/tag?fields=id&under=g1", "/tag?fields=id&under=(category=ero)",
		"/tag?fields=id&vn=v101", "/tag?fields=id&vn=(olang=ja)",
		"/trait?fields=id&group=i1", "/trait?fields=id&group=(sexual=true)",
		"/trait?fields=id&parent=i1", "/trait?fields=id&parent=(sexual=true)",
		"/trait?fields=id&under=i1", "/trait?fields=id&under=(sexual=true)",
		"/trait?fields=id&character=c301", "/trait?fields=id&character=(sex=f)",
		"/release?fields=id&supersedes=r201", "/release?fields=id&supersedes=(patch=true)",
		"/character?fields=id&variant_of=c300", "/character?fields=id&seiyuu=s1",
	} {
		for _, viewer := range []string{"member", ""} {
			var any page
			ask(viewer, q, &any)
		}
	}

	// Masked, a related row the guest cannot see answers nothing, at any depth.
	var hidden page
	ask("", "/character?fields=id&variant_of=(vn=v100)", &hidden)
	if len(hidden.Results) != 0 {
		t.Errorf("a guest reached withheld v100 through a variant: %v", ids(hidden))
	}

	// A title the reader disliked takes from a suggestion but is never its reason.
	var picks struct {
		Results []struct {
			ID      string   `json:"id"`
			Because []string `json:"because"`
		} `json:"results"`
	}
	ask("member", "/recommend/vn?from=v101:1,v100:-0.5", &picks)
	if p := picks.Results; len(p) != 1 || p[0].ID != "v102" || !slices.Equal(p[0].Because, []string{"v101"}) {
		t.Errorf("suggestions from v101, against v100: %+v", picks.Results)
	}

	// A guest, with no header at all, does not see v100, and the count agrees.
	var guest page
	ask("", "/vn?fields=id&sort=id", &guest)
	if !slices.Equal(ids(guest), []string{"v101", "v102"}) || guest.Count != 2 {
		t.Errorf("guest: %v, count %d", ids(guest), guest.Count)
	}
	var chars page
	ask("", "/character?fields=id&sort=id", &chars)
	if !slices.Equal(ids(chars), []string{"c301", "c302"}) {
		t.Errorf("guest characters: %v", ids(chars))
	}

	// What the adult release alone says of c302 goes with it: its lead role
	// there, the release itself, and being an instance of withheld c300.
	type cast struct {
		Results []struct {
			ID         string  `json:"id"`
			InstanceOf *string `json:"instance_of"`
			VNs        []struct {
				ID      string  `json:"id"`
				Role    string  `json:"role"`
				Release *string `json:"release"`
			} `json:"vns"`
			Characters []struct {
				ID   string `json:"id"`
				Role string `json:"role"`
			} `json:"characters"`
		} `json:"results"`
	}
	for _, c := range []struct {
		viewer, instanceOf, vns, role string
	}{
		{"", "", "v101:side:-", "side"},
		{"member", "c300", "v101:main:r201,v101:side:-", "main"},
	} {
		var who, work cast
		ask(c.viewer, "/character?id=c302&fields=instance_of,vns.role,vns.release", &who)
		ask(c.viewer, "/vn?id=v101&fields=characters.role", &work)
		if len(who.Results) != 1 || len(work.Results) != 1 {
			t.Fatalf("as %q: %+v %+v", c.viewer, who, work)
		}
		var got []string
		for _, v := range who.Results[0].VNs {
			rel := "-"
			if v.Release != nil {
				rel = *v.Release
			}
			got = append(got, v.ID+":"+v.Role+":"+rel)
		}
		slices.Sort(got)
		instance := ""
		if p := who.Results[0].InstanceOf; p != nil {
			instance = *p
		}
		role := ""
		for _, ch := range work.Results[0].Characters {
			if ch.ID == "c302" {
				role = ch.Role
			}
		}
		if instance != c.instanceOf || strings.Join(got, ",") != c.vns || role != c.role {
			t.Errorf("as %q: instance of %q, vns %v, role in v101 %q", c.viewer, instance, got, role)
		}
	}

	// A lookup says which ids it held back, so the page can say so.
	var lookup page
	ask("", "/vn?id=v100,v101&fields=id", &lookup)
	if !slices.Equal(ids(lookup), []string{"v101"}) || !slices.Equal(lookup.Withheld, []string{"v100"}) {
		t.Errorf("lookup: %v, withheld %v", ids(lookup), lookup.Withheld)
	}

	// Nested: v101 keeps only its all-ages release; v102's explicit cover goes.
	var nested page
	ask("", "/vn?id=v101,v102&fields=id,image.url,releases.id&sort=id", &nested)
	if len(nested.Results) != 2 {
		t.Fatalf("nested: %v", ids(nested))
	}
	if rel := nested.Results[0].Releases; len(rel) != 1 || rel[0].ID != "r202" {
		t.Errorf("v101's releases: %v", rel)
	}
	if nested.Results[0].Image == nil || nested.Results[1].Image != nil {
		t.Errorf("covers: v101 %v, v102 %v", nested.Results[0].Image, nested.Results[1].Image)
	}

	// What is said of v101 comes from its all-ages version only: its date,
	// platforms, languages and developers, and the filters and counts on them.
	type shown struct {
		Results []struct {
			Released   *string               `json:"released"`
			Platforms  []string              `json:"platforms"`
			Languages  []string              `json:"languages"`
			Developers []struct{ ID string } `json:"developers"`
		} `json:"results"`
	}
	const about = "/vn?id=v101&fields=released,platforms,languages,developers.id"
	for _, c := range []struct {
		viewer, released, platforms, languages, developers string
	}{
		{"", "2020-01-01", "swi", "en", "p2"},
		{"member", "2019-01-01", "swi,win", "en,ja", "p1,p2"},
	} {
		var got shown
		ask(c.viewer, about, &got)
		if len(got.Results) != 1 {
			t.Fatalf("v101 as %q: %d results", c.viewer, len(got.Results))
		}
		row := got.Results[0]
		var devs []string
		for _, d := range row.Developers {
			devs = append(devs, d.ID)
		}
		if row.Released == nil || *row.Released != c.released || strings.Join(row.Platforms, ",") != c.platforms ||
			strings.Join(row.Languages, ",") != c.languages || strings.Join(devs, ",") != c.developers {
			t.Errorf("v101 as %q: released %v, platforms %v, languages %v, developers %v",
				c.viewer, row.Released, row.Platforms, row.Languages, devs)
		}
	}
	// Nor is it found through a withheld tag or release, by id or nested.
	for _, q := range []string{"platform=win", "lang=ja", "developer=p1", "publisher=p1", "released=2019",
		"f=platform%3Dwin", "tag=g1", "release=r201", "release=(lang=ja)"} {
		var guestHit, memberHit page
		ask("", "/vn?fields=id&"+q, &guestHit)
		ask("member", "/vn?fields=id&"+q, &memberHit)
		if !slices.Equal(ids(guestHit), nil) || !slices.Equal(ids(memberHit), []string{"v101"}) {
			t.Errorf("%s: guest %v, member %v; only the member's v101 has it", q, ids(guestHit), ids(memberHit))
		}
	}
	// Ids carried on an edge: the screenshot stays but says no release, and
	// the part voiced in v100 goes with v100.
	for _, c := range []struct {
		viewer  string
		release *string
		parts   int
	}{{"", nil, 1}, {"member", ptr("r201"), 2}} {
		var shot struct {
			Results []struct {
				Screenshots []struct{ Release *string } `json:"screenshots"`
			} `json:"results"`
		}
		ask(c.viewer, "/vn?id=v101&fields=screenshots.release", &shot)
		var voiced struct {
			Results []struct {
				Seiyuu []json.RawMessage `json:"seiyuu"`
			} `json:"results"`
		}
		ask(c.viewer, "/character?id=c301&fields=seiyuu.id", &voiced)
		if len(shot.Results) != 1 || len(shot.Results[0].Screenshots) != 1 || len(voiced.Results) != 1 {
			t.Fatalf("as %q: screenshots %+v, seiyuu %+v", c.viewer, shot, voiced)
		}
		got := shot.Results[0].Screenshots[0].Release
		if (got == nil) != (c.release == nil) || (got != nil && *got != *c.release) || len(voiced.Results[0].Seiyuu) != c.parts {
			t.Errorf("as %q: screenshot's release %v, %d voiced parts", c.viewer, got, len(voiced.Results[0].Seiyuu))
		}
	}
	// has_screenshot must agree with loadScreenshots: v101's safe shot sf/9 stays visible.
	var withShot page
	ask("", "/vn?fields=id&has_screenshot=true", &withShot)
	if !slices.Equal(ids(withShot), []string{"v101"}) {
		t.Errorf("guest has_screenshot=true: %v, want [v101]", ids(withShot))
	}

	// What is shown still matches.
	for _, q := range []string{"tag=g2", "platform=swi", "developer=p2", "release=r202"} {
		var hit page
		ask("", "/vn?fields=id&"+q, &hit)
		if !slices.Equal(ids(hit), []string{"v101"}) {
			t.Errorf("guest, %s: %v, want v101", q, ids(hit))
		}
	}
	var sorted page
	ask("", "/vn?fields=id&sort=released", &sorted)
	if !slices.Equal(ids(sorted), []string{"v101", "v102"}) {
		t.Errorf("guest sorted by release date: %v", ids(sorted))
	}
	var counted struct {
		Developers []struct{ ID string } `json:"developers"`
	}
	ask("", "/stats/vn?id=v101", &counted)
	if len(counted.Developers) != 1 || counted.Developers[0].ID != "p2" {
		t.Errorf("guest's developers of v101: %v", counted.Developers)
	}

	var v struct {
		Masked bool    `json:"masked"`
		Reason *string `json:"reason"`
		Ready  bool    `json:"ready"`
	}
	ask("", "/meta/viewer", &v)
	if !v.Masked || v.Reason == nil || *v.Reason != "guest" || !v.Ready {
		t.Errorf("a guest's viewer: %+v", v)
	}

	// The site set to all ages masks a member too, and says why.
	allAges.Store(true)
	var site page
	ask("member", "/vn?fields=id&sort=id", &site)
	if !slices.Equal(ids(site), []string{"v101", "v102"}) {
		t.Errorf("member, site all ages: %v", ids(site))
	}
	ask("member", "/meta/viewer", &v)
	if !v.Masked || v.Reason == nil || *v.Reason != "site" {
		t.Errorf("a member's viewer, site all ages: %+v", v)
	}

	// The whole-site counts are of what can be seen, both ways.
	var stats struct {
		Stats struct {
			Totals []struct {
				Key   string `json:"key"`
				Count int64  `json:"count"`
			} `json:"totals"`
		} `json:"stats"`
	}
	ask("", "/stats", &stats)
	allAges.Store(false)
	var full struct {
		Stats struct {
			Totals []struct {
				Key   string `json:"key"`
				Count int64  `json:"count"`
			} `json:"totals"`
		} `json:"stats"`
	}
	ask("member", "/stats", &full)
	total := func(rows []struct {
		Key   string `json:"key"`
		Count int64  `json:"count"`
	}, key string) int64 {
		for _, r := range rows {
			if r.Key == key {
				return r.Count
			}
		}
		return 0
	}
	if got := [2]int64{total(stats.Stats.Totals, "v"), total(full.Stats.Totals, "v")}; got != [2]int64{2, 3} {
		t.Errorf("works counted masked and not: %v, want [2 3]", got)
	}
	if got := [2]int64{total(stats.Stats.Totals, "r"), total(full.Stats.Totals, "r")}; got != [2]int64{2, 4} {
		t.Errorf("releases counted masked and not: %v, want [2 4]", got)
	}

	// v102's one release turns out adult. Rebuilding the list takes it away
	// from guests at once: neither the cached page nor the counted totals
	// still answer from the old list.
	exec(`UPDATE vndb.releases SET minage = 18 WHERE id = 203`)
	if _, err := store.BuildWithheld(ctx); err != nil {
		t.Fatal(err)
	}
	var rebuilt page
	ask("", "/vn?fields=id&sort=id", &rebuilt)
	if !slices.Equal(ids(rebuilt), []string{"v101"}) {
		t.Errorf("guest after the rebuild: %v", ids(rebuilt))
	}
	ask("", "/stats", &stats)
	if got := total(stats.Stats.Totals, "v"); got != 1 {
		t.Errorf("works counted masked after the rebuild: %d, want 1", got)
	}
	var left bool
	if err := pool.QueryRow(ctx, `SELECT to_regnamespace('withheld_build') IS NOT NULL`).Scan(&left); err != nil || left {
		t.Errorf("the build's own schema was left behind (%v)", err)
	}

	// A cover or portrait the images table has no row for has no size; it is
	// left out, never sent without the dims every page lays it out by.
	exec(`UPDATE vndb.vn SET c_image = 98 WHERE id = 101; UPDATE vndb.chars SET image = 99 WHERE id = 301`)
	for _, path := range []string{"/vn?id=v101&fields=image.dims", "/character?id=c301&fields=image.dims"} {
		var got struct {
			Results []struct {
				Image json.RawMessage `json:"image"`
			} `json:"results"`
		}
		ask("member", path, &got)
		if len(got.Results) != 1 || string(got.Results[0].Image) != "null" {
			t.Errorf("%s, its image unknown: %+v", path, got.Results)
		}
	}

	// Descriptions are searched as names are: every word, case and width
	// folded, markup out of it. Masked, withheld v102 is not found by its own.
	exec(`UPDATE vndb.vn SET description = 'A [url=https://x.test/a]Time Loop[/url] at a ＳＣＨＯＯＬ.' WHERE id = 101;
	      UPDATE vndb.vn SET description = 'A ghost at a school.' WHERE id = 102`)
	if err := store.BuildSearchText(ctx); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT to_regnamespace('search_text_build') IS NOT NULL`).Scan(&left); err != nil || left {
		t.Errorf("the description build's own schema was left behind (%v)", err)
	}
	for _, c := range []struct {
		viewer, query string
		want          []string
	}{
		{"member", "description=time+loop", []string{"v101"}},
		{"member", "description=school", []string{"v101", "v102"}},
		{"", "description=school", []string{"v101"}},
		{"member", "description=xtest", nil},
		{"member", "description=loop+ghost", nil},
	} {
		var found page
		ask(c.viewer, "/vn?fields=id&sort=id&"+c.query, &found)
		if !slices.Equal(ids(found), c.want) {
			t.Errorf("%s as %q: %v, want %v", c.query, c.viewer, ids(found), c.want)
		}
	}

	// A tag is found by its translated name too, and only in the configured target language.
	exec(`INSERT INTO trans.terms (target_lang, source_key, source_text, target_text, category)
	      VALUES ('ja', 'school', 'School', '学園', 'tag'),
	             ('zh', 'school', 'School', '校园', 'tag')
	      ON CONFLICT (target_lang, source_key) DO UPDATE SET target_text = EXCLUDED.target_text`)
	var byTranslation page
	ask("member", "/tag?fields=id&search="+neturl.QueryEscape("学園"), &byTranslation)
	if !slices.Equal(ids(byTranslation), []string{"g2"}) {
		t.Errorf("a tag by its translated name: %v", ids(byTranslation))
	}
	var otherLang page
	ask("member", "/tag?fields=id&search="+neturl.QueryEscape("校园"), &otherLang)
	if len(ids(otherLang)) != 0 {
		t.Errorf("another target_lang must not match: %v", ids(otherLang))
	}
	// Requesting only translation.lang still reports the language for translated tags.
	var langOnly struct {
		Results []struct {
			Translation *struct{ Lang string } `json:"translation"`
		} `json:"results"`
	}
	ask("member", "/tag?id=g2&fields=translation.lang", &langOnly)
	if len(langOnly.Results) != 1 || langOnly.Results[0].Translation == nil || langOnly.Results[0].Translation.Lang != "ja" {
		t.Errorf("fields=translation.lang: %+v", langOnly)
	}

	// An older 5-column search_labels view is upgraded in place on start.
	exec(`DROP VIEW vndb.search_labels`)
	exec(`CREATE VIEW vndb.search_labels AS SELECT entity_type, id, subid, prio, label FROM vndb.search_cache`)
	if err := store.EnsureSearchLabels(ctx); err != nil {
		t.Fatal(err)
	}
	ask("member", "/tag?fields=id&search="+neturl.QueryEscape("学"), &byTranslation)
	if !slices.Equal(ids(byTranslation), []string{"g2"}) {
		t.Errorf("after the view was upgraded: %v", ids(byTranslation))
	}

	// Before its description index is built, description= says so rather
	// than failing as a 500.
	exec(`DROP TABLE vndb.search_text`)
	notYet := httptest.NewRecorder()
	routes.ServeHTTP(notYet, httptest.NewRequest(http.MethodGet, "/vn?fields=id&description=ghost", nil))
	if notYet.Code != http.StatusServiceUnavailable {
		t.Errorf("description= with no index: %d %s", notYet.Code, notYet.Body)
	}
}
