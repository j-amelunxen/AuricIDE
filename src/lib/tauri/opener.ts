import { copyToClipboard } from './clipboard';

/**
 * Opens an external URL in the system browser via tauri-plugin-opener.
 * Falls back to copying the URL to the clipboard (browser mode / plugin
 * missing) and reports that via the thrown error message.
 */
export async function openExternalUrl(url: string): Promise<void> {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } catch {
    await copyToClipboard(url);
    throw new Error('Could not open the browser. Link copied to clipboard instead.');
  }
}

/** Label matches each OS's own file manager, following VS Code's convention. */
export function revealInFileManagerLabel(): string {
  if (typeof window === 'undefined') return 'Reveal in File Manager';
  const platform = window.navigator.platform;
  if (platform.includes('Mac')) return 'Reveal in Finder';
  if (platform.includes('Win')) return 'Reveal in File Explorer';
  return 'Show in File Manager';
}

/** Reveals `path` in the OS file manager (Finder / Explorer / file manager) via tauri-plugin-opener. */
export async function revealInFileManager(path: string): Promise<void> {
  const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
  await revealItemInDir(path);
}

/**
 * Opens `path` with the system's default app via tauri-plugin-opener. The
 * capability only covers the supervisor run folders (`~/.auric/supervisors`),
 * so anything else is refused by the plugin.
 */
export async function openPathInDefaultApp(path: string): Promise<void> {
  const { openPath } = await import('@tauri-apps/plugin-opener');
  await openPath(path);
}
