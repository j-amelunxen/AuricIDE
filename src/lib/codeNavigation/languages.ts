/**
 * Whether code navigation covers a file. `extensions` is the backend's list:
 * lower-case, without the dot.
 */
export function isNavigablePath(path: string | undefined, extensions: string[]): boolean {
  const fileName = path?.split(/[\\/]/).pop() ?? '';
  const dot = fileName.lastIndexOf('.');
  return dot > 0 && extensions.includes(fileName.slice(dot + 1).toLowerCase());
}
