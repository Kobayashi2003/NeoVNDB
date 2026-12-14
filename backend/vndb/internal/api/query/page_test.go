package query

import (
	"strings"
	"testing"
)

func TestSearchTerms(t *testing.T) {
	cases := []struct {
		in   string
		want []string
	}{
		{"ever17", []string{"ever17"}},
		{"ever out infinity", []string{"ever", "out", "infinity"}},
		{"  spaced   out  ", []string{"spaced", "out"}},
		{"", nil},
		{"   ", nil},
		// A phrase is one part, so the words in it keep their order.
		{`"out of infinity"`, []string{"out of infinity"}},
		{`ever "out of" infinity`, []string{"ever", "out of", "infinity"}},
		// An unclosed quote is still a phrase: refusing it would be refusing a
		// query somebody is halfway through typing.
		{`ever "out of infinity`, []string{"ever", "out of infinity"}},
		{`"" ever`, []string{"ever"}},
		// Full-width space, which a Japanese title is as likely to carry.
		{"ひぐらし　なく", []string{"ひぐらし", "なく"}},
	}
	for _, c := range cases {
		got := SearchTerms(c.in)
		if strings.Join(got, "|") != strings.Join(c.want, "|") {
			t.Errorf("SearchTerms(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

// A search is text: <3 is searched for, not compared with, and a backslash in
// it is no LIKE escape.
func TestSearchIsText(t *testing.T) {
	b := &Builder{}
	if err := SearchFilter("v", "vn")(b, "<3"); err != nil {
		t.Fatalf("<3: %v", err)
	}
	if len(b.Args) != 1 || b.Args[0] != "<3" || !strings.Contains(b.SQL(), "ESCAPE ''") {
		t.Errorf("<3: %v %s", b.Args, b.SQL())
	}
	if !strings.Contains(b.SQL(), "|| (SELECT search_norm_term($1)) ||") {
		t.Errorf("the word is not normalised once: %s", b.SQL())
	}
}

// Every word of description= is a condition on the one row holding the
// entry's description, numbered after what was bound before it.
func TestTextFilter(t *testing.T) {
	b := &Builder{}
	b.Arg("already bound")
	if err := TextFilter("v", "vn")(b, `time "loop back"`); err != nil {
		t.Fatal(err)
	}
	sql := b.SQL()
	if strings.Count(sql, "EXISTS") != 1 || strings.Count(sql, "st.body LIKE") != 2 ||
		!strings.Contains(sql, "$2") || !strings.Contains(sql, "$3") || strings.Contains(sql, "%!") {
		t.Errorf("SQL = %s", sql)
	}
	if len(b.Args) != 3 || b.Args[1] != "time" || b.Args[2] != "loop back" {
		t.Errorf("args = %v", b.Args)
	}
	// Normalised in a subquery, once per statement, never inline per row.
	if strings.Count(sql, "(SELECT search_norm_term($") != 4 || strings.Contains(sql, "|| search_norm_term(") {
		t.Errorf("a word is normalised per row: %s", sql)
	}
	if err := TextFilter("v", "vn")(&Builder{}, "  "); err == nil || !IsClientError(err) {
		t.Errorf("no words: %v", err)
	}
}

// searchrank orders a search written in f= as well as one given on its own;
// a negated one has nothing to rank by.
func TestSearchRankFindsTheSearch(t *testing.T) {
	spec := PageSpec{Alias: "vn", SearchEntity: "v", Sorts: map[string]Sort{"searchrank": {}}}
	for in, ok := range map[string]bool{
		"search=ever17+lang=en": true,
		"lang=en,search=ever17": true,
		"!search=ever17":        false,
		"search!=ever17":        false,
	} {
		expr, err := ParseExpr(in, nil)
		if err != nil {
			t.Fatal(err)
		}
		req := &Request{Sort: "searchrank", Filters: map[string]string{}, expr: expr}
		if _, _, err := orderBy(spec, req, &Builder{}); (err == nil) != ok {
			t.Errorf("%s: %v", in, err)
		}
	}
}

func TestSearchCeiling(t *testing.T) {
	search := SearchFilter("v", "vn")
	tight := lim
	tight.MaxSearchTerms = 2
	if err := search(&Builder{Limits: tight}, "ever out infinity"); err == nil || !IsClientError(err) {
		t.Errorf("three words over a ceiling of two: %v", err)
	}
	// A quoted phrase is one term however many words it holds.
	if err := search(&Builder{Limits: tight}, `ever "out of infinity"`); err != nil {
		t.Errorf("two terms: %v", err)
	}
	tight.MaxSearchTerms = 0 // no ceiling
	if err := search(&Builder{Limits: tight}, "a b c d e f g h i j"); err != nil {
		t.Errorf("no ceiling: %v", err)
	}
}

func TestSearchRankOrder(t *testing.T) {
	spec := PageSpec{Alias: "vn", SearchEntity: "v", Popularity: "vn.c_votecount",
		Sorts: map[string]Sort{"id": {Expr: "vn.id"}, "searchrank": {}}}

	for _, c := range []struct {
		search string
		args   int
	}{
		{"fate", 1},              // the query only
		{"ever out infinity", 2}, // plus the word list
	} {
		b := &Builder{}
		b.Arg("already bound") // a filter's argument, which stays $1
		req := &Request{Sort: "searchrank", Reverse: true, Filters: map[string]string{"search": c.search}}
		sql, join, err := orderBy(spec, req, b)
		if err != nil || join != "" {
			t.Fatalf("%q: %v", c.search, err)
		}
		if len(b.Args) != 1+c.args {
			t.Errorf("%q: %d arguments, want %d", c.search, len(b.Args), 1+c.args)
		}
		if strings.Contains(sql, "$1") || !strings.Contains(sql, "$2") {
			t.Errorf("%q: ranking must number its arguments after the filters':\n%s", c.search, sql)
		}
		if !strings.HasSuffix(sql, "DESC NULLS LAST, vn.id ASC") || !strings.Contains(sql, "vn.c_votecount") {
			t.Errorf("%q: unexpected ordering tail:\n%s", c.search, sql)
		}
	}

	if _, _, err := orderBy(spec, &Request{Sort: "searchrank", Filters: map[string]string{}}, &Builder{}); err == nil {
		t.Error("searchrank without a search should be refused")
	}
}

// A sort's join comes with that sort only.
func TestSortBringsItsJoin(t *testing.T) {
	spec := PageSpec{Alias: "vn", Sorts: map[string]Sort{
		"id":    {Expr: "vn.id"},
		"title": {Expr: "vt.title", Join: "LEFT JOIN vn_titles vt ON vt.id = vn.id"},
	}}
	if _, join, _ := orderBy(spec, &Request{Sort: "title"}, &Builder{}); join == "" {
		t.Error("title sort lost its join")
	}
	if _, join, _ := orderBy(spec, &Request{}, &Builder{}); join != "" {
		t.Errorf("the default sort brought a join: %q", join)
	}
	if _, _, err := orderBy(spec, &Request{Sort: "nosuch"}, &Builder{}); err == nil {
		t.Error("an unknown sort was accepted")
	}
}

func TestSearchFilterTransLangIsolation(t *testing.T) {
	// Tag/trait search and searchrank isolate search_labels by TransLang.
	bg := &Builder{TransLang: "ja"}
	if err := SearchFilter("g", "tags")(bg, "school"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(bg.SQL(), "sc.target_lang IS NULL OR sc.target_lang = $2") || len(bg.Args) != 2 || bg.Args[1] != "ja" {
		t.Fatalf("tag search SQL = %s, args = %v", bg.SQL(), bg.Args)
	}
	if !strings.Contains(bg.SQL(), "LIKE '%' ||") || strings.Contains(bg.SQL(), "LIKE '%%'") {
		t.Fatalf("unexpected LIKE wildcards: %s", bg.SQL())
	}

	spec := PageSpec{Alias: "g", SearchEntity: "g", Sorts: map[string]Sort{"searchrank": {}}}
	rb := &Builder{TransLang: "ja"}
	sql, _, err := orderBy(spec, &Request{Sort: "searchrank", Filters: map[string]string{"search": "school"}}, rb)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sql, "sc.target_lang IS NULL OR sc.target_lang = $2") {
		t.Fatalf("tag searchrank missing target_lang filter:\n%s", sql)
	}

	// Non-tag/trait entities keep the simpler query without target_lang binding.
	bv := &Builder{TransLang: "ja"}
	if err := SearchFilter("v", "vn")(bv, "fate"); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(bv.SQL(), "target_lang") || len(bv.Args) != 1 {
		t.Fatalf("vn search should not bind target_lang: %s %v", bv.SQL(), bv.Args)
	}
}
