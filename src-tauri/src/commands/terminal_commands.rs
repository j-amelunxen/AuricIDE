use crate::agents::pty::{
    write_to_session, TerminalSession, TerminalState, DEFAULT_PTY_COLS, DEFAULT_PTY_ROWS,
    PTY_RESIZED_EVENT,
};
use crate::utf8_stream;
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use std::io::Read;
use std::sync::Arc;
use tauri::Emitter;
use tokio::sync::Mutex as AsyncMutex;

/// A shell's output is emitted as `<prefix><id>`. Pinned by `backendNames.fixtures.json`.
pub const TERMINAL_OUTPUT_EVENT_PREFIX: &str = "terminal-out-";

pub(crate) fn pump_shell_reader<R: Read + Send + 'static>(
    mut reader: R,
    mut emit: impl FnMut(String),
) {
    use std::sync::mpsc::{self, RecvTimeoutError};

    let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(64);
    let reader_handle = std::thread::spawn(move || {
        let mut buffer = [0u8; 16_384];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if tx.send(buffer[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });

    let mut decoder = utf8_stream::Utf8StreamDecoder::new();
    let mut accumulated = String::new();
    let batch_interval = std::time::Duration::from_millis(16);
    let mut last_emit = std::time::Instant::now();

    loop {
        if accumulated.is_empty() {
            match rx.recv() {
                Ok(bytes) => {
                    accumulated.push_str(&decoder.push(&bytes));
                    last_emit = std::time::Instant::now();
                    if accumulated.len() > 32_000 {
                        emit(std::mem::take(&mut accumulated));
                    }
                }
                Err(_) => break,
            }
        } else {
            let remaining = batch_interval.saturating_sub(last_emit.elapsed());
            match rx.recv_timeout(remaining) {
                Ok(bytes) => {
                    accumulated.push_str(&decoder.push(&bytes));
                    if last_emit.elapsed() >= batch_interval || accumulated.len() > 32_000 {
                        emit(std::mem::take(&mut accumulated));
                        last_emit = std::time::Instant::now();
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    emit(std::mem::take(&mut accumulated));
                    last_emit = std::time::Instant::now();
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    }

    let _ = reader_handle.join();
    accumulated.push_str(&decoder.finish());
    if !accumulated.is_empty() {
        emit(accumulated);
    }
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn shell_spawn(
    id: String,
    command: String,
    args: Vec<String>,
    cwd: Option<String>,
    rows: Option<u16>,
    cols: Option<u16>,
    state: tauri::State<'_, TerminalState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    {
        let sessions = state.sessions.lock().unwrap();
        if sessions.contains_key(&id) {
            println!("Session '{}' already exists, skipping spawn", id);
            return Ok(());
        }
    }

    println!("Spawning PTY shell '{}' with id '{}'", command, id);

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.unwrap_or(DEFAULT_PTY_ROWS),
            cols: cols.unwrap_or(DEFAULT_PTY_COLS),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let mut cmd = CommandBuilder::new(&command);
    cmd.args(args);
    if let Some(ref c) = cwd {
        cmd.cwd(c);
    }
    // GUI apps on macOS launch with a minimal PATH — give terminal sessions
    // the same cached login-shell environment as every other spawned process.
    for (key, value) in crate::machine::cached_login_shell_env().await {
        cmd.env(key, value);
    }
    // Ensure child processes see a proper terminal type.
    // GUI apps on macOS do not inherit TERM from the user's shell.
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let session = Arc::new(AsyncMutex::new(TerminalSession {
        writer: Some(writer),
        master: Some(pair.master),
        rows: rows.unwrap_or(DEFAULT_PTY_ROWS),
        cols: cols.unwrap_or(DEFAULT_PTY_COLS),
    }));

    {
        let mut sessions = state.sessions.lock().unwrap();
        sessions.insert(id.clone(), session);
    }

    let app_stdout = app.clone();
    let id_stdout = id.clone();
    let sessions_cleanup = Arc::clone(&state.sessions);

    std::thread::spawn(move || {
        let event_name = format!("{TERMINAL_OUTPUT_EVENT_PREFIX}{id_stdout}");
        pump_shell_reader(reader, |batch| {
            let _ = app_stdout.emit(&event_name, batch);
        });
        let _ = child.wait();
        sessions_cleanup.lock().unwrap().remove(&id_stdout);
    });

    Ok(())
}

#[tauri::command]
pub async fn shell_write(
    id: String,
    data: String,
    state: tauri::State<'_, TerminalState>,
    drafts: tauri::State<'_, crate::agents::human_draft::HumanDraftsState>,
) -> Result<(), String> {
    // The console's keystrokes are the human's: the supervisor pingback
    // waits while they leave a message half typed.
    if let Some(agent_id) = crate::agents::pty::agent_of_session(&id) {
        drafts.observe(agent_id, &data, std::time::Instant::now());
    }
    write_to_session(&state, &id, &data).await
}

#[tauri::command]
pub async fn shell_resize(
    id: String,
    rows: u16,
    cols: u16,
    state: tauri::State<'_, TerminalState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let session_arc = {
        let sessions = state.sessions.lock().unwrap();
        sessions.get(&id).cloned().ok_or("Session not found")?
    };

    let mut session = session_arc.lock().await;
    if let Some(ref master) = session.master {
        master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;
    }
    let announcement = session.note_resize(&id, rows, cols);
    drop(session);
    if let Some(resized) = announcement {
        let _ = app.emit(PTY_RESIZED_EVENT, resized);
    }
    Ok(())
}
