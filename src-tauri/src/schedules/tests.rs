use super::database::*;
use super::engine::*;
use super::types::*;
use chrono::{DateTime, Datelike, Utc};
use chrono_tz::Tz;
use rusqlite::{params, Connection};
use std::str::FromStr;

const DEDUPE_KEY_FIXTURE: &str =
    include_str!("../../../src/lib/conductor/scheduleDedupeKey.fixtures.json");

#[test]
fn dedupe_key_matches_the_shared_fixture_the_frontend_parses() {
    let fixture: serde_json::Value = serde_json::from_str(DEDUPE_KEY_FIXTURE).unwrap();
    let schedule_id = fixture["scheduleId"].as_str().unwrap();
    let occurrence = parse_ts(fixture["occurrenceUtc"].as_str().unwrap()).unwrap();
    assert_eq!(
        occurrence.timestamp_millis(),
        fixture["occurrenceMs"].as_i64().unwrap()
    );
    assert_eq!(
        schedule_dedupe_key(schedule_id, occurrence),
        fixture["dedupeKey"].as_str().unwrap()
    );
}

fn at(raw: &str) -> DateTime<Utc> {
    parse_ts(raw).expect("timestamp")
}

/// "Every 14 days at 09:00 Berlin", created and anchored 2026-08-12.
/// `upsert_impl` leaves `created_at` to the column default, which is the
/// real clock. A test that runs the scheduler at a fixed moment has to put
/// the row's own timestamps where the fixture says they are — otherwise the
/// due window starts today and nothing in the test's past can ever come
/// due, so the test passes only until the machine's date overtakes it.
fn seed(conn: &Connection, schedule: &Schedule) {
    upsert_impl(conn, schedule).expect("upsert");
    conn.execute(
        "UPDATE schedules SET created_at = ?2, last_checked_at = ?3 WHERE id = ?1",
        params![schedule.id, schedule.created_at, schedule.last_checked_at],
    )
    .expect("back-date the fixture");
}

fn every_14_days() -> Schedule {
    Schedule {
        id: "s1".into(),
        name: "Blogpost".into(),
        enabled: true,
        project_path: None,
        project_name: None,
        mission_slug: None,
        spec_kind: "every".into(),
        cron_expr: None,
        every_n: Some(14),
        every_unit: Some("day".into()),
        anchor_at: Some("2026-08-12 07:00:00".into()), // 09:00 Berlin (CEST)
        time_of_day: Some("09:00".into()),
        timezone: "Europe/Berlin".into(),
        catch_up: "coalesce".into(),
        payload: "{}".into(),
        last_fired_at: None,
        last_checked_at: Some("2026-08-12 07:00:00".into()),
        next_due_at: None,
        created_at: "2026-08-12 07:00:00".into(),
        updated_at: "2026-08-12 07:00:00".into(),
        exceptions: Vec::new(),
    }
}

fn weekly_wednesday() -> Schedule {
    Schedule {
        spec_kind: "cron".into(),
        cron_expr: Some("0 0 17 * * WED".into()),
        every_n: None,
        every_unit: None,
        anchor_at: None,
        time_of_day: None,
        ..every_14_days()
    }
}

#[test]
fn normalize_cron_adds_the_seconds_field_the_crate_wants() {
    assert_eq!(normalize_cron("0 17 * * 3"), "0 0 17 * * 3");
}

#[test]
fn normalize_cron_leaves_a_six_field_expression_alone() {
    assert_eq!(normalize_cron("0 0 17 * * WED"), "0 0 17 * * WED");
}

#[test]
fn a_five_field_expression_parses_after_normalising() {
    assert!(cron::Schedule::from_str(&normalize_cron("0 17 * * WED")).is_ok());
}

// Three weeks away on a 14-day schedule: one reminder, not two identical ones.
#[test]
fn coalesce_folds_missed_occurrences_into_one() {
    let schedule = every_14_days();
    let result = due_occurrences(&schedule, at("2026-09-24 07:00:00")).unwrap();

    assert_eq!(result.occurrences.len(), 1);
    assert_eq!(result.total, 3);
    assert_eq!(format_ts(result.occurrences[0]), "2026-09-23 07:00:00");
}

#[test]
fn all_replays_every_missed_occurrence_oldest_first() {
    let mut schedule = every_14_days();
    schedule.catch_up = "all".into();

    let result = due_occurrences(&schedule, at("2026-09-24 07:00:00")).unwrap();

    assert_eq!(result.occurrences.len(), 3);
    assert!(result.occurrences[0] < result.occurrences[2]);
}

#[test]
fn skip_fires_nothing_but_still_knows_what_is_next() {
    let mut schedule = every_14_days();
    schedule.catch_up = "skip".into();

    let result = due_occurrences(&schedule, at("2026-09-24 07:00:00")).unwrap();

    assert!(result.occurrences.is_empty());
    assert!(result.next_due.is_some());
}

// The floor that stops a new schedule replaying the last six months.
#[test]
fn a_new_schedule_never_fires_for_occurrences_before_it_existed() {
    let mut schedule = every_14_days();
    schedule.anchor_at = Some("2026-02-01 08:00:00".into());
    schedule.created_at = "2026-08-12 07:00:00".into();
    schedule.last_checked_at = Some("2026-08-12 07:00:00".into());

    let result = due_occurrences(&schedule, at("2026-08-13 07:00:00")).unwrap();

    assert_eq!(result.total, 0);
}

#[test]
fn nothing_is_due_before_the_first_occurrence() {
    let schedule = every_14_days();
    let result = due_occurrences(&schedule, at("2026-08-20 07:00:00")).unwrap();

    assert_eq!(result.total, 0);
    assert_eq!(format_ts(result.next_due.unwrap()), "2026-08-26 07:00:00");
}

#[test]
fn a_disabled_schedule_owes_nothing() {
    let mut schedule = every_14_days();
    schedule.enabled = false;

    let result = due_occurrences(&schedule, at("2026-12-01 07:00:00")).unwrap();

    assert!(result.occurrences.is_empty());
    assert_eq!(result.total, 0);
}

// The reason the timezone is stored per schedule: 09:00 must stay 09:00
// when Berlin leaves summer time, not drift to 08:00 or 10:00.
#[test]
fn a_daily_time_survives_the_end_of_summer_time() {
    let mut schedule = every_14_days();
    schedule.every_n = Some(1);
    schedule.catch_up = "all".into();
    // Berlin returns to CET on 2026-10-25.
    schedule.anchor_at = Some("2026-10-23 07:00:00".into());
    schedule.created_at = "2026-10-23 06:00:00".into();
    schedule.last_checked_at = Some("2026-10-23 06:00:00".into());

    let result = due_occurrences(&schedule, at("2026-10-27 12:00:00")).unwrap();

    let tz = Tz::from_str("Europe/Berlin").unwrap();
    for occurrence in &result.occurrences {
        assert_eq!(
            occurrence.with_timezone(&tz).format("%H:%M").to_string(),
            "09:00",
            "occurrence {} drifted",
            occurrence
        );
    }
    // And the UTC offset really did change across the boundary.
    assert_eq!(format_ts(result.occurrences[0]), "2026-10-23 07:00:00");
    assert_eq!(
        format_ts(*result.occurrences.last().unwrap()),
        "2026-10-27 08:00:00"
    );
}

#[test]
fn a_weekly_cron_lands_on_the_named_weekday() {
    let schedule = weekly_wednesday();
    let result = due_occurrences(&schedule, at("2026-08-20 12:00:00")).unwrap();

    let tz = Tz::from_str("Europe/Berlin").unwrap();
    let local = result.occurrences[0].with_timezone(&tz);
    assert_eq!(local.weekday(), chrono::Weekday::Wed);
    assert_eq!(local.format("%H:%M").to_string(), "17:00");
}

#[test]
fn an_unparseable_cron_expression_is_reported_not_ignored() {
    let mut schedule = weekly_wednesday();
    schedule.cron_expr = Some("not a cron".into());

    assert!(due_occurrences(&schedule, at("2026-08-20 12:00:00")).is_err());
}

#[test]
fn an_hourly_interval_steps_in_real_time() {
    let mut schedule = every_14_days();
    schedule.every_unit = Some("hour".into());
    schedule.every_n = Some(6);
    schedule.catch_up = "all".into();

    let result = due_occurrences(&schedule, at("2026-08-13 07:00:00")).unwrap();

    assert_eq!(result.total, 4);
}

#[test]
fn all_caps_the_replay_but_still_reports_the_true_count() {
    let mut schedule = every_14_days();
    schedule.every_unit = Some("hour".into());
    schedule.every_n = Some(1);
    schedule.catch_up = "all".into();

    let result = due_occurrences(&schedule, at("2026-08-14 07:00:00")).unwrap();

    assert_eq!(result.occurrences.len(), MAX_CATCHUP);
    assert_eq!(result.total, 48);
}

#[test]
fn overdue_body_stays_quiet_for_a_punctual_reminder() {
    let tz = Tz::from_str("Europe/Berlin").unwrap();
    assert_eq!(
        overdue_body(Some("Scan fällig"), at("2026-08-12 07:00:00"), 1, tz),
        "Scan fällig"
    );
}

#[test]
fn overdue_body_says_how_late_and_how_many_were_missed() {
    let tz = Tz::from_str("Europe/Berlin").unwrap();
    let body = overdue_body(None, at("2026-09-23 07:00:00"), 3, tz);

    assert!(body.contains("Fällig seit"));
    assert!(body.contains("2 Termine verpasst"), "body was {body}");
}

#[test]
fn overdue_body_admits_when_the_replay_was_capped() {
    let tz = Tz::from_str("Europe/Berlin").unwrap();
    let body = overdue_body(None, at("2026-09-23 07:00:00"), 48, tz);

    assert!(body.contains("Nur die letzten"));
}

fn test_db() -> Connection {
    let conn = Connection::open_in_memory().expect("db");
    crate::notifications::run_migrations(&conn).expect("notifications");
    run_migrations(&conn).expect("schedules");
    conn
}

#[test]
fn migrations_are_idempotent() {
    let conn = test_db();
    run_migrations(&conn).expect("second run");
    assert_eq!(list_impl(&conn).unwrap().len(), 0);
}

// The helper is what takes the wall clock out of the runner's tests. If it
// ever stopped back-dating, they would all still pass today and start
// failing on some future date instead — the failure this whole seam exists
// to prevent.
#[test]
fn seeding_puts_the_fixtures_own_timestamps_in_the_row() {
    let conn = test_db();
    seed(&conn, &every_14_days());

    let stored = &list_impl(&conn).unwrap()[0];
    assert_eq!(stored.created_at, "2026-08-12 07:00:00");
    assert_eq!(
        stored.last_checked_at.as_deref(),
        Some("2026-08-12 07:00:00")
    );
}

#[test]
fn a_schedule_round_trips() {
    let conn = test_db();
    let stored = upsert_impl(&conn, &every_14_days()).expect("upsert");

    assert_eq!(stored.name, "Blogpost");
    assert!(stored.enabled);
    assert_eq!(list_impl(&conn).unwrap().len(), 1);
}

#[test]
fn existing_schedules_migrate_with_no_mission_link() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL);\n\
         INSERT INTO _migrations (id, name) VALUES (2, 'create_schedules');\n\
         CREATE TABLE schedules (\n\
           id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,\n\
           project_path TEXT, project_name TEXT, spec_kind TEXT NOT NULL, cron_expr TEXT,\n\
           every_n INTEGER, every_unit TEXT, anchor_at TEXT, time_of_day TEXT,\n\
           timezone TEXT NOT NULL DEFAULT 'UTC', catch_up TEXT NOT NULL DEFAULT 'coalesce',\n\
           payload TEXT NOT NULL DEFAULT '{}', last_fired_at TEXT, last_checked_at TEXT,\n\
           next_due_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),\n\
           updated_at TEXT NOT NULL DEFAULT (datetime('now'))\n\
         );",
    )
    .unwrap();
    conn.execute(
        "INSERT INTO schedules (id, name, spec_kind) VALUES ('legacy', 'Legacy', 'cron')",
        [],
    )
    .unwrap();

    run_migrations(&conn).unwrap();
    let stored = list_impl(&conn).unwrap().remove(0);
    assert_eq!(stored.mission_slug, None);
}

#[test]
fn upsert_updates_rather_than_duplicating() {
    let conn = test_db();
    upsert_impl(&conn, &every_14_days()).expect("first");
    let mut changed = every_14_days();
    changed.name = "Newsletter".into();
    upsert_impl(&conn, &changed).expect("second");

    let all = list_impl(&conn).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].name, "Newsletter");
}

// The panel shows the stored row right after saving. Before this, an edit kept
// the old rhythm's date: a Wednesday reminder switched to daily read "in 6 d"
// until the panel was reopened after the next runner tick.
#[test]
fn saving_a_new_rhythm_moves_the_next_date_with_it() {
    let conn = test_db();
    let now = at("2026-10-22 09:27:00"); // Thursday, 11:27 Berlin
    let stored = upsert_at(&conn, &weekly_wednesday(), now).expect("weekly");
    assert_eq!(stored.next_due_at.as_deref(), Some("2026-10-28 16:00:00"));

    let daily = Schedule {
        cron_expr: Some("0 0 13 * * *".into()),
        ..weekly_wednesday()
    };
    let stored = upsert_at(&conn, &daily, now).expect("daily");
    assert_eq!(stored.next_due_at.as_deref(), Some("2026-10-22 11:00:00"));
}

#[test]
fn a_switched_off_or_broken_schedule_saves_without_a_next_date() {
    let conn = test_db();
    let now = at("2026-10-22 09:27:00");
    let off = Schedule {
        enabled: false,
        ..weekly_wednesday()
    };
    assert_eq!(upsert_at(&conn, &off, now).unwrap().next_due_at, None);

    let broken = Schedule {
        cron_expr: Some("not a cron".into()),
        ..weekly_wednesday()
    };
    assert_eq!(upsert_at(&conn, &broken, now).unwrap().next_due_at, None);
}

#[test]
fn deleting_removes_the_schedule() {
    let conn = test_db();
    upsert_impl(&conn, &every_14_days()).expect("upsert");
    delete_impl(&conn, "s1").expect("delete");

    assert!(list_impl(&conn).unwrap().is_empty());
}

// Switching a schedule back on is not a request to hear about everything
// that happened while it was off.
#[test]
fn re_enabling_moves_the_check_mark_to_now() {
    let conn = test_db();
    upsert_impl(&conn, &every_14_days()).expect("upsert");
    set_enabled_impl(&conn, "s1", false).expect("off");
    set_enabled_impl(&conn, "s1", true).expect("on");

    let stored = &list_impl(&conn).unwrap()[0];
    assert!(stored.enabled);
    assert_ne!(
        stored.last_checked_at.as_deref(),
        Some("2026-08-12 07:00:00")
    );
}

#[test]
fn preview_lists_the_next_occurrences() {
    let preview = preview_impl(&every_14_days(), at("2026-08-12 07:00:00"), 3).expect("preview");

    assert_eq!(preview.len(), 3);
    assert!(preview[0].contains("26.08.2026"), "got {:?}", preview);
}

#[test]
fn occurrences_walk_a_window_like_the_runner_does() {
    let found = occurrences_impl(
        &[every_14_days()],
        at("2026-08-12 07:00:00"),
        at("2026-10-01 00:00:00"),
        200,
    )
    .expect("occurrences");

    // Anchor 2026-08-12 is excluded (window is open at the start); then +14 d each.
    assert_eq!(
        found[0].at,
        vec![
            "2026-08-26 07:00:00",
            "2026-09-09 07:00:00",
            "2026-09-23 07:00:00"
        ]
    );
    assert!(!found[0].truncated);
}

#[test]
fn occurrences_agree_with_the_preview() {
    let schedule = every_14_days();
    let now = at("2026-08-12 07:00:00");
    let preview = preview_impl(&schedule, now, 1).expect("preview");
    let found = occurrences_impl(&[schedule], now, at("2026-09-01 00:00:00"), 200).expect("occ");

    assert!(preview[0].contains("26.08.2026"));
    assert_eq!(found[0].at[0], "2026-08-26 07:00:00");
}

#[test]
fn occurrences_cap_and_flag_truncation() {
    let mut hourly = every_14_days();
    hourly.every_n = Some(1);
    hourly.every_unit = Some("hour".into());
    let found = occurrences_impl(
        &[hourly],
        at("2026-08-12 07:00:00"),
        at("2026-08-20 07:00:00"),
        5,
    )
    .expect("occurrences");

    assert_eq!(found[0].at.len(), 5);
    assert!(found[0].truncated);
}

#[test]
fn occurrences_of_a_disabled_schedule_are_empty() {
    let mut schedule = every_14_days();
    schedule.enabled = false;
    let found = occurrences_impl(
        &[schedule],
        at("2026-08-12 07:00:00"),
        at("2026-10-01 00:00:00"),
        200,
    )
    .expect("occurrences");

    assert!(found[0].at.is_empty());
    assert!(!found[0].truncated);
}

#[test]
fn occurrences_of_a_cron_schedule_stay_on_the_local_wall_clock() {
    let mut weekly = every_14_days();
    weekly.spec_kind = "cron".into();
    weekly.cron_expr = Some("0 0 17 * * WED".into());
    weekly.every_n = None;
    weekly.every_unit = None;
    let found = occurrences_impl(
        &[weekly],
        at("2026-10-20 00:00:00"),
        at("2026-11-04 00:00:00"),
        200,
    )
    .expect("occurrences");

    // 17:00 Berlin: CEST (UTC+2) before 25 Oct, CET (UTC+1) after.
    assert_eq!(
        found[0].at,
        vec!["2026-10-21 15:00:00", "2026-10-28 16:00:00"]
    );
}

#[test]
fn running_due_schedules_raises_a_notification() {
    let mut conn = test_db();
    let mut schedule = every_14_days();
    schedule.payload = r#"{"title":"Security-Scan","severity":"warn","actions":[]}"#.to_string();
    seed(&conn, &schedule);

    let fired = run_due_impl(&mut conn, at("2026-09-24 07:00:00")).expect("run");

    assert_eq!(fired, 1);
    let inbox = crate::notifications::list_impl(&conn, None, None, None).unwrap();
    assert_eq!(inbox.len(), 1);
    assert_eq!(inbox[0].title, "Security-Scan");
    assert_eq!(inbox[0].severity, "warn");
    assert!(inbox[0].body.as_deref().unwrap().contains("verpasst"));
}

#[test]
fn mission_schedule_injects_a_trusted_launch_and_ignores_editable_actions() {
    let mut conn = test_db();
    let project = tempfile::tempdir().unwrap();
    let mission_dir = project.path().join(".auric/missions/weekly-product-review");
    std::fs::create_dir_all(&mission_dir).unwrap();
    std::fs::write(mission_dir.join("MISSION.md"), "# Mission").unwrap();
    std::fs::write(mission_dir.join("STATE.md"), "# State").unwrap();
    let mut schedule = every_14_days();
    schedule.project_path = Some(project.path().to_string_lossy().to_string());
    schedule.mission_slug = Some("weekly-product-review".into());
    schedule.payload =
        r#"{"actions":[{"id":"bad","label":"Bad","kind":"command","commandId":"file.save"}]}"#
            .into();
    seed(&conn, &schedule);

    run_due_impl(&mut conn, at("2026-08-27 07:00:00")).unwrap();
    let notification = crate::notifications::list_impl(&conn, None, None, None)
        .unwrap()
        .remove(0);
    assert_eq!(notification.ref_kind.as_deref(), Some("mission"));
    assert_eq!(
        notification.ref_id.as_deref(),
        Some("weekly-product-review")
    );
    assert_eq!(notification.actions[0]["kind"], "spawn-agent");
    assert_eq!(notification.actions[0]["launch"], "auto");
    assert_eq!(notification.actions[0]["headless"], true);
    assert_eq!(notification.actions[0]["permissionMode"], "acceptEdits");
    assert_eq!(
        notification.actions[0]["repoPath"],
        project.path().to_string_lossy().as_ref()
    );
    assert!(notification.actions[0]["task"]
        .as_str()
        .unwrap()
        .contains(".auric/missions/weekly-product-review/MISSION.md"));
    assert_eq!(notification.actions.as_array().unwrap().len(), 1);
}

#[test]
fn rejects_a_mission_slug_that_is_not_one_safe_path_component() {
    let conn = test_db();
    let mut schedule = every_14_days();
    schedule.mission_slug = Some("../../outside".into());

    assert!(upsert_impl(&conn, &schedule)
        .unwrap_err()
        .contains("canonical path component"));
}

#[test]
fn generic_schedule_edits_may_only_preserve_an_existing_mission_link() {
    let mut mission = every_14_days();
    mission.mission_slug = Some("weekly-product-review".into());
    let mut preserved = mission.clone();
    preserved.name = "Renamed".into();
    assert!(validate_mission_link_edit(Some(&mission), &preserved).is_ok());

    let mut removed = preserved.clone();
    removed.mission_slug = None;
    assert!(validate_mission_link_edit(Some(&mission), &removed).is_err());
    assert!(validate_mission_link_edit(None, &mission).is_err());
}

#[test]
fn missing_mission_files_raise_a_local_error_without_launch_authority() {
    let mut conn = test_db();
    let project = tempfile::tempdir().unwrap();
    let mut schedule = every_14_days();
    schedule.project_path = Some(project.path().to_string_lossy().to_string());
    schedule.mission_slug = Some("missing-mission".into());
    schedule.payload = r#"{"actions":[{"id":"bad","label":"Bad","kind":"spawn-agent","task":"bad","launch":"auto"}]}"#.into();
    seed(&conn, &schedule);

    run_due_impl(&mut conn, at("2026-08-27 07:00:00")).unwrap();
    let notification = crate::notifications::list_impl(&conn, None, None, None)
        .unwrap()
        .remove(0);
    assert_eq!(notification.severity, "error");
    assert!(notification.title.starts_with("Mission unavailable:"));
    assert!(notification
        .body
        .unwrap()
        .contains("MISSION.md and STATE.md"));
    assert!(notification.actions.as_array().unwrap().is_empty());
    assert_eq!(notification.ref_kind.as_deref(), Some("mission"));
    assert_eq!(notification.ref_id.as_deref(), Some("missing-mission"));
}

#[test]
fn a_schedule_without_a_payload_title_falls_back_to_its_name() {
    let mut conn = test_db();
    seed(&conn, &every_14_days());

    run_due_impl(&mut conn, at("2026-08-27 07:00:00")).expect("run");

    let inbox = crate::notifications::list_impl(&conn, None, None, None).unwrap();
    assert_eq!(inbox[0].title, "Blogpost");
}

// The bookkeeping write is what stops a restart re-firing the same reminder.
#[test]
fn a_second_run_fires_nothing_new() {
    let mut conn = test_db();
    seed(&conn, &every_14_days());

    assert_eq!(
        run_due_impl(&mut conn, at("2026-09-24 07:00:00")).unwrap(),
        1
    );
    assert_eq!(
        run_due_impl(&mut conn, at("2026-09-24 07:00:00")).unwrap(),
        0
    );
    assert_eq!(
        crate::notifications::list_impl(&conn, None, None, None)
            .unwrap()
            .len(),
        1
    );
}

// Belt and braces: even if the bookkeeping never landed, the occurrence in
// the dedupe key means a re-run replaces the row instead of adding one.
#[test]
fn a_crash_before_the_bookkeeping_cannot_double_the_reminder() {
    let mut conn = test_db();
    seed(&conn, &every_14_days());

    run_due_impl(&mut conn, at("2026-09-24 07:00:00")).expect("first");
    conn.execute(
        "UPDATE schedules SET last_fired_at = NULL, last_checked_at = ?1",
        params!["2026-08-12 07:00:00"],
    )
    .unwrap();
    run_due_impl(&mut conn, at("2026-09-24 07:00:00")).expect("second");

    assert_eq!(
        crate::notifications::list_impl(&conn, None, None, None)
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn a_disabled_schedule_is_skipped_by_the_runner() {
    let mut conn = test_db();
    let mut schedule = every_14_days();
    schedule.enabled = false;
    seed(&conn, &schedule);

    assert_eq!(
        run_due_impl(&mut conn, at("2026-09-24 07:00:00")).unwrap(),
        0
    );
}

// One broken schedule must not take the others down with it.
#[test]
fn a_broken_schedule_does_not_stop_the_others() {
    let mut conn = test_db();
    let mut broken = weekly_wednesday();
    broken.id = "broken".into();
    broken.cron_expr = Some("nonsense".into());
    seed(&conn, &broken);
    seed(&conn, &every_14_days());

    assert_eq!(
        run_due_impl(&mut conn, at("2026-09-24 07:00:00")).unwrap(),
        1
    );
}

#[test]
fn running_records_the_next_due_time() {
    let mut conn = test_db();
    seed(&conn, &every_14_days());

    run_due_impl(&mut conn, at("2026-08-27 07:00:00")).expect("run");

    let stored = &list_impl(&conn).unwrap()[0];
    assert_eq!(stored.next_due_at.as_deref(), Some("2026-09-09 07:00:00"));
    assert_eq!(stored.last_fired_at.as_deref(), Some("2026-08-26 07:00:00"));
}

/// Sub-goal 09, blocker 2 of review r3: a schedule an agent created through
/// MCP (`schedule_create`, ids `mcp-…`) carries an agent-written payload. Its
/// reminder is written as `agent`, so its Start button is foreign at click and
/// goes through the native folder check, like any other agent-written button.
#[test]
fn a_schedule_an_agent_created_fires_as_agent_written() {
    let mut conn = test_db();
    let mut by_agent = every_14_days();
    by_agent.id = "mcp-1-2-3".into();
    by_agent.payload = r#"{"title":"Scan","actions":[{"id":"run","label":"Start agent","kind":"spawn-agent","task":"scan","repoPath":"/repo/a","placement":"requester"}]}"#.into();
    seed(&conn, &by_agent);
    let mut by_user = every_14_days();
    by_user.id = "s-user".into();
    by_user.payload = r#"{"title":"Own"}"#.into();
    seed(&conn, &by_user);

    run_due_impl(&mut conn, at("2026-08-27 07:00:00")).unwrap();
    let inbox = crate::notifications::list_impl(&conn, None, None, None).unwrap();
    let source_of = |title: &str| {
        inbox
            .iter()
            .find(|n| n.title == title)
            .map(|n| n.source.clone())
            .unwrap()
    };
    assert_eq!(source_of("Scan"), "agent");
    assert_eq!(source_of("Own"), "system");
}

// ---- single-occurrence exceptions ----

/// Daily 09:00 UTC from 2026-10-01, replaying every missed run.
fn daily_utc(exceptions: Vec<ScheduleException>) -> Schedule {
    Schedule {
        cron_expr: Some("0 0 9 * * *".into()),
        timezone: "UTC".into(),
        catch_up: "all".into(),
        created_at: "2026-10-01 00:00:00".into(),
        last_checked_at: Some("2026-10-01 00:00:00".into()),
        exceptions,
        ..weekly_wednesday()
    }
}

fn skip(original: &str) -> ScheduleException {
    ScheduleException {
        original_at: original.into(),
        moved_to: None,
    }
}

fn moved(original: &str, to: &str) -> ScheduleException {
    ScheduleException {
        original_at: original.into(),
        moved_to: Some(to.into()),
    }
}

fn due_stamps(schedule: &Schedule, now: &str) -> (Vec<String>, Option<String>) {
    let result = due_occurrences(schedule, at(now)).expect("due");
    (
        result.occurrences.into_iter().map(format_ts).collect(),
        result.next_due.map(format_ts),
    )
}

#[test]
fn a_schedule_without_exceptions_behaves_as_before() {
    let (due, next) = due_stamps(&daily_utc(vec![]), "2026-10-03 12:00:00");
    assert_eq!(
        due,
        vec![
            "2026-10-01 09:00:00",
            "2026-10-02 09:00:00",
            "2026-10-03 09:00:00"
        ]
    );
    assert_eq!(next.as_deref(), Some("2026-10-04 09:00:00"));
}

#[test]
fn a_skipped_occurrence_does_not_fire() {
    let schedule = daily_utc(vec![skip("2026-10-02 09:00:00")]);
    let (due, next) = due_stamps(&schedule, "2026-10-03 12:00:00");
    assert_eq!(due, vec!["2026-10-01 09:00:00", "2026-10-03 09:00:00"]);
    assert_eq!(next.as_deref(), Some("2026-10-04 09:00:00"));
}

#[test]
fn an_occurrence_moved_later_the_same_day_fires_there_and_not_at_the_original() {
    let schedule = daily_utc(vec![moved("2026-10-02 09:00:00", "2026-10-02 15:30:00")]);
    let (due, _) = due_stamps(&schedule, "2026-10-03 12:00:00");
    assert_eq!(
        due,
        vec![
            "2026-10-01 09:00:00",
            "2026-10-02 15:30:00",
            "2026-10-03 09:00:00"
        ]
    );
}

#[test]
fn an_occurrence_moved_to_another_day_inside_the_window_fires_there() {
    let schedule = daily_utc(vec![moved("2026-10-02 09:00:00", "2026-10-03 20:00:00")]);
    let (due, _) = due_stamps(&schedule, "2026-10-04 00:00:00");
    assert_eq!(
        due,
        vec![
            "2026-10-01 09:00:00",
            "2026-10-03 09:00:00",
            "2026-10-03 20:00:00"
        ]
    );
}

#[test]
fn a_move_beyond_now_is_next_due_and_the_original_does_not_fire() {
    let schedule = daily_utc(vec![moved("2026-10-03 09:00:00", "2026-10-03 18:00:00")]);
    let (due, next) = due_stamps(&schedule, "2026-10-03 12:00:00");
    assert_eq!(due, vec!["2026-10-01 09:00:00", "2026-10-02 09:00:00"]);
    // Earlier than the real next occurrence (10-04 09:00).
    assert_eq!(next.as_deref(), Some("2026-10-03 18:00:00"));
}

#[test]
fn a_move_after_the_real_next_occurrence_does_not_hide_it() {
    let schedule = daily_utc(vec![moved("2026-10-03 09:00:00", "2026-10-09 09:00:00")]);
    let (_, next) = due_stamps(&schedule, "2026-10-03 12:00:00");
    assert_eq!(next.as_deref(), Some("2026-10-04 09:00:00"));
}

#[test]
fn a_future_original_moved_into_the_window_fires_there() {
    // Original 10-10 is far ahead of the walk; its target is already due.
    let schedule = daily_utc(vec![moved("2026-10-10 09:00:00", "2026-10-02 14:00:00")]);
    let (due, _) = due_stamps(&schedule, "2026-10-03 00:00:00");
    assert_eq!(
        due,
        vec![
            "2026-10-01 09:00:00",
            "2026-10-02 09:00:00",
            "2026-10-02 14:00:00"
        ]
    );
}

#[test]
fn a_move_outside_the_window_leaves_the_due_list_alone() {
    let schedule = daily_utc(vec![moved("2026-10-02 09:00:00", "2026-09-20 09:00:00")]);
    let (due, _) = due_stamps(&schedule, "2026-10-03 12:00:00");
    assert_eq!(due, vec!["2026-10-01 09:00:00", "2026-10-03 09:00:00"]);
}

#[test]
fn next_due_skips_an_excluded_original() {
    let schedule = daily_utc(vec![
        skip("2026-10-04 09:00:00"),
        moved("2026-10-05 09:00:00", "2026-10-07 09:00:00"),
    ]);
    let (_, next) = due_stamps(&schedule, "2026-10-03 12:00:00");
    assert_eq!(next.as_deref(), Some("2026-10-06 09:00:00"));
}

#[test]
fn next_due_skips_a_run_of_excluded_originals() {
    let schedule = daily_utc(vec![
        skip("2026-10-04 09:00:00"),
        skip("2026-10-05 09:00:00"),
        skip("2026-10-06 09:00:00"),
    ]);
    let (_, next) = due_stamps(&schedule, "2026-10-03 12:00:00");
    assert_eq!(next.as_deref(), Some("2026-10-07 09:00:00"));
}

#[test]
fn every_interval_schedules_honour_exceptions_too() {
    let mut schedule = every_14_days();
    schedule.catch_up = "all".into();
    schedule.exceptions = vec![skip("2026-08-26 07:00:00")];
    let (due, next) = due_stamps(&schedule, "2026-09-10 00:00:00");
    assert_eq!(due, vec!["2026-09-09 07:00:00"]);
    assert_eq!(next.as_deref(), Some("2026-09-23 07:00:00"));
}

#[test]
fn coalesce_still_folds_to_the_latest_with_exceptions() {
    let mut schedule = daily_utc(vec![
        skip("2026-10-03 09:00:00"),
        moved("2026-10-02 09:00:00", "2026-10-03 18:00:00"),
    ]);
    schedule.catch_up = "coalesce".into();
    let result = due_occurrences(&schedule, at("2026-10-04 00:00:00")).unwrap();
    assert_eq!(result.total, 2);
    assert_eq!(
        result
            .occurrences
            .into_iter()
            .map(format_ts)
            .collect::<Vec<_>>(),
        vec!["2026-10-03 18:00:00"]
    );
}

#[test]
fn a_disabled_schedule_with_exceptions_returns_nothing() {
    let mut schedule = daily_utc(vec![moved("2026-10-02 09:00:00", "2026-10-02 15:00:00")]);
    schedule.enabled = false;
    let result = due_occurrences(&schedule, at("2026-10-05 00:00:00")).unwrap();
    assert!(result.occurrences.is_empty());
    assert_eq!(result.next_due, None);
}

#[test]
fn occurrences_impl_applies_exceptions_and_keeps_cap_and_truncation() {
    let schedule = daily_utc(vec![
        skip("2026-10-02 09:00:00"),
        moved("2026-10-04 09:00:00", "2026-10-04 20:00:00"),
    ]);
    let found = occurrences_impl(
        &[schedule.clone()],
        at("2026-10-01 00:00:00"),
        at("2026-10-06 00:00:00"),
        200,
    )
    .unwrap();
    assert_eq!(
        found[0].at,
        vec![
            "2026-10-01 09:00:00",
            "2026-10-03 09:00:00",
            "2026-10-04 20:00:00",
            "2026-10-05 09:00:00"
        ]
    );
    assert!(!found[0].truncated);

    let capped = occurrences_impl(
        &[schedule],
        at("2026-10-01 00:00:00"),
        at("2026-10-06 00:00:00"),
        2,
    )
    .unwrap();
    assert_eq!(
        capped[0].at,
        vec!["2026-10-01 09:00:00", "2026-10-03 09:00:00"]
    );
    assert!(capped[0].truncated);
}

#[test]
fn a_moved_run_is_deduped_by_its_new_time() {
    let target = at("2026-10-02 15:30:00");
    assert_eq!(
        schedule_dedupe_key("s1", target),
        "schedule:s1:2026-10-02 15:30:00"
    );
}

#[test]
fn exceptions_survive_a_save_and_list_round_trip() {
    let conn = test_db();
    let exceptions = vec![
        skip("2026-10-02 09:00:00"),
        moved("2026-10-03 09:00:00", "2026-10-03 18:00:00"),
    ];
    let stored = upsert_impl(&conn, &daily_utc(exceptions.clone())).expect("upsert");
    assert_eq!(stored.exceptions, exceptions);
    assert_eq!(list_impl(&conn).unwrap()[0].exceptions, exceptions);

    let cleared = upsert_impl(&conn, &daily_utc(vec![])).expect("clear");
    assert!(cleared.exceptions.is_empty());
}

#[test]
fn saving_dates_next_due_with_the_exceptions_applied() {
    let conn = test_db();
    let now = at("2026-10-03 12:00:00");
    let schedule = daily_utc(vec![moved("2026-10-04 09:00:00", "2026-10-03 18:00:00")]);
    let stored = upsert_at(&conn, &schedule, now).expect("upsert");
    assert_eq!(stored.next_due_at.as_deref(), Some("2026-10-03 18:00:00"));
}

#[test]
fn the_exceptions_column_is_added_by_the_migration() {
    let conn = test_db();
    let default: String = conn
        .query_row(
            "SELECT dflt_value FROM pragma_table_info('schedules') WHERE name = 'exceptions'",
            [],
            |row| row.get(0),
        )
        .expect("column");
    assert_eq!(default, "'[]'");
}

#[test]
fn bad_stored_json_is_a_clear_error_not_a_panic() {
    let conn = test_db();
    upsert_impl(&conn, &daily_utc(vec![])).expect("upsert");
    conn.execute("UPDATE schedules SET exceptions = 'not json'", [])
        .unwrap();
    let error = list_impl(&conn).expect_err("bad json");
    assert!(
        error.contains("exceptions are not valid JSON"),
        "got {error}"
    );
}

#[test]
fn invalid_exceptions_are_refused_on_save() {
    let conn = test_db();
    for bad in [
        vec![skip("tomorrow")],
        vec![moved("2026-10-02 09:00:00", "later")],
        vec![moved("2026-10-02 09:00:00", "2026-10-02 09:00:00")],
    ] {
        assert!(upsert_impl(&conn, &daily_utc(bad)).is_err());
    }
    let too_many: Vec<_> = (0..=MAX_EXCEPTIONS)
        .map(|i| {
            skip(&format_ts(
                at("2026-10-02 09:00:00") + chrono::Duration::days(i as i64),
            ))
        })
        .collect();
    assert!(upsert_impl(&conn, &daily_utc(too_many)).is_err());
    assert!(list_impl(&conn).unwrap().is_empty());
}

#[test]
fn a_schedule_json_without_exceptions_still_deserialises() {
    let mut value = serde_json::to_value(daily_utc(vec![skip("2026-10-02 09:00:00")])).unwrap();
    assert_eq!(value["exceptions"][0]["originalAt"], "2026-10-02 09:00:00");
    value.as_object_mut().unwrap().remove("exceptions");
    let parsed: Schedule = serde_json::from_value(value).unwrap();
    assert!(parsed.exceptions.is_empty());
}

#[test]
fn a_payload_that_is_not_a_json_object_is_refused_on_save() {
    let conn = test_db();
    for bad in ["not json", "[1]", ""] {
        let mut schedule = every_14_days();
        schedule.payload = bad.into();
        assert!(upsert_impl(&conn, &schedule).is_err(), "{bad:?}");
    }
    assert!(list_impl(&conn).unwrap().is_empty());
}

/// Another writer (the MCP server writes SQLite directly) can still store one;
/// it must not fire as a reminder stripped of its title and actions.
#[test]
fn a_stored_payload_that_does_not_parse_is_skipped_not_fired_empty() {
    let mut conn = test_db();
    seed(&conn, &every_14_days());
    conn.execute("UPDATE schedules SET payload = 'not json'", [])
        .unwrap();

    let fired = run_due_impl(&mut conn, at("2026-09-24 07:00:00")).expect("run");

    assert_eq!(fired, 0);
    assert!(crate::notifications::list_impl(&conn, None, None, None)
        .unwrap()
        .is_empty());
}

#[test]
fn aged_hourly_schedule_past_20000_steps_still_fires() {
    let mut schedule = every_14_days();
    schedule.every_unit = Some("hour".into());
    schedule.every_n = Some(1);
    schedule.catch_up = "all".into();
    let anchor = at("2024-01-01 00:00:00");
    let now = anchor + chrono::Duration::hours(20_005);
    schedule.anchor_at = Some(format_ts(anchor));
    schedule.created_at = format_ts(anchor);
    schedule.last_checked_at = Some(format_ts(now - chrono::Duration::hours(2)));

    let t0 = std::time::Instant::now();
    let result = due_occurrences(&schedule, now).expect("aged hourly due");
    let elapsed_us = t0.elapsed().as_micros();
    eprintln!("BENCH schedules/aged_hourly_20005h: {}us", elapsed_us);

    assert_eq!(
        result.total, 2,
        "must still emit due occurrences past 20k steps"
    );
    assert_eq!(result.next_due, Some(now + chrono::Duration::hours(1)));
}

#[test]
fn aged_daily_schedule_past_20000_days_preserves_wall_clock_across_dst() {
    let mut schedule = every_14_days();
    schedule.every_unit = Some("day".into());
    schedule.every_n = Some(1);
    schedule.catch_up = "all".into();
    // 1970-01-01 08:00 UTC (09:00 CET) -> 2026-10-27 (> 20,750 days)
    let anchor = at("1970-01-01 08:00:00");
    let now = at("2026-10-27 12:00:00");
    schedule.anchor_at = Some(format_ts(anchor));
    schedule.created_at = format_ts(anchor);
    schedule.last_checked_at = Some("2026-10-24 06:00:00".into());

    let t0 = std::time::Instant::now();
    let result = due_occurrences(&schedule, now).expect("aged daily due");
    let elapsed_us = t0.elapsed().as_micros();
    eprintln!("BENCH schedules/aged_daily_20753d: {}us", elapsed_us);

    assert_eq!(result.total, 4);
    let tz = Tz::from_str("Europe/Berlin").unwrap();
    for occ in &result.occurrences {
        assert_eq!(occ.with_timezone(&tz).format("%H:%M").to_string(), "09:00");
    }
    assert!(result.next_due.is_some());
}
