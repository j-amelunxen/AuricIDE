use portable_pty::{native_pty_system, PtySize};

#[test]
fn test_pty_resize_after_clone_reader_and_take_writer() {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("Failed to open PTY");

    // Clone reader and take writer — same sequence as shell_spawn
    let _reader = pair.master.try_clone_reader().expect("clone reader");
    let _writer = pair.master.take_writer().expect("take writer");

    // Resize should still work on the master
    pair.master
        .resize(PtySize {
            rows: 50,
            cols: 120,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("resize after clone_reader + take_writer should succeed");
}

#[test]
fn pump_shell_reader_flushes_trailing_chunk_while_pipe_stays_open() {
    use std::io::Write;
    use std::sync::mpsc;

    let (pipe_rx, mut pipe_tx) = std::io::pipe().expect("pipe");
    let (out_tx, out_rx) = mpsc::channel::<String>();

    let pump_handle = std::thread::spawn(move || {
        crate::commands::terminal_commands::pump_shell_reader(pipe_rx, move |chunk| {
            let _ = out_tx.send(chunk);
        });
    });

    // Write first chunk, sleep >16ms so it emits, then write second chunk while keeping pipe open.
    pipe_tx.write_all(b"first").unwrap();
    pipe_tx.flush().unwrap();
    let first = out_rx
        .recv_timeout(std::time::Duration::from_millis(200))
        .expect("first chunk should flush");
    assert_eq!(first, "first");

    pipe_tx.write_all(b"second").unwrap();
    pipe_tx.flush().unwrap();
    let second = out_rx.recv_timeout(std::time::Duration::from_millis(150));

    drop(pipe_tx);
    pump_handle.join().unwrap();
    assert_eq!(
        second.as_deref(),
        Ok("second"),
        "second chunk must flush within 150ms even while shell waits for input"
    );
}
