package admin

import (
	"context"
	"errors"
	"fmt"
	"io"
	"sync/atomic"
	"testing"
	"time"

	"github.com/kobayashi/neovndb/internal/schedule"
)

func TestJobRunsOneAtATime(t *testing.T) {
	release := make(chan struct{})
	started := make(chan struct{})
	j := NewJob(func(ctx context.Context, out io.Writer) (any, error) {
		fmt.Fprintln(out, "first line")
		fmt.Fprint(out, "second ")
		fmt.Fprintln(out, "line")
		close(started)
		<-release
		return 3, errors.New("upstream gone")
	})

	if !j.Start(context.Background()) {
		t.Fatal("did not start")
	}
	<-started
	if j.Start(context.Background()) {
		t.Error("a second run started while the first was going")
	}
	if err := j.Run(context.Background()); !errors.Is(err, ErrRunning) {
		t.Errorf("Run during a run: %v, want ErrRunning", err)
	}
	if s := j.State(); !s.Running || len(s.Output) != 2 || s.Output[1] != "second line" {
		t.Errorf("while running: %+v", s)
	}

	close(release)
	for deadline := time.Now().Add(5 * time.Second); j.State().Running; time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the run did not finish once released")
		}
	}
	s := j.State()
	if s.Error != "upstream gone" || s.Result != 3 || s.FinishedAt == nil {
		t.Errorf("after the run: %+v", s)
	}
}

// A run that got nowhere (a crawl with no database) keeps the last report on
// the page, beside its own error, rather than an empty one.
func TestJobKeepsTheLastReport(t *testing.T) {
	reachable := true
	j := NewJob(func(context.Context, io.Writer) (any, error) {
		if reachable {
			return 7, nil
		}
		return nil, errors.New("no database")
	})
	_ = j.Run(context.Background())
	reachable = false
	_ = j.Run(context.Background())
	if s := j.State(); s.Result != 7 || s.Error != "no database" {
		t.Errorf("after a run that got nowhere: result %v, error %q", s.Result, s.Error)
	}
}

func TestJobKeepsTheTail(t *testing.T) {
	j := NewJob(func(ctx context.Context, out io.Writer) (any, error) {
		for i := range tailLines + 5 {
			fmt.Fprintf(out, "line %d\n", i)
		}
		return nil, nil
	})
	if err := j.Run(context.Background()); err != nil {
		t.Fatal(err)
	}
	out := j.State().Output
	if len(out) != tailLines || out[0] != "line 5" {
		t.Errorf("%d lines from %q", len(out), out[0])
	}
}

// A failure the caller calls passing comes back after retry; a success waits
// the interval, and NextAt says so.
func TestJobSchedule(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var runs atomic.Int32
	j := NewJob(func(ctx context.Context, out io.Writer) (any, error) {
		if runs.Add(1) == 1 {
			return nil, errors.New("unreachable")
		}
		return nil, nil
	})
	done := make(chan struct{})
	go func() {
		plan := func() schedule.Plan { return schedule.Plan{Every: time.Hour, Retry: 20 * time.Millisecond} }
		j.Schedule(ctx, plan, func(error) bool { return true })
		close(done)
	}()

	deadline := time.After(5 * time.Second)
	for {
		s := j.State()
		if runs.Load() == 2 && !s.Running && s.NextAt != nil && time.Until(*s.NextAt) > 30*time.Minute {
			break
		}
		select {
		case <-deadline:
			t.Fatalf("after %d runs: %+v", runs.Load(), s)
		case <-time.After(5 * time.Millisecond):
		}
	}
	cancel()
	<-done
}

func TestJobRecoversPanicsAndFlushesTrailingLine(t *testing.T) {
	j := NewJob(func(ctx context.Context, out io.Writer) (any, error) {
		fmt.Fprint(out, "last line without newline")
		panic("boom")
	})

	// Run recovers cleanly without wedging the job.
	if err := j.Run(context.Background()); err == nil {
		t.Fatal("expected error from panic")
	}
	s := j.State()
	if s.Running || s.FinishedAt == nil || s.Error != "panic: boom" {
		t.Fatalf("after Run panic: %+v", s)
	}
	if len(s.Output) != 1 || s.Output[0] != "last line without newline" {
		t.Fatalf("expected flushed partial line, got %q", s.Output)
	}

	// Start also recovers in its background goroutine and finishes cleanly.
	if !j.Start(context.Background()) {
		t.Fatal("Start refused after Run panic")
	}
	for deadline := time.Now().Add(5 * time.Second); j.State().Running; time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("background job remained wedged after panic")
		}
	}
	if got := j.State().Error; got != "panic: boom" {
		t.Fatalf("after Start panic: error=%q", got)
	}
}
