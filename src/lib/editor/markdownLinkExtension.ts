import { syntaxTree } from '@codemirror/language';
import { Facet, type EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { isMarkdownPath } from '@/lib/markdown/markdownPath';
import { currentFilePathFacet, projectFilesFacet } from './editorFacets';

type OpenMarkdownPath = (path: string) => void;

export const openMarkdownPathFacet = Facet.define<OpenMarkdownPath, OpenMarkdownPath | undefined>({
  combine: (values) => values[0],
});

export function openMarkdownLink(state: EditorState, href: string): boolean {
  const open = state.facet(openMarkdownPathFacet);
  const source = state.facet(currentFilePathFacet).replaceAll('\\', '/');
  const target = href.startsWith('<') && href.endsWith('>') ? href.slice(1, -1) : href;
  if (!open || !source || /^[\/\\?#]|^[a-z][a-z\d+.-]*:/i.test(target)) return false;

  let resolved: string;
  try {
    const base = new URL('file:///');
    base.pathname = source.split('/').map(encodeURIComponent).join('/');
    const destination = new URL(target, base);
    if (destination.protocol !== 'file:' || destination.host) return false;
    resolved = decodeURIComponent(destination.pathname);
    if (/^[A-Za-z]:\//.test(source)) resolved = resolved.slice(1);
  } catch {
    return false;
  }

  if (!isMarkdownPath(resolved)) return false;
  const match = state
    .facet(projectFilesFacet)
    .find((path) => path.replaceAll('\\', '/') === resolved);
  if (!match) return false;

  open(match);
  return true;
}

function markdownHrefAt(state: EditorState, pos: number): string | undefined {
  let node = syntaxTree(state).resolveInner(pos, 1);
  while (node.name !== 'Link' && node.parent) node = node.parent;
  const url = node.name === 'Link' ? node.getChild('URL') : null;
  return url ? state.sliceDoc(url.from, url.to) : undefined;
}

export const markdownLinkExtension = EditorView.domEventHandlers({
  click(event, view) {
    if (event.button !== 0 || !(event.metaKey || event.ctrlKey)) return false;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    const href = pos === null ? undefined : markdownHrefAt(view.state, pos);
    if (!href || !openMarkdownLink(view.state, href)) return false;
    event.preventDefault();
    return true;
  },
});
