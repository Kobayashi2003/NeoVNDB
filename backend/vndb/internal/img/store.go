package img

import (
	"errors"
	"fmt"
	"image/jpeg"
	"io"
	"os"
	"path/filepath"
)

// A Store is a directory of images addressed as vndb does (kind, shard,
// number), holding vndb's bytes exactly.
type Store struct{ root string }

func NewStore(root string) *Store { return &Store{root: root} }

// Path is where an image lives. It mirrors the upstream URL exactly, so a
// reverse proxy can answer a hit by serving the file the request names,
// without the process this package runs ever waking up.
func (s *Store) Path(ref Ref) string {
	return filepath.Join(s.root, ref.Kind, fmt.Sprintf("%02d", ref.Shard()), fmt.Sprintf("%d.jpg", ref.Num))
}

func (s *Store) Read(ref Ref) ([]byte, error) {
	b, err := os.ReadFile(s.Path(ref))
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrMissing
	}
	return b, err
}

// ReadIfNarrow returns ref's bytes only when it is already on disk and its
// JPEG header reports a width <= maxWidth, avoiding loading multi-MB wide
// images into memory just to inspect their dimensions.
func (s *Store) ReadIfNarrow(ref Ref, maxWidth int) ([]byte, bool, error) {
	f, err := os.Open(s.Path(ref))
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, ErrMissing
	}
	if err != nil {
		return nil, false, err
	}
	defer f.Close()
	cfg, err := jpeg.DecodeConfig(f)
	if err != nil || cfg.Width > maxWidth {
		return nil, false, err
	}
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return nil, false, err
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, false, err
	}
	return data, true, nil
}

// Write is atomic for readers (temporary file, then rename), since the edge
// serves files straight off disk and could otherwise send a partial one.
func (s *Store) Write(ref Ref, data []byte) error {
	path := s.Path(ref)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}

	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())

	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	// CreateTemp uses 0600; make mirrored files readable when the edge runs as
	// a separate OS user (e.g. Caddy file_server on Linux).
	if err := tmp.Chmod(0o644); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// ReadFrom stores what the reader gives, refusing anything longer than max.
// The limit is on the body rather than on a declared length because an
// upstream that lies about Content-Length would otherwise fill the disk.
func (s *Store) ReadFrom(ref Ref, r io.Reader, max int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > max {
		return nil, fmt.Errorf("image is larger than %d bytes", max)
	}
	return data, s.Write(ref, data)
}

var ErrMissing = errors.New("not in the store")
