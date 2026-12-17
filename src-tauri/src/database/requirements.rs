use super::pm::{delete_absent_ids, with_transaction};
use super::types::{PmRequirement, PmRequirementTestLink, RequirementsState};
use rusqlite::{params, Connection};

pub fn requirements_save_impl(
    conn: &Connection,
    payload: &RequirementsState,
) -> Result<(), String> {
    with_transaction(conn, || {
        let link_ids: Vec<&str> = payload.test_links.iter().map(|l| l.id.as_str()).collect();
        delete_absent_ids(conn, "pm_requirement_test_links", &link_ids)?;

        let req_ids: Vec<&str> = payload.requirements.iter().map(|r| r.id.as_str()).collect();
        delete_absent_ids(conn, "pm_requirements", &req_ids)?;

        {
            let mut req_stmt = conn
                .prepare(
                    "INSERT INTO pm_requirements (id, req_id, title, description, type, category, priority, status, rationale, acceptance_criteria, source, applies_to, last_verified_at, sort_order, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
                     ON CONFLICT(id) DO UPDATE SET
                       req_id = excluded.req_id,
                       title = excluded.title,
                       description = excluded.description,
                       type = excluded.type,
                       category = excluded.category,
                       priority = excluded.priority,
                       status = excluded.status,
                       rationale = excluded.rationale,
                       acceptance_criteria = excluded.acceptance_criteria,
                       source = excluded.source,
                       applies_to = excluded.applies_to,
                       last_verified_at = excluded.last_verified_at,
                       sort_order = excluded.sort_order,
                       created_at = excluded.created_at,
                       updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("Failed to prepare requirement upsert: {}", e))?;
            for req in &payload.requirements {
                req_stmt
                    .execute(params![
                        req.id,
                        req.req_id,
                        req.title,
                        req.description,
                        req.r#type,
                        req.category,
                        req.priority,
                        req.status,
                        req.rationale,
                        req.acceptance_criteria,
                        req.source,
                        req.applies_to,
                        req.last_verified_at,
                        req.sort_order,
                        req.created_at,
                        req.updated_at
                    ])
                    .map_err(|e| format!("Failed to insert requirement: {}", e))?;
            }
        }

        {
            let mut link_stmt = conn
                .prepare(
                    "INSERT INTO pm_requirement_test_links (id, requirement_id, test_case_id, created_at)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(id) DO UPDATE SET
                       requirement_id = excluded.requirement_id,
                       test_case_id = excluded.test_case_id,
                       created_at = excluded.created_at",
                )
                .map_err(|e| format!("Failed to prepare requirement test link upsert: {}", e))?;
            for link in &payload.test_links {
                link_stmt
                    .execute(params![
                        link.id,
                        link.requirement_id,
                        link.test_case_id,
                        link.created_at
                    ])
                    .map_err(|e| format!("Failed to insert requirement test link: {}", e))?;
            }
        }

        Ok(())
    })
}

pub fn requirements_load_impl(conn: &Connection) -> Result<RequirementsState, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, req_id, title, description, type, category, priority, status, rationale, acceptance_criteria, source, applies_to, last_verified_at, sort_order, created_at, updated_at \
             FROM pm_requirements ORDER BY sort_order, req_id",
        )
        .map_err(|e| format!("Failed to prepare requirements query: {}", e))?;
    let requirements: Vec<PmRequirement> = stmt
        .query_map([], |row| {
            Ok(PmRequirement {
                id: row.get(0)?,
                req_id: row.get(1)?,
                title: row.get(2)?,
                description: row.get(3)?,
                r#type: row.get(4)?,
                category: row.get(5)?,
                priority: row.get(6)?,
                status: row.get(7)?,
                rationale: row.get(8)?,
                acceptance_criteria: row.get(9)?,
                source: row.get(10)?,
                applies_to: row.get(11)?,
                last_verified_at: row.get(12)?,
                sort_order: row.get(13)?,
                created_at: row.get(14)?,
                updated_at: row.get(15)?,
            })
        })
        .map_err(|e| format!("Failed to query requirements: {}", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to read requirements: {}", e))?;

    let mut link_stmt = conn
        .prepare(
            "SELECT id, requirement_id, test_case_id, created_at \
             FROM pm_requirement_test_links ORDER BY created_at",
        )
        .map_err(|e| format!("Failed to prepare test links query: {}", e))?;
    let test_links: Vec<PmRequirementTestLink> = link_stmt
        .query_map([], |row| {
            Ok(PmRequirementTestLink {
                id: row.get(0)?,
                requirement_id: row.get(1)?,
                test_case_id: row.get(2)?,
                created_at: row.get(3)?,
            })
        })
        .map_err(|e| format!("Failed to query test links: {}", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to read test links: {}", e))?;

    Ok(RequirementsState {
        requirements,
        test_links,
    })
}
