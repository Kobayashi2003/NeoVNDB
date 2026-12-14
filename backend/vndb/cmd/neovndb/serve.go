package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/kobayashi/neovndb/internal/admin"
	"github.com/kobayashi/neovndb/internal/api"
	"github.com/kobayashi/neovndb/internal/db"
	"github.com/kobayashi/neovndb/internal/listen"
	"github.com/kobayashi/neovndb/internal/schedule"
	"github.com/kobayashi/neovndb/internal/settings"
)

func runServe(ctx context.Context, args []string) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	addr := fs.String("addr", "", "override the listen address")
	if err := fs.Parse(args); err != nil {
		return err
	}

	cfg, live, store, err := openLive(ctx)
	if err != nil {
		return err
	}
	defer store.Close()

	log := newLog()
	if g, err := store.Describe(ctx, db.SchemaLive); err == nil && g != nil {
		log.Info("serving", "generation", g.Code)
	} else {
		log.Warn("no live generation; every query will fail until an import is promoted")
	}
	// A generation imported by an older version lacks what search now reads:
	// the view at once, the description index behind it (half a minute, and
	// description= answers 503 meanwhile). The next import brings both anyway.
	if err := store.EnsureSearchLabels(ctx); err != nil {
		log.Error("giving the live generation search_labels", "err", err)
	}
	if *addr != "" {
		var err error
		if cfg.Host, cfg.Port, err = splitAddr(*addr, cfg.Host, cfg.Port); err != nil {
			return err
		}
	}

	bgCtx, stopBG := context.WithCancel(ctx)
	var bg sync.WaitGroup
	var update *admin.Job
	defer func() {
		stopBG()
		waitTimeout(cfg.ShutdownTimeout, func() {
			bg.Wait()
			if update != nil {
				update.Wait()
			}
		})
	}()

	bg.Add(1)
	go func() {
		defer bg.Done()
		// Only a serve that keeps the mirror builds into it: one with updates
		// off (the deployment e2e's, beside the real one on the same
		// database) leaves that to the one that does.
		if live.Get().UpdateEvery == 0 {
			return
		}
		if has, err := store.HasSearchText(bgCtx); err != nil || has {
			return
		}
		log.Info("building the live generation's description index")
		err := store.Exclusive(bgCtx, db.ImportLock, func() error { return store.BuildSearchText(bgCtx) })
		switch {
		case err == nil:
			log.Info("description index built")
		case errors.Is(err, db.ErrBusy):
			log.Info("description index left to the import that is running")
		case bgCtx.Err() == nil:
			log.Error("building the description index", "err", err)
		}
	}()

	// One job for the schedule and the admin page's button, so the two never
	// run at once and the page shows either. Each run takes the settings in
	// force when it starts.
	update = admin.NewJob(func(ctx context.Context, out io.Writer) (any, error) {
		return nil, updateOnce(ctx, out, live.Get().Apply(cfg), store, false)
	})
	live.Watch(func(settings.Serve) { update.Replan() })
	plan := func() schedule.Plan {
		s := live.Get()
		return schedule.Plan{First: cfg.UpdateFirstAfter, Every: time.Duration(s.UpdateEvery), Retry: time.Duration(s.UpdateRetryAfter)}
	}
	bg.Add(1)
	go func() {
		defer bg.Done()
		update.Schedule(bgCtx, plan, func(err error) bool {
			switch {
			case errors.Is(err, admin.ErrRunning), errors.Is(err, db.ErrBusy):
				log.Info("scheduled update skipped: an import is already running")
			case errors.Is(err, errUpstream):
				// Only this is worth retrying soon: a refused or failed import
				// would fail the same way again an hour later.
				log.Warn("scheduled update: upstream unreachable", "retry after", plan().Retry, "err", err)
				return true
			default:
				log.Error("scheduled update", "err", err)
			}
			return false
		})
	}()

	srv, err := api.NewServer(bgCtx, store, log, cfg, func() bool { return live.Get().AllAges })
	if err != nil {
		return err
	}
	defer srv.Close()

	adminRoutes := http.NewCrossOriginProtection().Handler(
		admin.NewMirror(bgCtx, store, cfg, live, log, update).Routes(),
	)
	return listen.Serve(ctx, &http.Server{
		Addr:              cfg.Addr(),
		Handler:           srv.Routes(adminRoutes),
		ReadHeaderTimeout: cfg.ReadHeaderTimeout,
		IdleTimeout:       60 * time.Second,
	}, cfg.ShutdownTimeout, log)
}

func waitTimeout(limit time.Duration, wait func()) {
	done := make(chan struct{})
	go func() {
		wait()
		close(done)
	}()
	if limit <= 0 {
		<-done
		return
	}
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case <-done:
	case <-timer.C:
	}
}

// splitAddr applies a -addr override onto the configured host and port. A bare
// port (":6000") keeps the configured host.
func splitAddr(addr, host string, port int) (string, int, error) {
	h, p, err := net.SplitHostPort(addr)
	if err != nil {
		return "", 0, fmt.Errorf("invalid --addr %q: %w", addr, err)
	}
	if h != "" {
		host = h
	}
	n, err := strconv.Atoi(p)
	if err != nil || n < 1 || n > 65535 {
		return "", 0, fmt.Errorf("invalid --addr port %q", p)
	}
	return host, n, nil
}
