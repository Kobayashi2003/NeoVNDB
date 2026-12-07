package api

import (
	"context"
	"net/http"
	"strings"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/db"
)

// viewerHeader is the edge's word on who is asking: "member" for a reader
// signed in, anything else, or nothing, for a guest. The edge asks the user
// service and sets it on every request, overwriting one a client sent; a
// request reaching this process some other way is a guest's.
const viewerHeader = "X-Viewer"

// masking decides, per request, whether the all-ages mask applies: to every
// guest, and to everyone while the site is set to all ages. It also answers
// the query layer's question of which entities are withheld.
type masking struct {
	store   *db.Store
	allAges func() bool
}

// Withheld implements query.Withholder.
func (m *masking) Withheld(ctx context.Context, letter string, ids []int32) (map[int32]bool, error) {
	rows, err := m.store.Pool().Query(ctx,
		`SELECT id FROM withheld WHERE entity_type = $1 AND id = ANY($2)`, letter, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int32]bool{}
	for rows.Next() {
		var id int32
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// viewer is how a request is answered: masked or not, and why.
type viewer struct {
	Masked bool `json:"masked"`
	// "guest" or "site" while masked, else null.
	Reason *string `json:"reason"`
	// False while the live generation predates all-ages mode: nothing can be
	// masked until a re-import.
	Ready bool `json:"ready"`
}

func (s *Server) viewerFromState(r *http.Request, st db.LiveState, err error) (viewer, error) {
	var reason string
	switch {
	case s.mask.allAges():
		reason = "site"
	case r.Header.Get(viewerHeader) != "member":
		reason = "guest"
	default:
		return viewer{Ready: true}, nil
	}
	if err != nil {
		return viewer{}, err
	}
	if !st.WithheldReady {
		return viewer{}, nil
	}
	return viewer{Masked: true, Reason: &reason, Ready: true}, nil
}

// skipMask reports paths that never mask or consult response cache keys, so
// health checks, static metadata, and admin routes avoid an unnecessary DB
// lookup in the masking middleware.
func skipMask(path string) bool {
	return strings.HasPrefix(path, "/admin/") ||
		path == "/health" ||
		path == "/meta/generation" ||
		path == "/meta/extlinks" ||
		path == "/meta/openapi" ||
		strings.HasPrefix(path, "/meta/fields/")
}

// masked resolves the live generation state once per content/viewer request,
// shares it with downstream cache-key lookups via context, and attaches the
// all-ages mask whenever it applies.
func (s *Server) masked(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !skipMask(r.URL.Path) {
			st, err := s.gen.fetch(r.Context())
			if err == nil {
				r = r.WithContext(withLiveState(r.Context(), st))
			}
			v, verr := s.viewerFromState(r, st, err)
			if verr != nil {
				s.log.Error("checking for the withheld table", "err", verr)
				fail(w, http.StatusServiceUnavailable, "cannot tell what to withhold")
				return
			}
			if v.Masked {
				r = r.WithContext(query.WithMask(r.Context(), s.mask))
			}
		}
		next.ServeHTTP(w, r)
	})
}

// viewerHandler tells the site how it is being answered, so it can say why
// something is not there rather than act as if it never was.
func (s *Server) viewerHandler(w http.ResponseWriter, r *http.Request) {
	st, ok := liveStateOf(r.Context())
	var err error
	if !ok {
		st, err = s.gen.fetch(r.Context())
	}
	v, verr := s.viewerFromState(r, st, err)
	if verr != nil {
		s.log.Error("checking for the withheld table", "err", verr)
		fail(w, http.StatusServiceUnavailable, "cannot tell what to withhold")
		return
	}
	respond(w, http.StatusOK, v)
}
