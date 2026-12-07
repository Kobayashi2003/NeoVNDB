-- name: VNExtLinks :many
SELECT v.id, e.site, e.value
  FROM vn_extlinks v
  JOIN extlinks e ON e.id = v.link
 WHERE v.id = ANY(@ids::int[])
 ORDER BY v.id, e.site;

-- name: GetTags :many
SELECT * FROM tags WHERE id = ANY(@ids::int[]);

-- name: GetTraits :many
SELECT * FROM traits WHERE id = ANY(@ids::int[]);

-- name: GetProducers :many
SELECT * FROM producers WHERE id = ANY(@ids::int[]);
