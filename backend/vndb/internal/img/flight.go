package img

import (
	"context"
	"fmt"
	"sync"
)

// A flight collapses concurrent work on the same key into one run, so many
// readers opening the same uncached image cause one fetch from vndb. A
// minimal x/sync/singleflight, to avoid a dependency with one caller.
type flight struct {
	mu    sync.Mutex
	calls map[string]*call
	wg    sync.WaitGroup
}

type call struct {
	done  chan struct{}
	bytes []byte
	err   error
	// Callers waiting on this one, so a test can tell one has joined rather
	// than sleep and hope.
	waiting int
	// Active (non-cancelled) callers sharing this flight. The underlying work
	// context is cancelled only when active drops to zero so one caller leaving
	// never aborts a shared fetch for remaining waiters.
	active int
	cancel context.CancelFunc
}

func newFlight() *flight { return &flight{calls: map[string]*call{}} }

// waiters is how many callers wait on the work running for key.
func (f *flight) waiters(key string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	if c, ok := f.calls[key]; ok {
		return c.waiting
	}
	return 0
}

// Wait blocks until all underlying work goroutines have exited.
func (f *flight) Wait() { f.wg.Wait() }

// Do runs fn for the first caller on key and makes every other caller that
// arrives while it runs wait for the same answer.
func (f *flight) Do(key string, fn func() ([]byte, error)) ([]byte, error) {
	return f.DoContext(context.Background(), key, func(context.Context) ([]byte, error) {
		return fn()
	})
}

// DoContext collapses concurrent callers on key while decoupling each caller's
// cancellation from the shared work: a caller whose ctx is cancelled returns
// ctx.Err() at once, and fn's context is cancelled only once every caller
// sharing key has left (evicting key immediately so latecomers start fresh).
func (f *flight) DoContext(ctx context.Context, key string, fn func(context.Context) ([]byte, error)) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}

	f.mu.Lock()
	c, running := f.calls[key]
	if running {
		c.waiting++
		c.active++
		f.mu.Unlock()
	} else {
		workCtx, cancel := context.WithCancel(context.Background())
		c = &call{done: make(chan struct{}), active: 1, cancel: cancel}
		f.calls[key] = c
		f.wg.Add(1)
		f.mu.Unlock()

		go func() {
			defer f.wg.Done()
			// Always release waiters and free key; a panic becomes an error so
			// one bad file can't strand waiters or poison the key for good.
			defer func() {
				if p := recover(); p != nil {
					c.err = fmt.Errorf("recovered while working on %s: %v", key, p)
				}
				cancel()
				f.mu.Lock()
				if f.calls[key] == c {
					delete(f.calls, key)
				}
				f.mu.Unlock()
				close(c.done)
			}()
			c.bytes, c.err = fn(workCtx)
		}()
	}

	select {
	case <-c.done:
		return c.bytes, c.err
	case <-ctx.Done():
		f.mu.Lock()
		c.active--
		if c.active == 0 {
			if f.calls[key] == c {
				delete(f.calls, key)
			}
			c.cancel()
		}
		f.mu.Unlock()
		return nil, ctx.Err()
	}
}
