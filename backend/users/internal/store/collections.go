package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

type Collection struct {
	ID        int32     `json:"id"`
	Type      string    `json:"type"`
	Name      string    `json:"name"`
	Count     int       `json:"count"`
	CreatedAt time.Time `json:"created_at"`
}

type Mark struct {
	// Full vndb id, rebuilt from the collection's type and the stored number.
	ID       string    `json:"id"`
	MarkedAt time.Time `json:"marked_at"`
	// The reader's rating of the item, wherever it was given; nil if none.
	Rating *int16 `json:"rating"`
}

// Order is one of the orders this service can put a list in itself, from what
// only it knows: when something was saved, and what the reader thought of it.
type Order struct {
	By      string // "added" or "rating"
	Reverse bool
}

// markOrder is the ORDER BY for a list. Unrated items sort last either way:
// "no opinion" is not the lowest opinion.
func markOrder(o Order) string {
	dir, back := "DESC", "ASC"
	if o.Reverse {
		dir, back = back, dir
	}
	if o.By == "rating" {
		return "r.rating " + dir + " NULLS LAST, m.marked_at DESC, m.item DESC"
	}
	return "m.marked_at " + dir + ", m.item " + dir
}

// markRows is a list's marks with their ratings, in order.
const markRows = `
	SELECT m.item, m.marked_at, r.rating
	  FROM marks m
	  JOIN collections c ON c.id = m.collection_id
	  LEFT JOIN ratings r ON r.user_id = c.user_id AND r.type = c.type AND r.item = m.item
	 WHERE m.collection_id = $1`

func scanMarks(rows pgx.Rows, kind string) ([]Mark, error) {
	defer rows.Close()
	out := []Mark{}
	for rows.Next() {
		var item int32
		var m Mark
		if err := rows.Scan(&item, &m.MarkedAt, &m.Rating); err != nil {
			return nil, err
		}
		m.ID = kind + itoa(item)
		out = append(out, m)
	}
	return out, rows.Err()
}

// Collections lists a reader's lists, of one type or all, with counts.
func (s *Store) Collections(ctx context.Context, userID int32, kind string) ([]Collection, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT c.id, c.type, c.name, count(m.item), c.created_at
		  FROM collections c
		  LEFT JOIN marks m ON m.collection_id = c.id
		 WHERE c.user_id = $1 AND ($2 = '' OR c.type = $2)
		 GROUP BY c.id
		 ORDER BY c.type, c.name`, userID, kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Collection{}
	for rows.Next() {
		var c Collection
		if err := rows.Scan(&c.ID, &c.Type, &c.Name, &c.Count, &c.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// owned reads a collection only if it is this reader's; every write goes
// through it, so a guessed id is a 404.
func (s *Store) owned(ctx context.Context, userID, id int32) (string, error) {
	var kind string
	err := s.pool.QueryRow(ctx,
		`SELECT type FROM collections WHERE id = $1 AND user_id = $2`, id, userID).Scan(&kind)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return kind, err
}

func (s *Store) CreateCollection(ctx context.Context, userID int32, kind, name string) (*Collection, error) {
	var c Collection
	err := s.pool.QueryRow(ctx, `
		INSERT INTO collections (user_id, type, name) VALUES ($1, $2, $3)
		RETURNING id, type, name, 0, created_at`, userID, kind, name,
	).Scan(&c.ID, &c.Type, &c.Name, &c.Count, &c.CreatedAt)
	if unique(err) {
		return nil, ErrTaken
	}
	return &c, err
}

func (s *Store) RenameCollection(ctx context.Context, userID, id int32, name string) error {
	tag, err := s.pool.Exec(ctx,
		`UPDATE collections SET name = $3 WHERE id = $1 AND user_id = $2`, id, userID, name)
	if unique(err) {
		return ErrTaken
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) DeleteCollection(ctx context.Context, userID, id int32) error {
	tag, err := s.pool.Exec(ctx,
		`DELETE FROM collections WHERE id = $1 AND user_id = $2`, id, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// Marks is a list in the given order: a page of it, or with a limit of 0 all
// of it, for the read API to sort or search. The total says how many there are
// in all, so a caller can tell when it got only part.
func (s *Store) Marks(ctx context.Context, userID, id int32, order Order, limit, offset int) ([]Mark, int, error) {
	kind, err := s.owned(ctx, userID, id)
	if err != nil {
		return nil, 0, err
	}

	var total int
	if err := s.pool.QueryRow(ctx,
		`SELECT count(*) FROM marks WHERE collection_id = $1`, id).Scan(&total); err != nil {
		return nil, 0, err
	}

	// NULLIF so that a limit of 0 means none, as it does everywhere else
	// here: LIMIT NULL is LIMIT ALL, LIMIT 0 is nothing.
	rows, err := s.pool.Query(ctx, markRows+` ORDER BY `+markOrder(order)+` LIMIT NULLIF($2, 0) OFFSET $3`, id, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	out, err := scanMarks(rows, kind)
	return out, total, err
}

// AddMark is idempotent. kind must match the list's type, since the stored
// number alone would fit any list.
func (s *Store) AddMark(ctx context.Context, userID, id int32, kind string, item int32) error {
	if err := s.holds(ctx, userID, id, kind); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO marks (collection_id, item) VALUES ($1, $2)
		ON CONFLICT (collection_id, item) DO NOTHING`, id, item)
	if foreignKey(err) {
		return ErrNotFound
	}
	return err
}

func (s *Store) RemoveMark(ctx context.Context, userID, id int32, kind string, item int32) error {
	if err := s.holds(ctx, userID, id, kind); err != nil {
		return err
	}
	_, err := s.pool.Exec(ctx,
		`DELETE FROM marks WHERE collection_id = $1 AND item = $2`, id, item)
	return err
}

// AddMarks, RemoveMarks and MoveMarks are one statement each so a bulk action
// is all or nothing. Items already there, or no longer there, are skipped,
// since the reader's page may be out of date; the count is what changed.
func (s *Store) AddMarks(ctx context.Context, userID, id int32, kind string, items []int32) (int64, error) {
	if err := s.holds(ctx, userID, id, kind); err != nil {
		return 0, err
	}
	tag, err := s.pool.Exec(ctx, `
		INSERT INTO marks (collection_id, item)
		SELECT $1, unnest($2::int[])
		ON CONFLICT (collection_id, item) DO NOTHING`, id, items)
	if foreignKey(err) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

func (s *Store) RemoveMarks(ctx context.Context, userID, id int32, kind string, items []int32) (int64, error) {
	if err := s.holds(ctx, userID, id, kind); err != nil {
		return 0, err
	}
	tag, err := s.pool.Exec(ctx,
		`DELETE FROM marks WHERE collection_id = $1 AND item = ANY($2)`, id, items)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// MoveMarks needs both lists owned by the reader and of the same type.
// Uses a single DELETE ... RETURNING + INSERT CTE inside a transaction so a
// concurrent AddMark into `from` can never be deleted without being copied to `to`.
func (s *Store) MoveMarks(ctx context.Context, userID, from, to int32, kind string, items []int32) (int64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	if err := holdsTx(ctx, tx, userID, from, kind); err != nil {
		return 0, err
	}
	if err := holdsTx(ctx, tx, userID, to, kind); err != nil {
		return 0, err
	}
	if from == to {
		return 0, nil
	}

	var moved int64
	err = tx.QueryRow(ctx, `
		WITH moved AS (
			DELETE FROM marks
			 WHERE collection_id = $2 AND item = ANY($3)
			RETURNING item, marked_at
		), inserted AS (
			INSERT INTO marks (collection_id, item, marked_at)
			SELECT $1, item, marked_at FROM moved
			ON CONFLICT (collection_id, item) DO NOTHING
		)
		SELECT count(*) FROM moved`, to, from, items).Scan(&moved)
	if foreignKey(err) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	return moved, tx.Commit(ctx)
}

func holdsTx(ctx context.Context, tx pgx.Tx, userID, id int32, kind string) error {
	var mine string
	err := tx.QueryRow(ctx,
		`SELECT type FROM collections WHERE id = $1 AND user_id = $2`, id, userID).Scan(&mine)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && mine != kind) {
		return ErrNotFound
	}
	return err
}

// holds is owned plus the type check; a wrong type reads as no such list.
func (s *Store) holds(ctx context.Context, userID, id int32, kind string) error {
	mine, err := s.owned(ctx, userID, id)
	if err != nil {
		return err
	}
	if mine != kind {
		return ErrNotFound
	}
	return nil
}

// Holding lists which of the reader's lists hold an item.
func (s *Store) Holding(ctx context.Context, userID int32, kind string, item int32) ([]int32, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT c.id FROM collections c
		  JOIN marks m ON m.collection_id = c.id
		 WHERE c.user_id = $1 AND c.type = $2 AND m.item = $3
		 ORDER BY c.id`, userID, kind, item)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []int32{}
	for rows.Next() {
		var id int32
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func itoa(n int32) string {
	if n == 0 {
		return "0"
	}
	var buf [12]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
