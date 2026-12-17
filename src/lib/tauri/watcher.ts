import { invoke } from './invoke';

/** Batches of file changes under a watched directory. */
export const FILE_EVENTS_EVENT = 'file-events';

/** The seeding walk finished. Folder dates are in the cache. */
export const FOLDER_DATES_READY_EVENT = 'folder-dates-ready';

export interface FsChangeEvent {
  path: string;
  /**
   * The event changed a file's bytes or metadata, never which paths exist
   * (Rust classifies notify's event kind). Absent counts as structural.
   */
  contentOnly?: boolean;
  /**
   * Whether the path existed when the watcher sent its batch. Absent means
   * unknown, and callers must then assume the worst.
   */
  exists?: boolean;
}

export async function watchDirectory(path: string): Promise<void> {
  await invoke('watch_directory', { path });
}

export async function unwatchDirectory(path: string): Promise<void> {
  await invoke('unwatch_directory', { path });
}

function subscribe<T>(eventName: string, onPayload: (payload: T) => void): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;

  const setup = async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      if (disposed) return;

      const unsub = await listen<T>(eventName, (event) => {
        onPayload(event.payload);
      });

      if (disposed) {
        try {
          unsub();
        } catch {
          // Listener may already have been unregistered by Tauri
        }
      } else {
        unlisten = unsub;
      }
    } catch (err) {
      console.error('Failed to setup FS change listener:', err);
    }
  };

  setup();

  return () => {
    disposed = true;
    if (unlisten) {
      try {
        unlisten();
      } catch {
        // Listener may already have been unregistered by Tauri
      }
      unlisten = null;
    }
  };
}

export function onFsChange(callback: (event: FsChangeEvent) => void): () => void {
  // Rust collects a burst of changes into one batch rather than one IPC
  // message per path; the callback still sees them one at a time.
  return subscribe<FsChangeEvent[]>(FILE_EVENTS_EVENT, (batch) => {
    for (const change of batch) callback(change);
  });
}

export function onFolderDatesReady(callback: (root: string) => void): () => void {
  return subscribe<string>(FOLDER_DATES_READY_EVENT, callback);
}
