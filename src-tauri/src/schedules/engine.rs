use super::types::vocabulary;
use super::types::*;
use chrono::{DateTime, Days, NaiveTime, Utc};
use chrono_tz::Tz;
use serde::Serialize;
use std::collections::HashSet;
use std::str::FromStr;

/// Walks a fixed interval, keeping the wall clock where the user put it.
///
/// Days and weeks step through the local calendar, not through 86 400 seconds:
/// "every 21 days at 09:00" stays 09:00 across a DST change. Hours step in real
/// time, because an hourly job means every hour that actually passes.
pub fn every_occurrences(
    schedule: &Schedule,
    tz: Tz,
    from: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Result<Walk, String> {
    let n = schedule
        .every_n
        .filter(|n| *n > 0)
        .ok_or("every_n must be positive")?;
    let unit = schedule.every_unit.as_deref().unwrap_or(vocabulary::DAY);
    let anchor = schedule
        .anchor_at
        .as_deref()
        .and_then(parse_ts)
        .ok_or("anchor_at is required for an interval schedule")?;

    let mut due = Vec::new();
    let mut next_due = None;

    if unit == vocabulary::HOUR {
        let step = chrono::Duration::hours(n);
        let step_secs = step.num_seconds();
        let mut at = if from > anchor && step_secs > 0 {
            let skip = (from - anchor).num_seconds() / step_secs;
            anchor + chrono::Duration::seconds(skip * step_secs)
        } else {
            anchor
        };
        for _ in 0..MAX_ITERATIONS {
            if at > now {
                next_due = Some(at);
                break;
            }
            if at > from {
                due.push(at);
            }
            at += step;
        }
        return Ok((due, next_due));
    }

    let step_days = if unit == vocabulary::WEEK { n * 7 } else { n } as u64;
    let anchor_local = anchor.with_timezone(&tz);
    let time = schedule
        .time_of_day
        .as_deref()
        .and_then(|raw| NaiveTime::parse_from_str(raw, "%H:%M").ok())
        .unwrap_or_else(|| anchor_local.time());
    let anchor_date = anchor_local.date_naive();
    let from_local_date = from.with_timezone(&tz).date_naive();
    // Subtract 1 day safety margin so DST transitions near midnight never skip past `from`.
    let safe_target = from_local_date
        .checked_sub_days(Days::new(1))
        .unwrap_or(from_local_date);
    let mut date = if safe_target > anchor_date && step_days > 0 {
        let skip = (safe_target - anchor_date).num_days() as u64 / step_days;
        anchor_date
            .checked_add_days(Days::new(skip * step_days))
            .unwrap_or(anchor_date)
    } else {
        anchor_date
    };

    for _ in 0..MAX_ITERATIONS {
        let at = resolve_local(tz, date.and_time(time));
        if at > now {
            next_due = Some(at);
            break;
        }
        if at > from {
            due.push(at);
        }
        date = match date.checked_add_days(Days::new(step_days)) {
            Some(next) => next,
            None => break,
        };
    }

    Ok((due, next_due))
}

pub fn cron_occurrences(
    schedule: &Schedule,
    tz: Tz,
    from: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Result<Walk, String> {
    let expr = schedule
        .cron_expr
        .as_deref()
        .ok_or("cron_expr is required for a cron schedule")?;
    let parsed = cron::Schedule::from_str(&normalize_cron(expr))
        .map_err(|e| format!("Invalid cron expression \"{}\": {}", expr, e))?;

    let mut due = Vec::new();
    let mut next_due = None;

    for at in parsed.after(&from.with_timezone(&tz)).take(MAX_ITERATIONS) {
        let at_utc = at.with_timezone(&Utc);
        if at_utc > now {
            next_due = Some(at_utc);
            break;
        }
        due.push(at_utc);
    }

    Ok((due, next_due))
}

/// The raw series walk for a schedule's kind, before any exception.
fn walk_series(
    schedule: &Schedule,
    tz: Tz,
    from: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Result<Walk, String> {
    match schedule.spec_kind.as_str() {
        vocabulary::CRON => cron_occurrences(schedule, tz, from, now),
        vocabulary::EVERY => every_occurrences(schedule, tz, from, now),
        other => Err(format!("Unknown schedule kind: {}", other)),
    }
}

/// The one place exceptions are applied; `due_occurrences` and
/// `occurrences_impl` both walk through here.
///
/// A skipped or moved-away original is dropped. A move becomes an occurrence
/// at its target wherever that falls in `(from, now]`, independent of the
/// walker's own series, and counts for `next_due` when it lies after `now`.
/// If the walker's next date is itself an excluded original, the walk
/// continues from it, at most once per exception.
fn walk_with_exceptions(
    schedule: &Schedule,
    tz: Tz,
    from: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Result<Walk, String> {
    let (mut due, mut next_due) = walk_series(schedule, tz, from, now)?;
    if schedule.exceptions.is_empty() {
        return Ok((due, next_due));
    }

    let excluded: HashSet<DateTime<Utc>> = schedule
        .exceptions
        .iter()
        .filter_map(|e| parse_ts(&e.original_at))
        .collect();
    due.retain(|at| !excluded.contains(at));

    for _ in 0..=schedule.exceptions.len() {
        match next_due {
            Some(next) if excluded.contains(&next) => {
                next_due = walk_series(schedule, tz, next, next)?.1;
            }
            _ => break,
        }
    }

    for target in schedule
        .exceptions
        .iter()
        .filter_map(|e| e.moved_to.as_deref().and_then(parse_ts))
    {
        if target > from && target <= now {
            due.push(target);
        } else if target > now {
            next_due = Some(next_due.map_or(target, |next| next.min(target)));
        }
    }
    due.sort();
    due.dedup();

    Ok((due, next_due))
}

/// Everything this schedule owed between its last check and now.
///
/// Pure, with `now` passed in — a catch-up algorithm that reads the clock
/// itself can only be tested by waiting.
pub fn due_occurrences(schedule: &Schedule, now: DateTime<Utc>) -> Result<DueResult, String> {
    if !schedule.enabled {
        return Ok(DueResult {
            occurrences: Vec::new(),
            total: 0,
            next_due: None,
        });
    }

    let tz = timezone_of(schedule);
    let from = window_start(schedule).unwrap_or(now);

    let (all, next_due) = walk_with_exceptions(schedule, tz, from, now)?;

    let total = all.len();
    let occurrences = match schedule.catch_up.as_str() {
        // Three weeks away must not produce three identical reminders; one that
        // says how overdue it is carries strictly more information.
        vocabulary::COALESCE => all.last().copied().into_iter().collect(),
        vocabulary::SKIP => Vec::new(),
        _ => all.into_iter().take(MAX_CATCHUP).collect(),
    };

    Ok(DueResult {
        occurrences,
        total,
        next_due,
    })
}

/// The body text for a fired reminder, saying plainly how late it is.
pub fn overdue_body(base: Option<&str>, occurrence: DateTime<Utc>, total: usize, tz: Tz) -> String {
    let mut parts: Vec<String> = Vec::new();
    if let Some(text) = base.filter(|t| !t.trim().is_empty()) {
        parts.push(text.to_string());
    }

    if total > 1 {
        let local = occurrence.with_timezone(&tz);
        parts.push(format!(
            "Fällig seit {} · {} Termine verpasst",
            local.format("%a %d.%m. %H:%M"),
            total - 1
        ));
    }
    if total > MAX_CATCHUP {
        parts.push(format!("Nur die letzten {} werden gezeigt.", MAX_CATCHUP));
    }

    parts.join(" · ")
}

/// The next few occurrences, for the editor's preview. A schedule you only
/// discover is wrong three weeks later is a trap.
pub fn preview_impl(
    schedule: &Schedule,
    now: DateTime<Utc>,
    count: usize,
) -> Result<Vec<String>, String> {
    let tz = timezone_of(schedule);
    let mut probe = schedule.clone();
    // Preview looks forward from now, whatever the stored bookkeeping says.
    probe.last_fired_at = None;
    probe.last_checked_at = Some(format_ts(now));
    probe.created_at = format_ts(now);
    probe.enabled = true;

    let mut out = Vec::new();
    let mut at = now;
    for _ in 0..count {
        let result = due_occurrences(&probe, at)?;
        match result.next_due {
            Some(next) => {
                out.push(
                    next.with_timezone(&tz)
                        .format("%a %d.%m.%Y %H:%M")
                        .to_string(),
                );
                at = next;
                probe.last_checked_at = Some(format_ts(next));
            }
            None => break,
        }
    }

    Ok(out)
}

/// Hard ceiling over every schedule of one `occurrences_impl` call, so a view
/// over hundreds of schedules cannot ask for an unbounded answer.
pub const MAX_OCCURRENCES_TOTAL: usize = 3_000;

/// One schedule's occurrences inside a window, for the calendar and timeline.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleOccurrences {
    pub schedule_id: String,
    /// UTC `YYYY-MM-DD HH:MM:SS`, oldest first.
    pub at: Vec<String>,
    /// More occurrences exist in the window than `at` holds.
    pub truncated: bool,
}

/// Every occurrence of the given schedules in `(from, to]`.
///
/// The same walkers the runner uses, so a view can never show a run the
/// runner would not make. Disabled schedules owe nothing and come back empty,
/// and `created_at` is the floor just as in `window_start`. Per-schedule
/// `per_schedule_cap` and the overall `MAX_OCCURRENCES_TOTAL` cut the lists
/// and set `truncated`, so the caller can say the picture is partial.
pub fn occurrences_impl(
    schedules: &[Schedule],
    from: DateTime<Utc>,
    to: DateTime<Utc>,
    per_schedule_cap: usize,
) -> Result<Vec<ScheduleOccurrences>, String> {
    let mut remaining = MAX_OCCURRENCES_TOTAL;
    let mut out = Vec::with_capacity(schedules.len());

    for schedule in schedules {
        let mut result = ScheduleOccurrences {
            schedule_id: schedule.id.clone(),
            at: Vec::new(),
            truncated: false,
        };
        if schedule.enabled && to > from {
            let tz = timezone_of(schedule);
            let floor = parse_ts(&schedule.created_at).map_or(from, |c| c.max(from));
            let (all, _) = walk_with_exceptions(schedule, tz, floor, to)?;
            let limit = per_schedule_cap.min(remaining);
            result.truncated = all.len() > limit;
            result.at = all.into_iter().take(limit).map(format_ts).collect();
            remaining -= result.at.len();
        }
        out.push(result);
    }

    Ok(out)
}

/// The dedupe key a fired schedule stamps on its notification.
///
/// The frontend reads the occurrence back out of this key (`scheduleOccurrenceMs`
/// in `src/lib/conductor/scheduledRun.ts`) to decide whether an automatic
/// conductor start is still fresh, so the format is a contract: both sides are
/// tested against `src/lib/conductor/scheduleDedupeKey.fixtures.json`. The
/// occurrence is written in UTC — a local-time stamp here would read as hours
/// stale over there and turn every automatic start into a button.
pub fn schedule_dedupe_key(schedule_id: &str, occurrence: DateTime<Utc>) -> String {
    format!("schedule:{}:{}", schedule_id, format_ts(occurrence))
}
