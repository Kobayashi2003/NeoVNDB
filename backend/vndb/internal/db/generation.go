package db

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// ErrNoPrevious reports a rollback attempt when no previous generation exists.
var ErrNoPrevious = errors.New("no previous generation to roll back to")

// Schema and derivation SQL are embedded so a deployed binary can build the
// schema it expects.
//
//go:embed ddl/*.sql derive/*.sql
var sourceFS embed.FS

// Generation describes one import, read from that generation's own
// import_info row.
type Generation struct {
	Schema      string
	Code        string
	DumpURL     string
	DumpSHA256  *string
	PublishedAt *time.Time
	StartedAt   time.Time
	FinishedAt  *time.Time
	DDLChecksum string
}

// Complete reports whether the import that built this generation ran to the
// end. An incomplete `vndb_next` is a leftover from a failed run.
func (g *Generation) Complete() bool { return g.FinishedAt != nil }

// DDLChecksum hashes every embedded SQL file, schema and derivation alike, and
// is recorded into each generation: a live schema built by older source can
// then be told apart from what is on disk now.
func DDLChecksum() (string, error) {
	h := sha256.New()
	for _, dir := range []string{"ddl", "derive"} {
		files, err := sqlFiles(dir)
		if err != nil {
			return "", err
		}
		for _, f := range files {
			h.Write([]byte(f.name))
			h.Write(f.body)
		}
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// Describe reads the import_info row of one schema. A missing schema is
// reported as (nil, nil): absence is an expected state, not a failure. So is
// one an import died making before import_info was there, which the next
// import drops: asked for the table, it would fail until then.
func (s *Store) Describe(ctx context.Context, schema string) (*Generation, error) {
	var exists bool
	if err := s.pool.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL`,
		pgx.Identifier{schema, "import_info"}.Sanitize()).Scan(&exists); err != nil || !exists {
		return nil, err
	}

	g := &Generation{Schema: schema}
	err := s.pool.QueryRow(ctx, fmt.Sprintf(`
		SELECT code, dump_url, dump_sha256, published_at, started_at, finished_at, ddl_checksum
		  FROM %s.import_info LIMIT 1`, pgx.Identifier{schema}.Sanitize()),
	).Scan(&g.Code, &g.DumpURL, &g.DumpSHA256, &g.PublishedAt,
		&g.StartedAt, &g.FinishedAt, &g.DDLChecksum)
	if IsNotFound(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return g, nil
}

// CreateNext drops any leftover `vndb_next` and creates the tables, without
// indexes: building ~70 indexes once after seven million inserts is far
// cheaper than maintaining them. Index adds them.
func (s *Store) CreateNext(ctx context.Context, code, dumpURL string) error {
	files, err := sqlFiles("ddl")
	if err != nil {
		return err
	}
	checksum, err := DDLChecksum()
	if err != nil {
		return err
	}

	if err := s.ensureExtensions(ctx); err != nil {
		return err
	}

	next := pgx.Identifier{SchemaNext}.Sanitize()
	if _, err := s.pool.Exec(ctx, "DROP SCHEMA IF EXISTS "+next+" CASCADE"); err != nil {
		return err
	}
	if _, err := s.pool.Exec(ctx, "CREATE SCHEMA "+next); err != nil {
		return err
	}

	for _, f := range files {
		if isIndexFile(f.name) {
			continue
		}
		// The DDL is unqualified, so it lands wherever search_path points.
		if err := s.execIn(ctx, SchemaNext, string(f.body)); err != nil {
			return fmt.Errorf("apply %s: %w", f.name, err)
		}
	}
	return s.execIn(ctx, SchemaNext,
		`INSERT INTO import_info (code, dump_url, ddl_checksum) VALUES ($1, $2, $3)`,
		code, dumpURL, checksum)
}

// Promote makes `vndb_next` live. Schema renames are transactional, so the
// swap is atomic and needs no cooperation from the application: it always
// talks to `vndb`.
func (s *Store) Promote(ctx context.Context) error {
	g, err := s.Describe(ctx, SchemaNext)
	if err != nil {
		return err
	}
	if g == nil {
		return fmt.Errorf("no %s schema to promote", SchemaNext)
	}
	if !g.Complete() {
		return fmt.Errorf("generation %s is unfinished; refusing to promote", g.Code)
	}

	// On a first import there is nothing to demote, so the statement list is
	// built up front: a failed statement would abort the whole transaction.
	live, err := s.schemaExists(ctx, SchemaLive)
	if err != nil {
		return err
	}
	stmts := []string{dropSchema(SchemaPrev)}
	if live {
		stmts = append(stmts, renameSchema(SchemaLive, SchemaPrev))
	}
	stmts = append(stmts, renameSchema(SchemaNext, SchemaLive))

	if err := s.atomically(ctx, stmts); err != nil {
		return err
	}
	return s.EnsureSearchLabels(ctx)
}

// Rollback swaps the previous generation back into place.
func (s *Store) Rollback(ctx context.Context) error {
	prev, err := s.Describe(ctx, SchemaPrev)
	if err != nil {
		return err
	}
	if prev == nil {
		return fmt.Errorf("%w (%s)", ErrNoPrevious, SchemaPrev)
	}

	live, err := s.schemaExists(ctx, SchemaLive)
	if err != nil {
		return err
	}
	stmts := []string{dropSchema(SchemaNext)}
	if live {
		stmts = append(stmts, renameSchema(SchemaLive, SchemaNext))
	}
	stmts = append(stmts, renameSchema(SchemaPrev, SchemaLive))

	if err := s.atomically(ctx, stmts); err != nil {
		return err
	}
	return s.EnsureSearchLabels(ctx)
}

// Drop removes one staging or backup generation schema. Restricted to
// vndb_next and vndb_prev so a typo can never drop the live schema or trans.
func (s *Store) Drop(ctx context.Context, schema string) error {
	if schema != SchemaNext && schema != SchemaPrev {
		return fmt.Errorf("refusing to drop schema %q; only %s and %s may be dropped", schema, SchemaNext, SchemaPrev)
	}
	_, err := s.pool.Exec(ctx, dropSchema(schema))
	return err
}

// atomically runs the schema swap in one transaction. Renames are
// transactional in Postgres, which is what makes going live a single step.
func (s *Store) atomically(ctx context.Context, stmts []string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	for _, stmt := range stmts {
		if _, err := tx.Exec(ctx, stmt); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func dropSchema(name string) string {
	return "DROP SCHEMA IF EXISTS " + pgx.Identifier{name}.Sanitize() + " CASCADE"
}

func renameSchema(from, to string) string {
	return "ALTER SCHEMA " + pgx.Identifier{from}.Sanitize() +
		" RENAME TO " + pgx.Identifier{to}.Sanitize()
}

// execIn runs a statement against one schema regardless of the pool's pinned
// search_path. SET LOCAL only holds inside a transaction, so the statement
// travels with it rather than leaving state on a pooled connection.
func (s *Store) execIn(ctx context.Context, schema, sql string, args ...any) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	path := pgx.Identifier{schema}.Sanitize() + ",public"
	if _, err := tx.Exec(ctx, "SET LOCAL search_path TO "+path); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, sql, args...); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// ensureExtensions installs what the DDL relies on. Extensions are per
// database, not per generation, so this is idempotent and outside the swap.
func (s *Store) ensureExtensions(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `
		CREATE EXTENSION IF NOT EXISTS pg_trgm  WITH SCHEMA public;
		CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;`)
	return err
}

func (s *Store) schemaExists(ctx context.Context, schema string) (bool, error) {
	var exists bool
	err := s.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)`, schema).Scan(&exists)
	return exists, err
}

// Index builds the mirror-table access paths after COPY and before Derive,
// which is itself index-dependent. Derived-table indexes are built at the end
// of Derive once those tables have been populated.
func (s *Store) Index(ctx context.Context, schema string) error {
	files, err := sqlFiles("ddl")
	if err != nil {
		return err
	}
	for _, f := range files {
		if !isIndexFile(f.name) || isDerivedIndexFile(f.name) {
			continue
		}
		if err := s.execIn(ctx, schema, string(f.body)); err != nil {
			return fmt.Errorf("apply %s: %w", f.name, err)
		}
	}
	// Freshly copied tables carry no planner statistics, so without this the
	// derived step plans against an assumed empty database and picks nested
	// loops over sequential scans.
	return s.analyze(ctx, schema)
}

// analyze gathers planner statistics for every table of schema. A bare
// ANALYZE would do the whole database: the live generation, the previous one
// and the translations as well as the one being built. One statement per
// table: listed in one, the same tables took 9s rather than 2.5s (measured
// on a whole generation).
func (s *Store) analyze(ctx context.Context, schema string) error {
	rows, err := s.pool.Query(ctx, `SELECT tablename FROM pg_tables WHERE schemaname = $1`, schema)
	if err != nil {
		return err
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, name := range names {
		if _, err := s.pool.Exec(ctx, "ANALYZE "+pgx.Identifier{schema, name}.Sanitize()); err != nil {
			return err
		}
	}
	return nil
}

func isIndexFile(name string) bool        { return strings.Contains(name, "_indexes") }
func isDerivedIndexFile(name string) bool { return strings.Contains(name, "_derived_indexes") }

// Derive computes what vndb keeps but the dump omits: tag scores, trait
// inheritance, closures, cached VN columns and the search index, then builds
// the indexes on those derived tables. step is called after each file with its
// duration.
func (s *Store) Derive(ctx context.Context, schema string, step func(name string, took time.Duration)) error {
	files, err := sqlFiles("derive")
	if err != nil {
		return err
	}
	for _, f := range files {
		started := time.Now()
		if err := s.execIn(ctx, schema, string(f.body)); err != nil {
			return fmt.Errorf("derive %s: %w", f.name, err)
		}
		if step != nil {
			step(f.name, time.Since(started))
		}
	}
	ddl, err := sqlFiles("ddl")
	if err != nil {
		return err
	}
	for _, f := range ddl {
		if !isDerivedIndexFile(f.name) {
			continue
		}
		started := time.Now()
		if err := s.execIn(ctx, schema, string(f.body)); err != nil {
			return fmt.Errorf("apply %s: %w", f.name, err)
		}
		if step != nil {
			step(f.name, time.Since(started))
		}
	}
	// What the steps filled and updated has no statistics yet, so the first
	// queries after an import would pick bad plans without this.
	return s.analyze(ctx, schema)
}

// SetNextSource records where the pending generation's data came from. It is
// separate from CreateNext because a local archive has no published date and
// a re-run of an already downloaded one has no fresh digest.
func (s *Store) SetNextSource(ctx context.Context, sha256 string, published *time.Time) error {
	return s.execIn(ctx, SchemaNext,
		`UPDATE import_info
		    SET dump_sha256  = COALESCE(NULLIF($1, ''), dump_sha256),
		        published_at = COALESCE($2, published_at)`, sha256, published)
}

// FinishNext marks the pending generation complete and records what it loaded.
// Promote refuses a generation that never got here.
func (s *Store) FinishNext(ctx context.Context, counts []byte) error {
	return s.execIn(ctx, SchemaNext,
		`UPDATE import_info SET finished_at = now(), row_counts = $1`, counts)
}

type sqlFile struct {
	name string
	body []byte
}

func sqlFiles(dir string) ([]sqlFile, error) {
	entries, err := fs.ReadDir(sourceFS, dir)
	if err != nil {
		return nil, err
	}

	var files []sqlFile
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		body, err := sourceFS.ReadFile(dir + "/" + e.Name())
		if err != nil {
			return nil, err
		}
		files = append(files, sqlFile{name: e.Name(), body: body})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].name < files[j].name })
	return files, nil
}

// Derived names the tables the derive step builds. They are not in the dump,
// so nothing else counts them, and an empty one is the only sign that a derive
// query matched nothing.
var Derived = []string{
	"tags_vn_direct", "tags_vn_inherit", "chars_traits_inherit",
	"search_cache", "search_text", "tags_closure", "traits_closure", "vn_similar", "withheld",
}

// LiveState is the per-request snapshot of the live generation and all-ages
// catalog state, fetched in one round trip so cache-key lookup and masking do
// not hit Postgres repeatedly.
type LiveState struct {
	Code          string
	LiveOID       uint32
	TransRevision int64
	WithheldOID   uint32
	WithheldReady bool
}

type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// LiveState reads the live generation code, translation revision, and withheld
// catalog status in a single query. Before a first import creates vndb, a
// missing schema (3F000) or relation (42P01) is reported as a zero LiveState
// without error.
func (s *Store) LiveState(ctx context.Context) (LiveState, error) {
	return queryLiveState(ctx, s.pool)
}

func queryLiveState(ctx context.Context, q rowQuerier) (LiveState, error) {
	var st LiveState
	err := q.QueryRow(ctx, `
		SELECT COALESCE((SELECT code FROM vndb.import_info LIMIT 1), ''),
		       COALESCE(to_regclass($3)::oid, 0),
		       COALESCE((SELECT n FROM trans.revision LIMIT 1), 0),
		       COALESCE(to_regclass($1)::oid, 0),
		       to_regclass($1) IS NOT NULL AND to_regclass($2) IS NOT NULL`,
		pgx.Identifier{SchemaLive, "withheld"}.Sanitize(),
		pgx.Identifier{SchemaLive, "vn_allages"}.Sanitize(),
		pgx.Identifier{SchemaLive, "vn"}.Sanitize(),
	).Scan(&st.Code, &st.LiveOID, &st.TransRevision, &st.WithheldOID, &st.WithheldReady)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && (pgErr.Code == "42P01" || pgErr.Code == "3F000") {
			return LiveState{}, nil
		}
		return LiveState{}, err
	}
	return st, nil
}

// HasWithheld says whether the live generation has the tables all-ages mode
// reads, which generations from before it lack, and those from before
// vn_allages (2026-11-06) half lack: both, or it cannot be masked.
func (s *Store) HasWithheld(ctx context.Context) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL AND to_regclass($2) IS NOT NULL`,
		pgx.Identifier{SchemaLive, "withheld"}.Sanitize(),
		pgx.Identifier{SchemaLive, "vn_allages"}.Sanitize()).Scan(&ok)
	return ok, err
}

// EnsureSearchLabels gives the live generation the search_labels view every
// search reads, or upgrades an older view lacking target_lang: a view is a
// definition, made in an instant, and without it every search would fail until
// the next import. Nothing to do without a live generation.
func (s *Store) EnsureSearchLabels(ctx context.Context) error {
	var live, has bool
	err := s.pool.QueryRow(ctx, `
		SELECT to_regnamespace($1) IS NOT NULL,
		       EXISTS (SELECT 1 FROM information_schema.columns
		                WHERE table_schema = $1 AND table_name = 'search_labels' AND column_name = 'target_lang')`,
		SchemaLive).Scan(&live, &has)
	if err != nil || !live || has {
		return err
	}
	view, err := sourceFS.ReadFile("ddl/02_search_labels.sql")
	if err != nil {
		return err
	}
	return s.execIn(ctx, SchemaLive, string(view))
}

// HasSearchText says whether the live generation has the table description=
// reads; one from before it does not.
func (s *Store) HasSearchText(ctx context.Context) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL`,
		pgx.Identifier{SchemaLive, "search_text"}.Sanitize()).Scan(&ok)
	return ok, err
}

// BuildSearchText gives the live generation its search_text, with the DDL and
// the script an import uses (buildBeside). About half a minute. Callers hold
// ImportLock.
func (s *Store) BuildSearchText(ctx context.Context) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := buildBeside(ctx, tx, "search_text_build", []string{"search_text"},
		"ddl/02_text.sql", "derive/05_text.sql"); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// BuildWithheld makes the live generation's all-ages list afresh from what it
// already holds, with the DDL and rules an import uses (buildBeside): a
// generation from before all-ages mode gets it without a whole import, and
// one whose rules changed is brought up to them. Callers hold ImportLock, so
// no promote moves the schema underneath.
func (s *Store) BuildWithheld(ctx context.Context) (map[string]int64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := buildBeside(ctx, tx, "withheld_build", []string{"withheld", "vn_allages"},
		"ddl/02_withheld.sql", "derive/06_withheld.sql"); err != nil {
		return nil, err
	}
	counts, err := withheldCounts(ctx, tx)
	if err != nil {
		return nil, err
	}
	return counts, tx.Commit(ctx)
}

// buildBeside makes tables for the live generation from the DDL and derive
// scripts an import runs, in tx: in a schema of their own beside the live one
// (the scripts read the live tables through the search path), analysed, then
// moved in over the old ones. Readers see the old tables or the new, and wait
// only for the swap at the end, not the seconds the scripts take.
func buildBeside(ctx context.Context, tx pgx.Tx, schema string, tables []string, files ...string) error {
	live, build := pgx.Identifier{SchemaLive}.Sanitize(), pgx.Identifier{schema}.Sanitize()
	// The new tables land in the first schema; what the scripts read is in
	// the second.
	sqls := []string{"CREATE SCHEMA " + build, "SET LOCAL search_path TO " + build + "," + live + ",public"}
	for _, f := range files {
		body, err := sourceFS.ReadFile(f)
		if err != nil {
			return err
		}
		sqls = append(sqls, string(body))
	}
	old := make([]string, len(tables))
	for i, t := range tables {
		name := pgx.Identifier{t}.Sanitize()
		old[i] = live + "." + name
		sqls = append(sqls, "ANALYZE "+name)
	}
	sqls = append(sqls, "DROP TABLE IF EXISTS "+strings.Join(old, ", "))
	for _, t := range tables {
		sqls = append(sqls, "ALTER TABLE "+build+"."+pgx.Identifier{t}.Sanitize()+" SET SCHEMA "+live)
	}
	sqls = append(sqls, "DROP SCHEMA "+build, "SET LOCAL search_path TO "+live+",public")
	for _, sql := range sqls {
		if _, err := tx.Exec(ctx, sql); err != nil {
			return fmt.Errorf("building %s: %w", strings.Join(tables, ", "), err)
		}
	}
	return nil
}

// WithheldCounts is how many of each type the live generation withholds, or
// nil where it has no such table.
func (s *Store) WithheldCounts(ctx context.Context) (map[string]int64, error) {
	ready, err := s.HasWithheld(ctx)
	if err != nil || !ready {
		return nil, err
	}
	return withheldCounts(ctx, s.pool)
}

func withheldCounts(ctx context.Context, q querier) (map[string]int64, error) {
	rows, err := q.Query(ctx, `SELECT entity_type, COUNT(*) FROM withheld GROUP BY 1`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var kind string
		var n int64
		if err := rows.Scan(&kind, &n); err != nil {
			return nil, err
		}
		out[kind] = n
	}
	return out, rows.Err()
}

// DerivedCounts counts what the derive step built, so the recorded row counts
// cover the whole generation rather than only what was copied in. A table a
// generation does not have -- it was built before the table was added -- is
// left out rather than counted as empty, so the guard sees it as new.
func (s *Store) DerivedCounts(ctx context.Context, schema string) (map[string]int64, error) {
	counts := make(map[string]int64, len(Derived))
	for _, table := range Derived {
		var exists bool
		if err := s.pool.QueryRow(ctx, `SELECT to_regclass($1) IS NOT NULL`,
			pgx.Identifier{schema, table}.Sanitize()).Scan(&exists); err != nil {
			return nil, err
		}
		if !exists {
			continue
		}
		var n int64
		err := s.pool.QueryRow(ctx,
			fmt.Sprintf(`SELECT COUNT(*) FROM %s.%s`, pgx.Identifier{schema}.Sanitize(), table)).Scan(&n)
		if err != nil {
			return nil, fmt.Errorf("count %s: %w", table, err)
		}
		counts[table] = n
	}
	return counts, nil
}

// Counts reads back what an import recorded for a generation.
func (s *Store) Counts(ctx context.Context, schema string) (map[string]int64, error) {
	var raw []byte
	err := s.pool.QueryRow(ctx,
		fmt.Sprintf(`SELECT row_counts FROM %s.import_info`, pgx.Identifier{schema}.Sanitize())).Scan(&raw)
	if err != nil {
		return nil, err
	}
	counts := map[string]int64{}
	if err := json.Unmarshal(raw, &counts); err != nil {
		return nil, fmt.Errorf("row_counts of %s: %w", schema, err)
	}
	return counts, nil
}
