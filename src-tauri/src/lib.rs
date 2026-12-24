mod agent_log;
mod agent_persistence;
mod agent_usage;
pub mod agent_waiting;
mod agent_window;
mod agents;
mod ansi;
mod app_config;
mod auric_env;
#[cfg(test)]
mod backend_names_tests;
mod capability_tokens;
mod cc_usage;
mod clipboard;
mod code_index;
pub mod commands;
mod connectors;
mod control_socket;
pub mod crashlog;
mod database;
mod delivery;
mod excalidraw;
pub mod external_agents;
mod extra_mcp;
mod formatter;
mod git;
mod ignored_repos;
mod inbox;
mod json_store;
mod llm;
mod machine;
mod mcp;
mod memory_report;
#[cfg(target_os = "macos")]
mod menu;
mod menu_bar;
mod missions;
mod node_runtime;
mod notifications;
mod project_icons;
mod project_path;
mod project_skills;
mod provider_policy;
mod providers;
pub mod quota_blocks;
mod recent_creations;
mod recent_projects;
mod schedules;
mod supervisor;
mod supervisor_link;
mod task_log;
mod themes;
mod ui_watchdog;
mod usage_limits;
mod utf8_stream;
mod video_import;
mod webview_prefs;

use agents::AgentManagerState;
pub use commands::*;
use database::DatabaseState;
use git::*;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

#[cfg(all(feature = "e2e-webdriver", not(debug_assertions)))]
compile_error!("the e2e-webdriver feature must never be linked into a release artifact");

/// `identifier` in `tauri.conf.json`: the folder name of `app_data_dir()` and
/// of the bundled app's WebKit store. For code that runs before Tauri is up.
pub(crate) const BUNDLE_ID: &str = "com.auricide.ide";

// Only the macOS application menu emits these; elsewhere the fixture test reads them.
/// A menu item with a dotted id runs that frontend command.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) const MENU_COMMAND_EVENT: &str = "menu:command";
/// Cmd+W in the main window: the frontend closes its active tab.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) const MENU_CLOSE_TAB_EVENT: &str = "menu:close-tab";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
// code-gate: complexity-cyclomatic, complexity-function-length - the Tauri builder chain; one line per command and plugin, pre-existing shape
pub fn run() {
    let builder = tauri::Builder::default()
        // The plugin's default level is Trace, which made `notify` log every
        // single filesystem event — formatted and appended to the log file,
        // thousands per second during a build in the open project.
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(if cfg!(debug_assertions) {
                    tauri_plugin_log::log::LevelFilter::Debug
                } else {
                    tauri_plugin_log::log::LevelFilter::Info
                })
                .level_for("notify", tauri_plugin_log::log::LevelFilter::Warn)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(menu_bar::on_shortcut)
                .build(),
        );

    // Both WDIO plugins are intentionally unavailable unless the dedicated
    // E2E Cargo feature is selected. Normal dev and release artifacts never
    // register the evaluator nor the embedded WebDriver HTTP server. The
    // embedded service sets this runtime sentinel only for the child it owns;
    // launching a leftover feature-enabled binary by hand fails closed.
    #[cfg(feature = "e2e-webdriver")]
    let builder = match std::env::var("WDIO_EMBEDDED_SERVER").as_deref() {
        Ok("true") => builder
            .plugin(tauri_plugin_wdio::init())
            .plugin(tauri_plugin_wdio_webdriver::init()),
        _ => panic!("e2e-webdriver binary requires the WDIO-managed runtime sentinel"),
    };

    let builder = builder
        .setup(|app| {
            if let Ok(log_dir) = app.path().app_log_dir() {
                crashlog::set_crash_log_dir(log_dir);
            }
            ui_watchdog::start(app.handle());
            app.manage(menu_bar::MenuBarState::default());
            app.manage(providers::new_provider_registry(Some(app.handle())));

            let recent_projects_path = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())?
                .join("recent-projects.json");
            app.manage(recent_projects::RecentProjectsState::initialize(
                recent_projects_path,
            ));
            // Application credentials are Rust-owned and mode 0600. Delivery
            // workers read Pushover configuration from this path on every
            // drain, so credential rotation never requires an app restart.
            let credentials_path = app_config::credentials_path_in(
                &app.path().app_data_dir().map_err(|e| e.to_string())?,
            );
            app.manage(app_config::AppCredentialsState::new(
                credentials_path.clone(),
            ));
            // The notification inbox is app-global, not per project: agents run
            // in several repos at once here, and a message must still be waiting
            // when you come back to the project it came from.
            let notifications_db =
                notifications::db_path_in(&app.path().app_data_dir().map_err(|e| e.to_string())?);
            match notifications::init_db(&notifications_db) {
                Ok(conn) => {
                    let delivery_router = delivery::DeliveryRouterState::new(
                        notifications_db.clone(),
                        credentials_path.clone(),
                    );
                    let handle = app.handle().clone();
                    let watcher_delivery = delivery_router.clone();
                    let watcher = notifications::watch_inbox(&notifications_db, move || {
                        let _ = handle.emit(notifications::CHANGED_EVENT, ());
                        watcher_delivery.wake();
                    })
                    .map_err(|error| {
                        eprintln!("Notification inbox watcher unavailable: {error}");
                        error
                    })
                    .ok();
                    // Slots held by an instance that crashed would block its
                    // missions for good; its agents died with it.
                    if let Err(error) = notifications::release_orphaned_launch_claims_impl(
                        &conn,
                        &notifications::process_is_alive,
                    ) {
                        eprintln!("Launch claims: could not free orphaned slots: {error}");
                    }
                    // Runs whose IDE process is gone cannot be running,
                    // whichever of their writes got lost.
                    if let Err(error) = notifications::reconcile_orphaned_launch_runs_impl(
                        &conn,
                        &notifications::process_is_alive,
                    ) {
                        eprintln!("Launch runs: could not mark orphaned runs: {error}");
                    }
                    app.manage(notifications::NotificationsState {
                        conn: std::sync::Mutex::new(conn),
                        watcher: std::sync::Mutex::new(watcher),
                    });
                    delivery_router.wake();
                    // Nothing else wakes the worker when a delayed retry comes
                    // due, and the inbox watcher above may be missing.
                    let fallback_delivery = delivery_router.clone();
                    std::thread::spawn(move || loop {
                        std::thread::sleep(std::time::Duration::from_secs(30));
                        fallback_delivery.wake();
                    });
                    app.manage(delivery_router);
                    schedules::commands::spawn_schedule_runner(app.handle().clone());
                }
                // A missing inbox must not stop the IDE from opening. The
                // commands then fail loudly per call instead.
                Err(error) => eprintln!("Notification inbox unavailable: {error}"),
            }

            // The GTD inbox is app-global for the same reason: a captured
            // thought does not yet belong to any one project.
            let task_inbox_db =
                inbox::db_path_in(&app.path().app_data_dir().map_err(|e| e.to_string())?);
            match inbox::init_db(&task_inbox_db) {
                Ok(conn) => {
                    app.manage(inbox::InboxState {
                        conn: std::sync::Mutex::new(conn),
                        attachments_dir: inbox::attachments_dir_in(
                            &app.path().app_data_dir().map_err(|e| e.to_string())?,
                        ),
                    });
                }
                // A missing inbox must not stop the IDE from opening either.
                Err(error) => eprintln!("Task inbox unavailable: {error}"),
            }

            // The agent activity log is app-global for the same reason. Only
            // the path is settled here: the store opens its database on first
            // use, so a user who leaves history off never gets a file.
            app.manage(agent_log::AgentLogState::new(agent_log::db_path_in(
                &app.path().app_data_dir().map_err(|e| e.to_string())?,
            )));

            // The webview's own localStorage is scoped by data store and page
            // origin, neither of which matches between the dev binary and the
            // bundled app. Mirroring it here puts it on the same footing as
            // everything else the backend keeps: one file, one identifier.
            let webview_prefs_path = webview_prefs::prefs_path_in(
                &app.path().app_data_dir().map_err(|e| e.to_string())?,
            );
            app.manage(webview_prefs::WebviewPrefsState::new(webview_prefs_path));

            // CLI quota readings for the status bar. The service reads its own
            // on/off switch out of the mirror above on every call, so nothing
            // here decides whether it runs — only where it keeps its state.
            app.manage(usage_limits::UsageLimitsService::new(
                app.path().app_data_dir().map_err(|e| e.to_string())?,
            ));
            usage_limits::install_claude_watcher(app.handle());
            external_agents::spawn_startup_retry(app.handle().clone());
            usage_limits::spawn_usage_limits_runner(app.handle().clone());

            // Historical spend, read from the CLIs' own transcripts. Separate
            // from the quota above on purpose: that one is a fuel gauge, this
            // one is a logbook, and neither can be derived from the other.
            app.manage(cc_usage::CcUsageService::new(
                app.path().app_data_dir().ok(),
                app.path().resource_dir().ok(),
                app.path().home_dir().map_err(|e| e.to_string())?,
            ));

            let starred_projects_path = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())?
                .join("starred-projects.json");
            app.manage(recent_projects::StarredProjectsState::initialize(
                starred_projects_path,
            ));

            // Restart persistence: agents running when the app last quit are
            // loaded as "interrupted" and offered for resume in the frontend.
            let persistence_path = app
                .path()
                .app_data_dir()
                .ok()
                .map(|d| d.join("active-agents.json"));
            let persistence = agent_persistence::new_agent_persistence_state(persistence_path);
            // Dated ids of interrupted agents still shown in the UI: the id
            // allocator never goes below them (agents/ids.rs).
            let newest_restored = persistence.lock().ok().and_then(|p| p.newest_dated_id());
            // Agents whose run already has its verdict ended; only letting go
            // of their anchor did not land. They are not offered for resume.
            if let (Some(inbox), Ok(mut p)) = (
                app.try_state::<notifications::NotificationsState>(),
                persistence.lock(),
            ) {
                if let Ok(conn) = inbox.conn.lock() {
                    let is_final = |uid: &str, agent: &str| {
                        notifications::launch_run_is_final_for(&conn, uid, agent).unwrap_or(false)
                    };
                    let ended = agents::launch_runs::settled(&p.interrupted(), &is_final);
                    if let Err(error) = p.settle(&ended) {
                        // They are out of the list already; the file follows
                        // with the next save that works.
                        eprintln!("Agent persistence: {error}");
                    }
                }
            }
            // The launch runs of the others would otherwise report `running`
            // for good.
            let left_behind = persistence
                .lock()
                .map(|p| p.interrupted())
                .unwrap_or_default();
            app.manage(persistence);
            for run in agents::launch_runs::interrupted(&left_behind) {
                agents::launch_runs::record(app.handle(), run);
            }
            {
                // Ids are kept in the app data folder, shared by the dev and
                // the installed build, so they never repeat across runs.
                let manager_state = app.state::<AgentManagerState>().inner().clone();
                let ids_dir = app.path().app_data_dir().ok();
                tauri::async_runtime::block_on(async move {
                    let mut manager = manager_state.lock().await;
                    manager.ids = match ids_dir {
                        Some(dir) => agents::ids::IdAllocator::durable(&dir),
                        None => agents::ids::IdAllocator::unavailable(
                            "The app data folder is unknown, so agent ids cannot be saved.",
                        ),
                    };
                    if let Some(newest) = newest_restored {
                        manager.ids.raise_floor(newest);
                    }
                });
            }

            // Pre-resolve the login-shell environment in the background so the
            // first agent spawn doesn't pay for it (see machine::warm_shell_env_cache).
            tauri::async_runtime::spawn(machine::warm_shell_env_cache());

            // External agent control (`docs/design-agent-control.md`). Last,
            // so every state a request can touch is managed before the first
            // connection is accepted. The supervisor link
            // (`docs/design-supervisor-link.md`) shares its dispatcher.
            let dispatcher = control_socket::dispatcher(app.handle());
            control_socket::start(app.handle(), dispatcher.clone());
            control_socket::pingback::start(dispatcher.clone());
            supervisor::memory::start(app.handle());
            supervisor_link::start(app.handle(), dispatcher);
            Ok(())
        })
        .manage(DatabaseState {
            connections: Mutex::new(HashMap::new()),
        })
        .manage(agents::new_agent_manager_state())
        .manage(agents::output_buffer::new_output_buffers_state())
        .manage(control_socket::PendingRequestsState::default())
        .manage(agents::run_results::new_run_results_state())
        .manage(agents::human_draft::HumanDraftsState::default())
        .manage(mcp::McpServerState::new())
        .manage(Arc::new(recent_creations::RecentCreations::default()))
        .manage(WatcherState {
            watchers: Mutex::new(HashMap::new()),
        })
        .manage(agents::pty::TerminalState::default())
        .manage(code_index::open_projects::CodeIndexState::default())
        .invoke_handler(tauri::generate_handler![
            control_socket::control_respond,
            control_socket::control_ready,
            copy_supervisor_image_attachments,
            agents::run_results::agent_run_results_forget,
            menu_bar::menu_bar_sync,
            connectors::connector_inspect,
            extra_mcp::extra_mcp_inspect,
            supervisor::supervisor_policy_get,
            supervisor::supervisor_policy_set,
            supervisor_link::policy::supervisor_link_policy_get,
            supervisor_link::policy::supervisor_link_policy_set,
            supervisor_link::policy::supervisor_link_jobs_usage,
            supervisor_link::policy::supervisor_link_policy_effective,
            supervisor_link::proposals::supervisor_link_proposals,
            supervisor_link::proposals::supervisor_link_proposal_decide,
            supervisor::supervisor_resolve_tool,
            supervisor::runs::supervisor_runs_list,
            supervisor::runs::supervisor_run_files,
            supervisor::managers::manager_list,
            supervisor::managers::manager_promote,
            supervisor::managers::manager_create,
            supervisor::managers::manager_rename,
            supervisor::managers::manager_archive,
            supervisor::managers::manager_restore,
            supervisor::managers::manager_remove,
            supervisor::managers::manager_instructions,
            supervisor::memory::manager_memory,
            supervisor::memory::manager_validate,
            provider_policy::project_provider_policy_get,
            agent_window::open_agent_window,
            agent_window::focus_agent_window,
            agent_window::focus_main_window,
            read_directory,
            exists,
            is_dir,
            list_all_files,
            get_project_files_info,
            search_in_files,
            read_file,
            read_file_base64,
            write_file,
            write_file_base64,
            copy_file,
            delete_file,
            create_directory,
            move_path,
            save_temp_image,
            save_image_to_path,
            get_scratch_dir,
            check_cli_status,
            clipboard::clipboard_write_text,
            clipboard::clipboard_read_text,
            watch_directory,
            unwatch_directory,
            shell_spawn,
            shell_write,
            agents::terminal_input::agent_send_message,
            shell_resize,
            git_status,
            git_discover_repos,
            git_projects_dirty,
            git_branch_info,
            git_diff,
            diff_files,
            git_stage,
            git_unstage,
            git_commit,
            git_push,
            git_log_since,
            git_discard,
            git_list_branches,
            git_blame,
            git_diff_commit,
            git_graph_log,
            git_refs,
            git_commit_detail,
            git_checkout,
            git_branch_create,
            git_branch_rename,
            git_branch_delete,
            git_tag_create,
            git_tag_delete,
            git_cherry_pick,
            git_revert,
            git_diff_ref_files,
            git_diff_file_ref,
            git_worktree_add,
            git_worktree_list,
            git_worktree_remove,
            git_default_branch,
            git_worktree_merge_into_default,
            git_merge_state,
            git_conflict_file,
            git_conflict_origins,
            git_resolve_conflict,
            git_resolve_conflict_side,
            git_merge_abort,
            git_merge_conclude,
            git_merge_branch,
            git_merge_preview,
            git_operation_step,
            git_apply_patch,
            git_merge_base,
            list_agents,
            spawn_agent,
            kill_agent,
            rename_agent,
            list_interrupted_agents,
            resume_interrupted_agent,
            discard_interrupted_agent,
            providers::commands::list_providers,
            providers::commands::import_provider,
            themes::commands::list_themes,
            themes::commands::import_theme,
            get_prompt_template,
            get_system_memory,
            init_project_db,
            db_get,
            db_set,
            db_delete,
            db_list,
            db_export,
            db_import,
            close_project_db,
            pm_save,
            pm_load,
            pm_load_history,
            goals_load_status_history,
            pm_clear,
            pm_latest_ticket_review,
            agent_prompt_history_add,
            agent_prompt_history_list,
            blueprints_save,
            blueprints_load,
            requirements_save,
            requirements_load,
            notifications::commands::notifications_dispatch,
            notifications::commands::notifications_list,
            notifications::commands::notifications_mark_read,
            notifications::commands::notifications_mark_all_read,
            notifications::commands::notifications_answer,
            notifications::commands::notifications_record_launch_run,
            notifications::commands::notifications_claim_launch,
            notifications::commands::notifications_release_launch_claim,
            notifications::commands::notifications_save_launch_grant,
            notifications::commands::notifications_revoke_launch_grant,
            notifications::commands::notifications_list_launch_grants,
            notifications::commands::notifications_unread_count,
            notifications::commands::notifications_clear,
            notifications::commands::notifications_delete,
            inbox_list,
            inbox_add,
            inbox_update,
            inbox_dismiss,
            inbox_assign,
            inbox_unassign,
            inbox_attach,
            inbox_attach_text,
            inbox_detach,
            inbox_set_ticket_status,
            inbox_capture_ticket,
            projects_pm_overview,
            agent_log::commands::agent_log_append,
            agent_log::commands::agent_log_load,
            agent_log::commands::agent_log_prune,
            agent_log::commands::agent_log_purge,
            schedules::commands::schedules_list,
            schedules::commands::schedules_upsert,
            schedules::commands::schedules_delete,
            schedules::commands::schedules_set_enabled,
            schedules::commands::schedules_preview,
            schedules::commands::schedules_occurrences,
            missions::commands::mission_create,
            delivery::worker::pushover_send_test,
            goals_save,
            goals_load,
            append_metrics_log,
            ui_watchdog::ui_pong,
            ui_watchdog::record_ui_stall,
            crashlog::commands::report_frontend_crash,
            crashlog::commands::list_crash_logs,
            crashlog::commands::read_crash_log,
            llm::commands::llm_call,
            excalidraw::commands::excalidraw_test_connection,
            excalidraw::commands::excalidraw_list_collections,
            excalidraw::commands::excalidraw_list_scenes,
            excalidraw::commands::excalidraw_get_scene_content,
            excalidraw::commands::excalidraw_scene_url,
            mcp::commands::mcp_launch_spec,
            mcp::commands::start_mcp,
            mcp::commands::stop_mcp,
            mcp::commands::mcp_status,
            set_menu_command_states,
            recent_projects::recent_projects_list,
            recent_projects::recent_projects_import,
            recent_projects::recent_projects_add,
            recent_projects::recent_projects_remove,
            recent_projects::starred_projects_list,
            recent_projects::starred_projects_import,
            recent_projects::starred_projects_add,
            recent_projects::starred_projects_remove,
            recent_projects::starred_projects_update_settings,
            webview_prefs::webview_prefs_sync,
            webview_prefs::webview_prefs_set,
            webview_prefs::webview_prefs_remove,
            app_config::app_credential_list,
            app_config::app_credential_set,
            app_config::app_credential_replace_namespace,
            usage_limits::usage_limits_read,
            usage_limits::usage_limits_refresh,
            cc_usage::cc_usage_plugins,
            cc_usage::cc_usage_report,
            agent_usage::agent_usage_load,
            agent_usage::agent_usage_reprice,
            external_agents::external_agents_list,
            agent_waiting::agent_waiting_list,
            external_agents::external_agent_close,
            project_skills::project_skills_list,
            project_icons::project_icon_candidates,
            video_import::video_import_analyze_media,
            video_import::video_import_preflight,
            machine::machine_dependencies,
            formatter::format_document,
            code_index::commands::code_languages,
            code_index::commands::code_occurrences,
            code_index::commands::code_declarations,
            code_index::commands::code_usages,
            code_index::commands::code_atlas,
            code_index::commands::code_index_open,
            code_index::commands::code_index_status,
            video_import::video_import_install_local,
            video_import::video_import_save_process,
            video_import::video_import_clear
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                use agent_window::DestroyedAction;
                let app = window.app_handle().clone();
                // Only the main window going away ends work. The agent window
                // is a view: closing it must not book a single agent as killed.
                match agent_window::destroyed_action(window.label()) {
                    DestroyedAction::EndAgents => {
                        agent_window::destroy_agent_window(&app);
                        tauri::async_runtime::spawn(agents::cleanup_all_agents(app));
                    }
                    DestroyedAction::AnnounceAgentWindowClosed => {
                        agent_window::announce_state(&app, false);
                    }
                    DestroyedAction::Nothing => {}
                }
            }
        });

    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|handle| {
            use tauri::menu::{Menu, MenuItem, MenuItemKind};

            let menu = Menu::default(handle)?;
            for item in menu.items()? {
                let MenuItemKind::Submenu(submenu) = item else {
                    continue;
                };
                let is_file_menu = submenu.text().map(|t| t == "File").unwrap_or(false);
                for (position, sub_item) in submenu.items()?.iter().enumerate() {
                    let is_close_window = match sub_item {
                        MenuItemKind::Predefined(predefined) => predefined
                            .text()
                            .map(|t| t == "Close Window")
                            .unwrap_or(false),
                        _ => false,
                    };
                    if !is_close_window {
                        continue;
                    }
                    submenu.remove_at(position)?;
                    if is_file_menu {
                        submenu.insert(
                            &MenuItem::with_id(
                                handle,
                                "close_tab",
                                "Close Tab",
                                true,
                                Some("CmdOrCtrl+W"),
                            )?,
                            position,
                        )?;
                        submenu.insert(
                            &MenuItem::with_id(
                                handle,
                                "close_window",
                                "Close Window",
                                true,
                                Some("Shift+CmdOrCtrl+W"),
                            )?,
                            position + 1,
                        )?;
                    }
                    break;
                }
            }
            menu::extend_with_commands(handle, &menu)?;
            menu::polish_standard_items(&menu)?;

            Ok(menu)
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            match id.as_str() {
                "close_tab" => {
                    // Cmd+W closes what is focused: the agent window has no
                    // editor tab to close, so there it closes the window.
                    let focused = app
                        .webview_windows()
                        .into_values()
                        .find(|w| w.is_focused().unwrap_or(false));
                    let label = focused.as_ref().map(|w| w.label());
                    match (agent_window::close_tab_target(label), focused.as_ref()) {
                        (agent_window::CloseTabTarget::AgentWindow, Some(window)) => {
                            let _ = window.close();
                        }
                        _ => {
                            let _ = app.emit(MENU_CLOSE_TAB_EVENT, ());
                        }
                    }
                }
                "close_window" => {
                    let focused = app
                        .webview_windows()
                        .into_values()
                        .find(|w| w.is_focused().unwrap_or(false));
                    if let Some(window) = focused {
                        let _ = window.close();
                    }
                }
                other if other.contains('.') => {
                    let _ = app.emit(MENU_COMMAND_EVENT, other);
                }
                _ => {}
            }
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
