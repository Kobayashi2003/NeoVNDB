-- Indexes on tables and vn columns populated by derive/*.sql. Applied once the
-- derive step finishes so bulk inserts and updates do not maintain B-tree and
-- GIN indexes row by row.

-- Home page and browse filters: c_released is YYYYMMDD (20080000..20089999).
CREATE INDEX vn_browse         ON vn (olang, c_released DESC);
CREATE INDEX vn_released       ON vn (c_released DESC);
CREATE INDEX vn_languages_gin  ON vn USING gin (c_languages);
CREATE INDEX vn_platforms_gin  ON vn USING gin (c_platforms);
CREATE INDEX vn_developers_gin ON vn USING gin (c_developers);

-- Tag and trait lookups in both directions (by tag/trait and by VN).
CREATE INDEX tags_vn_direct_ranked         ON tags_vn_direct  (tag, rating DESC);
CREATE INDEX tags_vn_direct_by_vn          ON tags_vn_direct  (vid, rating DESC, tag);
CREATE INDEX tags_vn_inherit_ranked        ON tags_vn_inherit (tag, rating DESC);
CREATE INDEX tags_vn_inherit_by_vn         ON tags_vn_inherit (vid);
CREATE INDEX chars_traits_inherit_by_trait ON chars_traits_inherit (tid);

CREATE INDEX tags_closure_rev   ON tags_closure (descendant);
CREATE INDEX traits_closure_rev ON traits_closure (descendant);

CREATE INDEX search_cache_label  ON search_cache USING gin (label gin_trgm_ops);
CREATE INDEX search_cache_entity ON search_cache (entity_type, id);
