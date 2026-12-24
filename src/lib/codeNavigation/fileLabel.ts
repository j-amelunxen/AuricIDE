/**
 * How a result names a file: by its path inside the project where it has one,
 * split into the file name and the folder so two files of the same name can be
 * told apart.
 */
export function fileLabel(path: string, rootPath: string | null) {
  const shown =
    rootPath && path.startsWith(`${rootPath}/`) ? path.slice(rootPath.length + 1) : path;
  const folders = shown.split('/');
  const fileName = folders.pop() || shown;
  return { shown, fileName, folder: folders.join('/') || '/' };
}
