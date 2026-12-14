// Package admin is what an administrator reaches through the edge's /admin
// routes: the state of the mirror and its scheduled work, buttons for that
// work, and the translation corpus. Nothing here checks who is asking; the
// edge lets only administrators through (see edge/Caddyfile.snippet).
package admin

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime/debug"
	"sync"
	"time"

	"github.com/kobayashi/neovndb/internal/schedule"
)

// ErrRunning means the job is already running; nothing was started.
var ErrRunning = errors.New("already running")

// tailLines is how much of a run's output the admin page sees.
const tailLines = 200

// A Job is long work that runs one at a time, on a schedule or on request,
// and remembers how its last run went.
type Job struct {
	run func(ctx context.Context, out io.Writer) (any, error)
	// Replan's signal to the schedule; one pending is enough.
	replan chan struct{}

	mu    sync.Mutex
	state JobState
	done  chan struct{}
}

// JobState is a job as the admin page shows it.
type JobState struct {
	Running    bool       `json:"running"`
	StartedAt  *time.Time `json:"started_at"`
	FinishedAt *time.Time `json:"finished_at"`
	Error      string     `json:"error,omitempty"`
	// What the last finished run reported, if the job reports anything.
	Result any `json:"result,omitempty"`
	// When the schedule runs it next; nil when it is not scheduled.
	NextAt *time.Time `json:"next_at"`
	// The tail of the current run's output, or the last one's.
	Output []string `json:"output"`
}

// NewJob wraps run, whose output also goes to stdout, as it did before.
func NewJob(run func(ctx context.Context, out io.Writer) (any, error)) *Job {
	return &Job{run: run, replan: make(chan struct{}, 1), state: JobState{Output: []string{}}}
}

// Run runs the job now and waits for it, or returns ErrRunning.
func (j *Job) Run(ctx context.Context) (err error) {
	if !j.begin() {
		return ErrRunning
	}
	return j.exec(ctx)
}

// Start runs the job in the background under ctx, which should outlive the
// request asking for it. False means it was already running.
func (j *Job) Start(ctx context.Context) bool {
	if !j.begin() {
		return false
	}
	go func() {
		_ = j.exec(ctx)
	}()
	return true
}

// Wait blocks until any active Run or Start execution finishes.
func (j *Job) Wait() {
	j.mu.Lock()
	done := j.done
	j.mu.Unlock()
	if done != nil {
		<-done
	}
}

func (j *Job) exec(ctx context.Context) (err error) {
	buf := &lines{job: j}
	var result any
	defer func() {
		if v := recover(); v != nil {
			err = fmt.Errorf("panic: %v", v)
			_, _ = fmt.Fprintf(os.Stderr, "admin job panic: %v\n%s\n", v, debug.Stack())
		}
		buf.flush()
		j.end(result, err)
	}()
	result, err = j.run(ctx, io.MultiWriter(os.Stdout, buf))
	return err
}

func (j *Job) begin() bool {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.state.Running {
		return false
	}
	now := time.Now()
	j.state.Running, j.state.StartedAt, j.state.FinishedAt = true, &now, nil
	j.state.Error, j.state.Output = "", []string{}
	j.done = make(chan struct{})
	return true
}

func (j *Job) end(result any, err error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	now := time.Now()
	j.state.Running, j.state.FinishedAt = false, &now
	// A run that got nowhere has nothing to report and keeps the last report:
	// an empty one in its place would read as the last run's findings.
	if result != nil {
		j.state.Result = result
	}
	if err != nil {
		j.state.Error = err.Error()
	}
	if j.done != nil {
		close(j.done)
		j.done = nil
	}
}

// Schedule runs the job on plan's timetable (see schedule.Every) and keeps
// NextAt in step with it. failed, when given, sees each failed run's error (to
// log it) and says whether it is worth trying again after the plan's retry
// rather than a whole interval. A run refused because one is already going
// counts as a failure like any other.
func (j *Job) Schedule(ctx context.Context, plan func() schedule.Plan, failed func(error) bool) {
	schedule.Every(ctx, plan, j.replan, j.setNext, func(ctx context.Context) error {
		err := j.Run(ctx)
		if err != nil && ctx.Err() == nil && failed != nil && failed(err) {
			return err
		}
		return nil
	})
}

// Replan has the schedule read its plan again, after a setting changed.
func (j *Job) Replan() {
	select {
	case j.replan <- struct{}{}:
	default:
	}
}

func (j *Job) setNext(at *time.Time) {
	j.mu.Lock()
	defer j.mu.Unlock()
	j.state.NextAt = at
}

func (j *Job) State() JobState {
	j.mu.Lock()
	defer j.mu.Unlock()
	s := j.state
	s.Output = append([]string{}, j.state.Output...)
	return s
}

// lines keeps the last tailLines complete lines written to it.
type lines struct {
	job     *Job
	partial []byte
}

func (l *lines) Write(p []byte) (int, error) {
	l.job.mu.Lock()
	defer l.job.mu.Unlock()
	l.partial = append(l.partial, p...)
	for {
		i := bytes.IndexByte(l.partial, '\n')
		if i < 0 {
			return len(p), nil
		}
		l.appendLocked(string(bytes.TrimRight(l.partial[:i], "\r")))
		l.partial = l.partial[i+1:]
	}
}

func (l *lines) flush() {
	l.job.mu.Lock()
	defer l.job.mu.Unlock()
	if len(l.partial) == 0 {
		return
	}
	l.appendLocked(string(bytes.TrimRight(l.partial, "\r")))
	l.partial = nil
}

func (l *lines) appendLocked(line string) {
	out := append(l.job.state.Output, line)
	if len(out) > tailLines {
		out = out[len(out)-tailLines:]
	}
	l.job.state.Output = out
}
