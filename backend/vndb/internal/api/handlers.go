// The handlers behind the routes, plus the JSON envelope they answer in.
package api

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/api/updates"
	"github.com/kobayashi/neovndb/internal/api/vn"
	"github.com/kobayashi/neovndb/internal/cache"
	"github.com/kobayashi/neovndb/internal/db"
	"github.com/kobayashi/neovndb/internal/vndb"
)

// query is the one endpoint behind every list, detail and search request: the
// type comes from the path, everything else is a filter.
func (s *Server) query(w http.ResponseWriter, r *http.Request) {
	entity := r.PathValue("type")
	if !vndb.KnownType(entity) {
		fail(w, http.StatusNotFound, fmt.Sprintf("unknown type %q", entity))
		return
	}
	// Before parsing, or every field would be reported unknown.
	resolver, ok := s.resolvers[entity]
	if !ok {
		fail(w, http.StatusNotImplemented, fmt.Sprintf("%s is not served yet", entity))
		return
	}

	req, err := query.Parse(s.cat, resolver.Registry(), s.limits, r)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	req.TransLang = s.store.TransLang()

	// Bounds the whole request, which may run several queries.
	ctx, cancel := s.withTimeout(r.Context())
	defer cancel()

	// Keyed on the parsed request, so field order doesn't split entries.
	key := cache.Key(s.gen.current(ctx), req.Canonical(entity))
	s.cached(ctx, w, key, entity, func() (any, error) {
		results, total, err := resolver.Resolve(ctx, req)
		if err != nil {
			return nil, err
		}
		out := map[string]any{
			"results": results,
			"count":   total,
			"more":    req.Offset()+len(results) < total,
		}
		if req.Masked {
			if out["withheld"], err = s.withheldOf(ctx, entity, req.Filters["id"]); err != nil {
				return nil, err
			}
		}
		return out, nil
	})
}

// withheldOf is which ids of an id= lookup the mask kept back, so a page can
// say "not shown" rather than "no such thing"; empty for any other request.
func (s *Server) withheldOf(ctx context.Context, entity, raw string) ([]string, error) {
	letter, ok := query.Withholdable(entity)
	if raw == "" || !ok {
		return []string{}, nil
	}
	ids, err := vndb.ParseIDs(entity, raw, s.limits.MaxIDs)
	if err != nil {
		// Already refused as a filter; nothing reaches here.
		return []string{}, nil
	}
	gone, err := s.mask.Withheld(ctx, letter, ids)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(gone))
	for _, id := range ids {
		if gone[id] {
			out = append(out, vndb.FormatID(entity, id))
		}
	}
	return out, nil
}

// facet counts one filter's values under the rest of the request: what each
// choice in that filter's menu would leave. ?values= names the choices.
func (s *Server) facet(w http.ResponseWriter, r *http.Request) {
	entity, name := r.PathValue("type"), r.PathValue("filter")
	resolver, ok := s.resolvers[entity].(query.Faceted)
	if !ok {
		fail(w, http.StatusNotFound, fmt.Sprintf("unknown type %q", entity))
		return
	}
	req, err := query.Parse(s.cat, s.resolvers[entity].Registry(), s.limits, r)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	req.TransLang = s.store.TransLang()
	values := query.SplitValues(req.Filters["values"])
	delete(req.Filters, "values")
	// Enforce MaxFilterNodes on raw input before deduplicating so repeated
	// values cannot bypass the limit via a cache hit.
	if max := s.limits.MaxFilterNodes; max > 0 && len(values) > max {
		fail(w, http.StatusBadRequest, fmt.Sprintf("at most %d values may be counted at once", max))
		return
	}
	// Facet counts ignore the faceted filter's own value; drop it before
	// building the cache key, and sort/dedup values so reordering hits cache
	// and SQL never evaluates duplicate COUNT(*) FILTER expressions.
	delete(req.Filters, name)
	normValues := slices.Clone(values)
	slices.Sort(normValues)
	normValues = slices.Compact(normValues)

	ctx, cancel := s.withTimeout(r.Context())
	defer cancel()

	key := cache.Key(s.gen.current(ctx), "facet", name, strings.Join(normValues, ","), req.Canonical(entity))
	s.cached(ctx, w, key, "facet", func() (any, error) {
		counts, err := resolver.Facet(ctx, req, name, normValues)
		if err != nil {
			return nil, err
		}
		return map[string]any{"counts": counts}, nil
	})
}

// vnStats counts what the visual novels a request matches have in common:
// developers, publishers, people per role and tags, ?top= of each (10).
func (s *Server) vnStats(w http.ResponseWriter, r *http.Request) {
	resolver, ok := s.resolvers[vndb.TypeVN].(*vn.Resolver)
	if !ok {
		fail(w, http.StatusNotImplemented, "vn is not served yet")
		return
	}
	req, err := query.Parse(s.cat, resolver.Registry(), s.limits, r)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	req.TransLang = s.store.TransLang()
	top, ok := s.count(w, req.Filters, "top", 10)
	if !ok {
		return
	}

	ctx, cancel := s.withTimeout(r.Context())
	defer cancel()

	key := cache.Key(s.gen.current(ctx), "stats", strconv.Itoa(top), req.Canonical(vndb.TypeVN))
	s.cached(ctx, w, key, "vn stats", func() (any, error) {
		return resolver.Stats(ctx, req, top)
	})
}

// recommend suggests visual novels alike to ?from= (titles, each with an
// optional weight) and not in ?exclude=, ?limit= of them (24).
func (s *Server) recommend(w http.ResponseWriter, r *http.Request) {
	resolver, ok := s.resolvers[vndb.TypeVN].(*vn.Resolver)
	if !ok {
		fail(w, http.StatusNotImplemented, "vn is not served yet")
		return
	}
	q := r.URL.Query()
	from, err := vn.ParseLiked(q.Get("from"), s.limits.MaxIDs)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	exclude := []int32{}
	if raw := q.Get("exclude"); raw != "" {
		if exclude, err = vndb.ParseIDs(vndb.TypeVN, raw, s.limits.MaxIDs); err != nil {
			fail(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	limit, ok := s.count(w, map[string]string{"limit": q.Get("limit")}, "limit", s.limits.PageSize)
	if !ok {
		return
	}

	ctx, cancel := s.withTimeout(r.Context())
	defer cancel()

	// Canonicalize from & exclude so reordered or spaced equivalents share cache.
	slices.SortFunc(from, func(a, b vn.Liked) int { return cmp.Compare(a.ID, b.ID) })
	fromKey := make([]string, len(from))
	for i, l := range from {
		fromKey[i] = strconv.Itoa(int(l.ID)) + ":" + strconv.FormatFloat(l.Weight, 'g', -1, 64)
	}
	slices.Sort(exclude)
	exclude = slices.Compact(exclude)
	exclKey := make([]string, len(exclude))
	for i, id := range exclude {
		exclKey[i] = strconv.Itoa(int(id))
	}

	key := cache.Key(s.gen.current(ctx), "recommend", strings.Join(fromKey, ","), strings.Join(exclKey, ","), strconv.Itoa(limit))
	s.cached(ctx, w, key, "recommend", func() (any, error) {
		picks, err := resolver.Recommend(ctx, from, exclude, limit)
		if err != nil {
			return nil, err
		}
		return map[string]any{"results": picks}, nil
	})
}

// maxUpdatesBody bounds the JSON body of POST /updates: two MaxIDs=1000 arrays
// of 10-character ids are ~25 KB, so 256 KiB leaves ample headroom.
const maxUpdatesBody = 256 << 10

// updatesHandler serves collection-based update timelines (upcoming, recent,
// newly added) for producers, staff, tags, VNs and traits.
func (s *Server) updatesHandler(w http.ResponseWriter, r *http.Request) {
	if s.updates == nil {
		fail(w, http.StatusNotImplemented, "updates are not served yet")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUpdatesBody)
	var in updates.Input
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(&in); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			fail(w, http.StatusRequestEntityTooLarge, "request body is too large")
			return
		}
		fail(w, http.StatusBadRequest, "invalid request body: "+err.Error())
		return
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		fail(w, http.StatusBadRequest, "invalid request body: trailing data")
		return
	}
	spec, err := updates.Parse(in, s.limits, time.Now().UTC())
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := s.withTimeout(r.Context())
	defer cancel()

	key := cache.Key(s.gen.current(ctx), spec.Canonical(s.limits))
	s.cached(ctx, w, key, "updates", func() (any, error) {
		return s.updates.Resolve(ctx, spec)
	})
}

// count takes a positive whole number out of params (removing it, so a list
// request does not read it as a filter), or fallback when absent; above the
// page size ceiling is refused. False means the reply is already sent.
func (s *Server) count(w http.ResponseWriter, params map[string]string, name string, fallback int) (int, bool) {
	raw, given := params[name]
	delete(params, name)
	if !given || raw == "" {
		return fallback, true
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		fail(w, http.StatusBadRequest, name+" must be a positive number")
		return 0, false
	}
	if max := s.limits.MaxPageSize; max > 0 && n > max {
		fail(w, http.StatusBadRequest, fmt.Sprintf("%s may not exceed %d", name, max))
		return 0, false
	}
	return n, true
}

func (s *Server) relationGraph(w http.ResponseWriter, r *http.Request) {
	resolver, ok := s.resolvers[vndb.TypeVN].(*vn.Resolver)
	if !ok {
		fail(w, http.StatusNotImplemented, "vn is not served yet")
		return
	}

	depth := s.cfg.GraphDepth
	if raw := r.URL.Query().Get("depth"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			fail(w, http.StatusBadRequest, "depth must be a positive number")
			return
		}
		depth = n
	}

	unofficial := false
	if raw := r.URL.Query().Get("unofficial"); raw != "" {
		switch raw {
		case "true", "1":
			unofficial = true
		case "false", "0":
			unofficial = false
		default:
			fail(w, http.StatusBadRequest, "unofficial must be true or false")
			return
		}
	}

	ctx, cancel := s.withTimeout(r.Context())
	defer cancel()

	opts := vn.GraphOpts{
		Depth:      depth,
		MaxDepth:   s.cfg.MaxGraphDepth,
		MaxNodes:   s.cfg.MaxGraphNodes,
		Unofficial: unofficial,
	}
	key := cache.Key(s.gen.current(ctx), "graph", r.PathValue("id"),
		strconv.Itoa(opts.Depth), strconv.Itoa(opts.MaxDepth), strconv.Itoa(opts.MaxNodes),
		strconv.FormatBool(opts.Unofficial))
	s.cached(ctx, w, key, "relation graph", func() (any, error) {
		return resolver.RelationGraph(ctx, r.PathValue("id"), opts)
	})
}

// fields lists one type's fields; a fragment names its target type rather
// than inlining it (the graph has cycles).
func (s *Server) fields(w http.ResponseWriter, r *http.Request) {
	entity := r.PathValue("type")
	resolver, ok := s.resolvers[entity]
	if !ok {
		fail(w, http.StatusNotFound, fmt.Sprintf("unknown type %q", entity))
		return
	}

	out := map[string]any{}
	for name, def := range resolver.Registry() {
		field := map[string]any{"kind": "column"}
		if def.Kind == query.Fragment {
			field["kind"] = "fragment"
			field["expected"] = def.Num
			if def.Target != "" {
				field["target"] = def.Target
			}
			if len(def.Subfields) > 0 {
				field["subfields"] = def.Subfields
			}
			if len(def.Edge) > 0 {
				field["edge"] = def.Edge
			}
		}
		out[name] = field
	}
	// 0 (no ceiling) is reported as null.
	var maxDepth any
	if s.limits.MaxFieldDepth > 0 {
		maxDepth = s.limits.MaxFieldDepth
	}
	respond(w, http.StatusOK, map[string]any{
		"type":      entity,
		"max_depth": maxDepth,
		"fields":    out,
	})
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	g, err := s.store.Describe(r.Context(), db.SchemaLive)
	if err != nil || g == nil {
		fail(w, http.StatusServiceUnavailable, "no live generation")
		return
	}
	respond(w, http.StatusOK, map[string]any{"status": "ok", "generation": g.Code})
}

func (s *Server) generation(w http.ResponseWriter, r *http.Request) {
	g, err := s.store.Describe(r.Context(), db.SchemaLive)
	if err != nil || g == nil {
		fail(w, http.StatusServiceUnavailable, "no live generation")
		return
	}
	respond(w, http.StatusOK, map[string]any{
		"code":         g.Code,
		"published_at": g.PublishedAt,
		"imported_at":  g.FinishedAt,
	})
}

// extlinks lists the link sites the extlink filter accepts, with labels and
// the types each appears on.
func (s *Server) extlinks(w http.ResponseWriter, r *http.Request) {
	respond(w, http.StatusOK, map[string]any{"results": vndb.Sites()})
}

// textNotBuilt reports a query that reached for search_text in a generation
// that has none yet.
func textNotBuilt(err error) bool {
	var pg *pgconn.PgError
	const undefinedTable = "42P01"
	return errors.As(err, &pg) && pg.Code == undefinedTable && strings.Contains(pg.Message, "search_text")
}

// statusClientClosed is nginx's code for a request the client gave up on.
// Nobody reads it; it keeps the access log from calling that a server error.
const statusClientClosed = 499

// cached answers from the response cache when it can; otherwise it runs
// compute, stores the encoded result and answers with it. A client error is a
// 400 with its message, a timeout a 504; anything else is logged and reported
// as a bare 500.
func (s *Server) cached(ctx context.Context, w http.ResponseWriter, key, what string, compute func() (any, error)) {
	if body, ok := s.cache.Get(ctx, key); ok {
		w.Header().Set("X-Cache", "hit")
		writeJSON(w, http.StatusOK, body)
		return
	}
	value, err := compute()
	switch {
	case err == nil:
	case query.IsClientError(err):
		fail(w, http.StatusBadRequest, err.Error())
		return
	case errors.Is(err, context.Canceled):
		// e.g. a newer live count in the builder replaced this one.
		s.log.Info("request abandoned", "what", what)
		w.WriteHeader(statusClientClosed)
		return
	case errors.Is(err, context.DeadlineExceeded):
		s.log.Warn("request timed out", "what", what, "limit", s.cfg.RequestTimeout)
		fail(w, http.StatusGatewayTimeout, "that took too long; try narrowing it")
		return
	case textNotBuilt(err):
		// A generation from before the description index; serve builds it on
		// start, and every import brings one.
		s.log.Warn("description index not built yet", "what", what)
		fail(w, http.StatusServiceUnavailable, "searching descriptions is not ready yet; try again in a minute")
		return
	default:
		s.log.Error("request failed", "what", what, "err", err)
		fail(w, http.StatusInternalServerError, "query failed")
		return
	}
	body, err := json.Marshal(value)
	if err != nil {
		s.log.Error("encode failed", "what", what, "err", err)
		fail(w, http.StatusInternalServerError, "query failed")
		return
	}
	s.remember(ctx, key, body)
	w.Header().Set("X-Cache", "miss")
	writeJSON(w, http.StatusOK, body)
}

// remember caches a response unless it is too big; with ceilings off one huge
// response could evict everything else.
func (s *Server) remember(ctx context.Context, key string, body []byte) {
	if s.cfg.CacheMaxEntry > 0 && len(body) > s.cfg.CacheMaxEntry {
		return
	}
	s.cache.Set(ctx, key, body)
}

// writeJSON sends an already-encoded body, which is what the cache holds.
func writeJSON(w http.ResponseWriter, status int, body []byte) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func respond(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	// Headers are sent; a failure here is a broken pipe.
	_ = json.NewEncoder(w).Encode(body)
}

func fail(w http.ResponseWriter, status int, message string) {
	respond(w, status, map[string]string{"error": message})
}

// withTimeout bounds a request unless the timeout is switched off.
func (s *Server) withTimeout(ctx context.Context) (context.Context, context.CancelFunc) {
	if s.cfg.RequestTimeout <= 0 {
		return context.WithCancel(ctx)
	}
	return context.WithTimeout(ctx, s.cfg.RequestTimeout)
}
