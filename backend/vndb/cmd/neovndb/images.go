package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"github.com/kobayashi/neovndb/internal/admin"
	"github.com/kobayashi/neovndb/internal/config"
	"github.com/kobayashi/neovndb/internal/db"
	"github.com/kobayashi/neovndb/internal/img"
	"github.com/kobayashi/neovndb/internal/listen"
	"github.com/kobayashi/neovndb/internal/schedule"
	"github.com/kobayashi/neovndb/internal/settings"
)

// runImages serves the image mirror. Serving opens no database: an image
// request names the image it wants, so there is nothing to look up, and this
// process outlives every promote and rollback the API cares about. Only the
// crawl reads the database, for the list of what vndb has, and only while it
// runs; if the database is away, that run is skipped and serving carries on.
func runImages(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("images", flag.ContinueOnError)
	addr := fs.String("addr", "", "override the listen address")
	if err := fs.Parse(args); err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if *addr != "" {
		if cfg.Host, cfg.ImagePort, err = splitAddr(*addr, cfg.Host, cfg.ImagePort); err != nil {
			return err
		}
	}

	live, err := settings.OpenImages(cfg)
	if err != nil {
		return err
	}
	cfg = live.Get().Apply(cfg)

	log := newLog()
	log.Info("mirroring images", "store", cfg.ImageDir, "miss", cfg.ImageMiss)

	bgCtx, stopBG := context.WithCancel(ctx)
	var bg sync.WaitGroup
	var mirror *img.Server
	var crawl *admin.Job
	defer func() {
		stopBG()
		waitTimeout(cfg.ShutdownTimeout, func() {
			bg.Wait()
			if crawl != nil {
				crawl.Wait()
			}
			if mirror != nil {
				mirror.Wait()
			}
		})
	}()

	mirror = img.NewServer(cfg, log)
	mirror.Behind(bgCtx)
	crawler := mirror.Crawler(cfg.ImageCrawlPerRun, cfg.ImageCrawlDelay)
	// The schedule and the admin page's button share one job. Each run takes
	// the settings in force when it starts.
	crawl = admin.NewJob(func(ctx context.Context, _ io.Writer) (any, error) {
		s := live.Get()
		crawler.PerRun, crawler.Delay = s.CrawlPerRun, time.Duration(s.CrawlDelay)
		report, err := crawlOnce(ctx, cfg, crawler, log)
		if report == nil {
			// Not a nil *Report in an any, which the job would take for one.
			return nil, err
		}
		return *report, err
	})
	// Read again rather than taken from the change: two changes close together
	// may tell their watchers out of order, and the last to run must win.
	live.Watch(func(settings.Images) {
		mirror.SetRedirect(live.Get().Miss == "redirect")
		crawl.Replan()
	})
	// crawlOnce logs its own failures; the next run comes on the interval.
	bg.Add(1)
	go func() {
		defer bg.Done()
		crawl.Schedule(bgCtx, func() schedule.Plan {
			return schedule.Plan{First: cfg.ImageCrawlFirstAfter, Every: time.Duration(live.Get().CrawlEvery)}
		}, nil)
	}()

	routes := http.NewServeMux()
	routes.Handle("/", mirror.Routes())
	// Only the edge's administrator check lets anyone reach this.
	routes.Handle("/admin/", http.NewCrossOriginProtection().Handler(
		admin.NewImages(bgCtx, live, log, crawl).Routes(),
	))

	return listen.Serve(ctx, &http.Server{
		Addr:              cfg.ImageAddr(),
		Handler:           loggingImages(log, recoveringImages(log, routes)),
		ReadHeaderTimeout: cfg.ReadHeaderTimeout,
		IdleTimeout:       60 * time.Second,
	}, cfg.ShutdownTimeout, log)
}

type imgRecorder struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (r *imgRecorder) WriteHeader(status int) {
	if !r.wrote {
		r.status = status
		r.wrote = true
	}
	r.ResponseWriter.WriteHeader(status)
}

func (r *imgRecorder) Write(b []byte) (int, error) {
	r.wrote = true
	return r.ResponseWriter.Write(b)
}

func (r *imgRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func recoveringImages(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec, ok := w.(*imgRecorder)
		if !ok {
			rec = &imgRecorder{ResponseWriter: w, status: http.StatusOK}
		}
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				log.Error("panic", "path", r.URL.Path, "value", v, "stack", string(debug.Stack()))
				if !rec.wrote {
					http.Error(rec, "internal error", http.StatusInternalServerError)
				}
			}
		}()
		next.ServeHTTP(rec, r)
	})
}

func loggingImages(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		rec := &imgRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		if rec.status >= 400 || strings.HasPrefix(r.URL.Path, "/admin/") {
			log.Info("request",
				"method", r.Method, "path", r.URL.Path,
				"status", rec.status, "took", time.Since(started).Round(time.Millisecond))
		}
	})
}

// crawlOnce opens the database for the length of one run. With no database
// there is no run, and no report: nil, not an empty one.
func crawlOnce(ctx context.Context, cfg *config.Config, c *img.Crawler, log *slog.Logger) (*img.Report, error) {
	store, err := db.Open(ctx, cfg)
	if err != nil {
		log.Warn("crawl skipped: no database", "err", err)
		return nil, fmt.Errorf("no database: %w", err)
	}
	defer store.Close()
	c.Known = func(ctx context.Context) ([]img.Known, error) {
		rows, err := store.ImageRefs(ctx)
		known := make([]img.Known, len(rows))
		for i, r := range rows {
			known[i] = img.Known{Ref: img.Ref{Kind: r.Kind, Num: r.Num}, Width: int(r.Width)}
		}
		return known, err
	}
	report, err := c.Run(ctx)
	if err != nil && ctx.Err() == nil {
		log.Warn("crawl", "err", err)
	}
	// Do not overwrite the last real report with an all-zero one when the crawl
	// failed before discovering what vndb holds.
	if err != nil && report.Known == 0 {
		return nil, err
	}
	log.Info("crawled", "fetched", report.Fetched, "still missing", report.Left)
	return &report, err
}

// runCrawl is one crawl by hand, e.g. to fill a new mirror: --limit 0 fetches
// everything missing.
func runCrawl(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("crawl", flag.ContinueOnError)
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	live, err := settings.OpenImages(cfg)
	if err != nil {
		return err
	}
	cfg = live.Get().Apply(cfg)
	limit := fs.Int("limit", cfg.ImageCrawlPerRun, "images to fetch; 0 for all")
	if err := fs.Parse(args); err != nil {
		return err
	}
	log := newLog()
	_, err = crawlOnce(ctx, cfg, img.NewServer(cfg, log).Crawler(*limit, cfg.ImageCrawlDelay), log)
	return err
}
