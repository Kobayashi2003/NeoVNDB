package updates

import (
	"fmt"

	"github.com/kobayashi/neovndb/internal/api/query"
	"github.com/kobayashi/neovndb/internal/vndb"
)

func visCond(masked bool, entity, idExpr string) string {
	letter, ok := query.Withholdable(entity)
	if !masked || !ok {
		return ""
	}
	return fmt.Sprintf(" AND NOT EXISTS (SELECT 1 FROM withheld w WHERE w.entity_type = '%s' AND w.id = %s)", letter, idExpr)
}

func vnReleasedExpr(masked bool, alias string) string {
	if !masked {
		return alias + ".c_released"
	}
	return fmt.Sprintf("COALESCE((SELECT a.c_released FROM vn_allages a WHERE a.id = %s.id), %s.c_released)", alias, alias)
}

// recentDateOrder sorts YYYYMMDD released integers descending while keeping
// less-precise partial dates at the end of their own bucket: year-only
// (YYYY9999) after YYYY-01, and month-only (YYYYMM99) after exact days in YYYY-MM.
func recentDateOrder(expr string) string {
	return fmt.Sprintf("(%s / 10000) DESC, (%s %% 10000 = 9999) ASC, (%s / 100) DESC, (%s %% 100 = 99) ASC, %s DESC",
		expr, expr, expr, expr, expr)
}

func tagVNTable(direct bool) string {
	if direct {
		return "tags_vn_direct"
	}
	return "tags_vn_inherit"
}

func traitCharTable(direct bool) string {
	if direct {
		return "chars_traits"
	}
	return "chars_traits_inherit"
}

func producerRoleCond(role string, officialForDev bool) string {
	switch role {
	case RoleDeveloper:
		if officialForDev {
			return " AND rp.developer AND rel.official"
		}
		return " AND rp.developer"
	case RolePublisher:
		return " AND rp.publisher"
	default:
		return ""
	}
}

func matchCTE(spec *Spec, masked bool, srcArg string, a *argList) string {
	visR := func(col string) string { return visCond(masked, vndb.TypeRelease, col) }
	visV := func(col string) string { return visCond(masked, vndb.TypeVN, col) }

	switch spec.Source + ":" + spec.Target {
	case "p:v":
		joinRel := ""
		if spec.Role == RoleDeveloper {
			joinRel = "\n\t\t\t          JOIN releases rel ON rel.id = rp.id"
		}
		return `SELECT DISTINCT rv.vid AS id
			          FROM releases_producers rp` + joinRel + `
			          JOIN releases_vn rv ON rv.id = rp.id
			         WHERE rp.pid = ANY(` + srcArg + `::int[])` + producerRoleCond(spec.Role, true) + visR("rp.id")
	case "p:r":
		return `SELECT DISTINCT rp.id AS id
		          FROM releases_producers rp
		         WHERE rp.pid = ANY(` + srcArg + `::int[])` + producerRoleCond(spec.Role, false)
	case "s:v":
		return staffVNsSQL(spec.Role, srcArg)
	case "s:r":
		return `SELECT DISTINCT rv.id AS id
		          FROM (` + staffVNsSQL(spec.Role, srcArg) + `) sv
		          JOIN releases_vn rv ON rv.vid = sv.id
		         WHERE TRUE` + visV("rv.vid")
	case "s:c":
		return `SELECT DISTINCT vs.cid AS id
		          FROM staff_alias sa
		          JOIN vn_seiyuu vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])` + visV("vs.id")
	case "g:v":
		spoil := ""
		if spec.Spoiler < 2 {
			spoil = " AND t.spoiler <= " + a.add(spec.Spoiler)
		}
		return `SELECT DISTINCT t.vid AS id
		          FROM ` + tagVNTable(spec.Direct) + ` t
		         WHERE t.tag = ANY(` + srcArg + `::int[])` + spoil
	case "g:r":
		spoil := ""
		if spec.Spoiler < 2 {
			spoil = " AND t.spoiler <= " + a.add(spec.Spoiler)
		}
		return `SELECT DISTINCT rv.id AS id
		          FROM ` + tagVNTable(spec.Direct) + ` t
		          JOIN releases_vn rv ON rv.vid = t.vid
		         WHERE t.tag = ANY(` + srcArg + `::int[])` + spoil + visV("t.vid")
	case "v:r":
		return `SELECT DISTINCT rv.id AS id
		          FROM releases_vn rv
		         WHERE rv.vid = ANY(` + srcArg + `::int[])`
	case "v:v":
		return `SELECT DISTINCT vr.vid AS id
		          FROM vn_relations vr
		         WHERE vr.id = ANY(` + srcArg + `::int[])
		           AND NOT (vr.vid = ANY(` + srcArg + `::int[]))`
	case "i:c":
		spoil := ""
		if spec.Spoiler < 2 {
			spoil = " AND ct.spoil <= " + a.add(spec.Spoiler)
		}
		return `SELECT DISTINCT ct.id AS id
		          FROM ` + traitCharTable(spec.Direct) + ` ct
		         WHERE ct.tid = ANY(` + srcArg + `::int[])` + spoil
	default:
		panic("unexpected updates pair: " + spec.Source + ":" + spec.Target)
	}
}

func staffVNsSQL(role, srcArg string) string {
	switch role {
	case RoleStaff:
		return `SELECT DISTINCT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_staff vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])`
	case RoleSeiyuu:
		return `SELECT DISTINCT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_seiyuu vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])`
	default:
		return `SELECT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_staff vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])
		        UNION
		        SELECT vs.id AS id
		          FROM staff_alias sa
		          JOIN vn_seiyuu vs ON vs.aid = sa.aid
		         WHERE sa.id = ANY(` + srcArg + `::int[])`
	}
}
