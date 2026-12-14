package character

import (
	"reflect"
	"strings"
	"testing"

	"github.com/kobayashi/neovndb/internal/api/query"
)

func TestBirthdayFilter(t *testing.T) {
	cases := []struct {
		in   string
		want string
		args []any
	}{
		{"12-25", "c.birthday = $1", []any{1225}},
		{"3", "c.birthday BETWEEN $1 AND $2", []any{301, 331}},
	}
	for _, c := range cases {
		b := &query.Builder{}
		if err := filters["birthday"](b, c.in); err != nil {
			t.Fatalf("%q: %v", c.in, err)
		}
		if b.SQL() != c.want || !reflect.DeepEqual(b.Args, c.args) {
			t.Errorf("%q: got %s %v", c.in, b.SQL(), b.Args)
		}
	}
	for _, bad := range []string{"13", "0-1", "12-32", "dec", "12-"} {
		if err := filters["birthday"](&query.Builder{}, bad); err == nil {
			t.Errorf("%q: want an error", bad)
		}
	}
}

func TestMaskedCharacterFilters(t *testing.T) {
	b := &query.Builder{Masked: true}
	if err := filters["is_variant"](b, "true"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b.SQL(), "w.entity_type = 'c'") {
		t.Errorf("masked is_variant must exclude withheld main character: %s", b.SQL())
	}

	b = &query.Builder{Masked: true}
	if err := filters["role"](b, "main"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b.SQL(), "w.entity_type = 'v'") || !strings.Contains(b.SQL(), "w.entity_type = 'r'") {
		t.Errorf("masked role must exclude withheld VN and release: %s", b.SQL())
	}

	b = &query.Builder{Masked: true}
	if err := filters["has_image"](b, "true"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(b.SQL(), "im.c_votecount > 0") {
		t.Errorf("masked has_image must check image votes: %s", b.SQL())
	}
}
