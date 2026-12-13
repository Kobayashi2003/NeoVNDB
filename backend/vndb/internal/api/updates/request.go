// Package updates serves collection-based update feeds: given a set of source
// entities (producers, staff, tags, VNs, or traits), it returns a paged
// timeline of related VNs, releases, or characters along with which source
// entities matched each row.
package updates

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/vndb"
)

// Source and target type letters.
const (
	SourceProducer = "p"
	SourceStaff    = "s"
	SourceTag      = "g"
	SourceVN       = "v"
	SourceTrait    = "i"

	TargetVN        = "v"
	TargetRelease   = "r"
	TargetCharacter = "c"
)

// Timeline views.
const (
	ViewUpcoming = "upcoming"
	ViewRecent   = "recent"
	ViewAdded    = "added"
	ViewRecentVN = "recent_vn"
)

// Date precision levels for upcoming releases/VNs.
const (
	DatesKnown = "known" // exact day, year-month, or year; excludes TBA / undated
	DatesMonth = "month" // exact day or year-month; excludes year-only and TBA
	DatesAll   = "all"   // includes TBA / undated at the end
)

// Role qualifiers for producer and staff sources.
const (
	RoleAll       = "all"
	RoleDeveloper = "developer"
	RolePublisher = "publisher"
	RoleStaff     = "staff"
	RoleSeiyuu    = "seiyuu"
)

const maxLangs = 32

// Input is the JSON request body accepted by POST /updates.
type Input struct {
	Source         string   `json:"source"`
	Target         string   `json:"target"`
	IDs            []string `json:"ids"`
	Exclude        []string `json:"exclude"`
	View           string   `json:"view"`
	Dates          string   `json:"dates"`
	Today          string   `json:"today"`
	Role           string   `json:"role"`
	Direct         bool     `json:"direct"`
	Spoiler        int      `json:"spoiler"`
	Official       bool     `json:"official"`
	NoMTL          bool     `json:"no_mtl"`
	Lang           string   `json:"lang"`
	Page           int      `json:"page"`
	Offset         *int     `json:"offset"`
	Limit          int      `json:"limit"`
	IncludeBuckets bool     `json:"include_buckets"`
}

// Spec is a validated, canonicalised update request ready to run and cache.
type Spec struct {
	Source         string
	Target         string
	IDs            []int32
	Exclude        []int32
	View           string
	Dates          string
	Today          int32
	Role           string
	Direct         bool
	Spoiler        int
	Official       bool
	NoMTL          bool
	Langs          []string
	offset         int
	Limit          int
	IncludeBuckets bool
}

// Offset is the 0-based SQL OFFSET for this slice.
func (s *Spec) Offset() int { return s.offset }

// allowedTargets defines the supported (source, target) pairs.
var allowedTargets = map[string]map[string]bool{
	SourceProducer: {TargetVN: true, TargetRelease: true},
	SourceStaff:    {TargetVN: true, TargetRelease: true, TargetCharacter: true},
	SourceTag:      {TargetVN: true, TargetRelease: true},
	SourceVN:       {TargetRelease: true, TargetVN: true},
	SourceTrait:    {TargetCharacter: true},
}

// EntityOf turns a type letter into its vndb entity name.
func EntityOf(letter string) string {
	switch letter {
	case SourceProducer:
		return vndb.TypeProducer
	case SourceStaff:
		return vndb.TypeStaff
	case SourceTag:
		return vndb.TypeTag
	case SourceVN:
		return vndb.TypeVN
	case SourceTrait:
		return vndb.TypeTrait
	case TargetRelease:
		return vndb.TypeRelease
	case TargetCharacter:
		return vndb.TypeCharacter
	default:
		return ""
	}
}

// Parse validates an Input against deployment limits and normalises slices so
// equivalent requests produce the same cache key.
func Parse(in Input, lim query.Limits, now time.Time) (*Spec, error) {
	targets, ok := allowedTargets[in.Source]
	if !ok {
		return nil, query.BadRequest("unsupported source %q; one of p, s, g, v, i", in.Source)
	}
	if !targets[in.Target] {
		return nil, query.BadRequest("target %q is not supported for source %q", in.Target, in.Source)
	}

	ids, err := parseIDList(EntityOf(in.Source), in.IDs, lim.MaxIDs, true)
	if err != nil {
		return nil, err
	}
	exclude, err := parseIDList(EntityOf(in.Target), in.Exclude, lim.MaxIDs, false)
	if err != nil {
		return nil, err
	}

	view := in.View
	if in.Target == TargetCharacter {
		if view == "" {
			view = ViewAdded
		}
		if view != ViewAdded && view != ViewRecentVN {
			return nil, query.BadRequest("character view %q must be added or recent_vn", view)
		}
	} else {
		if view == "" {
			view = ViewUpcoming
		}
		if view != ViewUpcoming && view != ViewRecent && view != ViewAdded {
			return nil, query.BadRequest("view %q must be upcoming, recent or added", view)
		}
	}

	dates := in.Dates
	if dates == "" {
		dates = DatesKnown
	}
	if dates != DatesKnown && dates != DatesMonth && dates != DatesAll {
		return nil, query.BadRequest("dates %q must be known, month or all", dates)
	}

	today, err := parseToday(in.Today, now)
	if err != nil {
		return nil, err
	}

	role, err := parseRole(in.Source, in.Target, in.Role)
	if err != nil {
		return nil, err
	}

	if in.Spoiler < 0 || in.Spoiler > 2 {
		return nil, query.BadRequest("spoiler must be 0, 1 or 2")
	}

	langs, err := parseLangs(in.Lang)
	if err != nil {
		return nil, err
	}

	if in.Offset != nil && in.Page != 0 {
		return nil, query.BadRequest("offset and page may not both be set")
	}

	limit := in.Limit
	if limit == 0 {
		limit = lim.PageSize
		if limit <= 0 {
			limit = 24
		}
	}
	if limit < 1 || limit > math.MaxInt32 {
		return nil, query.BadRequest("limit must be a positive number")
	}
	if lim.MaxPageSize > 0 && limit > lim.MaxPageSize {
		return nil, query.BadRequest("limit may not exceed %d", lim.MaxPageSize)
	}

	// Bound page/offset to int32 so SQL OFFSET can never overflow or go negative.
	var offset int
	if in.Offset != nil {
		if *in.Offset < 0 || *in.Offset > math.MaxInt32 {
			return nil, query.BadRequest("offset must be a non-negative number")
		}
		offset = *in.Offset
	} else {
		page := in.Page
		if page == 0 {
			page = 1
		}
		if page < 1 || page > math.MaxInt32 {
			return nil, query.BadRequest("page must be a positive number")
		}
		offset = (page - 1) * limit
	}

	return &Spec{
		Source:         in.Source,
		Target:         in.Target,
		IDs:            ids,
		Exclude:        exclude,
		View:           view,
		Dates:          dates,
		Today:          today,
		Role:           role,
		Direct:         in.Direct,
		Spoiler:        in.Spoiler,
		Official:       in.Official,
		NoMTL:          in.NoMTL,
		Langs:          langs,
		offset:         offset,
		Limit:          limit,
		IncludeBuckets: in.IncludeBuckets,
	}, nil
}

func parseIDList(entity string, raw []string, maxIDs int, required bool) ([]int32, error) {
	if len(raw) == 0 {
		if required {
			return nil, query.BadRequest("ids must name at least one %s", entity)
		}
		return nil, nil
	}
	if maxIDs > 0 && len(raw) > maxIDs {
		return nil, query.BadRequest("at most %d ids may be given", maxIDs)
	}
	out := make([]int32, 0, len(raw))
	for _, s := range raw {
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		id, err := vndb.ParseID(entity, s)
		if err != nil {
			return nil, query.BadRequest("%v", err)
		}
		out = append(out, id)
	}
	if len(out) == 0 && required {
		return nil, query.BadRequest("ids must name at least one %s", entity)
	}
	slices.Sort(out)
	out = slices.Compact(out)
	if maxIDs > 0 && len(out) > maxIDs {
		return nil, query.BadRequest("at most %d ids may be given", maxIDs)
	}
	return out, nil
}

func parseToday(raw string, now time.Time) (int32, error) {
	if strings.TrimSpace(raw) == "" {
		y, m, d := now.UTC().Date()
		return int32(y*10000 + int(m)*100 + d), nil
	}
	t, err := time.Parse("2006-01-02", strings.TrimSpace(raw))
	if err != nil {
		return 0, query.BadRequest("today %q must be YYYY-MM-DD", raw)
	}
	y, m, d := t.Date()
	return int32(y*10000 + int(m)*100 + d), nil
}

func parseRole(source, target, raw string) (string, error) {
	role := strings.TrimSpace(raw)
	if role == "" {
		role = RoleAll
	}
	switch {
	case source == SourceProducer:
		if role != RoleAll && role != RoleDeveloper && role != RolePublisher {
			return "", query.BadRequest("producer role %q must be all, developer or publisher", role)
		}
	case source == SourceStaff && target != TargetCharacter:
		if role != RoleAll && role != RoleStaff && role != RoleSeiyuu {
			return "", query.BadRequest("staff role %q must be all, staff or seiyuu", role)
		}
	default:
		if role != RoleAll {
			return "", query.BadRequest("role %q is not used for %s -> %s", role, source, target)
		}
	}
	return role, nil
}

func parseLangs(raw string) ([]string, error) {
	parts := query.SplitValues(raw)
	if len(parts) == 0 {
		return nil, nil
	}
	if len(parts) > maxLangs {
		return nil, query.BadRequest("at most %d languages may be given", maxLangs)
	}
	for _, p := range parts {
		if !utf8.ValidString(p) || strings.IndexByte(p, 0) >= 0 {
			return nil, query.BadRequest("invalid language %q", p)
		}
	}
	slices.Sort(parts)
	return slices.Compact(parts), nil
}

// Canonical hashes the normalised request into a fixed-length cache key part so
// large id lists do not bloat memory cache keys.
func (s *Spec) Canonical(lim query.Limits) string {
	h := sha256.New()
	write := func(parts ...string) {
		for _, p := range parts {
			_, _ = h.Write([]byte(p))
			_, _ = h.Write([]byte{0})
		}
	}
	write(
		s.Source, s.Target, s.View, s.Dates, strconv.Itoa(int(s.Today)),
		s.Role, strconv.FormatBool(s.Direct), strconv.Itoa(s.Spoiler),
		strconv.FormatBool(s.Official), strconv.FormatBool(s.NoMTL),
		strconv.Itoa(s.offset), strconv.Itoa(s.Limit), strconv.FormatBool(s.IncludeBuckets),
		strconv.Itoa(lim.MaxIDs), strconv.Itoa(lim.MaxPageSize),
	)
	for _, id := range s.IDs {
		write("i", strconv.Itoa(int(id)))
	}
	for _, id := range s.Exclude {
		write("x", strconv.Itoa(int(id)))
	}
	for _, l := range s.Langs {
		write("l", l)
	}
	return fmt.Sprintf("u:%s:%s:%s", s.Source, s.Target, hex.EncodeToString(h.Sum(nil)))
}
