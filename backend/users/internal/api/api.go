// Package api is the user service's HTTP surface: /auth/verify for the edge,
// and the reader's account and lists. Unlike the other services every route
// guards itself, since this is what the edge would ask.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/kobayashi/neovndb-users/internal/auth"
	"github.com/kobayashi/neovndb-users/internal/config"
	"github.com/kobayashi/neovndb-users/internal/store"
)

type Server struct {
	base  context.Context
	store *store.Store
	cfg   *config.Config
	log   *slog.Logger
	// Per address and per username, so spreading over either still hits a limit.
	signInFrom *tries
	signInFor  *tries
	signUpFrom *tries
	// A hash at the configured cost, checked when the username is unknown so
	// that answer takes as long as a wrong password.
	decoy string
	// Sessions viewer found good lately (viewer.go).
	members *members
}

func NewServer(s *store.Store, cfg *config.Config, log *slog.Logger) *Server {
	return NewServerWithContext(context.Background(), s, cfg, log)
}

func NewServerWithContext(ctx context.Context, s *store.Store, cfg *config.Config, log *slog.Logger) *Server {
	if ctx == nil {
		ctx = context.Background()
	}
	decoy, err := auth.Hash("not anyone's password", cfg.BcryptCost)
	if err != nil {
		log.Error("making the sign-in decoy hash; unknown usernames will answer faster", "err", err)
	}
	return &Server{
		base:  ctx,
		store: s, cfg: cfg, log: log,
		signInFrom: newTries(cfg.SignInTries, cfg.SignInWindow),
		signInFor:  newTries(cfg.SignInTries, cfg.SignInWindow),
		signUpFrom: newTries(cfg.SignUpTries, cfg.SignUpWindow),
		decoy:      decoy,
		members:    &members{entries: map[string]memberEntry{}},
	}
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /health", s.health)

	// The edge's probes: anyone signed in, administrators only, and who is
	// asking (for the read API's all-ages mask).
	mux.HandleFunc("GET /auth/verify", s.verify)
	mux.HandleFunc("GET /auth/admin", s.adminOnly(s.verifyAdmin))
	mux.HandleFunc("GET /auth/viewer", s.viewer)

	mux.HandleFunc("POST /register", s.register)
	mux.HandleFunc("POST /login", s.login)
	mux.HandleFunc("POST /logout", s.logout)
	mux.HandleFunc("POST /logout-everywhere", s.signedIn(s.logoutEverywhere))
	mux.HandleFunc("GET /session", s.whoIs)
	mux.HandleFunc("GET /me", s.signedIn(s.me))
	mux.HandleFunc("POST /me/password", s.signedIn(s.changePassword))
	mux.HandleFunc("POST /me/delete", s.signedIn(s.deleteAccount))
	mux.HandleFunc("GET /me/prefs", s.signedIn(s.prefs))
	mux.HandleFunc("PUT /me/prefs", s.signedIn(s.setPrefs))

	mux.HandleFunc("GET /searches", s.signedIn(s.searches))
	mux.HandleFunc("POST /searches", s.signedIn(s.createSearch))
	mux.HandleFunc("DELETE /searches/{id}", s.signedIn(s.deleteSearch))

	mux.HandleFunc("GET /collections", s.signedIn(s.listCollections))
	mux.HandleFunc("POST /collections", s.signedIn(s.createCollection))
	mux.HandleFunc("PATCH /collections/{id}", s.signedIn(s.renameCollection))
	mux.HandleFunc("DELETE /collections/{id}", s.signedIn(s.deleteCollection))

	mux.HandleFunc("GET /collections/{id}/marks", s.signedIn(s.listMarks))
	mux.HandleFunc("GET /collections/{id}/items", s.signedIn(s.items))
	mux.HandleFunc("PUT /collections/{id}/marks/{item}", s.signedIn(s.addMark))
	mux.HandleFunc("DELETE /collections/{id}/marks/{item}", s.signedIn(s.removeMark))

	mux.HandleFunc("POST /collections/{id}/marks/add", s.signedIn(s.addMarks))
	mux.HandleFunc("POST /collections/{id}/marks/remove", s.signedIn(s.removeMarks))
	mux.HandleFunc("POST /collections/{id}/marks/move", s.signedIn(s.moveMarks))

	mux.HandleFunc("GET /holding/{item}", s.signedIn(s.holding))

	mux.HandleFunc("GET /ratings", s.signedIn(s.ratings))
	mux.HandleFunc("GET /ratings/items", s.signedIn(s.ratedItems))
	mux.HandleFunc("GET /ratings/counts", s.signedIn(s.ratingCounts))
	mux.HandleFunc("POST /ratings/set", s.signedIn(s.setRatings))
	mux.HandleFunc("POST /ratings/clear", s.signedIn(s.clearRatings))
	mux.HandleFunc("GET /ratings/{item}", s.signedIn(s.rating))
	mux.HandleFunc("PUT /ratings/{item}", s.signedIn(s.setRating))
	mux.HandleFunc("DELETE /ratings/{item}", s.signedIn(s.clearRating))

	mux.HandleFunc("GET /admin/users", s.adminOnly(s.accounts))
	mux.HandleFunc("PATCH /admin/users/{id}", s.adminOnly(s.setAdmin))
	mux.HandleFunc("POST /admin/users/{id}/logout", s.adminOnly(s.signOutUser))
	mux.HandleFunc("DELETE /admin/users/{id}", s.adminOnly(s.removeUser))
	mux.HandleFunc("GET /admin/backups", s.adminOnly(s.backups))
	mux.HandleFunc("POST /admin/backups", s.adminOnly(s.backUp))

	csrf := http.NewCrossOriginProtection()
	return s.logging(s.recovering(s.bounded(csrf.Handler(mux))))
}

const defaultRequestTimeout = 15 * time.Second

// bounded caps DB/handler work on ordinary requests so a stalled query cannot
// pin a goroutine forever; admin backups run under their own 2-minute timeout.
func (s *Server) bounded(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost && r.URL.Path == "/admin/backups" {
			next.ServeHTTP(w, r)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), defaultRequestTimeout)
		defer cancel()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (s *Server) recovering(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec, ok := w.(*statusRecorder)
		if !ok {
			rec = &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		}
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.log.Error("panic", "path", r.URL.Path, "value", v, "stack", string(debug.Stack()))
				if !rec.wrote {
					fail(rec, http.StatusInternalServerError, "Something went wrong.")
				}
			}
		}()
		next.ServeHTTP(rec, r)
	})
}

func (s *Server) logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(rec, r)
		// /auth/viewer fires on every read-API subrequest; log non-2xx or other routes.
		if r.URL.Path == "/auth/viewer" && rec.status < 400 {
			return
		}
		s.log.Info("request",
			"method", r.Method, "path", r.URL.Path,
			"status", rec.status, "took", time.Since(started).Round(time.Millisecond))
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (r *statusRecorder) WriteHeader(status int) {
	if !r.wrote {
		r.status = status
		r.wrote = true
	}
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Write(b []byte) (int, error) {
	r.wrote = true
	return r.ResponseWriter.Write(b)
}

func (r *statusRecorder) Unwrap() http.ResponseWriter {
	return r.ResponseWriter
}

// signedIn wraps each private route rather than the whole mux, so a new route
// is closed unless opened on purpose.
func (s *Server) signedIn(next func(http.ResponseWriter, *http.Request, int32)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if userID, _, ok := s.session(w, r); ok {
			next(w, r, userID)
		}
	}
}

// adminOnly is signedIn for administrators; anyone else is refused.
func (s *Server) adminOnly(next func(http.ResponseWriter, *http.Request, int32)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, isAdmin, ok := s.session(w, r)
		if !ok {
			return
		}
		if !isAdmin {
			fail(w, http.StatusForbidden, "Administrators only.")
			return
		}
		next(w, r, userID)
	}
}

// session reads who is asking, answering 401 itself when nobody is. A cookie
// for a session that has ended is cleared on the way: the browser cannot
// (it is HttpOnly), and while it is sent the edge asks about it every time.
func (s *Server) session(w http.ResponseWriter, r *http.Request) (userID int32, isAdmin, ok bool) {
	token := auth.TokenFrom(r, s.cfg.SecureCookie)
	if token == "" {
		fail(w, http.StatusUnauthorized, "Not signed in.")
		return 0, false, false
	}
	userID, isAdmin, err := s.store.Session(r.Context(), token)
	if errors.Is(err, store.ErrNotFound) {
		auth.ClearCookie(w, s.cfg.SecureCookie)
		fail(w, http.StatusUnauthorized, "Not signed in.")
		return 0, false, false
	}
	if err != nil {
		s.oops(w, "reading session", err)
		return 0, false, false
	}
	return userID, isAdmin, true
}

func send(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if body != nil {
		_ = json.NewEncoder(w).Encode(body)
	}
}

// fail says what a caller can act on and nothing else.
func fail(w http.ResponseWriter, status int, message string) {
	send(w, status, map[string]string{"error": message})
}

// oops is for what the caller cannot act on: logged here, generic there.
func (s *Server) oops(w http.ResponseWriter, doing string, err error) {
	s.log.Error(doing, "err", err)
	fail(w, http.StatusInternalServerError, "Something went wrong.")
}

// read decodes a size-limited JSON body.
func read[T any](w http.ResponseWriter, r *http.Request) (T, bool) {
	var body T
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			fail(w, http.StatusRequestEntityTooLarge, "That request body is too large.")
			return body, false
		}
		fail(w, http.StatusBadRequest, "That request body could not be read.")
		return body, false
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		fail(w, http.StatusBadRequest, "That request body could not be read.")
		return body, false
	}
	return body, true
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	if err := s.store.Ping(r.Context()); err != nil {
		fail(w, http.StatusServiceUnavailable, "No database.")
		return
	}
	send(w, http.StatusOK, map[string]string{"status": "ok"})
}

// vndb ids are stored as type letter plus number, as in the mirror.
const kinds = "vrcpsgi"

func parseID(raw string) (kind string, num int32, ok bool) {
	// The number starts with 1-9: ParseInt alone would take "+17" and "017".
	if len(raw) < 2 || !validKind(raw[:1]) || raw[1] < '1' || raw[1] > '9' {
		return "", 0, false
	}
	n, err := strconv.ParseInt(raw[1:], 10, 32)
	if err != nil || n <= 0 {
		return "", 0, false
	}
	return raw[:1], int32(n), true
}

func pathInt(r *http.Request, name string) (int32, bool) {
	n, err := strconv.ParseInt(r.PathValue(name), 10, 32)
	if err != nil || n <= 0 {
		return 0, false
	}
	return int32(n), true
}

// positive reads a query number, or fallback. Over max (0: none) is refused,
// not clamped. At most int32, so a page times its size cannot wrap negative.
func positive(w http.ResponseWriter, r *http.Request, name string, fallback, max int) (int, bool) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return fallback, true
	}
	n64, err := strconv.ParseInt(raw, 10, 32)
	n := int(n64)
	if err != nil || n < 1 {
		fail(w, http.StatusBadRequest, name+" must be a positive number.")
		return 0, false
	}
	if max > 0 && n > max {
		fail(w, http.StatusBadRequest, fmt.Sprintf("%s may be at most %d.", name, max))
		return 0, false
	}
	return n, true
}

// ids parses the items of a bulk request: at least one, at most a page, and
// all of the first one's type. Each once, in the order first named: one
// statement may not upsert a row twice, and Postgres refuses it whole.
func (s *Server) ids(w http.ResponseWriter, raw []string) (string, []int32, bool) {
	switch {
	case len(raw) == 0:
		fail(w, http.StatusBadRequest, "Name at least one thing to act on.")
		return "", nil, false
	case s.cfg.MaxPageSize > 0 && len(raw) > s.cfg.MaxPageSize:
		fail(w, http.StatusBadRequest, fmt.Sprintf("At most %d at a time.", s.cfg.MaxPageSize))
		return "", nil, false
	}
	var first string
	nums := make([]int32, 0, len(raw))
	seen := make(map[int32]bool, len(raw))
	for _, id := range raw {
		kind, num, valid := parseID(id)
		if !valid {
			fail(w, http.StatusBadRequest, fmt.Sprintf("%q is not an id.", id))
			return "", nil, false
		}
		if first == "" {
			first = kind
		} else if kind != first {
			fail(w, http.StatusBadRequest, "Those are not all the same kind of thing.")
			return "", nil, false
		}
		if !seen[num] {
			seen[num] = true
			nums = append(nums, num)
		}
	}
	return first, nums, true
}

// order reads ?sort= (one of allowed; the first when absent) and ?reverse=.
func order(w http.ResponseWriter, r *http.Request, allowed ...string) (store.Order, bool) {
	by := r.URL.Query().Get("sort")
	if by == "" {
		by = allowed[0]
	}
	if !slices.Contains(allowed, by) {
		fail(w, http.StatusBadRequest, fmt.Sprintf("sort is one of %s.", strings.Join(allowed, ", ")))
		return store.Order{}, false
	}
	return store.Order{By: by, Reverse: r.URL.Query().Get("reverse") == "true"}, true
}

// answer maps store errors to replies.
func (s *Server) answer(w http.ResponseWriter, doing string, err error) bool {
	switch {
	case err == nil:
		return true
	case errors.Is(err, store.ErrNotFound):
		fail(w, http.StatusNotFound, "No such list.")
	case errors.Is(err, store.ErrTaken):
		fail(w, http.StatusConflict, "You already have a list with that name.")
	default:
		s.oops(w, doing, err)
	}
	return false
}
