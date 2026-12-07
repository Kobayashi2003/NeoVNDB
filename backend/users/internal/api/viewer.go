package api

import (
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/kobayashi/neovndb-users/internal/auth"
	"github.com/kobayashi/neovndb-users/internal/store"
)

// The edge asks viewer before every read API request that carries a session
// cookie, so a page of results is a dozen lookups; a session found good is
// believed for this long. Session revocation and account deletion explicitly
// evict entries via forgetToken / forgetUser so revoked tokens stop immediately.
const viewerFor = 10 * time.Second

type memberEntry struct {
	userID int32
	until  time.Time
}

// members remembers which session tokens were good, who they belonged to, and
// until when.
type members struct {
	mu      sync.Mutex
	entries map[string]memberEntry
}

func (m *members) good(token string, now time.Time) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.entries[token]
	if ok && now.After(e.until) {
		delete(m.entries, token)
		ok = false
	}
	return ok
}

func (m *members) remember(token string, userID int32, now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	// Expired entries go as the map is written, so it holds no more than
	// the sessions seen in the last few seconds.
	for k, e := range m.entries {
		if now.After(e.until) {
			delete(m.entries, k)
		}
	}
	m.entries[token] = memberEntry{userID: userID, until: now.Add(viewerFor)}
}

func (m *members) forgetToken(token string) {
	if token == "" {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.entries, token)
}

func (m *members) forgetUser(userID int32) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for k, e := range m.entries {
		if e.userID == userID {
			delete(m.entries, k)
		}
	}
}

// viewer tells the edge who is asking, for the read API's all-ages mask: a
// member is signed in, anyone else a guest. Never a refusal, unlike verify:
// a guest is answered too, only masked.
func (s *Server) viewer(w http.ResponseWriter, r *http.Request) {
	kind := "guest"
	token := auth.TokenFrom(r, s.cfg.SecureCookie)
	now := time.Now()
	switch {
	case token == "":
	case s.members.good(token, now):
		kind = "member"
	default:
		userID, _, err := s.store.Session(r.Context(), token)
		if err == nil {
			s.members.remember(token, userID, now)
			kind = "member"
		} else if !errors.Is(err, store.ErrNotFound) {
			s.log.Warn("checking viewer session", "err", err)
		}
	}
	w.Header().Set("X-Viewer", kind)
	w.WriteHeader(http.StatusNoContent)
}
