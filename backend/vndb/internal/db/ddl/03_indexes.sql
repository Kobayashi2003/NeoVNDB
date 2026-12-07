-- The dump ships no indexes beyond primary keys, so every mirror-table access
-- path the API and derive step take is declared here. Applied after COPY,
-- before the derived step; indexes on derived tables and derived vn columns
-- live in 04_derived_indexes.sql so derive writes do not maintain them row by
-- row.

CREATE INDEX vn_rating ON vn (c_rating DESC NULLS LAST);

-- Recomputing scores scans by vid; counts filters out votes that do not apply.
CREATE INDEX tags_vn_by_vid ON tags_vn (vid) WHERE counts;

-- Safe mode filters on these.
CREATE INDEX images_content ON images (c_sexual_avg, c_violence_avg);

-- Reverse directions of the join tables; primary keys already cover forward
-- (including (id, lang) on vn_titles, chars_names and releases_titles).
CREATE INDEX chars_vns_by_char        ON chars_vns (id);
CREATE INDEX chars_vns_by_vn          ON chars_vns (vid);
CREATE INDEX chars_traits_by_trait    ON chars_traits (tid);
CREATE INDEX chars_by_main            ON chars (main) WHERE main IS NOT NULL;
CREATE INDEX releases_released        ON releases (released);
CREATE INDEX releases_vn_by_vn        ON releases_vn (vid);
CREATE INDEX releases_producers_rev   ON releases_producers (pid);
CREATE INDEX releases_images_by_vn    ON releases_images (vid);
CREATE INDEX vn_relations_rev         ON vn_relations (vid);
CREATE INDEX vn_screenshots_by_img    ON vn_screenshots (scr);
CREATE INDEX vn_staff_by_vn           ON vn_staff (id);
CREATE INDEX vn_staff_by_alias        ON vn_staff (aid);
CREATE INDEX vn_seiyuu_by_char        ON vn_seiyuu (cid);
CREATE INDEX vn_seiyuu_by_alias       ON vn_seiyuu (aid);
CREATE INDEX staff_alias_by_staff     ON staff_alias (id);
CREATE INDEX tags_parents_by_parent   ON tags_parents (parent);
CREATE INDEX traits_parents_by_parent ON traits_parents (parent);

CREATE INDEX entry_meta_lastmod ON entry_meta (lastmod DESC);
CREATE INDEX entry_meta_created ON entry_meta (entity_type, created DESC);
