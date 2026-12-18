//! Proposed size / cost / use-for text for Antigravity models that the
//! checked-in or machine-local static catalog does not describe yet.
//!
//! THIS FILE IS THE ONE PLACE TO ADJUST THOSE NUMBERS. Nothing here comes from
//! the vendor: `agy models` only lists ids and labels, and neither the CLI help
//! nor its changelog says how big a model is or what it costs. Claude Opus /
//! Sonnet follow the ranks the owner already had in the static catalog.
//! Gemini 4 Neon / Carbon / Hydrogen are a **proposal** (order of the CLI list
//! plus which families offer `xhigh`), not a fact. Orchestrator models get no
//! rank on purpose, so no supervisor ever picks one as "smallest model".
//!
//! A static entry in `dynamic-providers/antigravity.json` always wins over
//! anything proposed here (see `model_catalog::merge_catalog`).
//!
//! Codex: `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.3-astra` and `gpt-6.1-terra` are listed by the
//! CLI but have no static entry. Their numbers are a **PROPOSAL** (no official
//! source): each mirrors its sibling model (`gpt-6.1-sol`, `gpt-6-astra`,
//! `gpt-5.6-terra`). `gpt-5.6-sol` and `gpt-5.6-terra` are hidden by the codex
//! CLI and stay shown as unavailable on purpose; they are not proposed here.

/// What the catalog shows for a model it has no static entry for.
#[derive(Debug, Clone, PartialEq)]
pub struct ProposedMeta {
    pub rank: Option<i64>,
    pub relative_cost: Option<f64>,
    pub use_for: Option<&'static str>,
}

const EFFORTS: [(&str, i64); 4] = [("xhigh", 3), ("high", 2), ("medium", 1), ("low", 0)];

const USE_LARGE: &str = "Proposal: architecture across modules and tricky debugging.";
const USE_MID: &str = "Proposal: the default: driving a browser, reading text, normal coding.";
const USE_SMALL: &str = "Proposal: lookups, formatting, yes/no checks and short summaries.";

/// Split `claude-opus-5-5-high` into (`claude-opus-5-5`, effort step).
fn split_effort(id: &str) -> Option<(&str, i64)> {
    EFFORTS.iter().find_map(|(suffix, step)| {
        id.strip_suffix(suffix)
            .and_then(|rest| rest.strip_suffix('-'))
            .map(|family| (family, *step))
    })
}

/// Base rank, base cost for a family (the id without its effort suffix).
fn family_base(family: &str) -> Option<(i64, f64)> {
    match family {
        "claude-opus-5-5" => Some((3, 3.0)),
        "claude-sonnet-5-5" => Some((2, 1.0)),
        "gemini-4-neon" => Some((3, 3.0)),
        "gemini-4-carbon" => Some((2, 2.0)),
        "gemini-4-hydrogen" => Some((1, 1.0)),
        _ => None,
    }
}

/// Proposal for one Antigravity model id; `None` when nothing sensible can be
/// said (unknown family, orchestrators).
pub fn antigravity_proposal(model_id: &str) -> Option<ProposedMeta> {
    let id = model_id.to_ascii_lowercase();
    if id.contains("orchestrator") {
        return None;
    }
    let (family, step) = split_effort(&id)?;
    let (base_rank, base_cost) = family_base(family)?;
    // Low effort is one size smaller, as the owner's old catalog had it.
    let rank = if step == 0 {
        (base_rank - 1).max(1)
    } else {
        base_rank
    };
    let cost = (base_cost + step as f64).clamp(1.0, 5.0);
    let use_for = match rank {
        3.. => USE_LARGE,
        2 => USE_MID,
        _ => USE_SMALL,
    };
    Some(ProposedMeta {
        rank: Some(rank),
        relative_cost: Some(cost),
        use_for: Some(use_for),
    })
}

const CODEX_USE_ASTRA: &str =
    "Proposal: only for a stated reason: the hardest open-ended problems.";
const CODEX_USE_SOL: &str =
    "Proposal: architecture across modules and tricky debugging a smaller model could not crack.";
const CODEX_USE_TERRA: &str =
    "Proposal: the default: driving a browser, reading text or pages, collecting data, normal coding and fixes.";

/// PROPOSAL (no official source) for codex models the static catalog lacks.
/// Exact ids only: other codex ids keep the name-based rank guess.
pub fn codex_proposal(model_id: &str) -> Option<ProposedMeta> {
    let (rank, cost, use_for) = match model_id.to_ascii_lowercase().as_str() {
        "gpt-6.2-sol" => (3, 6.0, CODEX_USE_SOL),
        "gpt-6.2-astra" | "gpt-6.3-astra" => (4, 12.0, CODEX_USE_ASTRA),
        "gpt-6.1-terra" => (2, 3.0, CODEX_USE_TERRA),
        _ => return None,
    };
    Some(ProposedMeta {
        rank: Some(rank),
        relative_cost: Some(cost),
        use_for: Some(use_for),
    })
}

/// Proposal for any provider that has one.
pub fn proposal_for(provider_id: &str, model_id: &str) -> Option<ProposedMeta> {
    match provider_id {
        "antigravity" => antigravity_proposal(model_id),
        "codex" => codex_proposal(model_id),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_models_follow_the_owner_ranks() {
        let opus_high = antigravity_proposal("claude-opus-5-5-high").unwrap();
        assert_eq!(opus_high.rank, Some(3));
        assert_eq!(opus_high.relative_cost, Some(5.0));
        assert_eq!(
            antigravity_proposal("claude-opus-5-5-low").unwrap().rank,
            Some(2)
        );
        assert_eq!(
            antigravity_proposal("claude-sonnet-5-5-medium")
                .unwrap()
                .rank,
            Some(2)
        );
        assert_eq!(
            antigravity_proposal("claude-sonnet-5-5-low").unwrap().rank,
            Some(1)
        );
    }

    #[test]
    fn gemini_four_families_get_a_marked_proposal() {
        let neon = antigravity_proposal("gemini-4-neon-xhigh").unwrap();
        assert_eq!(neon.rank, Some(3));
        assert_eq!(neon.relative_cost, Some(5.0));
        assert!(neon.use_for.unwrap().starts_with("Proposal:"));
        assert_eq!(
            antigravity_proposal("gemini-4-carbon-medium").unwrap().rank,
            Some(2)
        );
        assert_eq!(
            antigravity_proposal("gemini-4-hydrogen-low").unwrap().rank,
            Some(1)
        );
    }

    #[test]
    fn orchestrators_and_unknown_families_stay_unranked() {
        assert_eq!(antigravity_proposal("gemini-pro-orchestrator-neon"), None);
        assert_eq!(antigravity_proposal("gemini-pro-orchestrator-argon"), None);
        assert_eq!(antigravity_proposal("gemini-pro-orchestrator"), None);
        assert_eq!(antigravity_proposal("gemini-5-whatever-high"), None);
        assert_eq!(antigravity_proposal("gemini-4-argon-low"), None);
    }

    #[test]
    fn codex_proposals_mirror_their_siblings() {
        let sol = codex_proposal("gpt-6.2-sol").unwrap();
        assert_eq!((sol.rank, sol.relative_cost), (Some(3), Some(6.0)));
        let astra = codex_proposal("gpt-6.2-astra").unwrap();
        assert_eq!((astra.rank, astra.relative_cost), (Some(4), Some(12.0)));
        let astra3 = codex_proposal("gpt-6.3-astra").unwrap();
        assert_eq!((astra3.rank, astra3.relative_cost), (Some(4), Some(12.0)));
        let terra = codex_proposal("gpt-6.1-terra").unwrap();
        assert_eq!((terra.rank, terra.relative_cost), (Some(2), Some(3.0)));
        for meta in [sol, astra, terra] {
            assert!(meta.use_for.unwrap().starts_with("Proposal:"));
        }
    }

    #[test]
    fn hidden_and_unknown_codex_models_get_no_proposal() {
        assert_eq!(codex_proposal("gpt-5.6-sol"), None);
        assert_eq!(codex_proposal("gpt-5.6-terra"), None);
        assert_eq!(codex_proposal("gpt-9-whatever"), None);
        assert_eq!(proposal_for("grok", "gpt-6.2-sol"), None);
    }
}
