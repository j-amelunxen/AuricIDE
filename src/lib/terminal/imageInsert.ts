import { invoke } from '../tauri/invoke';
import { useStore } from '../store';
import { dragPointToClient, nativeDragPointSpace } from '../ui/dragPoint';

/**
 * Warp-style image handling for terminals: pasting an image saves it to the
 * app cache and inserts its file path; dropping files inserts their paths.
 * CLI agents (Claude Code etc.) pick the path up as an image attachment.
 */

export function extractImageFiles(data: DataTransfer | null): File[] {
  if (!data?.items) return [];
  const files: File[] = [];
  for (const item of Array.from(data.items)) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

export function shellQuotePath(path: string): string {
  if (/^[A-Za-z0-9_\-./~]+$/.test(path)) return path;
  return `'${path.replace(/'/g, "'\\''")}'`;
}

export function buildPathInsert(paths: string[]): string {
  return paths.map(shellQuotePath).join(' ') + ' ';
}

const ABSOLUTE_IMAGE_PATH =
  /(?:'([^']+\.(?:png|jpe?g|gif|webp|heic))'|"([^"]+\.(?:png|jpe?g|gif|webp|heic))"|(\/[\S]+\.(?:png|jpe?g|gif|webp|heic)))/giu;

/** Finds quoted (space-safe) and plain absolute image paths in terminal input. */
export function absoluteImagePaths(text: string): string[] {
  return [...text.matchAll(ABSOLUTE_IMAGE_PATH)].map((match) => match[1] ?? match[2] ?? match[3]);
}

/** Replaces image paths with their copies, preserving the rest of a human's message. */
export async function rewriteSupervisorImagePaths(agentId: string, text: string): Promise<string> {
  const sources = absoluteImagePaths(text);
  if (sources.length === 0) return text;
  const copies = await copySupervisorImagePaths(agentId, sources);
  let index = 0;
  return text.replace(ABSOLUTE_IMAGE_PATH, () => shellQuotePath(copies[index++]));
}

/** Copies paths through the backend only for the restricted supervisor terminal. */
export async function copySupervisorImagePaths(
  agentId: string,
  paths: string[]
): Promise<string[]> {
  return await invoke<string[]>('copy_supervisor_image_attachments', { agentId, paths });
}

/**
 * Turns a dropped/pasted image path into a path Claude can read from its
 * restricted run folder. The callback makes the existing toast system optional
 * for callers outside the main terminal.
 */
export async function insertSupervisorImages(
  agentId: string,
  paths: string[],
  sendText: (text: string) => void,
  onCopied?: (count: number) => void
): Promise<void> {
  const copied = await copySupervisorImagePaths(agentId, paths);
  sendText(buildPathInsert(copied));
  onCopied?.(copied.length);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * The paste or drop was already taken from the target, so a failure to save
 * the image says so rather than leaving the gesture to vanish.
 */
export function reportImageSaveFailure(error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  useStore.getState().showToast(`Could not save the image: ${reason}`, 'error');
}

/** Persist a pasted image into the app cache; returns the absolute file path. */
export async function saveTempImage(file: File): Promise<string> {
  const base64Data = await fileToDataUrl(file);
  return invoke<string>('save_temp_image', { base64Data });
}

/**
 * Intercept image pastes (capture phase) and report the saved cache paths.
 * Text pastes pass through untouched.
 */
export function attachSavedImagePaste(
  container: HTMLElement,
  onPaths: (paths: string[]) => void
): () => void {
  const onPaste = (event: Event) => {
    const images = extractImageFiles((event as ClipboardEvent).clipboardData);
    if (images.length === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    Promise.all(images.map(saveTempImage))
      .then((paths) => onPaths(paths))
      .catch(reportImageSaveFailure);
  };
  container.addEventListener('paste', onPaste, true);
  return () => container.removeEventListener('paste', onPaste, true);
}

/**
 * Intercept image pastes on a terminal container (capture phase, so it runs
 * before xterm's own paste handler). Text pastes pass through untouched.
 */
export function attachImagePaste(
  container: HTMLElement,
  sendText: (text: string) => void
): () => void {
  return attachSavedImagePaste(container, (paths) => sendText(buildPathInsert(paths)));
}

/** Like `attachImagePaste`, but makes raw clipboard screenshots durable inside a supervisor run. */
export function attachSupervisorImagePaste(
  container: HTMLElement,
  agentId: string,
  sendText: (text: string) => void,
  onCopied?: (count: number) => void
): () => void {
  return attachSavedImagePaste(container, (paths) => {
    void insertSupervisorImages(agentId, paths, sendText, onCopied);
  });
}

interface DragDropPosition {
  x: number;
  y: number;
}

/**
 * Listen for native webview file drops that land inside `container`.
 * Tauri swallows HTML5 file drops, so this is the production path.
 */
export function attachPathDrop(
  container: HTMLElement,
  onPaths: (paths: string[]) => void,
  onDragState?: (inside: boolean) => void,
  onInsert?: () => void
): () => void {
  let unlisten: (() => void) | undefined;
  let disposed = false;

  const isInside = (position: DragDropPosition): boolean => {
    const { x, y } = dragPointToClient(
      position,
      window.devicePixelRatio || 1,
      nativeDragPointSpace()
    );
    const rect = container.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false;
    // Rects alone can't distinguish stacked terminal tabs (inactive ones are
    // invisible + pointer-events-none but keep their layout box) — resolve
    // the actual element under the cursor when the DOM can tell us.
    const hit = typeof document.elementFromPoint === 'function' && document.elementFromPoint(x, y);
    return hit ? container.contains(hit) : true;
  };

  (async () => {
    try {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      const un = await getCurrentWebview().onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          onDragState?.(isInside(payload.position));
        } else if (payload.type === 'drop') {
          onDragState?.(false);
          if (payload.paths.length > 0 && isInside(payload.position)) {
            onPaths(payload.paths);
            onInsert?.();
          }
        } else {
          onDragState?.(false);
        }
      });
      if (disposed) un();
      else unlisten = un;
    } catch {
      // Browser mode — no native drag-drop events available
    }
  })();

  return () => {
    disposed = true;
    unlisten?.();
  };
}

/**
 * Insert dropped file paths into the terminal. Tauri swallows HTML5 file
 * drops, so this listens to the webview drag-drop event and hit-tests the
 * drop position against the container. See `dragPointToClient` for which
 * machines report points and which report physical pixels.
 *
 * `onInsert` fires only when a path actually went in — a native drag moves no
 * keyboard focus, so the caller uses it to hand the keyboard to the terminal
 * the path landed in. Without that, the prompt holds the path but Enter goes
 * elsewhere until the user clicks in.
 */
export function attachFileDrop(
  container: HTMLElement,
  sendText: (text: string) => void,
  onDragState?: (inside: boolean) => void,
  onInsert?: () => void
): () => void {
  return attachPathDrop(
    container,
    (paths) => sendText(buildPathInsert(paths)),
    onDragState,
    onInsert
  );
}

/** Drops keep their normal terminal behavior, except image paths are copied for a supervisor. */
export function attachSupervisorFileDrop(
  container: HTMLElement,
  agentId: string,
  sendText: (text: string) => void,
  onDragState?: (inside: boolean) => void,
  onInsert?: () => void,
  onCopied?: (count: number) => void
): () => void {
  return attachPathDrop(
    container,
    (paths) => {
      void insertSupervisorImages(agentId, paths, sendText, onCopied).catch(() => {
        // Non-images retain the old behavior; backend failures do not swallow a drop.
        sendText(buildPathInsert(paths));
      });
    },
    onDragState,
    onInsert
  );
}
