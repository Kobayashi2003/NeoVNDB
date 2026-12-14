// Package api serves the read-only HTTP surface. It owns routing and the JSON
// envelope; the answer to any query comes from a per-type resolver.
package api

import (
	"context"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/kobayashi/neovndb/internal/api/character"
	"github.com/kobayashi/neovndb/internal/api/producer"
	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/api/release"
	"github.com/kobayashi/neovndb/internal/api/staff"
	"github.com/kobayashi/neovndb/internal/api/tag"
	"github.com/kobayashi/neovndb/internal/api/trait"
	"github.com/kobayashi/neovndb/internal/api/updates"
	"github.com/kobayashi/neovndb/internal/api/vn"
	"github.com/kobayashi/neovndb/internal/cache"
	"github.com/kobayashi/neovndb/internal/config"
	"github.com/kobayashi/neovndb/internal/db"
	"github.com/kobayashi/neovndb/internal/vndb"
)

type Server struct {
	store     *db.Store
	log       *slog.Logger
	cfg       *config.Config
	limits    query.Limits
	cat       *query.Catalog
	resolvers map[string]query.Resolver
	updates   *updates.Resolver

	cache cache.Cache
	gen   *generations
	site  *siteStats
	mask  *masking
	// The process's context, for work that outlives a request.
	base   context.Context
	cancel context.CancelFunc
	bg     sync.WaitGroup
}

// allAges reports the administrator's switch that masks every reader, not
// only guests; it is read on each request, so a change applies at once.
func NewServer(ctx context.Context, store *db.Store, log *slog.Logger, cfg *config.Config,
	allAges func() bool) (*Server, error) {
	responses, err := newCache(ctx, cfg)
	if err != nil {
		return nil, err
	}
	log.Info("response cache", "backend", responses.Name(), "ttl", cfg.CacheTTL)

	cat, resolvers, err := newCatalog(store)
	if err != nil {
		_ = responses.Close()
		return nil, err
	}

	base, cancel := context.WithCancel(ctx)
	s := &Server{
		store: store, log: log, cfg: cfg,
		limits: query.Limits{
			PageSize:       cfg.PageSize,
			MaxPageSize:    cfg.MaxPageSize,
			MaxIDs:         cfg.MaxIDs,
			MaxFieldDepth:  cfg.MaxFieldDepth,
			MaxCost:        cfg.MaxCost,
			MaxSearchTerms: cfg.MaxSearchTerms,
			MaxFilterNodes: cfg.MaxFilterNodes,

			MaxRelationDepth: cfg.MaxRelationDepth,
		},
		cat: cat, resolvers: resolvers,
		updates: updates.New(store),
		cache:   responses,
		gen:     &generations{store: store},
		site:    &siteStats{bodies: map[string][]byte{}},
		mask:    &masking{store: store, allAges: allAges},
		base:    base,
		cancel:  cancel,
	}
	s.bg.Add(1)
	go func() {
		defer s.bg.Done()
		s.keepSiteStats(base)
	}()
	return s, nil
}

// newCatalog builds every type first and registers them second; see
// query.Catalog for why they cannot reference each other directly.
func newCatalog(store *db.Store) (*query.Catalog, map[string]query.Resolver, error) {
	cat := query.NewCatalog()
	resolvers := map[string]query.Resolver{
		vndb.TypeVN:        vn.New(store, cat),
		vndb.TypeRelease:   release.New(store, cat),
		vndb.TypeCharacter: character.New(store, cat),
		vndb.TypeProducer:  producer.New(store, cat),
		vndb.TypeStaff:     staff.New(store, cat),
		vndb.TypeTag:       tag.New(store, cat),
		vndb.TypeTrait:     trait.New(store, cat),
	}
	for name, r := range resolvers {
		cat.Put(name, r.(query.Nested))
	}
	return cat, resolvers, cat.Check()
}

// Routes is the API; admin, when given, answers under /admin/, which only the
// edge's administrator check lets anyone reach.
func (s *Server) Routes(admin http.Handler) http.Handler {
	mux := http.NewServeMux()
	if admin != nil {
		mux.Handle("/admin/", admin)
	}
	mux.HandleFunc("GET /health", s.health)
	mux.HandleFunc("GET /meta/generation", s.generation)
	mux.HandleFunc("GET /meta/viewer", s.viewerHandler)
	mux.HandleFunc("GET /meta/fields/{type}", s.fields)
	mux.HandleFunc("GET /meta/extlinks", s.extlinks)
	mux.HandleFunc("GET /meta/openapi", s.openapi)
	// The graph returns a graph rather than a page of rows, so it has its own
	// route instead of being a filter on the unified endpoint.
	mux.HandleFunc("GET /vn/{id}/relations", s.relationGraph)
	mux.HandleFunc("GET /facets/{type}/{filter}", s.facet)
	// Aggregates over a set of visual novels, for the reader's dashboard.
	mux.HandleFunc("GET /stats/vn", s.vnStats)
	// The whole mirror counted, for the public statistics page.
	mux.HandleFunc("GET /stats", s.siteStatsHandler)
	mux.HandleFunc("GET /recommend/vn", s.recommend)
	// Collection-based update timelines; POST so large source/exclude id lists
	// never hit proxy URL length ceilings.
	mux.HandleFunc("POST /updates", s.updatesHandler)
	mux.HandleFunc("GET /{type}", s.query)
	return logging(s.log, recovering(s.log, s.masked(mux)))
}

// Close stops background tasks (bounded by ShutdownTimeout when set) and
// releases what the server owns; the store is the caller's.
func (s *Server) Close() error {
	if s.cancel != nil {
		s.cancel()
	}
	done := make(chan struct{})
	go func() {
		s.bg.Wait()
		close(done)
	}()
	if limit := s.cfg.ShutdownTimeout; limit > 0 {
		timer := time.NewTimer(limit)
		select {
		case <-done:
		case <-timer.C:
		}
		timer.Stop()
	} else {
		<-done
	}
	return s.cache.Close()
}
