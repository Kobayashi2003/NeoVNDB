package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"
)

// validKind reports whether k is exactly one of the type letters.
func validKind(k string) bool { return len(k) == 1 && strings.Contains(kinds, k) }

// What the column holds, so not a setting.
const maxName = 64

func validName(name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return errors.New("a list needs a name")
	}
	if len(name) > maxName {
		return errors.New("that name is too long")
	}
	if !utf8.ValidString(name) || strings.IndexByte(name, 0) >= 0 {
		return errors.New("that name has invalid characters")
	}
	return nil
}

func (s *Server) listCollections(w http.ResponseWriter, r *http.Request, userID int32) {
	kind := r.URL.Query().Get("type")
	if kind != "" && !validKind(kind) {
		fail(w, http.StatusBadRequest, "That is not a type.")
		return
	}
	out, err := s.store.Collections(r.Context(), userID, kind)
	if !s.answer(w, "reading collections", err) {
		return
	}
	send(w, http.StatusOK, map[string]any{"results": out})
}

func (s *Server) createCollection(w http.ResponseWriter, r *http.Request, userID int32) {
	body, ok := read[struct {
		Type string `json:"type"`
		Name string `json:"name"`
	}](w, r)
	if !ok {
		return
	}
	if !validKind(body.Type) {
		fail(w, http.StatusBadRequest, "That is not a type.")
		return
	}
	if err := validName(body.Name); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	c, err := s.store.CreateCollection(r.Context(), userID, body.Type, strings.TrimSpace(body.Name))
	if !s.answer(w, "creating collection", err) {
		return
	}
	send(w, http.StatusCreated, c)
}

func (s *Server) renameCollection(w http.ResponseWriter, r *http.Request, userID int32) {
	id, ok := pathInt(r, "id")
	if !ok {
		fail(w, http.StatusBadRequest, "That is not a list.")
		return
	}
	body, ok := read[struct {
		Name string `json:"name"`
	}](w, r)
	if !ok {
		return
	}
	if err := validName(body.Name); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if !s.answer(w, "renaming collection",
		s.store.RenameCollection(r.Context(), userID, id, strings.TrimSpace(body.Name))) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) deleteCollection(w http.ResponseWriter, r *http.Request, userID int32) {
	id, ok := pathInt(r, "id")
	if !ok {
		fail(w, http.StatusBadRequest, "That is not a list.")
		return
	}
	if !s.answer(w, "deleting collection", s.store.DeleteCollection(r.Context(), userID, id)) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listMarks(w http.ResponseWriter, r *http.Request, userID int32) {
	id, ok := pathInt(r, "id")
	if !ok {
		fail(w, http.StatusBadRequest, "That is not a list.")
		return
	}
	page, ok := positive(w, r, "page", 1, 0)
	if !ok {
		return
	}
	limit, ok := positive(w, r, "limit", s.cfg.PageSize, s.cfg.MaxPageSize)
	if !ok {
		return
	}

	sorted, ok := order(w, r, "added", "rating")
	if !ok {
		return
	}

	marks, total, err := s.store.Marks(r.Context(), userID, id, sorted, limit, (page-1)*limit)
	if !s.answer(w, "reading marks", err) {
		return
	}
	send(w, http.StatusOK, map[string]any{
		"results": marks,
		"count":   total,
		"more":    page*limit < total,
	})
}

func (s *Server) addMark(w http.ResponseWriter, r *http.Request, userID int32) {
	s.mark(w, r, userID, s.store.AddMark)
}

func (s *Server) removeMark(w http.ResponseWriter, r *http.Request, userID int32) {
	s.mark(w, r, userID, s.store.RemoveMark)
}

// mark is shared by addMark and removeMark.
func (s *Server) mark(
	w http.ResponseWriter, r *http.Request, userID int32,
	do func(ctx context.Context, userID, id int32, kind string, item int32) error,
) {
	id, ok := pathInt(r, "id")
	if !ok {
		fail(w, http.StatusBadRequest, "That is not a list.")
		return
	}
	kind, item, ok := parseID(r.PathValue("item"))
	if !ok {
		fail(w, http.StatusBadRequest, "That is not an id.")
		return
	}
	if !s.answer(w, "changing marks", do(r.Context(), userID, id, kind, item)) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// items returns the whole list for the read API to sort or search. Capped
// because the ids travel in one URL; fewer than `count` means too long.
func (s *Server) items(w http.ResponseWriter, r *http.Request, userID int32) {
	id, ok := pathInt(r, "id")
	if !ok {
		fail(w, http.StatusBadRequest, "That is not a list.")
		return
	}
	sorted, ok := order(w, r, "added", "rating")
	if !ok {
		return
	}
	items, total, err := s.store.Marks(r.Context(), userID, id, sorted, s.cfg.MaxItems, 0)
	if !s.answer(w, "reading a collection", err) {
		return
	}
	send(w, http.StatusOK, map[string]any{"items": items, "count": total})
}

// removeMarks and moveMarks are the bulk, all-or-nothing forms.
func (s *Server) addMarks(w http.ResponseWriter, r *http.Request, userID int32) {
	b, ok := s.batch(w, r)
	if !ok {
		return
	}
	n, err := s.store.AddMarks(r.Context(), userID, b.list, b.kind, b.items)
	if !s.answer(w, "adding marks", err) {
		return
	}
	send(w, http.StatusOK, map[string]any{"changed": n})
}

func (s *Server) removeMarks(w http.ResponseWriter, r *http.Request, userID int32) {
	b, ok := s.batch(w, r)
	if !ok {
		return
	}
	n, err := s.store.RemoveMarks(r.Context(), userID, b.list, b.kind, b.items)
	if !s.answer(w, "removing marks", err) {
		return
	}
	send(w, http.StatusOK, map[string]any{"changed": n})
}

func (s *Server) moveMarks(w http.ResponseWriter, r *http.Request, userID int32) {
	b, ok := s.batch(w, r)
	if !ok {
		return
	}
	if b.to < 1 {
		fail(w, http.StatusBadRequest, "That is not a list to move to.")
		return
	}
	n, err := s.store.MoveMarks(r.Context(), userID, b.list, b.to, b.kind, b.items)
	if !s.answer(w, "moving marks", err) {
		return
	}
	send(w, http.StatusOK, map[string]any{"changed": n})
}

type batchOf struct {
	list  int32
	to    int32
	kind  string
	items []int32
}

// batch parses a bulk request; every id must share the first one's type.
func (s *Server) batch(w http.ResponseWriter, r *http.Request) (batchOf, bool) {
	var b batchOf

	list, ok := pathInt(r, "id")
	if !ok {
		fail(w, http.StatusBadRequest, "That is not a list.")
		return b, false
	}
	b.list = list

	body, ok := read[struct {
		Items []string `json:"items"`
		To    int32    `json:"to"`
	}](w, r)
	if !ok {
		return b, false
	}
	b.to = body.To

	b.kind, b.items, ok = s.ids(w, body.Items)
	return b, ok
}

func (s *Server) holding(w http.ResponseWriter, r *http.Request, userID int32) {
	kind, item, ok := parseID(r.PathValue("item"))
	if !ok {
		fail(w, http.StatusBadRequest, "That is not an id.")
		return
	}
	ids, err := s.store.Holding(r.Context(), userID, kind, item)
	if !s.answer(w, "reading collections", err) {
		return
	}
	send(w, http.StatusOK, map[string]any{"collections": ids})
}
