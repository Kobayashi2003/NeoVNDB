package img

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestParseRef(t *testing.T) {
	ok := []struct {
		path string
		want Ref
	}{
		{"cv/12/79412.jpg", Ref{"cv", 79412}},
		{"/ch/94/129494.jpg", Ref{"ch", 129494}},
		{"sf/90/190.jpg", Ref{"sf", 190}},
		{"st/90/190.jpg", Ref{"st", 190}},
		{"cv/03/3.jpg", Ref{"cv", 3}},
	}
	for _, c := range ok {
		got, err := ParseRef(c.path)
		if err != nil {
			t.Errorf("ParseRef(%q) = %v", c.path, err)
		} else if got != c.want {
			t.Errorf("ParseRef(%q) = %v, want %v", c.path, got, c.want)
		}
	}

	bad := []string{
		"",
		"cv/12",
		"cv/12/79412.png",
		"xx/12/79412.jpg",   // not a kind vndb serves
		"cv/13/79412.jpg",   // shard disagrees with the number
		"cv/12/abc.jpg",     //
		"cv/12/0.jpg",       // there is no image zero
		"cv/12/-5.jpg",      //
		"cv/12/79412.jpg/x", // extra segment
		"cv/3/3.jpg",        // single-digit shard bypasses edge cache
		"cv/03/003.jpg",     // leading zeros bypass edge cache
		"cv/03/+3.jpg",      // signed number bypasses edge cache
	}
	for _, path := range bad {
		if got, err := ParseRef(path); err == nil {
			t.Errorf("ParseRef(%q) = %v, want an error", path, got)
		}
	}
}

func TestShardMatchesUpstream(t *testing.T) {
	// The path this package builds and the one vndb.ImageURL hands the
	// frontend have to agree, or a rewritten URL points at nothing. Both take
	// the last two digits; this pins the rule on this side.
	for _, c := range []struct {
		ref   Ref
		shard int32
	}{
		{Ref{"cv", 20339}, 39},
		{Ref{"cv", 79412}, 12},
		{Ref{"sf", 190}, 90},
		{Ref{"ch", 129494}, 94},
		{Ref{"cv", 3}, 3},
	} {
		if got := c.ref.Shard(); got != c.shard {
			t.Errorf("%v.Shard() = %d, want %d", c.ref, got, c.shard)
		}
	}
}

func TestStoreWriteIsAtomic(t *testing.T) {
	store := NewStore(t.TempDir())
	ref := Ref{"cv", 79412}

	if _, err := store.Read(ref); err != ErrMissing {
		t.Fatalf("reading an absent image = %v, want ErrMissing", err)
	}
	if err := store.Write(ref, []byte("hello")); err != nil {
		t.Fatal(err)
	}
	got, err := store.Read(ref)
	if err != nil || string(got) != "hello" {
		t.Fatalf("Read = %q, %v", got, err)
	}

	// Nothing may be left behind for a file server to trip over.
	dir := filepath.Dir(store.Path(ref))
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "79412.jpg" {
		names := []string{}
		for _, e := range entries {
			names = append(names, e.Name())
		}
		t.Errorf("directory holds %v, want only the image", names)
	}
}

func TestFlightCollapsesConcurrentWork(t *testing.T) {
	const callers = 20

	f := newFlight()
	var mu sync.Mutex
	var runs int
	release := make(chan struct{})

	// A flight only collapses callers that overlap, so every caller has to be
	// inside Do before the one holding the key is allowed to finish. Entry is
	// signalled before the call and then given a moment: the last step between
	// the signal and taking the lock is a few instructions, and the wait is
	// four orders of magnitude longer than that.
	var entered, done sync.WaitGroup
	entered.Add(callers)
	done.Add(callers)

	results := make([][]byte, callers)
	for i := range callers {
		go func() {
			defer done.Done()
			entered.Done()
			results[i], _ = f.Do("cv/1@256", func() ([]byte, error) {
				mu.Lock()
				runs++
				mu.Unlock()
				<-release
				return []byte("done"), nil
			})
		}()
	}
	entered.Wait()
	time.Sleep(50 * time.Millisecond)
	close(release)
	done.Wait()

	if runs != 1 {
		t.Errorf("the work ran %d times, want once", runs)
	}
	for i, got := range results {
		if string(got) != "done" {
			t.Errorf("caller %d got %q, want the shared answer", i, got)
		}
	}
}

func TestFlightRunsAgainAfterTheFirstFinished(t *testing.T) {
	// Collapsing is about overlap, not about caching: a second ask once the
	// first is done has to do the work again, or a failed fetch would be
	// remembered forever.
	f := newFlight()
	runs := 0
	work := func() ([]byte, error) {
		runs++
		return nil, nil
	}
	_, _ = f.Do("cv/1@256", work)
	_, _ = f.Do("cv/1@256", work)
	if runs != 2 {
		t.Errorf("the work ran %d times, want twice", runs)
	}
}

// jpegOf builds a JPEG of the given size with enough variation that it does
// not compress to nothing.
func jpegOf(t *testing.T, w, h int) []byte {
	t.Helper()
	src := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			src.Set(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: uint8(x ^ y), A: 255})
		}
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, src, nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestFlightSurvivesAPanic(t *testing.T) {
	// A decoder tripping over a malformed file must not strand the readers
	// waiting on it, nor leave the key held so that every later request for
	// the same image waits forever too.
	f := newFlight()
	release := make(chan struct{})

	var waiter sync.WaitGroup
	waiter.Add(1)
	var waited error
	go func() {
		defer waiter.Done()
		<-release
		_, waited = f.Do("cv/1", func() ([]byte, error) {
			t.Error("a waiter ran the work itself")
			return nil, nil
		})
	}()

	_, err := f.Do("cv/1", func() ([]byte, error) {
		close(release)
		// Give the waiter a moment to arrive before this unwinds.
		time.Sleep(30 * time.Millisecond)
		panic("malformed image")
	})
	if err == nil {
		t.Error("the caller that panicked got no error")
	}
	waiter.Wait()
	_ = waited

	// The key must be free again.
	done := make(chan struct{})
	go func() {
		_, _ = f.Do("cv/1", func() ([]byte, error) { return []byte("fine"), nil })
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("the key stayed held after a panic")
	}
}

func TestFlightContextCancellationIsolation(t *testing.T) {
	t.Run("leader cancelling does not abort shared work for remaining waiter", func(t *testing.T) {
		f := newFlight()
		started := make(chan struct{})
		release := make(chan struct{})
		workCancelled := make(chan struct{}, 1)

		leaderCtx, cancelLeader := context.WithCancel(context.Background())
		leaderDone := make(chan error, 1)
		go func() {
			_, err := f.DoContext(leaderCtx, "cv/10", func(workCtx context.Context) ([]byte, error) {
				close(started)
				select {
				case <-release:
					return []byte("ok"), nil
				case <-workCtx.Done():
					workCancelled <- struct{}{}
					return nil, workCtx.Err()
				}
			})
			leaderDone <- err
		}()
		<-started

		waiterDone := make(chan struct {
			data []byte
			err  error
		}, 1)
		go func() {
			b, err := f.DoContext(context.Background(), "cv/10", func(context.Context) ([]byte, error) {
				t.Error("waiter must not start a duplicate fetch")
				return nil, nil
			})
			waiterDone <- struct {
				data []byte
				err  error
			}{b, err}
		}()
		for deadline := time.Now().Add(2 * time.Second); f.waiters("cv/10") != 1; time.Sleep(time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatal("waiter did not join flight")
			}
		}

		// Cancel leader: leader exits immediately, shared work stays alive for waiter.
		cancelLeader()
		if err := <-leaderDone; !errors.Is(err, context.Canceled) {
			t.Fatalf("leader err = %v, want context.Canceled", err)
		}
		close(release)
		got := <-waiterDone
		if got.err != nil || string(got.data) != "ok" {
			t.Fatalf("waiter got (%q, %v), want (\"ok\", nil)", got.data, got.err)
		}
		select {
		case <-workCancelled:
			t.Fatal("shared work was cancelled while a waiter remained")
		default:
		}
		f.Wait()
	})

	t.Run("waiter cancelling returns immediately without blocking on leader", func(t *testing.T) {
		f := newFlight()
		started := make(chan struct{})
		release := make(chan struct{})

		leaderDone := make(chan error, 1)
		go func() {
			_, err := f.DoContext(context.Background(), "cv/11", func(context.Context) ([]byte, error) {
				close(started)
				<-release
				return []byte("ok"), nil
			})
			leaderDone <- err
		}()
		<-started

		waiterCtx, cancelWaiter := context.WithCancel(context.Background())
		waiterDone := make(chan error, 1)
		go func() {
			_, err := f.DoContext(waiterCtx, "cv/11", func(context.Context) ([]byte, error) {
				return nil, nil
			})
			waiterDone <- err
		}()
		for deadline := time.Now().Add(2 * time.Second); f.waiters("cv/11") != 1; time.Sleep(time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatal("waiter did not join flight")
			}
		}

		cancelWaiter()
		select {
		case err := <-waiterDone:
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("waiter err = %v, want context.Canceled", err)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("waiter blocked after its context was cancelled")
		}
		close(release)
		if err := <-leaderDone; err != nil {
			t.Fatalf("leader err = %v", err)
		}
		f.Wait()
	})

	t.Run("sole caller cancelling aborts work and evicts key immediately", func(t *testing.T) {
		f := newFlight()
		started := make(chan struct{})
		aborted := make(chan struct{})
		unblockStale := make(chan struct{})

		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error, 1)
		go func() {
			_, err := f.DoContext(ctx, "cv/12", func(workCtx context.Context) ([]byte, error) {
				close(started)
				<-workCtx.Done()
				close(aborted)
				<-unblockStale
				return nil, workCtx.Err()
			})
			done <- err
		}()
		<-started
		cancel()
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Fatalf("sole caller err = %v, want context.Canceled", err)
		}
		<-aborted

		// Even before the cancelled worker finishes unwinding, a fresh caller
		// must get a new flight rather than joining the dead one.
		b, err := f.DoContext(context.Background(), "cv/12", func(context.Context) ([]byte, error) {
			return []byte("fresh"), nil
		})
		if err != nil || string(b) != "fresh" {
			t.Fatalf("fresh caller got (%q, %v), want (\"fresh\", nil)", b, err)
		}
		close(unblockStale)
		f.Wait()
	})
}
